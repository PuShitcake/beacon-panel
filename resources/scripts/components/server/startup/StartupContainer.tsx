import React, { useCallback, useEffect, useState } from 'react';
import TitledGreyBox from '@/components/elements/TitledGreyBox';
import tw from 'twin.macro';
import VariableBox from '@/components/server/startup/VariableBox';
import ServerContentBlock from '@/components/elements/ServerContentBlock';
import getServerStartup from '@/api/swr/getServerStartup';
import Spinner from '@/components/elements/Spinner';
import { ServerError } from '@/components/elements/ScreenBlock';
import { httpErrorToHuman } from '@/api/http';
import { ServerContext } from '@/state/server';
import { useDeepCompareEffect } from '@/plugins/useDeepCompareEffect';
import Select from '@/components/elements/Select';
import isEqual from 'react-fast-compare';
import Input from '@/components/elements/Input';
import setSelectedDockerImage from '@/api/server/setSelectedDockerImage';
import InputSpinner from '@/components/elements/InputSpinner';
import useFlash from '@/plugins/useFlash';
import { Button } from '@/components/elements/button/index';
import { Dialog } from '@/components/elements/dialog';
import { usePermissions } from '@/plugins/usePermissions';
import { ServerEggVariable } from '@/api/server/types';
import updateStartupVariable from '@/api/server/updateStartupVariable';
import reinstallServer, {
    getReinstallContext,
    ModReinstallPolicy,
    ReinstallContext,
} from '@/api/server/reinstallServer';
import ReinstallModsDialog from '@/components/server/settings/ReinstallModsDialog';
import FlashMessageRender from '@/components/FlashMessageRender';
import useModpackLookup, { validProjectId } from '@/components/server/startup/useModpackLookup';

const modpackVariableNames = ['PROJECT_ID', 'VERSION'];
type DraftValue = { value: string; automatic?: boolean };

