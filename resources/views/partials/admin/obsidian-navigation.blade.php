<header class="obsidian-mobile-bar obsidian-admin-mobile-bar" hidden>
    <button type="button" class="obsidian-nav-item" id="obsidianAdminMenuButton" aria-haspopup="dialog" aria-controls="obsidianAdminSidebar">
        <i class="fa fa-bars" aria-hidden="true"></i> Menu
    </button>
    <a href="{{ route('index') }}" class="obsidian-brand" title="{{ $siteConfiguration['name'] }}">{{ $siteConfiguration['name'] }}</a>
</header>

<dialog class="obsidian-sidebar obsidian-admin-sidebar" id="obsidianAdminSidebar" aria-labelledby="obsidianAdminNavigationTitle">
    <a href="{{ route('index') }}" class="obsidian-brand" title="{{ $siteConfiguration['name'] }}">{{ $siteConfiguration['name'] }}</a>
    <div class="obsidian-drawer-title obsidian-admin-drawer-title">
        <h2 id="obsidianAdminNavigationTitle">Navigation</h2>
        <button type="button" id="obsidianAdminCloseMenu" aria-label="Close navigation">
            <span aria-hidden="true">&times;</span>
        </button>
    </div>
    <div class="obsidian-sidebar-links">
        <a href="{{ route('index') }}" class="obsidian-nav-item">
            <span class="admin-dashboard-icon" aria-hidden="true"><i class="fa fa-server"></i></span> Dashboard
        </a>
        <nav aria-label="Administration">
            @include('partials.admin.sidebar-menu', ['obsidian' => true])
        </nav>
    </div>
    <div class="obsidian-sidebar-footer">
        <a href="{{ route('account') }}" class="obsidian-nav-item">
            <span id="obsidianAdminAvatar" class="obsidian-account-avatar" data-avatar-name="{{ Auth::user()->uuid }}" aria-hidden="true"></span>
            Account
        </a>
        <button type="button" class="obsidian-nav-item" id="obsidianAdminLogoutButton" aria-haspopup="dialog">
            <i class="fa fa-sign-out" aria-hidden="true"></i> Sign Out
        </button>
    </div>
</dialog>

<dialog class="obsidian-admin-logout" id="obsidianAdminLogout" aria-labelledby="obsidianAdminLogoutTitle" aria-describedby="obsidianAdminLogoutDescription">
    <h2 id="obsidianAdminLogoutTitle">Sign out?</h2>
    <p id="obsidianAdminLogoutDescription">You will need to sign in again to access the panel.</p>
    <form action="{{ route('auth.logout') }}" method="POST" class="obsidian-admin-logout-actions">
        @csrf
        <button type="button" id="obsidianAdminCancelLogout" autofocus>Cancel</button>
        <button type="submit">Sign Out</button>
    </form>
</dialog>
