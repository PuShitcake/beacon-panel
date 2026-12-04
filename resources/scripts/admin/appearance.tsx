import React from 'react';
import ReactDOM from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faLayerGroup } from '@fortawesome/free-solid-svg-icons';
import Avatar from '@/components/Avatar';
import '@/assets/css/PanelFont.css';

const avatar = document.getElementById('obsidianAdminAvatar');
if (avatar) {
    ReactDOM.render(<Avatar name={avatar.dataset.avatarName || 'system'} />, avatar);
}

document.querySelectorAll('.admin-dashboard-icon').forEach((icon) => {
    ReactDOM.render(<FontAwesomeIcon icon={faLayerGroup} />, icon);
});
