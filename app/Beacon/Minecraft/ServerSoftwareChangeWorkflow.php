<?php

namespace Pterodactyl\Beacon\Minecraft;

use Ramsey\Uuid\Uuid;
use Pterodactyl\Models\User;
use Pterodactyl\Models\Backup;
use Pterodactyl\Models\Server;
use Pterodactyl\Facades\Activity;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Crypt;
use Pterodactyl\Models\BeaconOperation;
use Pterodactyl\Models\BeaconServerMetadata;
use Pterodactyl\Models\BeaconAddonInstallation;
use Pterodactyl\Models\BeaconContentInstallation;
use Pterodactyl\Models\BeaconModpackInstallation;
use Pterodactyl\Services\Backups\DownloadLinkService;
use Pterodactyl\Beacon\Modpacks\ModpackRuntimeService;
use Pterodactyl\Beacon\Operations\PublicOperationError;
use Pterodactyl\Services\Backups\InitiateBackupService;
use Pterodactyl\Repositories\Wings\DaemonFileRepository;
use Pterodactyl\Repositories\Wings\DaemonPowerRepository;
use Pterodactyl\Repositories\Wings\DaemonBackupRepository;
use Pterodactyl\Repositories\Wings\DaemonServerRepository;
use Pterodactyl\Services\Servers\StartupModificationService;
use Pterodactyl\Repositories\Wings\DaemonRevocationRepository;
use Pterodactyl\Beacon\Modpacks\CurseForgeInstalledRuntimeService;
use Pterodactyl\Beacon\Modpacks\NativeCurseForgeInstallationService;
use Pterodactyl\Exceptions\Http\Connection\DaemonConnectionException;

class ServerSoftwareChangeWorkflow
{
    // Wings falls back to the server's .pteroignore when the ignore string is empty.
    private const INCLUDE_ALL = ['!**'];
    private const TIMEOUTS = [
        'stop' => 180, 'wait_backup' => 1800, 'clear' => 600, 'wait_install' => 5400,
        'verify' => 180, 'boot' => 600, 'finish_offline' => 180, 'rollback' => 180, 'wait_restore' => 1800, 'resume' => 600,
    ];
    private const STEAM_GAME_DIRECTORIES = ['tf2' => 'tf', 'gmod' => 'garrysmod'];
    private const TF2_DOWNLOAD_TIMEOUT = 1800;

    public function __construct(
        private ServerSoftwareCatalog $catalog,
        private ModpackRuntimeService $runtime,
        private CurseForgeInstalledRuntimeService $curseForge,
        private StartupModificationService $startup,
        private InitiateBackupService $createBackup,
        private DownloadLinkService $download,
        private DaemonBackupRepository $backups,
        private DaemonFileRepository $files,
        private DaemonPowerRepository $power,
        private DaemonServerRepository $wings,
        private DaemonRevocationRepository $revocation,
    ) {
    }

