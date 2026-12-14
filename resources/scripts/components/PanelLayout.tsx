import React from 'react';
import { CSSTransition } from 'react-transition-group';
import NavigationBar from '@/components/NavigationBar';
import SubNavigation from '@/components/elements/SubNavigation';
import { usePanelTheme } from '@/plugins/usePanelTheme';

interface Props {
    navigation?: React.ReactNode;
    sectionTitle?: string;
    serverNavigation?: boolean;
    children: React.ReactNode;
}

export default ({ navigation, sectionTitle, serverNavigation, children }: Props) => {
    const obsidian = usePanelTheme() === 'obsidian';
    const bar = (
        <NavigationBar
            obsidian={obsidian}
            navigation={navigation}
            sectionTitle={sectionTitle}
            serverNavigation={serverNavigation}
        />
    );

    return (
        <div className={obsidian ? 'obsidian-shell' : undefined}>
            {obsidian ? (
                <div
                    className={
                        serverNavigation ? 'obsidian-navigation obsidian-navigation--server' : 'obsidian-navigation'
                    }
                >
                    {bar}
                </div>
            ) : (
                bar
            )}
            {!obsidian && navigation && (
                <CSSTransition timeout={150} classNames={'fade'} appear in>
                    <SubNavigation>
                        <div>{navigation}</div>
                    </SubNavigation>
                </CSSTransition>
            )}
            <div className={'panel-route-content'}>{children}</div>
        </div>
    );
};
