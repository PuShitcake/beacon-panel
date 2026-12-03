<?php

namespace Pterodactyl\Http\Requests\Api\Client\Servers;

use Pterodactyl\Models\Server;
use Pterodactyl\Http\Requests\Api\Client\ClientApiRequest;

class BeaconSoftwareChangeRequest extends ClientApiRequest
{
    public function authorize(): bool
    {
        $server = $this->route()->parameter('server');

        return $server instanceof Server && ($this->user()->root_admin || $server->owner_id === $this->user()->id);
    }

    public function rules(): array
    {
        if (!$this->isMethod('POST')) {
            return [];
        }

        return [
            'target' => 'required|string|max:32',
            'project_id' => ['required_if:target,curseforge', 'prohibited_unless:target,curseforge', 'string', 'regex:/^[1-9][0-9]{0,18}$/D'],
            'file_id' => ['sometimes', 'prohibited_unless:target,curseforge', 'string', 'regex:/^(?:[1-9][0-9]{0,18}|latest)$/D'],
            'acknowledged' => 'accepted',
            'without_backup' => 'sometimes|accepted',
        ];
    }
}