    /** Return false to continue polling on the same queue job. */
    public function process(BeaconOperation $operation): bool
    {
        if (!in_array($operation->status, ['pending', 'running'], true)) {
            return true;
        }
        if ($operation->status === 'pending') {
            $claimed = BeaconOperation::query()->whereKey($operation->id)->where('status', 'pending')
                ->update(['status' => 'running', 'started_at' => now()]);
            if (!$claimed) {
                return true;
            }
            $operation->refresh();
        }
        $server = $operation->server;
        $payload = $operation->payload;
        if (!$server) {
            return $this->finish($operation, false, 'The server was removed.');
        }
        $phase = $payload['phase'];
        $expectedStatus = in_array($phase, ['wait_restore', 'resume'], true) ? Server::STATUS_RESTORING_BACKUP : Server::STATUS_INSTALLING;
        if ($server->status !== $expectedStatus || $server->node_id !== $payload['node_id'] || $server->transfer()->exists()) {
            return $this->manual($operation);
        }
        if ($phase === 'stop' || $phase === 'wait_backup' || $phase === 'clear') {
            if ($server->owner_id !== $payload['owner_id'] || $server->egg_id !== $payload['source_egg_id']) {
                return $this->manual($operation);
            }
        } elseif (in_array($phase, ['wait_install', 'verify', 'boot', 'finish_offline'], true) && $server->egg_id !== $payload['target_egg_id']) {
            return $this->manual($operation);
        }
        $timeout = $phase === 'boot' && ($payload['tf2_first_download'] ?? false) ? self::TF2_DOWNLOAD_TIMEOUT : self::TIMEOUTS[$phase];
        if (now()->timestamp - $payload['phase_started'] > $timeout) {
            // A timeout cannot tell us an asynchronous Wings install/restore is safe to overwrite.
            if (in_array($phase, ['wait_install', 'rollback', 'wait_restore'], true)) {
                return $this->manual($operation);
            }
            throw new \RuntimeException('Software change stage timed out.');
        }

        return match ($phase) {
            'stop' => $this->stopAndBackUp($operation, $server),
            'wait_backup' => $this->waitForBackup($operation, $server),
            'clear' => $this->install($operation, $server),
            'wait_install' => $this->waitForInstall($operation, $server),
            'verify' => $this->verify($operation, $server),
            'boot' => $this->waitForBoot($operation, $server),
            'finish_offline' => $this->state($server) === 'offline' && $this->complete($operation, $server, null),
            'rollback' => $this->rollback($operation, $server),
            'wait_restore' => $this->waitForRestore($operation, $server),
            'resume' => $this->state($server) === 'running' && $this->unlockAndFinish($operation, $server, 'The change failed. The previous server was restored and restarted.'),
        };
    }

    public function failed(BeaconOperation $operation, \Throwable $exception): bool
    {
        PublicOperationError::report($exception, 'software_change.worker', $operation->id);
        $operation->refresh();
        if (!in_array($operation->status, ['pending', 'running'], true)) {
            return true;
        }
        $server = $operation->server;
        $phase = $operation->payload['phase'];
        if (!$server || in_array($phase, ['wait_install', 'rollback', 'wait_restore', 'resume'], true)) {
            return $this->manual($operation);
        }
        if (isset($operation->payload['snapshot']) || ($operation->payload['files_may_have_changed'] ?? false)) {
            return $this->installationFailed($operation, 'The change failed.');
        }

        $this->unlockAndFinish($operation, $server, 'The change could not start. Server files and software were not changed.');
        if (($operation->payload['was_running'] ?? false) && $this->state($server) === 'offline') {
            $this->power->setServer($server)->send('start');
        }

        return true;
    }

    public function queueUnavailable(BeaconOperation $operation): void
    {
        DB::transaction(function () use ($operation) {
            $server = Server::query()->lockForUpdate()->find($operation->server_id);
            $current = BeaconOperation::query()->lockForUpdate()->find($operation->id);
            if ($current?->status === 'pending' && $server) {
                $this->unlockAndFinish($current, $server, 'The software change worker queue is unavailable.');
            }
        });
    }

    public function manual(BeaconOperation $operation): bool
    {
        if ($operation->payload['skip_backup'] ?? false) {
            return $this->finish($operation, false, 'No backup was created. The software change needs administrator recovery. Ask an administrator to check the server before reinstalling.', true);
        }

        return $this->finish($operation, false, 'The software change needs administrator recovery. Check the server and its safety backup before starting it.', true);
    }

