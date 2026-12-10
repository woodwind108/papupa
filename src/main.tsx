import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/theme'; // 配色テーマを最初に決める
import { App } from './ui/App';
import './ui/styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
