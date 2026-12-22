<?php

namespace Pterodactyl\Services\Servers;

use Pterodactyl\Models\Server;
use Pterodactyl\Models\BeaconOperation;
use Illuminate\Database\ConnectionInterface;
use Pterodactyl\Exceptions\DisplayException;
use Pterodactyl\Beacon\Minecraft\ServerSoftwareChange;
use Pterodactyl\Repositories\Wings\DaemonServerRepository;
use Pterodactyl\Beacon\Modpacks\NativeCurseForgeInstallationService;

class ReinstallServerService
{
    /**
     * ReinstallService constructor.
     */
    public function __construct(
        private ConnectionInterface $connection,
        private DaemonServerRepository $daemonServerRepository,
        private NativeCurseForgeInstallationService $nativeCurseForge,
    ) {
    }

    /**
     * Reinstall a server on the remote daemon.
     *
     * @throws \Throwable
     * @throws DisplayException
     */
    public function handle(Server $server, bool $legacyModpackOperation = false, ?string $modPolicy = null, ?string $modRevision = null): Server
    {
        if (!$server->canBeReinstalled()) {
            throw new DisplayException(trans('admin/server.exceptions.skipping_install_script'));
        }

        // Already-dispatched picker operations retain their own finalization/rollback owner.
        if (!$legacyModpackOperation && $this->nativeCurseForge->manages($server)) {
            $operation = $this->nativeCurseForge->begin($server, true, modPolicy: $modPolicy, modRevision: $modRevision);
            $this->nativeCurseForge->enqueue($operation);

            return $server->refresh();
        }
        if ($modPolicy !== null) {
            throw new DisplayException('The server no longer uses the CurseForge Generic installation workflow. Review the server before reinstalling.');
        }

        return $this->connection->transaction(function () use ($server) {
            Server::query()->whereKey($server->id)->lockForUpdate()->firstOrFail();
            if (BeaconOperation::query()->where('server_id', $server->id)->where('type', ServerSoftwareChange::TYPE)
                ->whereIn('status', ['pending', 'running'])->exists()) {
                throw new DisplayException('Wait for the active software change before reinstalling this server.');
            }
            if (BeaconOperation::query()->where('server_id', $server->id)
                ->where('type', 'like', 'content.addon.%')->whereIn('status', ['pending', 'running'])->exists()) {
                throw new DisplayException('Wait for the active add-on operation before reinstalling this server.');
            }
            if (BeaconOperation::query()->where('server_id', $server->id)
                ->where('type', 'like', 'plugin.%')
                ->whereIn('status', ['pending', 'running'])->exists()) {
                throw new DisplayException('Wait for the active plugin operation before reinstalling this server.');
            }
            $server->fill(['status' => Server::STATUS_INSTALLING])->save();

            $this->daemonServerRepository->setServer($server)->reinstall();

            return $server->refresh();
        });
    }
}
