<?php

namespace Pterodactyl\Beacon\Modpacks;

use Ramsey\Uuid\Uuid;
use Pterodactyl\Models\Server;
use Pterodactyl\Models\BeaconOperation;
use Illuminate\Database\Eloquent\Builder;
use Pterodactyl\Exceptions\DisplayException;
use Pterodactyl\Beacon\Content\DependencyPlanner;
use Pterodactyl\Models\BeaconContentInstallation;
use Pterodactyl\Jobs\Beacon\ProcessModOperationJob;
use Pterodactyl\Beacon\Operations\PublicOperationError;
use Pterodactyl\Repositories\Wings\DaemonFileRepository;
use Pterodactyl\Beacon\Content\Providers\ModProviderRegistry;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

class NativeModpackModsService
{
    public function __construct(private ModProviderRegistry $providers, private DependencyPlanner $planner)
    {
    }

    public static function managed(Server $server): Builder
    {
        return BeaconContentInstallation::query()->where('server_id', $server->id)
            ->where('project_type', 'mod')->where('destination', 'mods');
    }

    public function context(Server $server, bool $canManage): array
    {
        $items = self::managed($server)->get();

        return [
            'requires_mod_policy' => $items->isNotEmpty(),
            'mod_revision' => $canManage ? self::revision($server, $items) : null,
            'can_manage_mods' => $canManage,
            'mods' => $canManage ? $items->where('is_dependency', false)->map(fn ($item) => [
                'name' => $item->project_name ?: $item->filename,
                'provider' => $item->provider,
            ])->values()->all() : [],
        ];
    }

    public static function isArchived(BeaconContentInstallation $item): bool
    {
        return $item->status === 'disabled' && $item->disabled_path === ".beacon/reinstall-mods/{$item->id}.jar.disabled";
    }

    /** Only unsuccessful restorations that still have a managed archive record. */
    public function unrestored(Server $server): \Illuminate\Support\Collection
    {
        if (!app(ModpackRuntimeService::class)->isCurseForgeServer($server)) {
            return collect();
        }
        $latest = BeaconOperation::query()->where('server_id', $server->id)
            ->where('type', NativeCurseForgeInstallationService::TYPE)
            ->latest('id')->first();
        $results = collect($latest?->payload['managed_mod_results'] ?? [])->filter(fn ($result) => ($result['status'] ?? null) === 'skipped');

        if ($results->isEmpty()) {
            return collect();
        }

        return self::managed($server)->where('is_dependency', false)->where('status', 'disabled')
            ->whereIn('id', $results->keys())->orderBy('project_name')->get()
            ->filter(self::isArchived(...))->values()
            ->map(fn (BeaconContentInstallation $item) => [
                'id' => $item->id,
                'project_name' => $item->project_name ?: $item->filename,
                'reason' => $results[$item->id]['reason'] ?? 'The mod could not be restored for this modpack.',
            ]);
    }

    public function assertArchiveCleanup(Server $server): void
    {
        $server->validateCurrentState();
        if (!app(ModpackRuntimeService::class)->isCurseForgeServer($server)) {
            throw new ConflictHttpException('Archived mods can only be removed from their original modpack server.');
        }
    }

    /** Remove inactive archived files only. Missing archives may be cleared from the records. */
    public function removeArchives(BeaconOperation $operation, Server $server, DaemonFileRepository $files): array
    {
        $this->assertArchiveCleanup($server->fresh());
        $ids = $operation->payload['remove_installation_ids'] ?? [];
        $items = self::managed($server)->where('provider', $operation->payload['provider'])->whereIn('id', $ids)
            ->orderByDesc('is_dependency')->get();
        if ($items->contains(fn (BeaconContentInstallation $item) => !self::isArchived($item))) {
            throw new ConflictHttpException('A mod is no longer archived. Reload the Mod Installer before removing it.');
        }
        // Validate all remaining archives before deleting any bytes. Delete the root last so
        // a failed dependency cleanup can be retried from the same root in the Mod Installer.
        $present = [];
        foreach ($items as $item) {
            $path = $this->archivePath($item->id);
            $entry = $this->archiveEntry($files, $path);
            if ($entry) {
                $this->verifyOldFile($files, $path, $entry, $item);
                $present[$item->id] = true;
            }
        }
        foreach ($items as $item) {
            if (isset($present[$item->id])) {
                $path = $this->archivePath($item->id);
                $files->deleteFiles('/.beacon/reinstall-mods', [basename($path)]);
                if ($this->archiveEntry($files, $path)) {
                    throw new ConflictHttpException('The archived mod file could not be deleted. Try again.');
                }
            }
            $item->delete();
        }

        return ['action' => 'uninstall', 'removed_projects' => $items->pluck('project_id')->values()->all()];
    }

