<?php

namespace Pterodactyl\Tests\Integration\Beacon\Minecraft;

use Pterodactyl\Models\User;
use Pterodactyl\Models\Model;
use Pterodactyl\Models\Backup;
use Pterodactyl\Models\Server;
use Pterodactyl\Tests\TestCase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\Schema;
use Pterodactyl\Models\BeaconOperation;
use Illuminate\Database\Schema\Blueprint;
use Pterodactyl\Jobs\Beacon\ChangeServerSoftwareJob;
use Pterodactyl\Beacon\Content\ContentRuntimeResolver;
use Pterodactyl\Beacon\Minecraft\ServerSoftwareChange;
use Pterodactyl\Beacon\Minecraft\ServerSoftwareCatalog;
use Pterodactyl\Services\Backups\InitiateBackupService;
use Pterodactyl\Repositories\Wings\DaemonFileRepository;
use Pterodactyl\Repositories\Wings\DaemonPowerRepository;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Pterodactyl\Repositories\Wings\DaemonBackupRepository;
use Pterodactyl\Repositories\Wings\DaemonServerRepository;
use Pterodactyl\Beacon\Minecraft\ServerSoftwareChangeWorkflow;
use Pterodactyl\Repositories\Wings\DaemonRevocationRepository;
use Pterodactyl\Beacon\Operations\StartContentOperationService;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

class ServerSoftwareChangeTest extends TestCase
{
    private $modelEvents;
    private ServerSoftwareChange $change;
    private ServerSoftwareChangeWorkflow $workflow;
    private string $state = 'running';
    private array $contents = ['velocity.toml', 'plugins'];
    private array $calls = [];

    public function setUp(): void
    {
        parent::setUp();
        config()->set('database.default', 'software_change_test');
        config()->set('database.connections.software_change_test', ['driver' => 'sqlite', 'database' => ':memory:', 'prefix' => '']);
        config()->set('queue.default', 'redis');
        config()->set('queue.connections.redis.driver', 'redis');
        config()->set('app.key', 'base64:' . base64_encode(str_repeat('x', 32)));
        config()->set('beacon.software_change.targets', ['velocity', 'paper', 'curseforge']);
        config()->set('beacon.modpacks.providers.curseforge.api_key', 'fixture');
        $this->modelEvents = Model::getEventDispatcher();
        Model::unsetEventDispatcher();
        Bus::fake();

        foreach ([
            'nests' => ['name'], 'nodes' => ['maintenance_mode'], 'allocations' => ['node_id', 'server_id'],
            'users' => ['root_admin', 'uuid'], 'subusers' => ['user_id', 'server_id'], 'mounts' => [], 'mount_server' => ['mount_id', 'server_id'],
            'server_transfers' => ['server_id', 'successful'],
            'eggs' => ['nest_id', 'name', 'startup', 'docker_images', 'script_install', 'script_container', 'script_entry', 'copy_script_from'],
            'egg_variables' => ['egg_id', 'env_variable', 'name', 'default_value', 'rules'],
            'servers' => ['uuid', 'owner_id', 'node_id', 'nest_id', 'egg_id', 'allocation_id', 'status', 'installed_at', 'startup', 'image', 'skip_scripts', 'backup_limit'],
            'server_variables' => ['server_id', 'variable_id', 'variable_value'],
            'backups' => ['server_id', 'name', 'uuid', 'disk', 'bytes', 'is_locked', 'is_successful', 'ignored_files', 'checksum', 'completed_at', 'deleted_at', 'upload_id'],
            'beacon_minecraft_services' => ['server_id', 'rcon_enabled', 'query_enabled', 'rcon_allocation_id', 'query_allocation_id'],
            'beacon_content_installations' => ['server_id'], 'beacon_modpack_installations' => ['server_id'],
            'beacon_addon_installations' => ['server_id'], 'beacon_server_metadata' => ['server_id'],
            'beacon_operations' => ['api_key_id', 'server_id', 'user_id', 'actor_key', 'type', 'status', 'uuid', 'correlation_id', 'idempotency_key', 'request_hash', 'payload', 'result', 'started_at', 'finished_at', 'error_code', 'error_message'],
        ] as $table => $fields) {
            Schema::create($table, function (Blueprint $schema) use ($fields) {
                $schema->increments('id');
                foreach ($fields as $field) {
                    $schema->text($field)->nullable();
                }
                $schema->timestamps();
            });
        }
        DB::table('nests')->insert(['id' => 1, 'name' => 'Beacon']);
        DB::table('nodes')->insert(['id' => 2, 'maintenance_mode' => false]);
        foreach ([1 => 'Velocity', 2 => 'CurseForge Generic', 3 => 'Paper'] as $id => $name) {
            DB::table('eggs')->insert(['id' => $id, 'name' => $name, 'nest_id' => 1, 'startup' => 'java -jar server.jar',
                'docker_images' => json_encode(['Java 25' => 'ghcr.io/pterodactyl/yolks:java_25']), 'script_install' => 'trusted fixture',
                'script_container' => 'trusted-installer', 'script_entry' => 'bash']);
        }
        foreach ([1 => 'VELOCITY_VERSION', 2 => 'PROJECT_ID', 3 => 'VERSION'] as $id => $name) {
            DB::table('egg_variables')->insert(['id' => $id, 'egg_id' => min($id, 2), 'env_variable' => $name,
                'name' => $name, 'default_value' => '', 'rules' => 'nullable|string']);
        }
        DB::table('servers')->insert(['id' => 1, 'uuid' => 'bfc20cb9-9ae8-4843-bb59-1a0a94dc7aa5', 'owner_id' => 1,
            'node_id' => 2, 'nest_id' => 1, 'egg_id' => 1, 'allocation_id' => 16, 'installed_at' => now(), 'image' => 'original-image',
            'startup' => 'original-startup', 'skip_scripts' => false, 'backup_limit' => 1]);
        DB::table('users')->insert(['id' => 1, 'root_admin' => false, 'uuid' => 'd466ce14-3446-4fd2-bef9-d420d135200b']);
        DB::table('server_variables')->insert(['server_id' => 1, 'variable_id' => 1, 'variable_value' => 'private-original-fixture']);
        DB::table('beacon_content_installations')->insert(['server_id' => 1]);

        $this->attachWings();
        $this->change = app(ServerSoftwareChange::class);
        $this->workflow = app(ServerSoftwareChangeWorkflow::class);
    }

