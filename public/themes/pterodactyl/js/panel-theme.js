(function () {
    'use strict';

    // Start with Obsidian for browsers that saved a preference before it became the default.
    var storageKey = 'beacon:theme:v2';
    var areaKey = 'beacon:obsidian-navigation-area';
    var root = document.documentElement;
    var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    var navLinks =
        ':is(.obsidian-navigation, .obsidian-drawer, .obsidian-admin-sidebar, .obsidian-admin-mobile-bar) a[href]';

    function apply(value) {
        var theme = value === 'classic' ? 'classic' : 'obsidian';
        if (root.dataset.panelTheme !== theme) {
            root.dataset.panelTheme = theme;
            window.dispatchEvent(new Event('beacon:theme'));
        }
        return theme;
    }

    function load() {
        try {
            apply(localStorage.getItem(storageKey));
        } catch (error) {
            apply();
        }
    }

    window.setBeaconPanelTheme = function (value) {
        var theme = apply(value);
        try {
            localStorage.setItem(storageKey, theme);
        } catch (error) {
            // Keep the selection for this page if browser storage is unavailable.
        }
    };

    function navigationArea(pathname) {
        if (/^\/admin(?:\/|$)/.test(pathname)) return 'admin';
        if (pathname === '/' || /^\/(?:account|server)(?:\/|$)/.test(pathname)) return 'panel';
        return null;
    }

    function animateNavbar() {
        return root.dataset.panelTheme === 'obsidian' && !reducedMotion.matches;
    }

    function enterNavigation() {
        var area = navigationArea(window.location.pathname);
        var previous = null;
        delete root.dataset.obsidianNavTransition;
        delete root.dataset.adminContentLeaving;
        try {
            previous = sessionStorage.getItem(areaKey);
            if (area) sessionStorage.setItem(areaKey, area);
            else sessionStorage.removeItem(areaKey);
        } catch (error) {
            // The referrer can still identify a same-origin transition if storage is unavailable.
        }
        if (!previous && document.referrer) {
            var referrer = new URL(document.referrer);
            if (referrer.origin === window.location.origin) previous = navigationArea(referrer.pathname);
        }
        if (area && previous && previous !== area && animateNavbar()) {
            root.dataset.obsidianNavTransition = 'entering';
        }
    }

    load();
    enterNavigation();

    // A history restore can bring back the original document without evaluating this script again.
    window.addEventListener('pageshow', function (event) {
        if (event.persisted) enterNavigation();
    });
    document.addEventListener('animationend', function (event) {
        if (event.animationName === 'obsidian-navbar-enter' && root.dataset.obsidianNavTransition === 'entering') {
            delete root.dataset.obsidianNavTransition;
        }
    });
    document.addEventListener('click', function (event) {
        if (
            reducedMotion.matches ||
            event.defaultPrevented ||
            event.button !== 0 ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            !(event.target instanceof Element)
        )
            return;

        var link = event.target.closest('a[href]');
        if (
            !link ||
            link.origin !== window.location.origin ||
            link.hasAttribute('download') ||
            link.hasAttribute('data-no-page-transition') ||
            (link.target && link.target.toLowerCase() !== '_self')
        )
            return;

        var area = navigationArea(window.location.pathname);
        var destination = navigationArea(link.pathname);
        var fadeAdminContent =
            area === 'admin' &&
            destination === 'admin' &&
            (link.pathname !== window.location.pathname || link.search !== window.location.search);
        var slideNavbar = area && destination && area !== destination && animateNavbar() && link.matches(navLinks);
        if (!fadeAdminContent && !slideNavbar) return;

        event.preventDefault();
        if (root.dataset.adminContentLeaving || root.dataset.obsidianNavTransition === 'leaving') return;
        if (fadeAdminContent) root.dataset.adminContentLeaving = 'true';
        else root.dataset.obsidianNavTransition = 'leaving';
        var animation = fadeAdminContent ? 'admin-content-fade-out' : 'obsidian-navbar-leave';
        var href = link.href;
        var timeout = window.setTimeout(navigate, 260);
        document.addEventListener('animationend', finishLeaving);

        function navigate() {
            window.clearTimeout(timeout);
            document.removeEventListener('animationend', finishLeaving);
            window.location.assign(href);
        }

        function finishLeaving(event) {
            if (event.animationName === animation) navigate();
        }
    });

    window.addEventListener('storage', function (event) {
        if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) load();
    });
})();
