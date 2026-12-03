import React from 'react';
import ReactDOM from 'react-dom';
import Avatar from '@/components/Avatar';
import '@/assets/css/PanelFont.css';

const avatar = document.getElementById('obsidianAdminAvatar');
if (avatar) {
    ReactDOM.render(<Avatar name={avatar.dataset.avatarName || 'system'} />, avatar);
}