    public static function revision(Server $server, ?\Illuminate\Support\Collection $items = null): string
    {
        $items ??= self::managed($server)->get();

        return hash('sha256', json_encode($items->sortBy('id')->map(
            fn ($item) => $item->only(['id', 'provider', 'project_id', 'version_id', 'status', 'filename', 'sha512', 'disabled_path'])
        )->values()->all(), JSON_THROW_ON_ERROR));
    }

    public static function snapshot(Server $server): array
    {
        return self::managed($server)->with('operation')->orderBy('id')->get()->map(fn ($item) => [
            'id' => $item->id,
            'provider' => $item->provider,
            'project_id' => $item->project_id,
            'name' => $item->project_name ?: $item->filename,
            'version_id' => $item->version_id,
            'dependency' => $item->is_dependency,
            'allow_beta_dependencies' => data_get($item->operation?->payload, 'intent.allow_beta_dependencies') === true,
        ])->all();
    }

    /** Move only verified managed JARs outside the active mods directory before the Egg runs.
     *  Stable per-record paths allow recovery if a worker stops between a rename and its DB update.
     */
    public function prepare(BeaconOperation $operation, Server $server, DaemonFileRepository $files): void
    {
        $items = $this->originalItems($operation, $server);
        $this->ensureDirectory($files, '/', '.beacon');
        $this->ensureDirectory($files, '/.beacon', 'reinstall-mods');
        $this->ensureDirectory($files, '/', 'mods');

        foreach ($items as $item) {
            $source = $this->managedPath($item);
            $target = $this->archivePath($item->id);
            $sourceEntry = $this->entry($files, $source);
            $targetEntry = $source === $target ? $sourceEntry : $this->entry($files, $target);
            if ($source !== $target && $sourceEntry && $targetEntry) {
                throw new DisplayException('A managed mod has both an active and an archived file. Review its files before reinstalling.');
            }
            if ($targetEntry) {
                $this->verifyOldFile($files, $target, $targetEntry, $item);
            } elseif ($sourceEntry) {
                $this->verifyOldFile($files, $source, $sourceEntry, $item);
                $files->renameFiles('/', [['from' => $source, 'to' => $target]]);
            }
            // A missing file can still be restored from its provider using its recorded project.
            $item->forceFill(['status' => 'disabled', 'disabled_path' => $target])->save();
        }
    }

    /** Return false while there are remaining roots. The server remains in installing state. */
    public function reconcile(BeaconOperation $operation, Server $server, DaemonFileRepository $files, array $release): bool
    {
        $payload = $operation->payload;
        $snapshot = $payload['managed_mod_snapshot'] ?? [];
        $results = $payload['managed_mod_results'] ?? [];
        if (($payload['mod_policy'] ?? null) === 'remove') {
            foreach ($this->originalItems($operation, $server, false) as $item) {
                $path = $this->archivePath($item->id);
                $entry = $this->archiveEntry($files, $path);
                if ($entry) {
                    $this->verifyOldFile($files, $path, $entry, $item);
                    $files->deleteFiles('/.beacon/reinstall-mods', [basename($path)]);
                }
                $item->delete();
            }
            foreach ($snapshot as $item) {
                if (!$item['dependency']) {
                    $results[$item['id']] = ['name' => $item['name'], 'status' => 'removed'];
                }
            }
        } else {
            foreach ($snapshot as $root) {
                if ($root['dependency'] || isset($results[$root['id']])) {
                    continue;
                }
                $results[$root['id']] = $this->restoreRoot($operation, $server, $files, $release, $root);
                $operation->forceFill(['payload' => array_replace($payload, ['managed_mod_results' => $results])])->save();

                return false;
            }
        }
        $operation->forceFill(['payload' => array_replace($payload, ['managed_mod_results' => $results])])->save();

        return true;
    }