    protected function tearDown(): void
    {
        Model::setEventDispatcher($this->modelEvents);
        DB::purge('software_change_test');
        \Mockery::close();
        parent::tearDown();
    }

    public function testSwitchKeepsIdentityAndPublishesVerifiedCurseForgeRuntime(): void
    {
        $operation = $this->start();
        $this->assertSame($operation->uuid, $this->start()->uuid);
        Bus::assertDispatchedTimes(ChangeServerSoftwareJob::class, 1);
        $this->assertSame('installing', $this->server()->status);
        $this->step($operation);
        $this->assertSame(['stop'], $this->calls);
        $this->step($operation);
        $this->assertSame(['stop', 'backup'], $this->calls);
        $this->step($operation);
        $this->assertSame(['stop', 'backup'], $this->calls);
        $this->completeBackup();
        $this->step($operation);
        $this->assertStringNotContainsString('private-original-fixture', json_encode($operation->refresh()->payload, JSON_THROW_ON_ERROR));
        $this->step($operation);
        $this->step($operation);
        $this->assertSame(['stop', 'backup', 'clear', 'install'], $this->calls);
        $this->assertTrue($this->change->installed($this->server(), true, true));
        $this->step($operation);
        $this->step($operation);
        $this->assertTrue($this->step($operation));
        $server = $this->server();
        $this->assertSame(16, $server->allocation_id);
        $this->assertSame('bfc20cb9-9ae8-4843-bb59-1a0a94dc7aa5', $server->uuid);
        $this->assertSame('ghcr.io/pterodactyl/yolks:java_17', $server->image);
        $this->assertSame('forge', app(ContentRuntimeResolver::class)->resolve($server)['loader']);
        $this->assertSame(0, DB::table('beacon_content_installations')->count());
        $this->assertFalse(Backup::query()->sole()->is_locked);
        $this->assertSame('succeeded', $operation->refresh()->status);
    }

