import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import Portfolio from './routes/Portfolio';
import Lines from './routes/Lines';
import Flows from './routes/Flows';
import Transactions from './routes/Transactions';
import DataCenter from './routes/DataCenter';
import Instrument from './routes/Instrument';
import Company from './routes/Company';
import '@fontsource-variable/outfit/wght.css';
import './theme.css';
import { ThemeProvider } from './theme/ThemeProvider';
import Shell from './layout/Shell';

// Short staleTime + refetch on focus: coming back to the tab after a `pfa sync` shows fresh
// figures. That is the whole point of having a server rather than a pre-rendered file.
const qc = new QueryClient({
  defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: true, retry: 1 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={qc}>
        {/* hash routing: works identically when served and when an archive is opened from file:// */}
        <HashRouter>
          <Routes>
            <Route element={<Shell />}>
              {/* the lines used to be a section of Patrimoine: keep the old address working */}
              <Route path="/portfolio/lignes" element={<Navigate to="/lines" replace />} />
              <Route path="/portfolio/:section?" element={<Portfolio />} />
              <Route path="/lines" element={<Lines />} />
              <Route path="/flows" element={<Navigate to="/flows/analyse" replace />} />
              <Route path="/flows/analyse" element={<Flows />} />
              <Route path="/flows/transactions" element={<Transactions />} />
              <Route path="/data" element={<DataCenter />} />
              <Route path="/instruments/:isin" element={<Instrument />} />
              <Route path="/companies/:isin" element={<Company />} />
              <Route path="*" element={<Navigate to="/portfolio" replace />} />
            </Route>
          </Routes>
        </HashRouter>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
