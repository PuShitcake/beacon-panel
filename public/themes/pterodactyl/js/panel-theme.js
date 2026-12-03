(function () {
    'use strict';

    // Start with Obsidian for browsers that saved a preference before it became the default.
    var storageKey = 'beacon:theme:v2';

    function apply(value) {
        var theme = value === 'classic' ? 'classic' : 'obsidian';
        if (document.documentElement.dataset.panelTheme !== theme) {
            document.documentElement.dataset.panelTheme = theme;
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

    load();
    window.addEventListener('storage', function (event) {
        if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) load();
    });
})();
