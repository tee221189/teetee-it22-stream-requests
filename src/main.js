import { createApp } from 'vue';
import { t } from './locale.js';
import './styles/base.css';

const pages = {
  '/': { title: 'ขอเพลงกับ TEETEE IT22', load: () => import('./views/ViewerPage.vue') },
  '/admin': { title: 'ควบคุมเพลง · TEETEE IT22', load: () => import('./views/AdminPage.vue') },
  '/obs': { title: 'เพลงบนสตรีม · TEETEE IT22', load: () => import('./views/ObsPage.vue') },
};

const page = pages[location.pathname] ?? pages['/'];
document.title = t(page.title);
if (location.pathname === '/obs') document.body.classList.add('obs-page');
page.load().then(({ default: View }) => createApp(View).mount('#app'));
