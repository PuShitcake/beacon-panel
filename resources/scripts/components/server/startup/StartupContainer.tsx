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
import { usePermissions } from '@/plugins/usePermissions';
import { ServerEggVariable } from '@/api/server/types';
import updateStartupVariable from '@/api/server/updateStartupVariable';

const modpackVariableNames = ['PROJECT_ID', 'VERSION'];

const StartupContainer = () => {
    const [loading, setLoading] = useState(false);
    const [drafts, setDrafts] = useState<Map<string, string>>(new Map());
    const [saving, setSaving] = useState<string>();
    const [saveStatus, setSaveStatus] = useState<Record<string, 'saved' | 'failed' | undefined>>({});
    const [canEdit] = usePermissions(['startup.update']);
    const { clearFlashes, clearAndAddHttpError } = useFlash();

    const uuid = ServerContext.useStoreState((state) => state.server.data!.uuid);
    const software = ServerContext.useStoreState((state) => state.server.data!.beaconCapabilities?.software);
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
        drafts.get(variable.envVariable) ?? variable.serverValue ?? variable.defaultValue;
    const projectVariable = data?.variables.find((variable) => variable.envVariable === 'PROJECT_ID');
    const modpackProjectId = projectVariable ? variableValue(projectVariable) : '';
    const modpackLookup = data?.modpackProjectLookup === true;
    const isModpackVariable = (variable: ServerEggVariable) =>
        modpackLookup && modpackVariableNames.includes(variable.envVariable);
    const changedVariables = (data?.variables ?? []).filter(
        (variable) => variable.isEditable && variableValue(variable) !== (variable.serverValue ?? variable.defaultValue)
    );
    const otherChanges = changedVariables.filter((variable) => !isModpackVariable(variable));

    const updateDraft = useCallback(
        (variable: ServerEggVariable, value: string) => {
            setDrafts((current) => {
                const next = new Map(current);
                if (value === (variable.serverValue ?? variable.defaultValue)) {
                    next.delete(variable.envVariable);
                } else {
                    next.set(variable.envVariable, value);
                }
                return next;
            });
            const scope =
                modpackLookup && modpackVariableNames.includes(variable.envVariable) ? variable.envVariable : 'group';
            setSaveStatus((current) => ({ ...current, [scope]: undefined }));
            clearFlashes(`server:startup:${variable.envVariable}`);
        },
        [clearFlashes, modpackLookup]
    );

    const saveVariables = async (scope: string, changes: ServerEggVariable[]) => {
        if (!canEdit || saving || !changes.length) return;

        setSaving(scope);
        setSaveStatus((current) => ({ ...current, [scope]: undefined }));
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
            setSaveStatus((current) => ({ ...current, [scope]: 'saved' }));
        } finally {
            setSaving(undefined);
        }
    };

    const renderSaveControl = (scope: string, changes: ServerEggVariable[], label: string) => (
        <div css={tw`flex flex-wrap items-center justify-end gap-3`}>
            <span role={'status'} css={tw`text-sm text-neutral-300`}>
                {saveStatus[scope] === 'failed'
                    ? scope === 'group'
                        ? 'Some changes could not be saved.'
                        : 'Could not save changes.'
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
                disabled={!!saving || !changes.length}
                onClick={() => saveVariables(scope, changes)}
            >
                {saving === scope ? 'Saving...' : 'Save'}
            </Button>
        </div>
    );

    const setServerFromState = ServerContext.useStoreActions((actions) => actions.server.setServerFromState);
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
            {software === 'curseforge' && (
                <p css={tw`mb-6 text-sm text-neutral-300`}>
                    Enter the Modpack Project ID and Modpack File ID below. Use latest for the latest file. Save each
                    changed ID, then use Reinstall Server in Settings to install the selected pack. Reinstall may
                    overwrite files; create a backup first. The Java image is selected automatically after installation
                    and verified before automatic startup.
                </p>
            )}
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
            <div css={tw`mt-8 mb-2 flex flex-wrap items-center justify-between gap-3`}>
                <h3 css={tw`text-2xl`}>Variables</h3>
                {canEdit &&
                    data.variables.some((variable) => variable.isEditable && !isModpackVariable(variable)) &&
                    renderSaveControl('group', otherChanges, 'Save')}
            </div>
            <div css={tw`grid gap-8 md:grid-cols-2`}>
                {data.variables.map((variable) => (
                    <VariableBox
                        key={variable.envVariable}
                        variable={variable}
                        value={variableValue(variable)}
                        readOnly={!canEdit || !variable.isEditable || !!saving}
                        onChange={updateDraft}
                        modpackProjectLookup={isModpackVariable(variable)}
                        modpackProjectId={variable.envVariable === 'VERSION' ? modpackProjectId : undefined}
                        saveControl={
                            canEdit &&
                            variable.isEditable &&
                            isModpackVariable(variable) &&
                            renderSaveControl(
                                variable.envVariable,
                                changedVariables.filter((changed) => changed.envVariable === variable.envVariable),
                                `Save ${variable.name}`
                            )
                        }
                    />
                ))}
            </div>
        </ServerContentBlock>
    );
};

export default StartupContainer;
