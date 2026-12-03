(function () {
    'use strict';

    var sidebar = document.getElementById('obsidianAdminSidebar');
    var menuButton = document.getElementById('obsidianAdminMenuButton');
    var logout = document.getElementById('obsidianAdminLogout');
    var desktop = window.matchMedia('(min-width: 900px)');

    function syncNavigation() {
        var obsidian = document.documentElement.dataset.panelTheme === 'obsidian';
        if (sidebar.open) sidebar.close();
        if (obsidian && desktop.matches) sidebar.open = true;
        if (!obsidian && logout.open) logout.close();
    }

    menuButton.addEventListener('click', function () {
        if (!desktop.matches && !sidebar.open) sidebar.showModal();
    });

    document.getElementById('obsidianAdminCloseMenu').addEventListener('click', function () {
        sidebar.close();
    });

    sidebar.addEventListener('click', function (event) {
        if (!desktop.matches && event.target === sidebar && event.clientX >= sidebar.getBoundingClientRect().right) {
            sidebar.close();
        }
    });

    document.getElementById('obsidianAdminLogoutButton').addEventListener('click', function () {
        if (!desktop.matches) sidebar.close();
        logout.showModal();
    });

    document.getElementById('obsidianAdminCancelLogout').addEventListener('click', function () {
        logout.close();
    });

    desktop.addEventListener('change', syncNavigation);
    window.addEventListener('beacon:theme', syncNavigation);
    syncNavigation();
})();
