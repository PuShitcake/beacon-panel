import type { PluginProvider } from '@/api/server/beacon/plugins';

export const DEFAULT_PLUGIN_PROVIDER: PluginProvider = 'curseforge';

export const velocityProviderNotice = (loader: string | null, provider: PluginProvider): string | null => {
    if (loader !== 'velocity' || provider === 'hangar') return null;

    return provider === 'curseforge'
        ? "CurseForge results may include releases for other platforms. Choose a Velocity build and check the author's requirements."
        : "The installer uses provider tags to list Velocity releases. Check the author's requirements for your Velocity version.";
};

export const pluginRuntimeLabel = (runtime: {
    loader: string | null;
    game_version: string | null;
    platform_version?: string | null;
}): string =>
    runtime.loader === 'velocity'
        ? `Velocity ${runtime.platform_version || 'version unavailable'}`
        : `Minecraft ${runtime.game_version || 'version unavailable'} - ${runtime.loader || 'unknown'}`;
