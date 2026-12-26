import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import '@fontsource-variable/archivo/wdth.css';
import '@fontsource-variable/inter/wght.css';
import './styles/tokens.css';
import './styles/global.css';
import './styles/layout.css';
import './styles/pages.css';
import './styles/app-shell.css';
import './styles/workspace-polish.css';
import './styles/operations.css';
import './styles/salesperson.css';
import './styles/redo.css';
import './styles/commercial.css';
import './styles/technician.css';
import './styles/technician-job.css';
import './styles/fieldwork.css';
import './styles/manager.css';
import './styles/installation.css';
import './styles/legacy.css';
import './styles/whatsapp.css';
import './styles/topbar.css';
import './styles/responsive.css';
import './styles/sales-mobile.css';
import './styles/screens-v2.css';

import ErrorBoundary from './components/ErrorBoundary.jsx';
import App from './App.jsx';
import PushRegistrar from './components/app/PushRegistrar.jsx';
import { AuthProvider } from './context/AuthProvider.jsx';
import { SystemHealthProvider } from './context/SystemHealthProvider.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <SystemHealthProvider>
          <PushRegistrar />
          <ErrorBoundary fullPage>
            <App />
          </ErrorBoundary>
        </SystemHealthProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
