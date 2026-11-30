<?php

namespace Pterodactyl\Beacon\Content;

use Pterodactyl\Models\Server;
use Pterodactyl\Models\BeaconContentInstallation;
use Pterodactyl\Repositories\Wings\DaemonFileRepository;
use Pterodactyl\Exceptions\Http\Connection\DaemonConnectionException;
use Symfony\Component\HttpKernel\Exception\ServiceUnavailableHttpException;

class ContentFileInventory
{
    public function __construct(private DaemonFileRepository $files)
    {
    }

    public function handle(Server $server, string $destination): array
    {
        try {
            $entries = $this->directoryEntries($server, $destination);
        } catch (DaemonConnectionException|\TypeError) {
            throw new ServiceUnavailableHttpException(null, 'Could not read server files.');
        }

        if (!array_is_list($entries)) {
            throw new ServiceUnavailableHttpException(null, 'Could not read server files.');
        }

        $jars = [];
        foreach ($entries as $entry) {
            $name = $entry['name'] ?? null;
            $mode = $entry['mode'] ?? null;
            if (($entry['file'] ?? null) === true && ($entry['symlink'] ?? null) === false
                && is_string($mode) && str_starts_with($mode, '-')
                && is_string($name) && strpbrk($name, '/\\') === false
                && preg_match('~^[^\x00-\x1f\x7f]+\.jar\z~i', $name)) {
                $jars[$name] = true;
            }
        }

        $managed = [];
        $missing = [];
        $installations = BeaconContentInstallation::query()->where('server_id', $server->id)
            ->where('destination', $destination)->where('status', 'installed')
            ->get(['id', 'filename', 'is_dependency']);
        foreach ($installations as $installation) {
            $managed[$installation->filename] = true;
            if (!$installation->is_dependency && !isset($jars[$installation->filename])) {
                $missing[] = $installation->id;
            }
        }

        $unmanaged = $destination === 'plugins' ? array_keys(array_diff_key($jars, $managed)) : [];
        natcasesort($unmanaged);

        return ['unmanaged_files' => array_values($unmanaged), 'missing_installation_ids' => $missing];
    }

    private function directoryEntries(Server $server, string $destination): array
    {
        $files = $this->files->setServer($server);
        try {
            return $files->getDirectory('/' . $destination);
        } catch (DaemonConnectionException $exception) {
            if ($exception->getStatusCode() !== 404) {
                throw $exception;
            }

            // A Wings 404 can also mean the server is missing. Confirm its root is readable.
            $root = $files->getDirectory('/');
            if (!array_is_list($root) || in_array($destination, array_column($root, 'name'), true)) {
                throw $exception;
            }

            return [];
        }
    }
}
