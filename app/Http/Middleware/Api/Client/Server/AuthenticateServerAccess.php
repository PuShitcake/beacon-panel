<?php

namespace Pterodactyl\Http\Middleware\Api\Client\Server;

use Illuminate\Http\Request;
use Pterodactyl\Models\Server;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Pterodactyl\Exceptions\Http\Server\ServerStateConflictException;

class AuthenticateServerAccess
{
    /**
     * Routes that this middleware should not apply to if the user is an admin.
     */
    protected array $except = [
        'api:client:server.ws',
    ];

    /**
     * Read-only Beacon progress endpoints that must remain available while Wings is
     * installing an Egg or restoring a backup for the operation being observed.
     */
    protected array $beaconTransitionReadRoutes = [
        'api:beacon.content.operation',
        'api:beacon.modpacks.context',
        'api:beacon.modpacks.history',
        'api:beacon.modpacks.operation',
        'api:beacon.mods.context',
        'api:beacon.mods.history',
        'api:beacon.mods.operation',
        'api:beacon.plugins.context',
        'api:beacon.plugins.history',
        'api:beacon.plugins.operation',
        'api:beacon.software-change.context',
        'api:beacon.software-change.operation',
        'api:beacon.minecraft-services.context',
        'api:beacon.minecraft-services.history',
        'api:beacon.minecraft-services.operation',
    ];

    /**
     * AuthenticateServerAccess constructor.
     */
    public function __construct()
    {
    }

    /**
     * Authenticate that this server exists and is not suspended or marked as installing.
     */
    public function handle(Request $request, \Closure $next): mixed
    {
        /** @var \Pterodactyl\Models\User $user */
        $user = $request->user();
        $server = $request->route()->parameter('server');

        if (!$server instanceof Server) {
            throw new NotFoundHttpException(trans('exceptions.api.resource_not_found'));
        }

        // At the very least, ensure that the user trying to make this request is the
        // server owner, a subuser, or a root admin. We'll leave it up to the controllers
        // to authenticate more detailed permissions if needed.
        if ($user->id !== $server->owner_id && !$user->root_admin) {
            // Check for subuser status.
            if (!$server->subusers->contains('user_id', $user->id)) {
                throw new NotFoundHttpException(trans('exceptions.api.resource_not_found'));
            }
        }

        try {
            $server->validateCurrentState();
        } catch (ServerStateConflictException $exception) {
            // Still allow users to get information about their server if it is installing or
            // being transferred.
            if (!$request->routeIs('api:client:server.view')) {
                if (($server->isSuspended() || $server->node->isUnderMaintenance()) && !$request->routeIs('api:client:server.resources')) {
                    throw $exception;
                }
                if (!$this->canReadBeaconTransition($request, $server) && (!$user->root_admin || !$request->routeIs($this->except))) {
                    throw $exception;
                }
            }
        }

        $request->attributes->set('server', $server);

        return $next($request);
    }

    private function canReadBeaconTransition(Request $request, Server $server): bool
    {
        return (($request->isMethod('GET') && $request->routeIs($this->beaconTransitionReadRoutes))
                || ($request->isMethod('POST') && $request->routeIs('api:beacon.software-change.store')))
            && is_null($server->transfer)
            && in_array($server->status, [
                Server::STATUS_INSTALLING,
                Server::STATUS_INSTALL_FAILED,
                Server::STATUS_RESTORING_BACKUP,
            ], true);
    }
}
