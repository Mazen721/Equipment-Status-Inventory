import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import AppErrorBoundary from './components/AppErrorBoundary.js';
import './styles/theme.css';
import './styles/print.css';

const rootElement = document.getElementById('root');
if (rootElement == null) {
  throw new Error('Missing #root element in index.html');
}

createRoot(rootElement).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
