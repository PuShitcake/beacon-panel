import React, { useEffect, useRef, useState } from 'react';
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
import { useContentFileInventory } from '@/components/server/beacon/ContentFileInventory';
import {
    ModContext,
    ModInstallation,
    ModInstallPlan,
    ModOperation,
    ModProject,
    ModProvider,
    ModVersion,
    getModContext,
    getModHistory,
    getModInstallations,
    getModOperation,
    getModPlan,
    getModVersions,
    installMod,
    reinstallMod,
    searchMods,
    uninstallMod,
    updateMod,
} from '@/api/server/beacon/mods';

type ModalMode = 'install' | 'update';
type PendingAction = {
    action: 'reinstall' | 'uninstall' | 'remove-archived';
    installation: Pick<ModInstallation, 'id'>;
};
const POLL_INTERVAL = 5000;
const wait = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

interface PollError {
    response?: { status?: number; headers?: Record<string, string | undefined> };
}

const retryablePollError = (error: unknown) => {
    const status = (error as PollError)?.response?.status;
    return status === undefined || status === 429 || status >= 500;
};

const ModInstallerContainer = () => {
    const server = ServerContext.useStoreState((state) => state.server.data!);
    const serverStatus = ServerContext.useStoreState((state) => state.status.value);
    const getServer = ServerContext.useStoreActions((actions) => actions.server.getServer);
    const { clearFlashes, clearAndAddHttpError, addFlash } = useFlash();
    const [context, setContext] = useState<ModContext>();
    const [provider, setProvider] = useState<ModProvider>('curseforge');
    const [modalProvider, setModalProvider] = useState<ModProvider>('curseforge');
    const generation = useRef(0);
    const [installations, setInstallations] = useState<ModInstallation[]>([]);
    const [history, setHistory] = useState<ModOperation[]>([]);
    const [projects, setProjects] = useState<ModProject[]>([]);
    const [query, setQuery] = useState('');
    const [category, setCategory] = useState('');
    const [offset, setOffset] = useState(0);
    const [total, setTotal] = useState<number | null>(null);
    const [limit, setLimit] = useState(20);
    const [selectedProject, setSelectedProject] = useState<ModProject>();
    const [versions, setVersions] = useState<ModVersion[]>([]);
    const [versionId, setVersionId] = useState('');
    const [plan, setPlan] = useState<ModInstallPlan>();
    const [modalMode, setModalMode] = useState<ModalMode>('install');
    const [editing, setEditing] = useState<ModInstallation>();
    const [modalVisible, setModalVisible] = useState(false);
    const [hideBeta, setHideBeta] = useState(false);
    const [modalError, setModalError] = useState<string>();
    const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
    const [active, setActive] = useState<ModOperation | null>(null);
    const [loading, setLoading] = useState(true);
    const [working, setWorking] = useState(false);
    const visibleVersions = visibleContentVersions(versions, !hideBeta);
    const operationInProgress = active?.status === 'pending' || active?.status === 'running';
    const unrestoredMods = context?.unrestored_mods ?? [];
    const installedMods = installations.filter((item) => !item.archived_after_reinstall);
    const fileInventory = useContentFileInventory(
        server.uuid,
        'mods',
        !loading && !!context?.enabled && installations.length > 0 && !operationInProgress
    );

    const reload = async (token = generation.current) => {
        const nextContext = await getModContext(server.uuid, provider);
        if (token !== generation.current) return nextContext;
        setContext(nextContext);
        setActive(nextContext.active_operation);
        if (nextContext.enabled) {
            const [nextInstallations, nextHistory] = await Promise.all([
                getModInstallations(server.uuid),
                getModHistory(server.uuid),
            ]);
            if (token !== generation.current) return nextContext;
            setInstallations(nextInstallations);
            setHistory(nextHistory);
        }
        return nextContext;
    };

    const runSearch = async (
        nextOffset = 0,
        selectedCategory = category,
        searchQuery = query,
        token = generation.current
    ) => {
        setWorking(true);
        clearFlashes('beacon-mods');
        try {
            const result = await searchMods(server.uuid, searchQuery.trim(), nextOffset, selectedCategory, provider);
            if (token !== generation.current) return;
            setProjects(result.projects);
            setOffset(result.offset);
            setLimit(result.limit);
            setTotal(result.total);
        } catch (error) {
            if (token === generation.current) {
                setProjects([]);
                setTotal(null);
                clearAndAddHttpError({ key: 'beacon-mods', error });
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
        setPlan(undefined);
        clearFlashes('beacon-mods');
        reload(token)
            .then((nextContext) => {
                if (token === generation.current && nextContext.enabled && nextContext.provider_available)
                    return runSearch(0, '', '', token);

                return Promise.resolve();
            })
            .catch((error) => {
                if (token === generation.current) clearAndAddHttpError({ key: 'beacon-mods', error });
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
        const poll = async () => {
            try {
                const operation = await getModOperation(server.uuid, active.uuid);
                if (cancelled) return;
                failures = 0;
                setActive(operation);
                if (!['pending', 'running'].includes(operation.status)) {
                    const nextContext = await reload();
                    if (!nextContext.enabled && !nextContext.unrestored_mods?.length) {
                        await getServer(server.uuid).catch(() => undefined);
                    }
                    addFlash({
                        key: 'beacon-mods',
                        type: operation.status === 'succeeded' ? 'success' : 'error',
                        message:
                            operation.status === 'succeeded'
                                ? 'Mod operation completed.'
                                : operation.error?.message || 'The mod operation failed.',
                    });
                    return;
                }
                timer = window.setTimeout(poll, POLL_INTERVAL);
            } catch (error) {
                if (cancelled) return;
                failures++;
                if (!retryablePollError(error) || failures >= 6) {
                    clearAndAddHttpError({ key: 'beacon-mods', error });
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

    const awaitOperation = async (initial: ModOperation) => {
        let operation = initial;
        let failures = 0;
        setActive(initial);
        for (let attempt = 0; attempt < 720 && ['pending', 'running'].includes(operation.status); attempt++) {
            await wait(POLL_INTERVAL);
            try {
                operation = await getModOperation(server.uuid, operation.uuid);
                failures = 0;
                setActive(operation);
            } catch (error) {
                failures++;
                if (!retryablePollError(error) || failures >= 6) throw error;
                await wait(Math.min(POLL_INTERVAL * failures, 30000));
            }
        }
        await reload();
        if (operation.status !== 'succeeded') {
            throw new Error(operation.error?.message || 'The mod operation did not complete.');
        }
        setActive(null);
    };

    const loadPlan = async (selected: string, selectedProvider: ModProvider, beta: boolean, installation?: number) => {
        const token = generation.current;
        setVersionId(selected);
        setPlan(undefined);
        setModalError(undefined);
        if (!selected) return;
        setWorking(true);
        try {
            const nextPlan = await getModPlan(server.uuid, selected, selectedProvider, beta, installation);
            if (token === generation.current) setPlan(nextPlan);
        } catch (error) {
            if (token === generation.current) setModalError(httpErrorToHuman(error));
        } finally {
            if (token === generation.current) setWorking(false);
        }
    };

    const openVersionPicker = async (
        projectId: string,
        selectedProvider: ModProvider,
        installation?: ModInstallation
    ) => {
        const token = generation.current;
        setEditing(installation);
        setModalMode(installation ? 'update' : 'install');
        setModalProvider(selectedProvider);
        setVersions([]);
        setVersionId('');
        setPlan(undefined);
        setHideBeta(false);
        setModalError(undefined);
        setWorking(true);
        setModalVisible(true);
        clearFlashes('beacon-mods');
        try {
            const available = await getModVersions(server.uuid, projectId, selectedProvider);
            if (token !== generation.current) return;
            setVersions(available);
            const firstVersion = preferredContentVersion(available);
            if (firstVersion) await loadPlan(firstVersion.id, selectedProvider, true, installation?.id);
        } catch (error) {
            if (token === generation.current) setModalError(httpErrorToHuman(error));
        } finally {
            if (token === generation.current) setWorking(false);
        }
    };

    const openInstall = (project: ModProject) => {
        setSelectedProject(project);
        return openVersionPicker(project.id, provider);
    };

    const openUpdate = (installation: ModInstallation) =>
        openVersionPicker(installation.project_id, installation.provider, installation);

    const toggleHideBeta = (checked: boolean) => {
        setHideBeta(checked);
        const available = visibleContentVersions(versions, !checked);
        const selected = available.find((version) => version.id === versionId) ?? available[0];
        void loadPlan(selected?.id ?? '', modalProvider, !checked, editing?.id);
    };

    const submit = async () => {
        if (!versionId || !plan) return;
        setWorking(true);
        setModalError(undefined);
        let operation: ModOperation | undefined;
        try {
            operation =
                modalMode === 'update' && editing
                    ? await updateMod(server.uuid, editing.id, versionId, editing.provider, !hideBeta)
                    : await installMod(server.uuid, versionId, modalProvider, !hideBeta);
            setModalVisible(false);
            await awaitOperation(operation);
            addFlash({ key: 'beacon-mods', type: 'success', message: 'Mod operation completed.' });
        } catch (error) {
            if (operation) clearAndAddHttpError({ key: 'beacon-mods', error });
            else setModalError(httpErrorToHuman(error));
        } finally {
            setWorking(false);
        }
    };

    const confirmAction = async () => {
        if (!pendingAction) return;
        const current = pendingAction;
        setPendingAction(null);
        setWorking(true);
        clearFlashes('beacon-mods');
        try {
            const operation =
                current.action === 'reinstall'
                    ? await reinstallMod(server.uuid, current.installation.id)
                    : await uninstallMod(server.uuid, current.installation.id);
            await awaitOperation(operation);
            if (current.action === 'remove-archived') await getServer(server.uuid).catch(() => undefined);
            addFlash({ key: 'beacon-mods', type: 'success', message: 'Mod operation completed.' });
        } catch (error) {
            clearAndAddHttpError({ key: 'beacon-mods', error });
        } finally {
            setWorking(false);
        }
    };

    if (loading) return <Spinner size={'large'} centered />;

    return (
        <ServerContentBlock title={'Mod Installer'}>
            <FlashMessageRender byKey={'beacon-mods'} css={tw`mb-4`} />
            <Modal visible={modalVisible} onDismissed={() => setModalVisible(false)} showSpinnerOverlay={working}>
                <h2 css={tw`text-xl text-neutral-100 font-medium mb-2`}>
                    {modalMode === 'update'
                        ? `Update ${editing?.project_name || editing?.filename}`
                        : `Install ${selectedProject?.title || 'mod'}`}
                </h2>
                <p css={tw`text-sm text-neutral-300 mb-4`}>
                    Only versions compatible with Minecraft {context?.game_version} and {context?.loader} are shown.
                </p>
                <label css={tw`flex items-center gap-2 text-sm text-neutral-100`}>
                    <Input
                        type={'checkbox'}
                        checked={hideBeta}
                        disabled={working || versions.length === 0}
                        onChange={(event) => toggleHideBeta(event.currentTarget.checked)}
                        aria-describedby={'beacon-mods-beta-description'}
                    />
                    Hide beta
                </label>
                <p id={'beacon-mods-beta-description'} css={tw`text-xs text-neutral-300 mt-1 mb-3`}>
                    Limits automatic dependency selection to release versions.
                </p>
                <Select
                    aria-label={'Mod version'}
                    value={versionId}
                    disabled={working || visibleVersions.length === 0}
                    onChange={(event) =>
                        void loadPlan(event.currentTarget.value, modalProvider, !hideBeta, editing?.id)
                    }
                >
                    {visibleVersions.length === 0 && <option value={''}>No version available</option>}
                    {visibleVersions.map((item, index) => (
                        <option value={item.id} key={item.id}>
                            {index === 0 ? 'Latest compatible - ' : ''}
                            {item.name} ({item.version_number}){item.version_type === 'beta' ? ' [Beta]' : ''}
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
                        {hideBeta && versions.some((version) => version.version_type === 'beta')
                            ? 'Only compatible beta versions are available. Uncheck Hide beta to see them.'
                            : 'No compatible version is available for this server.'}
                    </p>
                )}
                {plan && (
                    <div css={tw`bg-neutral-700 rounded p-4 mt-4`}>
                        <p css={tw`text-sm text-neutral-100 mb-2`}>
                            {plan.files.length} file{plan.files.length === 1 ? '' : 's'} ·{' '}
                            {(plan.total_bytes / 1024 / 1024).toFixed(1)} MiB
                        </p>
                        {plan.files.map((file) => (
                            <p key={file.version_id} css={tw`text-xs text-neutral-300 mt-1`}>
                                {file.project_name} · {file.filename}
                                {file.dependency ? ' (required dependency)' : ''}
                            </p>
                        ))}
                        {plan.optional_dependencies.length > 0 && (
                            <p css={tw`text-xs text-yellow-200 mt-3`}>
                                {plan.optional_dependencies.length} optional dependency item(s) are not installed
                                automatically.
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
                    <Button type={'button'} color={'green'} onClick={submit} disabled={!plan || working}>
                        {modalMode === 'update' ? 'Update mod' : 'Install mod'}
                    </Button>
                </div>
            </Modal>
            <Dialog.Confirm
                title={
                    pendingAction?.action === 'remove-archived'
                        ? 'Delete this mod?'
                        : pendingAction?.action === 'reinstall'
                        ? 'Reinstall this mod?'
                        : 'Uninstall this mod?'
                }
                confirm={
                    pendingAction?.action === 'remove-archived'
                        ? 'Delete mod'
                        : pendingAction?.action === 'reinstall'
                        ? 'Reinstall mod'
                        : 'Uninstall mod'
                }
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
                    {pendingAction?.action === 'remove-archived'
                        ? 'The archived mod and its unused archived dependencies will be deleted.'
                        : serverStatus === 'running' || serverStatus === 'starting'
                        ? 'The server is running. The installer will stop it, apply the change, and start it again.'
                        : pendingAction?.action === 'reinstall'
                        ? 'The installer will download and reinstall the selected mod.'
                        : 'The installer will remove this mod and any dependencies that other mods installed through this panel no longer need.'}
                </p>
            </Dialog.Confirm>

            {unrestoredMods.length > 0 && (
                <ContentBox title={'Mods not restored'} css={tw`mb-6`} showLoadingOverlay={working}>
                    {unrestoredMods.map((mod) => (
                        <div
                            key={mod.id}
                            css={tw`flex items-center justify-between gap-3 py-3 border-b border-neutral-600 last:border-0`}
                        >
                            <div css={tw`min-w-0`}>
                                <p css={tw`text-sm text-neutral-100 break-words`}>{mod.project_name}</p>
                                <p css={tw`text-xs text-yellow-300 mt-1`}>{mod.reason}</p>
                            </div>
                            <Button
                                type={'button'}
                                color={'red'}
                                size={'xsmall'}
                                disabled={working || operationInProgress}
                                onClick={() => setPendingAction({ action: 'remove-archived', installation: mod })}
                            >
                                Delete
                            </Button>
                        </div>
                    ))}
                </ContentBox>
            )}

            {active && operationInProgress && (
                <ContentBox title={'Mod operation in progress'} css={tw`mb-6`}>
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

            {!context?.enabled ? (
                <ContentBox title={'Mod Installer unavailable'}>
                    <p css={tw`text-sm text-neutral-300`}>
                        {context?.unavailable_reason || 'Switch to Forge before installing mods.'}
                    </p>
                </ContentBox>
            ) : (
                <div css={tw`space-y-6`}>
                    <ContentBox title={'Installed mods'} showLoadingOverlay={working}>
                        {fileInventory.unavailable && (
                            <p css={tw`text-sm text-neutral-300 mb-2`}>Could not read server files.</p>
                        )}
                        {installedMods.length === 0 ? (
                            <p css={tw`text-sm text-neutral-300`}>No mods installed through this panel.</p>
                        ) : (
                            installedMods.map((item) => (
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
                                                {item.provider === 'curseforge' ? 'CurseForge' : 'Modrinth'} ·{' '}
                                                {item.version_number || item.version_id} · Minecraft {item.game_version}{' '}
                                                · {item.loader}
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
                                            disabled={working}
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
                                            disabled={working}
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
                                            disabled={working}
                                        >
                                            Uninstall
                                        </Button>
                                    </div>
                                </div>
                            ))
                        )}
                    </ContentBox>

                    <ContentBox title={'Browse mods'} showLoadingOverlay={working}>
                        <p css={tw`text-xs text-neutral-400 mb-3`}>
                            {provider === 'curseforge' ? 'CurseForge' : 'Modrinth'} · Minecraft {context.game_version} ·{' '}
                            {context.loader}
                        </p>
                        {!context.provider_available && (
                            <p css={tw`text-sm text-neutral-200 mb-4`}>{context.provider_unavailable_reason}</p>
                        )}
                        {provider === 'curseforge' && context.provider_available && (
                            <p css={tw`text-xs text-neutral-400 mb-3`}>
                                CurseForge does not identify every client-only mod. Check that a mod supports dedicated
                                servers.
                            </p>
                        )}
                        <div css={tw`grid grid-cols-1 md:grid-cols-4 gap-3`}>
                            <div>
                                <label css={tw`block text-xs uppercase text-neutral-200 mb-1`}>Provider</label>
                                <Select
                                    aria-label={'Provider'}
                                    value={provider}
                                    disabled={working}
                                    onChange={(event) => setProvider(event.currentTarget.value as ModProvider)}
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
                                    htmlFor={'mod-search-query'}
                                    css={tw`block text-xs uppercase text-neutral-200 mb-1`}
                                >
                                    Search query
                                </label>
                                <div css={tw`flex gap-3`}>
                                    <Input
                                        id={'mod-search-query'}
                                        value={query}
                                        disabled={!context.provider_available}
                                        onChange={(event) => setQuery(event.currentTarget.value)}
                                        onKeyDown={(event) => event.key === 'Enter' && !working && void runSearch(0)}
                                        placeholder={'Search mods'}
                                        aria-describedby={'mod-search-help'}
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
                                <p id={'mod-search-help'} css={tw`mt-2 text-xs text-neutral-200`}>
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
                            <ContentSearchEmpty onClearSearch={query.trim() ? clearSearch : undefined} />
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
                            <p css={tw`text-sm text-neutral-300`}>No mod operations have been recorded.</p>
                        ) : (
                            history.map((operation) => (
                                <div
                                    key={operation.uuid}
                                    css={tw`flex items-center justify-between py-2 border-b border-neutral-600 last:border-0`}
                                >
                                    <div>
                                        <p css={tw`text-sm text-neutral-200`}>{operation.type.replace('mod.', '')}</p>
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

export default ModInstallerContainer;
