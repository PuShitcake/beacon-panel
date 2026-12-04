import React, { forwardRef } from 'react';
import { Form } from 'formik';
import styled from 'styled-components/macro';
import { breakpoint } from '@/theme';
import FlashMessageRender from '@/components/FlashMessageRender';
import tw from 'twin.macro';
import { useStoreState } from 'easy-peasy';
import { usePanelTheme } from '@/plugins/usePanelTheme';

type Props = React.DetailedHTMLProps<React.FormHTMLAttributes<HTMLFormElement>, HTMLFormElement> & {
    title?: string;
    loginPage?: boolean;
};

const Container = styled.div`
    ${breakpoint('sm')`
        ${tw`w-4/5 mx-auto`}
    `};

    ${breakpoint('md')`
        ${tw`p-10`}
    `};

    ${breakpoint('lg')`
        ${tw`w-3/5`}
    `};

    ${breakpoint('xl')`
        ${tw`w-full`}
        max-width: 700px;
    `};
`;

export default forwardRef<HTMLFormElement, Props>(({ title, loginPage, ...props }, ref) => {
    const name = useStoreState((state) => state.settings.data!.name);
    const obsidian = usePanelTheme() === 'obsidian';
    const showBrandPanel = obsidian && loginPage;
    const heading = showBrandPanel ? 'Sign in' : title;
    const form = (
        <>
            {heading && (
                <h2 className={'panel-auth-title'} css={tw`text-3xl text-center text-neutral-100 font-medium py-4`}>
                    {heading}
                </h2>
            )}
            <FlashMessageRender css={tw`mb-2 px-1`} />
            <Form {...props} ref={ref}>
                <div
                    className={'panel-auth-card'}
                    css={tw`md:flex w-full bg-white shadow-lg rounded-lg p-6 md:pl-0 mx-1`}
                >
                    {!obsidian && (
                        <div css={tw`flex-none select-none mb-6 md:mb-0 self-center`}>
                            <img src={'/assets/svgs/pterodactyl.svg'} css={tw`block w-48 md:w-64 mx-auto`} />
                        </div>
                    )}
                    <div css={tw`flex-1`}>{props.children}</div>
                </div>
            </Form>
        </>
    );

    return (
        <Container className={showBrandPanel ? 'panel-auth-container panel-login-container' : 'panel-auth-container'}>
            {showBrandPanel ? (
                <div className={'panel-login-layout'}>
                    <div className={'panel-login-brand'}>
                        <p>{name}</p>
                    </div>
                    <div className={'panel-login-content'}>{form}</div>
                </div>
            ) : (
                <>
                    {obsidian && <p className={'panel-auth-brand'}>{name}</p>}
                    {form}
                </>
            )}
            <p css={tw`text-center text-neutral-500 text-xs mt-4`}>
                &copy; 2015 - {new Date().getFullYear()}&nbsp;
                <a
                    rel={'noopener nofollow noreferrer'}
                    href={'https://pterodactyl.io'}
                    target={'_blank'}
                    css={tw`no-underline text-neutral-500 hover:text-neutral-300`}
                >
                    Pterodactyl Software
                </a>
            </p>
        </Container>
    );
});
