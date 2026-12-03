<?php

namespace Pterodactyl\Tests\Integration\Beacon\Minecraft;

use Pterodactyl\Models\Egg;
use GuzzleHttp\Psr7\Request;
use Pterodactyl\Models\Nest;
use GuzzleHttp\Psr7\Response;
use Pterodactyl\Models\Server;
use Pterodactyl\Tests\TestCase;
use GuzzleHttp\Exception\RequestException;
use Pterodactyl\Repositories\Wings\DaemonFileRepository;
use Pterodactyl\Beacon\Minecraft\MinecraftServiceConfiguration;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Pterodactyl\Exceptions\Http\Connection\DaemonConnectionException;

class MinecraftServiceConfigurationTest extends TestCase
{
    private function javaServer(): Server
    {
        $server = Server::factory()->make();
        $egg = (new Egg())->forceFill(['name' => 'Vanilla Minecraft']);
        $egg->setRelation('nest', (new Nest())->forceFill(['name' => 'Beacon']));
        $server->setRelation('egg', $egg);

        return $server;
    }

    public function testItUpdatesOnlyManagedServicePropertiesAndPreservesOtherLines(): void
    {
        $server = $this->javaServer();
        $original = "# generated\r\nenable-rcon=false\r\nmotd=Keep me\r\n";
        $repository = \Mockery::mock(DaemonFileRepository::class);
        $repository->expects('setServer')->twice()->with($server)->andReturnSelf();
        $repository->expects('getContent')->andReturn($original);
        $repository->expects('putContent')->with('/server.properties', \Mockery::on(function (string $content) {
            return str_contains($content, "enable-rcon=true\r\n")
                && str_contains($content, "rcon.port=25575\r\n")
                && str_contains($content, 'rcon.password=generated-secret')
                && str_contains($content, 'motd=Keep me');
        }));

        $snapshot = (new MinecraftServiceConfiguration($repository))->apply($server, [
            'enable-rcon' => true,
            'rcon.port' => 25575,
            'rcon.password' => 'generated-secret',
        ]);

        $this->assertSame($original, $snapshot);
    }

    public function testItRemovesPortAndPasswordWhenRconIsDisabled(): void
    {
        $server = $this->javaServer();
        $original = "enable-rcon=true\nrcon.port=25575\nrcon.password=secret\nmotd=Keep me\n";
        $repository = \Mockery::mock(DaemonFileRepository::class);
        $repository->expects('setServer')->twice()->with($server)->andReturnSelf();
        $repository->expects('getContent')->andReturn($original);
        $repository->expects('putContent')->with('/server.properties', \Mockery::on(function (string $content) {
            return str_contains($content, 'enable-rcon=false')
                && !str_contains($content, 'rcon.port=')
                && !str_contains($content, 'rcon.password=')
                && str_contains($content, 'motd=Keep me');
        }));

        (new MinecraftServiceConfiguration($repository))->apply($server, [
            'enable-rcon' => false,
            'rcon.port' => null,
            'rcon.password' => null,
        ]);
    }

    public function testItRejectsPropertiesOutsideItsAllowlist(): void
    {
        $server = $this->javaServer();
        $repository = \Mockery::mock(DaemonFileRepository::class);

        $this->expectException(\InvalidArgumentException::class);
        (new MinecraftServiceConfiguration($repository))->apply($server, ['server-port' => 25566]);
    }

    public function testMissingPropertiesReportedAsWings500ShowsFirstStartInstructions(): void
    {
        $server = $this->javaServer();
        $repository = \Mockery::mock(DaemonFileRepository::class);
        $repository->expects('setServer')->with($server)->andReturnSelf();
        $repository->expects('getContent')->with('/server.properties', 262144)->andThrow($this->wingsFileError());
        $repository->expects('getDirectory')->with('/')->andReturn([['name' => 'server.jar']]);
        $repository->shouldNotReceive('putContent');

        $this->expectException(ConflictHttpException::class);
        $this->expectExceptionMessage('Start the server once from Console to generate server.properties');
        (new MinecraftServiceConfiguration($repository))->inspect($server);
    }

    public function testExistingPropertiesFileDoesNotMaskWings500(): void
    {
        $server = $this->javaServer();
        $repository = \Mockery::mock(DaemonFileRepository::class);
        $repository->expects('setServer')->with($server)->andReturnSelf();
        $error = $this->wingsFileError();
        $repository->expects('getContent')->with('/server.properties', 262144)->andThrow($error);
        $repository->expects('getDirectory')->with('/')->andReturn([['name' => 'server.properties']]);

        $this->expectExceptionObject($error);
        (new MinecraftServiceConfiguration($repository))->inspect($server);
    }

    private function wingsFileError(): DaemonConnectionException
    {
        return new DaemonConnectionException(new RequestException('Wings file read failed.', new Request('GET', '/files/contents'), new Response(500)));
    }
}
