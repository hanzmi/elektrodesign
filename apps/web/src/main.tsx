import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './i18n';
import './ui/tokens.css';
import './styles.css';
import './ui/controls.css';
import './ui/window.css';
import './ui/bars.css';
import './ui/home.css';
import './ui/workspace.css';
import './ui/selection.css';
import './ui/picker.css';

// uložené soubory pro práci bez signálu; při vývoji by držely starý kód
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
