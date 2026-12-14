import React, { memo, useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faEthernet, faHdd, faMemory, faMicrochip, faServer } from '@fortawesome/free-solid-svg-icons';
import { Link } from 'react-router-dom';
import { Server } from '@/api/server/getServer';
import getServerResourceUsage, { ServerPowerState, ServerStats } from '@/api/server/getServerResourceUsage';
import { bytesToString, ip, mbToBytes } from '@/lib/formatters';
import tw from 'twin.macro';
import GreyRowBox from '@/components/elements/GreyRowBox';
import Spinner from '@/components/elements/Spinner';
import styled from 'styled-components/macro';
import isEqual from 'react-fast-compare';

// Determines if the current value is in an alarm threshold so we can show it in red rather
// than the more faded default style.
const isAlarmState = (current: number, limit: number): boolean => limit > 0 && current / (limit * 1024 * 1024) >= 0.9;

const Icon = memo(
    styled(FontAwesomeIcon)<{ $alarm: boolean }>`
        ${(props) => (props.$alarm ? tw`text-red-400` : tw`text-neutral-500`)};
    `,
    isEqual
);

const IconDescription = styled.p<{ $alarm: boolean }>`
    ${tw`text-sm ml-2`};
    ${(props) => (props.$alarm ? tw`text-white` : tw`text-neutral-400`)};
`;

const powerStateColors = {
    running: tw`bg-green-500`,
    offline: tw`bg-red-500`,
    starting: tw`bg-yellow-500`,
    stopping: tw`bg-yellow-500`,
};

const StatusIndicatorBox = styled(GreyRowBox)<{ $status: ServerPowerState | undefined }>`
    ${tw`grid grid-cols-12 gap-4 relative`};

    & .panel-server-status {
        grid-column: 1 / -1;
        justify-self: start;
        align-self: start;
    }

    @media (min-width: 375px) {
        &[data-power-badge] {
            grid-template-columns: repeat(12, minmax(0, 1fr)) auto;
        }

        & .panel-server-status {
            grid-column: 13;
            grid-row: 1;
            justify-self: end;
        }
    }

    & .status-bar {
        ${tw`w-2 bg-red-500 absolute right-0 z-20 rounded-full m-1 opacity-50 transition-all duration-150`};
        height: calc(100% - 0.5rem);

        ${({ $status }) =>
            $status ? powerStateColors[$status] ?? powerStateColors.starting : powerStateColors.offline};
    }

    &:hover .status-bar {
        ${tw`opacity-75`};
    }
`;

type Timer = ReturnType<typeof setInterval>;

const powerBadges = {
    running: { text: 'Running', dot: powerStateColors.running },
    offline: { text: 'Offline', dot: powerStateColors.offline },
    starting: { text: 'Starting', dot: powerStateColors.starting },
    stopping: { text: 'Stopping', dot: powerStateColors.stopping },
    checking: { text: 'Checking status…', dot: tw`bg-neutral-300` },
    unavailable: { text: 'Status unavailable', dot: tw`bg-neutral-300` },
};

const lifecycleBadges = {
    suspended: { text: 'Suspended', dot: powerStateColors.offline },
    connectionError: { text: 'Connection Error', dot: powerBadges.unavailable.dot },
    maintenance: { text: 'Under Maintenance', dot: powerStateColors.starting },
    transferring: { text: 'Transferring', dot: powerStateColors.starting },
    installing: { text: 'Installing', dot: powerStateColors.starting },
    restoring_backup: { text: 'Restoring Backup', dot: powerStateColors.starting },
    unavailable: { text: 'Unavailable', dot: powerBadges.unavailable.dot },
};

const getLifecycleBadge = (server: Server, isSuspended: boolean) => {
    if (isSuspended) {
        return server.status === 'suspended' ? lifecycleBadges.suspended : lifecycleBadges.connectionError;
    }
    if (server.isNodeUnderMaintenance) return lifecycleBadges.maintenance;
    if (server.isTransferring) return lifecycleBadges.transferring;
    if (server.status === 'installing' || server.status === 'restoring_backup') return lifecycleBadges[server.status];

    return server.status ? lifecycleBadges.unavailable : null;
};

