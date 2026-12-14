import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import tw from 'twin.macro';
import { ServerContext } from '@/state/server';
import { httpErrorToHuman } from '@/api/http';
import { preferredContentVersion, visibleContentVersions } from '@/api/server/beacon/contentVersionChannels';
import useFlash from '@/plugins/useFlash';
import FlashMessageRender from '@/components/FlashMessageRender';
import ServerContentBlock from '@/components/elements/ServerContentBlock';
import ContentSearchEmpty from '@/components/server/beacon/ContentSearchEmpty';
import ContentBox from '@/components/elements/ContentBox';
import Input from '@/components/elements/Input';
import Select from '@/components/elements/Select';
import Button from '@/components/elements/Button';
import Spinner from '@/components/elements/Spinner';
import Modal from '@/components/elements/Modal';
import { Dialog } from '@/components/elements/dialog';
import PluginFileInventory, { useContentFileInventory } from '@/components/server/beacon/ContentFileInventory';
import { getMinecraftServicesContext } from '@/api/server/beacon/minecraftServices';
import { consumeVelocirconSetup, isVelocirconSetup, selectSetupVersions } from '@/api/server/beacon/velocityRconSetup';
import {
    DEFAULT_PLUGIN_PROVIDER,
    pluginRuntimeLabel,
    velocityProviderNotice,
} from '@/api/server/beacon/pluginPlatform';
import {
    PluginContext,
    PluginInstallation,
    PluginInstallPlan,
    PluginOperation,
    PluginProject,
    PluginProvider,
    PluginVersion,
    getPluginContext,
    getPluginHistory,
    getPluginInstallations,
    getPluginOperation,
    getPluginPlan,
    getPluginVersionOptions,
    installPlugin,
    reinstallPlugin,
    searchPlugins,
    uninstallPlugin,
    updatePlugin,
} from '@/api/server/beacon/plugins';

type ModalMode = 'install' | 'update';
type PendingAction = { action: 'reinstall' | 'uninstall'; installation: PluginInstallation };
const POLL_INTERVAL = 5000;
const wait = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

interface PollError {
    response?: { status?: number; headers?: Record<string, string | undefined> };
}

const retryablePollError = (error: unknown) => {
    const status = (error as PollError)?.response?.status;
    return status === undefined || status === 429 || status >= 500;
};

