import React from 'react';
import tw from 'twin.macro';
import Button from '@/components/elements/Button';

interface Props {
    message?: string;
    onClearSearch?: () => void;
}

export default ({ message = 'No results found.', onClearSearch }: Props) => (
    <div css={tw`mt-4 rounded border border-neutral-500 px-4 py-5 text-center`}>
        <p role={'status'} css={tw`text-sm text-neutral-200`}>
            {message}
        </p>
        {onClearSearch && (
            <Button type={'button'} size={'small'} isSecondary css={tw`mt-3`} onClick={onClearSearch}>
                Clear search
            </Button>
        )}
    </div>
);
