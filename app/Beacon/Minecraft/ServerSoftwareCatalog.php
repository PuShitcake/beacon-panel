<?php

namespace Pterodactyl\Beacon\Minecraft;

use Pterodactyl\Models\Egg;
use Pterodactyl\Models\User;
use Pterodactyl\Models\Server;
use Illuminate\Validation\ValidationException;
use Pterodactyl\Services\Servers\VariableValidatorService;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Pterodactyl\Beacon\Modpacks\NativeCurseForgeInstallationService;

class ServerSoftwareCatalog
{
    private const EGGS = [
        'vanilla' => ['Vanilla Minecraft', 'ghcr.io/pterodactyl/yolks:java_25'],
        'paper' => ['Paper', 'ghcr.io/pterodactyl/yolks:java_25'],
        'paper-geyser' => ['Paper + Geyser + Floodgate', 'ghcr.io/pterodactyl/yolks:java_25'],
        'fabric' => ['Fabric', 'ghcr.io/ptero-eggs/yolks:java_25'],
        'curseforge' => ['CurseForge Generic', null],
        'bedrock' => ['Vanilla Bedrock', 'ghcr.io/parkervcp/yolks:debian'],
        'velocity' => ['Velocity', 'ghcr.io/pterodactyl/yolks:java_25'],
        'tf2' => ['Team Fortress 2', 'ghcr.io/parkervcp/games:source'],
        'gmod' => ["Garry's Mod - Reworked", 'ghcr.io/parkervcp/games:source'],
    ];

    public function __construct(
        private NativeCurseForgeInstallationService $curseForge,
        private VariableValidatorService $variables,
    ) {
    }

    public function supports(Server $server): bool
    {
        $server->loadMissing('egg.nest');

        return $server->egg?->nest?->name === config('beacon.modpacks.nest.name', 'Beacon')
            && in_array($server->egg->name, array_column(self::EGGS, 0), true);
    }

    public function options(Server $server): array
    {
        if (!$this->supports($server)) {
            return [];
        }

        $options = [];
        foreach (array_intersect(array_keys(self::EGGS), config('beacon.software_change.targets', [])) as $target) {
            $egg = $this->egg($server, $target);
            if ($egg && $egg->id !== $server->egg_id) {
                $options[] = ['key' => $target, 'name' => $egg->name];
            }
        }

        return $options;
    }

    public function resolve(Server $server, string $key, array $selection): array
    {
        $egg = $this->supports($server) ? $this->egg($server, $key) : null;
        if (!$egg || $egg->id === $server->egg_id) {
            throw new ConflictHttpException('Select a different server software from the approved Beacon list.');
        }

        $environment = $egg->variables()->pluck('default_value', 'env_variable')->all();
        if ($key === 'curseforge') {
            if (!array_key_exists('PROJECT_ID', $environment) || !array_key_exists('VERSION', $environment)) {
                throw new ConflictHttpException('The CurseForge Egg is missing its modpack settings.');
            }
            $environment = array_replace($environment, $this->curseForge->validateSelection([
                'PROJECT_ID' => $selection['project_id'] ?? '',
                'VERSION' => $selection['file_id'] ?? 'latest',
            ]));
        } elseif ($key === 'gmod') {
            $environment['STEAM_ACC'] = '';
        }
        try {
            $this->variables->setUserLevel(User::USER_LEVEL_ADMIN)->handle($egg->id, $environment);
        } catch (ValidationException) {
            throw new ConflictHttpException('The selected software could not use these installer settings. Check the modpack IDs or ask an administrator to check the Egg defaults.');
        }
        $image = $key === 'curseforge' ? $this->curseForge->initialImage() : self::EGGS[$key][1];

        return [
            'egg' => $egg,
            'image' => $image,
            'environment' => $environment,
            'fingerprint' => hash('sha256', serialize([
                $egg->getKey(), $image, $egg->startup, $egg->copy_script_container, $egg->copy_script_entry,
                $egg->copy_script_install, $egg->updated_at?->timestamp, $environment,
            ])),
        ];
    }

    private function egg(Server $server, string $key): ?Egg
    {
        if (!isset(self::EGGS[$key]) || !in_array($key, config('beacon.software_change.targets', []), true)) {
            return null;
        }
        if ($key === 'curseforge' && trim((string) config('beacon.modpacks.providers.curseforge.api_key')) === '') {
            return null;
        }
        [$name, $image] = self::EGGS[$key];
        $matches = Egg::query()->where('nest_id', $server->egg->nest_id)->where('name', $name)->limit(2)->get();
        $egg = $matches->count() === 1 ? $matches->first() : null;
        $script = $egg?->copy_script_from === null ? $egg : $egg->scriptFrom;
        if (!$egg || $egg->name !== $name || !$egg->startup || !$script?->script_install
            || !$script->script_container || !$script->script_entry
            || ($image !== null && !in_array($image, $egg->docker_images ?? [], true))) {
            return null;
        }

        if ($key === 'gmod') {
            $rules = $egg->variables()->where('env_variable', 'STEAM_ACC')->value('rules');
            if (!is_string($rules) || validator(['token' => ''], ['token' => $rules])->fails()) {
                return null;
            }
        }

        return $egg;
    }
}
