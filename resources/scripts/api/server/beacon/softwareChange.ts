import http from '@/api/http';
import { v4 as uuid } from 'uuid';

export interface SoftwareChangeOperation {
    uuid: string;
    status: 'pending' | 'running' | 'succeeded' | 'failed';
    progress: { percent: number; message: string } | null;
    backup_uuid: string | null;
    manual_recovery: boolean;
}

export interface SoftwareChangeContext {
    available: boolean;
    current: string | null;
    targets: { key: string; name: string }[];
    backup_available: boolean;
    operation: SoftwareChangeOperation | null;
}

const base = (server: string) => `/api/client/servers/${server}/beacon/software-change`;

export const getSoftwareChange = async (server: string): Promise<SoftwareChangeContext> =>
    (await http.get(`${base(server)}/context`)).data.data;

export const getSoftwareChangeOperation = async (server: string, operation: string): Promise<SoftwareChangeOperation> =>
    (await http.get(`${base(server)}/operations/${operation}`)).data.data;

export const changeServerSoftware = async (
    server: string,
    selection: { target: string; project_id?: string; file_id?: string; without_backup?: true },
    idempotencyKey: string
): Promise<SoftwareChangeOperation> =>
    (
        await http.post(
            base(server),
            { ...selection, acknowledged: true },
            {
                headers: { 'X-Correlation-ID': uuid(), 'Idempotency-Key': idempotencyKey },
            }
        )
    ).data.data;