    private function stopAndBackUp(BeaconOperation $operation, Server $server): bool
    {
        $this->target($operation, $server);
        $state = $this->state($server);
        if (!isset($operation->payload['sessions_revoked'])) {
            $this->revocation->setServer($server);
            User::query()->where(fn ($query) => $query->whereKey($server->owner_id)->orWhere('root_admin', true)
                ->orWhereIn('id', $server->subusers()->select('user_id')))
                ->chunkById(25, function ($users) use ($server) {
                    foreach ($users as $user) {
                        $this->revocation->deauthorize($user->uuid, [$server->uuid]);
                    }
                });
            $operation->forceFill(['payload' => $operation->payload + ['sessions_revoked' => true]])->save();
        }
        if (!isset($operation->payload['was_running'])) {
            $operation->forceFill(['status' => 'running', 'started_at' => now(), 'payload' => array_replace($operation->payload, [
                'was_running' => in_array($state, ['starting', 'running'], true),
                'progress' => ['percent' => 10, 'message' => 'Stopping the server safely.'],
            ])])->save();
            if ($operation->payload['was_running']) {
                $this->power->setServer($server)->send('stop');
            }
        }
        if ($state !== 'offline') {
            return false;
        }
        if ($operation->payload['skip_backup'] ?? false) {
            return $this->phase($operation, 'clear', 45, 'Preparing a clean installation without a backup.');
        }

        // Wrap backup creation and saving its ID together. A retry cannot create a second backup
        // after a successful commit, and nothing destructive happens in this stage.
        return DB::transaction(function () use ($operation, $server) {
            $backup = $this->createBackup->setIsLocked(true)->setIgnoredFiles(self::INCLUDE_ALL)
                ->handle($server, 'Before server software change');

            return $this->phase($operation, 'wait_backup', 25, 'Creating a full safety backup.', ['backup_uuid' => $backup->uuid]);
        });
    }

    private function waitForBackup(BeaconOperation $operation, Server $server): bool
    {
        $backup = $this->backup($operation, $server);
        if (!$backup->completed_at) {
            return false;
        }
        $this->assertRestorable($backup);
        $this->target($operation, $server);
        if ($this->state($server) !== 'offline') {
            throw new \RuntimeException('Backup completed but the server is no longer offline.');
        }
        $snapshot = Crypt::encryptString(json_encode($this->runtime->snapshot($server), JSON_THROW_ON_ERROR));

        return $this->phase($operation, 'clear', 45, 'Preparing a clean installation.', ['snapshot' => $snapshot]);
    }

    private function install(BeaconOperation $operation, Server $server): bool
    {
        $target = $this->target($operation, $server);
        $skipBackup = $operation->payload['skip_backup'] ?? false;
        if (!$skipBackup) {
            $this->assertRestorable($this->backup($operation, $server));
        }
        if ($this->state($server) !== 'offline') {
            throw new \RuntimeException('The server must stay offline when preparing the installation.');
        }
        $files = $this->files->setServer($server);
        $names = array_map(function ($entry) {
            $name = $entry['name'] ?? null;
            if (!is_string($name) || strpbrk($name, '/\\') !== false || in_array($name, ['', '.', '..'], true)
                || preg_match('/[\x00-\x1f\x7f]/', $name)) {
                throw new \RuntimeException('Wings returned an unsafe directory entry.');
            }

            return $name;
        }, $files->getDirectory('/'));
        if ($skipBackup && !isset($operation->payload['files_may_have_changed'])) {
            // Persist this before requesting deletion, including when the response is lost.
            $operation->forceFill(['payload' => $operation->payload + ['files_may_have_changed' => true]])->save();
        }
        if ($names !== []) {
            $files->deleteFiles('/', array_slice($names, 0, 100));

            return false;
        }

        $server = DB::transaction(function () use ($operation, $server, $target) {
            $current = Server::query()->lockForUpdate()->findOrFail($server->id);
            if ($current->egg_id !== $operation->payload['source_egg_id'] || $current->status !== Server::STATUS_INSTALLING) {
                throw new \RuntimeException('Runtime changed before the installer could start.');
            }
            $current = $this->startup->setUserLevel(User::USER_LEVEL_ADMIN)->handle($current, [
                'egg_id' => $target['egg']->id,
                'startup' => $target['egg']->startup,
                'docker_image' => $target['image'],
                'environment' => $target['environment'],
                'skip_scripts' => false,
            ]);
            $this->phase($operation, 'wait_install', 65, 'Running the selected software installer.');

            return $current;
        });
        try {
            $this->wings->setServer($server)->reinstall();
        } catch (DaemonConnectionException $exception) {
            if (in_array($exception->getStatusCode(), [400, 401, 403, 404, 409, 422], true)) {
                return $this->installationFailed($operation, 'Wings rejected the install.');
            }
            PublicOperationError::report($exception, 'software_change.install_dispatch', $operation->id);
        }

        return false;
    }

