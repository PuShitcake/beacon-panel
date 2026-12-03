import React, { useEffect, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';
import tw from 'twin.macro';
import useSWR from 'swr';
import { ServerContext } from '@/state/server';
import { httpErrorToHuman } from '@/api/http';
import TitledGreyBox from '@/components/elements/TitledGreyBox';
import Input from '@/components/elements/Input';
import Select from '@/components/elements/Select';
import { Button } from '@/components/elements/button/index';
import { Dialog } from '@/components/elements/dialog';
import {
    changeServerSoftware,
    getSoftwareChange,
    getSoftwareChangeOperation,
    SoftwareChangeOperation,
} from '@/api/server/beacon/softwareChange';

const active = (operation?: SoftwareChangeOperation | null) =>
    operation?.status === 'pending' || operation?.status === 'running';
const validId = (value: string) => /^[1-9][0-9]{0,18}$/.test(value);

export default () => {
    const server = ServerContext.useStoreState((state) => state.server.data!);
    const refreshServer = ServerContext.useStoreActions((actions) => actions.server.getServer);
    const {
        data: context,
        error: contextError,
        mutate,
    } = useSWR(`software-change:${server.uuid}`, () => getSoftwareChange(server.uuid), { shouldRetryOnError: false });
    const [operation, setOperation] = useState<SoftwareChangeOperation>();
    const [open, setOpen] = useState(false);
    const [target, setTarget] = useState('');
    const [project, setProject] = useState('');
    const [file, setFile] = useState('latest');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState('');
    const [pollError, setPollError] = useState(false);
    const request = useRef({ intent: '', key: '', sending: false });
    const currentOperation = operation ?? context?.operation;
    const operationId = active(currentOperation) ? currentOperation?.uuid : undefined;
    const curseForge = target === 'curseforge';
    const withoutBackup = context?.backup_available === false;
    const ready =
        !!target && (!curseForge || (validId(project.trim()) && (file.trim() === 'latest' || validId(file.trim()))));

    useEffect(() => {
        if (!operationId) return;

        let cancelled = false;
        let timer: number;
        const poll = async () => {
            try {
                const next = await getSoftwareChangeOperation(server.uuid, operationId);
                if (cancelled) return;
                setOperation(next);
                setPollError(false);
                if (!active(next)) {
                    void mutate();
                    void refreshServer(server.uuid).catch(() => undefined);
                    return;
                }
            } catch {
                if (!cancelled) setPollError(true);
            }
            if (!cancelled) timer = window.setTimeout(poll, 5000);
        };
        timer = window.setTimeout(poll, 5000);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [server.uuid, operationId, mutate, refreshServer]);

    const submit = async () => {
        if (!ready || request.current.sending) return;
        const selection = {
            target,
            ...(curseForge ? { project_id: project.trim(), file_id: file.trim() } : {}),
            ...(withoutBackup ? { without_backup: true as const } : {}),
        };
        const intent = JSON.stringify(selection);
        if (request.current.intent !== intent) request.current = { intent, key: uuid(), sending: false };
        request.current.sending = true;
        setSending(true);
        setError('');
        try {
            const next = await changeServerSoftware(server.uuid, selection, request.current.key);
            request.current.intent = '';
            setOperation(next);
            setOpen(false);
            void refreshServer(server.uuid).catch(() => undefined);
        } catch (failure) {
            setError(httpErrorToHuman(failure));
            void mutate();
        } finally {
            request.current.sending = false;
            setSending(false);
        }
    };

    if (!context?.available && !server.beaconSoftwareChange) return null;

    return (
        <TitledGreyBox title={'Change Server Software'} css={tw`mt-6 md:mt-10`}>
            {contextError && <p css={tw`text-sm text-yellow-300`}>Could not read the software change status.</p>}
            {currentOperation?.progress && (
                <div css={tw`mb-4 text-sm`} aria-live={'polite'}>
                    <p>{currentOperation.progress.message}</p>
                    {operationId && (
                        <progress css={tw`w-full mt-2`} max={100} value={currentOperation.progress.percent} />
                    )}
                </div>
            )}
            {pollError && <p css={tw`mb-4 text-sm text-yellow-300`}>Waiting to reconnect to the operation status.</p>}
            {context?.current && <p css={tw`text-sm`}>Current software: {context.current}</p>}
            {!operationId && (!currentOperation?.manual_recovery || !server.beaconSoftwareChange) && (
                <>
                    <p css={tw`text-sm mt-2`}>Install different software on this server while keeping its address.</p>
                    {withoutBackup && <p css={tw`text-sm text-yellow-300 mt-2`}>No backup will be created.</p>}
                    <div css={tw`mt-6 text-right`}>
                        <Button
                            disabled={!context?.targets.length || !!server.beaconSoftwareChange}
                            onClick={() => {
                                setError('');
                                setOpen(true);
                            }}
                        >
                            Change Server Software
                        </Button>
                    </div>
                </>
            )}
            <Dialog
                open={open}
                title={'Change Server Software'}
                onClose={() => !sending && setOpen(false)}
                preventExternalClose={sending}
            >
                {withoutBackup ? (
                    <div css={tw`mt-3 text-sm text-yellow-300`}>
                        <p css={tw`font-semibold`}>No backup will be created.</p>
                        <p css={tw`mt-1`}>
                            There is no free backup slot. Changing software will delete all current server files. Beacon
                            cannot restore those files if installation fails.
                        </p>
                    </div>
                ) : (
                    <p css={tw`mt-3 text-sm`}>
                        Beacon will stop the server, create a full backup, and install the new software in an empty
                        server folder. Existing game files stay in the backup. If installation fails, Beacon will try to
                        restore the previous software and files.
                    </p>
                )}
                <label css={tw`block mt-4 text-sm`} htmlFor={'software-change-target'}>
                    Server software
                </label>
                <Select
                    id={'software-change-target'}
                    value={target}
                    onChange={(event) => setTarget(event.target.value)}
                    disabled={sending}
                >
                    <option value={''}>Select software</option>
                    {context?.targets.map(({ key, name }) => (
                        <option key={key} value={key}>
                            {name}
                        </option>
                    ))}
                </Select>
                {target === 'tf2' && (
                    <p css={tw`mt-4 text-sm`}>
                        Beacon may start Team Fortress 2 to finish downloading the game, then return the server to its
                        previous power state.
                    </p>
                )}
                {curseForge && (
                    <div css={tw`mt-4 space-y-3`}>
                        <div>
                            <label htmlFor={'software-change-project'}>Modpack Project ID</label>
                            <Input
                                id={'software-change-project'}
                                inputMode={'numeric'}
                                value={project}
                                onChange={(event) => setProject(event.target.value)}
                                disabled={sending}
                            />
                        </div>
                        <div>
                            <label htmlFor={'software-change-file'}>Modpack File ID</label>
                            <Input
                                id={'software-change-file'}
                                value={file}
                                onChange={(event) => setFile(event.target.value)}
                                disabled={sending}
                            />
                        </div>
                    </div>
                )}
                {error && (
                    <p role={'alert'} css={tw`text-sm text-red-300 mt-4`}>
                        {error}
                    </p>
                )}
                <Dialog.Footer>
                    <Button.Text onClick={() => setOpen(false)} disabled={sending}>
                        Cancel
                    </Button.Text>
                    <Button.Danger onClick={() => void submit()} disabled={!ready || sending}>
                        {sending ? 'Submitting...' : 'Change and Reinstall'}
                    </Button.Danger>
                </Dialog.Footer>
            </Dialog>
        </TitledGreyBox>
    );
};
