<?php

use Pterodactyl\Enum\ResourceLimit;
use Illuminate\Support\Facades\Route;
use Pterodactyl\Http\Controllers\Api\Client;
use Pterodactyl\Http\Middleware\Activity\ServerSubject;
use Pterodactyl\Http\Middleware\Activity\AccountSubject;
use Pterodactyl\Http\Middleware\RequireTwoFactorAuthentication;
use Pterodactyl\Http\Middleware\Api\Beacon\RequireBeaconRequestMetadata;
use Pterodactyl\Http\Middleware\Api\Client\Server\ResourceBelongsToServer;
use Pterodactyl\Http\Middleware\Api\Client\Server\AuthenticateServerAccess;

/*
|--------------------------------------------------------------------------
| Client Control API
|--------------------------------------------------------------------------
|
| Endpoint: /api/client
|
*/
Route::get('/', [Client\ClientController::class, 'index'])->name('api:client.index');
Route::get('/permissions', [Client\ClientController::class, 'permissions']);

Route::prefix('/account')->middleware(AccountSubject::class)->group(function () {
    Route::prefix('/')->withoutMiddleware(RequireTwoFactorAuthentication::class)->group(function () {
        Route::get('/', [Client\AccountController::class, 'index'])->name('api:client.account');
        Route::get('/two-factor', [Client\TwoFactorController::class, 'index']);
        Route::post('/two-factor', [Client\TwoFactorController::class, 'store']);
        Route::post('/two-factor/disable', [Client\TwoFactorController::class, 'delete']);
    });

    Route::put('/email', [Client\AccountController::class, 'updateEmail'])
        ->middleware('throttle')
        ->name('api:client.account.update-email');
    Route::put('/password', [Client\AccountController::class, 'updatePassword'])->name('api:client.account.update-password');

    Route::get('/activity', Client\ActivityLogController::class)->name('api:client.account.activity');

    Route::get('/api-keys', [Client\ApiKeyController::class, 'index']);
    Route::post('/api-keys', [Client\ApiKeyController::class, 'store']);
    Route::delete('/api-keys/{identifier}', [Client\ApiKeyController::class, 'delete']);

    Route::prefix('/ssh-keys')->group(function () {
        Route::get('/', [Client\SSHKeyController::class, 'index']);
        Route::post('/', [Client\SSHKeyController::class, 'store']);
        Route::post('/remove', [Client\SSHKeyController::class, 'delete']);
    });
});

