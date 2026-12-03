<?php

namespace Pterodactyl\Jobs\Beacon;

use Pterodactyl\Models\BeaconOperation;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Queue\Middleware\WithoutOverlapping;
use Pterodactyl\Beacon\Minecraft\ServerSoftwareChange;
use Pterodactyl\Beacon\Minecraft\ServerSoftwareChangeWorkflow;

class ChangeServerSoftwareJob implements ShouldQueue
{
    use Queueable;

    public int $tries = 1350;
    public int $timeout = 60;

    public function __construct(public int $operationId)
    {
        $this->queue = 'standard';
    }

    public function middleware(): array
    {
        return [(new WithoutOverlapping('software-change:' . $this->operationId))->releaseAfter(10)->expireAfter(80)];
    }

    public function handle(ServerSoftwareChangeWorkflow $workflow): void
    {
        if (!$operation = $this->operation()) {
            return;
        }
        try {
            $finished = $workflow->process($operation);
        } catch (\Throwable $exception) {
            $finished = $workflow->failed($operation, $exception);
        }
        if (!$finished) {
            $this->release(10);
        }
    }

    public function failed(?\Throwable $exception): void
    {
        if (($operation = $this->operation()) && in_array($operation->status, ['pending', 'running'], true)) {
            app(ServerSoftwareChangeWorkflow::class)->manual($operation);
        }
    }

    private function operation(): ?BeaconOperation
    {
        return BeaconOperation::query()->where('type', ServerSoftwareChange::TYPE)->find($this->operationId);
    }
}
