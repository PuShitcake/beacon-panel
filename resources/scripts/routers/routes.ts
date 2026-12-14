import React, { lazy } from 'react';
import {
    faBoxOpen,
    faClock,
    faCog,
    faCubes,
    faDatabase,
    faFolder,
    faHistory,
    faListAlt,
    faNetworkWired,
    faPlayCircle,
    faPlug,
    faSlidersH,
    faTerminal,
    faUsers,
    IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import ServerConsole from '@/components/server/console/ServerConsoleContainer';
import DatabasesContainer from '@/components/server/databases/DatabasesContainer';
import ScheduleContainer from '@/components/server/schedules/ScheduleContainer';
import UsersContainer from '@/components/server/users/UsersContainer';
import BackupContainer from '@/components/server/backups/BackupContainer';
import NetworkContainer from '@/components/server/network/NetworkContainer';
import StartupContainer from '@/components/server/startup/StartupContainer';
import FileManagerContainer from '@/components/server/files/FileManagerContainer';
import SettingsContainer from '@/components/server/settings/SettingsContainer';
import AccountOverviewContainer from '@/components/dashboard/AccountOverviewContainer';
import AccountApiContainer from '@/components/dashboard/AccountApiContainer';
import AccountAppearanceContainer from '@/components/dashboard/AccountAppearanceContainer';
import AccountSSHContainer from '@/components/dashboard/ssh/AccountSSHContainer';
import ActivityLogContainer from '@/components/dashboard/activity/ActivityLogContainer';
import ServerActivityLogContainer from '@/components/server/ServerActivityLogContainer';
import PluginInstallerContainer from '@/components/server/beacon/PluginInstallerContainer';
import AddonInstallerContainer from '@/components/server/beacon/AddonInstallerContainer';
import ConfigurationContainer from '@/components/server/beacon/ConfigurationContainer';
import ModInstallerContainer from '@/components/server/beacon/ModInstallerContainer';

// Each of the router files is already code split out appropriately — so
// all of the items above will only be loaded in when that router is loaded.
//
// These specific lazy loaded routes are to avoid loading in heavy screens
// for the server dashboard when they're only needed for specific instances.
const FileEditContainer = lazy(() => import('@/components/server/files/FileEditContainer'));
const ScheduleEditContainer = lazy(() => import('@/components/server/schedules/ScheduleEditContainer'));

interface RouteDefinition {
    path: string;
    // If undefined is passed this route is still rendered into the router itself
    // but no navigation link is displayed in the sub-navigation menu.
    name: string | undefined;
    component: React.ComponentType;
    exact?: boolean;
}

interface ServerRouteDefinition extends RouteDefinition {
    permission: string | string[] | null;
    icon?: IconDefinition;
    ownerOnly?: boolean;
    beaconCapability?: 'plugins' | 'mods' | 'modpacks' | 'configuration' | 'addons';
}

interface Routes {
    // All of the routes available under "/account"
    account: RouteDefinition[];
    // All of the routes available under "/server/:id"
    server: ServerRouteDefinition[];
}

export default {
    account: [
        {
            path: '/',
            name: 'Account',
            component: AccountOverviewContainer,
            exact: true,
        },
        {
            path: '/api',
            name: 'API Credentials',
            component: AccountApiContainer,
        },
        {
            path: '/ssh',
            name: 'SSH Keys',
            component: AccountSSHContainer,
        },
        {
            path: '/activity',
            name: 'Activity',
            component: ActivityLogContainer,
        },
        {
            path: '/appearance',
            name: 'Appearance',
            component: AccountAppearanceContainer,
        },
    ],
    server: [
        {
            path: '/',
            permission: null,
            name: 'Console',
            icon: faTerminal,
            component: ServerConsole,
            exact: true,
        },
        {
            path: '/files',
            permission: 'file.*',
            name: 'Files',
            icon: faFolder,
            component: FileManagerContainer,
        },
        {
            path: '/addons',
            permission: null,
            ownerOnly: true,
            beaconCapability: 'addons',
            name: 'Add-ons Installer',
            icon: faBoxOpen,
            component: AddonInstallerContainer,
        },
        {
            path: '/plugins',
            permission: null,
            ownerOnly: true,
            beaconCapability: 'plugins',
            name: 'Plugin Installer',
            icon: faPlug,
            component: PluginInstallerContainer,
        },
        {
            path: '/mods',
            permission: null,
            ownerOnly: true,
            beaconCapability: 'mods',
            name: 'Mod Installer',
            icon: faCubes,
            component: ModInstallerContainer,
        },
        {
            path: '/configuration',
            permission: ['file.read-content', 'file.update'],
            beaconCapability: 'configuration',
            name: 'Configuration',
            icon: faSlidersH,
            component: ConfigurationContainer,
        },
        {
            path: '/files/:action(edit|new)',
            permission: 'file.*',
            name: undefined,
            component: FileEditContainer,
        },
        {
            path: '/databases',
            permission: 'database.*',
            name: 'Databases',
            icon: faDatabase,
            component: DatabasesContainer,
        },
        {
            path: '/schedules',
            permission: 'schedule.*',
            name: 'Schedules',
            icon: faClock,
            component: ScheduleContainer,
        },
        {
            path: '/schedules/:id',
            permission: 'schedule.*',
            name: undefined,
            component: ScheduleEditContainer,
        },
        {
            path: '/users',
            permission: 'user.*',
            name: 'Users',
            icon: faUsers,
            component: UsersContainer,
        },
        {
            path: '/backups',
            permission: 'backup.*',
            name: 'Backups',
            icon: faHistory,
            component: BackupContainer,
        },
        {
            path: '/network',
            permission: 'allocation.*',
            name: 'Network',
            icon: faNetworkWired,
            component: NetworkContainer,
        },
        {
            path: '/startup',
            permission: 'startup.*',
            name: 'Startup',
            icon: faPlayCircle,
            component: StartupContainer,
        },
        {
            path: '/settings',
            permission: ['settings.*', 'file.sftp'],
            name: 'Settings',
            icon: faCog,
            component: SettingsContainer,
        },
        {
            path: '/activity',
            permission: 'activity.*',
            name: 'Activity',
            icon: faListAlt,
            component: ServerActivityLogContainer,
        },
    ],
} as Routes;