    private function restoreRoot(BeaconOperation $parent, Server $server, DaemonFileRepository $files, array $release, array $root): array
    {
        $answer = ['name' => $root['name']];
        if (($release['loader'] ?? null) !== 'forge') {
            return $answer + ['status' => 'skipped', 'reason' => 'The new modpack does not use a supported Forge runtime.'];
        }

        $actor = 'native-mod-restore:' . $parent->uuid;
        $child = BeaconOperation::query()->where('server_id', $server->id)->where('actor_key', $actor)
            ->where('idempotency_key', (string) $root['id'])->first();
        if ($child) {
            if ($child->status === BeaconOperation::STATUS_SUCCEEDED) {
                return $answer + ['status' => 'restored'];
            }
            if ($child->status === BeaconOperation::STATUS_FAILED) {
                return $answer + ['status' => 'skipped', 'reason' => 'The mod could not be restored.'];
            }
            // A worker may have stopped after committing the installation, but before marking success.
            $installed = self::managed($server)->where('operation_id', $child->id)->where('project_id', $root['project_id'])
                ->where('status', 'installed')->first();
            if ($installed) {
                $child->forceFill(['status' => BeaconOperation::STATUS_SUCCEEDED, 'finished_at' => now()])->save();

                return $answer + ['status' => 'restored'];
            }
            $child->forceFill(['status' => BeaconOperation::STATUS_FAILED, 'finished_at' => now(), 'error_code' => 'interrupted_restore', 'error_message' => 'Mod restoration was interrupted. Inspect the files before retrying.'])->save();
            throw new DisplayException('Mod restoration was interrupted. Inspect the files before retrying.');
        }

        try {
            $existingPack = $this->packProjects($files);
            if ($root['provider'] === 'curseforge' && isset($existingPack[$root['project_id']])) {
                return $answer + ['status' => 'included', 'reason' => 'This project is listed in the new modpack.'];
            }
            $provider = $this->providers->get($root['provider']);
            $game = $release['minecraft_version'];
            $versions = collect($provider->versions($root['project_id'], $game, 'forge'));
            $installed = self::managed($server)->where('provider', $root['provider'])->where('status', 'installed')->get();
            $existingRoot = $installed->firstWhere('project_id', $root['project_id']);
            $selected = $versions->firstWhere('id', $existingRoot?->version_id ?? $root['version_id'])
                ?? $versions->firstWhere('version_type', 'release') ?? $versions->firstWhere('version_type', 'beta');
            if (!$selected) {
                return $answer + ['status' => 'skipped', 'reason' => 'No compatible release or beta version is available.'];
            }

            $this->ensureDirectory($files, '/', 'mods');
            $this->ensureDirectory($files, '/', '.beacon');
            $this->ensureDirectory($files, '/.beacon', 'reinstall-mods');
            $entries = collect($files->getDirectory('/mods'))->keyBy('name');
            // A pack can contain a different compatible release of the same project under its provider filename.
            if (!$existingRoot) {
                foreach ($versions as $version) {
                    $file = $version['file'] ?? [];
                    $entry = $entries->get($file['filename'] ?? '');
                    if ($entry) {
                        $this->verifyPackFile($files, $file, $entry);

                        return $answer + ['status' => 'included', 'reason' => 'A compatible file is already present in the modpack.'];
                    }
                }
            }
            $plan = $this->planner->handle($selected['id'], $game, 'forge', 'mod', $root['provider'], $provider, $root['allow_beta_dependencies']);
            if (!collect($plan['files'])->contains(fn ($file) => !$file['dependency'] && $file['project_id'] === $root['project_id'])) {
                throw new ConflictHttpException('The selected release belongs to a different project.');
            }
            foreach ($plan['incompatible_dependencies'] as $dependency) {
                if ($installed->contains(fn ($item) => $item->project_id === ($dependency['project_id'] ?? null) || $item->version_id === ($dependency['version_id'] ?? null))
                    || ($root['provider'] === 'curseforge' && isset($existingPack[$dependency['project_id'] ?? '']))) {
                    throw new ConflictHttpException('The mod conflicts with an existing mod.');
                }
            }
            $plan['resolved_dependencies'] = collect($plan['files'])->where('dependency', true)->pluck('project_id')->values()->all();
            $plan['files'] = collect($plan['files'])->reject(function (array $file) use ($installed, $existingPack, $root, $entries, $files) {
                $existing = $installed->firstWhere('project_id', $file['project_id']);
                if ($existing) {
                    if ($existing->version_id !== $file['version_id']) {
                        throw new ConflictHttpException('A different version of a required mod is already installed.');
                    }

                    return true;
                }
                if ($root['provider'] === 'curseforge' && isset($existingPack[$file['project_id']])) {
                    if ($existingPack[$file['project_id']] !== $file['version_id']) {
                        throw new ConflictHttpException('The modpack contains a different version of a required mod.');
                    }

                    return true;
                }
                $entry = $entries->get($file['filename']);
                if ($entry) {
                    $this->verifyPackFile($files, $file, $entry);

                    return true;
                }

                return false;
            })->values()->all();
            if ($plan['files'] === []) {
                if ($existingRoot) {
                    $existingRoot->forceFill(['is_dependency' => false, 'dependencies' => $plan['resolved_dependencies']])->save();

                    return $answer + ['status' => 'restored'];
                }

                return $answer + ['status' => 'included', 'reason' => 'The compatible files are already present.'];
            }
            if (!$existingRoot && !collect($plan['files'])->contains(fn ($item) => !$item['dependency'])) {
                return $answer + ['status' => 'included', 'reason' => 'The mod is already present in the modpack.'];
            }
            $replace = self::managed($server)->where('provider', $root['provider'])->where('status', 'disabled')
                ->whereIn('project_id', array_column($plan['files'], 'project_id'))->get();
            foreach ($replace as $item) {
                $path = $this->archivePath($item->id);
                if ($item->disabled_path !== $path) {
                    throw new ConflictHttpException('An archived mod record changed during restoration.');
                }
                $entry = $this->entry($files, $path);
                if ($entry) {
                    $this->verifyOldFile($files, $path, $entry, $item);
                }
            }
            $child = BeaconOperation::query()->create([
                'uuid' => Uuid::uuid4()->toString(),
                'server_id' => $server->id,
                'actor_key' => $actor,
                'type' => 'mod.install',
                'status' => BeaconOperation::STATUS_RUNNING,
                'correlation_id' => $parent->correlation_id,
                'idempotency_key' => (string) $root['id'],
                'started_at' => now(),
                'payload' => [
                    'action' => 'install', 'provider' => $root['provider'],
                    'runtime' => ['loader' => 'forge', 'game_version' => $game],
                    'intent' => ['allow_beta_dependencies' => $root['allow_beta_dependencies']],
                    'plan' => $plan, 'replace_installation_ids' => $replace->pluck('id')->all(),
                ],
            ]);
            $result = (new ProcessModOperationJob($child->id))->install($child, $server, $files, true);
            if ($existingRoot) {
                $existingRoot->forceFill(['is_dependency' => false, 'dependencies' => $plan['resolved_dependencies']])->save();
            }
            $child->forceFill(['status' => BeaconOperation::STATUS_SUCCEEDED, 'result' => $result, 'finished_at' => now()])->save();
            foreach ($replace as $item) {
                try {
                    $path = $this->archivePath($item->id);
                    $entry = $this->archiveEntry($files, $path);
                    if ($entry) {
                        $this->verifyOldFile($files, $path, $entry, $item);
                        $files->deleteFiles('/.beacon/reinstall-mods', [basename($path)]);
                    }
                } catch (\Throwable $exception) {
                    PublicOperationError::report($exception, 'native_modpack.archive_cleanup', $parent->id);
                }
            }

            return $answer + ['status' => 'restored'];
        } catch (\Throwable $exception) {
            PublicOperationError::report($exception, 'native_modpack.restore_mod', $parent->id);
            if ($child) {
                $child->forceFill(['status' => BeaconOperation::STATUS_FAILED, 'error_code' => 'restore_failed', 'error_message' => 'The mod could not be restored.', 'finished_at' => now()])->save();
            }
            if ($exception->getMessage() === 'The mod operation failed and its file rollback also failed. Manual file review is required.') {
                throw $exception;
            }

            return $answer + ['status' => 'skipped', 'reason' => 'A compatible mod could not be installed safely. The old record remains disabled.'];
        }
    }

