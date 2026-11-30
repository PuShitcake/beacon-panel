import React from 'react';
import TitledGreyBox from '@/components/elements/TitledGreyBox';
import { ServerContext } from '@/state/server';
import { useStoreState } from 'easy-peasy';
import RenameServerBox from '@/components/server/settings/RenameServerBox';
import FlashMessageRender from '@/components/FlashMessageRender';
import Can from '@/components/elements/Can';
import ReinstallServerBox from '@/components/server/settings/ReinstallServerBox';
import tw from 'twin.macro';
import ServerContentBlock from '@/components/elements/ServerContentBlock';
import CopyOnClick from '@/components/elements/CopyOnClick';
import MinecraftServicesContainer from '@/components/server/beacon/MinecraftServicesContainer';
import SftpDetailsBox from '@/components/server/settings/SftpDetailsBox';
import ChangeServerSoftwareBox from '@/components/server/settings/ChangeServerSoftwareBox';

export default () => {
    const uuid = ServerContext.useStoreState((state) => state.server.data!.uuid);
    const node = ServerContext.useStoreState((state) => state.server.data!.node);
    const isOwner = ServerContext.useStoreState((state) => state.server.data!.isOwner);
    const rootAdmin = useStoreState((state) => state.user.data!.rootAdmin);
    const changingSoftware = ServerContext.useStoreState((state) => state.server.data!.beaconSoftwareChange);

    return (
        <ServerContentBlock title={'Settings'}>
            <FlashMessageRender byKey={'settings'} css={tw`mb-4`} />
            <div css={tw`md:flex`}>
                <div css={tw`w-full md:flex-1 md:mr-10`}>
                    {!changingSoftware && (
                        <Can action={'file.sftp'}>
                            <SftpDetailsBox />
                        </Can>
                    )}
                    <TitledGreyBox title={'Debug Information'} css={tw`mb-6 md:mb-10`}>
                        <div css={tw`flex items-center justify-between text-sm`}>
                            <p>Node</p>
                            <code css={tw`font-mono bg-neutral-900 rounded py-1 px-2`}>{node}</code>
                        </div>
                        <CopyOnClick text={uuid}>
                            <div css={tw`flex items-center justify-between mt-2 text-sm`}>
                                <p>Server ID</p>
                                <code css={tw`font-mono bg-neutral-900 rounded py-1 px-2`}>{uuid}</code>
                            </div>
                        </CopyOnClick>
                    </TitledGreyBox>
                    {(isOwner || rootAdmin) && !changingSoftware && <MinecraftServicesContainer />}
                </div>
                <div css={tw`w-full mt-6 md:flex-1 md:mt-0`}>
                    {!changingSoftware && (
                        <Can action={'settings.rename'}>
                            <div css={tw`mb-6 md:mb-10`}>
                                <RenameServerBox />
                            </div>
                        </Can>
                    )}
                    {!changingSoftware && (
                        <Can action={'settings.reinstall'}>
                            <ReinstallServerBox />
                        </Can>
                    )}
                    {(isOwner || rootAdmin) && <ChangeServerSoftwareBox />}
                </div>
            </div>
        </ServerContentBlock>
    );
};
