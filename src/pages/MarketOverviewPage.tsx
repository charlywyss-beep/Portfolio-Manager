import { LandscapeBackButton } from '../components/LandscapeBackButton';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { 
    Globe, 
    RefreshCw, 
    Edit3, 
    Check, 
    Plus, 
    X, 
    RotateCcw, 
    TrendingUp, 
    TrendingDown,
    Wallet,
    ArrowUpDown,
    GripVertical,
    Zap,
    ChevronDown,
    ChevronUp,
    Layers,
    ArrowUpRight
} from 'lucide-react';
import { usePortfolio } from '../context/PortfolioContext';
import { usePortfolioData } from '../hooks/usePortfolioData';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { convertToCHF } from '../utils/currency';
import { estimateMarketState, isAnyStockMarketActiveToday } from '../utils/market';
import { isLikelyEtf } from '../utils/stockMetadata';
import { cn } from '../utils';
import { PerformanceDetailsModal } from '../components/PerformanceDetailsModal';
import { InfoHelp } from '../components/InfoHelp';
import { PreciousMetalsAmpelCard } from '../components/PreciousMetalsAmpelCard';
import { fetchStockQuotes, fetchStockHistory } from '../services/yahoo-finance';

interface CommodityWeeklySeries {
    points: number[];
    startPrice: number;
    endPrice: number;
    updatedAt: string;
}

const COMMODITY_RADAR_SYMBOLS = ['GC=F', 'SI=F', 'PAXG-USD', 'BZ=F', 'CHF=X'] as const;

function downsampleSeries(values: number[], maxPoints = 44): number[] {
    if (values.length <= maxPoints) return values;
    const result: number[] = [];
    const step = (values.length - 1) / (maxPoints - 1);
    for (let i = 0; i < maxPoints; i++) {
        const idx = Math.round(i * step);
        result.push(values[Math.min(values.length - 1, idx)]);
    }
    return result;
}

function WeeklySparkline({
    points,
    isPositive,
    gradId
}: {
    points: number[];
    isPositive: boolean;
    gradId: string;
}) {
    if (!points || points.length < 2) {
        return <div className="w-[92px] sm:w-[104px] h-9 shrink-0" />;
    }
    const width = 104;
    const height = 36;
    const padX = 2;
    const padY = 4;
    const minVal = Math.min(...points);
    const maxVal = Math.max(...points);
    const range = maxVal - minVal || Math.max(Math.abs(maxVal) * 0.01, 0.0001);

    const coords = points.map((val, idx) => {
        const x = padX + (idx / (points.length - 1)) * (width - padX * 2);
        const y = padY + (1 - (val - minVal) / range) * (height - padY * 2);
        return { x, y };
    });

    const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(height - padY).toFixed(1)} L${coords[0].x.toFixed(1)},${(height - padY).toFixed(1)} Z`;
    const baseY = coords[0].y;
    const last = coords[coords.length - 1];
    const strokeColor = isPositive ? '#10b981' : '#f43f5e';

    return (
        <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-[92px] sm:w-[104px] h-9 shrink-0 overflow-visible"
            aria-hidden="true"
        >
            <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
                    <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
                </linearGradient>
            </defs>
            <line
                x1={padX}
                y1={baseY}
                x2={width - padX}
                y2={baseY}
                stroke="currentColor"
                strokeOpacity="0.28"
                strokeDasharray="2 2"
                strokeWidth="1"
            />
            <path d={areaPath} fill={`url(#${gradId})`} />
            <path
                d={linePath}
                fill="none"
                stroke={strokeColor}
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <circle cx={last.x} cy={last.y} r="2.3" fill={strokeColor} />
        </svg>
    );
}

export interface MarketItem {
    id: string;
    symbol: string;
    name: string;
    category: 'indices' | 'commodities' | 'forex' | 'stocks' | 'crypto' | 'asia' | 'portfolio';
    decimals?: number;
    currency?: string;
}

export interface MarketQuoteData {
    price: number;
    previousClose: number;
    changePercent: number;
    changeAmount: number;
    currency?: string;
    high?: number;
    low?: number;
    lastUpdated?: string;
}

export type SortOption = 'default' | 'name-asc' | 'name-desc' | 'gain-desc' | 'gain-asc' | 'type-stocks' | 'type-etfs' | 'value-desc' | 'open-first';

export const DEFAULT_MARKET_ITEMS: MarketItem[] = [
    { id: '1', symbol: 'ZURN.SW', name: 'Zurich Insurance', category: 'stocks', decimals: 2 },
    { id: '2', symbol: 'R6C0.DE', name: 'Shell', category: 'stocks', decimals: 2 },
    { id: '3', symbol: 'VWCE.DE', name: 'Vanguard FTSE All-World', category: 'stocks', decimals: 2 },
    { id: '4', symbol: '^SSMI', name: 'Swiss Market Index', category: 'indices', decimals: 2 },
    { id: 'idx-dax', symbol: '^GDAXI', name: 'DAX (Deutschland)', category: 'indices', decimals: 2 },
    { id: 'idx-ftse', symbol: '^FTSE', name: 'FTSE 100 (London)', category: 'indices', decimals: 2 },
    { id: '5', symbol: 'SREN.SW', name: 'Swiss Re', category: 'stocks', decimals: 2 },
    { id: 'idx-spx', symbol: '^GSPC', name: 'S&P 500 Index', category: 'indices', decimals: 2 },
    { id: 'idx-dji', symbol: '^DJI', name: 'Dow Jones Industrial', category: 'indices', decimals: 2 },
    { id: 'fut-nq', symbol: 'NQ=F', name: 'Nasdaq 100 Future', category: 'indices', decimals: 2 },
    { id: 'fut-es', symbol: 'ES=F', name: 'S&P 500 Future', category: 'indices', decimals: 2 },
    { id: '6', symbol: '^NDX', name: 'Nasdaq-100 Index', category: 'indices', decimals: 2 },
    { id: 'asia-1', symbol: '^N225', name: 'Nikkei 225 (Japan)', category: 'indices', decimals: 2 },
    { id: 'asia-2', symbol: '^HSI', name: 'Hang Seng (Hongkong)', category: 'indices', decimals: 2 },
    { id: 'asia-3', symbol: '000001.SS', name: 'Shanghai Composite', category: 'indices', decimals: 2 },
    { id: 'asia-allworld', symbol: '2559.T', name: 'All-World Tokio · MSCI ACWI', category: 'indices', decimals: 0 },
    { id: '8', symbol: 'GC=F', name: 'Goldpreis (Spot)', category: 'commodities', decimals: 2 },
    { id: '9', symbol: 'SI=F', name: 'Silberpreis (Spot)', category: 'commodities', decimals: 2 },
    { id: 'cmd-hg', symbol: 'HG=F', name: 'Kupfer (Copper)', category: 'commodities', decimals: 2 },
    { id: 'cmd-ng', symbol: 'NG=F', name: 'Erdgas (Natural Gas)', category: 'commodities', decimals: 2 },
    { id: '7', symbol: 'BZ=F', name: 'L&S Brent Oil', category: 'commodities', decimals: 2 },
    { id: 'cmd-cl', symbol: 'CL=F', name: 'WTI Crude Oil', category: 'commodities', decimals: 2 },
    { id: '10', symbol: 'CHFGBP=X', name: 'CHF/GBP', category: 'forex', decimals: 4 },
    { id: '11', symbol: 'CHFEUR=X', name: 'CHF/EUR', category: 'forex', decimals: 4 },
    { id: '12', symbol: 'CHFUSD=X', name: 'CHF/USD', category: 'forex', decimals: 4 },
    { id: '13', symbol: 'BTC-CHF', name: 'Bitcoin (CHF)', category: 'crypto', decimals: 0 },
    { id: '14', symbol: 'ETH-CHF', name: 'Ethereum (CHF)', category: 'crypto', decimals: 2 },
    { id: '15', symbol: 'GBPCHF=X', name: 'GBP/CHF', category: 'forex', decimals: 4 },
];

// Fallback baseline prices for offline / GitHub Pages cold start
const DEFAULT_FALLBACK_QUOTES: Record<string, MarketQuoteData> = {
    'BATS.L': { price: 43.87, previousClose: 44.19, changePercent: -0.72, changeAmount: -0.32, currency: 'GBP' },
    'ZURN.SW': { price: 664.20, previousClose: 655.40, changePercent: 1.34, changeAmount: 8.80, currency: 'CHF' },
    'R6C0.DE': { price: 46.85, previousClose: 47.41, changePercent: -1.18, changeAmount: -0.56, currency: 'EUR' },
    'VWCE.DE': { price: 170.88, previousClose: 170.44, changePercent: 0.26, changeAmount: 0.44, currency: 'EUR' },
    '^SSMI': { price: 14368.78, previousClose: 14391.77, changePercent: -0.16, changeAmount: -22.99, currency: 'CHF' },
    'SREN.SW': { price: 161.60, previousClose: 160.30, changePercent: 0.81, changeAmount: 1.30, currency: 'CHF' },
    'NQ=F': { price: 21540.50, previousClose: 21420.00, changePercent: 0.56, changeAmount: 120.50, currency: 'USD' },
    'ES=F': { price: 5985.25, previousClose: 5962.50, changePercent: 0.38, changeAmount: 22.75, currency: 'USD' },
    'YM=F': { price: 43620.00, previousClose: 43510.00, changePercent: 0.25, changeAmount: 110.00, currency: 'USD' },
    '^NDX': { price: 29529.34, previousClose: 29187.84, changePercent: 1.17, changeAmount: 341.50, currency: 'USD' },
    '^GSPC': { price: 5864.67, previousClose: 5851.20, changePercent: 0.23, changeAmount: 13.47, currency: 'USD' },
    '^DJI': { price: 42863.86, previousClose: 42740.40, changePercent: 0.29, changeAmount: 123.46, currency: 'USD' },
    '^GDAXI': { price: 19460.10, previousClose: 19410.20, changePercent: 0.26, changeAmount: 49.90, currency: 'EUR' },
    '^FTSE': { price: 8245.50, previousClose: 8228.30, changePercent: 0.21, changeAmount: 17.20, currency: 'GBP' },
    '^N225': { price: 39180.30, previousClose: 38950.00, changePercent: 0.59, changeAmount: 230.30, currency: 'JPY' },
    '^HSI': { price: 20630.50, previousClose: 20490.20, changePercent: 0.68, changeAmount: 140.30, currency: 'HKD' },
    '000001.SS': { price: 3368.80, previousClose: 3350.10, changePercent: 0.56, changeAmount: 18.70, currency: 'CNY' },
    '000300.SS': { price: 3980.50, previousClose: 3960.20, changePercent: 0.51, changeAmount: 20.30, currency: 'CNY' },
    '^KS11': { price: 2610.40, previousClose: 2605.10, changePercent: 0.20, changeAmount: 5.30, currency: 'KRW' },
    '^TWII': { price: 23250.60, previousClose: 23110.00, changePercent: 0.61, changeAmount: 140.60, currency: 'TWD' },
    '^NSEI': { price: 24860.20, previousClose: 24820.00, changePercent: 0.16, changeAmount: 40.20, currency: 'INR' },
    '^AXJO': { price: 8280.40, previousClose: 8250.00, changePercent: 0.37, changeAmount: 30.40, currency: 'AUD' },
    'BZ=F': { price: 83.04, previousClose: 90.18, changePercent: -7.92, changeAmount: -7.14, currency: 'USD' },
    'GC=F': { price: 3743.70, previousClose: 3745.80, changePercent: -0.06, changeAmount: -2.10, currency: 'USD' },
    'SI=F': { price: 43.68, previousClose: 43.90, changePercent: -0.50, changeAmount: -0.22, currency: 'USD' },
    'PAXG-USD': { price: 3745.00, previousClose: 3745.00, changePercent: 0, changeAmount: 0, currency: 'USD' },
    'CL=F': { price: 77.20, previousClose: 81.91, changePercent: -5.75, changeAmount: -4.71, currency: 'USD' },
    'NG=F': { price: 3.97, previousClose: 3.97, changePercent: -0.08, changeAmount: 0, currency: 'USD' },
    'HG=F': { price: 5.46, previousClose: 5.47, changePercent: -0.20, changeAmount: -0.01, currency: 'USD' },
    'CHF=X': { price: 0.8580, previousClose: 0.8580, changePercent: 0, changeAmount: 0, currency: 'CHF' },
    'USDCHF=X': { price: 0.8580, previousClose: 0.8580, changePercent: 0, changeAmount: 0, currency: 'CHF' },
    'CHFGBP=X': { price: 0.9088, previousClose: 0.9081, changePercent: 0.08, changeAmount: 0.0007, currency: 'GBP' },
    'GBPCHF=X': { price: 1.1003, previousClose: 1.0994, changePercent: 0.08, changeAmount: 0.0009, currency: 'CHF' },
    'CHFEUR=X': { price: 1.0789, previousClose: 1.0779, changePercent: 0.09, changeAmount: 0.0010, currency: 'EUR' },
    'CHFUSD=X': { price: 1.2119, previousClose: 1.2088, changePercent: 0.26, changeAmount: 0.0031, currency: 'USD' },
    'BTC-CHF': { price: 68150, previousClose: 67700, changePercent: 0.65, changeAmount: 450, currency: 'CHF' },
    'ETH-CHF': { price: 2018, previousClose: 1985, changePercent: 1.67, changeAmount: 33, currency: 'CHF' }
};

export const PRESET_OPTIONS: Omit<MarketItem, 'id'>[] = [
    // US & globale Futures (Nacht- & Wochenend-Handel)
    { symbol: 'NQ=F', name: 'Nasdaq 100 Future (E-mini)', category: 'indices', decimals: 2 },
    { symbol: 'ES=F', name: 'S&P 500 Future (E-mini)', category: 'indices', decimals: 2 },
    { symbol: 'YM=F', name: 'Dow Jones Future (E-mini)', category: 'indices', decimals: 2 },
    { symbol: 'RTY=F', name: 'Russell 2000 Future', category: 'indices', decimals: 2 },
    // Asiatische Indizes (Morgen-Check)
    { symbol: '^N225', name: 'Nikkei 225 (Japan)', category: 'asia', decimals: 2 },
    { symbol: '^HSI', name: 'Hang Seng (Hongkong)', category: 'asia', decimals: 2 },
    { symbol: '2559.T', name: 'All-World ETF Tokio · MSCI ACWI', category: 'asia', decimals: 0 },
    { symbol: '000001.SS', name: 'Shanghai Composite (China)', category: 'asia', decimals: 2 },
    { symbol: '000300.SS', name: 'CSI 300 (China)', category: 'asia', decimals: 2 },
    { symbol: '^KS11', name: 'Kospi (Südkorea)', category: 'asia', decimals: 2 },
    { symbol: '^TWII', name: 'Taiwan Weighted (Taiex)', category: 'asia', decimals: 2 },
    { symbol: '^NSEI', name: 'Nifty 50 (Indien)', category: 'asia', decimals: 2 },
    { symbol: '^AXJO', name: 'ASX 200 (Australien)', category: 'asia', decimals: 2 },
    // Indizes (Westen)
    { symbol: '^SSMI', name: 'Swiss Market Index (SMI)', category: 'indices', decimals: 2 },
    { symbol: '^GDAXI', name: 'DAX (Deutschland)', category: 'indices', decimals: 2 },
    { symbol: '^FTSE', name: 'FTSE 100 (London / UK)', category: 'indices', decimals: 2 },
    { symbol: '^NDX', name: 'Nasdaq-100 Index', category: 'indices', decimals: 2 },
    { symbol: '^GSPC', name: 'S&P 500 Index', category: 'indices', decimals: 2 },
    { symbol: '^DJI', name: 'Dow Jones Industrial', category: 'indices', decimals: 2 },
    { symbol: '^STOXX50E', name: 'Euro Stoxx 50', category: 'indices', decimals: 2 },
    // Rohstoffe & Edelmetall-Minen
    { symbol: 'GC=F', name: 'Goldpreis (Spot)', category: 'commodities', decimals: 2 },
    { symbol: 'SI=F', name: 'Silberpreis (Spot)', category: 'commodities', decimals: 2 },
    { symbol: 'BZ=F', name: 'L&S Brent Oil', category: 'commodities', decimals: 2 },
    { symbol: 'CL=F', name: 'WTI Crude Oil', category: 'commodities', decimals: 2 },
    { symbol: 'HG=F', name: 'Kupfer (Copper)', category: 'commodities', decimals: 2 },
    { symbol: 'NG=F', name: 'Erdgas (Natural Gas)', category: 'commodities', decimals: 2 },
    { symbol: 'PL=F', name: 'Platin', category: 'commodities', decimals: 2 },
    { symbol: 'GDX', name: 'VanEck Gold Miners ETF', category: 'stocks', decimals: 2 },
    { symbol: 'GDXJ', name: 'VanEck Junior Gold Miners ETF', category: 'stocks', decimals: 2 },
    { symbol: 'SIL', name: 'Global X Silver Miners ETF', category: 'stocks', decimals: 2 },
    { symbol: 'SILJ', name: 'Amplify Junior Silver Miners ETF', category: 'stocks', decimals: 2 },
    { symbol: 'DX-Y.NYB', name: 'US-Dollar-Index DXY', category: 'forex', decimals: 2 },
    { symbol: '^TNX', name: 'US 10J Staatsanleihen Rendite', category: 'indices', decimals: 2 },
    // Währungen
    { symbol: 'GBPCHF=X', name: 'GBP/CHF', category: 'forex', decimals: 4 },
    { symbol: 'CHFEUR=X', name: 'CHF/EUR', category: 'forex', decimals: 4 },
    { symbol: 'CHFUSD=X', name: 'CHF/USD', category: 'forex', decimals: 4 },
    { symbol: 'CHFGBP=X', name: 'CHF/GBP', category: 'forex', decimals: 4 },
    { symbol: 'EURCHF=X', name: 'EUR/CHF', category: 'forex', decimals: 4 },
    { symbol: 'USDCHF=X', name: 'USD/CHF', category: 'forex', decimals: 4 },
    { symbol: 'EURUSD=X', name: 'EUR/USD', category: 'forex', decimals: 4 },
    { symbol: 'GBPUSD=X', name: 'GBP/USD', category: 'forex', decimals: 4 },
    // Krypto
    { symbol: 'BTC-CHF', name: 'Bitcoin (CHF)', category: 'crypto', decimals: 0 },
    { symbol: 'ETH-CHF', name: 'Ethereum (CHF)', category: 'crypto', decimals: 2 },
    { symbol: 'BTC-USD', name: 'Bitcoin (USD)', category: 'crypto', decimals: 0 },
    { symbol: 'ETH-USD', name: 'Ethereum (USD)', category: 'crypto', decimals: 2 },
    { symbol: 'SOL-USD', name: 'Solana (USD)', category: 'crypto', decimals: 2 },
];

