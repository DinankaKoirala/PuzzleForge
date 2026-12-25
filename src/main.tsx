import { createRoot } from 'react-dom/client';
import { App, AppErrorBoundary } from './App';
import './index.css';

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

createRoot(container).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);

// Offline support: the production build emits sw.js (precaching every asset).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const base = import.meta.env.BASE_URL || '/';
    navigator.serviceWorker.register(`${base}sw.js`).catch((err) => {
      console.warn('[PuzzleForge] Service worker registration failed', err);
    });
  });
}
