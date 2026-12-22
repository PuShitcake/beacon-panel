import http from '@/api/http';

export type ModReinstallPolicy = 'keep' | 'remove';
export interface ReinstallContext {
    requires_mod_policy: boolean;
    can_manage_mods: boolean;
    mod_revision?: string | null;
    mods: { name: string; provider: string }[];
}

export const getReinstallContext = async (uuid: string): Promise<ReinstallContext> => {
    const { data } = await http.get(`/api/client/servers/${uuid}/settings/reinstall/context`);
    return data.data;
};

export default (uuid: string, policy?: ModReinstallPolicy, revision?: string): Promise<void> => {
    return new Promise((resolve, reject) => {
        http.post(
            `/api/client/servers/${uuid}/settings/reinstall`,
            policy ? { mod_policy: policy, mod_revision: revision } : undefined
        )
            .then(() => resolve())
            .catch(reject);
    });
};
