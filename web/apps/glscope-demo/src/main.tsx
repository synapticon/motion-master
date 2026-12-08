import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { applyPageTheme, initialPageTheme } from './page-theme.ts';

// The theme goes on before the first render, so a dark page does not show light first.
applyPageTheme(initialPageTheme());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