/*
|--------------------------------------------------------------------------
| Client Control API
|--------------------------------------------------------------------------
|
| Endpoint: /api/client/servers/{server}
|
*/
Route::group([
    'prefix' => '/servers/{server}',
    'middleware' => [
        ServerSubject::class,
        AuthenticateServerAccess::class,
        ResourceBelongsToServer::class,
    ],
], function () {
    Route::get('/', [Client\Servers\ServerController::class, 'index'])->name('api:client:server.view');
    Route::middleware([ResourceLimit::Websocket->middleware()])
        ->get('/websocket', Client\Servers\WebsocketController::class)
        ->name('api:client:server.ws');
    Route::get('/resources', Client\Servers\ResourceUtilizationController::class)->name('api:client:server.resources');
    Route::get('/activity', Client\Servers\ActivityLogController::class)->name('api:client:server.activity');

    Route::get('/beacon/configuration', [Client\Servers\BeaconConfigurationController::class, 'show']);
    Route::put('/beacon/configuration', [Client\Servers\BeaconConfigurationController::class, 'update']);
    Route::prefix('/beacon/software-change')->group(function () {
        Route::get('/context', [Client\Servers\BeaconSoftwareChangeController::class, 'context'])
            ->middleware('throttle:api.beacon.content')->name('api:beacon.software-change.context');
        Route::get('/operations/{operationUuid}', [Client\Servers\BeaconSoftwareChangeController::class, 'operation'])
            ->middleware('throttle:api.beacon.poll')->name('api:beacon.software-change.operation');
        Route::post('/', [Client\Servers\BeaconSoftwareChangeController::class, 'store'])
            ->middleware(['throttle:api.beacon.content', RequireBeaconRequestMetadata::class])->name('api:beacon.software-change.store');
    });

    // Read-only compatibility for already-dispatched legacy content jobs. No old installer mutations.
    Route::get('/beacon/content/operations/{operationUuid}', [Client\Servers\BeaconContentController::class, 'operation'])
        ->middleware('throttle:api.beacon.poll')->name('api:beacon.content.operation');

    Route::group(['prefix' => '/beacon/addons'], function () {
        Route::middleware('throttle:api.beacon.content')->group(function () {
            Route::get('/context', [Client\Servers\BeaconAddonController::class, 'context']);
            Route::get('/search', [Client\Servers\BeaconAddonController::class, 'search']);
            Route::get('/projects/{projectId}/versions', [Client\Servers\BeaconAddonController::class, 'versions']);
            Route::middleware(RequireBeaconRequestMetadata::class)->group(function () {
                Route::post('/preview', [Client\Servers\BeaconAddonController::class, 'preview']);
                Route::post('/install', [Client\Servers\BeaconAddonController::class, 'install']);
                Route::delete('/installations/{installationId}', [Client\Servers\BeaconAddonController::class, 'uninstall']);
            });
        });
        Route::get('/operations/{operationUuid}', [Client\Servers\BeaconAddonController::class, 'operation'])->middleware('throttle:api.beacon.poll');
    });

    Route::group(['prefix' => '/beacon/plugins'], function () {
        Route::middleware('throttle:api.beacon.content')->group(function () {
            Route::get('/context', [Client\Servers\BeaconPluginController::class, 'context'])
                ->name('api:beacon.plugins.context');
            Route::get('/installations', [Client\Servers\BeaconPluginController::class, 'index']);
            Route::get('/file-inventory', [Client\Servers\BeaconPluginController::class, 'fileInventory']);
            Route::get('/search', [Client\Servers\BeaconPluginController::class, 'search']);
            Route::get('/projects/{projectId}/versions', [Client\Servers\BeaconPluginController::class, 'versions']);
            Route::get('/plan', [Client\Servers\BeaconPluginController::class, 'plan']);
            Route::get('/history', [Client\Servers\BeaconPluginController::class, 'history'])
                ->name('api:beacon.plugins.history');

            Route::middleware(RequireBeaconRequestMetadata::class)->group(function () {
                Route::post('/install', [Client\Servers\BeaconPluginController::class, 'install']);
                Route::post('/installations/{installationId}/update', [Client\Servers\BeaconPluginController::class, 'update']);
                Route::post('/installations/{installationId}/reinstall', [Client\Servers\BeaconPluginController::class, 'reinstall']);
                Route::delete('/installations/{installationId}', [Client\Servers\BeaconPluginController::class, 'uninstall']);
            });
        });

        Route::get('/operations/{operationUuid}', [Client\Servers\BeaconPluginController::class, 'operation'])
            ->middleware('throttle:api.beacon.poll')
            ->name('api:beacon.plugins.operation');
    });

    Route::group(['prefix' => '/beacon/modpacks'], function () {
        Route::middleware('throttle:api.beacon.content')->group(function () {
            Route::get('/context', [Client\Servers\BeaconModpackController::class, 'context'])
                ->name('api:beacon.modpacks.context');
            Route::get('/history', [Client\Servers\BeaconModpackController::class, 'history'])
                ->name('api:beacon.modpacks.history');

            // Retired picker: keep read-only history/polling for previously dispatched operations.
        });

        Route::get('/operations/{operationUuid}', [Client\Servers\BeaconModpackController::class, 'operation'])
            ->middleware('throttle:api.beacon.poll')
            ->name('api:beacon.modpacks.operation');
    });

    Route::group(['prefix' => '/beacon/mods'], function () {
        Route::middleware('throttle:api.beacon.content')->group(function () {
            Route::get('/context', [Client\Servers\BeaconModController::class, 'context'])
                ->name('api:beacon.mods.context');
            Route::get('/installations', [Client\Servers\BeaconModController::class, 'index']);
            Route::get('/file-inventory', [Client\Servers\BeaconModController::class, 'fileInventory']);
            Route::get('/search', [Client\Servers\BeaconModController::class, 'search']);
            Route::get('/projects/{projectId}/versions', [Client\Servers\BeaconModController::class, 'versions']);
            Route::get('/plan', [Client\Servers\BeaconModController::class, 'plan']);
            Route::get('/history', [Client\Servers\BeaconModController::class, 'history'])
                ->name('api:beacon.mods.history');

            Route::middleware(RequireBeaconRequestMetadata::class)->group(function () {
                Route::post('/install', [Client\Servers\BeaconModController::class, 'install']);
                Route::post('/installations/{installationId}/update', [Client\Servers\BeaconModController::class, 'update']);
                Route::post('/installations/{installationId}/reinstall', [Client\Servers\BeaconModController::class, 'reinstall']);
                Route::delete('/installations/{installationId}', [Client\Servers\BeaconModController::class, 'uninstall']);
            });
        });

        Route::get('/operations/{operationUuid}', [Client\Servers\BeaconModController::class, 'operation'])
            ->middleware('throttle:api.beacon.poll')
            ->name('api:beacon.mods.operation');
    });

    Route::group([
        'prefix' => '/beacon/minecraft-services',
        'middleware' => RequireBeaconRequestMetadata::class,
    ], function () {
        Route::middleware('throttle:api.beacon.content')->group(function () {
            Route::get('/context', [Client\Servers\BeaconMinecraftServiceController::class, 'context'])
                ->name('api:beacon.minecraft-services.context');
            Route::get('/history', [Client\Servers\BeaconMinecraftServiceController::class, 'history'])
                ->name('api:beacon.minecraft-services.history');
            Route::post('/actions', [Client\Servers\BeaconMinecraftServiceController::class, 'mutate']);
        });

        Route::get('/operations/{operationUuid}', [Client\Servers\BeaconMinecraftServiceController::class, 'operation'])
            ->middleware('throttle:api.beacon.poll')
            ->name('api:beacon.minecraft-services.operation');
    });

    Route::post('/command', [Client\Servers\CommandController::class, 'index']);
    Route::post('/power', [Client\Servers\PowerController::class, 'index']);

    Route::group(['prefix' => '/databases'], function () {
        Route::get('/', [Client\Servers\DatabaseController::class, 'index']);
        Route::middleware([ResourceLimit::Database->middleware()])
            ->post('/', [Client\Servers\DatabaseController::class, 'store']);
        Route::post('/{database}/rotate-password', [Client\Servers\DatabaseController::class, 'rotatePassword']);
        Route::delete('/{database}', [Client\Servers\DatabaseController::class, 'delete']);
    });

    Route::group(['prefix' => '/files'], function () {
        Route::get('/list', [Client\Servers\FileController::class, 'directory']);
        Route::get('/contents', [Client\Servers\FileController::class, 'contents']);
        Route::get('/download', [Client\Servers\FileController::class, 'download']);
        Route::put('/rename', [Client\Servers\FileController::class, 'rename']);
        Route::post('/copy', [Client\Servers\FileController::class, 'copy']);
        Route::post('/write', [Client\Servers\FileController::class, 'write']);
        Route::post('/compress', [Client\Servers\FileController::class, 'compress']);
        Route::post('/decompress', [Client\Servers\FileController::class, 'decompress']);
        Route::post('/delete', [Client\Servers\FileController::class, 'delete']);
        Route::post('/create-folder', [Client\Servers\FileController::class, 'create']);
        Route::post('/chmod', [Client\Servers\FileController::class, 'chmod']);
        Route::middleware([ResourceLimit::FilePull->middleware()])
            ->post('/pull', [Client\Servers\FileController::class, 'pull']);
        Route::get('/upload', Client\Servers\FileUploadController::class);
    });

    Route::group(['prefix' => '/schedules'], function () {
        Route::get('/', [Client\Servers\ScheduleController::class, 'index']);
        Route::middleware([ResourceLimit::Schedule->middleware()])
            ->post('/', [Client\Servers\ScheduleController::class, 'store']);
        Route::get('/{schedule}', [Client\Servers\ScheduleController::class, 'view']);
        Route::post('/{schedule}', [Client\Servers\ScheduleController::class, 'update']);
        Route::post('/{schedule}/execute', [Client\Servers\ScheduleController::class, 'execute']);
        Route::delete('/{schedule}', [Client\Servers\ScheduleController::class, 'delete']);

        Route::post('/{schedule}/tasks', [Client\Servers\ScheduleTaskController::class, 'store']);
        Route::post('/{schedule}/tasks/{task}', [Client\Servers\ScheduleTaskController::class, 'update']);
        Route::delete('/{schedule}/tasks/{task}', [Client\Servers\ScheduleTaskController::class, 'delete']);
    });

    Route::group(['prefix' => '/network'], function () {
        Route::get('/allocations', [Client\Servers\NetworkAllocationController::class, 'index']);
        Route::middleware([ResourceLimit::Allocation->middleware()])
            ->post('/allocations', [Client\Servers\NetworkAllocationController::class, 'store']);
        Route::post('/allocations/{allocation}', [Client\Servers\NetworkAllocationController::class, 'update']);
        Route::post('/allocations/{allocation}/primary', [Client\Servers\NetworkAllocationController::class, 'setPrimary']);
        Route::delete('/allocations/{allocation}', [Client\Servers\NetworkAllocationController::class, 'delete']);
    });

    Route::group(['prefix' => '/users'], function () {
        Route::get('/', [Client\Servers\SubuserController::class, 'index']);
        Route::middleware([ResourceLimit::Subuser->middleware()])
            ->post('/', [Client\Servers\SubuserController::class, 'store']);
        Route::get('/{user}', [Client\Servers\SubuserController::class, 'view']);
        Route::post('/{user}', [Client\Servers\SubuserController::class, 'update']);
        Route::delete('/{user}', [Client\Servers\SubuserController::class, 'delete']);
    });

    Route::group(['prefix' => '/backups'], function () {
        Route::get('/', [Client\Servers\BackupController::class, 'index']);
        Route::post('/', [Client\Servers\BackupController::class, 'store']);
        Route::get('/{backup}', [Client\Servers\BackupController::class, 'view']);
        Route::get('/{backup}/download', [Client\Servers\BackupController::class, 'download']);
        Route::post('/{backup}/lock', [Client\Servers\BackupController::class, 'toggleLock']);
        Route::middleware([ResourceLimit::Backup->middleware()])
            ->post('/{backup}/restore', [Client\Servers\BackupController::class, 'restore']);
        Route::delete('/{backup}', [Client\Servers\BackupController::class, 'delete']);
    });

    Route::group(['prefix' => '/startup'], function () {
        Route::get('/', [Client\Servers\StartupController::class, 'index']);
        Route::get('/modpack', [Pterodactyl\Http\Controllers\ModpackProjectLookupController::class, 'client'])
            ->middleware('throttle:api.beacon.content');
        Route::put('/variable', [Client\Servers\StartupController::class, 'update']);
    });

    Route::group(['prefix' => '/settings'], function () {
        Route::post('/sftp-alias', Client\Servers\SftpAliasController::class);
        Route::post('/rename', [Client\Servers\SettingsController::class, 'rename']);
        Route::post('/reinstall', [Client\Servers\SettingsController::class, 'reinstall']);
        Route::get('/reinstall/context', [Client\Servers\SettingsController::class, 'reinstallContext'])
            ->middleware('throttle:api.beacon.content');
        Route::put('/docker-image', [Client\Servers\SettingsController::class, 'dockerImage']);
    });
});
