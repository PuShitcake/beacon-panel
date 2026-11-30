import React from 'react';
import { Link } from 'react-router-dom';
import useSWR from 'swr';
import tw from 'twin.macro';
import http from '@/api/http';
import Can from '@/components/elements/Can';
import ContentBox from '@/components/elements/ContentBox';

type Directory = 'mods' | 'plugins';

interface Inventory {
    unmanaged_files: string[];
    missing_installation_ids: number[];
}

export const useContentFileInventory = (uuid: string, directory: Directory, enabled: boolean) => {
    const url = enabled ? `/api/client/servers/${uuid}/beacon/${directory}/file-inventory` : null;
    const { data, error, isValidating } = useSWR(
        url,
        async (path: string) => (await http.get<{ data: Inventory }>(path, { timeout: 15000 })).data.data,
        { shouldRetryOnError: false }
    );

    return {
        inventory: enabled && !error && !isValidating ? data : undefined,
        unavailable: enabled && !!error && !isValidating,
    };
};

interface Props {
    serverId: string;
    directory: Directory;
    inventory?: Inventory;
    unavailable: boolean;
}

const ContentFileInventory = ({ serverId, directory, inventory, unavailable }: Props) => {
    if (unavailable) {
        return <p css={tw`text-sm text-neutral-300 px-4`}>Could not read server files.</p>;
    }
    if (!inventory?.unmanaged_files.length) return null;

    return (
        <ContentBox title={directory === 'mods' ? 'Other mod files' : 'Other plugin files'}>
            <ul css={tw`max-h-64 overflow-y-auto text-sm text-neutral-100`}>
                {inventory.unmanaged_files.map((filename) => (
                    <li key={filename} css={tw`py-2 break-all border-b border-neutral-600 last:border-0`}>
                        {filename}
                    </li>
                ))}
            </ul>
            <Can action={'file.read'}>
                <Link
                    to={`/server/${serverId}/files#/${directory}`}
                    css={tw`inline-block mt-3 text-sm text-blue-300 hover:underline`}
                >
                    Open in Files
                </Link>
            </Can>
        </ContentBox>
    );
};

export default ContentFileInventory;
