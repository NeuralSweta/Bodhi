
import { Routes, Route } from 'react-router-dom';

import LandingPage from './pages/LandingPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import AnalysisPage from './pages/AnalysisPage.jsx';
import ExplorerPage from './pages/ExplorerPage.jsx';
import ArchitecturePage from './pages/ArchitecturePage.jsx';
import SymbolsPage from './pages/SymbolsPage.jsx';
import AIMentorPage from './pages/AIMentorPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />

      <Route
        path="/repositories/:repositoryId"
        element={<DashboardPage />}
      />

      <Route
        path="/repositories/:repositoryId/analysis"
        element={<AnalysisPage />}
      />

      <Route
        path="/repositories/:repositoryId/explorer"
        element={<ExplorerPage />}
      />

      <Route
        path="/repositories/:repositoryId/architecture"
        element={<ArchitecturePage />}
      />

      <Route
        path="/repositories/:repositoryId/symbols"
        element={<SymbolsPage />}
      />

      <Route
        path="/repositories/:repositoryId/mentor"
        element={<AIMentorPage />}
      />

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export default App;
