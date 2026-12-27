import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initialize } from './station/vault';
import { localOnly } from './station/privateSync';
import '@fontsource-variable/inter/index.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-500.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import './station/station.css';
import './station/theme.css';

if (!localOnly() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const base = (import.meta as { env?: Record<string, string> }).env?.BASE_URL || '/';
    const swUrl = `${base.endsWith('/') ? base : `${base}/`}sw.js`;
    navigator.serviceWorker.register(swUrl).catch(() => undefined);
  });
}

const root = createRoot(document.getElementById('root')!);
void initialize()
  .then(() =>
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  )
  .catch(() =>
    root.render(
      <main role="alert">
        تعذّر فتح مخزن البيانات المشفّر. اقفل النسخ القديمة وافتح الصفحة تاني من متصفح بيدعم التخزين الآمن. ما
        تمسحش بيانات الموقع.
        <br />
        Secure storage unavailable. Close older tabs and reload without clearing data.
        <br />
        <button onClick={() => location.reload()}>إعادة المحاولة · Retry</button>
      </main>,
    ),
  );
