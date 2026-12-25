import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { SportProvider } from './context/SportContext';
import { TimezoneProvider } from './context/TimezoneContext';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import ErrorBoundary from './components/ErrorBoundary';
import LoadingState from './components/LoadingState';

// Lazy-loaded NBA Pages
const Home = lazy(() => import('./pages/nba/NBAHome'));
const Games = lazy(() => import('./pages/nba/NBAGames'));
const GameDetail = lazy(() => import('./pages/nba/NBAGameDetail'));
const TeamDetail = lazy(() => import('./pages/nba/NBATeamDetail'));
const Standings = lazy(() => import('./pages/nba/NBAStandings'));

// Lazy-loaded NFL Pages
const NFLHome = lazy(() => import('./pages/nfl/NFLHome'));
const NFLGames = lazy(() => import('./pages/nfl/NFLGames'));
const NFLGameDetail = lazy(() => import('./pages/nfl/NFLGameDetail'));
const NFLTeamDetail = lazy(() => import('./pages/nfl/NFLTeamDetail'));
const NFLStandings = lazy(() => import('./pages/nfl/NFLStandings'));

// Lazy-loaded Football Pages
const FootballHome = lazy(() => import('./pages/football/FootballHome'));
const FootballGames = lazy(() => import('./pages/football/FootballGames'));
const FootballGameDetail = lazy(() => import('./pages/football/FootballGameDetail'));
const FootballStandings = lazy(() => import('./pages/football/FootballStandings'));
const FootballTeamDetail = lazy(() => import('./pages/football/FootballTeamDetail'));

// Lazy-loaded UFC Pages
const UFCHome = lazy(() => import('./pages/ufc/UFCHome'));
const UFCCompare = lazy(() => import('./pages/ufc/UFCCompare'));
const UFCRankings = lazy(() => import('./pages/ufc/UFCRankings'));

// Fallback 404 Page
const NotFound = lazy(() => import('./pages/NotFound'));

import './pages/Pages.css';

function RouteFallback() {
  return (
    <main className="page-layout">
      <section className="page-content" style={{ paddingTop: 'calc(var(--nav-height) + 40px)' }}>
        <div className="container">
          <LoadingState variant="route-bar" label="Loading view..." />
        </div>
      </section>
    </main>
  );
}

function AppRoutes() {
  const location = useLocation();
  return (
    <ErrorBoundary resetKey={location.pathname}>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          {/* Default home — NBA */}
          <Route path="/" element={<Home />} />

          {/* === NBA Routes === */}
          <Route path="/nba" element={<Home />} />
          <Route path="/nba/games" element={<Games />} />
          <Route path="/nba/games/:gameId" element={<GameDetail />} />
          <Route path="/nba/standings" element={<Standings />} />
          <Route path="/nba/players" element={<Navigate to="/nba/standings" replace />} />
          <Route path="/nba/stats" element={<Navigate to="/nba/standings" replace />} />
          <Route path="/nba/seasons" element={<Navigate to="/nba/standings" replace />} />
          <Route path="/nba/teams/:teamAbbr" element={<TeamDetail />} />

          {/* Legacy NBA routes — redirect for backward compatibility */}
          <Route path="/players" element={<Navigate to="/nba/standings" replace />} />
          <Route path="/games" element={<Navigate to="/nba/games" replace />} />
          <Route path="/games/:gameId" element={<GameDetail />} />
          <Route path="/stats" element={<Navigate to="/nba/standings" replace />} />
          <Route path="/seasons" element={<Navigate to="/nba/standings" replace />} />
          <Route path="/standings" element={<Navigate to="/nba/standings" replace />} />
          <Route path="/teams/:teamAbbr" element={<TeamDetail />} />

          {/* === NFL Routes === */}
          <Route path="/nfl" element={<NFLHome />} />
          <Route path="/nfl/games" element={<NFLGames />} />
          <Route path="/nfl/games/:gameId" element={<NFLGameDetail />} />
          <Route path="/nfl/standings" element={<NFLStandings />} />
          <Route path="/nfl/players" element={<Navigate to="/nfl/standings" replace />} />
          <Route path="/nfl/stats" element={<Navigate to="/nfl/standings" replace />} />
          <Route path="/nfl/seasons" element={<Navigate to="/nfl/standings" replace />} />
          <Route path="/nfl/teams/:teamAbbr" element={<NFLTeamDetail />} />

          {/* === Football Routes === */}
          <Route path="/football" element={<FootballHome />} />
          <Route path="/football/games" element={<FootballGames />} />
          <Route path="/football/games/:gameId" element={<FootballGameDetail />} />
          <Route path="/football/standings" element={<FootballStandings />} />
          <Route path="/football/domestic" element={<Navigate to="/football/standings" replace />} />
          <Route path="/football/europe" element={<Navigate to="/football/standings?tab=europe" replace />} />
          <Route path="/football/teams/:teamSlug" element={<FootballTeamDetail />} />

          {/* === UFC Routes === */}
          <Route path="/ufc" element={<UFCHome />} />
          <Route path="/ufc/compare" element={<UFCCompare />} />
          <Route path="/ufc/rankings" element={<UFCRankings />} />
          <Route path="/ufc/ranking" element={<Navigate to="/ufc/rankings" replace />} />

          {/* 404 Catch-all */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}

function App() {
  return (
    <BrowserRouter>
      <SportProvider>
        <TimezoneProvider>
          <Navbar />
          <AppRoutes />
          <Footer />
        </TimezoneProvider>
      </SportProvider>
    </BrowserRouter>
  );
}

export default App;