    public function testInstallerFailureRestoresFilesAndOriginalRuntimeAndKeepsManagedRecords(): void
    {
        $operation = $this->start();
        $this->step($operation);
        $this->step($operation);
        $this->completeBackup();
        $this->step($operation);
        $this->step($operation);
        $this->step($operation);
        $this->assertTrue($this->change->installed($this->server(), false, true));
        $this->assertTrue($this->change->installed($this->server(), true, true));
        $this->step($operation);
        $this->step($operation);
        $this->assertSame('restoring_backup', $this->server()->status);
        $this->assertTrue($this->change->restored(Backup::query()->sole(), true));
        $this->step($operation);
        $this->assertTrue($this->step($operation));
        $this->assertSame(['stop', 'backup', 'clear', 'install', 'sync', 'restore', 'start'], $this->calls);
        $this->assertSame('original-image', $this->server()->image);
        $this->assertSame('private-original-fixture', DB::table('server_variables')->sole()->variable_value);
        $this->assertSame(1, DB::table('beacon_content_installations')->count());
        $this->assertNull($this->server()->status);
        $this->assertSame('failed', $operation->refresh()->status);
    }

    public function testFailedBackupNeverClearsTheServer(): void
    {
        $operation = $this->start();
        $this->step($operation);
        $this->step($operation);
        Backup::query()->update(['completed_at' => now()]);
        try {
            $this->step($operation);
            $this->fail('Failed backup was accepted');
        } catch (\RuntimeException $exception) {
            $this->workflow->failed($operation, $exception);
        }
        $this->assertSame(['stop', 'backup', 'start'], $this->calls);
        $this->assertSame(1, $this->server()->egg_id);
        $this->assertNull($this->server()->status);
    }

    public function testLateInstallCallbackKeepsManualRecoveryLocked(): void
    {
        $operation = $this->start();
        $this->step($operation);
        $this->step($operation);
        $this->completeBackup();
        $this->step($operation);
        $this->step($operation);
        $this->step($operation);
        $operation->refresh();
        $operation->forceFill(['payload' => array_replace($operation->payload, [
            'phase_started' => now()->subHours(2)->timestamp,
        ])])->save();

        $this->assertTrue($this->step($operation));
        $this->assertSame('manual_recovery', $operation->refresh()->error_code);
        $this->assertTrue($this->change->installed($this->server(), true, true));
        $this->assertSame('installing', $this->server()->status);
        $this->assertArrayNotHasKey('install_succeeded', $operation->refresh()->payload);
        $this->assertTrue(Backup::query()->sole()->is_locked);
    }

    public function testContentOperationCannotStartWithAStaleServerDuringTheChange(): void
    {
        $stale = $this->server();
        $this->start();

        $this->expectException(ConflictHttpException::class);
        $this->expectExceptionMessage('Wait for the active software change before modifying this server.');
        app(StartContentOperationService::class)->handle(
            User::query()->findOrFail(1),
            $stale,
            'plugin.install',
            'other-correlation',
            'other-key',
            []
        );
    }

    public function testNonOwnerCannotStartAChange(): void
    {
        $this->expectException(HttpException::class);
        $this->change->submit(
            (new User())->forceFill(['id' => 2, 'root_admin' => false]),
            $this->server(),
            ['target' => 'paper'],
            '624317ef-4d5e-4067-857e-ba679faa373d',
            'unauthorized'
        );
    }

    public function testOwnEggAndUnapprovedTargetsAreOmitted(): void
    {
        config()->set('beacon.software_change.targets', ['velocity', 'paper', 'custom-egg']);
        $this->assertSame([['key' => 'paper', 'name' => 'Paper']], app(ServerSoftwareCatalog::class)->options($this->server()));
        $this->expectException(ConflictHttpException::class);
        $this->start();
    }

