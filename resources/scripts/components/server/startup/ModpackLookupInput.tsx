import React from 'react';
import Input from '@/components/elements/Input';
import { ServerEggVariable } from '@/api/server/types';

interface Props {
    variable: ServerEggVariable;
    value: string;
    readOnly: boolean;
    message: string;
    onChange: (value: string) => void;
}

export default ({ variable, value, readOnly, message, onChange }: Props) => {
    const isFile = variable.envVariable === 'VERSION';
    const statusId = isFile ? 'modpack-file-version' : 'modpack-project-name';

    return (
        <>
            <Input
                name={variable.envVariable}
                value={value}
                placeholder={variable.defaultValue}
                readOnly={readOnly}
                aria-describedby={statusId}
                onChange={(event) => onChange(event.currentTarget.value)}
            />
            <p id={statusId} role={'status'} className={'mt-2 text-xs text-neutral-300'}>
                <strong>{isFile ? 'Version: ' : 'Modpack: '}</strong>
                {message}
            </p>
        </>
    );
};
