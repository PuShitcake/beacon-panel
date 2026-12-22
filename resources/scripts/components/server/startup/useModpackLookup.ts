import { useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import http from '@/api/http';

export const validProjectId = /^[1-9][0-9]{0,18}$/;
export const validFileId = /^(?:[1-9][0-9]{0,18}|latest)$/;

const lookupErrors: Record<number, string> = {
    429: 'Too many lookups. Try again shortly.',
    503: 'CurseForge is unavailable. Check its API configuration.',
};

export default (uuid: string, enabled: boolean, projectId: string, fileId?: string) => {
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState<{ key: string; status: 'found' | 'error'; message: string }>();
    const id = projectId.trim();
    const file = fileId?.trim();
    const isFile = file !== undefined;
    const key = `${uuid}:${id}:${file ?? ''}:${attempt}`;
    const lookupFailed = isFile
        ? 'Could not look up this version. Check the Project ID and File ID or try again later.'
        : 'Could not look up this modpack. Check the Project ID or try again later.';
    const notFound = isFile
        ? 'No version was found for this Project ID and File ID.'
        : 'No Minecraft modpack was found for this Project ID.';

    useEffect(() => {
        if (!enabled || !validProjectId.test(id) || (file !== undefined && !validFileId.test(file))) return;

        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            http.get<{ name: string }>(`/api/client/servers/${uuid}/startup/modpack`, {
                params: { project_id: id, file_id: file },
                signal: controller.signal,
            })
                .then(({ data }) => {
                    if (!controller.signal.aborted) {
                        const name = typeof data?.name === 'string' ? data.name.trim() : '';
                        setResult({ key, status: name ? 'found' : 'error', message: name || lookupFailed });
                    }
                })
                .catch((error) => {
                    if (!controller.signal.aborted) {
                        const status = isAxiosError(error) ? error.response?.status : undefined;
                        setResult({
                            key,
                            status: 'error',
                            message: status === 404 ? notFound : lookupErrors[status ?? 0] ?? lookupFailed,
                        });
                    }
                });
        }, 400);

        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [uuid, enabled, id, file, key, notFound, lookupFailed]);

    const retry = () => setAttempt((current) => current + 1);
    if (id === '') {
        return {
            status: 'invalid',
            message: isFile ? 'Please enter a Project ID first.' : 'Please enter a Project ID.',
            retry,
        } as const;
    }
    if (id !== 'zip' && !validProjectId.test(id)) {
        return { status: 'invalid', message: 'Enter a valid CurseForge Project ID.', retry } as const;
    }
    if (file === '') {
        return { status: 'invalid', message: 'Please enter a File ID or latest.', retry } as const;
    }
    if (file !== undefined && !validFileId.test(file)) {
        return { status: 'invalid', message: 'Enter a valid CurseForge File ID or latest.', retry } as const;
    }
    if (id === 'zip') return { status: 'zip', message: 'Uploaded server.zip', retry } as const;
    if (result?.key === key && enabled) return { ...result, retry };
    return { status: 'loading', message: isFile ? 'Looking up version...' : 'Looking up modpack...', retry } as const;
};
