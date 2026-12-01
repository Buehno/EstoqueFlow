import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { ToastProvider } from './lib/ui';
// Fontes servidas pelo próprio sistema (nada carregado de terceiros).
import '@fontsource-variable/instrument-sans';
import '@fontsource/bricolage-grotesque/600.css';
import '@fontsource/bricolage-grotesque/700.css';
import './index.css';
import { temaEscuroGuardado } from './lib/ui';

// Aplica o tema antes de desenhar a tela, para não piscar claro em quem usa escuro.
document.documentElement.classList.toggle('dark', temaEscuroGuardado());

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <App />
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
