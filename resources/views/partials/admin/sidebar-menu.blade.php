@php
    $sections = [
        'Basic Administration' => [
            ['admin.index', 'Overview', 'home', 'admin.index'],
            ['admin.settings', 'Settings', 'wrench', 'admin.settings*'],
            ['admin.api.index', 'Application API', 'gamepad', 'admin.api*'],
        ],
        'Management' => [
            ['admin.databases', 'Databases', 'database', 'admin.databases*'],
            ['admin.locations', 'Locations', 'globe', 'admin.locations*'],
            ['admin.nodes', 'Nodes', 'sitemap', 'admin.nodes*'],
            ['admin.servers', 'Servers', 'server', 'admin.servers*'],
            ['admin.users', 'Users', 'users', 'admin.users*'],
        ],
        'Service Management' => [
            ['admin.mounts', 'Mounts', 'magic', 'admin.mounts*'],
            ['admin.nests', 'Nests', 'th-large', 'admin.nests*'],
        ],
    ];
@endphp

<ul class="{{ $obsidian ? 'obsidian-admin-links' : 'sidebar-menu' }}">
    @foreach ($sections as $section => $links)
        <li class="header">{{ strtoupper($section) }}</li>
        @foreach ($links as [$route, $label, $icon, $pattern])
            @php($active = request()->routeIs($pattern))
            <li @class(['active' => $active])>
                <a href="{{ route($route) }}" @if($obsidian) @class(['obsidian-nav-item', 'active' => $active]) @endif @if($active) aria-current="page" @endif>
                    <i class="fa fa-{{ $icon }}" aria-hidden="true"></i> <span>{{ $label }}</span>
                </a>
            </li>
        @endforeach
    @endforeach
</ul>
