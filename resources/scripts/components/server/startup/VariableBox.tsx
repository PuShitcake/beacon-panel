import React, { memo } from 'react';
import { ServerEggVariable } from '@/api/server/types';
import TitledGreyBox from '@/components/elements/TitledGreyBox';
import Input from '@/components/elements/Input';
import Switch from '@/components/elements/Switch';
import FlashMessageRender from '@/components/FlashMessageRender';
import Select from '@/components/elements/Select';
import isEqual from 'react-fast-compare';
import { ServerContext } from '@/state/server';
import ModpackLookupInput from '@/components/server/startup/ModpackLookupInput';

interface Props {
    variable: ServerEggVariable;
    value: string;
    readOnly: boolean;
    onChange: (variable: ServerEggVariable, value: string) => void;
    modpackProjectLookup?: boolean;
    modpackProjectId?: string;
    saveControl?: React.ReactNode;
}

const VariableBox = ({
    variable,
    value,
    readOnly,
    onChange,
    modpackProjectLookup,
    modpackProjectId,
    saveControl,
}: Props) => {
    const uuid = ServerContext.useStoreState((state) => state.server.data!.uuid);
    const useSwitch = variable.rules.some(
        (v) => v === 'boolean' || v === 'in:0,1' || v === 'in:1,0' || v === 'in:true,false' || v === 'in:false,true'
    );
    const isStringSwitch =
        variable.rules.some((v) => v === 'in:true,false' || v === 'in:false,true') ||
        (variable.rules.includes('string') && !variable.rules.some((v) => v === 'in:0,1' || v === 'in:1,0'));
    const selectValues =
        variable.rules
            .find((v) => v.startsWith('in:'))
            ?.slice(3)
            .split(',') || [];

    return (
        <TitledGreyBox
            title={
                <p className='text-sm uppercase'>
                    {!variable.isEditable && (
                        <span className='bg-neutral-700 text-xs py-1 px-2 rounded-full mr-2 mb-1'>Read Only</span>
                    )}
                    {variable.name}
                </p>
            }
        >
            <FlashMessageRender byKey={`server:startup:${variable.envVariable}`} className='mb-2 md:mb-4' />
            {modpackProjectLookup ? (
                <ModpackLookupInput
                    key={uuid}
                    uuid={uuid}
                    variable={variable}
                    value={value}
                    readOnly={readOnly}
                    projectId={modpackProjectId}
                    onChange={(value) => onChange(variable, value)}
                />
            ) : useSwitch ? (
                <Switch
                    readOnly={readOnly}
                    name={variable.envVariable}
                    checked={value === (isStringSwitch ? 'true' : '1')}
                    onChange={(event) =>
                        onChange(
                            variable,
                            isStringSwitch ? String(event.target.checked) : event.target.checked ? '1' : '0'
                        )
                    }
                />
            ) : selectValues.length > 0 ? (
                <Select
                    onChange={(event) => onChange(variable, event.target.value)}
                    name={variable.envVariable}
                    value={value}
                    disabled={readOnly}
                >
                    {selectValues.map((selectValue) => (
                        <option key={selectValue} value={selectValue}>
                            {selectValue}
                        </option>
                    ))}
                </Select>
            ) : (
                <Input
                    onChange={(event) => onChange(variable, event.target.value)}
                    readOnly={readOnly}
                    name={variable.envVariable}
                    value={value}
                    placeholder={variable.defaultValue}
                />
            )}
            <p className='mt-1 text-xs text-neutral-300'>{variable.description}</p>
            {saveControl && <div className={'mt-3'}>{saveControl}</div>}
        </TitledGreyBox>
    );
};

export default memo(VariableBox, isEqual);
