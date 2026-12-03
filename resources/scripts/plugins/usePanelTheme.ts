import { useEffect, useState } from 'react';

export type PanelTheme = 'classic' | 'obsidian';

declare global {
    interface Window {
        setBeaconPanelTheme: (theme: PanelTheme) => void;
    }
}

const currentTheme = (): PanelTheme =>
    document.documentElement.dataset.panelTheme === 'obsidian' ? 'obsidian' : 'classic';

export const usePanelTheme = (): PanelTheme => {
    const [theme, setTheme] = useState(currentTheme);

    useEffect(() => {
        const update = () => setTheme(currentTheme());
        window.addEventListener('beacon:theme', update);
        update();
        return () => window.removeEventListener('beacon:theme', update);
    }, []);

    return theme;
};
