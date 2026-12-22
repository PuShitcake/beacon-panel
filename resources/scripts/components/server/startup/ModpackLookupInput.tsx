import React, { useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import http from '@/api/http';
import Input from '@/components/elements/Input';
import { ServerEggVariable } from '@/api/server/types';

interface Props {
    uuid: string;
    variable: ServerEggVariable;
    value: string;
    readOnly: boolean;
    projectId?: string;
    onChange: (value: string) => void;
}

const validProjectId = /^[1-9][0-9]{0,18}$/;
const validFileId = /^(?:[1-9][0-9]{0,18}|latest)$/;
const lookupErrors: Record<number, string> = {
    429: 'Too many lookups. Try again shortly.',
    503: 'CurseForge is unavailable. Check its API configuration.',
};

export default ({ uuid, variable, value, readOnly, projectId, onChange }: Props) => {
    const isFile = variable.envVariable === 'VERSION';
    const [result, setResult] = useState<{ key: string; message: string }>();
    const id = (isFile ? projectId ?? '' : value).trim();
    const fileId = isFile ? value.trim() : undefined;
    const key = isFile ? `${id}:${fileId}` : id;
    const statusId = isFile ? 'modpack-file-version' : 'modpack-project-name';
    const lookupFailed = isFile
        ? 'Could not look up this version. Check the Project ID and File ID or try again later.'
        : 'Could not look up this modpack. Check the Project ID or try again later.';
    const notFound = isFile
        ? 'No version was found for this Project ID and File ID.'
        : 'No Minecraft modpack was found for this Project ID.';

    useEffect(() => {
        if (!validProjectId.test(id) || (fileId !== undefined && !validFileId.test(fileId))) return;

        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            http.get<{ name: string }>(`/api/client/servers/${uuid}/startup/modpack`, {
                params: { project_id: id, file_id: fileId },
                signal: controller.signal,
            })
                .then(({ data }) => {
                    if (!controller.signal.aborted) {
                        setResult({ key, message: typeof data?.name === 'string' ? data.name : lookupFailed });
                    }
                })
                .catch((error) => {
                    if (!controller.signal.aborted) {
                        const status = isAxiosError(error) ? error.response?.status : undefined;
                        setResult({
                            key,
                            message: status === 404 ? notFound : lookupErrors[status ?? 0] ?? lookupFailed,
                        });
                    }
                });
        }, 400);

        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [uuid, id, fileId, key, notFound, lookupFailed]);

    let message = isFile ? 'Looking up version...' : 'Looking up modpack...';
    if (id === '') {
        message = isFile ? 'Please enter a Project ID first.' : 'Please enter a Project ID.';
    } else if (id === 'zip') {
        message = 'Uploaded server.zip';
    } else if (!validProjectId.test(id)) {
        message = 'Enter a valid CurseForge Project ID.';
    } else if (fileId === '') {
        message = 'Please enter a File ID or latest.';
    } else if (fileId !== undefined && !validFileId.test(fileId)) {
        message = 'Enter a valid CurseForge File ID or latest.';
    } else if (result?.key === key) {
        message = result.message;
    }

    return (
        <>
            <Input
                name={variable.envVariable}
                value={value}
                placeholder={variable.defaultValue}
                readOnly={readOnly}
                aria-describedby={statusId}
                onChange={(event) => {
                    const nextValue = event.currentTarget.value;
                    if (nextValue.trim() !== value.trim()) setResult(undefined);
                    onChange(nextValue);
                }}
            />
            <p id={statusId} role={'status'} className={'mt-2 text-xs text-neutral-300'}>
                <strong>{isFile ? 'Version: ' : 'Modpack: '}</strong>
                {message}
            </p>
        </>
    );
};