    private function waitForInstall(BeaconOperation $operation, Server $server): bool
    {
        if (!isset($operation->payload['install_succeeded']) || $this->state($server) !== 'offline') {
            return false;
        }
        if (!$operation->payload['install_succeeded']) {
            return $this->installationFailed($operation, 'Installation failed.');
        }

        return $this->phase($operation, 'verify', 80, 'Verifying the installed software.');
    }

    private function verify(BeaconOperation $operation, Server $server): bool
    {
        $target = $operation->payload['target'];
        $release = null;
        if ($target === 'curseforge') {
            $release = $this->curseForge->resolve($server, $this->files, $this->wings, []);
            $this->runtime->applyNativeCurseForgeImage($server, $release['java_version']);
        }
        $firstDownload = false;
        if (isset(self::STEAM_GAME_DIRECTORIES[$target]) && !$this->hasSteamGameFiles($server, self::STEAM_GAME_DIRECTORIES[$target])) {
            $autoUpdate = $target === 'tf2' ? $server->variables()->where('env_variable', 'AUTO_UPDATE')->first() : null;
            $firstDownload = (string) ($autoUpdate?->server_value ?? $autoUpdate?->default_value) === '1';
            if (!$firstDownload) {
                return $this->installationFailed($operation, 'Steam did not install the required game files.');
            }
        }
        if (!$operation->payload['was_running'] && !$firstDownload) {
            return $this->complete($operation, $server, $release);
        }

        $message = $firstDownload ? 'Downloading the remaining Team Fortress 2 files on first start.' : 'Starting the new software.';
        $this->phase($operation, 'boot', 85, $message, ['verified_runtime' => $release, 'tf2_first_download' => $firstDownload]);
        $this->power->setServer($server)->send('start');

        return false;
    }

    private function waitForBoot(BeaconOperation $operation, Server $server): bool
    {
        if ($this->state($server) !== 'running') {
            return false;
        }
        $game = self::STEAM_GAME_DIRECTORIES[$operation->payload['target']] ?? null;
        if ($game !== null && !$this->hasSteamGameFiles($server, $game)) {
            return $this->installationFailed($operation, 'The started server is missing required Steam game files.');
        }
        if ($operation->payload['was_running']) {
            return $this->complete($operation, $server, $operation->payload['verified_runtime'] ?? null);
        }

        $this->phase($operation, 'finish_offline', 89, 'Game files verified. Returning the server to its previous offline state.');
        $this->power->setServer($server)->send('stop');

        return false;
    }

    private function hasSteamGameFiles(Server $server, string $game): bool
    {
        $files = $this->files->setServer($server);
        $root = array_column($files->getDirectory('/'), null, 'name');
        if (($root['srcds_run']['file'] ?? null) !== true || ($root['srcds_run']['symlink'] ?? null) !== false
            || ($root['srcds_run']['size'] ?? 0) < 1
            || ($root[$game]['file'] ?? null) !== false || ($root[$game]['symlink'] ?? null) !== false) {
            return false;
        }

        $entries = array_column($files->getDirectory('/' . $game), null, 'name');

        return ($entries['gameinfo.txt']['file'] ?? null) === true && ($entries['gameinfo.txt']['symlink'] ?? null) === false
            && ($entries['gameinfo.txt']['size'] ?? 0) > 0
            && ($entries['maps']['file'] ?? null) === false && ($entries['maps']['symlink'] ?? null) === false;
    }

