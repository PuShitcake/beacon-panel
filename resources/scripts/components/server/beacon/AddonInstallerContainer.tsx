import React, { useEffect, useRef, useState } from 'react';
import tw from 'twin.macro';
import { ServerContext } from '@/state/server';
import { httpErrorToHuman } from '@/api/http';
import { preferredContentVersion, visibleContentVersions } from '@/api/server/beacon/contentVersionChannels';
import useFlash from '@/plugins/useFlash';
import FlashMessageRender from '@/components/FlashMessageRender';
import ServerContentBlock from '@/components/elements/ServerContentBlock';
import ContentBox from '@/components/elements/ContentBox';
import Button from '@/components/elements/Button';
import Input from '@/components/elements/Input';
import Select from '@/components/elements/Select';
import Modal from '@/components/elements/Modal';
import Spinner from '@/components/elements/Spinner';
import { Dialog } from '@/components/elements/dialog';
import ContentSearchEmpty from '@/components/server/beacon/ContentSearchEmpty';
import {
    AddonContext,
    AddonInstallation,
    AddonOperation,
    AddonPreview,
    AddonProject,
    AddonVersion,
    addonContext,
    addonSearch,
    addonVersions,
    addonPreview,
    addonOperation,
    installAddon,
    uninstallAddon,
} from '@/api/server/beacon/addons';

