<?php

namespace Pterodactyl\Http\Controllers\Api\Client\Servers;

use Pterodactyl\Models\Server;
use Illuminate\Http\JsonResponse;
use Pterodactyl\Models\BeaconOperation;
use Pterodactyl\Beacon\Minecraft\ServerSoftwareChange;
use Pterodactyl\Beacon\Minecraft\ServerSoftwareCatalog;
use Pterodactyl\Http\Controllers\Api\Client\ClientApiController;
use Pterodactyl\Http\Requests\Api\Client\Servers\BeaconSoftwareChangeRequest;

class BeaconSoftwareChangeController extends ClientApiController
{
    public function __construct(private ServerSoftwareChange $change, private ServerSoftwareCatalog $catalog)
    {
        parent::__construct();
    }

    public function context(BeaconSoftwareChangeRequest $request, Server $server): JsonResponse
    {
        $supported = $this->catalog->supports($server);
        $latest = $this->change->latest($server);

        return new JsonResponse(['data' => [
            'available' => $supported,
            'current' => $supported ? $server->egg->name : null,
            'targets' => $this->catalog->options($server),
            'backup_available' => $supported && $this->change->hasBackupSlot($server),
            'operation' => $latest ? $this->operationData($latest) : null,
        ]]);
    }

    public function store(BeaconSoftwareChangeRequest $request, Server $server): JsonResponse
    {
        $target = $request->validated('target');
        $selection = ['target' => $target];
        if ($request->boolean('without_backup')) {
            $selection['without_backup'] = true;
        }
        if ($target === 'curseforge') {
            $selection += ['project_id' => $request->validated('project_id'), 'file_id' => $request->validated('file_id', 'latest')];
        }
        $operation = $this->change->submit(
            $request->user(),
            $server,
            $selection,
            $request->attributes->get('beacon_correlation_id'),
            $request->attributes->get('beacon_idempotency_key'),
        );

        return new JsonResponse(['data' => $this->operationData($operation)], 202);
    }

    public function operation(BeaconSoftwareChangeRequest $request, Server $server, string $operationUuid): JsonResponse
    {
        $operation = $this->change->operationsFor($server)->where('uuid', $operationUuid)->firstOrFail();

        return new JsonResponse(['data' => $this->operationData($operation)]);
    }

    private function operationData(BeaconOperation $operation): array
    {
        return [
            'uuid' => $operation->uuid,
            'status' => $operation->status,
            'progress' => $operation->payload['progress'] ?? null,
            'backup_uuid' => $operation->payload['backup_uuid'] ?? null,
            'manual_recovery' => $operation->error_code === 'manual_recovery',
        ];
    }
}
