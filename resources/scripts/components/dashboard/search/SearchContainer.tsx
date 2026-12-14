import React, { useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faSearch } from '@fortawesome/free-solid-svg-icons';
import useEventListener from '@/plugins/useEventListener';
import SearchModal from '@/components/dashboard/search/SearchModal';
import Tooltip from '@/components/elements/tooltip/Tooltip';

export default ({ labelled = false }: { labelled?: boolean }) => {
    const [visible, setVisible] = useState(false);

    useEventListener('keydown', (e: KeyboardEvent) => {
        if (['input', 'textarea'].indexOf(((e.target as HTMLElement).tagName || 'input').toLowerCase()) < 0) {
            if (!visible && e.metaKey && e.key.toLowerCase() === '/') {
                setVisible(true);
            }
        }
    });

    return (
        <>
            {visible && <SearchModal appear visible={visible} onDismissed={() => setVisible(false)} />}
            {labelled ? (
                <button
                    type={'button'}
                    className={'obsidian-nav-item obsidian-search-button'}
                    onClick={() => setVisible(true)}
                >
                    <FontAwesomeIcon icon={faSearch} /> Search
                </button>
            ) : (
                <Tooltip placement={'bottom'} content={'Search'}>
                    <div className={'navigation-link'} onClick={() => setVisible(true)}>
                        <FontAwesomeIcon icon={faSearch} />
                    </div>
                </Tooltip>
            )}
        </>
    );
};