const AddonInstallerContainer = () => {
    const server = ServerContext.useStoreState((state) => state.server.data!);
    const { clearFlashes, clearAndAddHttpError, addFlash } = useFlash();
    const [context, setContext] = useState<AddonContext>();
    const [loading, setLoading] = useState(true);
    const [verifyingRuntime, setVerifyingRuntime] = useState(false);
    const [working, setWorking] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [refreshRequired, setRefreshRequired] = useState(false);
    const [provider, setProvider] = useState('curseforge');
    const [query, setQuery] = useState('');
    const [projects, setProjects] = useState<AddonProject[]>([]);
    const [offset, setOffset] = useState(0);
    const [total, setTotal] = useState<number | null>(null);
    const [world, setWorld] = useState('');
    const [catalogProject, setCatalogProject] = useState<AddonProject>();
    const [versions, setVersions] = useState<AddonVersion[]>([]);
    const [version, setVersion] = useState('');
    const [preview, setPreview] = useState<AddonPreview>();
    const [acknowledge, setAcknowledge] = useState(false);
    const [modal, setModal] = useState(false);
    const [modalError, setModalError] = useState<string>();
    const [hideBeta, setHideBeta] = useState(false);
    const [active, setActive] = useState<AddonOperation | null>(null);
    const [remove, setRemove] = useState<AddonInstallation | null>(null);
    const generation = useRef(0);
    const busy =
        working || refreshing || refreshRequired || (!!active && ['pending', 'running'].includes(active.status));
    const key = 'beacon-addons';
    const visibleVersions = visibleContentVersions(versions, !hideBeta);

    const reload = async (token = generation.current, verifyRuntime = false) => {
        const next = await addonContext(server.uuid, verifyRuntime);
        if (token !== generation.current) return;
        setContext(next);
        setActive(next.active_operation);
        setWorld((current) => (next.worlds.includes(current) ? current : next.worlds[0] || ''));
        setRefreshRequired(false);
        return next;
    };
    const verifyRuntime = async (token: number) => {
        setVerifyingRuntime(true);
        try {
            await reload(token, true);
        } catch (error) {
            if (token === generation.current) clearAndAddHttpError({ key, error });
        } finally {
            if (token === generation.current) setVerifyingRuntime(false);
        }
    };
    const search = async (page = 0, searchQuery = query, token = generation.current) => {
        setWorking(true);
        clearFlashes(key);
        try {
            const result = await addonSearch(server.uuid, searchQuery.trim(), page);
            if (token !== generation.current) return;
            setProjects(result.projects);
            setOffset(result.offset);
            setTotal(result.total);
        } catch (error) {
            if (token === generation.current) {
                setProjects([]);
                setTotal(null);
                clearAndAddHttpError({ key, error });
            }
        } finally {
            if (token === generation.current) setWorking(false);
        }
    };
    const clearSearch = () => {
        setQuery('');
        void search(0, '');
    };
    useEffect(() => {
        const token = ++generation.current;
        setLoading(true);
        setVerifyingRuntime(false);
        setWorking(false);
        setRefreshing(false);
        setProjects([]);
        setTotal(null);
        setModal(false);
        setPreview(undefined);
        reload(token)
            .then((next) => {
                if (next?.can_browse && next.curseforge_available) void search(0, query, token);
                if (next?.runtime_verification_required) void verifyRuntime(token);
            })
            .catch((error) => {
                if (token === generation.current) clearAndAddHttpError({ key, error });
            })
            .finally(() => {
                if (token === generation.current) setLoading(false);
            });
        return () => {
            generation.current++;
        };
    }, [server.uuid]);
    useEffect(() => {
        if (!active || !['pending', 'running'].includes(active.status)) return;
        let cancelled = false;
        let timer: number;
        let failures = 0;
        const token = generation.current;
        const poll = async () => {
            try {
                const result = await addonOperation(server.uuid, active.uuid);
                if (cancelled || token !== generation.current) return;
                failures = 0;
                setActive(result);
                if (!['pending', 'running'].includes(result.status)) {
                    addFlash({
                        key,
                        type: result.status === 'succeeded' ? 'success' : 'error',
                        message: result.error?.message || 'Add-on operation completed.',
                    });
                    setRefreshing(true);
                    try {
                        await reload(token);
                    } catch {
                        if (token === generation.current) setRefreshRequired(true);
                    } finally {
                        if (token === generation.current) setRefreshing(false);
                    }
                    return;
                }
            } catch (error) {
                if (cancelled) return;
                if (++failures >= 6) {
                    setRefreshRequired(true);
                    return;
                }
            }
            timer = window.setTimeout(poll, Math.min(5000 * Math.max(1, failures), 30000));
        };
        timer = window.setTimeout(poll, 5000);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [active?.uuid, active?.status]);

    const choose = async (project: AddonProject) => {
        const token = generation.current;
        setCatalogProject(project);
        setWorking(true);
        setPreview(undefined);
        setVersion('');
        setVersions([]);
        setHideBeta(false);
        setModalError(undefined);
        setAcknowledge(false);
        setModal(true);
        clearFlashes(key);
        try {
            const listed = await addonVersions(server.uuid, project.id);
            if (token !== generation.current) return;
            setVersions(listed);
            setVersion(preferredContentVersion(listed)?.id ?? '');
        } catch (error) {
            if (token === generation.current) setModalError(httpErrorToHuman(error));
        } finally {
            if (token === generation.current) setWorking(false);
        }
    };

    const selectVersion = (id: string) => {
        setVersion(id);
        setPreview(undefined);
        setAcknowledge(false);
        setModalError(undefined);
    };

    const toggleHideBeta = (checked: boolean) => {
        setHideBeta(checked);
        const available = visibleContentVersions(versions, !checked);
        if (!available.some((item) => item.id === version)) selectVersion(available[0]?.id ?? '');
    };

    const inspect = async (selection: File | string) => {
        const token = generation.current;
        if (typeof selection !== 'string') setCatalogProject(undefined);
        setWorking(true);
        setPreview(undefined);
        setAcknowledge(false);
        setModalError(undefined);
        clearFlashes(key);
        try {
            const result = await addonPreview(server.uuid, selection);
            if (token === generation.current) {
                setPreview(result);
                setModal(true);
            }
        } catch (error) {
            if (token !== generation.current) return;
            if (typeof selection === 'string') setModalError(httpErrorToHuman(error));
            else clearAndAddHttpError({ key, error });
        } finally {
            if (token === generation.current) setWorking(false);
        }
    };
    const mutate = async (installation?: AddonInstallation) => {
        if (busy || !context?.ready || (!installation && (!preview || !world || !acknowledge))) return;
        setWorking(true);
        setRemove(null);
        setModalError(undefined);
        clearFlashes(key);
        try {
            const result = installation
                ? await uninstallAddon(server.uuid, installation.id)
                : await installAddon(server.uuid, preview!.archive_id, world);
            setActive(result);
            setModal(false);
            setPreview(undefined);
        } catch (error) {
            if (installation) clearAndAddHttpError({ key, error });
            else setModalError(httpErrorToHuman(error));
        } finally {
            setWorking(false);
        }
    };
    const refresh = async () => {
        const token = generation.current;
        setWorking(true);
        clearFlashes(key);
        let next: AddonContext | undefined;
        try {
            next = await reload(token);
        } catch (error) {
            if (token === generation.current) clearAndAddHttpError({ key, error });
        } finally {
            if (token === generation.current) setWorking(false);
        }
        if (next?.can_browse && next.curseforge_available && !context?.can_browse) void search(0, query, token);
        if (next?.runtime_verification_required) void verifyRuntime(token);
    };
    if (loading) return <Spinner size={'large'} centered />;
    return (
        <ServerContentBlock title={'Add-ons Installer'}>
            <FlashMessageRender byKey={key} css={tw`mb-4`} />
            {!context?.can_browse ? (
                <ContentBox title={'Add-ons Installer'}>
                    <p css={tw`text-sm text-neutral-300 mb-4`}>
                        {context?.unavailable_reason || 'Unable to load Bedrock add-on details.'}
                    </p>
                    <Button type={'button'} onClick={refresh} disabled={working}>
                        Refresh
                    </Button>
                </ContentBox>
            ) : (
                <div css={tw`space-y-6`}>
                    <ContentBox title={'Bedrock add-ons'}>
                        <p css={tw`text-sm text-neutral-300`}>
                            {context.version ? `Bedrock ${context.version}. ` : ''}
                            Install behavior/resource packs into an existing world. Java mods and Marketplace purchases
                            are not supported.
                        </p>
                        {verifyingRuntime ? (
                            <div role={'status'} css={tw`flex items-center gap-3 mt-4 text-sm text-neutral-200`}>
                                <Spinner size={'small'} />
                                <p>
                                    Calculating the Bedrock server SHA-256 for the first time. Future visits reuse the
                                    result while the server binary stays the same.
                                </p>
                            </div>
                        ) : (
                            !context.ready && (
                                <div css={tw`mt-4`}>
                                    <p css={tw`text-sm text-neutral-300 mb-3`}>
                                        {context.unavailable_reason ||
                                            'Verify the Bedrock version before installing add-ons.'}
                                    </p>
                                    <Button type={'button'} onClick={refresh} disabled={busy}>
                                        Refresh
                                    </Button>
                                </div>
                            )
                        )}
                        <p css={tw`text-xs text-neutral-400 mt-2`}>
                            Experimental Features are never enabled automatically. Back up your world and check the
                            author&apos;s version and Script API requirements.
                        </p>
                    </ContentBox>
                    {refreshRequired && (
                        <ContentBox title={'Refresh required'}>
                            <p css={tw`text-sm text-neutral-300 mb-3`}>
                                Details could not be refreshed. No operation will be submitted again automatically.
                            </p>
                            <Button type={'button'} onClick={refresh} disabled={working}>
                                Refresh details
                            </Button>
                        </ContentBox>
                    )}
                    {active && (
                        <ContentBox title={'Latest add-on operation'}>
                            <p css={tw`text-sm text-neutral-200`}>
                                {active.error?.message || active.progress?.message || 'Waiting for the worker.'}
                            </p>
                            <div css={tw`bg-neutral-700 rounded h-2 mt-3 overflow-hidden`}>
                                <div
                                    css={tw`bg-cyan-500 h-full`}
                                    style={{ width: `${active.progress?.percent || 0}%` }}
                                />
                            </div>
                            <p css={tw`text-xs text-neutral-400 mt-2`}>
                                {active.status} · {active.progress?.percent || 0}%
                            </p>
                        </ContentBox>
                    )}
                    <ContentBox title={'Installed add-ons'} showLoadingOverlay={refreshing}>
                        {refreshing && <p css={tw`text-sm text-neutral-300`}>Refreshing installed add-ons...</p>}
                        {!refreshing && !context.installations.length && (
                            <p css={tw`text-sm text-neutral-300`}>No add-ons installed through this panel.</p>
                        )}
                        {context.installations.map((item) => (
                            <div
                                key={item.id}
                                css={tw`flex items-center justify-between py-3 border-b border-neutral-600 gap-3`}
                            >
                                <div>
                                    <p css={tw`text-sm text-neutral-100`}>
                                        {item.packs.map((pack) => pack.name).join(', ')}
                                    </p>
                                    <p css={tw`text-xs text-neutral-400`}>
                                        World: {item.world} · {item.provider}
                                    </p>
                                </div>
                                <Button
                                    type={'button'}
                                    size={'xsmall'}
                                    color={'red'}
                                    disabled={busy || !context.ready}
                                    onClick={() => setRemove(item)}
                                >
                                    Uninstall
                                </Button>
                            </div>
                        ))}
                    </ContentBox>
                    <ContentBox title={'Browse add-ons'} showLoadingOverlay={working}>
                        <Select
                            aria-label={'Provider'}
                            value={provider}
                            disabled={busy}
                            onChange={(event) => {
                                setProvider(event.currentTarget.value);
                                setPreview(undefined);
                                setVersions([]);
                            }}
                        >
                            <option value={'curseforge'}>CurseForge</option>
                            <option value={'upload'}>Upload archive</option>
                        </Select>
                        {provider === 'upload' ? (
                            <div css={tw`mt-4`}>
                                <label css={tw`block text-sm text-neutral-300 mb-2`}>
                                    Choose .mcpack, .mcaddon or ZIP. Available server storage and hosting limits apply.
                                </label>
                                <Input
                                    type={'file'}
                                    aria-label={'Add-on archive'}
                                    accept={'.mcpack,.mcaddon,.zip'}
                                    disabled={busy}
                                    onChange={(event) => {
                                        const file = event.currentTarget.files?.[0];
                                        if (file) void inspect(file);
                                        event.currentTarget.value = '';
                                    }}
                                />
                            </div>
                        ) : !context.curseforge_available ? (
                            <p css={tw`text-sm text-neutral-300 mt-4`}>
                                CurseForge requires an administrator-configured API key. You can upload an archive
                                instead.
                            </p>
                        ) : (
                            <>
                                <div css={tw`flex gap-3 mt-4`}>
                                    <Input
                                        aria-label={'Search add-ons'}
                                        value={query}
                                        maxLength={100}
                                        onChange={(event) => setQuery(event.currentTarget.value)}
                                        placeholder={'Search add-ons'}
                                        aria-describedby={'addon-search-help'}
                                        css={tw`placeholder:text-neutral-300`}
                                        onKeyDown={(event) => event.key === 'Enter' && !busy && void search()}
                                    />
                                    <Button type={'button'} disabled={busy} onClick={() => void search()}>
                                        Search
                                    </Button>
                                </div>
                                <p id={'addon-search-help'} css={tw`mt-2 text-xs text-neutral-200`}>
                                    Leave blank for popular results.
                                </p>
                                {projects.length > 0 && (
                                    <div css={tw`grid grid-cols-1 md:grid-cols-2 gap-3 mt-4`}>
                                        {projects.map((project) => (
                                            <button
                                                type={'button'}
                                                key={project.id}
                                                disabled={busy}
                                                onClick={() => void choose(project)}
                                                css={tw`flex items-start gap-3 text-left bg-neutral-700 hover:bg-neutral-600 rounded p-3 min-w-0`}
                                            >
                                                {project.icon_url && (
                                                    <img
                                                        src={project.icon_url}
                                                        alt={''}
                                                        loading={'lazy'}
                                                        decoding={'async'}
                                                        referrerPolicy={'no-referrer'}
                                                        css={tw`w-12 h-12 rounded object-cover flex-none`}
                                                    />
                                                )}
                                                <span css={tw`min-w-0`}>
                                                    <span css={tw`block text-sm text-neutral-100`}>
                                                        {project.title}
                                                    </span>
                                                    <span css={tw`block text-xs text-neutral-200 mt-1 line-clamp-2`}>
                                                        {project.description}
                                                    </span>
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                                {!busy && total !== null && projects.length === 0 && (
                                    <ContentSearchEmpty onClearSearch={query.trim() ? clearSearch : undefined} />
                                )}
                                {total !== null && total > 0 && (
                                    <div css={tw`flex justify-between mt-4`}>
                                        <Button
                                            type={'button'}
                                            size={'xsmall'}
                                            disabled={busy || !offset}
                                            onClick={() => void search(Math.max(0, offset - 20))}
                                        >
                                            Previous
                                        </Button>
                                        <span css={tw`text-xs self-center text-neutral-400`}>
                                            {offset + 1}–{Math.min(offset + 20, total)} of {total}
                                        </span>
                                        <Button
                                            type={'button'}
                                            size={'xsmall'}
                                            disabled={busy || offset + 20 >= total}
                                            onClick={() => void search(offset + 20)}
                                        >
                                            Next
                                        </Button>
                                    </div>
                                )}
                            </>
                        )}
                    </ContentBox>
                </div>
            )}
            <Modal
                visible={modal}
                top={false}
                onDismissed={() => {
                    setModal(false);
                    setPreview(undefined);
                }}
                showSpinnerOverlay={working}
            >
                <h2 css={tw`text-xl font-medium text-neutral-100 mb-3`}>
                    Install {catalogProject?.title || 'Bedrock add-on'}
                </h2>
                {catalogProject && (
                    <>
                        <label css={tw`flex items-center gap-2 text-sm text-neutral-100 mb-3`}>
                            <Input
                                type={'checkbox'}
                                checked={hideBeta}
                                disabled={working || versions.length === 0}
                                onChange={(event) => toggleHideBeta(event.currentTarget.checked)}
                            />
                            Hide beta
                        </label>
                        <Select
                            aria-label={'Add-on version'}
                            disabled={working || visibleVersions.length === 0}
                            value={version}
                            onChange={(event) => selectVersion(event.currentTarget.value)}
                        >
                            {visibleVersions.length === 0 && <option value={''}>No version available</option>}
                            {visibleVersions.map((item, index) => (
                                <option key={item.id} value={item.id}>
                                    {index === 0 ? 'Latest listed – ' : ''}
                                    {item.name}
                                    {item.version_type === 'beta' ? ' [Beta]' : ''}
                                </option>
                            ))}
                        </Select>
                        <Button
                            type={'button'}
                            css={tw`mt-3`}
                            disabled={busy || !version}
                            onClick={() => void inspect(version)}
                        >
                            Inspect archive
                        </Button>
                    </>
                )}
                {modalError && (
                    <p role={'alert'} css={tw`mt-3 rounded bg-red-900 p-3 text-sm text-red-100`}>
                        {modalError}
                    </p>
                )}
                {catalogProject && !working && !modalError && visibleVersions.length === 0 && (
                    <p role={'status'} css={tw`mt-3 text-sm text-neutral-300`}>
                        {hideBeta && versions.some((item) => item.version_type === 'beta')
                            ? 'Only beta versions are listed. Uncheck Hide beta to see them.'
                            : 'No supported version with a verifiable archive is available for this add-on.'}
                    </p>
                )}
                {preview && (
                    <div css={tw`mt-4 space-y-3`}>
                        {preview.packs.map((pack) => (
                            <div key={pack.uuid} css={tw`bg-neutral-700 rounded p-3`}>
                                <p css={tw`text-sm text-neutral-100`}>
                                    {pack.name} · {pack.version.join('.')}
                                </p>
                                <p css={tw`text-xs text-neutral-400`}>
                                    {pack.directory === 'behavior_packs' ? 'Behavior pack' : 'Resource pack'} · Minimum
                                    Bedrock {pack.minimum_engine?.join('.')}
                                    {pack.scripts ? ' · Script API required' : ''}
                                </p>
                            </div>
                        ))}
                        <label css={tw`block text-xs text-neutral-300`}>
                            World
                            <Select
                                aria-label={'World'}
                                value={world}
                                disabled={working}
                                onChange={(event) => setWorld(event.currentTarget.value)}
                            >
                                {context?.worlds.map((name) => (
                                    <option key={name} value={name}>
                                        {name}
                                    </option>
                                ))}
                            </Select>
                        </label>
                        <p css={tw`text-xs text-yellow-200`}>
                            The installer will stop the server if needed, create a full safety backup, and restart it
                            only if it was running. Experimental Features stay as configured. Check the author&apos;s
                            requirements before installing.
                        </p>
                        <label css={tw`flex gap-2 items-start text-sm text-neutral-300`}>
                            <input
                                aria-label={'Acknowledge add-on requirements'}
                                type={'checkbox'}
                                checked={acknowledge}
                                onChange={(event) => setAcknowledge(event.currentTarget.checked)}
                            />
                            <span>
                                I have checked the author&apos;s Bedrock version, Script API and experimental
                                requirements.
                            </span>
                        </label>
                    </div>
                )}
                {!context?.ready && (
                    <div role={'status'} css={tw`flex items-center gap-3 mt-5 text-sm text-neutral-200`}>
                        {verifyingRuntime && <Spinner size={'small'} />}
                        <p>
                            {verifyingRuntime
                                ? 'Checking the Bedrock version. You can install the add-on once the check finishes.'
                                : context?.unavailable_reason ||
                                  'Close this window and refresh to verify the Bedrock version.'}
                        </p>
                    </div>
                )}
                <div css={tw`flex justify-end gap-3 mt-5`}>
                    <Button type={'button'} color={'grey'} disabled={working} onClick={() => setModal(false)}>
                        Cancel
                    </Button>
                    <Button
                        type={'button'}
                        disabled={busy || !context?.ready || !preview || !world || !acknowledge}
                        onClick={() => void mutate()}
                    >
                        Install add-on
                    </Button>
                </div>
            </Modal>
            <Dialog.Confirm
                title={'Uninstall this add-on?'}
                confirm={'Uninstall add-on'}
                open={!!remove}
                onClose={() => setRemove(null)}
                onConfirmed={() => void mutate(remove || undefined)}
            >
                Bedrock will stop automatically if running. A full safety backup is required. Only the managed packs and
                their selected-world references are removed; world data is preserved. Pack folders are retained
                privately for recovery.
            </Dialog.Confirm>
        </ServerContentBlock>
    );
};

export default AddonInstallerContainer;
