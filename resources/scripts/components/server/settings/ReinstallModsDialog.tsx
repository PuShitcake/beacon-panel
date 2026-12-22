import React from 'react';
import { Dialog } from '@/components/elements/dialog';
import { Button } from '@/components/elements/button/index';
import { ModReinstallPolicy, ReinstallContext } from '@/api/server/reinstallServer';
import tw from 'twin.macro';

interface Props {
    context?: ReinstallContext;
    onClose: () => void;
    onSelect: (policy: ModReinstallPolicy) => void;
}

export default ({ context, onClose, onSelect }: Props) => (
    <Dialog open={!!context} title={'Additional Mods'} onClose={onClose}>
        {context?.can_manage_mods ? (
            <>
                <p css={tw`text-sm mt-3`}>
                    This server has mods installed through Mod Installer. Choose how to handle them before reinstalling
                    the modpack.
                </p>
                {context.mods.length > 0 && (
                    <ul css={tw`mt-3 max-h-40 overflow-y-auto text-sm space-y-1`}>
                        {context.mods.map((mod, index) => (
                            <li key={index}>{mod.name}</li>
                        ))}
                    </ul>
                )}
                <p css={tw`mt-4 text-sm`}>
                    <strong>Keep Mods</strong> reinstalls compatible mods after the new modpack is installed.
                    Unavailable or conflicting mods stay disabled.
                </p>
                <p css={tw`mt-2 text-sm`}>
                    <strong>Remove Mods</strong> removes the additional mods and their managed dependencies. Mods
                    included in the new modpack stay installed.
                </p>
            </>
        ) : (
            <p css={tw`text-sm mt-3`}>
                The server owner or an administrator must choose how to handle installed mods before reinstalling.
            </p>
        )}
        <Dialog.Footer>
            <div css={tw`w-full grid gap-2 sm:flex sm:justify-end`}>
                <Button.Text onClick={onClose}>Cancel</Button.Text>
                {context?.can_manage_mods && (
                    <>
                        <Button.Danger onClick={() => onSelect('remove')}>Remove Mods</Button.Danger>
                        <Button onClick={() => onSelect('keep')}>Keep Mods</Button>
                    </>
                )}
            </div>
        </Dialog.Footer>
    </Dialog>
);
