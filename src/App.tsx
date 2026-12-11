import { useState, useEffect } from 'react';
import { Routes, Route, useLocation, useNavigate, NavLink, Link } from 'react-router-dom';
import { FairValueCalculator } from './pages/FairValueCalculator';
import { Moon, Sun, LayoutDashboard, Wallet, Calculator, TrendingUp, Settings as SettingsIcon, Eye, ArrowLeftRight, Landmark, Telescope, Menu, X, BarChart2, Cloud, Globe, Layers, ArrowUpRight } from 'lucide-react';
import { CloudSyncModal } from './components/CloudSyncModal';
import { EventAlertWidget } from './components/EventAlertWidget';
import { PriceAlertWidget } from './components/PriceAlertWidget';
import { OrderBookSidebarWidget } from './components/OrderBookSidebarWidget';


import { cn } from './utils';
import { wrapTooltipText } from './utils/tooltipWrap';
import { PortfolioProvider } from './context/PortfolioContext';
import { ExchangeRateProvider } from './context/ExchangeRateContext';
import packageJson from '../package.json';

import { Dashboard } from './pages/Dashboard';
import { Portfolio } from './pages/Portfolio';
import { DividendPlanner } from './pages/DividendPlanner';
import { EditDividendPage } from './pages/EditDividendPage';
import { DividendCalculator } from './pages/DividendCalculator';
import { Settings } from './pages/Settings';
import { Watchlist } from './pages/Watchlist';
import { StockDetail } from './pages/StockDetail';
import { ExchangeRates } from './pages/ExchangeRates';
import { MortgageCalculator } from './pages/MortgageCalculator';
import { SeasonalityPage } from './pages/SeasonalityPage';
import { MarketOverviewPage } from './pages/MarketOverviewPage';

interface NavItemProps {
  to: string;
  icon: any;
  label: string;
  onClick?: () => void;
}

const NavItem = ({ to, icon: Icon, label, onClick }: NavItemProps) => {
  const location = useLocation();

  // Pass current stock context when switching from Stock Edit or Stock Detail to Kauf/Verkauf or Fairer Wert
  const getTargetUrl = () => {
    let activeStockParam: string | null = null;
    if (location.pathname.startsWith('/dividends/edit/')) {
      activeStockParam = location.pathname.split('/dividends/edit/')[1]?.split('/')[0] || null;
    } else if (location.pathname.startsWith('/stock/')) {
      activeStockParam = location.pathname.split('/stock/')[1]?.split('/')[0] || null;
    }
    if (activeStockParam && (to === '/calculator' || to === '/fair-value')) {
      return `${to}?stock=${encodeURIComponent(activeStockParam)}`;
    }
    return to;
  };

  // Custom active logic: Check if we're on /dividends/edit
  const isCustomActive = () => {
    const isOnDividendEdit = location.pathname.startsWith('/dividends/edit');
    if (!isOnDividendEdit) return false;

    const searchParams = new URLSearchParams(location.search);
    const fromWatchlist = searchParams.get('from') === 'watchlist';
    const fromPortfolio = searchParams.get('from') === 'portfolio';
    const fromDividends = searchParams.get('from') === 'dividends';

    if (to === '/watchlist' && fromWatchlist) return true;
    if (to === '/portfolio' && fromPortfolio) return true;
    if (to === '/dividends' && (fromDividends || (!fromWatchlist && !fromPortfolio))) return true;

    return false;
  };

  return (
    <NavLink
      to={getTargetUrl()}
      onClick={onClick}
      className={({ isActive }) => {
        const isOnDividendEdit = location.pathname.startsWith('/dividends/edit');
        const searchParams = new URLSearchParams(location.search);
        const fromDividends = searchParams.get('from') === 'dividends';

        const active = (to === '/dividends' && isOnDividendEdit && !fromDividends)
          ? false
          : (isActive || isCustomActive());

        return cn(
          "flex items-center gap-2.5 md:gap-3 xl:gap-4 px-2.5 md:px-3 xl:px-4 py-1.5 landscape:py-1 md:py-1.5 xl:py-3 rounded-lg transition-colors whitespace-nowrap text-sm xl:text-[18px] font-medium xl:font-semibold",
          active
            ? "bg-primary text-white shadow-sm font-semibold"
            : "text-foreground hover:bg-accent dark:text-white dark:hover:text-white dark:hover:bg-white/10"
        );
      }}
    >
      <Icon className="size-4 xl:size-[22px] shrink-0" />
      <span className="leading-normal">{label}</span>
    </NavLink>
  );
};