    private function rollback(BeaconOperation $operation, Server $server): bool
    {
        $state = $this->state($server);
        if ($state !== 'offline') {
            if ($state !== 'stopping' && !isset($operation->payload['rollback_stop_sent'])) {
                $operation->forceFill(['payload' => $operation->payload + ['rollback_stop_sent' => true]])->save();
                $this->power->setServer($server)->send('stop');
            }

            return false;
        }
        if ($operation->payload['skip_backup'] ?? false) {
            return $this->finishFailedChangeWithoutBackup($operation, $server);
        }
        $backup = $this->backup($operation, $server);
        $this->assertRestorable($backup);
        $snapshot = json_decode(Crypt::decryptString($operation->payload['snapshot']), true, 32, JSON_THROW_ON_ERROR);
        $server = $this->runtime->restore($server, $snapshot);
        $url = $backup->disk === Backup::ADAPTER_AWS_S3 ? $this->download->handle($backup, $server->user) : null;
        DB::transaction(function () use ($operation, $server) {
            $server->forceFill(['status' => Server::STATUS_RESTORING_BACKUP])->save();
            $this->phase($operation, 'wait_restore', 95, 'Restoring files from the safety backup.');
        });
        $this->backups->setServer($server)->restore($backup, $url, true);

        return false;
    }

    private function installationFailed(BeaconOperation $operation, string $message): bool
    {
        if ($operation->payload['skip_backup'] ?? false) {
            return $this->phase($operation, 'rollback', 90, $message . ' No backup was created. Stopping the incomplete installation.', [
                'failure_message' => $message,
            ]);
        }

        return $this->phase($operation, 'rollback', 90, $message . ' Restoring the previous server.');
    }

    private function finishFailedChangeWithoutBackup(BeaconOperation $operation, Server $server): bool
    {
        return DB::transaction(function () use ($operation, $server) {
            $current = Server::query()->lockForUpdate()->findOrFail($server->id);
            if ($current->egg_id !== $server->egg_id || $current->status !== Server::STATUS_INSTALLING
                || $current->owner_id !== $operation->payload['owner_id'] || $current->node_id !== $operation->payload['node_id']) {
                return $this->manual($operation);
            }

            $this->clearContentRecords($current);
            $current->forceFill(['status' => Server::STATUS_INSTALL_FAILED])->save();

            return $this->finish($operation, false, $operation->payload['failure_message']
                . ' No backup was created. Ask an administrator to reinstall the server.', true);
        });
    }

    private function waitForRestore(BeaconOperation $operation, Server $server): bool
    {
        if (!isset($operation->payload['restore_succeeded'])) {
            return false;
        }
        if (!$operation->payload['restore_succeeded']) {
            return $this->manual($operation);
        }
        if ($operation->payload['was_running']) {
            $this->phase($operation, 'resume', 98, 'Starting the restored server.');
            $this->power->setServer($server)->send('start');

            return false;
        }

        return $this->unlockAndFinish($operation, $server, 'The change failed. The previous software and files were restored.');
    }

    private function complete(BeaconOperation $operation, Server $server, ?array $release): bool
    {
        DB::transaction(function () use ($operation, $server, $release) {
            $current = Server::query()->lockForUpdate()->findOrFail($server->id);
            if ($current->egg_id !== $operation->payload['target_egg_id'] || $current->status !== Server::STATUS_INSTALLING) {
                throw new \RuntimeException('Server configuration changed during finalization.');
            }
            $this->clearContentRecords($current);
            if ($release !== null) {
                $this->recordCurseForgeInstall($operation, $current, $release);
            }
            $skipBackup = $operation->payload['skip_backup'] ?? false;
            if (!$skipBackup) {
                $this->backup($operation, $current)->forceFill(['is_locked' => false])->save();
            }
            $current->forceFill(['status' => null, 'installed_at' => now()])->save();
            $this->finish($operation, true, $skipBackup
                ? 'Server software changed successfully. No backup was created.'
                : 'Server software changed successfully. The previous files are in Backups.');
        });
        $this->audit($operation, $server);

        return true;
    }

    private function clearContentRecords(Server $server): void
    {
        foreach ([BeaconAddonInstallation::class, BeaconContentInstallation::class, BeaconModpackInstallation::class, BeaconServerMetadata::class] as $record) {
            $record::query()->where('server_id', $server->id)->delete();
        }
    }

