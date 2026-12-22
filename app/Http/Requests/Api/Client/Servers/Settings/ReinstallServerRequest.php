<?php

namespace Pterodactyl\Http\Requests\Api\Client\Servers\Settings;

use Pterodactyl\Models\Permission;
use Pterodactyl\Http\Requests\Api\Client\ClientApiRequest;

class ReinstallServerRequest extends ClientApiRequest
{
    public function permission(): string
    {
        return Permission::ACTION_SETTINGS_REINSTALL;
    }

    public function rules(): array
    {
        return [
            'mod_policy' => 'sometimes|required|string|in:keep,remove',
            'mod_revision' => ['required_with:mod_policy', 'string', 'regex:/^[a-f0-9]{64}$/D'],
        ];
    }
}