    private function attachWings(): void
    {
        $revocation = \Mockery::mock(DaemonRevocationRepository::class);
        $revocation->allows('setServer')->andReturnSelf();
        $revocation->allows('deauthorize')->with('d466ce14-3446-4fd2-bef9-d420d135200b', ['bfc20cb9-9ae8-4843-bb59-1a0a94dc7aa5']);
        app()->instance(DaemonRevocationRepository::class, $revocation);
        $server = \Mockery::mock(DaemonServerRepository::class);
        $server->allows('setServer')->andReturnSelf();
        $server->allows('getDetails')->andReturnUsing(fn () => ['state' => $this->state]);
        $server->allows('reinstall')->andReturnUsing(function () {
            $this->calls[] = 'install';
            $this->assertSame(2, $this->server()->egg_id);
            $this->assertSame([], $this->contents);
        });
        $server->allows('sync')->andReturnUsing(function () { $this->calls[] = 'sync'; });
        app()->instance(DaemonServerRepository::class, $server);
        $power = \Mockery::mock(DaemonPowerRepository::class);
        $power->allows('setServer')->andReturnSelf();
        $power->allows('send')->andReturnUsing(function ($action) {
            $this->calls[] = $action;
            $this->state = $action === 'stop' ? 'offline' : 'running';

            return new \GuzzleHttp\Psr7\Response(202);
        });
        app()->instance(DaemonPowerRepository::class, $power);
        $files = \Mockery::mock(DaemonFileRepository::class);
        $files->allows('setServer')->andReturnSelf();
        $files->allows('getDirectory')->with('/')->andReturnUsing(fn () => array_map(
            fn ($name) => ['name' => $name, 'file' => true, 'symlink' => false, 'size' => 100],
            $this->contents,
        ));
        $files->allows('deleteFiles')->with('/', ['velocity.toml', 'plugins'])->andReturnUsing(function () {
            $this->calls[] = 'clear';
            $this->contents = [];
            $this->assertTrue(Backup::query()->sole()->is_successful);

            return new \GuzzleHttp\Psr7\Response(204);
        });
        $files->allows('getContent')->with('/client.manifest.json', 1048576)->andReturn(
            '{"minecraft":{"version":"1.20.1","modLoaders":[{"primary":true,"id":"forge-47.4.10"}]}}'
        );
        app()->instance(DaemonFileRepository::class, $files);
        $backup = \Mockery::mock(InitiateBackupService::class);
        $backup->allows('setIsLocked')->with(true)->andReturnSelf();
        $backup->allows('setIgnoredFiles')->with(['!**'])->andReturnSelf();
        $backup->allows('handle')->andReturnUsing(function () {
            $this->calls[] = 'backup';

            return Backup::query()->create(['server_id' => 1, 'uuid' => 'd0546db1-59bf-4f6f-a97c-83191d32761e',
                'disk' => 'wings', 'name' => 'Safety', 'is_locked' => true, 'ignored_files' => ['!**']]);
        });
        app()->instance(InitiateBackupService::class, $backup);
        $restore = \Mockery::mock(DaemonBackupRepository::class);
        $restore->allows('setServer')->andReturnSelf();
        $restore->allows('restore')->with(\Mockery::type(Backup::class), null, true)->andReturnUsing(function () {
            $this->calls[] = 'restore';
            $this->contents = ['velocity.toml', 'plugins'];

            return new \GuzzleHttp\Psr7\Response(202);
        });
        app()->instance(DaemonBackupRepository::class, $restore);
    }

    private function step(BeaconOperation $operation): bool
    {
        if (($operation->refresh()->payload['phase'] ?? null) === 'verify') {
            $this->contents = ['client.manifest.json'];
        }

        return $this->workflow->process($operation->fresh());
    }

    private function start(): BeaconOperation
    {
        return $this->change->submit(
            User::query()->findOrFail(1),
            $this->server(),
            ['target' => 'curseforge', 'project_id' => '123', 'file_id' => 'latest'],
            '624317ef-4d5e-4067-857e-ba679faa373d',
            'software-change-key'
        );
    }

    private function server(): Server
    {
        return Server::query()->findOrFail(1);
    }

    private function completeBackup(): void
    {
        Backup::query()->update(['completed_at' => now(), 'is_successful' => true, 'bytes' => 100, 'checksum' => 'sha1:fixture']);
    }
}
