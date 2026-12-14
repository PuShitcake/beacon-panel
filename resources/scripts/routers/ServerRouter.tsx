import TransferListener from '@/components/server/TransferListener';
import React, { useEffect, useState } from 'react';
import { NavLink, Route, Switch, useRouteMatch } from 'react-router-dom';
import PanelLayout from '@/components/PanelLayout';
import TransitionRouter from '@/TransitionRouter';
import WebsocketHandler from '@/components/server/WebsocketHandler';
import { ServerContext } from '@/state/server';
import Can from '@/components/elements/Can';
import Spinner from '@/components/elements/Spinner';
import { NotFound, ServerError } from '@/components/elements/ScreenBlock';
import { httpErrorToHuman } from '@/api/http';
import { useStoreState } from 'easy-peasy';
import InstallListener from '@/components/server/InstallListener';
import ErrorBoundary from '@/components/elements/ErrorBoundary';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faExternalLinkAlt } from '@fortawesome/free-solid-svg-icons';
import { useLocation } from 'react-router';
import ConflictStateRenderer from '@/components/server/ConflictStateRenderer';
import PermissionRoute from '@/components/elements/PermissionRoute';
import routes from '@/routers/routes';

export default () => {
    const match = useRouteMatch<{ id: string }>();
    const location = useLocation();

    const rootAdmin = useStoreState((state) => state.user.data!.rootAdmin);
    const [error, setError] = useState('');

    const id = ServerContext.useStoreState((state) => state.server.data?.id);
    const uuid = ServerContext.useStoreState((state) => state.server.data?.uuid);
    const name = ServerContext.useStoreState((state) => state.server.data?.name);
    const inConflictState = ServerContext.useStoreState((state) => state.server.inConflictState);
    const canObserveSoftwareChange = ServerContext.useStoreState(
        ({ server: { data } }) => !!data?.beaconSoftwareChange && !data.isNodeUnderMaintenance && !data.isTransferring
    );
    const serverId = ServerContext.useStoreState((state) => state.server.data?.internalId);
    const isOwner = ServerContext.useStoreState((state) => state.server.data?.isOwner);
    const beaconCapabilities = ServerContext.useStoreState((state) => state.server.data?.beaconCapabilities);
    const getServer = ServerContext.useStoreActions((actions) => actions.server.getServer);
    const clearServerState = ServerContext.useStoreActions((actions) => actions.clearServerState);

    const to = (value: string, url = false) => {
        if (value === '/') {
            return url ? match.url : match.path;
        }
        return `${(url ? match.url : match.path).replace(/\/*$/, '')}/${value.replace(/^\/+/, '')}`;
    };

    useEffect(
        () => () => {
            clearServerState();
        },
        []
    );

    useEffect(() => {
        setError('');

        getServer(match.params.id).catch((error) => {
            console.error(error);
            setError(httpErrorToHuman(error));
        });

        return () => {
            clearServerState();
        };
    }, [match.params.id]);

    const navigation = uuid && id && (
        <>
            {routes.server
                .filter(
                    (route) =>
                        !!route.name &&
                        (!route.ownerOnly || rootAdmin || isOwner) &&
                        (!route.beaconCapability || beaconCapabilities?.[route.beaconCapability])
                )
                .map((route) => {
                    const link = (
                        <NavLink key={route.path} to={to(route.path, true)} exact={route.exact}>
                            {route.icon && (
                                <FontAwesomeIcon icon={route.icon} className={'hidden'} aria-hidden={'true'} />
                            )}
                            {route.name}
                        </NavLink>
                    );
                    return route.permission ? (
                        <Can key={route.path} action={route.permission} matchAny>
                            {link}
                        </Can>
                    ) : (
                        link
                    );
                })}
            {rootAdmin && (
                <a
                    href={`/admin/servers/view/${serverId}`}
                    target={'_blank'}
                    rel={'noopener noreferrer'}
                    aria-label={'Manage server in Admin'}
                >
                    <FontAwesomeIcon icon={faExternalLinkAlt} />
                    <span className={'hidden obsidian-admin-link-label'}>Manage in Admin</span>
                </a>
            )}
        </>
    );

    return (
        <PanelLayout key={'server-router'} navigation={navigation} sectionTitle={name} serverNavigation>
            {!uuid || !id ? (
                error ? (
                    <ServerError message={error} />
                ) : (
                    <Spinner size={'large'} centered />
                )
            ) : (
                <>
                    <InstallListener />
                    <TransferListener />
                    <WebsocketHandler />
                    {inConflictState &&
                    !(
                        canObserveSoftwareChange &&
                        (rootAdmin || isOwner) &&
                        location.pathname === to('/settings', true)
                    ) &&
                    (!rootAdmin || !location.pathname.endsWith(`/server/${id}`)) ? (
                        <ConflictStateRenderer />
                    ) : (
                        <ErrorBoundary>
                            <TransitionRouter>
                                <Switch location={location}>
                                    {routes.server.map(({ path, permission, component: Component }) => (
                                        <PermissionRoute key={path} permission={permission} path={to(path)} exact>
                                            <Spinner.Suspense>
                                                <Component />
                                            </Spinner.Suspense>
                                        </PermissionRoute>
                                    ))}
                                    <Route path={'*'} component={NotFound} />
                                </Switch>
                            </TransitionRouter>
                        </ErrorBoundary>
                    )}
                </>
            )}
        </PanelLayout>
    );
};