function App() {
  const navigate = useNavigate();
  const location = useLocation();

  // Automatically close mobile drawer when navigating to a new page
  useEffect(() => {
    if (window.innerWidth < 1280) {
      setIsSidebarOpen(false);
    }
  }, [location.pathname]);
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [isCloudSyncOpen, setIsCloudSyncOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => {
    if (window.innerWidth < 1280) {
      return false;
    }
    const saved = localStorage.getItem('sidebar_open');
    if (saved !== null) {
      return saved === 'true';
    }
    return true;
  });

  // Persist sidebar state
  useEffect(() => {
    localStorage.setItem('sidebar_open', String(isSidebarOpen));
  }, [isSidebarOpen]);

  // Auto-close mobile drawer & remove backdrop-blur overlay when zooming in past 150% (e.g. 175% -> innerWidth < 1280px)
  useEffect(() => {
    let lastWidth = window.innerWidth;
    if (lastWidth < 1280 && window.screen.width >= 1280) {
      setIsSidebarOpen(false);
    }

    const handleResize = () => {
      const currentWidth = window.innerWidth;
      if (lastWidth >= 1280 && currentWidth < 1280) {
        setIsSidebarOpen(false);
        document.body.style.overflow = '';
      } else if (lastWidth < 1280 && currentWidth >= 1280) {
        setIsSidebarOpen(true);
        document.body.style.overflow = '';
      }
      lastWidth = currentWidth;
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Prevent body scroll on mobile/tablet when sidebar is open so drawer scrolling is smooth and uninterrupted
  useEffect(() => {
    if (isSidebarOpen && window.innerWidth < 1280) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isSidebarOpen]);

  const toggleDarkMode = () => {
    setIsDarkMode(!isDarkMode);
  };

  // Dark Mode Effect
  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDarkMode]);

  // Global balanced line-wrapping for overly wide native browser tooltips (`title`)
  useEffect(() => {
    const handleMouseOver = (e: MouseEvent) => {
      const start = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement ?? null;
      const el = start?.closest?.('[title]');
      if (!(el instanceof HTMLElement)) return;
      const raw = el.getAttribute('title');
      if (!raw || raw.length <= 52) return;
      const wrapped = wrapTooltipText(raw);
      if (wrapped !== raw) {
        el.setAttribute('title', wrapped);
      }
    };
    document.addEventListener('mouseover', handleMouseOver, { passive: true });
    return () => document.removeEventListener('mouseover', handleMouseOver);
  }, []);

  const closeSidebarOnMobile = () => {
    if (window.innerWidth < 1280) setIsSidebarOpen(false);
  };

  return (
    <ExchangeRateProvider>
      <PortfolioProvider>
        <div className="flex h-screen h-[100dvh] bg-background text-foreground font-sans antialiased text-sm flex-col">
          {/* Top Safe Area Bar for Apple Status Bar on Mobile / iPad */}
          <div className="h-[max(env(safe-area-inset-top,0px),2.35rem)] bg-background shrink-0 xl:hidden app-top-safe-spacer" />

          <div className="flex flex-1 min-h-0 relative">
            {/* Mobile Hamburger Menu Button (visible when sidebar is closed) */}
            {!isSidebarOpen && (
              <button
                onClick={() => setIsSidebarOpen(true)}
                className="fixed top-[calc(max(env(safe-area-inset-top,0px),2.35rem)+0.8rem)] z-[1100] p-1.5 md:p-2 bg-card/90 backdrop-blur-sm border border-border rounded-lg shadow-lg xl:hidden hover:bg-accent transition-colors active:scale-95 app-hamburger-btn"
                style={{ left: 'max(env(safe-area-inset-left, 0px), 0.75rem)' }}
                aria-label="Menü öffnen"
              >
                <Menu className="size-4 md:size-5" />
              </button>
            )}

            {/* Mobile Sidebar Overlay */}
            {isSidebarOpen && (
              <div
                className="fixed inset-0 bg-black/50 z-[1000] xl:hidden backdrop-blur-[2px]"
                onClick={() => setIsSidebarOpen(false)}
              />
            )}

            {/* Sidebar */}
            <aside className={cn(
              "border-r border-border bg-card shadow-lg flex flex-col transition-all duration-300 ease-in-out app-sidebar-landscape-safe",
              "fixed xl:relative z-[1001] top-[max(env(safe-area-inset-top,0px),2.35rem)] xl:top-0 bottom-0 h-[calc(100dvh-max(env(safe-area-inset-top,0px),2.35rem))] xl:h-full w-64 xl:w-[280px] shrink-0",
              isSidebarOpen
                ? "translate-x-0"
                : "-translate-x-full xl:translate-x-0"
            )}>
              {/* Header: Title + Close Button */}
              <div className="px-3.5 py-2.5 xl:py-3.5 xl:px-4 landscape:py-1.5 border-b border-border shrink-0">
                <div className="flex items-center justify-between">
                  <Link
                    to="/portfolio"
                    className="flex items-center gap-2.5 cursor-pointer group hover:opacity-85 transition-opacity"
                    onClick={closeSidebarOnMobile}
                  >
                    <div className="size-7 xl:size-8 rounded-lg bg-primary flex items-center justify-center group-hover:scale-105 transition-transform shadow-sm shrink-0">
                      <Wallet className="text-primary-foreground size-4 xl:size-4.5" />
                    </div>
                    <h1 className="text-lg xl:text-xl font-bold tracking-tight text-foreground dark:text-white group-hover:text-primary transition-colors">Portfolio</h1>
                  </Link>

                  {/* Close Button (Mobile / Tablet) */}
                  <button
                    type="button"
                    onClick={() => setIsSidebarOpen(false)}
                    className="p-1.5 -mr-1 text-muted-foreground hover:text-foreground dark:text-white/80 dark:hover:text-white hover:bg-accent dark:hover:bg-white/10 rounded-lg transition-colors xl:hidden active:scale-95"
                    aria-label="Menü schließen"
                  >
                    <X className="size-5" />
                  </button>
                </div>

                {/* Version & Cloud Sync Badges */}
                <div className="mt-2 flex items-center gap-2">
                  <span
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const url = new URL(window.location.href);
                      url.searchParams.set('v', Date.now().toString());
                      window.location.href = url.toString();
                    }}
                    className="text-[11px] xl:text-xs font-bold bg-blue-600/40 text-white px-2.5 xl:px-3 py-0.5 xl:py-1 rounded-full hover:bg-blue-600/60 transition-colors border border-blue-400/50 cursor-pointer shadow-sm"
                  >
                    v{packageJson.version}
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      closeSidebarOnMobile();
                      setIsCloudSyncOpen(true);
                    }}
                    className="flex items-center gap-1.5 text-[11px] xl:text-xs font-bold bg-blue-600/40 hover:bg-blue-600/60 text-white px-2.5 xl:px-3 py-0.5 xl:py-1 rounded-full transition-all border border-blue-400/50 shadow-sm"
                  >
                    <Cloud className="size-3 xl:size-3.5 text-white" />
                    <span>Cloud-Sync</span>
                  </button>
                </div>
              </div>

              {/* Navigation links: uniform spacing, perfectly sized, scrollable with touch momentum */}
              <nav
                className="flex-1 px-2.5 xl:px-3.5 py-2 xl:py-3.5 flex flex-col gap-1 xl:gap-2 overflow-y-auto overscroll-contain scroller-none touch-pan-y"
                style={{ WebkitOverflowScrolling: 'touch' }}
              >
                <NavItem to="/" icon={LayoutDashboard} label="Übersicht" onClick={closeSidebarOnMobile} />
                <NavItem to="/portfolio" icon={Wallet} label="Positionen" onClick={closeSidebarOnMobile} />
                <NavItem to="/dividends" icon={TrendingUp} label="Dividenden" onClick={closeSidebarOnMobile} />
                <NavItem to="/watchlist" icon={Eye} label="Watchlist" onClick={closeSidebarOnMobile} />
                <NavItem to="/calculator" icon={Calculator} label="Kauf / Verkauf" onClick={closeSidebarOnMobile} />
                <NavItem to="/fair-value" icon={Telescope} label="Fairer Wert" onClick={closeSidebarOnMobile} />
                <NavItem to="/mortgage" icon={Landmark} label="Budget" onClick={closeSidebarOnMobile} />
                <NavItem to="/seasonality" icon={BarChart2} label="Saisonalität" onClick={closeSidebarOnMobile} />
                <NavItem to="/market-overview" icon={Globe} label="Marktübersicht" onClick={closeSidebarOnMobile} />
                <a
                  href="https://de.tradingeconomics.com/commodities"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={closeSidebarOnMobile}
                  title="Rohstoffe, Krypto, Indizes & Währungen auf Trading Economics öffnen"
                  className="flex items-center gap-2.5 md:gap-3 xl:gap-4 px-2.5 md:px-3 xl:px-4 py-1.5 landscape:py-1 md:py-1.5 xl:py-3 rounded-lg transition-colors whitespace-nowrap text-sm xl:text-[18px] font-medium xl:font-semibold text-foreground hover:bg-accent dark:text-white dark:hover:text-white dark:hover:bg-white/10"
                >
                  <Layers className="size-4 xl:size-[22px] shrink-0 text-amber-500 dark:text-amber-400" />
                  <span className="leading-normal flex-1">Märkte Heatmap</span>
                  <ArrowUpRight className="size-4 shrink-0 opacity-60" />
                </a>
                <NavItem to="/exchange-rates" icon={ArrowLeftRight} label="Finanz Rechner" onClick={closeSidebarOnMobile} />
              </nav>

              {/* Unterer Sidebar-Bereich: Auftragsbuch + Kursalarme + Termin-Warnmelder über Einstellungen */}
              <div className="px-2.5 xl:px-3.5 pt-2 shrink-0">
                <div className="mb-2.5 xl:mb-3">
                  <OrderBookSidebarWidget onNavigate={closeSidebarOnMobile} />
                </div>
                <div className="mb-2.5 xl:mb-3">
                  <PriceAlertWidget onNavigate={closeSidebarOnMobile} />
                </div>
                <div className="mb-3 xl:mb-4">
                  <EventAlertWidget onNavigate={closeSidebarOnMobile} />
                </div>
                <div className="mb-2 xl:mb-3">
                  <NavItem to="/settings" icon={SettingsIcon} label="Einstellungen" onClick={closeSidebarOnMobile} />
                </div>
              </div>

              {/* Footer with Dark Mode Toggle */}
              <div className="p-2 xl:p-3 landscape:py-1 border-t border-border mt-auto shrink-0 pb-[max(env(safe-area-inset-bottom),0.5rem)]">
                <button
                  onClick={toggleDarkMode}
                  className="flex items-center gap-2.5 md:gap-3 xl:gap-4 text-sm xl:text-[18px] font-medium text-foreground hover:bg-accent/60 dark:text-white dark:hover:text-white dark:hover:bg-white/10 transition-colors w-full px-2.5 md:px-3 xl:px-4 py-1.5 landscape:py-1 md:py-1.5 xl:py-3 rounded-lg"
                >
                  {isDarkMode ? <Sun className="size-4 xl:size-[22px] shrink-0" /> : <Moon className="size-4 xl:size-[22px] shrink-0" />}
                  <span>{isDarkMode ? "Light Mode" : "Dark Mode"}</span>
                </button>
              </div>
            </aside>

            {/* Main Content */}
            <main
              className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden bg-background transition-all duration-300 flex flex-col app-main-landscape-safe"
              style={{
                paddingLeft: 'max(env(safe-area-inset-left, 0px), 0.75rem)',
                paddingRight: 'max(env(safe-area-inset-right, 0px), 0.75rem)',
                paddingBottom: 'env(safe-area-inset-bottom, 0px)'
              }}
            >
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/portfolio" element={<Portfolio />} />
                <Route path="/watchlist" element={<Watchlist />} />
                <Route path="/calculator" element={<DividendCalculator />} />
                <Route path="/fair-value" element={<FairValueCalculator />} />
                <Route path="/dividends" element={<DividendPlanner />} />
                <Route path="/dividends/add" element={<EditDividendPage />} />
                <Route path="/dividends/edit/:stockId" element={<EditDividendPage />} />
                <Route path="/stock/:id" element={<StockDetail />} />
                <Route path="/mortgage" element={<MortgageCalculator />} />
                <Route path="/seasonality" element={<SeasonalityPage />} />
                <Route path="/seasonality/:symbol" element={<SeasonalityPage />} />
                <Route path="/market-overview" element={<MarketOverviewPage />} />
                <Route path="/exchange-rates" element={<ExchangeRates />} />
                <Route path="/settings" element={<Settings />} />
              </Routes>
            </main>

            <CloudSyncModal
              isOpen={isCloudSyncOpen}
              onClose={() => setIsCloudSyncOpen(false)}
              onOpenSettings={() => {
                navigate('/settings');
                closeSidebarOnMobile();
              }}
            />
          </div>
        </div>
      </PortfolioProvider>
    </ExchangeRateProvider >
  );
}

export default App;