    private function packProjects(DaemonFileRepository $files): array
    {
        $entry = $this->entry($files, 'client.manifest.json');
        if (($entry['file'] ?? null) !== true || ($entry['symlink'] ?? null) !== false
            || (int) ($entry['size'] ?? 0) < 1 || (int) $entry['size'] > 1048576) {
            throw new ConflictHttpException('The modpack manifest could not be inspected safely.');
        }
        $content = $files->getContent('/client.manifest.json', 1048576);
        if (strlen($content) !== (int) $entry['size']) {
            throw new ConflictHttpException('The modpack manifest could not be inspected safely.');
        }
        $manifest = json_decode($content, true, 32, JSON_THROW_ON_ERROR);
        $projects = [];
        foreach (($manifest['files'] ?? []) as $file) {
            $project = $file['projectID'] ?? null;
            $version = $file['fileID'] ?? null;
            if ((is_int($project) || is_string($project)) && (is_int($version) || is_string($version))
                && preg_match('/^[1-9][0-9]{0,18}$/D', (string) $project) && preg_match('/^[1-9][0-9]{0,18}$/D', (string) $version)) {
                $projects[(string) $project] = $project . ':' . $version;
            }
        }

        return $projects;
    }

    private function verifyPackFile(DaemonFileRepository $files, array $file, array $entry): void
    {
        $algorithm = isset($file['sha1']) ? 'sha1' : 'sha512';
        if (!is_string($file['filename'] ?? null) || !preg_match('/^[A-Za-z0-9][A-Za-z0-9._+-]*\.jar$/D', $file['filename'])
            || ($entry['file'] ?? null) !== true || ($entry['symlink'] ?? null) !== false
            || ($file['size'] ?? 0) < 1 || (int) ($entry['size'] ?? -1) !== $file['size'] || !is_string($file[$algorithm] ?? null)) {
            throw new ConflictHttpException('A modpack file already has the selected filename.');
        }
        $hashes = $files->getFileHashes('/mods/' . $file['filename'], $file['size']);
        if ($hashes['size'] !== $file['size'] || !hash_equals($file[$algorithm], $hashes[$algorithm])) {
            throw new ConflictHttpException('A different modpack file already has the selected filename.');
        }
    }

