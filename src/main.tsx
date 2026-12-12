import { createRoot } from 'react-dom/client';
import { initPWA } from './lib/pwa.ts';
import App from './App.tsx';
import './index.css';

initPWA();

createRoot(document.getElementById('root')!).render(<App />);