    private function recordCurseForgeInstall(BeaconOperation $operation, Server $server, array $release): void
    {
        $uuid = Uuid::uuid4()->toString();
        $selection = ['PROJECT_ID' => $operation->payload['project_id'], 'VERSION' => $operation->payload['file_id']];
        BeaconOperation::query()->create([
            'uuid' => $uuid, 'server_id' => $server->id, 'actor_key' => 'native-install:' . $server->id,
            'type' => NativeCurseForgeInstallationService::TYPE, 'status' => 'succeeded',
            'correlation_id' => $operation->correlation_id, 'idempotency_key' => $uuid,
            'payload' => ['phase' => 'verify', 'egg_id' => $server->egg_id, 'reinstall' => true,
                'selection_hash' => hash('sha256', json_encode($selection, JSON_THROW_ON_ERROR))],
            'result' => $release,
        ])->forceFill(['started_at' => $operation->started_at, 'finished_at' => now()])->save();
    }

    private function unlockAndFinish(BeaconOperation $operation, Server $server, string $message): bool
    {
        DB::transaction(function () use ($operation, $server, $message) {
            $current = Server::query()->lockForUpdate()->findOrFail($server->id);
            if (in_array($current->status, [Server::STATUS_INSTALLING, Server::STATUS_RESTORING_BACKUP], true)) {
                $current->forceFill(['status' => null])->save();
            }
            if (isset($operation->payload['backup_uuid'])) {
                $current->backups()->where('uuid', $operation->payload['backup_uuid'])->whereNotNull('completed_at')->update(['is_locked' => false]);
            }
            $this->finish($operation, false, $message);
        });

        return true;
    }

    private function finish(BeaconOperation $operation, bool $success, string $message, bool $manual = false): bool
    {
        $operation->forceFill([
            'status' => $success ? 'succeeded' : 'failed', 'finished_at' => now(),
            'error_code' => $success ? null : ($manual ? 'manual_recovery' : 'change_failed'),
            'error_message' => $success ? null : $message,
            'payload' => array_replace(array_diff_key($operation->payload, $manual ? [] : ['snapshot' => true]), [
                'progress' => ['percent' => $success ? 100 : ($operation->payload['progress']['percent'] ?? 0), 'message' => $message],
            ]),
        ])->save();

        return true;
    }

    private function phase(BeaconOperation $operation, string $phase, int $percent, string $message, array $fields = []): bool
    {
        $operation->forceFill(['payload' => array_replace($operation->payload, $fields, [
            'phase' => $phase, 'phase_started' => now()->timestamp, 'progress' => ['percent' => $percent, 'message' => $message],
        ])])->save();

        return false;
    }

    private function state(Server $server): string
    {
        $state = $this->wings->setServer($server)->getDetails()['state'] ?? null;
        if (!in_array($state, ['offline', 'starting', 'stopping', 'running'], true)) {
            throw new \RuntimeException('Unavailable server power state.');
        }

        return $state;
    }

    private function target(BeaconOperation $operation, Server $server): array
    {
        $payload = $operation->payload;
        $target = $this->catalog->resolve($server, $payload['target'], $payload);
        if (!hash_equals($payload['target_fingerprint'], $target['fingerprint'])) {
            throw new \RuntimeException('The approved Egg settings changed.');
        }

        return $target;
    }

    private function backup(BeaconOperation $operation, Server $server): Backup
    {
        return $server->backups()->where('uuid', $operation->payload['backup_uuid'])->firstOrFail();
    }

    private function assertRestorable(Backup $backup): void
    {
        if (!$backup->completed_at || !$backup->is_successful || !$backup->is_locked || $backup->bytes < 1
            || !$backup->checksum || $backup->ignored_files !== self::INCLUDE_ALL) {
            throw new \RuntimeException('A completed full safety backup is required.');
        }
    }

    private function audit(BeaconOperation $operation, Server $server): void
    {
        try {
            Activity::event('server:software.changed')->actor($operation->user)->subject($server)
                ->property('operation', $operation->uuid)->property('target', $operation->payload['target'])
                ->property('backup_skipped', $operation->payload['skip_backup'] ?? false)->log();
        } catch (\Throwable $exception) {
            PublicOperationError::report($exception, 'software_change.audit', $operation->id);
        }
    }
}
