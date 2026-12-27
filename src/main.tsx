import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App.tsx';

const root = createRoot(document.getElementById('root')!);
// The icon editor exists only in development; production builds drop this branch and its module.
if (import.meta.env.DEV && location.pathname === '/icon-editor') {
  import('./IconEditor.tsx').then(({ IconEditor }) => root.render(<StrictMode><IconEditor /></StrictMode>));
} else root.render(<StrictMode><App /></StrictMode>);