const PluginInstallerContainer = () => {
    const location = useLocation();
    const server = ServerContext.useStoreState((state) => state.server.data!);
    const serverStatus = ServerContext.useStoreState((state) => state.status.value);
    const { clearFlashes, clearAndAddHttpError, addFlash } = useFlash();
    const [context, setContext] = useState<PluginContext>();
    const [provider, setProvider] = useState<PluginProvider>(() =>
        isVelocirconSetup(location.state) ? 'modrinth' : DEFAULT_PLUGIN_PROVIDER
    );
    const [modalProvider, setModalProvider] = useState<PluginProvider>('curseforge');
    const generation = useRef(0);
    const setupAttempt = useRef<string>();
    const [installations, setInstallations] = useState<PluginInstallation[]>([]);
    const [history, setHistory] = useState<PluginOperation[]>([]);
    const [projects, setProjects] = useState<PluginProject[]>([]);
    const [query, setQuery] = useState('');
    const [category, setCategory] = useState('');
    const [offset, setOffset] = useState(0);
    const [total, setTotal] = useState<number | null>(null);
    const [limit, setLimit] = useState(20);
    const [selectedProject, setSelectedProject] = useState<PluginProject>();
    const [versions, setVersions] = useState<PluginVersion[]>([]);
    const [versionId, setVersionId] = useState('');
    const [plan, setPlan] = useState<PluginInstallPlan>();
    const [modalMode, setModalMode] = useState<ModalMode>('install');
    const [editing, setEditing] = useState<PluginInstallation>();
    const [modalVisible, setModalVisible] = useState(false);
    const [velocirconSetup, setVelocirconSetup] = useState(false);
    const [versionNotice, setVersionNotice] = useState<string>();
    const [modalError, setModalError] = useState<string>();
    const [hideBeta, setHideBeta] = useState(false);
    const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
    const [active, setActive] = useState<PluginOperation | null>(null);
    const [loading, setLoading] = useState(true);
    const [working, setWorking] = useState(false);
    const [refreshRequired, setRefreshRequired] = useState(false);
    const allowBetaDependencies = !hideBeta && !velocirconSetup;
    const visibleVersions = velocirconSetup ? versions : visibleContentVersions(versions, !hideBeta);
    const operationInProgress = active?.status === 'pending' || active?.status === 'running';
    const mutationBlocked = working || refreshRequired || operationInProgress;
    const fileInventory = useContentFileInventory(
        server.uuid,
        'plugins',
        !loading && !!context?.enabled && !operationInProgress
    );

    const reload = async (token = generation.current) => {
        const nextContext = await getPluginContext(server.uuid, provider);
        if (token !== generation.current) return nextContext;
        let nextInstallations: PluginInstallation[] = [];
        let nextHistory: PluginOperation[] = [];
        if (nextContext.enabled) {
            [nextInstallations, nextHistory] = await Promise.all([
                getPluginInstallations(server.uuid),
                getPluginHistory(server.uuid),
            ]);
            if (token !== generation.current) return nextContext;
        }
        setContext(nextContext);
        setActive(nextContext.active_operation);
        setInstallations(nextInstallations);
        setHistory(nextHistory);
        setRefreshRequired(false);
        return nextContext;
    };

    const finishOperation = async (operation: PluginOperation, token: number) => {
        if (token !== generation.current) return;
        setActive(operation);
        addFlash({
            key: 'beacon-plugins',
            type: operation.status === 'succeeded' ? 'success' : 'error',
            message:
                operation.status === 'succeeded'
                    ? 'Plugin operation completed.'
                    : operation.error?.message || 'The plugin operation failed.',
        });
        try {
            await reload(token);
        } catch {
            // A failed read cannot change the confirmed outcome or trigger another mutation.
            if (token === generation.current) setRefreshRequired(true);
        }
    };

    const refreshDetails = async () => {
        const token = generation.current;
        setWorking(true);
        try {
            await reload(token);
        } catch {
            if (token === generation.current) setRefreshRequired(true);
        } finally {
            if (token === generation.current) setWorking(false);
        }
    };

    const runSearch = async (
        nextOffset = 0,
        selectedCategory = category,
        searchQuery = query,
        token = generation.current
    ) => {
        setWorking(true);
        clearFlashes('beacon-plugins');
        try {
            setVersionNotice(undefined);
            const result = await searchPlugins(server.uuid, searchQuery.trim(), nextOffset, selectedCategory, provider);
            if (token !== generation.current) return;
            setProjects(result.projects);
            setOffset(result.offset);
            setLimit(result.limit);
            setTotal(result.total);
        } catch (error) {
            if (token === generation.current) {
                setProjects([]);
                setTotal(null);
                clearAndAddHttpError({ key: 'beacon-plugins', error });
            }
        } finally {
            if (token === generation.current) setWorking(false);
        }
    };

    const clearSearch = () => {
        setQuery('');
        void runSearch(0, category, '');
    };

    useEffect(() => {
        const token = ++generation.current;
        setLoading(true);
        setWorking(false);
        setCategory('');
        setQuery('');
        setOffset(0);
        setTotal(null);
        setLimit(20);
        setProjects([]);
        setModalVisible(false);
        setVelocirconSetup(false);
        setVersionNotice(undefined);
        setPlan(undefined);
        clearFlashes('beacon-plugins');
        reload(token)
            .then((nextContext) => {
                if (token === generation.current && nextContext.enabled && nextContext.provider_available)
                    return runSearch(0, '', '', token);

                return Promise.resolve();
            })
            .catch((error) => {
                if (token === generation.current) clearAndAddHttpError({ key: 'beacon-plugins', error });
            })
            .finally(() => {
                if (token === generation.current) setLoading(false);
            });
        return () => {
            generation.current++;
        };
    }, [server.uuid, provider]);

    useEffect(() => {
        if (!active || working || !['pending', 'running'].includes(active.status)) return;

        let cancelled = false;
        let timer: number | undefined;
        let failures = 0;
        const token = generation.current;
        const poll = async () => {
            try {
                const operation = await getPluginOperation(server.uuid, active.uuid);
                if (cancelled) return;
                failures = 0;
                setActive(operation);
                if (!['pending', 'running'].includes(operation.status)) {
                    await finishOperation(operation, token);
                    return;
                }
                timer = window.setTimeout(poll, POLL_INTERVAL);
            } catch (error) {
                if (cancelled) return;
                failures++;
                if (!retryablePollError(error) || failures >= 6) {
                    clearAndAddHttpError({ key: 'beacon-plugins', error });
                    return;
                }
                timer = window.setTimeout(poll, Math.min(POLL_INTERVAL * failures, 30000));
            }
        };
        timer = window.setTimeout(poll, POLL_INTERVAL);

        return () => {
            cancelled = true;
            if (timer !== undefined) window.clearTimeout(timer);
        };
    }, [active?.uuid, active?.status, working, server.uuid]);

    const awaitOperation = async (initial: PluginOperation) => {
        const token = generation.current;
        let operation = initial;
        let failures = 0;
        setActive(initial);
        for (let attempt = 0; attempt < 720 && ['pending', 'running'].includes(operation.status); attempt++) {
            await wait(POLL_INTERVAL);
            try {
                operation = await getPluginOperation(server.uuid, operation.uuid);
                if (token !== generation.current) return;
                failures = 0;
                setActive(operation);
            } catch (error) {
                failures++;
                if (!retryablePollError(error) || failures >= 6) throw error;
                await wait(Math.min(POLL_INTERVAL * failures, 30000));
            }
        }
        if (['pending', 'running'].includes(operation.status)) {
            throw new Error('The plugin operation is still in progress. Its status will continue to refresh.');
        }
        await finishOperation(operation, token);
    };

    const loadPlan = async (
        selected: string,
        selectedProvider: PluginProvider,
        beta: boolean,
        installation?: number
    ) => {
        const token = generation.current;
        setVersionId(selected);
        setPlan(undefined);
        setModalError(undefined);
        if (!selected) return;
        setWorking(true);
        try {
            const next = await getPluginPlan(server.uuid, selected, selectedProvider, beta, installation);
            if (token === generation.current) setPlan(next);
        } catch (error) {
            if (token === generation.current) setModalError(httpErrorToHuman(error));
        } finally {
            if (token === generation.current) setWorking(false);
        }
    };

    const openVersionPicker = async (
        projectId: string,
        selectedProvider: PluginProvider,
        installation?: PluginInstallation,
        requiredVersion?: string
    ) => {
        const token = generation.current;
        setEditing(installation);
        setModalMode(installation ? 'update' : 'install');
        setVelocirconSetup(requiredVersion !== undefined);
        setModalProvider(selectedProvider);
        setWorking(true);
        setVersionNotice(undefined);
        setModalError(undefined);
        setHideBeta(false);
        setPlan(undefined);
        setVersionId('');
        setVersions([]);
        setModalVisible(true);
        clearFlashes('beacon-plugins');
        try {
            const result = await getPluginVersionOptions(server.uuid, projectId, selectedProvider);
            const available = requiredVersion
                ? selectSetupVersions(result.versions, projectId, requiredVersion)
                : result.versions;
            if (token !== generation.current) return;
            setVersions(available);
            setVersionNotice(result.unavailableReason || undefined);
            const firstVersion = requiredVersion ? available[0] : preferredContentVersion(available);
            if (firstVersion) await loadPlan(firstVersion.id, selectedProvider, !requiredVersion, installation?.id);
        } catch (error) {
            if (token === generation.current) setModalError(httpErrorToHuman(error));
        } finally {
            if (token === generation.current) setWorking(false);
        }
    };

    const openInstall = (project: PluginProject, requiredVersion?: string) => {
        setSelectedProject(project);
        return openVersionPicker(project.id, provider, undefined, requiredVersion);
    };

    const openUpdate = (installation: PluginInstallation) =>
        openVersionPicker(installation.project_id, installation.provider, installation);

    const toggleHideBeta = (checked: boolean) => {
        setHideBeta(checked);
        const available = visibleContentVersions(versions, !checked);
        const selected = available.find((version) => version.id === versionId) ?? available[0];
        void loadPlan(selected?.id ?? '', modalProvider, !checked, editing?.id);
    };

    useEffect(() => {
        const entry = window.history.state;
        if (!isVelocirconSetup(location.state) || !isVelocirconSetup(entry?.state)) return;
        if (provider !== 'modrinth') {
            setProvider('modrinth');
            return;
        }
        if (loading || working || !context || context.provider !== provider) return;
        const attempt = `${server.uuid}:${location.key || location.pathname}`;
        if (setupAttempt.current === attempt) return;
        setupAttempt.current = attempt;
        // Consume the browser entry without navigating away from the open setup flow.
        window.history.replaceState({ ...entry, state: consumeVelocirconSetup(entry.state) }, '');
        if (!context.enabled || context.loader !== 'velocity' || !context.provider_available || mutationBlocked) {
            addFlash({
                key: 'beacon-plugins',
                type: 'error',
                message:
                    'Velocircon setup requires an available Velocity Plugin Installer with no operation in progress.',
            });
            return;
        }
        const token = generation.current;
        setWorking(true);
        getMinecraftServicesContext(server.uuid)
            .then(async (services) => {
                if (token !== generation.current) return;
                const required = services.required_plugin;
                if (
                    services.configuration_driver !== 'velocircon' ||
                    required?.provider !== 'modrinth' ||
                    !required.project_id ||
                    !required.version
                ) {
                    throw new Error('Velocircon setup information is unavailable. Refresh Settings before retrying.');
                }
                if (
                    installations.some(
                        (item) => item.provider === required.provider && item.project_id === required.project_id
                    )
                ) {
                    throw new Error(
                        'Velocircon is already installed. Start Velocity once or use the existing plugin controls.'
                    );
                }
                await openInstall(
                    {
                        id: required.project_id,
                        slug: null,
                        title: required.name,
                        description: '',
                        author: '',
                        icon_url: null,
                        downloads: 0,
                        server_side: 'required',
                    },
                    required.version
                );
            })
            .catch((error) => {
                if (token === generation.current) clearAndAddHttpError({ key: 'beacon-plugins', error });
            })
            .finally(() => {
                if (token === generation.current) setWorking(false);
            });
    }, [server.uuid, provider, loading, working, context, location.key, location.state]);

    const submit = async () => {
        if (!versionId || !plan || mutationBlocked) return;
        setWorking(true);
        setModalError(undefined);
        let operation: PluginOperation | undefined;
        try {
            operation =
                modalMode === 'update' && editing
                    ? await updatePlugin(server.uuid, editing.id, versionId, editing.provider, allowBetaDependencies)
                    : await installPlugin(server.uuid, versionId, modalProvider, allowBetaDependencies);
            setModalVisible(false);
            await awaitOperation(operation);
        } catch (error) {
            if (operation) clearAndAddHttpError({ key: 'beacon-plugins', error });
            else setModalError(httpErrorToHuman(error));
        } finally {
            setWorking(false);
        }
    };

    const confirmAction = async () => {
        if (!pendingAction || mutationBlocked) return;
        const current = pendingAction;
        setPendingAction(null);
        setWorking(true);
        clearFlashes('beacon-plugins');
        try {
            const operation =
                current.action === 'reinstall'
                    ? await reinstallPlugin(server.uuid, current.installation.id, current.installation.provider)
                    : await uninstallPlugin(server.uuid, current.installation.id);
            await awaitOperation(operation);
        } catch (error) {
            clearAndAddHttpError({ key: 'beacon-plugins', error });
        } finally {
            setWorking(false);
        }
    };

    if (loading) return <Spinner size={'large'} centered />;

    return (
        <ServerContentBlock title={'Plugin Installer'}>
            <FlashMessageRender byKey={'beacon-plugins'} css={tw`mb-4`} />
            {refreshRequired && (
                <ContentBox title={'Refresh required'} css={tw`mb-6`}>
                    <p css={tw`text-sm text-neutral-200 mb-3`}>
                        Plugin details could not be refreshed. The operation result above is confirmed. Refresh the
                        details before making another change.
                    </p>
                    <Button type={'button'} onClick={() => void refreshDetails()} disabled={working}>
                        Refresh details
                    </Button>
                </ContentBox>
            )}
            <Modal visible={modalVisible} onDismissed={() => setModalVisible(false)} showSpinnerOverlay={working}>
                <h2 css={tw`text-xl text-neutral-100 font-medium mb-2`}>
                    {velocirconSetup
                        ? 'Download Velocircon plugin'
                        : modalMode === 'update'
                        ? `Update ${editing?.project_name || editing?.filename}`
                        : `Install ${selectedProject?.title || 'plugin'}`}
                </h2>
                <p css={tw`text-sm text-neutral-300 mb-4`}>
                    {context?.loader === 'velocity' && modalProvider !== 'hangar'
                        ? velocityProviderNotice(context.loader, modalProvider)
                        : `Only versions declared compatible with ${
                              context ? pluginRuntimeLabel(context) : 'this server'
                          } are shown.`}
                </p>
                {!velocirconSetup && (
                    <>
                        <label css={tw`flex items-center gap-2 text-sm text-neutral-100`}>
                            <Input
                                type={'checkbox'}
                                checked={hideBeta}
                                disabled={working || versions.length === 0}
                                onChange={(event) => toggleHideBeta(event.currentTarget.checked)}
                                aria-describedby={'beacon-plugins-beta-description'}
                            />
                            Hide beta
                        </label>
                        <p id={'beacon-plugins-beta-description'} css={tw`text-xs text-neutral-300 mt-1 mb-3`}>
                            Limits automatic dependency selection to release versions.
                        </p>
                    </>
                )}
                <Select
                    aria-label={'Plugin version'}
                    value={versionId}
                    disabled={working || visibleVersions.length === 0}
                    onChange={(event) =>
                        void loadPlan(event.currentTarget.value, modalProvider, allowBetaDependencies, editing?.id)
                    }
                >
                    {visibleVersions.length === 0 && <option value={''}>No version available</option>}
                    {visibleVersions.map((item, index) => (
                        <option value={item.id} key={item.id}>
                            {index === 0
                                ? context?.loader === 'velocity' && modalProvider !== 'hangar'
                                    ? 'Latest listed - '
                                    : 'Latest compatible - '
                                : ''}
                            {item.name} ({item.version_number}){item.version_type === 'beta' ? ' [Beta]' : ''}
                            {item.review_state === 'reviewed' ? ' [Reviewed]' : ''}
                        </option>
                    ))}
                </Select>
                {modalError && (
                    <p role={'alert'} css={tw`mt-3 rounded bg-red-900 p-3 text-sm text-red-100`}>
                        {modalError}
                    </p>
                )}
                {!working && !modalError && visibleVersions.length === 0 && (
                    <p role={'status'} css={tw`mt-3 text-sm text-neutral-300`}>
                        {versionNotice ||
                            (velocirconSetup
                                ? 'The required Velocircon version is unavailable for this server.'
                                : hideBeta && versions.some((version) => version.version_type === 'beta')
                                ? 'Only compatible beta versions are available. Uncheck Hide beta to see them.'
                                : 'No compatible version is available for this server.')}
                    </p>
                )}
                {plan && (
                    <div css={tw`bg-neutral-700 rounded p-4 mt-4`}>
                        <p css={tw`text-sm text-neutral-100 mb-2`}>
                            {plan.files.length} file{plan.files.length === 1 ? '' : 's'} -{' '}
                            {(plan.total_bytes / 1024 / 1024).toFixed(1)} MiB
                        </p>
                        {plan.files.map((file) => (
                            <p key={file.version_id} css={tw`text-xs text-neutral-300 mt-1`}>
                                {file.project_name} - {file.filename}
                                {file.dependency ? ' (required dependency)' : ''}
                                {file.review_state === 'reviewed' ? ' — Reviewed' : ''}
                            </p>
                        ))}
                        {plan.optional_dependencies.length > 0 && (
                            <p css={tw`text-xs text-yellow-200 mt-3`}>
                                {plan.optional_dependencies.length} optional dependency item(s) are not installed
                                automatically.
                            </p>
                        )}
                        {plan.files.some((file) => file.compatibility === 'provider_metadata') && (
                            <p css={tw`text-xs text-yellow-200 mt-3`}>
                                Plugin JAR platform inspection is disabled. File size and checksums are still checked
                                during installation. Confirm this is a Velocity build; successful loading requires a
                                server test.
                            </p>
                        )}
                    </div>
                )}
                <p css={tw`text-xs text-yellow-200 mt-4`}>
                    If the server is running, the installer will stop it, create a safety backup, apply the change, and
                    start it again.
                </p>
                <div css={tw`flex justify-end gap-3 mt-6`}>
                    <Button type={'button'} color={'grey'} onClick={() => setModalVisible(false)}>
                        Cancel
                    </Button>
                    <Button type={'button'} color={'green'} onClick={submit} disabled={!plan || mutationBlocked}>
                        {velocirconSetup
                            ? 'Download plugin'
                            : modalMode === 'update'
                            ? 'Update plugin'
                            : 'Install plugin'}
                    </Button>
                </div>
            </Modal>
            <Dialog.Confirm
                title={pendingAction?.action === 'reinstall' ? 'Reinstall this plugin?' : 'Uninstall this plugin?'}
                confirm={pendingAction?.action === 'reinstall' ? 'Reinstall plugin' : 'Uninstall plugin'}
                open={pendingAction !== null}
                onConfirmed={confirmAction}
                onClose={() => setPendingAction(null)}
            >
                <Dialog.Icon
                    type={pendingAction?.action === 'reinstall' ? 'warning' : 'danger'}
                    position={'container'}
                    className={'!w-8 !h-8 !mr-3'}
                />
                <p className={'text-sm text-gray-200 leading-relaxed'}>
                    {serverStatus === 'running' || serverStatus === 'starting'
                        ? 'The server is running. The installer will stop it, apply the change, and start it again.'
                        : pendingAction?.action === 'reinstall'
                        ? 'The installer will download and reinstall the selected plugin.'
                        : 'The installer will remove this plugin and any dependencies that other plugins installed through this panel no longer need.'}
                </p>
            </Dialog.Confirm>

            {!context?.enabled ? (
                <ContentBox title={'Plugin Installer unavailable'}>
                    <p css={tw`text-sm text-neutral-300`}>
                        {context?.unavailable_reason || 'Use a supported server type that can run plugins.'}
                    </p>
                </ContentBox>
            ) : (
                <div css={tw`space-y-6`}>
                    {active && ['pending', 'running'].includes(active.status) && (
                        <ContentBox title={'Plugin operation in progress'}>
                            <div css={tw`flex items-center justify-between text-sm text-neutral-200 mb-2`}>
                                <span>{active.progress?.message || 'Waiting for the worker.'}</span>
                                <span>{active.progress?.percent || 0}%</span>
                            </div>
                            <div css={tw`h-2 bg-neutral-700 rounded overflow-hidden`}>
                                <div
                                    css={tw`h-full bg-blue-500 transition-all`}
                                    style={{ width: `${active.progress?.percent || 0}%` }}
                                />
                            </div>
                        </ContentBox>
                    )}

                    <ContentBox title={'Installed plugins'} showLoadingOverlay={working}>
                        {installations.length === 0 ? (
                            <p css={tw`text-sm text-neutral-300`}>No plugins installed through this panel.</p>
                        ) : (
                            installations.map((item) => (
                                <div
                                    key={item.id}
                                    css={tw`flex flex-col md:flex-row md:items-center justify-between gap-3 py-3 border-b border-neutral-600 last:border-0`}
                                >
                                    <div css={tw`flex items-center min-w-0`}>
                                        {item.icon_url && (
                                            <img
                                                src={item.icon_url}
                                                alt={''}
                                                referrerPolicy={'no-referrer'}
                                                css={tw`w-10 h-10 rounded mr-3 object-cover`}
                                            />
                                        )}
                                        <div css={tw`min-w-0`}>
                                            <p css={tw`text-sm text-neutral-100 truncate`}>
                                                {item.project_name || item.filename}
                                            </p>
                                            <p css={tw`text-xs text-neutral-400`}>
                                                {item.provider === 'curseforge'
                                                    ? 'CurseForge'
                                                    : item.provider === 'hangar'
                                                    ? 'Hangar'
                                                    : 'Modrinth'}{' '}
                                                - {item.version_number || item.version_id} - {pluginRuntimeLabel(item)}
                                            </p>
                                            {item.status === 'disabled' && (
                                                <p css={tw`text-xs text-yellow-300 mt-1`}>
                                                    Disabled after a modpack runtime change. Update it to install a
                                                    compatible version.
                                                </p>
                                            )}
                                            {fileInventory.inventory?.missing_installation_ids.includes(item.id) && (
                                                <p css={tw`text-xs text-yellow-300 mt-1`}>File missing</p>
                                            )}
                                        </div>
                                    </div>
                                    <div css={tw`flex gap-2`}>
                                        <Button
                                            type={'button'}
                                            size={'xsmall'}
                                            onClick={() => void openUpdate(item)}
                                            disabled={mutationBlocked}
                                        >
                                            Update
                                        </Button>
                                        <Button
                                            type={'button'}
                                            size={'xsmall'}
                                            color={'grey'}
                                            onClick={() =>
                                                setPendingAction({ action: 'reinstall', installation: item })
                                            }
                                            disabled={mutationBlocked}
                                        >
                                            Reinstall
                                        </Button>
                                        <Button
                                            type={'button'}
                                            size={'xsmall'}
                                            color={'red'}
                                            onClick={() =>
                                                setPendingAction({ action: 'uninstall', installation: item })
                                            }
                                            disabled={mutationBlocked}
                                        >
                                            Uninstall
                                        </Button>
                                    </div>
                                </div>
                            ))
                        )}
                    </ContentBox>

                    <PluginFileInventory serverId={server.id} {...fileInventory} />

                    <ContentBox title={'Browse plugins'} showLoadingOverlay={working}>
                        <p css={tw`text-xs text-neutral-400 mb-3`}>
                            {provider === 'curseforge' ? 'CurseForge' : provider === 'hangar' ? 'Hangar' : 'Modrinth'} -
                            {pluginRuntimeLabel(context)}
                        </p>
                        {!context.provider_available && (
                            <p css={tw`text-sm text-neutral-200 mb-4`}>{context.provider_unavailable_reason}</p>
                        )}
                        {context.provider_available && velocityProviderNotice(context.loader, provider) && (
                            <p css={tw`text-xs text-neutral-300 mb-3`}>
                                {velocityProviderNotice(context.loader, provider)}
                            </p>
                        )}
                        {provider === 'curseforge' && context.provider_available && (
                            <p css={tw`text-xs text-neutral-400 mb-3`}>
                                Check that the plugin supports your server and review its dependencies before installing
                                on dedicated servers.
                            </p>
                        )}
                        <div css={tw`grid grid-cols-1 md:grid-cols-4 gap-3`}>
                            <div>
                                <label css={tw`block text-xs uppercase text-neutral-200 mb-1`}>Provider</label>
                                <Select
                                    aria-label={'Provider'}
                                    value={provider}
                                    disabled={working}
                                    onChange={(event) => {
                                        setProvider(event.currentTarget.value as PluginProvider);
                                    }}
                                >
                                    {context.providers.map((item) => (
                                        <option key={item.id} value={item.id}>
                                            {item.name}
                                            {item.available ? '' : ' (unavailable)'}
                                        </option>
                                    ))}
                                </Select>
                            </div>
                            <div>
                                <label css={tw`block text-xs uppercase text-neutral-200 mb-1`}>Category</label>
                                <Select
                                    aria-label={'Category'}
                                    value={category}
                                    disabled={!context.provider_available}
                                    onChange={(event) => {
                                        setCategory(event.currentTarget.value);
                                        setOffset(0);
                                    }}
                                >
                                    <option value={''}>All categories</option>
                                    {context.categories.map((item) => (
                                        <option value={item.value} key={item.value}>
                                            {item.label}
                                        </option>
                                    ))}
                                </Select>
                            </div>
                            <div css={tw`md:col-span-2`}>
                                <label
                                    htmlFor={'plugin-search-query'}
                                    css={tw`block text-xs uppercase text-neutral-200 mb-1`}
                                >
                                    Search query
                                </label>
                                <div css={tw`flex gap-3`}>
                                    <Input
                                        id={'plugin-search-query'}
                                        value={query}
                                        disabled={!context.provider_available}
                                        onChange={(event) => setQuery(event.currentTarget.value)}
                                        onKeyDown={(event) => event.key === 'Enter' && !working && void runSearch(0)}
                                        placeholder={'Search plugins'}
                                        aria-describedby={'plugin-search-help'}
                                        css={tw`placeholder:text-neutral-300`}
                                        maxLength={100}
                                    />
                                    <Button
                                        type={'button'}
                                        onClick={() => void runSearch(0)}
                                        disabled={working || !context.provider_available}
                                    >
                                        Search
                                    </Button>
                                </div>
                                <p id={'plugin-search-help'} css={tw`mt-2 text-xs text-neutral-200`}>
                                    Leave blank for popular results.
                                </p>
                            </div>
                        </div>
                        {projects.length > 0 && (
                            <div css={tw`grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 mt-4`}>
                                {projects.map((item) => (
                                    <button
                                        type={'button'}
                                        key={item.id}
                                        disabled={mutationBlocked}
                                        onClick={() => void openInstall(item)}
                                        css={tw`flex text-left bg-neutral-700 hover:bg-neutral-600 rounded p-3 min-w-0`}
                                    >
                                        {item.icon_url && (
                                            <img
                                                src={item.icon_url}
                                                alt={''}
                                                referrerPolicy={'no-referrer'}
                                                css={tw`w-12 h-12 rounded mr-3 object-cover flex-none`}
                                            />
                                        )}
                                        <span css={tw`min-w-0`}>
                                            <span css={tw`block text-sm font-medium text-neutral-100 truncate`}>
                                                {item.title}
                                                {item.review_state === 'reviewed' && (
                                                    <span css={tw`text-green-300 ml-2 text-xs`}>Reviewed</span>
                                                )}
                                            </span>
                                            <span css={tw`block text-xs text-neutral-200 mt-1 line-clamp-2`}>
                                                {item.description}
                                            </span>
                                            <span css={tw`block text-xs text-neutral-200 mt-2`}>
                                                {item.downloads.toLocaleString()} downloads
                                            </span>
                                        </span>
                                    </button>
                                ))}
                            </div>
                        )}
                        {!working && context.provider_available && total !== null && projects.length === 0 && (
                            <ContentSearchEmpty
                                message={
                                    provider === 'hangar' && total > 0
                                        ? 'No eligible releases on this page. Try another search or page.'
                                        : undefined
                                }
                                onClearSearch={query.trim() ? clearSearch : undefined}
                            />
                        )}
                        {total !== null && total > 0 && (
                            <div css={tw`flex justify-between mt-4`}>
                                <Button
                                    type={'button'}
                                    size={'xsmall'}
                                    color={'grey'}
                                    disabled={offset === 0 || working || !context.provider_available}
                                    onClick={() => void runSearch(Math.max(0, offset - limit))}
                                >
                                    Previous
                                </Button>
                                <span css={tw`text-xs text-neutral-400 self-center`}>
                                    {provider === 'hangar'
                                        ? `${projects.length} eligible on this page · Provider results `
                                        : ''}
                                    {offset + 1}-{Math.min(offset + limit, total)} of {total}
                                </span>
                                <Button
                                    type={'button'}
                                    size={'xsmall'}
                                    color={'grey'}
                                    disabled={offset + limit >= total || working || !context.provider_available}
                                    onClick={() => void runSearch(offset + limit)}
                                >
                                    Next
                                </Button>
                            </div>
                        )}
                    </ContentBox>

                    <ContentBox title={'Operation history'}>
                        {history.length === 0 ? (
                            <p css={tw`text-sm text-neutral-300`}>No plugin operations have been recorded.</p>
                        ) : (
                            history.map((operation) => (
                                <div
                                    key={operation.uuid}
                                    css={tw`flex items-center justify-between py-2 border-b border-neutral-600 last:border-0`}
                                >
                                    <div>
                                        <p css={tw`text-sm text-neutral-200`}>
                                            {operation.type.replace('plugin.', '')}
                                        </p>
                                        <p css={tw`text-xs text-neutral-500`}>
                                            {operation.error?.message || operation.progress?.message || 'Completed.'}
                                        </p>
                                    </div>
                                    <span
                                        css={
                                            operation.status === 'succeeded'
                                                ? tw`text-xs text-green-400`
                                                : operation.status === 'failed'
                                                ? tw`text-xs text-red-400`
                                                : tw`text-xs text-yellow-300`
                                        }
                                    >
                                        {operation.status}
                                    </span>
                                </div>
                            ))
                        )}
                    </ContentBox>
                </div>
            )}
        </ServerContentBlock>
    );
};

export default PluginInstallerContainer;
