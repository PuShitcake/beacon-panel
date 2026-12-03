import React from 'react';
import ContentBox from '@/components/elements/ContentBox';
import PageContentBlock from '@/components/elements/PageContentBlock';
import { PanelTheme, usePanelTheme } from '@/plugins/usePanelTheme';

const choices: { value: PanelTheme; label: string; description: string }[] = [
    { value: 'classic', label: 'Classic', description: 'Blue-gray surfaces and navigation across the top.' },
    { value: 'obsidian', label: 'Obsidian', description: 'Near-black surfaces and a navigation sidebar.' },
];

export default () => {
    const theme = usePanelTheme();

    return (
        <PageContentBlock title={'Appearance'}>
            <ContentBox title={'Appearance'} className={'max-w-3xl'}>
                <fieldset>
                    <legend className={'mb-3 text-sm font-medium text-gray-100'}>Panel theme</legend>
                    <div className={'grid gap-3 sm:grid-cols-2'}>
                        {choices.map(({ value, label, description }) => (
                            <label key={value} className={'block cursor-pointer'}>
                                <input
                                    type={'radio'}
                                    name={'panel-theme'}
                                    value={value}
                                    checked={theme === value}
                                    onChange={() => window.setBeaconPanelTheme(value)}
                                    className={'peer sr-only'}
                                />
                                <span className={'panel-theme-option'}>
                                    <span className={'panel-theme-preview'} data-preview={value} aria-hidden={'true'}>
                                        <span />
                                        <span>
                                            <i />
                                            <i />
                                            <i />
                                        </span>
                                    </span>
                                    <span className={'flex items-center justify-between gap-2'}>
                                        <span className={'font-medium text-gray-50'}>{label}</span>
                                        {theme === value && (
                                            <span aria-hidden={'true'} className={'text-xs text-cyan-300'}>
                                                Selected
                                            </span>
                                        )}
                                    </span>
                                    <span className={'mt-1 block text-sm text-gray-300'}>{description}</span>
                                </span>
                            </label>
                        ))}
                    </div>
                </fieldset>
            </ContentBox>
        </PageContentBlock>
    );
};
