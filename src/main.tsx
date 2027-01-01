import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { installModalScrollLock } from './lib/modalScrollLock.ts';
import { installDisableZoom } from './lib/disableZoom.ts';
import './index.css';

installModalScrollLock();
installDisableZoom();
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary scope="app">
    <App />
  </ErrorBoundary>
);
