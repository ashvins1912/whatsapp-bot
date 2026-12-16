import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { LocaleProvider } from './lib/LocaleContext';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <LocaleProvider>
    <App />
  </LocaleProvider>
);