    private function originalItems(BeaconOperation $operation, Server $server, bool $requireAll = true): \Illuminate\Support\Collection
    {
        $ids = array_column($operation->payload['managed_mod_snapshot'] ?? [], 'id');
        $items = self::managed($server)->whereIn('id', $ids)->orderBy('id')->get();
        if ($requireAll && count($ids) !== $items->count()) {
            throw new DisplayException('Managed mod records changed before the reinstall started.');
        }

        return $items;
    }

    private function archivePath(int $id): string
    {
        return ".beacon/reinstall-mods/{$id}.jar.disabled";
    }

    private function managedPath(BeaconContentInstallation $item): string
    {
        if (!preg_match('/^[A-Za-z0-9][A-Za-z0-9._+-]*\.jar$/D', $item->filename)) {
            throw new DisplayException('A managed mod has an invalid filename.');
        }
        if ($item->status === 'disabled' && $item->disabled_path) {
            if ($item->disabled_path === $this->archivePath($item->id)
                || preg_match('#^mods/[A-Za-z0-9._+-]+\.disabled$#D', $item->disabled_path)) {
                return $item->disabled_path;
            }
            throw new DisplayException('A managed mod has an invalid archived path.');
        }

        return 'mods/' . $item->filename;
    }

    private function ensureDirectory(DaemonFileRepository $files, string $parent, string $name): void
    {
        $entry = $this->entry($files, ltrim($parent . '/' . $name, '/'));
        if (!$entry) {
            $files->createDirectory($name, $parent);
        } elseif (($entry['file'] ?? null) !== false || ($entry['symlink'] ?? null) !== false) {
            throw new DisplayException('Managed mod directories cannot be files or symbolic links.');
        }
    }

    private function entry(DaemonFileRepository $files, string $path): ?array
    {
        $directory = dirname($path);

        return collect($files->getDirectory($directory === '.' ? '/' : '/' . $directory))
            ->firstWhere('name', basename($path));
    }

    private function archiveEntry(DaemonFileRepository $files, string $path): ?array
    {
        $beacon = $this->entry($files, '.beacon');
        if (!$beacon) {
            return null;
        }
        if (($beacon['file'] ?? null) !== false || ($beacon['symlink'] ?? null) !== false) {
            throw new DisplayException('Managed mod directories cannot be files or symbolic links.');
        }
        $directory = $this->entry($files, '.beacon/reinstall-mods');
        if (!$directory) {
            return null;
        }
        if (($directory['file'] ?? null) !== false || ($directory['symlink'] ?? null) !== false) {
            throw new DisplayException('Managed mod directories cannot be files or symbolic links.');
        }

        return $this->entry($files, $path);
    }

    private function verifyOldFile(DaemonFileRepository $files, string $path, array $entry, BeaconContentInstallation $item): void
    {
        if (($entry['file'] ?? null) !== true || ($entry['symlink'] ?? null) !== false || (int) ($entry['size'] ?? -1) !== $item->size || $item->size < 1) {
            throw new DisplayException('A managed mod file changed. Review the file before continuing.');
        }
        $hashes = $files->getFileHashes('/' . $path, $item->size);
        if ($hashes['size'] !== $item->size || !hash_equals($item->sha512, $hashes['sha512'])) {
            throw new DisplayException('A managed mod file changed. Review the file before continuing.');
        }
    }
}
