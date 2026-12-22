import React, { useEffect, useState } from 'react';
import { ServerContext } from '@/state/server';
import TitledGreyBox from '@/components/elements/TitledGreyBox';
import reinstallServer, {
    getReinstallContext,
    ModReinstallPolicy,
    ReinstallContext,
} from '@/api/server/reinstallServer';
import { Actions, useStoreActions } from 'easy-peasy';
import { ApplicationStore } from '@/state';
import { httpErrorToHuman } from '@/api/http';
import tw from 'twin.macro';
import { Button } from '@/components/elements/button/index';
import { Dialog } from '@/components/elements/dialog';
import ReinstallModsDialog from '@/components/server/settings/ReinstallModsDialog';

export default () => {
    const uuid = ServerContext.useStoreState((state) => state.server.data!.uuid);
    const skipScripts = ServerContext.useStoreState((state) => state.server.data!.skipScripts);
    const [modalVisible, setModalVisible] = useState(false);
    const [checking, setChecking] = useState(false);
    const [modContext, setModContext] = useState<ReinstallContext>();
    const { addFlash, clearFlashes } = useStoreActions((actions: Actions<ApplicationStore>) => actions.flashes);

    const reinstall = (policy?: ModReinstallPolicy, revision?: string) => {
        clearFlashes('settings');
        setChecking(true);
        reinstallServer(uuid, policy, revision)
            .then(() => {
                addFlash({
                    key: 'settings',
                    type: 'success',
                    message: 'Your server has begun the reinstallation process.',
                });
            })
            .catch((error) => {
                console.error(error);

                addFlash({ key: 'settings', type: 'error', message: httpErrorToHuman(error) });
            })
            .then(() => {
                setModalVisible(false);
                setChecking(false);
            });
    };

    const checkMods = async () => {
        if (checking) return;
        setModalVisible(false);
        setChecking(true);
        clearFlashes('settings');
        try {
            const context = await getReinstallContext(uuid);
            if (context.requires_mod_policy) {
                setModContext(context);
                setChecking(false);
            } else {
                reinstall();
            }
        } catch (error) {
            addFlash({ key: 'settings', type: 'error', message: httpErrorToHuman(error) });
            setChecking(false);
        }
    };

    useEffect(() => {
        clearFlashes();
    }, []);

    if (skipScripts) {
        return (
            <TitledGreyBox title={'Reinstall Server'}>
                <p css={tw`text-sm`}>
                    Reinstalling this server has been disabled because it is configured to skip its egg&apos;s install
                    script. If you would like to reinstall this server, contact a server administrator.
                </p>
            </TitledGreyBox>
        );
    }

    return (
        <TitledGreyBox title={'Reinstall Server'} css={tw`relative`}>
            <Dialog.Confirm
                open={modalVisible}
                title={'Confirm server reinstallation'}
                confirm={'Yes, reinstall server'}
                onClose={() => setModalVisible(false)}
                onConfirmed={() => void checkMods()}
            >
                Your server will be stopped and some files may be deleted or modified during this process, are you sure
                you wish to continue?
            </Dialog.Confirm>
            <ReinstallModsDialog
                context={modContext}
                onClose={() => setModContext(undefined)}
                onSelect={(policy) => {
                    const revision = modContext?.mod_revision;
                    if (!revision || !modContext?.can_manage_mods) return;
                    setModContext(undefined);
                    reinstall(policy, revision);
                }}
            />
            <p css={tw`text-sm`}>
                Reinstalling your server will stop it, and then re-run the installation script that initially set it
                up.&nbsp;
                <strong css={tw`font-medium`}>
                    Some files may be deleted or modified during this process, please back up your data before
                    continuing.
                </strong>
            </p>
            <div css={tw`mt-6 text-right`}>
                <Button.Danger
                    variant={Button.Variants.Secondary}
                    disabled={checking}
                    onClick={() => setModalVisible(true)}
                >
                    {checking ? 'Checking...' : 'Reinstall Server'}
                </Button.Danger>
            </div>
        </TitledGreyBox>
    );
};
