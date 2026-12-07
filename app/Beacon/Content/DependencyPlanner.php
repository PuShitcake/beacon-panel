<?php

namespace Pterodactyl\Beacon\Content;

use Pterodactyl\Beacon\Content\Providers\ContentProvider;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Pterodactyl\Beacon\Content\Exceptions\ProviderResponseException;

class DependencyPlanner
{
    private array $planned = [];
    private array $optional = [];
    private array $incompatible = [];
    private int $totalBytes = 0;
    private ContentProvider $activeProvider;

    public function __construct(private ContentProvider $provider)
    {
    }

    public function handle(string $versionId, string $gameVersion, string $loader, string $projectType, string $providerKey = 'modrinth', ?ContentProvider $provider = null, bool $allowBetaDependencies = false): array
    {
        $this->planned = [];
        $this->optional = [];
        $this->incompatible = [];
        $this->totalBytes = 0;
        $this->activeProvider = $provider ?? $this->provider;
        $this->visit($versionId, $gameVersion, $loader, $projectType, 0, $allowBetaDependencies);

        return [
            'provider' => $providerKey,
            'project_type' => $projectType,
            'loader' => $loader,
            'game_version' => $gameVersion,
            'files' => array_values($this->planned),
            'optional_dependencies' => array_values($this->optional),
            'incompatible_dependencies' => array_values($this->incompatible),
            'total_bytes' => $this->totalBytes,
        ];
    }

    private function visit(string $versionId, string $gameVersion, string $loader, string $projectType, int $depth, bool $allowBetaDependencies): void
    {
        if ($depth > config('beacon.content.max_dependency_depth')) {
            throw new ConflictHttpException('The dependency graph exceeds the configured depth limit.');
        }
        if (isset($this->planned[$versionId])) {
            return;
        }
        if (count($this->planned) >= config('beacon.content.max_dependencies')) {
            throw new ConflictHttpException('The dependency graph exceeds the configured file limit.');
        }

        $version = $this->activeProvider->version($versionId);
        if (($version['project_type'] ?? null) !== $projectType || ($version['server_side'] ?? null) === 'unsupported') {
            throw new ConflictHttpException('The selected project cannot run on this server.');
        }
        // Proxy releases are not Minecraft versions. These adapters provide catalog metadata,
        // not byte-level plugin-platform verification or an exact proxy-version guarantee.
        $proxyMetadata = $projectType === 'plugin' && $loader === 'velocity'
            && ($version['compatibility'] ?? null) === 'provider_metadata';
        if ((!$proxyMetadata && !in_array($gameVersion, $version['game_versions'], true)) || !in_array($loader, $version['loaders'], true)) {
            throw new ConflictHttpException('A content version is incompatible with the selected game version or loader.');
        }

        $file = $version['file'];
        if (!is_int($file['size'] ?? null) || $file['size'] < 1 || $file['size'] > PHP_INT_MAX - $this->totalBytes) {
            throw new ConflictHttpException('The installation plan has invalid or unrepresentable file sizes.');
        }
        $this->totalBytes += $file['size'];

        $this->planned[$versionId] = [
            'project_id' => $version['project_id'],
            'project_name' => $version['project_name'],
            'icon_url' => $version['icon_url'],
            'version_id' => $version['id'],
            'name' => $version['name'],
            'version_number' => $version['version_number'],
            'url' => $file['url'],
            'filename' => $file['filename'],
            'size' => $file['size'],
            'sha512' => $file['sha512'],
            ...(isset($file['sha1']) ? ['sha1' => $file['sha1']] : []),
            ...(isset($file['sha256']) ? ['sha256' => $file['sha256']] : []),
            ...(isset($version['review_state']) ? ['review_state' => $version['review_state']] : []),
            ...($proxyMetadata ? ['compatibility' => 'provider_metadata'] : []),
            'dependency' => $depth > 0,
        ];

        foreach ($version['dependencies'] as $dependency) {
            $type = $dependency['dependency_type'] ?? null;
            $dependencyVersion = $dependency['version_id'] ?? null;
            $projectId = $dependency['project_id'] ?? null;

            if ($type === 'incompatible') {
                $this->incompatible[] = array_filter(['version_id' => $dependencyVersion, 'project_id' => $projectId]);
                continue;
            }
            if ($type === 'optional') {
                $this->optional[] = array_filter(['version_id' => $dependencyVersion, 'project_id' => $projectId]);
                continue;
            }
            if ($type !== 'required' && $type !== 'embedded') {
                continue;
            }
            if ($type === 'embedded') {
                continue;
            }

            if (!is_string($dependencyVersion) || $dependencyVersion === '') {
                if (!is_string($projectId) || $projectId === '') {
                    throw new ProviderResponseException('A required dependency has no project or version identifier.');
                }

                $versions = collect($this->activeProvider->versions($projectId, $gameVersion, $loader))
                    ->filter(fn (array $version) => is_string($version['id'] ?? null) && $version['id'] !== '');
                $selectedVersion = $versions->first(fn (array $version) => ($version['version_type'] ?? null) === 'release');
                if ($selectedVersion === null && $allowBetaDependencies) {
                    $selectedVersion = $versions->first(fn (array $version) => ($version['version_type'] ?? null) === 'beta');
                }
                $missingDependencyMessage = $allowBetaDependencies
                    ? 'No compatible release or beta version exists for a required dependency.'
                    : 'No stable compatible version exists for a required dependency.';
                $dependencyVersion = $selectedVersion['id'] ?? throw new ConflictHttpException($missingDependencyMessage);
            }

            $this->visit($dependencyVersion, $gameVersion, $loader, $projectType, $depth + 1, $allowBetaDependencies);
        }
    }
}
