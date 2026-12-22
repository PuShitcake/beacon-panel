<?php

namespace Pterodactyl\Tests\Integration\Api\Client\Server\Startup;

use Pterodactyl\Models\User;
use Pterodactyl\Tests\TestCase;
use Illuminate\Support\Facades\DB;
use Pterodactyl\Models\Permission;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Illuminate\Database\Schema\Blueprint;

class ModpackProjectLookupTest extends TestCase
{
    private const STARTUP = '/api/client/servers/11111111-1111-4111-8111-111111111111/startup';
    private const REINSTALL = '/api/client/servers/11111111-1111-4111-8111-111111111111/settings/reinstall';

    public function setUp(): void
    {
        parent::setUp();
        config()->set([
            'database.default' => 'modpack_lookup_test',
            'database.connections.modpack_lookup_test' => ['driver' => 'sqlite', 'database' => ':memory:', 'prefix' => ''],
            'cache.default' => 'array',
            'session.driver' => 'array',
            'beacon.modpacks.nest.name' => 'Beacon',
            'beacon.modpacks.nest.curseforge_egg' => 'CurseForge Generic',
            'beacon.modpacks.providers.curseforge.enabled' => true,
            'beacon.modpacks.providers.curseforge.api_key' => 'test-key',
        ]);
        $this->assertSame(':memory:', DB::connection()->getDatabaseName());
        foreach ([
            'nests' => ['name'],
            'eggs' => ['name', 'nest_id', 'docker_images'],
            'nodes' => ['maintenance_mode'],
            'allocations' => ['server_id', 'ip', 'port'],
            'servers' => ['uuid', 'uuidShort', 'owner_id', 'egg_id', 'nest_id', 'node_id', 'allocation_id', 'status', 'memory', 'startup'],
            'subusers' => ['server_id', 'user_id', 'permissions'],
            'server_transfers' => ['server_id', 'successful'],
            'egg_variables' => ['egg_id', 'name', 'description', 'env_variable', 'default_value', 'user_viewable', 'user_editable', 'rules'],
            'server_variables' => ['server_id', 'variable_id', 'variable_value'],
            'beacon_content_installations' => ['server_id', 'project_type', 'destination', 'provider', 'project_id', 'project_name', 'version_id', 'filename', 'sha512', 'status', 'disabled_path', 'is_dependency'],
            'beacon_operations' => ['server_id', 'type', 'result'],
        ] as $table => $columns) {
            Schema::create($table, function (Blueprint $schema) use ($columns) {
                $schema->increments('id');
                foreach ($columns as $column) {
                    $schema->text($column)->nullable();
                }
                $schema->timestamps();
            });
        }

        DB::table('nests')->insert(['id' => 1, 'name' => 'Beacon']);
        DB::table('eggs')->insert(['id' => 1, 'name' => 'CurseForge Generic', 'nest_id' => 1, 'docker_images' => '{}']);
        DB::table('nodes')->insert(['id' => 1, 'maintenance_mode' => 0]);
        DB::table('allocations')->insert(['id' => 1, 'server_id' => 1, 'ip' => '127.0.0.1', 'port' => 25565]);
        DB::table('servers')->insert([
            'id' => 1, 'uuid' => '11111111-1111-4111-8111-111111111111', 'uuidShort' => '11111111',
            'owner_id' => 1, 'egg_id' => 1, 'nest_id' => 1, 'node_id' => 1, 'allocation_id' => 1,
            'status' => null, 'memory' => 4096, 'startup' => 'java -jar server.jar',
        ]);
        DB::table('egg_variables')->insert([
            'id' => 1, 'egg_id' => 1, 'name' => 'Modpack Project ID', 'description' => 'Choose a pack.',
            'env_variable' => 'PROJECT_ID', 'default_value' => '', 'user_viewable' => 1, 'user_editable' => 1, 'rules' => 'required|string',
        ]);
        DB::table('server_variables')->insert(['server_id' => 1, 'variable_id' => 1, 'variable_value' => '123456']);
        DB::table('egg_variables')->insert([
            'id' => 2, 'egg_id' => 1, 'name' => 'Modpack File ID', 'description' => 'Choose a release.',
            'env_variable' => 'VERSION', 'default_value' => 'latest', 'user_viewable' => 1, 'user_editable' => 1, 'rules' => 'required|string',
        ]);
        DB::table('server_variables')->insert(['server_id' => 1, 'variable_id' => 2, 'variable_value' => 'latest']);
        Http::preventStrayRequests();
        Http::fake([
            'https://api.curseforge.com/v1/mods/123456' => Http::response(['data' => [
                'id' => 123456, 'gameId' => 432, 'classId' => 4471, 'name' => 'Example Modpack',
                'mainFileId' => 654321,
            ]]),
            'https://api.curseforge.com/v1/mods/123456/files/654321' => Http::response(['data' => [
                'id' => 654321, 'modId' => 123456, 'displayName' => 'Example Modpack 1.2.3',
            ]]),
        ]);
    }

    private function authenticate(int $id): void
    {
        $this->actingAs((new User())->forceFill([
            'id' => $id, 'uuid' => sprintf('11111111-1111-4111-8111-%012d', $id),
            'root_admin' => false, 'use_totp' => true, 'password' => 'test-password-hash',
        ]));
    }