const StartupContainer = () => {
    const [loading, setLoading] = useState(false);
    const [drafts, setDrafts] = useState<Map<string, DraftValue>>(new Map());
    const [saving, setSaving] = useState<string>();
    const [confirmModpack, setConfirmModpack] = useState(false);
    const [checkingMods, setCheckingMods] = useState(false);
    const [modContext, setModContext] = useState<ReinstallContext>();
    const [saveStatus, setSaveStatus] = useState<Record<string, 'saved' | 'failed' | 'reinstallFailed' | undefined>>(
        {}
    );
    const [canEdit, canReinstall] = usePermissions(['startup.update', 'settings.reinstall']);
    const { clearFlashes, clearAndAddHttpError } = useFlash();

    const uuid = ServerContext.useStoreState((state) => state.server.data!.uuid);
    const setServerFromState = ServerContext.useStoreActions((actions) => actions.server.setServerFromState);
    const skipScripts = ServerContext.useStoreState((state) => state.server.data!.skipScripts);
    const canReinstallModpack = canReinstall && !skipScripts;
    const variables = ServerContext.useStoreState(
        ({ server }) => ({
            variables: server.data!.variables,
            invocation: server.data!.invocation,
            dockerImage: server.data!.dockerImage,
        }),
        isEqual
    );

    const { data, error, isValidating, mutate } = getServerStartup(uuid, {
        ...variables,
        dockerImages: { [variables.dockerImage]: variables.dockerImage },
    });
    const variableValue = (variable: ServerEggVariable) =>
        drafts.get(variable.envVariable)?.value ?? variable.serverValue ?? variable.defaultValue;
    const projectVariable = data?.variables.find((variable) => variable.envVariable === 'PROJECT_ID');
    const fileVariable = data?.variables.find((variable) => variable.envVariable === 'VERSION');
    const savedProjectId = projectVariable?.serverValue ?? projectVariable?.defaultValue ?? '';
    const savedFileId = fileVariable?.serverValue ?? fileVariable?.defaultValue ?? '';
    const modpackProjectId = projectVariable ? variableValue(projectVariable) : '';
    const modpackLookup = data?.modpackProjectLookup === true;
    const projectLookup = useModpackLookup(uuid, modpackLookup, modpackProjectId);
    const fileLookup = useModpackLookup(
        uuid,
        modpackLookup && !!fileVariable,
        modpackProjectId,
        fileVariable ? variableValue(fileVariable) : ''
    );
    const automaticVersion = drafts.get('VERSION')?.automatic === true;
    const canConfirmModpack =
        !fileVariable || !projectVariable || fileLookup.status === 'found' || fileLookup.status === 'zip';
    const isModpackVariable = (variable: ServerEggVariable) =>
        modpackLookup && modpackVariableNames.includes(variable.envVariable);
    const changedVariables = (data?.variables ?? []).filter(
        (variable) => variable.isEditable && variableValue(variable) !== (variable.serverValue ?? variable.defaultValue)
    );
    const otherChanges = changedVariables.filter((variable) => !isModpackVariable(variable));
    const modpackChanges = changedVariables.filter(isModpackVariable);
    const showOtherSave =
        canEdit && data?.variables.some((variable) => variable.isEditable && !isModpackVariable(variable));
    const showModpackSave =
        canEdit && data?.variables.some((variable) => variable.isEditable && isModpackVariable(variable));

    const updateDraft = useCallback(
        (variable: ServerEggVariable, value: string) => {
            setDrafts((current) => {
                const next = new Map(current);
                const selectingFileForChangedProject =
                    modpackLookup &&
                    variable.envVariable === 'VERSION' &&
                    (next.get('PROJECT_ID')?.value ?? savedProjectId).trim() !== savedProjectId.trim();
                if (value === (variable.serverValue ?? variable.defaultValue) && !selectingFileForChangedProject) {
                    next.delete(variable.envVariable);
                } else {
                    next.set(variable.envVariable, { value });
                }
                if (modpackLookup && variable.envVariable === 'PROJECT_ID' && fileVariable?.isEditable) {
                    const fileDraft = next.get('VERSION');
                    const changedProject = validProjectId.test(value.trim()) && value.trim() !== savedProjectId.trim();
                    if (changedProject && (!fileDraft || fileDraft.automatic)) {
                        next.set('VERSION', { value: 'latest', automatic: true });
                    } else if (
                        !changedProject &&
                        (fileDraft?.automatic ||
                            (value.trim() === savedProjectId.trim() && fileDraft?.value === savedFileId))
                    ) {
                        next.delete('VERSION');
                    }
                }
                return next;
            });
            const scope = modpackLookup && modpackVariableNames.includes(variable.envVariable) ? 'modpack' : 'group';
            setSaveStatus((current) => ({ ...current, [scope]: undefined }));
            clearFlashes(`server:startup:${variable.envVariable}`);
            if (scope === 'modpack') clearFlashes('startup:modpack-reinstall');
        },
        [clearFlashes, modpackLookup, fileVariable?.isEditable, savedProjectId, savedFileId]
    );

    const saveVariables = async (
        scope: string,
        changes: ServerEggVariable[],
        reinstall = false,
        policy?: ModReinstallPolicy,
        revision?: string
    ) => {
        const retryReinstall = reinstall && saveStatus.modpack === 'reinstallFailed';
        if (!canEdit || saving || (!changes.length && !retryReinstall) || (reinstall && !canReinstallModpack)) return;

        setSaving(scope);
        setSaveStatus((current) => ({ ...current, [scope]: undefined }));
        if (reinstall) clearFlashes('startup:modpack-reinstall');
        try {
            for (const variable of changes) {
                const flashKey = `server:startup:${variable.envVariable}`;
                clearFlashes(flashKey);
                try {
                    const [response, invocation] = await updateStartupVariable(
                        uuid,
                        variable.envVariable,
                        variableValue(variable)
                    );
                    await mutate(
                        (current) => ({
                            ...current,
                            invocation,
                            variables: current.variables.map((v) =>
                                v.envVariable === response.envVariable
                                    ? { ...response, serverValue: response.serverValue ?? '' }
                                    : v
                            ),
                        }),
                        false
                    );
                    setDrafts((current) => {
                        const next = new Map(current);
                        next.delete(variable.envVariable);
                        return next;
                    });
                } catch (error) {
                    clearAndAddHttpError({ key: flashKey, error });
                    setSaveStatus((current) => ({ ...current, [scope]: 'failed' }));
                    return;
                }
            }
            if (scope === 'modpack') {
                setDrafts((current) => {
                    const next = new Map(current);
                    modpackVariableNames.forEach((name) => next.delete(name));
                    return next;
                });
            }
            if (reinstall) {
                try {
                    await reinstallServer(uuid, policy, revision);
                } catch (error) {
                    clearAndAddHttpError({ key: 'startup:modpack-reinstall', error });
                    setSaveStatus((current) => ({ ...current, [scope]: 'reinstallFailed' }));
                    return;
                }
                setServerFromState((server) => (server?.uuid === uuid ? { ...server, status: 'installing' } : server));
            }
            setSaveStatus((current) => ({ ...current, [scope]: 'saved' }));
        } finally {
            setSaving(undefined);
        }
    };

    const confirmModpackChange = async () => {
        if (!canConfirmModpack || checkingMods || saving) return;
        setConfirmModpack(false);
        if (!canReinstallModpack) {
            void saveVariables('modpack', modpackChanges);
            return;
        }
        setCheckingMods(true);
        clearFlashes('startup:modpack-reinstall');
        try {
            const context = await getReinstallContext(uuid);
            if (context.requires_mod_policy) {
                setModContext(context);
            } else {
                await saveVariables('modpack', modpackChanges, true);
            }
        } catch (error) {
            clearAndAddHttpError({ key: 'startup:modpack-reinstall', error });
        } finally {
            setCheckingMods(false);
        }
    };

    const renderSaveControl = (scope: string, changes: ServerEggVariable[], label: string, buttonText = 'Save') => (
        <div css={tw`flex flex-wrap items-center justify-end gap-3`}>
            <span role={'status'} css={tw`text-sm text-neutral-300`}>
                {saveStatus[scope] === 'reinstallFailed'
                    ? 'Changes saved. Reinstall could not be confirmed.'
                    : saveStatus[scope] === 'failed'
                    ? 'Some changes could not be saved.'
                    : changes.length
                    ? 'Unsaved changes'
                    : saveStatus[scope] === 'saved'
                    ? 'Changes saved.'
                    : ''}
            </span>
            <Button
                type={'button'}
                aria-label={label}
                aria-busy={saving === scope}
                disabled={
                    !!saving ||
                    checkingMods ||
                    (!changes.length &&
                        !(scope === 'modpack' && canReinstallModpack && saveStatus.modpack === 'reinstallFailed'))
                }
                onClick={() => (scope === 'group' ? void saveVariables(scope, changes) : setConfirmModpack(true))}
            >
                {saving === scope
                    ? 'Saving...'
                    : checkingMods && scope === 'modpack'
                    ? 'Checking...'
                    : saveStatus[scope] === 'reinstallFailed'
                    ? 'Reinstall'
                    : buttonText}
            </Button>
        </div>
    );

    const isCustomImage =
        data &&
        !Object.values(data.dockerImages)
            .map((v) => v.toLowerCase())
            .includes(variables.dockerImage.toLowerCase());

    useEffect(() => {
        // Since we're passing in initial data this will not trigger on mount automatically. We
        // want to always fetch fresh information from the API however when we're loading the startup
        // information.
        mutate();
    }, []);

    useDeepCompareEffect(() => {
        if (!data) return;

        setServerFromState((s) => ({
            ...s,
            invocation: data.invocation,
            variables: data.variables,
        }));
    }, [data]);

    const updateSelectedDockerImage = useCallback(
        (v: React.ChangeEvent<HTMLSelectElement>) => {
            setLoading(true);
            clearFlashes('startup:image');

            const image = v.currentTarget.value;
            setSelectedDockerImage(uuid, image)
                .then(() => setServerFromState((s) => ({ ...s, dockerImage: image })))
                .catch((error) => {
                    console.error(error);
                    clearAndAddHttpError({ key: 'startup:image', error });
                })
                .then(() => setLoading(false));
        },
        [uuid]
    );

    return !data ? (
        !error || (error && isValidating) ? (
            <Spinner centered size={Spinner.Size.LARGE} />
        ) : (
            <ServerError title={'Oops!'} message={httpErrorToHuman(error)} onRetry={() => mutate()} />
        )
    ) : (
        <ServerContentBlock title={'Startup Settings'} showFlashKey={'startup:image'}>
            <Dialog open={confirmModpack} title={'Confirm Modpack Change'} onClose={() => setConfirmModpack(false)}>
                {modpackChanges.length > 0 && (
                    <ul css={tw`mt-3 space-y-2 text-sm`}>
                        {modpackChanges.map((variable) => (
                            <li key={variable.envVariable}>
                                <strong>{variable.name}</strong>
                                <div css={tw`break-all text-neutral-300`}>
                                    {(variable.serverValue ?? variable.defaultValue) || '(empty)'} &rarr;{' '}
                                    {variableValue(variable) || '(empty)'}
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
                {projectVariable && fileVariable && (
                    <div css={tw`mt-3 text-sm`} aria-live={'polite'}>
                        {fileLookup.status === 'found' ? (
                            <>
                                {automaticVersion && <p>The latest modpack version has been selected automatically.</p>}
                                <p>
                                    <strong>Selected version: </strong>
                                    {fileLookup.message}
                                </p>
                            </>
                        ) : fileLookup.status === 'zip' ? (
                            <p>Uploaded server.zip</p>
                        ) : (
                            <p css={fileLookup.status === 'loading' ? tw`text-neutral-300` : tw`text-red-300`}>
                                {fileLookup.message}
                            </p>
                        )}
                        {fileLookup.status === 'error' && (
                            <Button.Text size={Button.Sizes.Small} css={tw`mt-2`} onClick={fileLookup.retry}>
                                Retry lookup
                            </Button.Text>
                        )}
                    </div>
                )}
                {canReinstallModpack ? (
                    <>
                        <p css={tw`mt-3 text-sm`}>
                            The server will stop and reinstall the selected Minecraft version, mod loader, mods and
                            modpack configuration files. Old mod files may remain.
                        </p>
                        <p css={tw`mt-3 text-sm`}>
                            The standard reinstall does not delete the existing world folder. Pack files and installers
                            may overwrite or modify existing world data. Back up your server first.
                        </p>
                    </>
                ) : (
                    <p css={tw`mt-3 text-sm`}>
                        Your selected IDs will be saved.{' '}
                        {skipScripts
                            ? 'Reinstallation is disabled for this server.'
                            : 'A user with reinstall permission must reinstall the server from Settings.'}
                    </p>
                )}
                <Dialog.Footer>
                    <Button.Text onClick={() => setConfirmModpack(false)}>Cancel</Button.Text>
                    <Button.Danger
                        disabled={!canConfirmModpack || !!saving || !canEdit}
                        onClick={() => void confirmModpackChange()}
                    >
                        {canReinstallModpack ? 'Reinstall' : 'Confirm Change'}
                    </Button.Danger>
                </Dialog.Footer>
            </Dialog>
            <ReinstallModsDialog
                context={modContext}
                onClose={() => setModContext(undefined)}
                onSelect={(policy) => {
                    const revision = modContext?.mod_revision;
                    if (!revision || !canConfirmModpack || !modContext?.can_manage_mods) return;
                    setModContext(undefined);
                    void saveVariables('modpack', modpackChanges, true, policy, revision);
                }}
            />
            <div css={tw`md:flex`}>
                <TitledGreyBox title={'Startup Command'} css={tw`flex-1`}>
                    <div css={tw`px-1 py-2`}>
                        <p css={tw`font-mono bg-neutral-900 rounded py-2 px-4`}>{data.invocation}</p>
                    </div>
                </TitledGreyBox>
                <TitledGreyBox title={'Docker Image'} css={tw`flex-1 lg:flex-none lg:w-1/3 mt-8 md:mt-0 md:ml-10`}>
                    {Object.keys(data.dockerImages).length > 1 && !isCustomImage ? (
                        <>
                            <InputSpinner visible={loading}>
                                <Select
                                    disabled={Object.keys(data.dockerImages).length < 2}
                                    onChange={updateSelectedDockerImage}
                                    defaultValue={variables.dockerImage}
                                >
                                    {Object.keys(data.dockerImages).map((key) => (
                                        <option key={data.dockerImages[key]} value={data.dockerImages[key]}>
                                            {key}
                                        </option>
                                    ))}
                                </Select>
                            </InputSpinner>
                            <p css={tw`text-xs text-neutral-300 mt-2`}>
                                This is an advanced feature allowing you to select a Docker image to use when running
                                this server instance.
                            </p>
                        </>
                    ) : (
                        <>
                            <Input disabled readOnly value={variables.dockerImage} />
                            {isCustomImage && (
                                <p css={tw`text-xs text-neutral-300 mt-2`}>
                                    This server uses a custom Docker image that cannot be changed through this UI.
                                </p>
                            )}
                        </>
                    )}
                </TitledGreyBox>
            </div>
            <h3 css={tw`mt-8 mb-2 text-2xl`}>Variables</h3>
            <div css={tw`grid gap-8 md:grid-cols-2`}>
                {data.variables.map((variable) => (
                    <VariableBox
                        key={variable.envVariable}
                        variable={variable}
                        value={variableValue(variable)}
                        readOnly={!canEdit || !variable.isEditable || !!saving || checkingMods}
                        onChange={updateDraft}
                        modpackLookupMessage={
                            isModpackVariable(variable)
                                ? variable.envVariable === 'VERSION'
                                    ? fileLookup.message
                                    : projectLookup.message
                                : undefined
                        }
                    />
                ))}
            </div>
            {(showOtherSave || showModpackSave) && (
                <div css={[tw`mt-6`, data.variables.length === 1 && tw`md:w-1/2 md:pr-4`]}>
                    {showModpackSave && <FlashMessageRender byKey={'startup:modpack-reinstall'} css={tw`mb-3`} />}
                    <div css={tw`flex flex-wrap justify-end gap-4`}>
                        {showOtherSave &&
                            renderSaveControl(
                                'group',
                                otherChanges,
                                'Save',
                                showModpackSave ? 'Save Variables' : 'Save'
                            )}
                        {showModpackSave &&
                            renderSaveControl(
                                'modpack',
                                modpackChanges,
                                saveStatus.modpack === 'reinstallFailed' ? 'Retry Reinstall' : 'Save Modpack Changes',
                                showOtherSave ? 'Save Modpack' : 'Save'
                            )}
                    </div>
                </div>
            )}
        </ServerContentBlock>
    );
};

export default StartupContainer;
