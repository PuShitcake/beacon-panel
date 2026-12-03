<?php

namespace Pterodactyl\Beacon\Minecraft;

use Pterodactyl\Models\User;
use Pterodactyl\Models\Backup;
use Pterodactyl\Models\Server;
use Pterodactyl\Facades\Activity;
use Illuminate\Support\Facades\DB;
use Pterodactyl\Models\BeaconOperation;
use Pterodactyl\Models\BeaconMinecraftService;
use Pterodactyl\Jobs\Beacon\ChangeServerSoftwareJob;
use Pterodactyl\Beacon\Operations\PublicOperationError;
use Pterodactyl\Beacon\Operations\StartContentOperationService;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\ServiceUnavailableHttpException;

class ServerSoftwareChange
{
    public const TYPE = 'software.change';

    public function __construct(private ServerSoftwareCatalog $catalog, private StartContentOperationService $operations)
    {
    }

    public function submit(User $user, Server $server, array $selection, string $correlationId, string $idempotencyKey): BeaconOperation
    {
        [$operation, $created] = DB::transaction(function () use ($user, $server, $selection, $correlationId, $idempotencyKey) {
            $server = Server::query()->lockForUpdate()->findOrFail($server->id);
            if (!$user->root_admin && $user->id !== $server->owner_id) {
                abort(403);
            }
            // Keep caller intent stable so resubmitting the same key is safe after an Egg switch.
            [$operation, $created] = $this->operations->handle($user, $server, self::TYPE, $correlationId, $idempotencyKey, $selection);
            if (!$created) {
                return [$operation, false];
            }
            $server->validateCurrentState();
            if ($server->status !== null || !$server->installed_at) {
                throw new ConflictHttpException('Complete the current installation before changing server software.');
            }
            $target = $this->catalog->resolve($server, $selection['target'], $selection);
            if (BeaconOperation::query()->where('server_id', $server->id)->whereKeyNot($operation->id)
                ->whereIn('status', ['pending', 'running'])->exists()) {
                throw new ConflictHttpException('Wait for the active server operation before changing software.');
            }
            if (BeaconMinecraftService::query()->where('server_id', $server->id)->where(function ($query) {
                $query->where('rcon_enabled', true)->orWhere('query_enabled', true)
                    ->orWhereNotNull('rcon_allocation_id')->orWhereNotNull('query_allocation_id');
            })->exists()) {
                throw new ConflictHttpException('Disable managed RCON and Query before changing software.');
            }
            if ($server->mounts()->exists()) {
                throw new ConflictHttpException('Ask an administrator to detach server mounts before changing software.');
            }
            $skipBackup = !$this->hasBackupSlot($server);
            if ($skipBackup && ($selection['without_backup'] ?? false) !== true) {
                throw new ConflictHttpException('No backup will be created. Confirm the change without a backup before continuing.');
            }
            if (!in_array(config('queue.connections.' . config('queue.default') . '.driver'), ['redis', 'database', 'sqs', 'beanstalkd'], true)) {
                throw new ServiceUnavailableHttpException(null, 'An asynchronous queue worker is required to change server software.');
            }
            $operation->forceFill(['payload' => array_replace($selection, [
                'source_egg_id' => $server->egg_id,
                'target_egg_id' => $target['egg']->id,
                'target_fingerprint' => $target['fingerprint'],
                'node_id' => $server->node_id,
                'owner_id' => $server->owner_id,
                'skip_backup' => $skipBackup,
                'phase' => 'stop',
                'phase_started' => now()->timestamp,
                'progress' => ['percent' => 0, 'message' => 'Waiting for the software change worker.'],
            ])])->save();
            $server->forceFill(['status' => Server::STATUS_INSTALLING])->save();

            return [$operation, true];
        });

        if ($created) {
            try {
                ChangeServerSoftwareJob::dispatch($operation->id);
            } catch (\Throwable $exception) {
                PublicOperationError::report($exception, 'software_change.queue', $operation->id);
                app(ServerSoftwareChangeWorkflow::class)->queueUnavailable($operation);
                throw new ServiceUnavailableHttpException(null, 'The software change worker queue is unavailable.');
            }
            try {
                Activity::event('server:software.change-requested')->actor($user)->subject($server)
                    ->property('operation', $operation->uuid)->property('target', $selection['target'])
                    ->property('backup_skipped', $operation->payload['skip_backup'])->log();
            } catch (\Throwable $exception) {
                PublicOperationError::report($exception, 'software_change.audit', $operation->id);
            }
        }

        return $operation;
    }

    public function latest(Server $server): ?BeaconOperation
    {
        return $this->operationsFor($server)->latest('id')->first();
    }

    public function hasBackupSlot(Server $server): bool
    {
        return $server->backup_limit > 0 && $server->backups()->where(fn ($query) => $query
            ->where('is_successful', true)->orWhereNull('completed_at'))->count() < $server->backup_limit;
    }

    public function operationsFor(Server $server): \Illuminate\Database\Eloquent\Builder
    {
        return BeaconOperation::query()->where('server_id', $server->id)->where('type', self::TYPE);
    }

    public function inProgress(Server $server): bool
    {
        return $this->operationsFor($server)->whereIn('status', ['pending', 'running'])->exists();
    }

    public function installed(Server $server, bool $successful, bool $reinstall): bool
    {
        return $this->callback(
            $server,
            'install_succeeded',
            $successful,
            fn (Server $current, BeaconOperation $operation) => $reinstall && $current->status === Server::STATUS_INSTALLING
                && $current->egg_id === $operation->payload['target_egg_id']
                && $operation->payload['phase'] === 'wait_install'
        );
    }

    public function restored(Backup $backup, bool $successful): bool
    {
        return $this->callback(
            $backup->server,
            'restore_succeeded',
            $successful,
            fn (Server $current, BeaconOperation $operation) => ($operation->payload['backup_uuid'] ?? null) === $backup->uuid
                && $current->status === Server::STATUS_RESTORING_BACKUP && $operation->payload['phase'] === 'wait_restore'
        );
    }

    private function callback(Server $server, string $resultKey, bool $successful, \Closure $matches): bool
    {
        return DB::transaction(function () use ($server, $resultKey, $successful, $matches) {
            $current = Server::query()->lockForUpdate()->findOrFail($server->id);
            $operation = $this->operationsFor($current)->lockForUpdate()->latest('id')->first();
            if (!$operation) {
                return false;
            }
            $active = in_array($operation->status, ['pending', 'running'], true);
            $matched = $matches($current, $operation);
            if ($active && $matched) {
                $operation->forceFill(['payload' => $operation->payload + [$resultKey => $successful]])->save();
            }

            // Keep the lock if Wings reports back after the worker timed out.
            return $active || ($operation->error_code === 'manual_recovery' && $matched);
        });
    }
}
