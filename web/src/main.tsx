import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import './styles.css';
import { applyTheme, loadStore } from './data/store';
import { startSync } from './data/sync';
import { refreshPush } from './data/push';
import { App } from './App';

applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
registerSW({ immediate: true });
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

loadStore().then(() => {
  startSync();
  refreshPush();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
});
