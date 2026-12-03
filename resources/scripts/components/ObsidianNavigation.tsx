import React, { useEffect, useRef, useState } from 'react';
import { Dialog } from '@headlessui/react';
import { MenuIcon, XIcon } from '@heroicons/react/outline';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCogs, faLayerGroup, faSignOutAlt } from '@fortawesome/free-solid-svg-icons';
import Avatar from '@/components/Avatar';
import SearchContainer from '@/components/dashboard/search/SearchContainer';

interface Props {
    name: string;
    rootAdmin: boolean;
    navigation?: React.ReactNode;
    sectionTitle?: string;
    onLogoutRequest: () => void;
}

const desktopQuery = '(min-width: 900px)';

export default ({ name, rootAdmin, navigation, sectionTitle, onLogoutRequest }: Props) => {
    const { pathname } = useLocation();
    const [desktop, setDesktop] = useState(() => window.matchMedia(desktopQuery).matches);
    const [open, setOpen] = useState(false);
    const logoutFrame = useRef<number>();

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

    useEffect(() => setOpen(false), [pathname]);

    const requestLogout = () => {
        if (!open) {
            onLogoutRequest();
            return;
        }

        setOpen(false);
        // Let the navigation dialog restore focus before the confirmation opens.
        logoutFrame.current = window.requestAnimationFrame(onLogoutRequest);
    };

    const links = (
        <>
            <div className={'obsidian-sidebar-links'}>
                <nav className={'obsidian-main-links'} aria-label={'Main navigation'}>
                    <NavLink to={'/'} exact className={'obsidian-nav-item'}>
                        <FontAwesomeIcon icon={faLayerGroup} /> Dashboard
                    </NavLink>
                    {rootAdmin && (
                        <a href={'/admin'} className={'obsidian-nav-item'}>
                            <FontAwesomeIcon icon={faCogs} /> Admin
                        </a>
                    )}
                    {desktop && <SearchContainer labelled />}
                </nav>
                {navigation && (
                    <nav className={'obsidian-section-links'} aria-label={'Section navigation'}>
                        <p className={'obsidian-section-title'} title={sectionTitle}>
                            {sectionTitle}
                        </p>
                        {navigation}
                    </nav>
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
            <aside className={'obsidian-sidebar'}>
                <Link to={'/'} className={'obsidian-brand'} title={name}>
                    {name}
                </Link>
                {links}
            </aside>
        );
    }

    return (
        <>
            <header className={'obsidian-mobile-bar'}>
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
                <SearchContainer labelled />
            </header>
            <Dialog open={open} onClose={setOpen} className={'obsidian-drawer'}>
                <div aria-hidden={'true'} className={'obsidian-drawer-backdrop'} />
                <Dialog.Panel className={'obsidian-sidebar obsidian-drawer-panel'}>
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
