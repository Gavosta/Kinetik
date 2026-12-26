import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {installModalScrollLock} from './lib/modalScrollLock.ts';
import './index.css';

installModalScrollLock();
createRoot(document.getElementById('root')!).render(<App />);
