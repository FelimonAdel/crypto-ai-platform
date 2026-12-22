import { BrowserRouter, HashRouter, Route, Routes } from 'react-router-dom';
import { EDGE_MODE } from './api';
import { BottomNav, Footer, Header, Toasts } from './components/Layout';
import { InstallAppBanner } from './components/InstallAppBanner';
import { LiveProvider } from './live/LiveContext';
import { AiLab } from './pages/AiLab';
import { CoinPage } from './pages/CoinPage';
import { Felo } from './pages/Felo';
import { Market } from './pages/Market';
import { Portfolio } from './pages/Portfolio';
import { Signals } from './pages/Signals';
import { Summary } from './pages/Summary';

function NotFound() {
  return (
    <div className="page">
      <div className="card empty">الصفحة دي مش موجودة</div>
    </div>
  );
}

const Router = EDGE_MODE ? HashRouter : BrowserRouter;

export default function App() {
  return (
    <Router>
      <LiveProvider>
        <div className="app">
          <Header />
          <main className="main">
            <InstallAppBanner />
            <Routes>
              <Route path="/" element={<Felo />} />
              <Route path="/summary" element={<Summary />} />
              <Route path="/market" element={<Market />} />
              <Route path="/portfolio" element={<Portfolio />} />
              <Route path="/coin/:symbol" element={<CoinPage />} />
              <Route path="/signals" element={<Signals />} />
              <Route path="/ai" element={<AiLab />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </main>
          <Footer />
          <BottomNav />
          <Toasts />
        </div>
      </LiveProvider>
    </Router>
  );
}
