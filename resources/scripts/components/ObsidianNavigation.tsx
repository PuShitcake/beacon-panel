import React, { useEffect, useRef, useState } from 'react';
import { Dialog } from '@headlessui/react';
import { MenuIcon, XIcon } from '@heroicons/react/outline';
import { Link, NavLink, useHistory, useLocation } from 'react-router-dom';
import { CSSTransition, TransitionGroup } from 'react-transition-group';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCogs, faLayerGroup, faSearch, faSignOutAlt } from '@fortawesome/free-solid-svg-icons';
import Avatar from '@/components/Avatar';
import SearchContainer from '@/components/dashboard/search/SearchContainer';
import { getPreviousPathname } from '@/components/history';

interface Props {
    name: string;
    rootAdmin: boolean;
    navigation?: React.ReactNode;
    sectionTitle?: string;
    serverNavigation?: boolean;
    onLogoutRequest: () => void;
}

const desktopQuery = '(min-width: 900px)';

const isAccountPath = (pathname?: string) => pathname === '/account' || !!pathname?.startsWith('/account/');

const ExitingSearch = () => {
    const [finished, setFinished] = useState(false);

    return finished ? null : (
        <div className={'obsidian-search-exit'} aria-hidden={'true'} onAnimationEnd={() => setFinished(true)}>
            <span className={'obsidian-nav-item'}>
                <FontAwesomeIcon icon={faSearch} /> Search
            </span>
        </div>
    );
};

export default ({ name, rootAdmin, navigation, sectionTitle, serverNavigation, onLogoutRequest }: Props) => {
    const { pathname } = useLocation();
    const history = useHistory();
    const previousPathname = getPreviousPathname();
    const returningFromServer = pathname === '/' && previousPathname?.startsWith('/server/');
    const onAccount = isAccountPath(pathname);
    const enteringAccountFromDashboard = onAccount && previousPathname === '/';
    const leavingAccount = pathname === '/' && isAccountPath(previousPathname);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const [desktop, setDesktop] = useState(() => window.matchMedia(desktopQuery).matches);
    const [open, setOpen] = useState(false);
    const [animateSearchOnServerEntry] = useState(() => serverNavigation && history.action === 'PUSH');
    const logoutFrame = useRef<number>();
    const accountSection = useRef<HTMLElement>(null);

    useEffect(() => {
        const media = window.matchMedia(desktopQuery);
        const update = () => {
            setDesktop(media.matches);
            setOpen(false);
        };
        media.addEventListener('change', update);
        return () => {
            media.removeEventListener('change', update);
            if (logoutFrame.current !== undefined) window.cancelAnimationFrame(logoutFrame.current);
        };
    }, []);

    useEffect(() => {
        if (desktop || !leavingAccount || reducedMotion) setOpen(false);
    }, [pathname, desktop, leavingAccount, reducedMotion]);

    const requestLogout = () => {
        if (!open) {
            onLogoutRequest();
            return;
        }

        setOpen(false);
        // Let the navigation dialog restore focus before the confirmation opens.
        logoutFrame.current = window.requestAnimationFrame(onLogoutRequest);
    };

    const search =
        serverNavigation || onAccount ? (
            !reducedMotion && (animateSearchOnServerEntry || enteringAccountFromDashboard) && <ExitingSearch />
        ) : returningFromServer || leavingAccount ? (
            <div className={'obsidian-search-enter'}>
                <SearchContainer labelled />
            </div>
        ) : (
            <SearchContainer labelled />
        );
    const sidebarClassName = serverNavigation ? 'obsidian-sidebar obsidian-server-sidebar' : 'obsidian-sidebar';
    const section = navigation && (
        <nav
            ref={serverNavigation ? undefined : accountSection}
            className={'obsidian-section-links'}
            aria-label={'Section navigation'}
        >
            <p className={'obsidian-section-title'} title={sectionTitle}>
                {sectionTitle}
            </p>
            {navigation}
        </nav>
    );

    const links = (
        <>
            <div className={'obsidian-sidebar-links'}>
                <nav className={'obsidian-main-links'} aria-label={'Main navigation'}>
                    <NavLink to={'/'} exact className={'obsidian-nav-item'}>
                        <FontAwesomeIcon icon={faLayerGroup} /> Dashboard
                    </NavLink>
                    {rootAdmin && (
                        <a href={'/admin'} className={'obsidian-nav-item obsidian-admin-link'}>
                            <FontAwesomeIcon icon={faCogs} /> Admin
                        </a>
                    )}
                    {desktop && search}
                </nav>
                {serverNavigation ? (
                    section
                ) : (
                    <TransitionGroup component={null}>
                        {section && (
                            <CSSTransition
                                key={'account'}
                                nodeRef={accountSection}
                                classNames={'obsidian-account-links'}
                                timeout={reducedMotion ? 0 : { enter: 220, exit: 140 }}
                                appear
                                onEnter={() => accountSection.current?.removeAttribute('inert')}
                                onExit={() => accountSection.current?.setAttribute('inert', '')}
                                onExited={() => {
                                    if (!desktop) setOpen(false);
                                }}
                            >
                                {section}
                            </CSSTransition>
                        )}
                    </TransitionGroup>
                )}
            </div>
            <div className={'obsidian-sidebar-footer'}>
                <NavLink to={'/account'} className={'obsidian-nav-item'} onClick={() => setOpen(false)}>
                    <span className={'obsidian-account-avatar'} aria-hidden={'true'}>
                        <Avatar.User />
                    </span>
                    Account
                </NavLink>
                <button type={'button'} className={'obsidian-nav-item'} onClick={requestLogout}>
                    <FontAwesomeIcon icon={faSignOutAlt} /> Sign Out
                </button>
            </div>
        </>
    );

    if (desktop) {
        return (
            <aside className={sidebarClassName}>
                <Link to={'/'} className={'obsidian-brand'} title={name}>
                    {name}
                </Link>
                {links}
            </aside>
        );
    }

    return (
        <>
            <header
                className={serverNavigation ? 'obsidian-mobile-bar obsidian-mobile-bar--server' : 'obsidian-mobile-bar'}
            >
                <button
                    type={'button'}
                    className={'obsidian-nav-item'}
                    aria-haspopup={'dialog'}
                    onClick={() => setOpen(true)}
                >
                    <MenuIcon /> Menu
                </button>
                <Link to={'/'} className={'obsidian-brand'} title={name}>
                    {name}
                </Link>
                {search}
            </header>
            <Dialog
                open={open}
                onClose={setOpen}
                className={serverNavigation ? 'obsidian-drawer obsidian-drawer--server' : 'obsidian-drawer'}
            >
                <div aria-hidden={'true'} className={'obsidian-drawer-backdrop'} />
                <Dialog.Panel className={`${sidebarClassName} obsidian-drawer-panel`}>
                    <div className={'obsidian-drawer-title'}>
                        <Dialog.Title>Navigation</Dialog.Title>
                        <button type={'button'} aria-label={'Close navigation'} onClick={() => setOpen(false)}>
                            <XIcon className={'h-5 w-5'} />
                        </button>
                    </div>
                    {links}
                </Dialog.Panel>
            </Dialog>
        </>
    );
};
