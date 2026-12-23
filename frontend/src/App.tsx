import { BrowserRouter, HashRouter, Route, Routes } from 'react-router-dom';
import { EDGE_MODE } from './api';
import { BottomNav, Footer, Header, Toasts } from './components/Layout';
import { InstallAppBanner } from './components/InstallAppBanner';
import { CentralBrainProvider } from './core/centralBrain';
import { LiveProvider } from './live/LiveContext';
import { AiLab } from './pages/AiLab';
import { BacktestLab } from './pages/BacktestLab';
import { CoinPage } from './pages/CoinPage';
import { Felo } from './pages/Felo';
import { Heatmap } from './pages/Heatmap';
import { Market } from './pages/Market';
import { NewsCenter } from './pages/NewsCenter';
import { PaperTrading } from './pages/PaperTrading';
import { Portfolio } from './pages/Portfolio';
import { RiskCenter } from './pages/RiskCenter';
import { Signals } from './pages/Signals';
import { Summary } from './pages/Summary';
import { SystemHealth } from './pages/SystemHealth';
import { ToolsHub } from './pages/ToolsHub';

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
        <CentralBrainProvider>
          <div className="app">
            <Header />
            <main className="main">
              <InstallAppBanner />
              <Routes>
                <Route path="/" element={<Felo />} />
                <Route path="/summary" element={<Summary />} />
                <Route path="/market" element={<Market />} />
                <Route path="/portfolio" element={<Portfolio />} />
                <Route path="/tools" element={<ToolsHub />} />
                <Route path="/health" element={<SystemHealth />} />
                <Route path="/risk" element={<RiskCenter />} />
                <Route path="/paper" element={<PaperTrading />} />
                <Route path="/heatmap" element={<Heatmap />} />
                <Route path="/news" element={<NewsCenter />} />
                <Route path="/backtest" element={<BacktestLab />} />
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
        </CentralBrainProvider>
      </LiveProvider>
    </Router>
  );
}