export function MarketOverviewPage() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { stocks, positions } = usePortfolio();
    const { totals, positions: dataPositions } = usePortfolioData();
    const { rates } = useExchangeRates();
    const [showPerformanceDetails, setShowPerformanceDetails] = useState(false);

    useEffect(() => {
        if (searchParams.get('openPerformance') === 'true') {
            setShowPerformanceDetails(true);
            const next = new URLSearchParams(searchParams);
            next.delete('openPerformance');
            setSearchParams(next, { replace: true });
        }
    }, [searchParams, setSearchParams]);

    const portfolioDailyGain = totals.dailyGain || 0;
    const portfolioDailyGainPercent = totals.dailyGainPercent || 0;
    const isPortfolioPositive = portfolioDailyGain >= 0;

    const stockItems = useMemo(() => {
        return (positions || [])
            .map(p => stocks.find(st => st.id === p.stockId))
            .filter((s): s is NonNullable<typeof s> => !!s)
            .map(s => ({ symbol: s.symbol, currency: s.currency }));
    }, [positions, stocks]);

    const isAnyActiveToday = useMemo(() => {
        return isAnyStockMarketActiveToday(stockItems);
    }, [stockItems]);

    const isAnyMarketOpen = useMemo(() => {
        return (positions || []).some(p => {
            const s = stocks.find(st => st.id === p.stockId);
            return s && estimateMarketState(s.symbol, s.currency) === 'REGULAR';
        });
    }, [positions, stocks]);

    const performanceDateLabel = useMemo(() => {
        const validTimestamps = (positions || [])
            .map(p => {
                const s = stocks.find(st => st.id === p.stockId);
                return s?.lastQuoteDate ? new Date(s.lastQuoteDate).getTime() : 0;
            })
            .filter(t => t > 0);
        const latestTimestamp = validTimestamps.length > 0 ? Math.max(...validTimestamps) : 0;
        const effectiveDate = (!isAnyActiveToday && latestTimestamp > 0)
            ? new Date(latestTimestamp)
            : new Date();
        const shortDateLabel = effectiveDate.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' });
        return {
            short: isAnyActiveToday
                ? (isAnyMarketOpen ? `Live ${shortDateLabel}` : `vom ${shortDateLabel}`)
                : `vom ${shortDateLabel}`,
            full: isAnyActiveToday
                ? (isAnyMarketOpen ? `Live (${shortDateLabel})` : `Schlusskurse vom ${shortDateLabel}`)
                : `Schlusskurse vom ${shortDateLabel}`
        };
    }, [positions, stocks, isAnyActiveToday, isAnyMarketOpen]);

    // Tab types
    const VALID_TABS = useMemo(() => ['all', 'portfolio', 'indices', 'commodities', 'ampel', 'forex', 'stocks', 'crypto'] as const, []);
    type TabType = typeof VALID_TABS[number];

    // Extract all owned stocks and ETFs from the portfolio holdings
    const portfolioStocks = useMemo(() => {
        const ownedMap = new Map<string, typeof stocks[0] & { shares: number; totalCost: number }>();
        (positions || []).forEach(pos => {
            if (pos.shares > 0) {
                const stock = stocks.find(s => s.id === pos.stockId);
                if (stock) {
                    const key = stock.symbol.toUpperCase();
                    const existing = ownedMap.get(key);
                    if (existing) {
                        existing.shares += pos.shares;
                        existing.totalCost += pos.shares * (pos.buyPriceAvg || 0);
                    } else {
                        ownedMap.set(key, {
                            ...stock,
                            shares: pos.shares,
                            totalCost: pos.shares * (pos.buyPriceAvg || 0)
                        });
                    }
                }
            }
        });
        return Array.from(ownedMap.values());
    }, [positions, stocks]);

    // Convert owned stocks/ETFs into MarketItems for the Bestand tile set
    const portfolioMarketItems = useMemo<MarketItem[]>(() => {
        return portfolioStocks.map(stock => ({
            id: `portfolio-${stock.id || stock.symbol}`,
            symbol: stock.symbol,
            name: stock.name,
            category: 'stocks',
            decimals: 2,
            currency: stock.currency
        }));
    }, [portfolioStocks]);

    // Read initial tab from URL param or sessionStorage so returning from detail keeps the exact tab
    const [activeFilter, setActiveFilter] = useState<TabType>(() => {
        const urlTab = searchParams.get('tab') as TabType | null;
        if (urlTab && VALID_TABS.includes(urlTab)) return urlTab;
        try {
            const saved = sessionStorage.getItem('portfolio_market_overview_tab') as TabType | null;
            if (saved && VALID_TABS.includes(saved)) return saved;
        } catch {
            // ignore
        }
        return 'all';
    });

    const handleTabChange = useCallback((newTab: TabType) => {
        setActiveFilter(newTab);
        try {
            sessionStorage.setItem('portfolio_market_overview_tab', newTab);
            setSearchParams(newTab !== 'all' ? { tab: newTab } : {}, { replace: true });
        } catch {
            // ignore
        }
    }, [setSearchParams]);

    // Keep activeFilter in sync if URL search param changes (e.g. browser back/forward)
    useEffect(() => {
        const urlTab = searchParams.get('tab') as TabType | null;
        if (urlTab && VALID_TABS.includes(urlTab)) {
            if (urlTab !== activeFilter) setActiveFilter(urlTab);
        } else if (!urlTab && activeFilter !== 'all') {
            const saved = sessionStorage.getItem('portfolio_market_overview_tab') as TabType | null;
            if (saved && VALID_TABS.includes(saved) && saved !== activeFilter) {
                setActiveFilter(saved);
            }
        }
    }, [searchParams, activeFilter, VALID_TABS]);

    // Helper to enforce the true category of any symbol (prevents stocks like TotalEnergies from ending up in indices/commodities)
    const resolveCanonicalCategory = useCallback((symbol: string, currentCategory?: MarketItem['category']): MarketItem['category'] => {
        const sym = (symbol || '').trim().toUpperCase();
        if (['GC=F', 'SI=F', 'BZ=F', 'CL=F', 'HG=F', 'NG=F', 'PL=F', 'PA=F'].includes(sym)) {
            return 'commodities';
        }
        if (sym.startsWith('^') || ['NQ=F', 'ES=F', 'YM=F', 'RTY=F', '000001.SS', '000300.SS', '2559.T'].includes(sym)) {
            return 'indices';
        }
        if (sym === 'DX-Y.NYB' || sym.endsWith('=X')) {
            return 'forex';
        }
        if (sym.startsWith('BTC-') || sym.startsWith('ETH-') || sym.startsWith('SOL-') || sym === 'BTC' || sym === 'ETH' || sym === 'SOL') {
            return 'crypto';
        }
        // Any stock/ETF in portfolio or general equities belongs in 'stocks'
        if (!currentCategory || currentCategory === 'indices' || currentCategory === 'asia' || currentCategory === 'commodities' || currentCategory === 'portfolio') {
            return 'stocks';
        }
        return currentCategory;
    }, []);

    const sanitizeMarketItems = useCallback((rawList: MarketItem[], ownedItems: MarketItem[]): MarketItem[] => {
        const ownedById = new Map(ownedItems.map(p => [p.id, p]));
        const ownedSymbols = new Set(ownedItems.map(p => p.symbol.toUpperCase()));
        const ownedNames = new Map(ownedItems.map(p => [p.name.trim().toLowerCase(), p.symbol.toUpperCase()]));

        const cleaned: MarketItem[] = [];
        const seenSymbols = new Set<string>();
        const seenIds = new Set<string>();

        rawList.forEach((it, idx) => {
            if (!it || !it.symbol) return;
            let updated: MarketItem = { ...it };

            // If this item tracks a portfolio position by id, sync its latest symbol/name/currency
            if (updated.id && updated.id.startsWith('portfolio-')) {
                const currentOwned = ownedById.get(updated.id);
                if (currentOwned) {
                    updated.symbol = currentOwned.symbol;
                    updated.name = currentOwned.name;
                    updated.currency = currentOwned.currency;
                    updated.category = 'stocks';
                } else if (seenIds.has(updated.id)) {
                    // Stale duplicate portfolio-... entry from a previous symbol rename (e.g. TotalEnergies TTE -> TTE.PA)
                    return;
                }
            }

            updated.symbol = updated.symbol.trim();
            updated.name = (updated.name || updated.symbol).trim();
            updated.category = resolveCanonicalCategory(updated.symbol, updated.category);

            // Write out full names if previously truncated with "..."
            if (updated.symbol === '^SSMI' && (updated.name === 'Swiss Market In...' || updated.name.startsWith('Swiss Market In'))) {
                updated.name = 'Swiss Market Index';
            }
            if (updated.symbol === '^NDX' && (updated.name === 'Nasdaq-100 Ind...' || updated.name.startsWith('Nasdaq-100 Ind'))) {
                updated.name = 'Nasdaq-100 Index';
            }
            if (updated.symbol === '^DJI' && (updated.name === 'Dow Jones Ind...' || updated.name.startsWith('Dow Jones Ind'))) {
                updated.name = 'Dow Jones Industrial';
            }
            if (updated.symbol === 'ZURN.SW' && updated.name === 'ZURICH INSURA...') {
                updated.name = 'Zurich Insurance';
            }
            if (updated.symbol === 'VWCE.DE' && updated.name === 'Vanguard FTSE...') {
                updated.name = 'Vanguard FTSE All-World';
            }

            const symUpper = updated.symbol.toUpperCase();
            const nameLower = updated.name.toLowerCase();

            // Drop stale duplicate stock tickers of an already-owned company (e.g. old TTE / TOTB.DE when user owns TTE.PA TotalEnergies)
            if (updated.category === 'stocks' && !ownedSymbols.has(symUpper)) {
                const ownedSymForSameName = ownedNames.get(nameLower);
                if (ownedSymForSameName && ownedSymForSameName !== symUpper) {
                    return;
                }
                if ((nameLower.includes('totalenergies') || nameLower.includes('total energies') || ['TTE', 'TOTB.DE', 'TOTBD.XD'].includes(symUpper)) && ownedNames.has('totalenergies')) {
                    return;
                }
            }

            // Deduplicate by symbol
            if (seenSymbols.has(symUpper)) {
                return;
            }
            seenSymbols.add(symUpper);

            // Guarantee 100% unique ID so React never keeps zombie DOM nodes on tab switch
            if (!updated.id || seenIds.has(updated.id)) {
                updated.id = `item-${symUpper}-${idx}`;
            }
            seenIds.add(updated.id);

            cleaned.push(updated);
        });

        return cleaned;
    }, [resolveCanonicalCategory]);

    // Stored items
    const [items, setItems] = useState<MarketItem[]>(() => {
        try {
            const raw = localStorage.getItem('portfolio_market_overview_items');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    let migrated = sanitizeMarketItems(parsed, portfolioMarketItems);
                    const hasN225 = migrated.some((it: MarketItem) => it.symbol === '^N225');
                    const hasHSI = migrated.some((it: MarketItem) => it.symbol === '^HSI');
                    const hasSSE = migrated.some((it: MarketItem) => it.symbol === '000001.SS');
                    const hasDAX = migrated.some((it: MarketItem) => it.symbol === '^GDAXI');
                    const hasFTSE = migrated.some((it: MarketItem) => it.symbol === '^FTSE');
                    const hasNQ = migrated.some((it: MarketItem) => it.symbol === 'NQ=F');
                    const hasES = migrated.some((it: MarketItem) => it.symbol === 'ES=F');
                    const hasTokyoAllWorld = migrated.some((it: MarketItem) => it.symbol === '2559.T');
                    const toAdd: MarketItem[] = [];
                    if (!hasN225) toAdd.push({ id: 'asia-1', symbol: '^N225', name: 'Nikkei 225 (Japan)', category: 'indices', decimals: 2 });
                    if (!hasHSI) toAdd.push({ id: 'asia-2', symbol: '^HSI', name: 'Hang Seng (Hongkong)', category: 'indices', decimals: 2 });
                    if (!hasSSE) toAdd.push({ id: 'asia-3', symbol: '000001.SS', name: 'Shanghai Composite', category: 'indices', decimals: 2 });
                    if (!hasDAX) toAdd.push({ id: 'idx-dax', symbol: '^GDAXI', name: 'DAX (Deutschland)', category: 'indices', decimals: 2 });
                    if (!hasFTSE) toAdd.push({ id: 'idx-ftse', symbol: '^FTSE', name: 'FTSE 100 (London)', category: 'indices', decimals: 2 });
                    if (!hasNQ) toAdd.push({ id: 'fut-nq', symbol: 'NQ=F', name: 'Nasdaq 100 Future', category: 'indices', decimals: 2 });
                    if (!hasES) toAdd.push({ id: 'fut-es', symbol: 'ES=F', name: 'S&P 500 Future', category: 'indices', decimals: 2 });
                    if (!hasTokyoAllWorld) toAdd.push({ id: 'asia-allworld', symbol: '2559.T', name: 'All-World Tokio · MSCI ACWI', category: 'indices', decimals: 0 });
                    if (toAdd.length > 0) {
                        migrated = sanitizeMarketItems([...migrated, ...toAdd], portfolioMarketItems);
                    }

                    // One-time migration: arrange commodities in user's preferred 2-row layout:
                    // Row 1: Gold (GC=F) - Silber (SI=F) - Kupfer (HG=F)
                    // Row 2: Erdgas (NG=F) - Brent Oil (BZ=F) - WTI Oil (CL=F)
                    if (localStorage.getItem('portfolio_market_commodities_order_v1') !== 'true') {
                        const COMMODITY_ORDER: Record<string, number> = {
                            'GC=F': 1,
                            'SI=F': 2,
                            'HG=F': 3,
                            'NG=F': 4,
                            'BZ=F': 5,
                            'CL=F': 6,
                            'PL=F': 7
                        };
                        const commodityItems = migrated
                            .filter(it => it.category === 'commodities')
                            .sort((a, b) => (COMMODITY_ORDER[a.symbol.toUpperCase()] ?? 99) - (COMMODITY_ORDER[b.symbol.toUpperCase()] ?? 99));
                        let cmdIdx = 0;
                        migrated = migrated.map(it => {
                            if (it.category === 'commodities') {
                                return commodityItems[cmdIdx++];
                            }
                            return it;
                        });
                        localStorage.setItem('portfolio_market_commodities_order_v1', 'true');
                        localStorage.setItem('portfolio_market_overview_sort', 'default');
                    }

                    localStorage.setItem('portfolio_market_overview_items', JSON.stringify(migrated));
                    return migrated;
                }
            }
        } catch (e) {
            console.warn('Failed to load market items', e);
        }
        return DEFAULT_MARKET_ITEMS;
    });

    // Cached quotes (starts with localStorage, falls back to baseline, never empty!)
    const [quotes, setQuotes] = useState<Record<string, MarketQuoteData>>(() => {
        try {
            const raw = localStorage.getItem('portfolio_market_overview_quotes');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    return { ...DEFAULT_FALLBACK_QUOTES, ...parsed };
                }
            }
        } catch (e) {
            console.warn('Failed to load cached market quotes', e);
        }
        return DEFAULT_FALLBACK_QUOTES;
    });

    const [loading, setLoading] = useState(false);
    const [lastRefresh, setLastRefresh] = useState<Date | null>(() => new Date());
    const [isEditMode, setIsEditMode] = useState(false);
    const [sortBy, setSortBy] = useState<SortOption>(() => {
        try {
            const saved = localStorage.getItem('portfolio_market_overview_sort') as SortOption | null;
            if (saved && ['default', 'name-asc', 'name-desc', 'gain-desc', 'gain-asc', 'type-stocks', 'type-etfs', 'value-desc', 'open-first'].includes(saved)) {
                return saved;
            }
        } catch {}
        return 'default';
    });
    const [sortMenuOpen, setSortMenuOpen] = useState(false);
    const sortDropdownRef = useRef<HTMLDivElement | null>(null);

    const sortOptions: { value: SortOption; label: string }[] = [
        { value: 'default', label: 'Meine Anordnung' },
        { value: 'name-asc', label: 'Geöffnete zuerst · A → Z' },
        { value: 'name-desc', label: 'Name · Z → A' },
        { value: 'gain-desc', label: 'Höchster Gewinn %' },
        { value: 'gain-asc', label: 'Grösster Verlust %' },
        { value: 'type-stocks', label: 'Aktien zuerst' },
        { value: 'type-etfs', label: 'ETFs zuerst' },
        { value: 'value-desc', label: 'Höchster Depotwert' },
    ];

    useEffect(() => {
        if (!sortMenuOpen) return;
        const handlePointerDown = (event: MouseEvent | TouchEvent) => {
            if (sortDropdownRef.current && !sortDropdownRef.current.contains(event.target as Node)) {
                setSortMenuOpen(false);
            }
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setSortMenuOpen(false);
            }
        };
        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('touchstart', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('touchstart', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [sortMenuOpen]);

    // Drag and Drop & Click-to-Move state
    const [draggedId, setDraggedId] = useState<string | null>(null);
    const [dragOverId, setDragOverId] = useState<string | null>(null);
    const [selectedMoveId, setSelectedMoveId] = useState<string | null>(null);
    const draggedIdRef = useRef<string | null>(null);
    const touchDragRef = useRef<{ id: string; startX: number; startY: number; isDragging: boolean } | null>(null);

    // Reset move selection when exiting edit mode
    useEffect(() => {
        if (!isEditMode) {
            setSelectedMoveId(null);
            setDraggedId(null);
            setDragOverId(null);
            draggedIdRef.current = null;
        }
    }, [isEditMode]);

    // Add modal state
    const [showAddModal, setShowAddModal] = useState(false);
    const [searchSymbol, setSearchSymbol] = useState('');
    const [customName, setCustomName] = useState('');
    const [customCategory, setCustomCategory] = useState<MarketItem['category']>('stocks');

    // Save items to localStorage
    useEffect(() => {
        try {
            localStorage.setItem('portfolio_market_overview_items', JSON.stringify(items));
        } catch (e) {
            console.warn('Failed to save market items', e);
        }
    }, [items]);

    // Automatically synchronize any missing portfolio stocks into items and clean up stale/duplicate IDs
    useEffect(() => {
        setItems(prevItems => {
            const sanitized = sanitizeMarketItems(prevItems, portfolioMarketItems);
            const existingSymbols = new Set(sanitized.map(i => i.symbol.toUpperCase()));
            const existingIds = new Set(sanitized.map(i => i.id));
            const missing = portfolioMarketItems.filter(
                p => !existingSymbols.has(p.symbol.toUpperCase()) && !existingIds.has(p.id)
            );
            const updated = missing.length > 0 ? sanitizeMarketItems([...sanitized, ...missing], portfolioMarketItems) : sanitized;
            if (JSON.stringify(updated) === JSON.stringify(prevItems)) {
                return prevItems;
            }
            try {
                localStorage.setItem('portfolio_market_overview_items', JSON.stringify(updated));
            } catch {}
            return updated;
        });
    }, [portfolioMarketItems, sanitizeMarketItems]);

    // Save quotes to localStorage
    useEffect(() => {
        try {
            if (Object.keys(quotes).length > 0) {
                localStorage.setItem('portfolio_market_overview_quotes', JSON.stringify(quotes));
            }
        } catch (e) {
            console.warn('Failed to save market quotes', e);
        }
    }, [quotes]);

    // Radar collapse state
    const [isRadarCollapsed, setIsRadarCollapsed] = useState(() => {
        try {
            return localStorage.getItem('portfolio_radar_collapsed') === 'true';
        } catch {
            return false;
        }
    });

    const toggleRadarCollapsed = () => {
        setIsRadarCollapsed(prev => {
            const next = !prev;
            try { localStorage.setItem('portfolio_radar_collapsed', String(next)); } catch {}
            return next;
        });
    };

    // External manual refresh counter to also trigger Ampel & 1W Rohstoffe-Radar
    const [manualRefreshTick, setManualRefreshTick] = useState(0);

    // Commodity Radar collapse state
    const [isCommodityRadarCollapsed, setIsCommodityRadarCollapsed] = useState(() => {
        try {
            return localStorage.getItem('portfolio_commodity_radar_collapsed') === 'true';
        } catch {
            return false;
        }
    });

    const toggleCommodityRadarCollapsed = () => {
        setIsCommodityRadarCollapsed(prev => {
            const next = !prev;
            try { localStorage.setItem('portfolio_commodity_radar_collapsed', String(next)); } catch {}
            return next;
        });
    };

    // Radar market phase timing
    const marketPhase = useMemo(() => {
        const now = new Date();
        const day = now.getDay(); // 0 = Sun, 6 = Sat
        const hour = now.getHours();
        // Weekend before futures open (Saturday all day, Sunday until 23:59 MEZ)
        if (day === 6 || (day === 0 && hour < 24)) {
            return {
                status: 'weekend',
                label: 'Wochenende',
                hint: 'US-Futures öffnen So 24:00 MEZ',
                badgeClass: 'bg-amber-500/15 text-amber-500 border-amber-500/30'
            };
        }
        // Sunday night / Monday pre-market (up to 15:30 MEZ)
        if (day === 1 && (hour < 15 || (hour === 15 && now.getMinutes() < 30))) {
            return {
                status: 'early',
                label: 'Wochenstart aktiv',
                hint: 'Asien & US-Futures im Handel',
                badgeClass: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
            };
        }
        return {
            status: 'active',
            label: 'Terminhandel aktiv',
            hint: '23h US-Futures im Handel',
            badgeClass: 'bg-blue-500/15 text-blue-400 border-blue-500/30'
        };
    }, []);

    // Radar Quotes & Sentiment
    const nqQuote = quotes['NQ=F'] || DEFAULT_FALLBACK_QUOTES['NQ=F'];
    const esQuote = quotes['ES=F'] || DEFAULT_FALLBACK_QUOTES['ES=F'];
    const ymQuote = quotes['YM=F'] || DEFAULT_FALLBACK_QUOTES['YM=F'];
    const btcQuote = quotes['BTC-CHF'] || quotes['BTC-USD'] || DEFAULT_FALLBACK_QUOTES['BTC-CHF'];
    const goldQuote = quotes['GC=F'] || DEFAULT_FALLBACK_QUOTES['GC=F'];
    const silverQuote = quotes['SI=F'] || DEFAULT_FALLBACK_QUOTES['SI=F'];
    const paxgQuote = quotes['PAXG-USD'] || DEFAULT_FALLBACK_QUOTES['PAXG-USD'];
    const brentQuote = quotes['BZ=F'] || DEFAULT_FALLBACK_QUOTES['BZ=F'];
    const usdChfQuote = quotes['CHF=X'] || quotes['USDCHF=X'] || DEFAULT_FALLBACK_QUOTES['CHF=X'];

    const avgFuturesChange = useMemo(() => {
        const nqPct = nqQuote?.changePercent ?? 0;
        const esPct = esQuote?.changePercent ?? 0;
        return (nqPct + esPct) / 2;
    }, [nqQuote, esQuote]);

    // Commodity Radar 1W weekly series state (cached for instant render)
    const [commodityWeekly, setCommodityWeekly] = useState<Record<string, CommodityWeeklySeries>>(() => {
        try {
            const raw = localStorage.getItem('portfolio_commodity_radar_1w');
            if (raw) return JSON.parse(raw);
        } catch {
            // ignore cache parse errors
        }
        return {};
    });

    const fetchCommodityWeekly = useCallback(async () => {
        try {
            const entries = await Promise.all(
                COMMODITY_RADAR_SYMBOLS.map(async (sym) => {
                    try {
                        const history = await fetchStockHistory(sym, '1W');
                        const valid = (history?.data || [])
                            .map((pt) => pt?.value)
                            .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
                        if (valid.length >= 2) {
                            return [sym, {
                                points: downsampleSeries(valid, 44),
                                startPrice: valid[0],
                                endPrice: valid[valid.length - 1],
                                updatedAt: new Date().toISOString()
                            }] as const;
                        }
                    } catch {
                        // ignore single symbol failure
                    }
                    return null;
                })
            );
            const nextMap: Record<string, CommodityWeeklySeries> = {};
            for (const entry of entries) {
                if (entry) nextMap[entry[0]] = entry[1];
            }
            if (Object.keys(nextMap).length > 0) {
                setCommodityWeekly(prev => {
                    const merged = { ...prev, ...nextMap };
                    try {
                        localStorage.setItem('portfolio_commodity_radar_1w', JSON.stringify(merged));
                    } catch {
                        // ignore storage errors
                    }
                    return merged;
                });
            }
        } catch {
            // ignore batch errors
        }
    }, []);

    useEffect(() => {
        if (activeFilter !== 'commodities') return;
        fetchCommodityWeekly();
        const timer = setInterval(() => {
            fetchCommodityWeekly();
        }, 5 * 60 * 1000);
        return () => clearInterval(timer);
    }, [activeFilter, fetchCommodityWeekly]);

    const getCommodityWeeklyMetrics = useCallback((sym: string, fallbackQuote: MarketQuoteData | undefined) => {
        const series = commodityWeekly[sym];
        const livePrice = fallbackQuote?.price && fallbackQuote.price > 0
            ? fallbackQuote.price
            : (series?.endPrice || 0);
        if (series && series.startPrice > 0 && livePrice > 0) {
            const changeAmount = livePrice - series.startPrice;
            const changePercent = (changeAmount / series.startPrice) * 100;
            const sparkPoints = series.points.length >= 2
                ? [...series.points.slice(0, -1), livePrice]
                : series.points;
            return {
                price: livePrice,
                changeAmount,
                changePercent,
                points: sparkPoints,
                periodLabel: '1W'
            };
        }
        return {
            price: livePrice,
            changeAmount: fallbackQuote?.changeAmount ?? 0,
            changePercent: fallbackQuote?.changePercent ?? 0,
            points: [] as number[],
            periodLabel: sym === 'PAXG-USD' ? '24h' : '1W'
        };
    }, [commodityWeekly]);

    const goldWeekly = useMemo(() => getCommodityWeeklyMetrics('GC=F', goldQuote), [getCommodityWeeklyMetrics, goldQuote]);
    const silverWeekly = useMemo(() => getCommodityWeeklyMetrics('SI=F', silverQuote), [getCommodityWeeklyMetrics, silverQuote]);
    const paxgWeekly = useMemo(() => getCommodityWeeklyMetrics('PAXG-USD', paxgQuote), [getCommodityWeeklyMetrics, paxgQuote]);
    const brentWeekly = useMemo(() => getCommodityWeeklyMetrics('BZ=F', brentQuote), [getCommodityWeeklyMetrics, brentQuote]);
    const usdChfWeekly = useMemo(() => getCommodityWeeklyMetrics('CHF=X', usdChfQuote), [getCommodityWeeklyMetrics, usdChfQuote]);

    const avgMetalsChange = useMemo(() => {
        return (goldWeekly.changePercent + silverWeekly.changePercent) / 2;
    }, [goldWeekly.changePercent, silverWeekly.changePercent]);

    const commodityPhaseHint = useMemo(() => {
        if (marketPhase.status === 'weekend') {
            return '1W-Wochenverlauf · COMEX & NYMEX öffnen So 24:00 MEZ · Gold 24/7 PAXG handelt durchgehend';
        }
        if (marketPhase.status === 'early') {
            return '1W-Wochenverlauf · Asien & COMEX-Futures im Handel · vor SIX-Start 09:00 Uhr';
        }
        return '1W-Wochenverlauf · 23h Rohstoff-Futures & Devisen im Handel';
    }, [marketPhase.status]);

    // Keep quotes in ref to avoid infinite re-render loops in fetchQuotes
    const quotesRef = useRef(quotes);
    useEffect(() => {
        quotesRef.current = quotes;
    }, [quotes]);

    // Fetch live quotes for all symbols
    const fetchQuotes = useCallback(async () => {
        if (items.length === 0) return;
        setLoading(true);

        const newQuotes: Record<string, MarketQuoteData> = {};

        // 1. Instantly use any quotes from stocks in Portfolio / Watchlist
        if (stocks && stocks.length > 0) {
            stocks.forEach(matchedStock => {
                if (matchedStock && matchedStock.currentPrice > 0) {
                    let price = matchedStock.currentPrice;
                    let prev = matchedStock.previousClose || price;
                    let curr = matchedStock.currency;
                    if (curr === 'GBp' || (curr === 'GBP' && price > 200) || (matchedStock.symbol.toUpperCase().endsWith('.L') && price > 200)) {
                        curr = 'GBP';
                        if (price > 200) {
                            price = price / 100;
                            prev = prev / 100;
                        }
                    }
                    const changeAmount = price - prev;
                    const changePercent = prev > 0 ? (changeAmount / prev) * 100 : 0;
                    newQuotes[matchedStock.symbol] = {
                        price,
                        previousClose: prev,
                        changePercent,
                        changeAmount,
                        currency: curr,
                        lastUpdated: new Date().toISOString()
                    };
                }
            });
        }

        // 2. Fetch live CHF currencies directly via open.er-api.com (Works 100% on GitHub Pages without CORS block!)
        try {
            const res = await fetch('https://open.er-api.com/v6/latest/CHF');
            if (res.ok) {
                const json = await res.json();
                const rates = json.rates || {};
                const nowIso = new Date().toISOString();

                if (rates.GBP) {
                    const p = rates.GBP;
                    const prev = quotesRef.current['CHFGBP=X']?.previousClose || 0.9081;
                    newQuotes['CHFGBP=X'] = {
                        price: p,
                        previousClose: prev,
                        changePercent: prev > 0 ? ((p - prev) / prev) * 100 : 0.08,
                        changeAmount: p - prev,
                        currency: 'GBP',
                        lastUpdated: nowIso
                    };

                    // Live GBP/CHF rate (1 GBP in CHF)
                    const pGbpChf = Number((1 / p).toFixed(4));
                    const prevGbpChf = quotesRef.current['GBPCHF=X']?.previousClose || Number((1 / prev).toFixed(4));
                    const chgGbpChf = pGbpChf - prevGbpChf;
                    newQuotes['GBPCHF=X'] = {
                        price: pGbpChf,
                        previousClose: prevGbpChf,
                        changePercent: prevGbpChf > 0 ? (chgGbpChf / prevGbpChf) * 100 : -0.08,
                        changeAmount: chgGbpChf,
                        currency: 'CHF',
                        lastUpdated: nowIso
                    };
                }
                if (rates.EUR) {
                    const p = rates.EUR;
                    const prev = quotesRef.current['CHFEUR=X']?.previousClose || 1.0779;
                    newQuotes['CHFEUR=X'] = {
                        price: p,
                        previousClose: prev,
                        changePercent: prev > 0 ? ((p - prev) / prev) * 100 : 0.09,
                        changeAmount: p - prev,
                        currency: 'EUR',
                        lastUpdated: nowIso
                    };

                    // Live EUR/CHF rate (1 EUR in CHF)
                    const pEurChf = Number((1 / p).toFixed(4));
                    const prevEurChf = quotesRef.current['EURCHF=X']?.previousClose || Number((1 / prev).toFixed(4));
                    const chgEurChf = pEurChf - prevEurChf;
                    newQuotes['EURCHF=X'] = {
                        price: pEurChf,
                        previousClose: prevEurChf,
                        changePercent: prevEurChf > 0 ? (chgEurChf / prevEurChf) * 100 : -0.09,
                        changeAmount: chgEurChf,
                        currency: 'CHF',
                        lastUpdated: nowIso
                    };
                }
                if (rates.USD) {
                    const p = rates.USD;
                    const prev = quotesRef.current['CHFUSD=X']?.previousClose || 1.2088;
                    newQuotes['CHFUSD=X'] = {
                        price: p,
                        previousClose: prev,
                        changePercent: prev > 0 ? ((p - prev) / prev) * 100 : 0.26,
                        changeAmount: p - prev,
                        currency: 'USD',
                        lastUpdated: nowIso
                    };

                    // Live USD/CHF rate (1 USD in CHF)
                    const pUsdChf = Number((1 / p).toFixed(4));
                    const prevUsdChf = quotesRef.current['USDCHF=X']?.previousClose || Number((1 / prev).toFixed(4));
                    const chgUsdChf = pUsdChf - prevUsdChf;
                    newQuotes['USDCHF=X'] = {
                        price: pUsdChf,
                        previousClose: prevUsdChf,
                        changePercent: prevUsdChf > 0 ? (chgUsdChf / prevUsdChf) * 100 : -0.26,
                        changeAmount: chgUsdChf,
                        currency: 'CHF',
                        lastUpdated: nowIso
                    };
                }
            }
        } catch (e) {
            console.warn('Currency live fetch fallback skipped:', e);
        }

        // 2b. Fetch live Cryptos & 24/7 Pax Gold via CoinGecko public API (Supports CHF & USD natively without CORS block on GitHub Pages!)
        try {
            const shouldFetchCoinGecko = true;
            if (shouldFetchCoinGecko) {
                const cgRes = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana,pax-gold&vs_currencies=chf,usd&include_24hr_change=true');
                if (cgRes.ok) {
                    const cg = await cgRes.json();
                    const nowIso = new Date().toISOString();

                    if (cg['pax-gold']) {
                        if (cg['pax-gold'].usd !== undefined) {
                            const price = cg['pax-gold'].usd;
                            const changePct = cg['pax-gold'].usd_24h_change || 0;
                            const prev = price / (1 + changePct / 100);
                            newQuotes['PAXG-USD'] = {
                                price,
                                previousClose: prev,
                                changePercent: changePct,
                                changeAmount: price - prev,
                                currency: 'USD',
                                lastUpdated: nowIso
                            };
                        }
                        if (cg['pax-gold'].chf !== undefined) {
                            const price = cg['pax-gold'].chf;
                            const changePct = cg['pax-gold'].chf_24h_change || 0;
                            const prev = price / (1 + changePct / 100);
                            newQuotes['PAXG-CHF'] = {
                                price,
                                previousClose: prev,
                                changePercent: changePct,
                                changeAmount: price - prev,
                                currency: 'CHF',
                                lastUpdated: nowIso
                            };
                        }
                    }

                    if (cg.bitcoin) {
                        if (cg.bitcoin.chf !== undefined) {
                            const price = cg.bitcoin.chf;
                            const changePct = cg.bitcoin.chf_24h_change || 0;
                            const prev = price / (1 + changePct / 100);
                            newQuotes['BTC-CHF'] = {
                                price,
                                previousClose: prev,
                                changePercent: changePct,
                                changeAmount: price - prev,
                                currency: 'CHF',
                                lastUpdated: nowIso
                            };
                        }
                        if (cg.bitcoin.usd !== undefined) {
                            const price = cg.bitcoin.usd;
                            const changePct = cg.bitcoin.usd_24h_change || 0;
                            const prev = price / (1 + changePct / 100);
                            newQuotes['BTC-USD'] = {
                                price,
                                previousClose: prev,
                                changePercent: changePct,
                                changeAmount: price - prev,
                                currency: 'USD',
                                lastUpdated: nowIso
                            };
                        }
                    }

                    if (cg.ethereum) {
                        if (cg.ethereum.chf !== undefined) {
                            const price = cg.ethereum.chf;
                            const changePct = cg.ethereum.chf_24h_change || 0;
                            const prev = price / (1 + changePct / 100);
                            newQuotes['ETH-CHF'] = {
                                price,
                                previousClose: prev,
                                changePercent: changePct,
                                changeAmount: price - prev,
                                currency: 'CHF',
                                lastUpdated: nowIso
                            };
                        }
                        if (cg.ethereum.usd !== undefined) {
                            const price = cg.ethereum.usd;
                            const changePct = cg.ethereum.usd_24h_change || 0;
                            const prev = price / (1 + changePct / 100);
                            newQuotes['ETH-USD'] = {
                                price,
                                previousClose: prev,
                                changePercent: changePct,
                                changeAmount: price - prev,
                                currency: 'USD',
                                lastUpdated: nowIso
                            };
                        }
                    }

                    if (cg.solana) {
                        if (cg.solana.chf !== undefined) {
                            const price = cg.solana.chf;
                            const changePct = cg.solana.chf_24h_change || 0;
                            const prev = price / (1 + changePct / 100);
                            newQuotes['SOL-CHF'] = {
                                price,
                                previousClose: prev,
                                changePercent: changePct,
                                changeAmount: price - prev,
                                currency: 'CHF',
                                lastUpdated: nowIso
                            };
                        }
                        if (cg.solana.usd !== undefined) {
                            const price = cg.solana.usd;
                            const changePct = cg.solana.usd_24h_change || 0;
                            const prev = price / (1 + changePct / 100);
                            newQuotes['SOL-USD'] = {
                                price,
                                previousClose: prev,
                                changePercent: changePct,
                                changeAmount: price - prev,
                                currency: 'USD',
                                lastUpdated: nowIso
                            };
                        }
                    }
                }
            }
        } catch (e) {
            console.warn('CoinGecko live fetch fallback skipped:', e);
        }

        // 3. Try batch query via local Yahoo API proxy (Works in local dev server / localhost / PC)
        let yahooBatchSucceeded = false;
        try {
            const symList = Array.from(new Set([
                ...items.map(i => i.symbol),
                ...stocks.map(s => s.symbol),
                'NQ=F',
                'ES=F',
                'YM=F',
                'GC=F',
                'SI=F',
                'BZ=F',
                'CL=F',
                'HG=F',
                'CHF=X',
                '2559.T'
            ]));
            const res = await fetch(`/api/yahoo-quote?symbol=${symList.join(',')}&_=${Date.now()}`);
            if (res.ok) {
                const json = await res.json();
                const results = json.quoteResponse?.result || [];
                if (results.length > 0) yahooBatchSucceeded = true;
                for (const r of results) {
                    if (r && r.symbol && r.regularMarketPrice !== undefined) {
                        let price = r.regularMarketPrice;
                        let previousClose = r.regularMarketPreviousClose || r.regularMarketOpen || price;
                        let currency = r.currency;

                        // Normalize British Pence (GBp) to British Pounds (GBP)
                        if (currency === 'GBp' || (r.symbol.toUpperCase().endsWith('.L') && price > 200)) {
                            currency = 'GBP';
                            price = price / 100;
                            previousClose = previousClose / 100;
                        }

                        // Preserves user's configured stock/portfolio currency (e.g. TotalEnergies EUR over NYSE USD)
                        const matched = portfolioStocks.find(s => s.symbol.toUpperCase() === r.symbol.toUpperCase()) ||
                                        stocks.find(s => s.symbol.toUpperCase() === r.symbol.toUpperCase());
                        if (matched?.currency) {
                            currency = matched.currency;
                        }

                        const changeAmount = price - previousClose;
                        const changePercent = previousClose > 0 ? (changeAmount / previousClose) * 100 : (r.regularMarketChangePercent || 0);

                        newQuotes[r.symbol] = {
                            price,
                            previousClose,
                            changePercent,
                            changeAmount,
                            currency,
                            high: r.regularMarketDayHigh ? (currency === 'GBP' && r.currency === 'GBp' ? r.regularMarketDayHigh / 100 : r.regularMarketDayHigh) : undefined,
                            low: r.regularMarketDayLow ? (currency === 'GBP' && r.currency === 'GBp' ? r.regularMarketDayLow / 100 : r.regularMarketDayLow) : undefined,
                            lastUpdated: new Date().toISOString()
                        };
                    }
                }
            }
        } catch {
            // Handled gracefully: offline / GitHub Pages
        }

        // 3b. Fallback via CORS-safe Yahoo quote helper for GitHub Pages / mobile
        if (!yahooBatchSucceeded) {
            try {
                const fallbackSyms = ['NQ=F', 'ES=F', 'YM=F', 'GC=F', 'SI=F', 'BZ=F', 'CL=F', 'HG=F', 'CHF=X'];
                const fetched = await fetchStockQuotes(fallbackSyms);
                const nowIso = new Date().toISOString();
                for (const [sym, q] of Object.entries(fetched)) {
                    if (q && q.price > 0) {
                        const prev = q.previousClose && q.previousClose > 0 ? q.previousClose : q.price;
                        const changeAmount = q.price - prev;
                        const changePercent = prev > 0 ? (changeAmount / prev) * 100 : 0;
                        newQuotes[sym] = {
                            price: q.price,
                            previousClose: prev,
                            changePercent,
                            changeAmount,
                            currency: q.currency || (sym === 'CHF=X' ? 'CHF' : 'USD'),
                            lastUpdated: nowIso
                        };
                    }
                }
            } catch {
                // ignore fallback errors
            }
        }

        // 4. Merge with existing quotes so no item ever vanishes or flickers
        setQuotes(prev => ({
            ...DEFAULT_FALLBACK_QUOTES,
            ...prev,
            ...newQuotes
        }));

        setLastRefresh(new Date());
        setLoading(false);
    }, [items, stocks, portfolioStocks]);

    // Initial and periodic fetch
    useEffect(() => {
        fetchQuotes();
        const timer = setInterval(() => {
            fetchQuotes();
        }, 60000); // Auto-refresh every 60s
        return () => clearInterval(timer);
    }, [fetchQuotes]);

    // Filter items
    const filteredItems = useMemo(() => {
        if (activeFilter === 'ampel') {
            return [];
        }
        if (activeFilter === 'portfolio') {
            return portfolioMarketItems;
        }
        if (activeFilter === 'all') {
            const existingSymbols = new Set(items.map(i => i.symbol.toUpperCase()));
            const missingPortfolioItems = portfolioMarketItems.filter(p => !existingSymbols.has(p.symbol.toUpperCase()));
            return sanitizeMarketItems([...items, ...missingPortfolioItems], portfolioMarketItems);
        }
        if (activeFilter === 'indices') {
            return items.filter(it => resolveCanonicalCategory(it.symbol, it.category) === 'indices');
        }
        if (activeFilter === 'stocks') {
            const stockItemsOnly = items.filter(it => resolveCanonicalCategory(it.symbol, it.category) === 'stocks');
            const existingSymbols = new Set(stockItemsOnly.map(i => i.symbol.toUpperCase()));
            const missingPortfolioItems = portfolioMarketItems.filter(p => !existingSymbols.has(p.symbol.toUpperCase()));
            return sanitizeMarketItems([...stockItemsOnly, ...missingPortfolioItems], portfolioMarketItems);
        }
        return items.filter(it => resolveCanonicalCategory(it.symbol, it.category) === activeFilter);
    }, [items, activeFilter, portfolioMarketItems, resolveCanonicalCategory, sanitizeMarketItems]);

    // Helper for market open state matching the tile green/red logic
    const isItemMarketOpen = useCallback((item: MarketItem) => {
        const q = quotes[item.symbol];
        const matchedStock = portfolioStocks.find(s => s.symbol.toUpperCase() === item.symbol.toUpperCase()) ||
                             stocks.find(s => s.symbol.toUpperCase() === item.symbol.toUpperCase());
        let rawCurrency = matchedStock?.currency || item.currency || q?.currency || (
            item.symbol.endsWith('.SW') ? 'CHF' :
            item.symbol.endsWith('.DE') ? 'EUR' :
            item.symbol.includes('CHF') ? 'CHF' :
            item.symbol === '^N225' ? 'JPY' :
            item.symbol === '^HSI' ? 'HKD' :
            item.symbol === '^FTSE' ? 'GBP' :
            item.symbol.endsWith('.SS') || item.symbol.endsWith('.SZ') ? 'CNY' :
            item.symbol === '^KS11' ? 'KRW' :
            item.symbol === '^TWII' ? 'TWD' :
            item.symbol === '^NSEI' || item.symbol === '^BSESN' ? 'INR' :
            item.symbol === '^AXJO' ? 'AUD' :
            item.category === 'commodities' ? 'USD' :
            (item.symbol.startsWith('^NDX') || item.symbol.startsWith('^GSPC') || item.symbol.startsWith('^DJI')) ? 'USD' : ''
        );
        if (rawCurrency === 'GBp') rawCurrency = 'GBP';
        return estimateMarketState(item.symbol, rawCurrency || 'USD') === 'REGULAR';
    }, [quotes, portfolioStocks, stocks]);

    // Sort items:
    // 1. Geöffnete Börsen immer zuerst (Grün), danach geschlossene Börsen (Rot)
    // 2. Bei "Alle": Reihenfolge Währungen -> Rohstoffe -> Indizes -> Aktien -> ETF (-> Krypto)
    // 3. Innerhalb der Gruppen nach gewähltem Kriterium (Standard: A -> Z)
    const sortedItems = useMemo(() => {
        const list = [...filteredItems];
        if (isEditMode && sortBy === 'default') return list;

        const getCategoryOrder = (item: MarketItem, etfsFirst = false) => {
            const cat = resolveCanonicalCategory(item.symbol, item.category);
            if (cat === 'forex') return 1;        // 1. Währungen
            if (cat === 'commodities') return 2;  // 2. Rohstoffe
            if (cat === 'indices') return 3;      // 3. Indizes
            const stock = portfolioStocks.find(s => s.symbol.toUpperCase() === item.symbol.toUpperCase()) ||
                          stocks.find(s => s.symbol.toUpperCase() === item.symbol.toUpperCase());
            const isEtf = stock?.type === 'etf' || isLikelyEtf({
                symbol: item.symbol,
                name: item.name,
                type: stock?.type,
                isin: stock?.isin
            });
            if (cat === 'stocks') {
                if (etfsFirst) return isEtf ? 4 : 5;
                return isEtf ? 5 : 4;             // 4. Aktien, 5. ETF
            }
            if (cat === 'crypto') return 6;       // 6. Krypto
            return 7;
        };

        return list.sort((a, b) => {
            // 1. Regel (überall): Zuerst geöffnete Börsen (Grün), danach geschlossene (Rot)
            const isOpenA = isItemMarketOpen(a);
            const isOpenB = isItemMarketOpen(b);
            if (isOpenA !== isOpenB) return isOpenA ? -1 : 1;

            const qa = quotes[a.symbol];
            const qb = quotes[b.symbol];
            const stockA = portfolioStocks.find(s => s.symbol.toUpperCase() === a.symbol.toUpperCase()) ||
                           stocks.find(s => s.symbol.toUpperCase() === a.symbol.toUpperCase());
            const stockB = portfolioStocks.find(s => s.symbol.toUpperCase() === b.symbol.toUpperCase()) ||
                           stocks.find(s => s.symbol.toUpperCase() === b.symbol.toUpperCase());
            const isEtfA = stockA?.type === 'etf' || isLikelyEtf({ symbol: a.symbol, name: a.name, type: stockA?.type, isin: stockA?.isin });
            const isEtfB = stockB?.type === 'etf' || isLikelyEtf({ symbol: b.symbol, name: b.name, type: stockB?.type, isin: stockB?.isin });

            // 2. Regel: Im Reiter "Alle" immer die feste Reihenfolge Währungen -> Rohstoffe -> Indizes -> Aktien -> ETF
            if (activeFilter === 'all' && ['default', 'name-asc', 'open-first', 'type-stocks', 'type-etfs'].includes(sortBy)) {
                const rankA = getCategoryOrder(a, sortBy === 'type-etfs');
                const rankB = getCategoryOrder(b, sortBy === 'type-etfs');
                if (rankA !== rankB) return rankA - rankB;
            } else if ((activeFilter === 'stocks' || activeFilter === 'portfolio') && ['default', 'name-asc', 'open-first', 'type-stocks'].includes(sortBy)) {
                if (isEtfA !== isEtfB) return isEtfA ? 1 : -1;
            } else if (sortBy === 'type-etfs') {
                if (isEtfA !== isEtfB) return isEtfB ? 1 : -1;
            } else if (sortBy === 'type-stocks') {
                if (isEtfA !== isEtfB) return isEtfA ? 1 : -1;
            }

            // 3. Regel: Sortierung innerhalb der Gruppe nach gewählter Option
            if (sortBy === 'default') {
                // Bei "Meine Anordnung (Standard)": innerhalb der Kategorie die persönliche Kachel-Reihenfolge beibehalten!
                const catA = resolveCanonicalCategory(a.symbol, a.category);
                if (catA === 'commodities' || catA === 'forex' || catA === 'indices' || catA === 'crypto') {
                    return 0;
                }
                return a.name.localeCompare(b.name, 'de', { sensitivity: 'base' });
            }
            if ((sortBy === 'type-stocks' || sortBy === 'type-etfs') && resolveCanonicalCategory(a.symbol, a.category) === 'commodities') {
                return 0;
            }
            if (sortBy === 'name-desc') {
                return b.name.localeCompare(a.name, 'de', { sensitivity: 'base' });
            }
            if (sortBy === 'gain-desc') {
                const chgA = qa?.changePercent ?? -9999;
                const chgB = qb?.changePercent ?? -9999;
                if (chgB !== chgA) return chgB - chgA;
            }
            if (sortBy === 'gain-asc') {
                const chgA = qa?.changePercent ?? 9999;
                const chgB = qb?.changePercent ?? 9999;
                if (chgA !== chgB) return chgA - chgB;
            }
            if (sortBy === 'value-desc') {
                const sharesA = portfolioStocks.find(s => s.symbol.toUpperCase() === a.symbol.toUpperCase())?.shares || 0;
                const sharesB = portfolioStocks.find(s => s.symbol.toUpperCase() === b.symbol.toUpperCase())?.shares || 0;
                const valA = convertToCHF(sharesA * (qa?.price || 0), stockA?.currency || a.currency || qa?.currency || 'USD', rates);
                const valB = convertToCHF(sharesB * (qb?.price || 0), stockB?.currency || b.currency || qb?.currency || 'USD', rates);
                if (valB !== valA) return valB - valA;
            }

            return a.name.localeCompare(b.name, 'de', { sensitivity: 'base' });
        });
    }, [filteredItems, isEditMode, sortBy, activeFilter, isItemMarketOpen, resolveCanonicalCategory, quotes, stocks, portfolioStocks, rates]);

    // Number format helper (Swiss style: 14'368.78)
    const formatNumber = (num: number | undefined, decimals = 2) => {
        if (num === undefined || isNaN(num)) return '-';
        return num.toLocaleString('de-CH', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals
        });
    };

    // Reorder items via Drag and Drop or Click-to-Move across ANY row or column
    const handleReorder = useCallback((fromId: string, toId: string) => {
        if (!fromId || !toId || fromId === toId) return;

        setSortBy('default');
        try { localStorage.setItem('portfolio_market_overview_sort', 'default'); } catch {}

        setItems(prevItems => {
            // Collect any items from filteredItems that might not yet be in prevItems
            let baseList = [...prevItems];
            for (const id of [fromId, toId]) {
                if (!baseList.some(i => i.id === id)) {
                    const found = filteredItems.find(i => i.id === id);
                    if (found) {
                        baseList.push(found);
                    }
                }
            }

            const fromIndex = baseList.findIndex(i => i.id === fromId);
            const toIndex = baseList.findIndex(i => i.id === toId);
            if (fromIndex === -1 || toIndex === -1) return prevItems;

            const updated = [...baseList];
            const [moved] = updated.splice(fromIndex, 1);

            // Re-find toId index in array after removing moved item
            const newTargetIndex = updated.findIndex(i => i.id === toId);
            if (newTargetIndex === -1) {
                updated.push(moved);
            } else {
                if (fromIndex < toIndex) {
                    // Moving downward (e.g. Row 1 to Row 3): place after target
                    updated.splice(newTargetIndex + 1, 0, moved);
                } else {
                    // Moving upward (e.g. Row 3 to Row 1): place before target
                    updated.splice(newTargetIndex, 0, moved);
                }
            }

            try {
                localStorage.setItem('portfolio_market_overview_items', JSON.stringify(updated));
            } catch {}
            return updated;
        });
    }, [filteredItems]);

    // HTML5 Drag Handlers (Desktop Mouse)
    const handleDragStart = useCallback((e: React.DragEvent, id: string) => {
        if (!isEditMode || activeFilter === 'portfolio') return;
        draggedIdRef.current = id;
        setDraggedId(id);
        setSelectedMoveId(null);
        e.dataTransfer.setData('text/plain', id);
        e.dataTransfer.effectAllowed = 'move';
    }, [isEditMode, activeFilter]);

    const handleDragOver = useCallback((e: React.DragEvent, id: string) => {
        if (!isEditMode || activeFilter === 'portfolio') return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        if (dragOverId !== id) {
            setDragOverId(id);
        }
    }, [isEditMode, activeFilter, dragOverId]);

    const handleDrop = useCallback((e: React.DragEvent, targetId: string) => {
        if (!isEditMode || activeFilter === 'portfolio') return;
        e.preventDefault();
        e.stopPropagation();
        const fromId = draggedIdRef.current || e.dataTransfer.getData('text/plain') || draggedId;
        if (fromId && fromId !== targetId) {
            handleReorder(fromId, targetId);
        }
        draggedIdRef.current = null;
        setDraggedId(null);
        setDragOverId(null);
    }, [isEditMode, activeFilter, draggedId, handleReorder]);

    const handleDragEnd = useCallback(() => {
        draggedIdRef.current = null;
        setDraggedId(null);
        setDragOverId(null);
    }, []);

    // Touch Drag Handlers (Tablet / iPad / Mobile Touchscreens)
    const handleTouchMove = useCallback((e: React.TouchEvent, itemId: string) => {
        if (!isEditMode || activeFilter === 'portfolio') return;
        const touch = e.touches[0];
        if (!touchDragRef.current) {
            touchDragRef.current = {
                id: itemId,
                startX: touch.clientX,
                startY: touch.clientY,
                isDragging: false
            };
        }

        const deltaX = Math.abs(touch.clientX - touchDragRef.current.startX);
        const deltaY = Math.abs(touch.clientY - touchDragRef.current.startY);

        if (!touchDragRef.current.isDragging && (deltaX > 8 || deltaY > 8)) {
            touchDragRef.current.isDragging = true;
            draggedIdRef.current = itemId;
            setDraggedId(itemId);
        }

        if (!touchDragRef.current.isDragging) return;

        if (e.cancelable) {
            e.preventDefault();
        }

        // Check bounding rects of all visible cards across ANY row or column
        const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-market-item-id]'));
        let targetId: string | null = null;
        let minDistance = Infinity;

        for (const card of cards) {
            const cid = card.getAttribute('data-market-item-id');
            if (!cid || cid === itemId) continue;
            const rect = card.getBoundingClientRect();

            if (
                touch.clientX >= rect.left &&
                touch.clientX <= rect.right &&
                touch.clientY >= rect.top &&
                touch.clientY <= rect.bottom
            ) {
                targetId = cid;
                break;
            }

            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const dist = Math.hypot(touch.clientX - centerX, touch.clientY - centerY);
            if (dist < minDistance && dist < 350) {
                minDistance = dist;
                targetId = cid;
            }
        }

        if (targetId && targetId !== dragOverId) {
            setDragOverId(targetId);
        }
    }, [isEditMode, activeFilter, dragOverId]);

    const handleTouchEnd = useCallback(() => {
        if (isEditMode && activeFilter !== 'portfolio' && touchDragRef.current?.isDragging && dragOverId && touchDragRef.current.id !== dragOverId) {
            handleReorder(touchDragRef.current.id, dragOverId);
        }
        touchDragRef.current = null;
        draggedIdRef.current = null;
        setDraggedId(null);
        setDragOverId(null);
    }, [isEditMode, activeFilter, dragOverId, handleReorder]);

    // Remove item
    const removeItem = (id: string) => {
        setItems(prev => prev.filter(i => i.id !== id));
    };

    // Add item
    const addItem = (item: Omit<MarketItem, 'id'>) => {
        const newItem: MarketItem = {
            id: crypto.randomUUID(),
            ...item
        };
        setItems(prev => [...prev, newItem]);
        setShowAddModal(false);
        setSearchSymbol('');
        setCustomName('');
    };

    // Reset to default
    const resetToDefault = () => {
        if (window.confirm('Marktübersicht auf Standard-Kacheln zurücksetzen?')) {
            setItems(DEFAULT_MARKET_ITEMS);
            setQuotes(DEFAULT_FALLBACK_QUOTES);
        }
    };

    return (
        <div className="px-0 py-2 space-y-2 bg-gradient-to-br from-background via-background to-muted/20 min-h-screen iphone-landscape-page-root market-overview-page">
            {/* Sticky Header Section */}
            <div className="sticky top-0 z-50 bg-background pb-1 -mt-2 iphone-landscape-portfolio-header-wrap">
                <div className="border-b bg-card rounded-t-xl">
                    <div className="w-full pl-14 pr-4 py-4 md:px-6 md:pl-14 xl:pl-6 iphone-landscape-portfolio-header-content">
                        <div className="flex items-center justify-between gap-3 iphone-landscape-portfolio-header-row">
                            <div className="flex items-center gap-3 min-w-0 iphone-landscape-portfolio-title-group">
                                <LandscapeBackButton />
                                <div className="p-3 rounded-xl bg-gradient-to-br from-blue-500/20 to-indigo-500/20 text-blue-600 dark:text-blue-400 shrink-0 iphone-landscape-portfolio-icon">
                                    <Globe className="size-6" />
                                </div>
                                <div className="min-w-0">
                                    <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-foreground whitespace-nowrap iphone-landscape-portfolio-title">
                                        Marktübersicht
                                    </h1>
                                    <p className="iphone-landscape-portfolio-subtitle text-muted-foreground hidden md:block truncate">
                                        Rohstoffe, Währungen, Indizes &amp; Top-Märkte auf einen Blick
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 iphone-landscape-portfolio-actions">
                                {/* Sort Dropdown */}
                                <div className="relative shrink-0" ref={sortDropdownRef}>
                                    <button
                                        type="button"
                                        onClick={() => setSortMenuOpen(prev => !prev)}
                                        aria-haspopup="listbox"
                                        aria-expanded={sortMenuOpen}
                                        className="h-9 inline-flex items-center justify-center gap-1.5 px-3 py-0 leading-normal rounded-xl text-xs font-bold bg-blue-600/40 hover:bg-blue-600/60 text-white border border-blue-400/50 transition-colors shadow-sm cursor-pointer focus:outline-none max-w-[175px] sm:max-w-[215px] lg:max-w-none shrink-0"
                                        title="Kacheln sortieren · A - Z, Gewinn, Typ"
                                    >
                                        <ArrowUpDown className="size-3.5 shrink-0 text-white" />
                                        <span className="truncate text-center">
                                            {sortOptions.find(opt => opt.value === sortBy)?.label || 'Meine Anordnung'}
                                        </span>
                                    </button>

                                    {sortMenuOpen && (
                                        <div
                                            role="listbox"
                                            className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 z-[80] min-w-[215px] py-1 rounded-xl border border-slate-300 dark:border-slate-600 bg-card dark:bg-slate-900 shadow-xl"
                                        >
                                            {sortOptions.map(opt => {
                                                const isActive = sortBy === opt.value;
                                                return (
                                                    <div
                                                        key={opt.value}
                                                        role="option"
                                                        aria-selected={isActive}
                                                        tabIndex={0}
                                                        onClick={() => {
                                                            setSortBy(opt.value);
                                                            try { localStorage.setItem('portfolio_market_overview_sort', opt.value); } catch {}
                                                            setSortMenuOpen(false);
                                                        }}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter' || e.key === ' ') {
                                                                e.preventDefault();
                                                                setSortBy(opt.value);
                                                                try { localStorage.setItem('portfolio_market_overview_sort', opt.value); } catch {}
                                                                setSortMenuOpen(false);
                                                            }
                                                        }}
                                                        className={cn(
                                                            "w-full flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer transition-colors whitespace-nowrap select-none",
                                                            isActive
                                                                ? "bg-blue-600/20 dark:bg-blue-600/40 text-blue-700 dark:text-white font-bold"
                                                                : "text-foreground hover:bg-muted dark:hover:bg-slate-800 font-semibold"
                                                        )}
                                                    >
                                                        <span>{opt.label}</span>
                                                        {isActive && <Check className="size-3.5 shrink-0 text-blue-600 dark:text-white" />}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>

                                {/* Refresh Button */}
                                <button
                                    onClick={() => {
                                        fetchQuotes();
                                        if (activeFilter === 'commodities') {
                                            fetchCommodityWeekly();
                                        }
                                        if (activeFilter === 'commodities' || activeFilter === 'ampel') {
                                            setManualRefreshTick(t => t + 1);
                                        }
                                    }}
                                    disabled={loading}
                                    className="h-9 inline-flex items-center justify-center gap-1.5 px-2.5 lg:px-3 py-0 leading-normal rounded-xl bg-card dark:bg-slate-900 hover:bg-muted dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-600 hover:border-slate-400 dark:hover:border-slate-500 text-xs font-semibold text-foreground transition-all shadow-xs shrink-0 cursor-pointer"
                                    title="Kurse und Ampel jetzt aktualisieren"
                                >
                                    <RefreshCw className={cn("size-3.5 shrink-0", loading && "animate-spin text-primary")} />
                                    <span className="hidden lg:inline">Aktualisieren</span>
                                </button>

                                {/* Edit Mode Toggle Button */}
                                <button
                                    onClick={() => setIsEditMode(!isEditMode)}
                                    className={cn(
                                        "h-9 inline-flex items-center justify-center gap-1.5 px-3 py-0 leading-normal rounded-xl text-xs font-bold transition-all shadow-xs border shrink-0 cursor-pointer",
                                        isEditMode
                                            ? "bg-primary text-primary-foreground border-primary"
                                            : "bg-card dark:bg-slate-900 hover:bg-muted dark:hover:bg-slate-800 text-foreground border-slate-300 dark:border-slate-600 hover:border-slate-400 dark:hover:border-slate-500"
                                    )}
                                >
                                    {isEditMode ? (
                                        <>
                                            <Check className="size-3.5 shrink-0" />
                                            <span>Fertig</span>
                                        </>
                                    ) : (
                                        <>
                                            <Edit3 className="size-3.5 shrink-0" />
                                            <span className="hidden xs:inline">Bearbeiten</span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Second Row: Category Filter Pills & Edit Actions */}
            <div className="flex items-center justify-between gap-2 w-full min-w-0 iphone-landscape-portfolio-subtabs">
                <div className="w-full min-w-0 overflow-x-auto scroller-none">
                    <div className="flex items-center gap-1 bg-muted/50 p-1 rounded-xl border border-border/50 w-fit iphone-landscape-segmented">
                        {[
                            { id: 'all', label: 'Alle' },
                            { id: 'portfolio', label: '💼 Bestand' },
                            { id: 'indices', label: 'Indizes' },
                            { id: 'commodities', label: 'Rohstoffe' },
                            { id: 'ampel', label: 'Edelmetall-Ampel' },
                            { id: 'forex', label: 'Währungen' },
                            { id: 'stocks', label: 'Aktien / ETFs' },
                            { id: 'crypto', label: 'Krypto' },
                        ].map(tab => (
                            <button
                                key={tab.id}
                                onClick={() => handleTabChange(tab.id as any)}
                                className={cn(
                                    "h-7 px-2.5 sm:px-3 py-0 inline-flex items-center justify-center leading-normal text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer",
                                    activeFilter === tab.id
                                        ? "bg-primary text-white shadow-xs font-bold"
                                        : "text-foreground hover:text-foreground hover:bg-background/40"
                                )}
                            >
                                {tab.label}
                            </button>
                        ))}
                        <a
                            href="https://de.tradingeconomics.com/commodities"
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Rohstoffe, Krypto, Indizes & Währungen auf Trading Economics öffnen"
                            className="h-7 px-2.5 sm:px-3 py-0 inline-flex items-center justify-center gap-1.5 leading-normal text-xs font-semibold rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 transition-colors whitespace-nowrap shrink-0"
                        >
                            <Layers className="size-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
                            <span>Märkte Heatmap</span>
                            <ArrowUpRight className="size-3.5 shrink-0 opacity-75" />
                        </a>
                    </div>
                </div>

                {isEditMode && (
                    <div className="flex items-center gap-1.5 shrink-0 pl-1">
                        {selectedMoveId ? (
                            <button
                                onClick={() => setSelectedMoveId(null)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500 text-white font-bold text-xs shadow-xs animate-pulse hover:bg-amber-600 transition-all shrink-0"
                                title="Klick zum Abbrechen"
                            >
                                <Check className="size-3" />
                                <span>Zielkachel jetzt anklicken</span>
                            </button>
                        ) : (
                            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-primary/10 border border-primary/20 text-xs font-bold text-primary shrink-0 animate-in fade-in">
                                <GripVertical className="size-3" />
                                Ziehen oder antippen zum Platzieren
                            </span>
                        )}
                        <button
                            onClick={resetToDefault}
                            className="flex items-center gap-1 px-2 py-1 rounded-lg border border-border bg-card hover:bg-muted text-xs font-medium text-muted-foreground transition-colors shrink-0"
                            title="Standard-Kacheln wiederherstellen"
                        >
                            <RotateCcw className="size-3" />
                            <span className="hidden sm:inline">Standard</span>
                        </button>
                        <button
                            onClick={() => setShowAddModal(true)}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 transition-all shadow-xs shrink-0"
                        >
                            <Plus className="size-3" />
                            <span>Kachel hinzufügen</span>
                        </button>
                    </div>
                )}
            </div>

            {/* Container for Grid and Content */}
            <div className="space-y-2.5 iphone-landscape-no-px market-content-wrap">
                {/* Wochenstart- & Nacht-Radar (US-Futures & Wochenende) */}
                {(activeFilter === 'all' || activeFilter === 'indices') && (
                    <div className="bg-card/75 border border-border/80 rounded-2xl p-3 sm:p-4 shadow-xs backdrop-blur-sm transition-all">
                        <div 
                            className="flex items-center justify-between gap-2 cursor-pointer select-none"
                            onClick={toggleRadarCollapsed}
                        >
                            <div className="flex items-center gap-2.5 min-w-0">
                                <div className="size-7 sm:size-8 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0 border border-amber-500/25 shadow-2xs">
                                    <Zap className="size-4" />
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <h2 className="text-sm sm:text-base font-bold text-foreground tracking-tight leading-tight">
                                            Frühstart- & Nacht-Radar
                                        </h2>
                                        <span className={cn("text-xs font-bold px-2 py-0.5 rounded-full border leading-none inline-flex items-center gap-1", marketPhase.badgeClass)}>
                                            <span className="size-1.5 rounded-full bg-current animate-pulse" />
                                            {marketPhase.label}
                                        </span>
                                        <InfoHelp
                                            title="Frühstart- & Nacht-Radar"
                                            items={[
                                                {
                                                    term: "Was zeigt dieses Radar?",
                                                    text: "Das Radar analysiert die globalen Märkte vor und ausserhalb der regulären Börsenzeiten – insbesondere am Wochenende und nachts, bevor die europäischen und US-Hauptbörsen öffnen."
                                                },
                                                {
                                                    term: "Wann handeln die US-Futures?",
                                                    text: "Die US-Index-Futures (Nasdaq 100, S&P 500, Dow Jones) starten am Sonntag um 24:00 Uhr MEZ (18:00 Uhr New York) in die neue Handelswoche und handeln dann 23 Stunden täglich durchgehend. Hier sieht man die allererste Reaktion der Märkte auf Nachrichten vom Wochenende."
                                                },
                                                {
                                                    term: "Tendenz-Indikator",
                                                    text: "Berechnet den gewichteten Durchschnitt der US-Leit-Futures. Eine grüne Tendenz signalisiert eine freundliche vorbörsliche Erwartung, eine rote Tendenz deutet auf Kursdruck zum Handelsstart hin."
                                                },
                                                {
                                                    term: "Bitcoin 24/7 • Krypto-Risikobarometer",
                                                    text: "Kryptowährungen handeln rund um die Uhr ohne Wochenendpause. Starke Wochenendbewegungen bei Bitcoin dienen oft als Frühwarnsystem für die allgemeine Risikobereitschaft der Anleger."
                                                },
                                                {
                                                    term: "Goldpreis Spot • Sicherheit & Geopolitik",
                                                    text: "Gold reagiert besonders sensibel auf geopolitische Krisen oder makroökonomische Schocks am Wochenende und fungiert als Fluchtwährung."
                                                },
                                                {
                                                    term: "Vorteil für europäische Anleger",
                                                    text: "Ab Sonntag 24:00 Uhr siehst du die US-Futures, ab Montag 08:00 Uhr die ersten europäischen Handelskursen auf Tradegate – Stunden vor der US-Börseneröffnung um 15:30 Uhr MEZ."
                                                }
                                            ]}
                                        />
                                    </div>
                                    <p className="text-xs text-muted-foreground truncate hidden sm:block mt-0.5">
                                        {marketPhase.hint} • US-Futures & Sentiment
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                                {/* Overall Sentiment Badge */}
                                <div className={cn(
                                    "px-2.5 py-1 rounded-xl text-xs font-bold border flex items-center gap-1.5 leading-none shadow-2xs",
                                    avgFuturesChange >= 0
                                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
                                        : "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25"
                                )}>
                                    {avgFuturesChange >= 0 ? <TrendingUp className="size-3.5 stroke-[2.5]" /> : <TrendingDown className="size-3.5 stroke-[2.5]" />}
                                    <span>Tendenz {avgFuturesChange >= 0 ? '+' : ''}{formatNumber(avgFuturesChange, 2)}%</span>
                                </div>

                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); toggleRadarCollapsed(); }}
                                    className="p-1 rounded-lg hover:bg-muted text-muted-foreground transition-colors"
                                    aria-label={isRadarCollapsed ? "Radar ausklappen" : "Radar einklappen"}
                                >
                                    {isRadarCollapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
                                </button>
                            </div>
                        </div>

                        {!isRadarCollapsed && (
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mt-3 pt-3 border-t border-border/50">
                                {/* 1. Nasdaq 100 Future */}
                                <div className="bg-card dark:bg-[#162136] border border-border dark:border-slate-700/80 rounded-xl p-3.5 sm:p-4 shadow-sm hover:border-slate-600 transition-all flex flex-col justify-between min-w-0">
                                    <div className="flex items-center justify-between gap-1">
                                        <span className="text-sm text-muted-foreground font-medium truncate">Nasdaq 100 Future</span>
                                        <span className="font-mono text-xs font-semibold text-muted-foreground bg-muted/60 dark:bg-muted/40 px-1.5 py-0.5 rounded shrink-0">USD</span>
                                    </div>
                                    <div className="text-xl lg:text-2xl font-bold tracking-tight text-foreground tabular-nums my-1">
                                        {formatNumber(nqQuote?.price, 2)}
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className={cn(
                                            "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs sm:text-sm font-semibold tabular-nums leading-none",
                                            (nqQuote?.changePercent ?? 0) >= 0
                                                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                                : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                        )}>
                                            {(nqQuote?.changePercent ?? 0) >= 0 ? '+' : ''}{formatNumber(nqQuote?.changePercent, 2)}%
                                        </span>
                                        <span className="text-xs sm:text-sm text-muted-foreground tabular-nums">
                                            {(nqQuote?.changeAmount ?? 0) >= 0 ? '+' : ''}{formatNumber(nqQuote?.changeAmount, 1)}
                                        </span>
                                    </div>
                                </div>

                                {/* 2. S&P 500 Future */}
                                <div className="bg-card dark:bg-[#162136] border border-border dark:border-slate-700/80 rounded-xl p-3.5 sm:p-4 shadow-sm hover:border-slate-600 transition-all flex flex-col justify-between min-w-0">
                                    <div className="flex items-center justify-between gap-1">
                                        <span className="text-sm text-muted-foreground font-medium truncate">S&P 500 Future</span>
                                        <span className="font-mono text-xs font-semibold text-muted-foreground bg-muted/60 dark:bg-muted/40 px-1.5 py-0.5 rounded shrink-0">USD</span>
                                    </div>
                                    <div className="text-xl lg:text-2xl font-bold tracking-tight text-foreground tabular-nums my-1">
                                        {formatNumber(esQuote?.price, 2)}
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className={cn(
                                            "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs sm:text-sm font-semibold tabular-nums leading-none",
                                            (esQuote?.changePercent ?? 0) >= 0
                                                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                                : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                        )}>
                                            {(esQuote?.changePercent ?? 0) >= 0 ? '+' : ''}{formatNumber(esQuote?.changePercent, 2)}%
                                        </span>
                                        <span className="text-xs sm:text-sm text-muted-foreground tabular-nums">
                                            {(esQuote?.changeAmount ?? 0) >= 0 ? '+' : ''}{formatNumber(esQuote?.changeAmount, 1)}
                                        </span>
                                    </div>
                                </div>

                                {/* 3. Dow Jones Future */}
                                <div className="bg-card dark:bg-[#162136] border border-border dark:border-slate-700/80 rounded-xl p-3.5 sm:p-4 shadow-sm hover:border-slate-600 transition-all flex flex-col justify-between min-w-0">
                                    <div className="flex items-center justify-between gap-1">
                                        <span className="text-sm text-muted-foreground font-medium truncate">Dow Jones Future</span>
                                        <span className="font-mono text-xs font-semibold text-muted-foreground bg-muted/60 dark:bg-muted/40 px-1.5 py-0.5 rounded shrink-0">USD</span>
                                    </div>
                                    <div className="text-xl lg:text-2xl font-bold tracking-tight text-foreground tabular-nums my-1">
                                        {formatNumber(ymQuote?.price, 0)}
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className={cn(
                                            "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs sm:text-sm font-semibold tabular-nums leading-none",
                                            (ymQuote?.changePercent ?? 0) >= 0
                                                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                                : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                        )}>
                                            {(ymQuote?.changePercent ?? 0) >= 0 ? '+' : ''}{formatNumber(ymQuote?.changePercent, 2)}%
                                        </span>
                                        <span className="text-xs sm:text-sm text-muted-foreground tabular-nums">
                                            {(ymQuote?.changeAmount ?? 0) >= 0 ? '+' : ''}{formatNumber(ymQuote?.changeAmount, 0)}
                                        </span>
                                    </div>
                                </div>

                                {/* 4. Bitcoin 24/7 Sentiment */}
                                <div className="bg-card dark:bg-[#162136] border border-border dark:border-slate-700/80 rounded-xl p-3.5 sm:p-4 shadow-sm hover:border-slate-600 transition-all flex flex-col justify-between min-w-0">
                                    <div className="flex items-center justify-between gap-1">
                                        <span className="text-sm text-muted-foreground font-medium truncate">Bitcoin 24/7</span>
                                        <span className="font-mono text-xs font-semibold text-muted-foreground bg-muted/60 dark:bg-muted/40 px-1.5 py-0.5 rounded shrink-0">CHF</span>
                                    </div>
                                    <div className="text-xl lg:text-2xl font-bold tracking-tight text-foreground tabular-nums my-1">
                                        {formatNumber(btcQuote?.price, 0)}
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className={cn(
                                            "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs sm:text-sm font-semibold tabular-nums leading-none",
                                            (btcQuote?.changePercent ?? 0) >= 0
                                                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                                : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                        )}>
                                            {(btcQuote?.changePercent ?? 0) >= 0 ? '+' : ''}{formatNumber(btcQuote?.changePercent, 2)}%
                                        </span>
                                        <span className="text-xs sm:text-sm text-muted-foreground tabular-nums">
                                            {(btcQuote?.changeAmount ?? 0) >= 0 ? '+' : ''}{formatNumber(btcQuote?.changeAmount, 0)}
                                        </span>
                                    </div>
                                </div>

                                {/* 5. Gold Spot */}
                                <div className="bg-card dark:bg-[#162136] border border-border dark:border-slate-700/80 rounded-xl p-3.5 sm:p-4 shadow-sm hover:border-slate-600 transition-all flex flex-col justify-between min-w-0 col-span-2 sm:col-span-1">
                                    <div className="flex items-center justify-between gap-1">
                                        <span className="text-sm text-muted-foreground font-medium truncate">Gold Spot</span>
                                        <span className="font-mono text-xs font-semibold text-muted-foreground bg-muted/60 dark:bg-muted/40 px-1.5 py-0.5 rounded shrink-0">USD</span>
                                    </div>
                                    <div className="text-xl lg:text-2xl font-bold tracking-tight text-foreground tabular-nums my-1">
                                        {formatNumber(goldQuote?.price, 2)}
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className={cn(
                                            "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs sm:text-sm font-semibold tabular-nums leading-none",
                                            (goldQuote?.changePercent ?? 0) >= 0
                                                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                                : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                        )}>
                                            {(goldQuote?.changePercent ?? 0) >= 0 ? '+' : ''}{formatNumber(goldQuote?.changePercent, 2)}%
                                        </span>
                                        <span className="text-xs sm:text-sm text-muted-foreground tabular-nums">
                                            {(goldQuote?.changeAmount ?? 0) >= 0 ? '+' : ''}{formatNumber(goldQuote?.changeAmount, 1)}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Rohstoffe Wochenstart- & Nacht-Radar */}
                {activeFilter === 'commodities' && (
                    <div className="bg-slate-200/70 dark:bg-card/75 border border-slate-300 dark:border-slate-700/80 rounded-2xl p-3 sm:p-3.5 shadow-xs backdrop-blur-sm transition-all">
                        <div
                            className="flex items-center justify-between gap-2 cursor-pointer select-none"
                            onClick={toggleCommodityRadarCollapsed}
                        >
                            <div className="flex items-center gap-2.5 min-w-0">
                                <div className="size-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 border border-amber-500/30 shadow-2xs">
                                    <Zap className="size-4" />
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <h2 className="text-sm sm:text-base font-bold text-foreground tracking-tight leading-tight">
                                            Rohstoffe Frühstart- & Nacht-Radar
                                        </h2>
                                        <span className={cn("h-6 px-2.5 py-0 text-xs font-bold rounded-full border leading-normal inline-flex items-center gap-1.5 whitespace-nowrap", marketPhase.badgeClass)}>
                                            <span className="size-1.5 rounded-full bg-current animate-pulse" />
                                            {marketPhase.label}
                                        </span>
                                        <InfoHelp
                                            title="Rohstoffe Frühstart- & Nacht-Radar"
                                            items={[
                                                {
                                                    term: "Was zeigt dieses Radar?",
                                                    text: "Das Rohstoffe-Radar zeigt den 1-Wochen-Kursverlauf mit Mini-Chart für die wichtigsten Terminmärkte und das 24/7-Gold-Barometer – als direkte Ergänzung zu den täglichen Rohstoff-Kacheln darunter."
                                                },
                                                {
                                                    term: "Wann handeln Gold, Silber und Öl?",
                                                    text: "Die Terminmärkte COMEX und NYMEX öffnen am Sonntag um 24:00 Uhr MEZ – exakt 9 Stunden vor der SIX in Zürich – und handeln anschliessend 23 Stunden pro Tag durchgehend bis Freitag 23:00 Uhr MEZ."
                                                },
                                                {
                                                    term: "Gold 24/7 · PAXG als Wochenend-Barometer",
                                                    text: "Pax Gold ist 1 zu 1 mit physischem Gold hinterlegt und handelt wie Bitcoin auch am Samstag und Sonntag rund um die Uhr. Bei Wochenend-Nachrichten oder Krisen zeigt Gold 24/7 sofort die erste Richtung – noch bevor die COMEX öffnet."
                                                },
                                                {
                                                    term: "Brent Öl · Geopolitik & Inflation",
                                                    text: "Stark steigende Ölpreise am Wochenstart signalisieren oft geopolitische Spannungen oder Inflationsdruck, was sowohl Gold als sicheren Hafen als auch die US-Zinsen bewegt."
                                                },
                                                {
                                                    term: "US-Dollar · USD / CHF für Schweizer ETFs",
                                                    text: "Rohstoffe handeln weltweit in USD, Schweizer ETFs wie ZSIL.SW oder ZGLD.SW aber in CHF. Ein steigender US-Dollar gegenüber dem Franken stützt den CHF-Kurs zusätzlich, ein fallender Dollar bremst den Franken-Preis."
                                                }
                                            ]}
                                        />
                                    </div>
                                    <p className="text-xs text-slate-600 dark:text-slate-400 truncate hidden sm:block mt-0.5">
                                        {commodityPhaseHint}
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                                <div className={cn(
                                    "h-7 px-2.5 py-0 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 leading-normal shadow-2xs whitespace-nowrap tabular-nums",
                                    avgMetalsChange >= 0
                                        ? "bg-emerald-100/90 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-500/25"
                                        : "bg-rose-100/90 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-300 dark:border-rose-500/25"
                                )}>
                                    {avgMetalsChange >= 0 ? <TrendingUp className="size-3.5 stroke-[2.5]" /> : <TrendingDown className="size-3.5 stroke-[2.5]" />}
                                    <span>Edelmetalle 1W {avgMetalsChange >= 0 ? '+' : ''}{formatNumber(avgMetalsChange, 2)} %</span>
                                </div>

                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); toggleCommodityRadarCollapsed(); }}
                                    className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white/80 dark:bg-slate-800/70 hover:bg-muted text-muted-foreground transition-colors cursor-pointer"
                                    aria-label={isCommodityRadarCollapsed ? "Rohstoffe-Radar ausklappen" : "Rohstoffe-Radar einklappen"}
                                >
                                    {isCommodityRadarCollapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
                                </button>
                            </div>
                        </div>

                        {!isCommodityRadarCollapsed && (
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 mt-3 pt-3 border-t border-slate-300/80 dark:border-slate-700/70">
                                {[
                                    {
                                        symbol: 'GC=F',
                                        label: 'Gold Future',
                                        navName: 'Gold Future',
                                        currency: 'USD',
                                        decimals: 2,
                                        metrics: goldWeekly,
                                        liveDot: false,
                                        spanLast: false
                                    },
                                    {
                                        symbol: 'SI=F',
                                        label: 'Silber Future',
                                        navName: 'Silber Future',
                                        currency: 'USD',
                                        decimals: 2,
                                        metrics: silverWeekly,
                                        liveDot: false,
                                        spanLast: false
                                    },
                                    {
                                        symbol: 'PAXG-USD',
                                        label: 'Gold 24/7 · PAXG',
                                        navName: 'Gold 24/7 PAXG',
                                        currency: 'USD',
                                        decimals: 2,
                                        metrics: paxgWeekly,
                                        liveDot: true,
                                        spanLast: false
                                    },
                                    {
                                        symbol: 'BZ=F',
                                        label: 'Brent Öl Future',
                                        navName: 'Brent Öl Future',
                                        currency: 'USD',
                                        decimals: 2,
                                        metrics: brentWeekly,
                                        liveDot: false,
                                        spanLast: false
                                    },
                                    {
                                        symbol: 'CHF=X',
                                        label: 'USD / CHF',
                                        navName: 'USD / CHF',
                                        currency: 'CHF',
                                        decimals: 4,
                                        metrics: usdChfWeekly,
                                        liveDot: false,
                                        spanLast: true
                                    }
                                ].map((card) => {
                                    const isPos = card.metrics.changePercent >= 0;
                                    const safeGradId = `cmd-spark-${card.symbol.replace(/[^a-zA-Z0-9]/g, '')}`;
                                    return (
                                        <button
                                            key={card.symbol}
                                            type="button"
                                            onClick={() => navigate(`/stock/${encodeURIComponent(card.symbol)}?from=market-overview&tab=commodities&name=${encodeURIComponent(card.navName)}&currency=${card.currency}`)}
                                            className={cn(
                                                "text-left bg-white dark:bg-[#162136] border border-slate-300 dark:border-slate-700/80 rounded-xl p-3 shadow-xs hover:border-blue-400 dark:hover:border-slate-500 transition-all flex flex-col justify-between min-w-0 cursor-pointer",
                                                card.spanLast && "col-span-2 sm:col-span-1"
                                            )}
                                        >
                                            <div className="flex items-center justify-between gap-1">
                                                <span className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 font-semibold truncate inline-flex items-center gap-1.5">
                                                    {card.liveDot && <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />}
                                                    <span className="truncate">{card.label}</span>
                                                </span>
                                                <span className="font-mono text-xs font-semibold px-1.5 py-0.5 rounded shrink-0 border text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700/70">
                                                    {card.currency}
                                                </span>
                                            </div>
                                            <div className="flex items-center justify-between gap-2 my-1.5">
                                                <div className="text-xl lg:text-2xl font-bold tracking-tight text-foreground tabular-nums leading-none">
                                                    {formatNumber(card.metrics.price, card.decimals)}
                                                </div>
                                                <WeeklySparkline
                                                    points={card.metrics.points}
                                                    isPositive={isPos}
                                                    gradId={safeGradId}
                                                />
                                            </div>
                                            <div className="flex items-center justify-between gap-2">
                                                <span className={cn(
                                                    "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs font-bold tabular-nums leading-normal",
                                                    isPos
                                                        ? "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                                                        : "bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400"
                                                )}>
                                                    <span className="opacity-75 font-semibold">{card.metrics.periodLabel}</span>
                                                    <span>{isPos ? '+' : ''}{formatNumber(card.metrics.changePercent, 2)} %</span>
                                                </span>
                                                <span className={cn(
                                                    "text-xs font-semibold tabular-nums whitespace-nowrap",
                                                    isPos
                                                        ? "text-emerald-700 dark:text-emerald-400"
                                                        : "text-rose-700 dark:text-rose-400"
                                                )}>
                                                    {card.metrics.changeAmount >= 0 ? '+' : ''}{formatNumber(card.metrics.changeAmount, card.decimals)} {card.currency}
                                                </span>
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}

                {/* Edelmetall-Ampel (Gold / Silber & Minen nach 4-Ampel-System) */}
                {activeFilter === 'commodities' && (
                    <PreciousMetalsAmpelCard
                        variant="embedded"
                        returnTab="commodities"
                        onOpenFullTab={() => handleTabChange('ampel')}
                        refreshSignal={manualRefreshTick}
                    />
                )}
                {activeFilter === 'ampel' && (
                    <PreciousMetalsAmpelCard
                        variant="full"
                        returnTab="ampel"
                        refreshSignal={manualRefreshTick}
                    />
                )}

                {/* The Market Tiles Grid (Optimized 2 columns on iPhone & mobile, 3 columns on tablet/desktop) */}
                {activeFilter !== 'ampel' && (
                <div 
                    onDragOver={(e) => {
                        if (isEditMode && activeFilter !== 'portfolio') {
                            e.preventDefault();
                        }
                    }}
                    className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 gap-2 sm:gap-4 md:gap-5 w-full market-tiles-grid"
                >
                    {/* Headline-Kachel: Gesamte Tagesperformance Portfolio in CHF */}
                    {(activeFilter === 'portfolio' || activeFilter === 'all') && portfolioStocks.length > 0 && (
                        <div
                            onClick={() => {
                                if (!isEditMode) setShowPerformanceDetails(true);
                            }}
                            className={cn(
                                "market-tile-card relative rounded-xl sm:rounded-2xl p-2.5 sm:p-4 md:p-5 transition-all shadow-md flex flex-col justify-between select-none overflow-hidden group min-h-[140px] sm:min-h-[175px] md:min-h-[190px] w-full min-w-0 border-2",
                                !isEditMode && "cursor-pointer hover:shadow-lg hover:brightness-105 active:scale-[0.99]",
                                isPortfolioPositive
                                    ? "bg-[#3fb78f] text-slate-950 border-emerald-700/40 shadow-emerald-950/15"
                                    : "bg-[#eb6a59] text-slate-950 border-rose-700/40 shadow-rose-950/15"
                            )}
                            title="Portfolio Tagesperformance – Klick für Performance Details"
                        >
                            {/* Top: Name & Date Badge */}
                            <div className="flex items-start justify-between gap-1 min-w-0">
                                <div className="min-w-0 flex-1 flex items-center gap-1.5">
                                    <div className="size-5 sm:size-6 rounded-md bg-white text-slate-950 shadow-xs border border-white/60 flex items-center justify-center shrink-0">
                                        <Wallet className="size-3 sm:size-3.5 text-slate-950" />
                                    </div>
                                    <h3 className="market-tile-title font-black text-[13px] sm:text-base md:text-lg tracking-tight truncate drop-shadow-xs text-slate-950 leading-tight">
                                        Tagesperformance
                                    </h3>
                                </div>
                                <span className="text-xs font-bold text-slate-950/85 bg-white/60 border border-white/70 px-1.5 py-0.5 rounded-md shrink-0 shadow-xs tabular-nums whitespace-nowrap">
                                    <span className="hidden sm:inline">{!isAnyMarketOpen && 'Schlusskurse '}</span>
                                    {performanceDateLabel.short}
                                </span>
                            </div>

                            {/* Center: CHF amount & total portfolio value */}
                            <div className="market-tile-price-wrap my-0.5 sm:my-1 text-center">
                                <div className="market-tile-price text-lg sm:text-2xl md:text-3xl font-black tracking-tight drop-shadow-xs tabular-nums text-slate-950 leading-tight">
                                    {isPortfolioPositive ? '+' : ''}{formatNumber(portfolioDailyGain, 0)} CHF
                                </div>
                                <div className="market-tile-shares text-xs sm:text-sm md:text-base font-bold text-slate-950/90 truncate mt-0.5 sm:mt-1">
                                    Bestand: {formatNumber(totals.totalValueStock || 0, 0)} CHF
                                </div>
                            </div>

                            {/* Bottom: % performance (White Badge with Green/Red text) */}
                            <div className="market-tile-pills-wrap flex items-center justify-center w-full">
                                <div className={cn(
                                    "market-tile-pill-1 inline-flex items-center justify-center gap-1 px-3.5 py-1 rounded-xl bg-white shadow-xs border border-white/60 font-black text-sm sm:text-sm md:text-base tabular-nums tracking-tight",
                                    isPortfolioPositive ? "text-emerald-700" : "text-rose-600"
                                )}>
                                    {isPortfolioPositive ? (
                                        <TrendingUp className="size-4 shrink-0 stroke-[2.5]" />
                                    ) : (
                                        <TrendingDown className="size-4 shrink-0 stroke-[2.5]" />
                                    )}
                                    <span>
                                        {isPortfolioPositive ? '+' : ''}{portfolioDailyGainPercent.toFixed(2)}%
                                    </span>
                                </div>
                            </div>
                        </div>
                    )}

                    {sortedItems.map((item) => {
                        const q = quotes[item.symbol];
                        const changePct = q?.changePercent ?? 0;
                        const isPositive = changePct >= 0;
                        const decimals = item.decimals ?? (item.symbol.includes('=X') ? 4 : 2);
                        const matchedStock = portfolioStocks.find(s => s.symbol.toUpperCase() === item.symbol.toUpperCase()) ||
                                             stocks.find(s => s.symbol.toUpperCase() === item.symbol.toUpperCase());
                        const hasShares = matchedStock && (matchedStock as any).shares > 0;
                        const shares = hasShares ? (matchedStock as any).shares : 0;
                        const isSelectedForMove = selectedMoveId === item.id;
                        const isPotentialMoveTarget = selectedMoveId !== null && selectedMoveId !== item.id;

                        let rawCurrency = matchedStock?.currency || item.currency || q?.currency || (
                            item.symbol.endsWith('.SW') ? 'CHF' :
                            item.symbol.endsWith('.DE') ? 'EUR' :
                            item.symbol.includes('CHF') ? 'CHF' :
                            item.symbol === '^N225' || item.symbol.endsWith('.T') ? 'JPY' :
                            item.symbol === '^HSI' ? 'HKD' :
                            item.symbol === '^FTSE' ? 'GBP' :
                            item.symbol.endsWith('.SS') || item.symbol.endsWith('.SZ') ? 'CNY' :
                            item.symbol === '^KS11' ? 'KRW' :
                            item.symbol === '^TWII' ? 'TWD' :
                            item.symbol === '^NSEI' || item.symbol === '^BSESN' ? 'INR' :
                            item.symbol === '^AXJO' ? 'AUD' :
                            item.category === 'commodities' ? 'USD' :
                            (item.symbol.startsWith('^NDX') || item.symbol.startsWith('^GSPC') || item.symbol.startsWith('^DJI')) ? 'USD' : ''
                        );

                        // Normalize London Stocks & GBp (Pence -> GBP Pounds)
                        let displayPrice = q ? q.price : 0;
                        let displayPrevClose = q ? (q.previousClose || displayPrice) : 0;
                        let currency = rawCurrency;

                        const isIndexItem = item.symbol.startsWith('^') || item.category === 'indices' || item.category === 'asia';
                        const isLondonPence = !isIndexItem && (rawCurrency === 'GBp' || (rawCurrency === 'GBP' && displayPrice > 200) || (item.symbol.toUpperCase().endsWith('.L') && displayPrice > 200));
                        if (isLondonPence) {
                            currency = 'GBP';
                            if (displayPrice > 200) {
                                displayPrice = displayPrice / 100;
                                displayPrevClose = displayPrevClose / 100;
                            }
                        }

                        const changeAmountPerShare = q ? (q.changeAmount !== undefined ? (isLondonPence && Math.abs(q.changeAmount) > 5 ? q.changeAmount / 100 : q.changeAmount) : (displayPrice - displayPrevClose)) : 0;
                        const totalDayChangeNative = shares * changeAmountPerShare;
                        const totalDayChangeCHF = convertToCHF(totalDayChangeNative, currency || 'USD', rates);

                        const marketState = estimateMarketState(item.symbol, currency || 'USD');
                        const isMarketOpen = marketState === 'REGULAR';

                        // Kachelfarbe nach Marktstatus für alle Kacheln (inkl. Bestand):
                        // GRÜN = Markt handelt aktuell live (Live-Handel)
                        // ROT = Markt ist geschlossen (Schlusskurs geladen / nach Börsenschluss)
                        const isTileGreen = isMarketOpen;

                        return (
                            <div
                                key={`${activeFilter}-${item.id}-${item.symbol}`}
                                draggable={isEditMode && activeFilter !== 'portfolio'}
                                onDragStart={(e) => handleDragStart(e, item.id)}
                                onDragOver={(e) => handleDragOver(e, item.id)}
                                onDragEnter={(e) => handleDragOver(e, item.id)}
                                onDrop={(e) => handleDrop(e, item.id)}
                                onDragEnd={handleDragEnd}
                                onTouchStart={(e) => {
                                    if (!isEditMode || activeFilter === 'portfolio') return;
                                    touchDragRef.current = {
                                        id: item.id,
                                        startX: e.touches[0].clientX,
                                        startY: e.touches[0].clientY,
                                        isDragging: false
                                    };
                                    draggedIdRef.current = item.id;
                                }}
                                onTouchMove={(e) => handleTouchMove(e, item.id)}
                                onTouchEnd={handleTouchEnd}
                                onTouchCancel={handleTouchEnd}
                                data-market-item-id={item.id}
                                onClick={() => {
                                    if (!isEditMode) {
                                        navigate(`/stock/${encodeURIComponent(item.symbol)}?from=market-overview&tab=${encodeURIComponent(activeFilter)}&name=${encodeURIComponent(item.name)}&currency=${encodeURIComponent(currency || 'USD')}`);
                                        return;
                                    }
                                    if (activeFilter === 'portfolio') return;

                                    if (!selectedMoveId) {
                                        setSelectedMoveId(item.id);
                                    } else if (selectedMoveId === item.id) {
                                        setSelectedMoveId(null);
                                    } else {
                                        handleReorder(selectedMoveId, item.id);
                                        setSelectedMoveId(null);
                                    }
                                }}
                                className={cn(
                                    "market-tile-card relative rounded-xl sm:rounded-2xl p-2.5 sm:p-4 md:p-5 transition-all shadow-md flex flex-col justify-between select-none overflow-hidden group min-h-[140px] sm:min-h-[175px] md:min-h-[190px] w-full min-w-0",
                                    !isEditMode && "cursor-pointer hover:shadow-lg hover:brightness-105 active:scale-[0.99]",
                                    isEditMode && activeFilter !== 'portfolio' && "cursor-pointer touch-none",
                                    draggedId === item.id && "opacity-35 scale-[0.96] ring-2 ring-primary ring-dashed",
                                    dragOverId === item.id && "ring-4 ring-primary ring-offset-2 ring-offset-background scale-[1.03] shadow-2xl z-30 brightness-110",
                                    isSelectedForMove && "ring-4 ring-amber-500 scale-[1.02] shadow-xl z-20 animate-pulse",
                                    isPotentialMoveTarget && "hover:ring-2 hover:ring-amber-400 hover:scale-[1.01]",
                                    isTileGreen
                                        ? "bg-[#3fb78f] text-slate-950 border border-emerald-600/30 shadow-emerald-950/10"
                                        : "bg-[#eb6a59] text-slate-950 border border-rose-600/30 shadow-rose-950/10"
                                )}
                                title={
                                    isEditMode
                                        ? isSelectedForMove
                                            ? "Ausgewählt: Klicke jetzt auf die gewünschte Zielkachel"
                                            : selectedMoveId
                                                ? `Hierher verschieben: Klicke um ${item.name} an diese Position zu setzen`
                                                : "Ziehen oder anklicken zum Verschieben"
                                        : `${item.name} – ${isMarketOpen ? 'Börse geöffnet (Live-Handel)' : 'Börse geschlossen (Schlusskurs)'} – Klick für interaktiven Chart`
                                }
                            >
                                {/* Top: Name, Stückzahl unter Name & Status Badges */}
                                <div className={cn("flex items-start justify-between gap-1 min-w-0", draggedId !== null && "pointer-events-none")}>
                                    <div className="min-w-0 flex-1">
                                        <h3 
                                            className="market-tile-title font-extrabold text-[13px] sm:text-base md:text-lg tracking-tight truncate drop-shadow-xs text-slate-950 leading-tight" 
                                            title={item.name}
                                        >
                                            {item.name}
                                        </h3>
                                        {/* DIE STK ZAHL BITTE UNTER AKTIENNAME */}
                                        {hasShares ? (
                                            <div className="market-tile-shares text-xs md:text-sm font-bold text-slate-950/85 truncate leading-tight mt-0.5">
                                                {shares} Stk.
                                            </div>
                                        ) : null}
                                    </div>

                                    <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                                        {isEditMode && activeFilter !== 'portfolio' && (
                                            <div className="h-5 sm:h-6 px-1.5 inline-flex items-center justify-center gap-1 bg-white text-slate-950 rounded shadow-xs border border-white/60 shrink-0">
                                                {isSelectedForMove ? (
                                                    <span className="text-xs font-black text-amber-600 px-1 uppercase tracking-wider animate-pulse">
                                                        Ziel wählen
                                                    </span>
                                                ) : (
                                                    <span 
                                                        className="p-0.5 text-slate-500 cursor-grab active:cursor-grabbing hover:text-slate-900 transition-colors" 
                                                        title="Kachel ziehen (nach links/rechts oder in jede Zeile)"
                                                    >
                                                        <GripVertical className="size-3.5" />
                                                    </span>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={(e) => { e.stopPropagation(); removeItem(item.id); }}
                                                    className="p-0.5 hover:bg-rose-600 hover:text-white active:scale-95 rounded text-rose-600 transition-all ml-0.5"
                                                    title="Kachel entfernen"
                                                >
                                                    <X className="size-3.5" />
                                                </button>
                                            </div>
                                        )}

                                        {/* ETF Badge in derselben Zeile und Flexbox wie Währung */}
                                        {matchedStock?.type === 'etf' && (
                                            <span className="market-tile-badge h-6 px-2 inline-flex items-center justify-center text-xs font-black uppercase tracking-wider rounded bg-white text-slate-950 shadow-xs border border-white/60 shrink-0 leading-none">
                                                ETF
                                            </span>
                                        )}

                                        {currency ? (
                                            <span className="market-tile-badge h-6 px-2 inline-flex items-center justify-center text-xs uppercase font-black tracking-wider rounded bg-white text-slate-950 shadow-xs border border-white/60 shrink-0 font-mono leading-none">
                                                {currency}
                                            </span>
                                        ) : null}
                                    </div>
                                </div>

                                {/* Center: Kurs */}
                                <div className={cn("market-tile-price-wrap my-1 sm:my-2 text-center", draggedId !== null && "pointer-events-none")}>
                                    <div className="market-tile-price text-2xl sm:text-2xl md:text-3xl font-black tracking-tight drop-shadow-xs tabular-nums text-slate-950 leading-tight">
                                        {q ? formatNumber(displayPrice, decimals) : (
                                            <span className="opacity-40 animate-pulse text-xs sm:text-xl">Laden...</span>
                                        )}
                                    </div>
                                </div>

                                {/* Bottom: Unter Kurs die Performance Pille, und darunter der Gewinn/Verlust in einer weissen Pille */}
                                <div className={cn("market-tile-pills-wrap flex flex-col items-center justify-center gap-1.5 w-full", draggedId !== null && "pointer-events-none")}>
                                    {/* Pille 1: Performance */}
                                    <div className={cn(
                                        "market-tile-pill-1 inline-flex items-center justify-center gap-1 px-3.5 sm:px-3 py-1 sm:py-1 rounded-xl bg-white shadow-xs border border-white/60 font-black tabular-nums transition-all",
                                        isPositive ? "text-emerald-700" : "text-rose-600"
                                    )}>
                                        {q && (
                                            <>
                                                {isPositive ? (
                                                    <TrendingUp className="size-4 shrink-0 stroke-[2.5]" />
                                                ) : (
                                                    <TrendingDown className="size-4 shrink-0 stroke-[2.5]" />
                                                )}
                                                <span className="text-sm sm:text-sm md:text-base tracking-tight shrink-0">
                                                    {isPositive ? '+' : ''}{changePct.toFixed(2)}%
                                                </span>
                                            </>
                                        )}
                                    </div>

                                    {/* Pille 2: Gewinn oder Verlust in einer Pille weiss hinterlegt */}
                                    {hasShares ? (
                                        <div className={cn(
                                            "market-tile-pill-2 inline-flex items-center justify-center gap-1 px-3 sm:px-3 py-1 sm:py-0.5 rounded-xl bg-white shadow-xs border border-white/60 font-black tabular-nums transition-all text-xs md:text-sm max-w-full truncate",
                                            totalDayChangeCHF >= 0 ? "text-emerald-700" : "text-rose-600"
                                        )}>
                                            <span>
                                                {totalDayChangeCHF >= 0 ? '+' : ''}{formatNumber(totalDayChangeCHF, 0)} CHF
                                            </span>
                                            {q && currency !== 'CHF' && (
                                                <span className="opacity-80 font-bold pl-0.5 truncate text-xs">
                                                    • {totalDayChangeNative >= 0 ? '+' : ''}{formatNumber(totalDayChangeNative, 0)} {currency}
                                                </span>
                                            )}
                                        </div>
                                    ) : (
                                        <div className={cn(
                                            "market-tile-pill-2 inline-flex items-center justify-center gap-1 px-3 sm:px-3 py-1 sm:py-0.5 rounded-xl bg-white shadow-xs border border-white/60 font-black tabular-nums transition-all text-xs md:text-sm",
                                            isPositive ? "text-emerald-700" : "text-rose-600"
                                        )}>
                                            <span>
                                                {q?.changeAmount !== undefined ? (
                                                    `${q.changeAmount >= 0 ? '+' : ''}${formatNumber(q.changeAmount, decimals)} ${currency || ''}`
                                                ) : (
                                                    isMarketOpen ? '🟢 Live-Handel' : '🔴 Schlusskurs'
                                                )}
                                            </span>
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
                )}

                {/* Empty State */}
                {activeFilter !== 'ampel' && sortedItems.length === 0 && (
                    <div className="p-8 sm:p-12 text-center rounded-2xl border border-dashed border-border/80 bg-card/40 space-y-3">
                        <p className="text-xs sm:text-sm text-muted-foreground">
                            {activeFilter === 'portfolio'
                                ? 'Noch keine Positionen im Bestand. Füge Aktien oder ETFs im Menü "Positionen" hinzu.'
                                : 'Keine Kacheln in dieser Kategorie vorhanden.'}
                        </p>
                        {activeFilter !== 'portfolio' && (
                            <button
                                onClick={() => setShowAddModal(true)}
                                className="px-4 py-2 bg-primary text-primary-foreground text-xs font-bold rounded-lg hover:bg-primary/90 transition-all"
                            >
                                + Kachel hinzufügen
                            </button>
                        )}
                    </div>
                )}

                {/* Last updated footer info */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs text-muted-foreground pt-2 border-t border-border/40">
                    <span className="flex items-center gap-1.5">
                        <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                        Live &bull; Automatische Synchronisation aktiv
                    </span>
                    {lastRefresh && (
                        <span>
                            Zuletzt aktualisiert: {lastRefresh.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                        </span>
                    )}
                </div>
            </div>

            {/* Add Item Modal */}
            {showAddModal && (
                <div className="fixed inset-0 z-[2100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
                    <div className="bg-card border border-border rounded-2xl shadow-2xl max-w-lg w-full p-4 sm:p-5 space-y-4 animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h3 className="font-bold text-base flex items-center gap-2 text-foreground">
                                <Plus className="size-4 text-primary" />
                                Markt-Kachel hinzufügen
                            </h3>
                            <button
                                onClick={() => setShowAddModal(false)}
                                className="p-1.5 hover:bg-muted rounded-full transition-colors text-muted-foreground"
                            >
                                <X className="size-4" />
                            </button>
                        </div>

                        {/* Presets selection */}
                        <div className="space-y-2">
                            <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                                Beliebte Märkte &amp; Rohstoffe
                            </label>
                            <div className="grid grid-cols-2 gap-2 max-h-48 overflow-y-auto p-1 border border-border/60 rounded-xl bg-background/50">
                                {PRESET_OPTIONS.filter(p => !items.some(i => i.symbol === p.symbol)).map(preset => (
                                    <button
                                        key={preset.symbol}
                                        type="button"
                                        onClick={() => addItem(preset)}
                                        className="text-left p-2 rounded-lg bg-card hover:bg-primary/10 border border-border/60 hover:border-primary/40 transition-colors group flex flex-col"
                                    >
                                        <span className="text-xs font-bold text-foreground group-hover:text-primary truncate">
                                            {preset.name}
                                        </span>
                                        <span className="text-xs font-mono text-muted-foreground">
                                            {preset.symbol}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Portfolio / Watchlist Stocks */}
                        {stocks && stocks.length > 0 && (
                            <div className="space-y-2 pt-2 border-t border-border/60">
                                <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                                    Aus deinem Portfolio / Watchlist
                                </label>
                                <div className="grid grid-cols-2 gap-2 max-h-36 overflow-y-auto p-1 border border-border/60 rounded-xl bg-background/50">
                                    {stocks.filter(s => !items.some(i => i.symbol === s.symbol)).map(stock => (
                                        <button
                                            key={stock.id}
                                            type="button"
                                            onClick={() => addItem({
                                                symbol: stock.symbol,
                                                name: stock.name,
                                                category: 'stocks',
                                                decimals: 2,
                                                currency: stock.currency
                                            })}
                                            className="text-left p-2 rounded-lg bg-card hover:bg-primary/10 border border-border/60 hover:border-primary/40 transition-colors group flex flex-col"
                                        >
                                            <span className="text-xs font-bold text-foreground group-hover:text-primary truncate">
                                                {stock.name}
                                            </span>
                                            <span className="text-xs font-mono text-muted-foreground">
                                                {stock.symbol}
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Custom Symbol Form */}
                        <div className="space-y-3 pt-2 border-t border-border/60">
                            <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                                Eigenes Symbol eingeben
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                                <div className="space-y-1">
                                    <label className="text-xs font-semibold text-muted-foreground">Yahoo Symbol*</label>
                                    <input
                                        type="text"
                                        placeholder="z.B. AAPL, ^GDAXI, CL=F..."
                                        value={searchSymbol}
                                        onChange={(e) => setSearchSymbol(e.target.value.toUpperCase())}
                                        className="w-full p-2 rounded-lg border border-border bg-background text-xs font-mono focus:ring-1 focus:ring-primary uppercase"
                                    />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-xs font-semibold text-muted-foreground">Name / Label (optional)</label>
                                    <input
                                        type="text"
                                        placeholder="z.B. Apple, DAX..."
                                        value={customName}
                                        onChange={(e) => setCustomName(e.target.value)}
                                        className="w-full p-2 rounded-lg border border-border bg-background text-xs focus:ring-1 focus:ring-primary"
                                    />
                                </div>
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-muted-foreground">Kategorie</label>
                                <select
                                    value={customCategory}
                                    onChange={(e) => setCustomCategory(e.target.value as any)}
                                    className="w-full p-2 rounded-lg border border-border bg-background text-xs focus:ring-1 focus:ring-primary"
                                >
                                    <option value="indices">Indizes</option>
                                    <option value="asia">Asien (Asiatische Märkte)</option>
                                    <option value="commodities">Rohstoffe</option>
                                    <option value="forex">Währungen</option>
                                    <option value="stocks">Aktien / ETFs</option>
                                    <option value="crypto">Krypto</option>
                                </select>
                            </div>
                        </div>

                        <div className="flex justify-end gap-2 pt-2 border-t border-border">
                            <button
                                type="button"
                                onClick={() => setShowAddModal(false)}
                                className="px-4 py-2 text-xs font-medium text-muted-foreground hover:bg-muted rounded-lg transition-colors"
                            >
                                Schließen
                            </button>
                            <button
                                type="button"
                                disabled={!searchSymbol.trim()}
                                onClick={() => {
                                    if (searchSymbol.trim()) {
                                        let sym = searchSymbol.trim().toUpperCase();
                                        let cat = customCategory;
                                        let name = customName.trim();
                                        let dec = cat === 'forex' || sym.includes('=X') ? 4 : 2;

                                        // Auto-normalize crypto abbreviations to CHF
                                        if (sym === 'BTC' || sym === 'BITCOIN') {
                                            sym = 'BTC-CHF';
                                            cat = 'crypto';
                                            dec = 0;
                                            if (!name) name = 'Bitcoin (CHF)';
                                        } else if (sym === 'ETH' || sym === 'ETHEREUM' || sym === 'EUTERIUM' || sym === 'ETHERIUM') {
                                            sym = 'ETH-CHF';
                                            cat = 'crypto';
                                            dec = 2;
                                            if (!name) name = 'Ethereum (CHF)';
                                        } else if (sym === 'SOL' || sym === 'SOLANA') {
                                            sym = 'SOL-USD';
                                            cat = 'crypto';
                                            dec = 2;
                                            if (!name) name = 'Solana (USD)';
                                        }

                                        // Auto-normalize forex pairs (e.g. GBP/CHF, EUR/CHF, etc.)
                                        const cleanForex = sym.replace(/[\/\-\s]/g, '');
                                        if (cleanForex === 'GBPCHF') {
                                            sym = 'GBPCHF=X';
                                            cat = 'forex';
                                            dec = 4;
                                            if (!name) name = 'GBP/CHF';
                                        } else if (cleanForex === 'CHFGBP') {
                                            sym = 'CHFGBP=X';
                                            cat = 'forex';
                                            dec = 4;
                                            if (!name) name = 'CHF/GBP';
                                        } else if (cleanForex === 'EURCHF') {
                                            sym = 'EURCHF=X';
                                            cat = 'forex';
                                            dec = 4;
                                            if (!name) name = 'EUR/CHF';
                                        } else if (cleanForex === 'CHFEUR') {
                                            sym = 'CHFEUR=X';
                                            cat = 'forex';
                                            dec = 4;
                                            if (!name) name = 'CHF/EUR';
                                        } else if (cleanForex === 'USDCHF') {
                                            sym = 'USDCHF=X';
                                            cat = 'forex';
                                            dec = 4;
                                            if (!name) name = 'USD/CHF';
                                        } else if (cleanForex === 'CHFUSD') {
                                            sym = 'CHFUSD=X';
                                            cat = 'forex';
                                            dec = 4;
                                            if (!name) name = 'CHF/USD';
                                        }

                                        addItem({
                                            symbol: sym,
                                            name: name || sym,
                                            category: cat,
                                            decimals: dec
                                        });
                                    }
                                }}
                                className="px-4 py-2 text-xs font-bold bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 disabled:opacity-50 transition-colors shadow-sm"
                            >
                                Hinzufügen
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {/* Performance Details Modal */}
            <PerformanceDetailsModal
                isOpen={showPerformanceDetails}
                onClose={() => setShowPerformanceDetails(false)}
                positions={dataPositions}
            />
        </div>
    );
}
