import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { seedE2EDefaultProject } from './host/e2eStartupSeed';
import './index.css';

const isE2ETestMode = import.meta.env.MODE === 'test' || import.meta.env.VITE_E2E === 'true';
if (isE2ETestMode) {
  seedE2EDefaultProject();
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
); 