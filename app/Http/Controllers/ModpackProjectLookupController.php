<?php

namespace Pterodactyl\Http\Controllers;

use Illuminate\Http\Request;
use Pterodactyl\Models\Server;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Client\ConnectionException;
use Pterodactyl\Beacon\Modpacks\ModpackRuntimeService;
use Pterodactyl\Beacon\Modpacks\Exceptions\ModpackProviderException;
use Pterodactyl\Beacon\Modpacks\Providers\CurseForgeModpackProvider;
use Pterodactyl\Http\Requests\Api\Client\Servers\Startup\GetStartupRequest;

class ModpackProjectLookupController extends Controller
{
    public function __construct(private CurseForgeModpackProvider $provider)
    {
    }

    public function admin(Request $request): JsonResponse
    {
        return $this->lookup($request);
    }

    public function client(GetStartupRequest $request, Server $server, ModpackRuntimeService $runtime): JsonResponse
    {
        $required = $request->has('file_id') ? ['PROJECT_ID', 'VERSION'] : ['PROJECT_ID'];
        if (!$runtime->isCurseForgeServer($server) || $server->variables()
            ->whereIn('env_variable', $required)->where('user_viewable', true)->distinct()->count('env_variable') !== count($required)) {
            return new JsonResponse(['message' => 'Modpack lookup is unavailable for this server.'], 404);
        }

        return $this->lookup($request);
    }

    private function lookup(Request $request): JsonResponse
    {
        $data = $request->validate([
            'project_id' => ['required', 'string', 'regex:/^[1-9][0-9]{0,18}$/D'],
            'file_id' => ['sometimes', 'required', 'string', 'regex:/^(?:[1-9][0-9]{0,18}|latest)$/D'],
        ]);
        if (!$this->provider->isConfigured()) {
            return new JsonResponse(['message' => 'CurseForge is unavailable. Ask an administrator to check its API configuration.'], 503);
        }

        $fileLookup = isset($data['file_id']);
        try {
            $name = $fileLookup
                ? $this->provider->fileVersionName($data['project_id'], $data['file_id'])
                : $this->provider->projectName($data['project_id']);
        } catch (ModpackProviderException|ConnectionException) {
            return new JsonResponse(['message' => $fileLookup
                ? 'Could not look up this version. Check the Project ID and File ID or try again later.'
                : 'Could not look up this modpack. Check the Project ID or try again later.'], 502);
        }

        if ($name === null) {
            return new JsonResponse(['message' => $fileLookup
                ? 'No version was found for this Project ID and File ID.'
                : 'No Minecraft modpack was found for this Project ID.'], 404);
        }

        return new JsonResponse(['name' => $name]);
    }
}
