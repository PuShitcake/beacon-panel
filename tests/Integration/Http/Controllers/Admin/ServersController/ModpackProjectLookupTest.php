<?php

namespace Pterodactyl\Tests\Integration\Http\Controllers\Admin\ServersController;

use Pterodactyl\Models\User;
use Pterodactyl\Tests\TestCase;
use Illuminate\Support\Facades\Http;
use PHPUnit\Framework\Attributes\DataProvider;

class ModpackProjectLookupTest extends TestCase
{
    private const PATH = '/admin/servers/new/modpack';

    public function setUp(): void
    {
        parent::setUp();
        config()->set([
            'beacon.modpacks.providers.curseforge.enabled' => true,
            'beacon.modpacks.providers.curseforge.api_key' => 'test-key',
            'cache.default' => 'array',
            'session.driver' => 'array',
        ]);
        Http::preventStrayRequests();
    }

    private function authenticate(bool $admin = true): void
    {
        $this->actingAs((new User())->forceFill([
            'id' => 1,
            'uuid' => '11111111-1111-4111-8111-111111111111',
            'root_admin' => $admin,
            'use_totp' => true,
            'password' => 'test-password-hash',
        ]));
    }

    private function fakeProject(array $overrides = []): void
    {
        Http::fake([
            'https://api.curseforge.com/v1/mods/123456' => Http::response(['data' => array_replace([
                'id' => 123456, 'gameId' => 432, 'classId' => 4471, 'name' => 'Example Modpack',
                'mainFileId' => 654321,
            ], $overrides)]),
            'https://api.curseforge.com/v1/mods/123456/files/654321' => Http::response(['data' => [
                'id' => 654321, 'modId' => 123456, 'displayName' => 'Example Modpack 1.2.3',
            ]]),
            'https://api.curseforge.com/v1/mods/123456/files/345678' => Http::response(['data' => [
                'id' => 345678, 'modId' => 123456, 'displayName' => 'Example Modpack 1.0.0',
            ]]),
            'https://api.curseforge.com/v1/mods/123456/files/999999' => Http::response(['data' => [
                'id' => 999999, 'modId' => 987654, 'displayName' => 'Other Modpack',
            ]]),
        ]);
    }

    public function testAdminCanLookUpOnlyTheNameOfAMinecraftModpack(): void
    {
        $this->authenticate();
        $this->fakeProject();
        $this->getJson(self::PATH . '?project_id=123456')
            ->assertOk()->assertExactJson(['name' => 'Example Modpack']);
        Http::assertSent(fn ($request) => $request->hasHeader('x-api-key', 'test-key'));
    }

    public function testRegularUsersCannotCallTheProvider(): void
    {
        $this->authenticate(false);
        Http::fake();
        $this->getJson(self::PATH . '?project_id=123456')->assertForbidden();
        Http::assertNothingSent();
    }

    public function testFileLookupUsesSelectedReleaseOrMainFile(): void
    {
        $this->authenticate();
        $this->fakeProject();
        $this->getJson(self::PATH . '?project_id=123456&file_id=345678')
            ->assertOk()->assertExactJson(['name' => 'Example Modpack 1.0.0']);
        $this->getJson(self::PATH . '?project_id=123456&file_id=latest')
            ->assertOk()->assertExactJson(['name' => 'Example Modpack 1.2.3']);
        $this->getJson(self::PATH . '?project_id=123456&file_id=999999')
            ->assertNotFound();
    }

    public function testInvalidIdsAreRejectedBeforeLookup(): void
    {
        $this->authenticate();
        Http::fake();
        $this->getJson(self::PATH . '?project_id=zip')->assertUnprocessable();
        $this->getJson(self::PATH . '?project_id=123456&file_id=bad')->assertUnprocessable();
        Http::assertNothingSent();
    }

    #[DataProvider('otherProjects')]
    public function testOtherProjectsAreNotReturnedAsModpacks(array $overrides): void
    {
        $this->authenticate();
        $this->fakeProject($overrides);
        $this->getJson(self::PATH . '?project_id=123456')->assertNotFound();
    }

    public static function otherProjects(): array
    {
        return [
            'mod' => [['classId' => 6]],
            'different game' => [['gameId' => 78022]],
            'different project ID' => [['id' => 123457]],
        ];
    }

    public function testMissingCredentialsPreventLookup(): void
    {
        $this->authenticate();
        config()->set('beacon.modpacks.providers.curseforge.api_key', '');
        Http::fake();
        $this->getJson(self::PATH . '?project_id=123456')->assertServiceUnavailable();
        Http::assertNothingSent();
    }

    public function testProviderFailureReturnsASanitizedMessage(): void
    {
        $this->authenticate();
        Http::fake(['https://api.curseforge.com/v1/mods/123456' => Http::response('provider error', 403)]);
        $this->getJson(self::PATH . '?project_id=123456')
            ->assertStatus(502)->assertExactJson(['message' => 'Could not look up this modpack. Check the Project ID or try again later.']);
    }

    public function testLookupsUseTheContentRateLimit(): void
    {
        $this->authenticate();
        config()->set('beacon.rate_limit.content', 1);
        $this->fakeProject();
        $this->getJson(self::PATH . '?project_id=123456')->assertOk();
        $this->getJson(self::PATH . '?project_id=123456')->assertTooManyRequests();
    }
}