    public function testOwnerCanReadTheLookupCapabilityAndResolveAProject(): void
    {
        $this->authenticate(1);
        $this->getJson(self::STARTUP)->assertOk()->assertJsonPath('meta.modpack_project_lookup', true);
        $this->getJson(self::STARTUP . '/modpack?project_id=123456')
            ->assertOk()->assertExactJson(['name' => 'Example Modpack']);
        Http::assertSentCount(1);
    }

    public function testStartupReadPermissionIsRequiredEvenForASubuser(): void
    {
        DB::table('subusers')->insert(['server_id' => 1, 'user_id' => 2, 'permissions' => json_encode([Permission::ACTION_WEBSOCKET_CONNECT])]);
        $this->authenticate(2);
        $this->getJson(self::STARTUP . '/modpack?project_id=123456')->assertForbidden();
        $this->getJson(self::STARTUP . '/modpack?project_id=123456&file_id=latest')->assertForbidden();
        Http::assertNothingSent();

        DB::table('subusers')->where('user_id', 2)->update(['permissions' => json_encode([Permission::ACTION_STARTUP_READ])]);
        $this->getJson(self::STARTUP . '/modpack?project_id=123456')->assertOk();
        $this->getJson(self::STARTUP . '/modpack?project_id=123456&file_id=latest')
            ->assertOk()->assertExactJson(['name' => 'Example Modpack 1.2.3']);
    }

    public function testUnrelatedUsersCannotLookUpProjects(): void
    {
        $this->authenticate(3);
        $this->getJson(self::STARTUP . '/modpack?project_id=123456')->assertNotFound();
        Http::assertNothingSent();
    }

    public function testLookupIsUnavailableForOtherEggs(): void
    {
        $this->authenticate(1);
        DB::table('eggs')->update(['name' => 'Vanilla Minecraft']);
        $this->getJson(self::STARTUP)->assertOk()->assertJsonPath('meta.modpack_project_lookup', false);
        $this->getJson(self::STARTUP . '/modpack?project_id=123456')->assertNotFound();
        Http::assertNothingSent();
    }

    public function testLookupIsUnavailableForHiddenProjectVariables(): void
    {
        $this->authenticate(1);
        DB::table('egg_variables')->update(['user_viewable' => 0]);
        $this->getJson(self::STARTUP)->assertOk()->assertJsonPath('meta.modpack_project_lookup', false);
        $this->getJson(self::STARTUP . '/modpack?project_id=123456')->assertNotFound();
        Http::assertNothingSent();
    }

    public function testFileLookupRequiresBothVariablesToBeViewable(): void
    {
        $this->authenticate(1);
        DB::table('egg_variables')->where('env_variable', 'VERSION')->update(['user_viewable' => 0]);
        $this->getJson(self::STARTUP . '/modpack?project_id=123456&file_id=latest')->assertNotFound();
        Http::assertNothingSent();
        $this->getJson(self::STARTUP . '/modpack?project_id=123456')->assertOk();
    }

    public function testReinstallModContextAndChoiceRequireTheAppropriatePermissions(): void
    {
        DB::table('beacon_content_installations')->insert([
            'server_id' => 1, 'project_type' => 'mod', 'destination' => 'mods', 'provider' => 'modrinth',
            'project_id' => 'example', 'project_name' => 'Example Mod', 'version_id' => 'v1',
            'filename' => 'example.jar', 'status' => 'installed', 'is_dependency' => 0,
        ]);
        $this->authenticate(1);
        $response = $this->getJson(self::REINSTALL . '/context')->assertOk()
            ->assertJsonPath('data.requires_mod_policy', true)->assertJsonPath('data.can_manage_mods', true)
            ->assertJsonPath('data.mods.0.name', 'Example Mod');
        $revision = $response->json('data.mod_revision');
        $this->assertMatchesRegularExpression('/^[a-f0-9]{64}$/', $revision);
        $this->postJson(self::REINSTALL, ['mod_policy' => 'remove'])->assertUnprocessable();
        DB::table('subusers')->insert(['server_id' => 1, 'user_id' => 2, 'permissions' => json_encode([Permission::ACTION_STARTUP_READ])]);
        $this->authenticate(2);
        $this->getJson(self::REINSTALL . '/context')->assertForbidden();
        DB::table('subusers')->where('user_id', 2)->update(['permissions' => json_encode([Permission::ACTION_SETTINGS_REINSTALL])]);
        $this->getJson(self::REINSTALL . '/context')->assertOk()
            ->assertJsonPath('data.requires_mod_policy', true)->assertJsonPath('data.can_manage_mods', false)
            ->assertJsonPath('data.mods', [])->assertJsonPath('data.mod_revision', null);
        $this->postJson(self::REINSTALL, ['mod_policy' => 'remove', 'mod_revision' => $revision])->assertForbidden();
        $this->authenticate(3);
        $this->getJson(self::REINSTALL . '/context')->assertNotFound();
        $this->assertSame(1, DB::table('beacon_content_installations')->count());
    }
}