export default ({ server, obsidian, className }: { server: Server; obsidian: boolean; className?: string }) => {
    const interval = useRef<Timer>(null) as React.MutableRefObject<Timer>;
    const [isSuspended, setIsSuspended] = useState(server.status === 'suspended');
    const [stats, setStats] = useState<ServerStats | null>(null);
    const [statsUnavailable, setStatsUnavailable] = useState(false);

    const getStats = () =>
        getServerResourceUsage(server.uuid)
            .then((data) => {
                setStats(data);
                setStatsUnavailable(false);
            })
            .catch((error) => {
                setStatsUnavailable(true);
                console.error(error);
            });

    useEffect(() => {
        setIsSuspended(stats?.isSuspended || server.status === 'suspended');
    }, [stats?.isSuspended, server.status]);

    useEffect(() => {
        // Don't waste a HTTP request if there is nothing important to show to the user because
        // the server is suspended.
        if (isSuspended || server.isNodeUnderMaintenance) return;

        getStats().then(() => {
            interval.current = setInterval(() => getStats(), 30000);
        });

        return () => {
            interval.current && clearInterval(interval.current);
        };
    }, [isSuspended, server.isNodeUnderMaintenance]);

    const alarms = { cpu: false, memory: false, disk: false };
    if (stats) {
        alarms.cpu = server.limits.cpu === 0 ? false : stats.cpuUsagePercent >= server.limits.cpu * 0.9;
        alarms.memory = isAlarmState(stats.memoryUsageInBytes, server.limits.memory);
        alarms.disk = server.limits.disk === 0 ? false : isAlarmState(stats.diskUsageInBytes, server.limits.disk);
    }

    const diskLimit = server.limits.disk !== 0 ? bytesToString(mbToBytes(server.limits.disk)) : 'Unlimited';
    const memoryLimit = server.limits.memory !== 0 ? bytesToString(mbToBytes(server.limits.memory)) : 'Unlimited';
    const cpuLimit = server.limits.cpu !== 0 ? server.limits.cpu + ' %' : 'Unlimited';
    const showPowerBadge =
        !isSuspended && !server.isNodeUnderMaintenance && (!!stats || (!server.isTransferring && !server.status));
    const powerBadge = statsUnavailable
        ? powerBadges.unavailable
        : stats
        ? powerBadges[stats.status] ?? powerBadges.unavailable
        : powerBadges.checking;
    const lifecycleBadge = getLifecycleBadge(server, isSuspended);
    const badge = (obsidian && lifecycleBadge) || powerBadge;
    const resourceStats =
        isSuspended || server.isNodeUnderMaintenance || (obsidian && (lifecycleBadge || statsUnavailable))
            ? null
            : stats;

    return (
        <StatusIndicatorBox
            as={Link}
            to={`/server/${server.id}`}
            className={className}
            $status={stats?.status}
            data-power-badge={!obsidian && showPowerBadge ? '' : undefined}
        >
            <div className={'panel-server-name'} css={tw`flex items-center col-span-12 sm:col-span-5 lg:col-span-6`}>
                <div className={'icon mr-4'} css={tw`flex-shrink-0`}>
                    <FontAwesomeIcon icon={faServer} />
                </div>
                <div css={tw`min-w-0`}>
                    <p css={tw`text-lg break-words`}>{server.name}</p>
                    {(obsidian || !!server.description) && (
                        <p
                            className={'panel-server-description'}
                            css={tw`text-sm text-neutral-300 break-words line-clamp-2`}
                            title={obsidian && server.description ? server.description : undefined}
                        >
                            {server.description}
                        </p>
                    )}
                </div>
            </div>
            {(obsidian || showPowerBadge) && (
                <span
                    className={'panel-server-status'}
                    css={tw`inline-flex items-center gap-2 rounded-full bg-neutral-900 px-2.5 py-1 text-xs font-medium text-neutral-200`}
                >
                    <span aria-hidden={'true'} css={[tw`h-2 w-2 flex-none rounded-full`, badge.dot]} />
                    {badge.text}
                </span>
            )}
            <div className={'panel-server-address'} css={tw`flex-1 ml-4 lg:block lg:col-span-2 hidden`}>
                <div css={tw`flex justify-center`}>
                    <FontAwesomeIcon icon={faEthernet} css={tw`text-neutral-500`} />
                    <p css={tw`text-sm text-neutral-400 ml-2`}>
                        {server.allocations
                            .filter((alloc) => alloc.isDefault)
                            .map((allocation) => (
                                <React.Fragment key={allocation.ip + allocation.port.toString()}>
                                    {allocation.alias || ip(allocation.ip)}:{allocation.port}
                                </React.Fragment>
                            ))}
                    </p>
                </div>
            </div>
            {(!obsidian || resourceStats) && (
                <div
                    className={'panel-server-resources'}
                    css={tw`hidden col-span-7 lg:col-span-4 sm:flex items-baseline justify-center`}
                >
                    {!resourceStats ? (
                        lifecycleBadge ? (
                            <div css={tw`flex-1 text-center`}>
                                <span
                                    css={[
                                        tw`rounded px-2 py-1 text-xs`,
                                        isSuspended
                                            ? tw`bg-red-500 text-red-100`
                                            : server.isNodeUnderMaintenance
                                            ? tw`bg-yellow-500 text-yellow-100`
                                            : tw`bg-neutral-500 text-neutral-100`,
                                    ]}
                                >
                                    {lifecycleBadge.text}
                                </span>
                            </div>
                        ) : !statsUnavailable ? (
                            <Spinner size={'small'} />
                        ) : null
                    ) : (
                        <React.Fragment>
                            <div css={tw`flex-1 ml-4 sm:block hidden`}>
                                <div css={tw`flex justify-center`}>
                                    <Icon icon={faMicrochip} $alarm={alarms.cpu} />
                                    <IconDescription $alarm={alarms.cpu}>
                                        {resourceStats.cpuUsagePercent.toFixed(2)} %
                                    </IconDescription>
                                </div>
                                <p css={tw`text-xs text-neutral-600 text-center mt-1`}>of {cpuLimit}</p>
                            </div>
                            <div css={tw`flex-1 ml-4 sm:block hidden`}>
                                <div css={tw`flex justify-center`}>
                                    <Icon icon={faMemory} $alarm={alarms.memory} />
                                    <IconDescription $alarm={alarms.memory}>
                                        {bytesToString(resourceStats.memoryUsageInBytes)}
                                    </IconDescription>
                                </div>
                                <p css={tw`text-xs text-neutral-600 text-center mt-1`}>of {memoryLimit}</p>
                            </div>
                            <div css={tw`flex-1 ml-4 sm:block hidden`}>
                                <div css={tw`flex justify-center`}>
                                    <Icon icon={faHdd} $alarm={alarms.disk} />
                                    <IconDescription $alarm={alarms.disk}>
                                        {bytesToString(resourceStats.diskUsageInBytes)}
                                    </IconDescription>
                                </div>
                                <p css={tw`text-xs text-neutral-600 text-center mt-1`}>of {diskLimit}</p>
                            </div>
                        </React.Fragment>
                    )}
                </div>
            )}
            {!obsidian && <div className={'status-bar'} />}
        </StatusIndicatorBox>
    );
};
