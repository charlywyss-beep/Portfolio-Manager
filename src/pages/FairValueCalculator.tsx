import { StockName } from '../components/StockName';
import { useState, useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { Search, TriangleAlert, Telescope, X, BookOpen, ExternalLink, Calculator, Check, ChevronDown, ChevronUp, ShieldCheck, Sparkles, Plus, Target, Lock, Radar, Coins, HelpCircle } from 'lucide-react';
import { InfoHelp } from '../components/InfoHelp';
import { BottomingPhaseCard } from '../components/BottomingPhaseCard';
import { analyzeBottomingPhase, getDailyHistoryForBottoming } from '../utils/bottomingAnalysis';
import type { ChartDataPoint } from '../services/yahoo-finance';
import { LandscapeBackButton } from '../components/LandscapeBackButton';
import { StockTypeFilter, matchesStockType, sortStocksByTypeThenName, type StockTypeFilterValue } from '../components/StockTypeFilter';
import { TradeRadarModal } from '../components/TradeRadarModal';
import { buildRadarReturnUrl, buildTradeRadar, parseRadarReturnParams, type RadarCategory, type RadarViewSnapshot } from '../utils/tradeRadar';
import { useCurrencyFormatter, convertToCHF } from '../utils/currency';
import { cn } from '../utils';
import { usePortfolio } from '../context/PortfolioContext';

import { fetchStockQuote, fetchStockAnalysis, searchStocks, fetchStockHistory } from '../services/yahoo-finance';
import { isSpotCryptoSymbol } from '../utils/market';
import { computeSmartAutoParams, applyRiskModeParams, adjustForReportingCurrency, WIDE_MOAT_QUALITY, FUNDAMENTAL_FALLBACKS, ETF_PRESETS, resolveEtfPresetEps, getEtfDistributionType, isEtfAsset, isOilEnergyStock, calculateDcfFairValue, computeStockSupportZones, saveCryptoFairValueAnchor, computeCryptoFairValueForMode } from '../utils/fairValue';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { translateSector } from '../utils/sectorTranslation';

// Helper Component for Stock Management List Items (Rich UI mimicking Kauf/Verkauf)
const StockListItem = ({ stock, onClick, subtitle }: { stock: any; onClick: () => void; subtitle?: string }) => (
    <button
        type="button"
        onClick={onClick}
        className="w-full p-3 hover:bg-muted transition-colors text-left flex items-center gap-3 border-b border-border/50 last:border-0"
    >
        {stock.logoUrl ? (
            <div className="size-10 rounded-lg p-1 bg-white border border-border flex items-center justify-center overflow-hidden">
                <img
                    src={stock.logoUrl}
                    alt={stock.name}
                    className="w-full h-full object-contain"
                />
            </div>
        ) : (
            <div className="size-10 rounded-lg bg-primary/10 flex items-center justify-center text-primary font-bold border border-primary/20">
                {stock.symbol.slice(0, 2)}
            </div>
        )}
        <div className="flex-1 min-w-0">
            <div className="font-semibold flex items-center gap-2 truncate">
                <span className="truncate">{stock.name}</span>
                {stock.type === 'etf' && <span className="shrink-0 text-xs bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-1.5 py-0.5 rounded font-bold">ETF</span>}
            </div>
            <div className="text-xs text-muted-foreground flex items-center gap-2">
                <span className="font-mono">{stock.symbol}</span>
                {subtitle && (
                    <>
                        <span className="text-muted-foreground/30">•</span>
                        <span className="font-medium text-primary/70">{subtitle}</span>
                    </>
                )}
            </div>
        </div>
        <div className="text-right shrink-0">
            <div className="font-medium text-sm">
                {stock.currentPrice?.toLocaleString('de-CH', {
                    style: 'currency',
                    currency: stock.currency === 'GBp' ? 'GBP' : (stock.currency || 'USD')
                }) || '-'}
            </div>
        </div>
    </button>
);

export function FairValueCalculator() {
    const { positions, stocks, watchlists, fixedDeposits, orderBook, updateStock, addStock, addFairValueQuickLink, removeFairValueQuickLink, refreshAllPrices, isGlobalRefreshing } = usePortfolio();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const [isTradeRadarOpen, setIsTradeRadarOpen] = useState(() => searchParams.get('radar') === 'true');
    const [radarReturnSnapshot, setRadarReturnSnapshot] = useState<RadarViewSnapshot | null>(() => parseRadarReturnParams(searchParams));
    const [, setManualBackupTick] = useState(0);

    useEffect(() => {
        const parsed = parseRadarReturnParams(searchParams);
        if (parsed) {
            setRadarReturnSnapshot(parsed);
            setIsTradeRadarOpen(true);
        }
    }, [searchParams]);

    const backButtonTitle = radarReturnSnapshot
        ? (radarReturnSnapshot.mode === 'sell' ? 'Zurück zum Verkaufs-Radar' : 'Zurück zum Kauf-Radar')
        : searchParams.get('from') === 'radar'
            ? (searchParams.get('radarMode') === 'sell' ? 'Zurück zum Verkaufs-Radar' : 'Zurück zum Kauf-Radar')
            : searchParams.get('from') === 'watchlist-performance'
                ? 'Zurück zur Watchlist Performance'
                : searchParams.get('from') === 'watchlist'
                    ? 'Zurück zur Watchlist'
                    : searchParams.get('from') === 'portfolio'
                        ? 'Zurück zu Positionen'
                        : searchParams.get('from') === 'calculator'
                            ? 'Zurück zu Kauf / Verkauf'
                            : searchParams.get('from') === 'dividends'
                                ? 'Zurück zu Dividenden'
                                : searchParams.get('from') === 'exchange-rates'
                                    ? 'Zurück zu Finanz Rechner'
                                    : 'Zurück';

    const handleBack = () => {
        if (radarReturnSnapshot) {
            setIsTradeRadarOpen(true);
            return;
        }
        const from = searchParams.get('from');
        if (from === 'radar') {
            const returnTo = searchParams.get('returnTo') || '/calculator';
            const mode: 'buy' | 'sell' = searchParams.get('radarMode') === 'sell' ? 'sell' : 'buy';
            const sourceFilter = searchParams.get('radarSource') || (mode === 'sell' ? 'portfolio_all' : 'all');
            const category = (searchParams.get('radarCategory') as RadarCategory) || 'all_assets';
            const highlightSymbol = selectedSymbol || searchParams.get('stock') || searchParams.get('radarHighlight') || undefined;
            navigate(buildRadarReturnUrl(returnTo, { mode, sourceFilter, category, highlightSymbol }));
        } else if (from === 'watchlist-performance') {
            navigate('/watchlist?openPerformance=true');
        } else if (from === 'watchlist') {
            navigate('/watchlist');
        } else if (from === 'portfolio') {
            navigate('/portfolio');
        } else if (from === 'calculator') {
            navigate('/calculator');
        } else if (from === 'dividends') {
            navigate('/dividends');
        } else if (from === 'exchange-rates') {
            navigate('/exchange-rates');
        } else if (window.history.length > 1) {
            navigate(-1);
        } else {
            navigate('/portfolio');
        }
    };

    // Search State
    const [searchTerm, setSearchTerm] = useState('');
    const [searchResults, setSearchResults] = useState<any[]>([]);
    const [isSearching, setIsSearching] = useState(false);

    // Helper to clean names for more accurate external searches (e.g. "Nestle SA" -> "Nestle", "NESN.SW" -> "Nestle")
    // Helper to clean names for more accurate external searches (e.g. "Nestle SA" -> "Nestle", "Shell Plc Reg Shs" -> "Shell")
    const getCleanSearchName = (name: string) => {
        if (!name) return '';

        // 0. Remove newlines and tabs immediately
        let cleaned = name.replace(/[\n\r\t]/g, ' ').replace(/\s+/g, ' ').trim();

        // 1. Only split at dot if it looks like a technical ticker (no spaces, short)
        if (!cleaned.includes(' ') && cleaned.includes('.') && cleaned.length < 10) {
            cleaned = cleaned.split('.')[0];
        }

        // 2. Remove common corporate/technical suffixes (case insensitive)
        const suffixes = [
            'SA', 'AG', 'INC', 'CORP', 'LTD', 'PLC', 'NV', 'SE', 'SPA', 'PTY',
            'LIMITED', 'CORPORATION', 'HOLDINGS', 'HOLDING', 'GROUP', 'GMBH', 'KGAA',
            'SOLUTIONS', 'SYSTEMS', 'INDUSTRIES', 'S\\.A\\.', 'A\\.G\\.', 'N\\.V\\.', 'S\\.E\\.', 'S\\.P\\.A\\.',
            'REG', 'SHS', 'SPON', 'ADR', 'GDR', 'ORD', 'ORDINARY', 'REGISTERED', 'REGS', 'REGD'
        ];

        const suffixPattern = suffixes.join('|');
        const suffixRegex = new RegExp(`\\s+(${suffixPattern})\\.?(?=\\s|$)`, 'gi');

        // Apply multiple times to handle stacked suffixes like "Plc Reg Shs"
        cleaned = cleaned.replace(suffixRegex, ' ').trim();
        cleaned = cleaned.replace(suffixRegex, ' ').trim();
        cleaned = cleaned.replace(suffixRegex, ' ').trim();

        // 3. Remove parentheses content (e.g. "Nestle (NESN)" or "Nestle(NESN)" -> "Nestle")
        cleaned = cleaned.replace(/\s?\(.*\)/g, '');

        return cleaned.trim();
    };
    const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
    const [showStockList, setShowStockList] = useState(false);
    const [typeFilter, setTypeFilter] = useState<StockTypeFilterValue>('all');
    const searchRef = useRef<HTMLDivElement>(null);

    // Data State
    const [loadingData, setLoadingData] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [quote, setQuote] = useState<any>(null);
    const [analysis, setAnalysis] = useState<any>(null);

    // Calculator Inputs
    const [eps, setEps] = useState<number | string>(0);
    const [growthRate, setGrowthRate] = useState<number | string>(6); // %
    const [pe, setPe] = useState<number | string>(15);
    const [pe5Year, setPe5Year] = useState<number>(15);
    const [pe10Year, setPe10Year] = useState<number>(13.5);
    const [selectedPeHorizon, setSelectedPeHorizon] = useState<'5Y' | '10Y' | 'custom'>('5Y');
    const [dividendYield, setDividendYield] = useState<number | string>(0);
    const [discountRate, setDiscountRate] = useState<number | string>(8); // % (MARR)
    const [mos, setMos] = useState<number | string>(20); // % Margin of Safety
    const [epsSourceLabel, setEpsSourceLabel] = useState<string>('TTM');
    const { rates: fxRates } = useExchangeRates();
    // Wraps computeSmartAutoParams: converts EPS from reporting currency (e.g. USD) into quote currency (e.g. CHF)
    const computeSmartAutoParamsFx = (q: any, a: any, s: any, sym: string, m: any) => {
        const adj = adjustForReportingCurrency(q, a, fxRates as any, sym);
        const baseMode = m === 'risk' ? 'conservative' : m;
        const result = computeSmartAutoParams(adj.quote, adj.analysis, s, sym, baseMode, fxRates as any);
        if (m === 'risk') {
            return {
                ...applyRiskModeParams(result),
                growthLabel: 'Risiko-Dämpfung (-25% Wachst., +10% Marge)',
            };
        }
        return result;
    };
    const [growthSourceLabel, setGrowthSourceLabel] = useState<string>('Auto-Schätzung');
    const [isSavedForStock, setIsSavedForStock] = useState<boolean>(false);
    const [maxPositionPct, setMaxPositionPct] = useState<number>(() => {
        try {
            const saved = Number(localStorage.getItem('fair_value_max_pos_pct'));
            if ([5, 8, 10, 15].includes(saved)) return saved;
        } catch {}
        return 10;
    });
    const handleSelectMaxPositionPct = (pct: number) => {
        setMaxPositionPct(pct);
        try {
            localStorage.setItem('fair_value_max_pos_pct', String(pct));
        } catch {}
    };
    const [valuationProfile, setValuationProfile] = useState<'conservative' | 'quality' | 'risk'>('conservative');

    // Persistence Ref to avoid cycles
    const isRestoring = useRef(false);
    const [showGuide, setShowGuide] = useState(false);
    const [showAddLinkModal, setShowAddLinkModal] = useState(false);
    const [newLinkUrl, setNewLinkUrl] = useState('');
    const [newLinkLabel, setNewLinkLabel] = useState('');

    const preferredStockId = searchParams.get('stockId') || '';

    const currentStock = useMemo(() => {
        if (!selectedSymbol) return null;
        const symLower = selectedSymbol.trim().toLowerCase();
        if (preferredStockId) {
            const exact = stocks.find(s => String(s.id) === preferredStockId && s.symbol.trim().toLowerCase() === symLower);
            if (exact) return exact;
        }
        return stocks.find(s => s.symbol.trim().toLowerCase() === symLower) || null;
    }, [stocks, selectedSymbol, preferredStockId]);

    // Krypto-Bewertungsmodus (echte 200-Wochen-Linie, SMA 200, Zyklus-Drawdown & ETH/BTC-Ratio statt EPS/KGV)
    const isCryptoAsset = isSpotCryptoSymbol(selectedSymbol || '');
    const cryptoCoinBase = useMemo(() => {
        const clean = (selectedSymbol || '').trim().toUpperCase();
        const m = /^([A-Z0-9]+)-(CHF|USD|EUR|GBP)$/.exec(clean);
        return m ? m[1] : clean;
    }, [selectedSymbol]);

    const [cryptoHistoryMetrics, setCryptoHistoryMetrics] = useState<{
        sma200W: number;
        sma200D: number;
        sma50D: number;
        cycleHigh: number;
        cycleLow: number;
        weeksCount: number;
        ethBtcRatio: number | null;
        loading: boolean;
    } | null>(null);

    // 1J-Tageshistorie für Bodenbildung & Trendwende (nutzt gemeinsamen 15-Min-Cache mit StockDetail)
    const [bottomingDailyData, setBottomingDailyData] = useState<ChartDataPoint[] | null>(null);
    const [bottomingLoading, setBottomingLoading] = useState(false);

    useEffect(() => {
        if (!selectedSymbol) {
            setBottomingDailyData(null);
            return;
        }
        let cancelled = false;
        setBottomingLoading(true);
        getDailyHistoryForBottoming(selectedSymbol).then(pts => {
            if (!cancelled) {
                setBottomingDailyData(pts);
                setBottomingLoading(false);
            }
        });
        return () => { cancelled = true; };
    }, [selectedSymbol]);

    const bottomingAnalysis = useMemo(() => {
        if (!selectedSymbol || !bottomingDailyData || bottomingDailyData.length < 30) return null;
        const curr = quote?.currency || currentStock?.currency || 'CHF';
        return analyzeBottomingPhase(bottomingDailyData, selectedSymbol, curr, quote?.price);
    }, [selectedSymbol, bottomingDailyData, quote?.currency, quote?.price, currentStock?.currency]);

    useEffect(() => {
        if (!isCryptoAsset || !selectedSymbol) {
            setCryptoHistoryMetrics(null);
            return;
        }
        let cancelled = false;
        setCryptoHistoryMetrics(prev => prev ? { ...prev, loading: true } : {
            sma200W: 0,
            sma200D: 0,
            sma50D: 0,
            cycleHigh: 0,
            cycleLow: 0,
            weeksCount: 0,
            ethBtcRatio: null,
            loading: true
        });

        const loadCryptoHistory = async () => {
            try {
                const histRes = await fetchStockHistory(selectedSymbol, '5Y');
                const pts = (histRes?.data || []).filter(p => typeof p.value === 'number' && Number.isFinite(p.value) && p.value > 0);
                const curP = quote?.price || currentStock?.currentPrice || (pts.length > 0 ? pts[pts.length - 1].value : 0);

                let sma200W = 0;
                let sma200D = (quote as any)?.twoHundredDayAverage ?? currentStock?.twoHundredDayAverage ?? 0;
                let sma50D = (quote as any)?.fiftyDayAverage ?? currentStock?.fiftyDayAverage ?? 0;
                let cycleHigh = Math.max(curP, (quote as any)?.fiftyTwoWeekHigh ?? currentStock?.fiftyTwoWeekHigh ?? 0);
                let cycleLow = curP > 0 ? curP : 0;

                if (pts.length > 0) {
                    const tail200 = pts.slice(-200);
                    sma200W = tail200.reduce((acc, p) => acc + p.value, 0) / tail200.length;

                    if (!(sma200D > 0)) {
                        const tail29 = pts.slice(-29); // ~200 Kalendertage/Handelstage in Wochen
                        sma200D = tail29.reduce((acc, p) => acc + p.value, 0) / tail29.length;
                    }
                    if (!(sma50D > 0)) {
                        const tail7 = pts.slice(-7); // ~50 Tage in Wochen
                        sma50D = tail7.reduce((acc, p) => acc + p.value, 0) / tail7.length;
                    }
                    const histMax = Math.max(...pts.map(p => p.value));
                    const histMin = Math.min(...pts.map(p => p.value));
                    cycleHigh = Math.max(cycleHigh, histMax);
                    cycleLow = cycleLow > 0 ? Math.min(cycleLow, histMin) : histMin;
                }

                let ethBtcRatio: number | null = null;
                if (cryptoCoinBase === 'ETH' && curP > 0) {
                    try {
                        const btcPair = selectedSymbol.toUpperCase().endsWith('-CHF') ? 'BTC-CHF' : 'BTC-USD';
                        const btcQ = await fetchStockQuote(btcPair);
                        if (btcQ && typeof btcQ.price === 'number' && btcQ.price > 0) {
                            ethBtcRatio = curP / btcQ.price;
                        }
                    } catch {
                        // optional
                    }
                }

                if (!cancelled) {
                    if (sma200W > 0 || sma200D > 0) {
                        saveCryptoFairValueAnchor(selectedSymbol, sma200W, sma200D);
                    }
                    setCryptoHistoryMetrics({
                        sma200W,
                        sma200D,
                        sma50D,
                        cycleHigh,
                        cycleLow,
                        weeksCount: Math.min(200, pts.length),
                        ethBtcRatio,
                        loading: false
                    });
                }
            } catch {
                if (!cancelled) {
                    setCryptoHistoryMetrics(prev => prev ? { ...prev, loading: false } : null);
                }
            }
        };

        loadCryptoHistory();
        return () => { cancelled = true; };
    }, [isCryptoAsset, selectedSymbol, cryptoCoinBase, quote?.price, (quote as any)?.twoHundredDayAverage, (quote as any)?.fiftyDayAverage]);

    // Kauflimit & Verkaufslimit state for direct transfer to Kursdaten, Watchlist & Radar
    const [buyLimitInput, setBuyLimitInput] = useState('');
    const [buyLimitSavedToast, setBuyLimitSavedToast] = useState(false);
    const [sellLimitInput, setSellLimitInput] = useState('');
    const [sellLimitSavedToast, setSellLimitSavedToast] = useState(false);
    const [sellPremiumPct, setSellPremiumPct] = useState<number>(30);
    const [isRatingHovered, setIsRatingHovered] = useState(false);

    // Default sell overvaluation premium synced to valuation profile & ETF/Stock type
    useEffect(() => {
        const isCurrentEtf = isEtfAsset(currentStock, quote, selectedSymbol);
        if (isCurrentEtf) {
            const numDiv = typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : Number(dividendYield) || 0;
            const etfDist = getEtfDistributionType(currentStock, quote, selectedSymbol, numDiv);
            // Thesaurierende ETFs wachsen durch wiederangelegte Dividenden schneller im Kurs mit -> weiteres Rebalancing-Ziel
            setSellPremiumPct(etfDist === 'accumulating' ? 35 : 25);
        } else {
            setSellPremiumPct(valuationProfile === 'quality' ? 30 : 25);
        }
    }, [valuationProfile, selectedSymbol, currentStock?.type, quote?.name]);

    useEffect(() => {
        if (currentStock?.sellLimit && currentStock.sellLimit > 0) {
            setSellLimitInput(currentStock.sellLimit.toString());
        } else {
            const symKey = selectedSymbol ? selectedSymbol.toUpperCase() : '';
            let savedSellLimit: number | undefined;
            try {
                const mapRaw = localStorage.getItem('fair_value_params_map');
                if (mapRaw && symKey) {
                    const map = JSON.parse(mapRaw);
                    if (map[symKey]?.sellLimit) {
                        savedSellLimit = Number(map[symKey].sellLimit);
                    }
                }
            } catch {}
            if (savedSellLimit && savedSellLimit > 0) {
                setSellLimitInput(savedSellLimit.toString());
            } else {
                setSellLimitInput('');
            }
        }
    }, [currentStock?.id, currentStock?.sellLimit, selectedSymbol]);

    useEffect(() => {
        if (currentStock?.targetPrice) {
            setBuyLimitInput(currentStock.targetPrice.toString());
        } else {
            const symKey = selectedSymbol ? selectedSymbol.toUpperCase() : '';
            let savedTargetPrice: number | undefined;
            try {
                const mapRaw = localStorage.getItem('fair_value_params_map');
                if (mapRaw && symKey) {
                    const map = JSON.parse(mapRaw);
                    if (map[symKey]?.targetPrice) {
                        savedTargetPrice = Number(map[symKey].targetPrice);
                    }
                }
            } catch {}
            if (savedTargetPrice && savedTargetPrice > 0) {
                setBuyLimitInput(savedTargetPrice.toString());
            } else {
                setBuyLimitInput('');
            }
        }
    }, [currentStock?.id, currentStock?.targetPrice, selectedSymbol]);

    const handleSaveBuyLimit = (valToSave?: string, explicitSource?: 'conservative' | 'quality' | 'risk' | 'fairValue' | 'manual') => {
        const raw = valToSave !== undefined ? valToSave : buyLimitInput;
        const parsed = parseFloat(raw.replace(/['\s]/g, '').replace(',', '.'));
        const newLimit = !isNaN(parsed) && parsed > 0 ? parsed : undefined;

        let resolvedType: 'conservative' | 'quality' | 'risk' | 'fairValue' | 'manual' = 'manual';
        if (newLimit) {
            if (explicitSource) {
                resolvedType = explicitSource;
            } else if (Math.abs(newLimit - calculation.buyPrice) <= 0.05) {
                resolvedType = isSavedForStock ? 'manual' : valuationProfile;
            } else if (Math.abs(newLimit - calculation.fairValue) <= 0.05) {
                resolvedType = 'fairValue';
            } else if (currentStock?.targetPrice && Math.abs(newLimit - currentStock.targetPrice) <= 0.05 && currentStock.targetPriceType) {
                resolvedType = currentStock.targetPriceType;
            } else {
                resolvedType = 'manual';
            }
        }

        const matchingStocks = selectedSymbol
            ? stocks.filter(s => s.symbol.trim().toLowerCase() === selectedSymbol.trim().toLowerCase())
            : [];
        const fallbackParams = {
            eps: parseFloat(String(eps)) || 0,
            growthRate: parseFloat(String(growthRate)) || 0,
            pe: parseFloat(String(pe)) || 0,
            dividendYield: parseFloat(String(dividendYield)) || 0,
            discountRate: parseFloat(String(discountRate)) || 8,
            mos: parseFloat(String(mos)) || 20,
        };
        if (matchingStocks.length === 0 && selectedSymbol) {
            addStock({
                symbol: selectedSymbol,
                name: quote?.name || selectedSymbol,
                currentPrice: quote?.price || 0,
                previousClose: quote?.previousClose || 0,
                currency: quote?.currency || 'USD',
                sector: quote?.sector || 'Allgemein',
                targetPrice: newLimit,
                targetPriceType: newLimit ? resolvedType : undefined,
                fairValue: calculation.fairValue
            });
        } else {
            for (const matched of matchingStocks) {
                updateStock(matched.id, {
                    targetPrice: newLimit,
                    targetPriceType: newLimit ? resolvedType : undefined,
                    fairValue: calculation.fairValue,
                    fairValueParams: {
                        ...(matched.fairValueParams || fallbackParams),
                        valuationMode: isSavedForStock ? 'manual' : valuationProfile,
                        ...(resolvedType === 'manual' ? { manualTargetPrice: newLimit } : {})
                    }
                });
            }
        }

        if (selectedSymbol) {
            try {
                const key = selectedSymbol.toUpperCase();
                const mapRaw = localStorage.getItem('fair_value_params_map');
                const map = mapRaw ? JSON.parse(mapRaw) : {};
                map[key] = {
                    ...map[key],
                    valuationMode: isSavedForStock ? 'manual' : valuationProfile,
                    targetPrice: newLimit,
                    targetPriceType: newLimit ? resolvedType : undefined,
                    fairValue: calculation.fairValue,
                    ...(resolvedType === 'manual' ? { manualTargetPrice: newLimit } : {})
                };
                localStorage.setItem('fair_value_params_map', JSON.stringify(map));
            } catch {}
        }

        setBuyLimitInput(newLimit ? newLimit.toString() : '');
        setBuyLimitSavedToast(true);
        setTimeout(() => setBuyLimitSavedToast(false), 2500);
    };

    const handleSaveSellLimit = (valToSave?: string, explicitSource?: 'conservative' | 'quality' | 'risk' | 'manual') => {
        const raw = valToSave !== undefined ? valToSave : sellLimitInput;
        const parsed = parseFloat(raw.replace(/['\s]/g, '').replace(',', '.'));
        const newSellLimit = !isNaN(parsed) && parsed > 0 ? parseFloat(parsed.toFixed(2)) : undefined;

        let resolvedSellType: 'conservative' | 'quality' | 'risk' | 'manual' = 'manual';
        if (newSellLimit) {
            if (explicitSource) {
                resolvedSellType = explicitSource;
            } else if (calculation.sellPrice > 0 && Math.abs(newSellLimit - calculation.sellPrice) <= 0.05) {
                resolvedSellType = isSavedForStock ? 'manual' : valuationProfile;
            } else if (currentStock?.sellLimit && Math.abs(newSellLimit - currentStock.sellLimit) <= 0.05 && (currentStock.sellLimitType || currentStock.fairValueParams?.sellLimitType)) {
                resolvedSellType = (currentStock.sellLimitType || currentStock.fairValueParams?.sellLimitType) as any;
            } else {
                resolvedSellType = 'manual';
            }
        }

        const matchingStocks = selectedSymbol
            ? stocks.filter(s => s.symbol.trim().toLowerCase() === selectedSymbol.trim().toLowerCase())
            : [];
        const fallbackParams = {
            eps: parseFloat(String(eps)) || 0,
            growthRate: parseFloat(String(growthRate)) || 0,
            pe: parseFloat(String(pe)) || 0,
            dividendYield: parseFloat(String(dividendYield)) || 0,
            discountRate: parseFloat(String(discountRate)) || 8,
            mos: parseFloat(String(mos)) || 20,
        };
        if (matchingStocks.length === 0 && selectedSymbol && newSellLimit) {
            addStock({
                symbol: selectedSymbol,
                name: quote?.name || selectedSymbol,
                currentPrice: quote?.price || 0,
                previousClose: quote?.previousClose || 0,
                currency: quote?.currency || 'USD',
                sector: quote?.sector || 'Allgemein',
                sellLimit: newSellLimit,
                sellLimitType: resolvedSellType,
                fairValue: calculation.fairValue
            });
        } else {
            for (const matched of matchingStocks) {
                updateStock(matched.id, {
                    sellLimit: newSellLimit,
                    sellLimitType: newSellLimit ? resolvedSellType : undefined,
                    fairValue: calculation.fairValue,
                    fairValueParams: {
                        ...(matched.fairValueParams || fallbackParams),
                        sellLimitType: newSellLimit ? resolvedSellType : undefined,
                        ...(newSellLimit && resolvedSellType === 'manual' ? { manualSellLimit: newSellLimit } : {})
                    }
                });
            }
        }

        if (selectedSymbol) {
            try {
                const key = selectedSymbol.toUpperCase();
                const mapRaw = localStorage.getItem('fair_value_params_map');
                const map = mapRaw ? JSON.parse(mapRaw) : {};
                map[key] = {
                    ...map[key],
                    sellLimit: newSellLimit,
                    sellLimitType: newSellLimit ? resolvedSellType : undefined,
                    ...(newSellLimit && resolvedSellType === 'manual' ? { manualSellLimit: newSellLimit } : {}),
                    fairValue: calculation.fairValue
                };
                localStorage.setItem('fair_value_params_map', JSON.stringify(map));
            } catch {}
        }

        setSellLimitInput(newSellLimit ? newSellLimit.toString() : '');
        setSellLimitSavedToast(true);
        setTimeout(() => setSellLimitSavedToast(false), 2500);
    };

    // Helper: Read/Write per-symbol parameters in localStorage
    const getSavedSymbolParams = (sym: string) => {
        try {
            const key = sym.toUpperCase();
            const mapRaw = localStorage.getItem('fair_value_params_map');
            if (mapRaw) {
                const map = JSON.parse(mapRaw);
                if (map[key] && Number(map[key].eps) > 0) {
                    return map[key];
                }
            }
        } catch (e) {
            console.warn('Failed to read fair_value_params_map', e);
        }
        return null;
    };

    const isAccidentalCrossCopy = (sym: string | null, p: any) => {
        if (!sym || !p) return false;
        const symUpper = sym.toUpperCase();
        // Detect MSFT values (17.95 EPS / 0.79% Div) accidentally copied onto another stock during async loading
        if (symUpper !== 'MSFT' && Math.abs(Number(p.eps) - 17.95) < 0.02 && Math.abs(Number(p.dividendYield) - 0.79) < 0.02) {
            return true;
        }
        return false;
    };

    const getCustomBackupForSymbol = (sym: string | null) => {
        if (!sym) return null;
        try {
            const key = sym.toUpperCase();
            const mapRaw = localStorage.getItem('fair_value_params_map');
            if (mapRaw) {
                const map = JSON.parse(mapRaw);
                if (map[key]) {
                    const cb = map[key].customBackup;
                    if (cb && Number(cb.eps) > 0 && !isAccidentalCrossCopy(sym, cb)) {
                        return cb;
                    }
                    return null;
                }
            }
        } catch (e) {
            console.warn('Failed to read customBackup from localStorage', e);
        }
        const existingStock = stocks.find(s => s.symbol.toLowerCase() === sym.toLowerCase());
        const stockCb = existingStock?.fairValueParams?.customBackup;
        if (stockCb && Number(stockCb.eps) > 0 && !isAccidentalCrossCopy(sym, stockCb)) {
            return stockCb;
        }
        if (existingStock?.fairValueParams?.isCustom && Number(existingStock.fairValueParams.eps) > 0 && !isAccidentalCrossCopy(sym, existingStock.fairValueParams)) {
            return existingStock.fairValueParams;
        }
        return null;
    };

    const saveSymbolParamsToLocal = (sym: string, params: { eps: number; growthRate: number; pe: number; dividendYield: number; discountRate: number; mos: number; isCustom?: boolean; customBackup?: any; clearCustomBackup?: boolean; valuationMode?: 'conservative' | 'quality' | 'risk'; peHorizon?: '5Y' | '10Y' | 'custom' }) => {
        try {
            const key = sym.toUpperCase();
            const mapRaw = localStorage.getItem('fair_value_params_map');
            const map = mapRaw ? JSON.parse(mapRaw) : {};
            const now = new Date().toISOString();
            const prevEntry = map[key] || {};
            const validPrevBackup = prevEntry.customBackup && !isAccidentalCrossCopy(sym, prevEntry.customBackup) ? prevEntry.customBackup : undefined;
            const validPrevAsBackup = prevEntry.isCustom && Number(prevEntry.eps) > 0 && !isAccidentalCrossCopy(sym, prevEntry) ? {
                eps: prevEntry.eps,
                growthRate: prevEntry.growthRate,
                pe: prevEntry.pe,
                dividendYield: prevEntry.dividendYield,
                discountRate: prevEntry.discountRate,
                mos: prevEntry.mos,
                peHorizon: prevEntry.peHorizon || prevEntry.customBackup?.peHorizon,
                updatedAt: prevEntry.updatedAt || now
            } : undefined;

            const nextCustomBackup = params.clearCustomBackup
                ? undefined
                : params.isCustom
                    ? {
                        eps: params.eps,
                        growthRate: params.growthRate,
                        pe: params.pe,
                        dividendYield: params.dividendYield,
                        discountRate: params.discountRate,
                        mos: params.mos,
                        peHorizon: params.peHorizon || prevEntry.customBackup?.peHorizon,
                        updatedAt: now
                    }
                    : (params.customBackup || validPrevBackup || validPrevAsBackup);

            const { clearCustomBackup, ...restParams } = params;
            const { customBackup: _droppedBackup, ...prevWithoutBackup } = prevEntry;
            map[key] = {
                ...prevWithoutBackup,
                ...restParams,
                ...(nextCustomBackup ? { customBackup: nextCustomBackup } : {}),
                updatedAt: now
            };
            localStorage.setItem('fair_value_params_map', JSON.stringify(map));
        } catch (e) {
            console.warn('Failed to write fair_value_params_map', e);
        }
    };

    const isStaleAutoDefault = (sym: string, params: any) => {
        if (!params || Number(params.eps) <= 0) return true;
        // Clean up accidental cross-stock copy from async loading race condition
        if (isAccidentalCrossCopy(sym, params)) return true;
        // One-time heal: auto-saved (non-manual) params from before the EPS reporting-currency fix are stale
        if (!params.isCustom && (!params.updatedAt || new Date(params.updatedAt).getTime() < new Date('2026-10-28T20:06:00Z').getTime())) return true;
        // Currency distortion: saved EPS in a different currency than the quote (e.g. TSM: 327 TWD vs. 439 USD => P/E 1.3)
        const knownPriceForSym = stocks.find(s => s.symbol.toLowerCase() === sym.toLowerCase())?.currentPrice || 0;
        if (knownPriceForSym > 0 && knownPriceForSym / Number(params.eps) < 2.5) return true;
        if (!params.isCustom && knownPriceForSym > 0 && knownPriceForSym / Number(params.eps) > 150) return true;
        const symUpper = sym.toUpperCase();

        // 1. Currency Mismatch & Extreme Distortion Auto-Heals
        // (Must be checked BEFORE `params.isCustom` because clicking buttons like 5J/10J previously marked cached params as custom!)
        if ((symUpper === 'NVO' || symUpper === 'NOVO-B.CO' || symUpper === 'NOVO-B')) {
            if (Number(params.eps) > 10) return true;
            if (Number(params.dividendYield) < 3.0) return true;
            if (Number(params.pe) === 20 && Number(params.growthRate) === 14 && Math.abs(Number(params.eps) - 3.85) < 0.1) return true;
        }
        if ((symUpper.startsWith('BRK-') || symUpper.startsWith('BRK.') || symUpper === 'BRK') && Number(params.eps) > 30) {
            return true;
        }

        // Never overwrite legitimate parameters that the user manually edited!
        if (params.isCustom) return false;

        // Auto-apply 10J Ø cycle multiple for oil & energy stocks when switching stocks
        const matchedStockForOil = stocks.find(s => s.symbol.toLowerCase() === sym.toLowerCase());
        if (isOilEnergyStock(matchedStockForOil, null, sym) && params.peHorizon !== '10Y') {
            return true;
        }

        // Auto-heal stale non-custom preset params when FUNDAMENTAL_FALLBACKS was updated (e.g. ZURN.SW 2026 EPS/PE)
        const fundPreset = FUNDAMENTAL_FALLBACKS[symUpper];
        if (fundPreset && (
            Math.abs(Number(params.eps) - fundPreset.eps) > 0.05 ||
            ((symUpper === 'ZURN.SW' || symUpper === 'ZURN') && params.valuationMode !== 'quality' && Number(params.pe) < 13.9)
        )) {
            return true;
        }

        // Auto-heal stale default params for ETFs (upgrade old price/18 or missing Acc/Dist split)
        const etfPreset = ETF_PRESETS[symUpper];
        if (etfPreset) {
            const expectedGrowth = params.valuationMode === 'quality' ? etfPreset.growthB : etfPreset.growthA;
            const resolvedPreset = resolveEtfPresetEps(etfPreset, matchedStockForOil?.currency || etfPreset.quoteCurrency, fxRates as any);
            if (
                Math.abs(Number(params.eps) - resolvedPreset.eps) > 0.08 ||
                (params.valuationMode !== 'risk' && Math.abs(Number(params.growthRate) - expectedGrowth) > 0.25) ||
                (etfPreset.distribution === 'accumulating' && Number(params.dividendYield || 0) > 0.05) ||
                (etfPreset.distribution === 'distributing' && Number(params.dividendYield || 0) === 0 && (etfPreset.fallbackDiv || 0) > 0)
            ) {
                return true;
            }
        } else if (isEtfAsset(matchedStockForOil, null, sym)) {
            const etfDist = getEtfDistributionType(matchedStockForOil, null, sym, Number(params.dividendYield || 0));
            if (etfDist === 'accumulating' && params.valuationMode !== 'risk' && Number(params.growthRate) < 7.5) {
                return true;
            }
        }

        // Auto-heal stale default params for stocks with curated fundamental fallbacks (e.g. old Yahoo raw EPS or 0% dividend)
        const preset = FUNDAMENTAL_FALLBACKS[symUpper];
        if (preset) {
            if (Math.abs(Number(params.eps) - preset.eps) > 0.05 || (preset.div !== undefined && Math.abs(Number(params.dividendYield || 0) - preset.div) > 0.05)) {
                return true;
            }
        }
        // Upgrade previously auto-populated Nestlé (3.51 / 6 / 15 or auto 20% MoS) to 15% MoS
        if (symUpper === 'NESN.SW' || symUpper === 'NESN') {
            if (Math.abs(Number(params.eps) - 3.51) < 0.05 && Number(params.pe) === 15) return true;
            if (Math.abs(Number(params.eps) - 4.6) < 0.05 && Number(params.pe) === 20 && Number(params.mos) === 20) return true;
        }
        // Upgrade previously auto-populated BAT (2% growth / 13.5 PE from unadjusted GBp PE)
        if (symUpper === 'BATS.L' && Number(params.growthRate) === 2 && Number(params.pe) === 13.5) {
            return true;
        }
        // Upgrade previously auto-populated Nestlé (PE > 17.5)
        if (symUpper === 'NESN.SW' || symUpper === 'NESN') {
            if (Number(params.pe) > 17.5) return true;
        }
        // Upgrade previously auto-populated Amazon (old 12.5 EPS or out-of-range PE)
        if (symUpper === 'AMZN') {
            if (Math.abs(Number(params.eps) - 12.5) < 0.25 || Number(params.pe) > 25.5) {
                return true;
            }
        }
        // Upgrade previously auto-populated Microsoft (PE > 20.5)
        if (symUpper === 'MSFT') {
            if (Number(params.pe) > 20.5) {
                return true;
            }
        }
        // Auto-heal legacy 100x-inflated dividendYield in cached auto params (e.g. MU 0.09% -> 9.00%)
        if (
            matchedStockForOil?.dividendAmount && matchedStockForOil.dividendAmount > 0 &&
            matchedStockForOil.currentPrice > 0 &&
            matchedStockForOil.dividendFrequency !== 'none' &&
            (!matchedStockForOil.dividendCurrency || matchedStockForOil.dividendCurrency === matchedStockForOil.currency)
        ) {
            const freqF = matchedStockForOil.dividendFrequency === 'monthly' ? 12
                : matchedStockForOil.dividendFrequency === 'quarterly' ? 4
                : matchedStockForOil.dividendFrequency === 'semi-annually' ? 2
                : 1;
            const mathY = ((matchedStockForOil.dividendAmount * freqF) / matchedStockForOil.currentPrice) * 100;
            const cachedDiv = Number(params.dividendYield || 0);
            if (mathY > 0 && mathY < 0.5 && cachedDiv > 0) {
                const ratio = cachedDiv / mathY;
                if (ratio > 60 && ratio < 140) return true;
            }
        }
        return false;
    };

    // Handler: Force re-apply automatic realistic values for current stock (while keeping manual values in backup!)
    const applyAutoValues = (mode: 'conservative' | 'quality' | 'risk' = valuationProfile) => {
        if (!selectedSymbol) return;
        setValuationProfile(mode);
        const existingStock = stocks.find(s => s.symbol.toLowerCase() === selectedSymbol.toLowerCase());
        // Ensure current manual edits are backed up before switching to Auto-Werte
        if (isSavedForStock) {
            const numEps = typeof eps === 'string' ? parseFloat(eps) || 0 : eps;
            const numGrowth = typeof growthRate === 'string' ? parseFloat(growthRate) || 0 : growthRate;
            const numPe = typeof pe === 'string' ? parseFloat(pe) || 0 : pe;
            const numDiv = typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : dividendYield;
            const numDisc = typeof discountRate === 'string' ? parseFloat(discountRate) || 0 : discountRate;
            const numMos = typeof mos === 'string' ? parseFloat(mos) || 0 : mos;
            if (numEps > 0) {
                saveSymbolParamsToLocal(selectedSymbol, {
                    eps: numEps,
                    growthRate: numGrowth,
                    pe: numPe,
                    dividendYield: numDiv,
                    discountRate: numDisc,
                    mos: numMos,
                    isCustom: true,
                    valuationMode: mode,
                    peHorizon: selectedPeHorizon
                });
            }
        }
        const smart = computeSmartAutoParamsFx(quote, analysis, existingStock, selectedSymbol, mode);
        setEps(smart.eps);
        setGrowthRate(smart.growthRate);
        const pe5 = (smart as any).pe5 || smart.pe;
        const pe10 = (smart as any).pe10 || smart.pe;
        setPe5Year(pe5);
        setPe10Year(pe10);
        const isEtf = isEtfAsset(existingStock, quote, selectedSymbol);
        const defaultHorizon: '5Y' | '10Y' = (smart as any).peHorizon || (isEtf ? '10Y' : '5Y');
        const defaultPe = defaultHorizon === '10Y' ? pe10 : pe5;
        setSelectedPeHorizon(defaultHorizon);
        setPe(defaultPe);
        setDividendYield(smart.dividendYield);
        setDiscountRate(smart.discountRate);
        setMos(smart.mos);
        setEpsSourceLabel(smart.epsLabel);
        setGrowthSourceLabel(smart.growthLabel);
        setIsSavedForStock(false);
    };

    // Handler: Restore the user's previously entered manual values for the current stock
    const restoreManualValues = () => {
        if (!selectedSymbol) return;
        const backup = getCustomBackupForSymbol(selectedSymbol);
        if (!backup) return;
        const restoredPe = parseFloat(Number(backup.pe).toFixed(2));
        setEps(parseFloat(Number(backup.eps).toFixed(2)));
        setGrowthRate(parseFloat(Number(backup.growthRate).toFixed(2)));
        setPe(restoredPe);
        const backupDiv = Number(backup.dividendYield);
        const preset = FUNDAMENTAL_FALLBACKS[selectedSymbol.toUpperCase()];
        const effectiveDiv = backupDiv > 0 ? backupDiv : (preset?.div ?? (quote?.dividendYield || 0));
        setDividendYield(parseFloat(Number(effectiveDiv).toFixed(2)));
        setDiscountRate(backup.discountRate || 8);
        setMos(backup.mos || 20);
        setEpsSourceLabel('Manuell / Gespeichert');
        setGrowthSourceLabel('Manuell / Gespeichert');
        setIsSavedForStock(true);

        if (backup.peHorizon === '10Y' || Math.abs(restoredPe - pe10Year) < 0.01) {
            setSelectedPeHorizon('10Y');
        } else if (backup.peHorizon === '5Y' || Math.abs(restoredPe - pe5Year) < 0.01) {
            setSelectedPeHorizon('5Y');
        } else {
            setSelectedPeHorizon('custom');
        }
    };

    // Handler: Delete manual values / backup for the current stock and reset to Auto
    const clearManualValues = () => {
        if (!selectedSymbol) return;
        const existingStock = stocks.find(s => s.symbol.toLowerCase() === selectedSymbol.toLowerCase());
        const isEtf = isEtfAsset(existingStock, quote, selectedSymbol);
        const smart = computeSmartAutoParamsFx(quote, analysis, existingStock, selectedSymbol, valuationProfile);
        const pe5 = (smart as any).pe5 || smart.pe;
        const pe10 = (smart as any).pe10 || smart.pe;
        const defaultHorizon: '5Y' | '10Y' = (smart as any).peHorizon || (isEtf ? '10Y' : '5Y');
        const defaultPe = defaultHorizon === '10Y' ? pe10 : pe5;

        saveSymbolParamsToLocal(selectedSymbol, {
            eps: smart.eps,
            growthRate: smart.growthRate,
            pe: defaultPe,
            dividendYield: smart.dividendYield,
            discountRate: smart.discountRate,
            mos: smart.mos,
            isCustom: false,
            clearCustomBackup: true,
            valuationMode: valuationProfile,
            peHorizon: defaultHorizon
        });

        const matchingStocks = stocks.filter(s => s.symbol.toLowerCase() === selectedSymbol.toLowerCase());
        for (const matched of matchingStocks) {
            updateStock(matched.id, {
                fairValueParams: {
                    eps: smart.eps,
                    growthRate: smart.growthRate,
                    pe: defaultPe,
                    dividendYield: smart.dividendYield,
                    discountRate: smart.discountRate,
                    mos: smart.mos,
                    isCustom: false,
                    valuationMode: valuationProfile,
                    ...(matched.fairValueParams?.sellLimitType ? { sellLimitType: matched.fairValueParams.sellLimitType } : {}),
                    updatedAt: new Date().toISOString()
                }
            });
        }

        setEps(smart.eps);
        setGrowthRate(smart.growthRate);
        setPe5Year(pe5);
        setPe10Year(pe10);
        setSelectedPeHorizon(defaultHorizon);
        setPe(defaultPe);
        setDividendYield(smart.dividendYield);
        setDiscountRate(smart.discountRate);
        setMos(smart.mos);
        setEpsSourceLabel(smart.epsLabel);
        setGrowthSourceLabel(smart.growthLabel);
        setIsSavedForStock(false);
        setManualBackupTick(t => t + 1);
    };

    // Wachstums-Helfer State
    const [showGrowthHelper, setShowGrowthHelper] = useState(false);
    const [startEps, setStartEps] = useState<number | string>(0);
    const [endEps, setEndEps] = useState<number | string>(0);
    const [periodYears, setPeriodYears] = useState<number | string>(3);

    // Helper for currency
    const { formatCurrency } = useCurrencyFormatter();

    // CAGR Calculation Helper
    const calculatedCagr = useMemo(() => {
        const sEps = typeof startEps === 'string' ? parseFloat(startEps) : startEps;
        const eEps = typeof endEps === 'string' ? parseFloat(endEps) : endEps;
        const pYears = typeof periodYears === 'string' ? parseFloat(periodYears) : periodYears;

        if (!sEps || !eEps || !pYears || sEps <= 0 || eEps <= 0 || pYears <= 0) return 0;
        try {
            const cagr = (Math.pow(eEps / sEps, 1 / pYears) - 1) * 100;
            return isFinite(cagr) ? parseFloat(cagr.toFixed(2)) : 0;
        } catch (e) {
            return 0;
        }
    }, [startEps, endEps, periodYears]);

    // Click-Outside Handler
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
                setShowStockList(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // 1. PERSISTENCE: Load logic on Mount (prioritize ?stock= parameter from URL if present)
    useEffect(() => {
        try {
            const urlParams = new URLSearchParams(window.location.search);
            const stockParam = searchParams.get('stock') || urlParams.get('stock');
            if (stockParam) {
                const matchedStock = stocks.find(
                    s => String(s.id) === String(stockParam) || s.symbol.toLowerCase() === stockParam.toLowerCase()
                );
                if (matchedStock) {
                    loadStockData(matchedStock.symbol, matchedStock.name, false, matchedStock.isin);
                    return;
                } else if (!/^\d+$/.test(stockParam)) {
                    loadStockData(stockParam, stockParam, false);
                    return;
                }
            }

            const savedState = localStorage.getItem('fair_value_state');
            if (savedState) {
                const state = JSON.parse(savedState);
                if (state.symbol) {
                    const hasValidSavedEps = Number(state.eps) > 0 && !isStaleAutoDefault(state.symbol, state);
                    console.log("Restoring Fair Value Session:", state.symbol, { hasValidSavedEps });
                    if (hasValidSavedEps) {
                        isRestoring.current = true;
                        setEps(parseFloat(Number(state.eps).toFixed(2)));
                        setGrowthRate(state.growthRate ?? 6);
                        setPe(state.pe ? parseFloat(Number(state.pe).toFixed(2)) : 15);
                        setDividendYield(state.dividendYield ? parseFloat(Number(state.dividendYield).toFixed(2)) : 0);
                        setDiscountRate(state.discountRate || 8);
                        setMos(state.mos || 20);
                        setIsSavedForStock(Boolean(state.isCustom));
                    }
                    loadStockData(state.symbol, state.name || state.symbol, hasValidSavedEps, state.isin);
                }
            }
        } catch (e) {
            console.error("Failed to restore session", e);
        }
    }, []);

    // 2. PERSISTENCE: Save logic on Change (both active session AND per-symbol map)
    useEffect(() => {
        if (!isRestoring.current && !loadingData && selectedSymbol && quote) {
            const numEps = typeof eps === 'string' ? parseFloat(eps) || 0 : eps;
            const numGrowth = typeof growthRate === 'string' ? parseFloat(growthRate) || 0 : growthRate;
            const numPe = typeof pe === 'string' ? parseFloat(pe) || 0 : pe;
            const numDiv = typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : dividendYield;
            const numDisc = typeof discountRate === 'string' ? parseFloat(discountRate) || 0 : discountRate;
            const numMos = typeof mos === 'string' ? parseFloat(mos) || 0 : mos;

            const state = {
                symbol: selectedSymbol,
                name: quote?.name,
                isin: quote?.isin,
                eps: numEps,
                growthRate: numGrowth,
                pe: numPe,
                dividendYield: numDiv,
                discountRate: numDisc,
                mos: numMos,
                isCustom: isSavedForStock
            };
            localStorage.setItem('fair_value_state', JSON.stringify(state));

            if (numEps > 0) {
                saveSymbolParamsToLocal(selectedSymbol, {
                    eps: numEps,
                    growthRate: numGrowth,
                    pe: numPe,
                    dividendYield: numDiv,
                    discountRate: numDisc,
                    mos: numMos,
                    isCustom: isSavedForStock,
                    valuationMode: valuationProfile,
                    peHorizon: selectedPeHorizon
                });
            }
        }
    }, [selectedSymbol, eps, growthRate, pe, dividendYield, discountRate, mos, isSavedForStock, valuationProfile, selectedPeHorizon, quote, loadingData]);

    // Categorized Suggestions (Holdings & Watchlist)
    const localMatches = useMemo(() => {
        if (!searchTerm) {
            const ownedIds = new Set(positions.map(p => p.stockId));
            const watchlistIds = new Set(watchlists.flatMap(w => w.stockIds));
            const ownedAll = stocks.filter(s => ownedIds.has(s.id));
            const watchAll = stocks.filter(s => watchlistIds.has(s.id) && !ownedIds.has(s.id));
            const everything = [...ownedAll, ...watchAll];
            const counts = {
                all: everything.length,
                stock: everything.filter(s => matchesStockType(s, 'stock')).length,
                etf: everything.filter(s => matchesStockType(s, 'etf')).length,
                metal: everything.filter(s => matchesStockType(s, 'metal')).length,
                crypto: everything.filter(s => matchesStockType(s, 'crypto')).length
            };
            const owned = ownedAll.filter(s => matchesStockType(s, typeFilter)).sort(sortStocksByTypeThenName);
            const watch = watchAll.filter(s => matchesStockType(s, typeFilter)).sort(sortStocksByTypeThenName);
            return { owned, watch, filtered: [], counts };
        }

        const term = searchTerm.toLowerCase().trim();
        const isIsinPattern = /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(term.toUpperCase());

        const matched = stocks.filter(s => {
            const sym = s.symbol.toLowerCase();
            const name = s.name.toLowerCase();
            const isin = (s.isin || '').toLowerCase();
            return sym.includes(term) || name.includes(term) || isin === term || (isIsinPattern && isin.includes(term));
        });
        const counts = {
            all: matched.length,
            stock: matched.filter(s => matchesStockType(s, 'stock')).length,
            etf: matched.filter(s => matchesStockType(s, 'etf')).length,
            metal: matched.filter(s => matchesStockType(s, 'metal')).length,
            crypto: matched.filter(s => matchesStockType(s, 'crypto')).length
        };
        const filtered = matched.filter(s => matchesStockType(s, typeFilter)).sort((a, b) => {
            // Prioritize Exact ISIN match
            if (a.isin?.toLowerCase() === term) return -1;
            if (b.isin?.toLowerCase() === term) return 1;
            // Prioritize Exact Symbol match
            if (a.symbol.toLowerCase() === term) return -1;
            if (b.symbol.toLowerCase() === term) return 1;
            return 0;
        });

        return { owned: [], watch: [], filtered, counts };
    }, [stocks, positions, watchlists, searchTerm, typeFilter]);

    // 3. SEARCH: Integrated Logic
    useEffect(() => {
        const search = async () => {
            if (searchTerm.length < 1) {
                setSearchResults([]);
                return;
            }
            setIsSearching(true);
            const res = await searchStocks(searchTerm);
            setSearchResults(res || []);
            setIsSearching(false);
        };

        const timeout = setTimeout(search, 400);
        return () => clearTimeout(timeout);
    }, [searchTerm]);



    // Load Data Logic
    const loadStockData = async (symbol: string, initialName?: string, preventReset: boolean = false, initialIsin?: string) => {
        let isinToUse = initialIsin;
        isRestoring.current = true;
        setLoadingData(true);
        setError(null);
        setSearchResults([]);
        setSearchTerm('');
        setSelectedSymbol(symbol);
        setShowStockList(false);

        const existingStock = stocks.find(s => s.symbol.toLowerCase() === symbol.toLowerCase());

        // PRIORITY ISIN: If we have it locally, use it as the primary source
        if (existingStock?.isin && !isinToUse) {
            isinToUse = existingStock.isin;
        }

        // Check if we already have saved Fair Value parameters for this specific stock (either on Stock object or in localStorage map)
        const localSaved = getSavedSymbolParams(symbol);
        const stockSaved = (existingStock?.fairValueParams && Number(existingStock.fairValueParams.eps) > 0)
            ? existingStock.fairValueParams
            : null;
        let rawSavedStockParams = stockSaved || localSaved;
        if (localSaved && stockSaved) {
            const localTime = localSaved.updatedAt ? new Date(localSaved.updatedAt).getTime() : 0;
            const stockTime = stockSaved.updatedAt ? new Date(stockSaved.updatedAt).getTime() : 0;
            rawSavedStockParams = localTime >= stockTime ? localSaved : stockSaved;
        }
        const wasCrossCopied = isAccidentalCrossCopy(symbol, rawSavedStockParams);
        const savedStockParams = (rawSavedStockParams && !isStaleAutoDefault(symbol, rawSavedStockParams))
            ? rawSavedStockParams
            : null;
        const wasStaleAuto = Boolean(rawSavedStockParams && !savedStockParams);

        if (!preventReset && savedStockParams) {
            setEps(parseFloat(Number(savedStockParams.eps).toFixed(2)));
            setGrowthRate(parseFloat(Number(savedStockParams.growthRate).toFixed(2)));
            setPe(parseFloat(Number(savedStockParams.pe).toFixed(2)));
            setDividendYield(parseFloat(Number(savedStockParams.dividendYield || 0).toFixed(2)));
            setDiscountRate(savedStockParams.discountRate || 8);
            setMos(savedStockParams.mos || 20);
            if (savedStockParams.peHorizon) {
                setSelectedPeHorizon(savedStockParams.peHorizon);
            }
            if (savedStockParams.valuationMode) {
                setValuationProfile(savedStockParams.valuationMode);
            }
            setEpsSourceLabel(savedStockParams.isCustom ? 'Manuell / Gespeichert' : 'Gespeichert');
            setGrowthSourceLabel(savedStockParams.isCustom ? 'Manuell / Gespeichert' : 'Gespeichert');
            setIsSavedForStock(Boolean(savedStockParams.isCustom));
        } else if (!preventReset) {
            setIsSavedForStock(false);
        }

        try {
            const [q, a] = await Promise.all([
                fetchStockQuote(symbol, initialName),
                fetchStockAnalysis(symbol)
            ]);

            let finalQuote = q;
            const hasFallbackData = a && (a as any).price > 0;

            // P/E Robustness: Ensure trailingPE is calculated if missing (using Quote or Analysis data)
            const finalEps = q.eps || (a as any).eps;
            const finalPrice = q.price || (a as any).price;
            if (!q.trailingPE && finalPrice && finalEps) {
                q.trailingPE = finalPrice / finalEps;
            }

            if ((q.error || !q.price) && hasFallbackData) {
                const fallbackA = a as any;
                finalQuote = {
                    price: fallbackA.price,
                    currency: fallbackA.currency || 'USD',
                    marketTime: new Date(),
                    trailingPE: fallbackA.eps ? parseFloat((fallbackA.price / fallbackA.eps).toFixed(2)) : null,
                    forwardPE: fallbackA.forwardPE ? parseFloat(fallbackA.forwardPE.toFixed(2)) : null,
                    eps: fallbackA.eps ? parseFloat(fallbackA.eps.toFixed(2)) : null,
                    dividendYield: (fallbackA as any).dividendYield ? parseFloat((fallbackA as any).dividendYield.toFixed(2)) : null,
                    country: (fallbackA as any).country || null,
                    name: initialName || symbol,
                    error: undefined
                };
            }

            if (finalQuote.error || !finalQuote.price) {
                if (!finalQuote.price && !existingStock?.currentPrice) {
                    setError('Keine autom. Daten gefunden. Bitte Werte manuell eingeben.');
                }
                finalQuote = {
                    price: finalQuote.price || existingStock?.currentPrice || 0,
                    currency: finalQuote.currency || existingStock?.currency || 'USD',
                    marketTime: new Date(),
                    trailingPE: finalQuote.trailingPE || existingStock?.trailingPE || 0,
                    forwardPE: finalQuote.forwardPE || existingStock?.forwardPE || 0,
                    eps: finalQuote.eps || existingStock?.eps || 0,
                    dividendYield: finalQuote.dividendYield || existingStock?.dividendYield || 0,
                    country: finalQuote.country || null,
                    name: initialName || existingStock?.name || symbol,
                    isin: isinToUse || null,
                    error: finalQuote.error
                };
            }

            // Sync ISIN if provided as hint
            if (isinToUse && !finalQuote.isin) {
                finalQuote.isin = isinToUse;
            }

            // ROBUSTNESS: If ISIN or Proper Name is still missing (e.g. on direct navigation, reload, or ticker-only name)
            // try to fetch it via Search API as a secondary source.
            const nameLooksLikeTicker = !finalQuote.name || finalQuote.name === symbol || finalQuote.name.toUpperCase() === symbol.toUpperCase() || finalQuote.name.includes('.') || finalQuote.name.length < 5;

            if (!finalQuote.isin || nameLooksLikeTicker) {
                try {
                    console.log("[FairValue] Triggering Metadata Lookup (ISIN/Name)...");
                    const searchResults = await searchStocks(symbol);
                    const exactMatch = searchResults.find(r => r.symbol.toLowerCase() === symbol.toLowerCase());
                    if (exactMatch) {
                        if (exactMatch.isin && !finalQuote.isin) {
                            finalQuote.isin = exactMatch.isin;
                        }
                        // If current name is just a ticker or dirty, use the search name
                        if (nameLooksLikeTicker && exactMatch.name && exactMatch.name !== symbol) {
                            finalQuote.name = exactMatch.name;
                        }
                    }
                } catch (e) {
                    console.warn("[FairValue] Metadata Lookup Failed:", e);
                }
            }

            // Final Name Fallback if search failed
            if (!finalQuote.name || finalQuote.name === symbol || finalQuote.name.toUpperCase() === symbol.toUpperCase()) {
                finalQuote.name = initialName || symbol;
            }

            if (!finalQuote.currency) {
                finalQuote.currency = existingStock?.currency || 'USD';
            }

            // Normalize London Stock Exchange (GBp / Pence) 100x P/E distortion (e.g. 1276.71 -> 12.77)
            const qPriceNum = Number(finalQuote.price || 0);
            const qEpsNum = Number(finalQuote.eps || 0);
            if (finalQuote.trailingPE && finalQuote.trailingPE > 150 && (symbol.toUpperCase().endsWith('.L') || finalQuote.currency === 'GBp' || (qPriceNum > 0 && qEpsNum > 0 && (qPriceNum / qEpsNum) < 60))) {
                finalQuote.trailingPE = parseFloat((finalQuote.trailingPE / 100).toFixed(2));
            }
            if (finalQuote.forwardPE && finalQuote.forwardPE > 150 && (symbol.toUpperCase().endsWith('.L') || finalQuote.currency === 'GBp' || (qPriceNum > 0 && qEpsNum > 0 && (qPriceNum / qEpsNum) < 60))) {
                finalQuote.forwardPE = parseFloat((finalQuote.forwardPE / 100).toFixed(2));
            }

            if (!finalQuote.sector && existingStock?.sector) {
                finalQuote.sector = existingStock.sector;
            }
            if (existingStock) {
                const stockMetaUpdates: any = {};
                if (finalQuote.sector && (!existingStock.sector || existingStock.sector === 'Simuliert')) {
                    stockMetaUpdates.sector = finalQuote.sector;
                }
                const techKeys = ['fiftyDayAverage', 'twoHundredDayAverage', 'fiftyTwoWeekHigh', 'fiftyTwoWeekLow'] as const;
                for (const key of techKeys) {
                    const nv = (finalQuote as any)[key];
                    if (typeof nv === 'number' && nv > 0 && Math.abs(((existingStock as any)[key] || 0) - nv) > 0.01) {
                        stockMetaUpdates[key] = nv;
                    }
                }
                if (Object.keys(stockMetaUpdates).length > 0) {
                    updateStock(existingStock.id, stockMetaUpdates);
                }
            }

            setQuote(finalQuote);
            setAnalysis(a || { growthRate: null });

            const smart = computeSmartAutoParamsFx(finalQuote, a, existingStock, symbol, valuationProfile);
            const pe5 = (smart as any).pe5 || smart.pe;
            const pe10 = (smart as any).pe10 || smart.pe;
            setPe5Year(pe5);
            setPe10Year(pe10);

            if (!preventReset && !savedStockParams) {
                setEps(smart.eps);
                setGrowthRate(smart.growthRate);
                const isEtf = isEtfAsset(existingStock, finalQuote, symbol);
                const defaultHorizon: '5Y' | '10Y' = (smart as any).peHorizon || (isEtf ? '10Y' : '5Y');
                const defaultPe = defaultHorizon === '10Y' ? pe10 : pe5;
                setSelectedPeHorizon(defaultHorizon);
                setPe(defaultPe);
                setDividendYield(smart.dividendYield);
                setDiscountRate(smart.discountRate);
                setMos(smart.mos);
                setEpsSourceLabel(smart.epsLabel);
                setGrowthSourceLabel(smart.growthLabel);
                setIsSavedForStock(false);
                if (wasCrossCopied || wasStaleAuto) {
                    saveSymbolParamsToLocal(symbol, {
                        eps: smart.eps,
                        growthRate: smart.growthRate,
                        pe: defaultPe,
                        dividendYield: smart.dividendYield,
                        discountRate: smart.discountRate,
                        mos: smart.mos,
                        isCustom: false,
                        clearCustomBackup: wasCrossCopied,
                        valuationMode: valuationProfile,
                        peHorizon: defaultHorizon
                    });
                }
            }

        } catch (e) {
            console.error(e);
        } finally {
            isRestoring.current = false;
            setLoadingData(false);
        }
    };

    const handleLocalSelect = (stock: any) => {
        loadStockData(stock.symbol, stock.name, false, stock.isin);
    };

    // Calculation Logic
    const calculation = useMemo(() => {
        const valMos = typeof mos === 'string' ? parseFloat(mos) || 0 : mos;

        // Krypto-Bewertungsmodell (200-Wochen-SMA + 200-Tage-SMA statt Aktien-EPS/KGV)
        if (isCryptoAsset && cryptoHistoryMetrics && (cryptoHistoryMetrics.sma200W > 0 || cryptoHistoryMetrics.sma200D > 0)) {
            const cryptoCalc = computeCryptoFairValueForMode(valuationProfile, cryptoHistoryMetrics.sma200W, cryptoHistoryMetrics.sma200D, valMos);
            const fairValue = cryptoCalc.fairValue;
            const buyPrice = cryptoCalc.buyPrice;
            const sellPrice = fairValue > 0 ? fairValue * (1 + sellPremiumPct / 100) : 0;
            return {
                futureEps: 0,
                ruleOneLimit: 0,
                exitPe: 0,
                futurePrice: sellPrice,
                fairValue,
                buyPrice,
                sellPrice,
                totalDiscountedDividends: 0,
                isCorrectionNeeded: false,
                equivalentTerminalGrowth: null
            };
        }

        const valEps = typeof eps === 'string' ? parseFloat(eps) || 0 : eps;
        const valGrowth = typeof growthRate === 'string' ? parseFloat(growthRate) || 0 : growthRate;
        const valPe = typeof pe === 'string' ? parseFloat(pe) || 0 : pe;
        const valDiv = typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : dividendYield;
        const valDisc = typeof discountRate === 'string' ? parseFloat(discountRate) || 0 : discountRate;

        const futureEps = valEps * Math.pow(1 + valGrowth / 100, 5);
        const symUpperCalc = (selectedSymbol || '').toUpperCase();
        const isWideMoatStock = WIDE_MOAT_QUALITY.has(symUpperCalc);
        const isTesla = symUpperCalc === 'TSLA';
        const isHyperGrowthIpo = symUpperCalc === 'SPCX' || symUpperCalc === 'ANT';
        const maxPeCap = isTesla
            ? (valuationProfile === 'quality' ? 50 : 38)
            : isHyperGrowthIpo
                ? (valuationProfile === 'quality' ? 32 : 25)
                : (valuationProfile === 'quality' ? (isWideMoatStock ? 25 : 22) : 20);
        const ruleOneLimit = Math.max(isWideMoatStock ? maxPeCap : 18, Math.min(maxPeCap, valGrowth * 2));
        const exitPe = valPe; // Remove hard cap, use user input directly
        const futurePrice = futureEps * exitPe;

        // NEW: DCF including Dividends (v3.13.43)
        // Ignoring dividends leads to under-valuation of quality stocks
        let totalDiscountedDividends = 0;
        const currentPrice = quote?.price || 0;

        if (valDiv > 0 && currentPrice > 0) {
            const initialAnnualDiv = (valDiv / 100) * currentPrice;
            for (let i = 1; i <= 5; i++) {
                // Assume dividends grow with the estimated EPS growth rate
                const divInYear = initialAnnualDiv * Math.pow(1 + valGrowth / 100, i);
                totalDiscountedDividends += divInYear / Math.pow(1 + valDisc / 100, i);
            }
        }

        const discountedFuturePrice = futurePrice / Math.pow(1 + valDisc / 100, 5);
        const fairValue = discountedFuturePrice + totalDiscountedDividends;
        const buyPrice = fairValue * (1 - valMos / 100);
        const sellPrice = fairValue > 0 ? fairValue * (1 + sellPremiumPct / 100) : 0;

        // Equivalent Terminal Growth rate for 2-phase DCF tools (e.g. DeltaValue)
        let equivalentTerminalGrowth: number | null = null;
        if (valEps > 0 && futureEps > 0 && exitPe > 0 && valDisc > 0) {
            const rDec = valDisc / 100;
            const gDec = valGrowth / 100;
            let sumPhase1Eps = 0;
            for (let t = 1; t <= 5; t++) {
                sumPhase1Eps += (valEps * Math.pow(1 + gDec, t)) / Math.pow(1 + rDec, t);
            }
            const targetPvTv = fairValue - sumPhase1Eps;
            if (targetPvTv > 0) {
                const targetTv = targetPvTv * Math.pow(1 + rDec, 5);
                const gSolve = (targetTv * rDec - futureEps) / (targetTv + futureEps);
                if (isFinite(gSolve) && gSolve < rDec) {
                    equivalentTerminalGrowth = parseFloat((gSolve * 100).toFixed(1));
                }
            } else {
                const gPure = (exitPe * rDec - 1) / (exitPe + 1);
                if (isFinite(gPure) && gPure < rDec) {
                    equivalentTerminalGrowth = parseFloat((gPure * 100).toFixed(1));
                }
            }
        }

        return {
            futureEps,
            ruleOneLimit,
            exitPe,
            futurePrice,
            fairValue,
            buyPrice,
            sellPrice,
            totalDiscountedDividends,
            isCorrectionNeeded: valPe > ruleOneLimit,
            equivalentTerminalGrowth
        };
    }, [eps, growthRate, pe, discountRate, mos, dividendYield, quote?.price, valuationProfile, selectedSymbol, sellPremiumPct, isCryptoAsset, cryptoHistoryMetrics]);

    // 🎯 Unterstützungs- & Kaufzonen (Berechnet für jede Aktie & ETF: Zone 1, Zone 2, Zone 3)
    const supportZones = useMemo(() => {
        const curPrice = quote?.price || 0;
        if (curPrice <= 0 || !selectedSymbol) return [];

        const smartSafety = computeSmartAutoParamsFx(quote, analysis, currentStock, selectedSymbol, 'conservative');
        const smartQuality = computeSmartAutoParamsFx(quote, analysis, currentStock, selectedSymbol, 'quality');

        const dcfSafety = smartSafety ? calculateDcfFairValue(smartSafety, curPrice) : null;
        const dcfQuality = smartQuality ? calculateDcfFairValue(smartQuality, curPrice) : null;

        return computeStockSupportZones({
            currentPrice: curPrice,
            isEtf: isEtfAsset(currentStock, quote, selectedSymbol),
            dcfSafety,
            dcfQuality,
            fiftyDayAverage: (quote as any)?.fiftyDayAverage ?? currentStock?.fiftyDayAverage,
            twoHundredDayAverage: (quote as any)?.twoHundredDayAverage ?? currentStock?.twoHundredDayAverage,
            fiftyTwoWeekHigh: (quote as any)?.fiftyTwoWeekHigh ?? currentStock?.fiftyTwoWeekHigh,
            fiftyTwoWeekLow: (quote as any)?.fiftyTwoWeekLow ?? currentStock?.fiftyTwoWeekLow
        });
    }, [quote, analysis, currentStock, selectedSymbol]);

    // Vom Kauf-Radar (Fernrohr) direkt zu 🎯 Unterstützungs- & Kaufzonen springen
    useEffect(() => {
        if (!supportZones || supportZones.length === 0) return;
        let flag: string | null = null;
        try { flag = sessionStorage.getItem('fair_value_focus_zones'); } catch { /* ignore */ }
        if (flag !== '1') return;
        try { sessionStorage.removeItem('fair_value_focus_zones'); } catch { /* ignore */ }
        const timer = window.setTimeout(() => {
            const el = document.querySelector('.fair-value-support-zones-box') as HTMLElement | null;
            if (!el) return;
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.classList.add('ring-2', 'ring-emerald-400/70');
            window.setTimeout(() => el.classList.remove('ring-2', 'ring-emerald-400/70'), 2200);
        }, 450);
        return () => window.clearTimeout(timer);
    }, [supportZones]);
    const portfolioRiskStats = useMemo(() => {
        let totalValueStock = 0;
        positions.forEach((p) => {
            if (!p.shares || p.shares <= 0) return;
            const st = stocks.find((s) => s.id === p.stockId);
            if (!st) return;
            totalValueStock += convertToCHF(p.shares * (st.currentPrice || 0), st.currency, fxRates);
        });

        let totalValueBank = 0;
        (fixedDeposits || []).forEach((fd) => {
            if (fd.accountType !== 'vorsorge') {
                totalValueBank += convertToCHF(fd.amount || 0, fd.currency, fxRates);
            }
        });

        const activeStock = selectedSymbol
            ? stocks.find((s) => s.symbol.toLowerCase() === selectedSymbol.toLowerCase())
            : null;
        const activePosition = activeStock
            ? positions.find((p) => p.stockId === activeStock.id && p.shares > 0)
            : null;

        const priceForPos = quote?.price || activeStock?.currentPrice || 0;
        const currencyForPos = quote?.currency || activeStock?.currency || 'USD';
        const positionValueChf = activePosition
            ? convertToCHF(activePosition.shares * priceForPos, currencyForPos, fxRates)
            : 0;

        const positionSharePct = totalValueStock > 0 ? (positionValueChf / totalValueStock) * 100 : 0;
        const maxAllowedChf = (totalValueStock * maxPositionPct) / 100;
        const remainingBudgetChf = Math.max(0, maxAllowedChf - positionValueChf);

        const zone1TargetPrice = supportZones[0]?.targetPrice || priceForPos;
        const oneShareChf = zone1TargetPrice > 0 ? convertToCHF(zone1TargetPrice, currencyForPos, fxRates) : 0;
        const remainingSharesApprox = oneShareChf > 0 ? Math.floor(remainingBudgetChf / oneShareChf) : 0;

        const totalLiquidBase = totalValueStock + totalValueBank;
        const cashRatioPct = totalLiquidBase > 0 ? (totalValueBank / totalLiquidBase) * 100 : 0;

        const high52w = (quote as any)?.fiftyTwoWeekHigh ?? activeStock?.fiftyTwoWeekHigh;
        const drawdownFrom52wHigh =
            high52w && high52w > 0 && priceForPos > 0
                ? ((priceForPos - high52w) / high52w) * 100
                : null;

        return {
            totalValueStock,
            totalValueBank,
            positionValueChf,
            positionSharePct,
            maxAllowedChf,
            remainingBudgetChf,
            remainingSharesApprox,
            cashRatioPct,
            drawdownFrom52wHigh,
            hasPosition: Boolean(activePosition && activePosition.shares > 0),
        };
    }, [positions, stocks, fixedDeposits, fxRates, selectedSymbol, quote, maxPositionPct, supportZones]);

    // Fundamentale Risikoprofil- / Abwärtsabsicherungs-Einschätzung (Downside Protection)
    const downsideProtection = useMemo(() => {
        if (isCryptoAsset) {
            if (cryptoCoinBase === 'BTC') {
                return {
                    level: 'balanced' as const,
                    icon: '₿',
                    title: 'Bitcoin-Profil · Digitales Gold & Zyklus-Asset',
                    text: 'Kein laufender Cashflow, aber festes Angebot von maximal 21 Mio. BTC. Historisch bildet der 200-Wochen-Durchschnitt den wichtigsten langfristigen Boden – hohe Volatilität in Tranchen nutzen.'
                };
            }
            if (cryptoCoinBase === 'ETH') {
                return {
                    level: 'low' as const,
                    icon: '◆',
                    title: 'Ethereum-Profil · Smart-Contract-Netzwerk',
                    text: 'Wächst über Netzwerk-Gebühren, DeFi/TVL und Staking-Erträge (~2.5–3.5 % p.a.), schwankt aber stärker als Bitcoin. Einstiege am besten gestaffelt unter SMA 200 und im Abgleich mit dem ETH/BTC-Verhältnis.'
                };
            }
            return {
                level: 'low' as const,
                icon: '⚠️',
                title: 'Krypto-Risikoprofil · Hohe Zyklus-Volatilität',
                text: 'Kein Unternehmensgewinn und kein Dividendenpuffer. Starke Korrekturen von −50 % bis −75 % im Zyklus sind typisch – Positionsgrösse begrenzen und in Tranchen vorgehen.'
            };
        }

        const numDiv = typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : Number(dividendYield) || 0;
        const numEps = typeof eps === 'string' ? parseFloat(eps) || 0 : Number(eps) || 0;
        const curP = quote?.price || 0;
        const curPe = (curP > 0 && numEps > 0) ? (curP / numEps) : (quote?.trailingPE || 15);
        const exitPe = typeof pe === 'string' ? parseFloat(pe) || 15 : Number(pe) || 15;
        const targetYield = typeof discountRate === 'string' ? parseFloat(discountRate) || 8 : Number(discountRate) || 8;
        const growth = typeof growthRate === 'string' ? parseFloat(growthRate) || 0 : Number(growthRate) || 0;
        const divShare = targetYield > 0 ? Math.round((numDiv / targetYield) * 100) : 0;

        // 1. High Downside Protection: Fat dividend (>= 4.5%) OR low valuation with solid yield
        if (numDiv >= 5.0 || (numDiv >= 3.5 && curPe <= 14)) {
            return {
                level: 'high' as const,
                icon: '🛡️',
                title: 'Hohe fundamentale Abwärtsabsicherung',
                text: `Die Dividende von ${numDiv.toFixed(1)} % liefert bereits ${divShare}% deiner Zielrendite (${targetYield} % MARR). In Kombination mit dem niedrigen KGV (${curPe.toFixed(1)} aktuell / ${exitPe.toFixed(1)} im Modell) sind Abwärtsrisiken fundamental exzellent abgefedert.`
            };
        }

        if (curPe <= 11.5 && exitPe <= 12.5) {
            return {
                level: 'high' as const,
                icon: '🛡️',
                title: 'Starke Bewertungsabsicherung',
                text: `Das tiefe KGV (${curPe.toFixed(1)} aktuell / ${exitPe.toFixed(1)} im Modell) preist bereits viel Pessimismus ein. Geringe Gefahr weiterer Multiple-Kompression.`
            };
        }

        // 2. Low Protection / High Valuation Risk: High PE and little/no dividend
        if (curPe >= 32 || (curPe >= 24 && numDiv < 1.0)) {
            return {
                level: 'low' as const,
                icon: '⚠️',
                title: 'Geringe fundamentale Abwärtsabsicherung',
                text: `Hohes Bewertungsniveau (KGV ${curPe.toFixed(1)})${numDiv > 0 ? ` bei nur ${numDiv.toFixed(1)} % Dividende` : ' ohne Dividendenschutz'}. Die Rendite hängt fast vollständig davon ab, dass das Wachstum von ${growth.toFixed(1)} % fehlerfrei geliefert wird.`
            };
        }

        // 3. Balanced Compounder
        return {
            level: 'balanced' as const,
            icon: '⚖️',
            title: 'Ausgewogenes Risikoprofil',
            text: `Gesunder Mix aus laufendem Ertrag (${numDiv > 0 ? `${numDiv.toFixed(1)} % Dividende` : 'Reinvestition'}) und moderatem KGV von ${exitPe.toFixed(1)}. Typisches Marktrisiko.`
        };
    }, [dividendYield, eps, quote?.price, quote?.trailingPE, pe, discountRate, growthRate, isCryptoAsset, cryptoCoinBase]);

    // Wachstums-Check & Plausibilitäts-Fazit (PEG / PEGY / Substanz-Check)
    const growthCheck = useMemo(() => {
        if (isCryptoAsset) {
            const curP = quote?.price || 0;
            const w200 = cryptoHistoryMetrics?.sma200W || 0;
            const d200 = cryptoHistoryMetrics?.sma200D || 0;
            const high5y = cryptoHistoryMetrics?.cycleHigh || 0;
            const distW = w200 > 0 && curP > 0 ? ((curP - w200) / w200) * 100 : null;
            const distD = d200 > 0 && curP > 0 ? ((curP - d200) / d200) * 100 : null;
            const dd = high5y > 0 && curP > 0 ? ((curP - high5y) / high5y) * 100 : null;

            const parts: string[] = [];
            if (distD !== null) parts.push(`${distD >= 0 ? '+' : ''}${distD.toFixed(1)} % zum SMA 200`);
            if (distW !== null) parts.push(`${distW >= 0 ? '+' : ''}${distW.toFixed(1)} % zum 200W-SMA`);
            if (dd !== null) parts.push(`${dd.toFixed(1)} % vom 5J-Hoch`);
            const summary = parts.length > 0 ? parts.join(' · ') : 'Lade Krypto-Historie…';

            if (distW !== null && distW <= 25 && (distD === null || distD <= 0)) {
                return {
                    peg: '-',
                    icon: '🟢',
                    title: 'Krypto-Zyklus-Check · Akkumulationszone',
                    badgeColor: 'text-emerald-400',
                    text: `${summary}. Kurs nahe am langfristigen 200-Wochen-Boden und unter dem 200-Tage-Trend – historisch attraktive gestaffelte Einstiegszone.`
                };
            }
            if (distD !== null && distD >= 35) {
                return {
                    peg: '-',
                    icon: '🔥',
                    title: 'Krypto-Zyklus-Check · Überhitzt',
                    badgeColor: 'text-rose-400',
                    text: `${summary}. Stark über dem 200-Tage-Durchschnitt – erhöhtes Rücksetzer-Risiko, eher Teilgewinnmitnahmen prüfen als nachkaufen.`
                };
            }
            if (distD !== null && distD < 0) {
                return {
                    peg: '-',
                    icon: '🟡',
                    title: 'Krypto-Zyklus-Check · Korrektur unter SMA 200',
                    badgeColor: 'text-amber-400',
                    text: `${summary}. Im laufenden Rücksetzer unter der 200-Tage-Linie – ideal für geduldige Limit-Tranchen statt Market-Kauf.`
                };
            }
            return {
                peg: '-',
                icon: '📈',
                title: 'Krypto-Zyklus-Check · Intakter Trend',
                badgeColor: 'text-blue-400',
                text: `${summary}. Über dem 200-Tage-Trend ohne extreme Überhitzung – Bestände halten oder auf Rücksetzer Richtung SMA 200 warten.`
            };
        }

        const numGrowth = typeof growthRate === 'string' ? parseFloat(growthRate) || 0 : Number(growthRate) || 0;
        const numDiv = typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : Number(dividendYield) || 0;
        const numEps = typeof eps === 'string' ? parseFloat(eps) || 0 : Number(eps) || 0;
        const curP = quote?.price || 0;
        const curPe = (curP > 0 && numEps > 0) ? (curP / numEps) : (quote?.trailingPE || 0);
        const forwardPe = (quote?.forwardPE && quote.forwardPE > 2 && quote.forwardPE < 200)
            ? quote.forwardPE
            : ((analysis?.forwardPE && analysis.forwardPE > 2 && analysis.forwardPE < 200)
                ? analysis.forwardPE
                : (curP > 0 && numEps > 0 ? curP / numEps : 0));
        const exitPe = typeof pe === 'string' ? parseFloat(pe) || 0 : Number(pe) || 0;

        // Als Referenz-KGV für die Wachstumsplausibilität: Bevorzugt Forward-KGV (Zukunftsbewertung der Aktie), sonst curPe oder exitPe
        const refPe = forwardPe > 0 ? forwardPe : (curPe > 0 ? curPe : exitPe);

        const symUpper = (selectedSymbol || '').toUpperCase();
        const matchedStockObj = stocks.find(s => s.symbol.toLowerCase() === (selectedSymbol || '').toLowerCase());
        const isCurrentEtf = isEtfAsset(matchedStockObj, quote, selectedSymbol);
        const isBerkshire = symUpper.startsWith('BRK-') || symUpper.startsWith('BRK.') || symUpper === 'BRK';
        const usePegy = !isBerkshire && !isCurrentEtf && numDiv >= 1.0;
        const driverRate = usePegy ? (numGrowth + numDiv) : numGrowth;

        // Spezialfall ETF (Ausschüttend vs. Thesaurierend)
        if (isCurrentEtf && refPe > 0) {
            const etfDist = getEtfDistributionType(matchedStockObj, quote, selectedSymbol, numDiv);
            const isAcc = etfDist === 'accumulating';
            return {
                peg: numGrowth > 0 ? (refPe / (isAcc ? numGrowth : Math.max(0.5, numGrowth + numDiv))).toFixed(2) : '-',
                icon: '🌐',
                title: isAcc
                    ? `ETF-Check · Thesaurierend · Index-KGV ${refPe.toFixed(1)}`
                    : `ETF-Check · Ausschüttend · Index-KGV ${refPe.toFixed(1)}`,
                badgeColor: isAcc ? 'text-blue-400' : 'text-emerald-400',
                text: isAcc
                    ? `Dividenden werden intern reinvestiert (0 % Ausschüttung) und stecken im Total-Return-Wachstum von ${numGrowth.toFixed(1)} % p.a. Sinnvolle Nachkaufzone bei Markt-Korrekturen: -10 % in Qualität B bis -15 % in Sicherheit A.`
                    : `Die Ausschüttung von ${numDiv.toFixed(1)} % wird separat über 5 Jahre addiert; ${numGrowth.toFixed(1)} % bildet das reine Kurswachstum ohne Wiederanlage ab. Sinnvolle Nachkaufzone: -10 % in Qualität B bis -15 % in Sicherheit A.`
            };
        }

        // Spezialfall Substanz-Holding (Berkshire Hathaway): PEG < 1.5 gilt hier fachlich nicht
        if (isBerkshire && refPe > 0 && numGrowth > 0) {
            const brkPeg = parseFloat((refPe / numGrowth).toFixed(2));
            if (refPe <= 19.0) {
                return {
                    peg: brkPeg.toFixed(2),
                    icon: '⭐',
                    title: `Substanz-Check · KGV ${refPe.toFixed(1)}`,
                    badgeColor: 'text-emerald-400',
                    text: `Attraktive Substanz-Bewertung: Das Look-Through-KGV von ${refPe.toFixed(1)} liegt in der historischen Kauf- & Rückkaufzone. Buchwert & Cash-Reserve bieten starken Schutz nach unten.`
                };
            }
            if (refPe <= 23.5) {
                return {
                    peg: brkPeg.toFixed(2),
                    icon: '🏛️',
                    title: `Substanz-Check · KGV ${refPe.toFixed(1)} · PEG ${brkPeg.toFixed(2)}`,
                    badgeColor: 'text-amber-400',
                    text: `Fair bis leicht erhöht bewertet: Die Wachstumsaktien-Regel PEG unter 1.5 gilt für Berkshire nicht — Buchwert & Cash-Berg stützen den Kurs. Bestände entspannt halten; Neukäufe eher Richtung KGV 18–20.`
                };
            }
            return {
                peg: brkPeg.toFixed(2),
                icon: '⚠️',
                title: `Substanz-Check · KGV ${refPe.toFixed(1)} · PEG ${brkPeg.toFixed(2)}`,
                badgeColor: 'text-rose-400',
                text: `Deutlicher Bewertungsaufschlag: Selbst für eine erstklassige Substanz-Holding ist ein Look-Through-KGV von ${refPe.toFixed(1)} ambitioniert — für Neukäufe auf Rücksetzer warten.`
            };
        }

        // Dynamischer PEG / PEGY basierend auf aktuellem Wachstums-Input (+ Dividende bei Dividendenwerten) und Referenz-KGV
        let ratio: number | null = null;
        if (driverRate > 0 && refPe > 0) {
            ratio = parseFloat((refPe / driverRate).toFixed(2));
        } else if (!usePegy && analysis?.pegRatio && analysis.pegRatio > 0 && analysis.pegRatio < 20) {
            ratio = parseFloat(Number(analysis.pegRatio).toFixed(2));
        }

        if (!ratio || ratio <= 0 || driverRate <= 0) return null;

        const metricLabel = usePegy ? 'PEGY' : 'PEG';
        const driverDesc = usePegy
            ? `${driverRate.toFixed(1)} % Gesamtertrag (${numGrowth.toFixed(1)} % Wachstum + ${numDiv.toFixed(1)} % Dividende)`
            : `${numGrowth.toFixed(1)} % EPS-Wachstum p.a.`;

        if (ratio < 1.0) {
            return {
                peg: ratio.toFixed(2),
                icon: '⭐',
                title: `Wachstums-Check · ${metricLabel} ${ratio.toFixed(2)}`,
                badgeColor: 'text-emerald-400',
                text: `Seltenes Schnäppchen: ${driverDesc} übertrifft das Bewertungs-KGV (${refPe.toFixed(1)}). Exzellentes Chance/Risiko-Profil.`
            };
        }
        if (ratio <= 1.5) {
            return {
                peg: ratio.toFixed(2),
                icon: '💡',
                title: `Wachstums-Check · ${metricLabel} ${ratio.toFixed(2)}`,
                badgeColor: 'text-emerald-400',
                text: `Gesunde Bewertung: Das KGV von ${refPe.toFixed(1)} wird durch ${driverDesc} fundamental getragen (unter 1.5 gilt als gesund).`
            };
        }
        if (ratio <= 2.0) {
            return {
                peg: ratio.toFixed(2),
                icon: '⚖️',
                title: `Wachstums-Check · ${metricLabel} ${ratio.toFixed(2)}`,
                badgeColor: 'text-amber-400',
                text: `Ambitionierte Bewertung: Das KGV von ${refPe.toFixed(1)} verlangt verlässliche ${driverDesc} ohne nennenswerte Fehltritte.`
            };
        }
        return {
            peg: ratio.toFixed(2),
            icon: '⚠️',
            title: `Wachstums-Check · ${metricLabel} ${ratio.toFixed(2)}`,
            badgeColor: 'text-rose-400',
            text: `Erhöhtes Bewertungsrisiko: Das KGV von ${refPe.toFixed(1)} ist gegenüber ${driverDesc} überdehnt (höheres Rückschlagpotenzial bei Dellen).`
        };
    }, [selectedSymbol, stocks, quote, growthRate, dividendYield, eps, analysis?.forwardPE, analysis?.pegRatio, pe, isCryptoAsset, cryptoHistoryMetrics]);

    // 4. AUTO-SYNC: Save Fair Value AND Fair Value Parameters to Stock
    useEffect(() => {
        if (isRestoring.current || loadingData || !selectedSymbol || !calculation || !quote) return;

        const matchingStocks = stocks.filter(s => s.symbol.trim().toLowerCase() === selectedSymbol.trim().toLowerCase());
        const existingStock = (preferredStockId
            ? matchingStocks.find(s => String(s.id) === preferredStockId)
            : undefined) || matchingStocks[0];
        if (existingStock) {
            const numEps = typeof eps === 'string' ? parseFloat(eps) || 0 : eps;
            const numGrowth = typeof growthRate === 'string' ? parseFloat(growthRate) || 0 : growthRate;
            const numPe = typeof pe === 'string' ? parseFloat(pe) || 0 : pe;
            const numDiv = typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : dividendYield;
            const numDisc = typeof discountRate === 'string' ? parseFloat(discountRate) || 0 : discountRate;
            const numMos = typeof mos === 'string' ? parseFloat(mos) || 0 : mos;

            if (numEps <= 0) return;

            const prevParams = existingStock.fairValueParams;
            const paramsChanged = !prevParams
                || Math.abs((prevParams.eps || 0) - numEps) > 0.001
                || Math.abs((prevParams.growthRate || 0) - numGrowth) > 0.001
                || Math.abs((prevParams.pe || 0) - numPe) > 0.001
                || Math.abs((prevParams.dividendYield || 0) - numDiv) > 0.001
                || Math.abs((prevParams.discountRate || 0) - numDisc) > 0.001
                || Math.abs((prevParams.mos || 0) - numMos) > 0.001
                || Boolean(prevParams.isCustom) !== Boolean(isSavedForStock)
                || prevParams.valuationMode !== valuationProfile;

            const fvChanged = !existingStock.fairValue || Math.abs(existingStock.fairValue - calculation.fairValue) > 0.01;

            if (fvChanged || paramsChanged) {
                const timer = setTimeout(() => {
                    const now = new Date().toISOString();
                    const prevCustomBackup = getCustomBackupForSymbol(selectedSymbol);
                    const nextCustomBackup = isSavedForStock
                        ? {
                            eps: numEps,
                            growthRate: numGrowth,
                            pe: numPe,
                            dividendYield: numDiv,
                            discountRate: numDisc,
                            mos: numMos,
                            updatedAt: now
                        }
                        : prevCustomBackup;
                    for (const matched of matchingStocks) {
                        const { customBackup: _droppedStockBackup, ...prevStockFvParams } = matched.fairValueParams || {};
                        updateStock(matched.id, {
                            fairValue: calculation.fairValue,
                            fairValueParams: {
                                ...prevStockFvParams,
                                eps: numEps,
                                growthRate: numGrowth,
                                pe: numPe,
                                dividendYield: numDiv,
                                discountRate: numDisc,
                                mos: numMos,
                                isCustom: isSavedForStock,
                                valuationMode: valuationProfile,
                                ...(nextCustomBackup ? { customBackup: nextCustomBackup } : {}),
                                updatedAt: now
                            }
                        });
                    }
                }, 250);
                return () => clearTimeout(timer);
            }
        }
    }, [selectedSymbol, calculation, eps, growthRate, pe, dividendYield, discountRate, mos, isSavedForStock, valuationProfile, stocks, updateStock, quote, loadingData]);

    // Comparison Logic
    const currentPrice = quote?.price || 0;
    const isUndervalued = calculation.buyPrice > 0 && currentPrice <= calculation.buyPrice;
    const overvaluationPct = calculation.fairValue > 0 ? ((currentPrice - calculation.fairValue) / calculation.fairValue) * 100 : 0;
    const isFairHold = !isUndervalued && overvaluationPct <= 12;
    const isRichHold = !isUndervalued && overvaluationPct > 12 && overvaluationPct <= 45;
    const isOverheated = !isUndervalued && overvaluationPct > 45;
    const actualCurrentPe = quote?.trailingPE || (currentPrice > 0 && (typeof eps === 'string' ? parseFloat(eps) : eps) > 0 ? currentPrice / (typeof eps === 'string' ? parseFloat(eps) || 1 : eps) : 0);
    const isYieldGap = (((typeof growthRate === 'string' ? parseFloat(growthRate) || 0 : growthRate) + (typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : dividendYield)) < ((typeof discountRate === 'string' ? parseFloat(discountRate) || 0 : discountRate) - 0.5))
        && (actualCurrentPe > 0 && (typeof pe === 'string' ? parseFloat(pe) || 0 : pe) > actualCurrentPe + 0.5);

    const handleGoToBuySell = (tradeMode: 'buy' | 'sell' = 'buy') => {
        if (!selectedSymbol) return;
        let targetStockId = currentStock?.id;
        const activeLimit = parseFloat(buyLimitInput.replace(',', '.')) || currentStock?.targetPrice || (calculation.buyPrice > 0 ? calculation.buyPrice : undefined);
        const activeSellLimit = parseFloat(sellLimitInput.replace(',', '.')) || currentStock?.sellLimit || (calculation.sellPrice > 0 ? calculation.sellPrice : undefined);

        if (!targetStockId) {
            targetStockId = addStock({
                symbol: selectedSymbol,
                name: quote?.name || selectedSymbol,
                currentPrice: quote?.price || 0,
                previousClose: quote?.previousClose || 0,
                currency: (quote?.currency === 'GBp' ? 'GBP' : (quote?.currency || 'USD')) as any,
                sector: quote?.sector || 'Allgemein',
                type: isEtfAsset(currentStock, quote, selectedSymbol) ? 'etf' : 'stock',
                isin: quote?.isin || '',
                targetPrice: activeLimit,
                sellLimit: activeSellLimit
            });
        } else {
            const updates: any = {};
            if (tradeMode === 'buy' && activeLimit && currentStock && currentStock.targetPrice !== activeLimit) {
                updates.targetPrice = activeLimit;
            }
            if (tradeMode === 'sell' && activeSellLimit && currentStock && currentStock.sellLimit !== activeSellLimit) {
                updates.sellLimit = activeSellLimit;
            }
            if (Object.keys(updates).length > 0) {
                updateStock(targetStockId, updates);
            }
        }
        navigate(`/calculator?stock=${encodeURIComponent(String(targetStockId || selectedSymbol))}&mode=${tradeMode}&from=fair-value`);
    };

    return (
        <div className="fair-value-calculator-page h-full flex flex-col p-4 md:p-6 space-y-3 bg-gradient-to-br from-background via-background to-muted/20 overflow-hidden iphone-landscape-page-root w-full">
            {/* Add Link Modal */}
            {showAddLinkModal && (
                <div className="fixed inset-0 z-[2100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
                    <div className="bg-card border border-border rounded-2xl shadow-2xl max-w-md w-full p-5 space-y-4 animate-in zoom-in-95 duration-200">
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h3 className="font-bold text-base flex items-center gap-2 text-foreground">
                                <ExternalLink className="size-4 text-primary" />
                                Link für Fairen Wert hinzufügen {selectedSymbol ? `(${selectedSymbol})` : ''}
                            </h3>
                            <button
                                onClick={() => { setShowAddLinkModal(false); setNewLinkUrl(''); setNewLinkLabel(''); }}
                                className="p-1.5 hover:bg-muted rounded-full transition-colors text-muted-foreground"
                            >
                                <X className="size-4" />
                            </button>
                        </div>

                        <div className="space-y-3">
                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-muted-foreground">Web-Adresse (URL)*</label>
                                <input
                                    type="url"
                                    placeholder="https://..."
                                    value={newLinkUrl}
                                    onChange={(e) => setNewLinkUrl(e.target.value)}
                                    className="w-full p-2.5 rounded-lg border border-border bg-background text-sm focus:ring-1 focus:ring-primary"
                                    autoFocus
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && newLinkUrl.trim()) {
                                            e.preventDefault();
                                            document.getElementById('btn-save-link')?.click();
                                        }
                                    }}
                                />
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-muted-foreground">Bezeichnung (optional)</label>
                                <input
                                    type="text"
                                    placeholder="z.B. DeltaValue DCF, Morningstar, Notiz..."
                                    value={newLinkLabel}
                                    onChange={(e) => setNewLinkLabel(e.target.value)}
                                    className="w-full p-2.5 rounded-lg border border-border bg-background text-sm focus:ring-1 focus:ring-primary"
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && newLinkUrl.trim()) {
                                            e.preventDefault();
                                            document.getElementById('btn-save-link')?.click();
                                        }
                                    }}
                                />
                            </div>
                        </div>

                        <div className="flex justify-end gap-2 pt-2 border-t border-border">
                            <button
                                type="button"
                                onClick={() => { setShowAddLinkModal(false); setNewLinkUrl(''); setNewLinkLabel(''); }}
                                className="px-4 py-2 text-xs font-medium text-muted-foreground hover:bg-muted rounded-lg transition-colors"
                            >
                                Abbrechen
                            </button>
                            <button
                                id="btn-save-link"
                                type="button"
                                disabled={!newLinkUrl.trim()}
                                onClick={() => {
                                    let formattedUrl = newLinkUrl.trim();
                                    if (!formattedUrl.startsWith('http://') && !formattedUrl.startsWith('https://')) {
                                        formattedUrl = `https://${formattedUrl}`;
                                    }
                                    let stockId = currentStock?.id;
                                    if (!stockId && selectedSymbol) {
                                        stockId = addStock({
                                            symbol: selectedSymbol,
                                            name: quote?.name || selectedSymbol,
                                            currentPrice: quote?.price || 0,
                                            previousClose: quote?.previousClose || 0,
                                            currency: quote?.currency || 'USD',
                                            sector: quote?.sector || 'Allgemein'
                                        });
                                    }
                                    if (stockId) {
                                        addFairValueQuickLink(stockId, formattedUrl, newLinkLabel.trim() || undefined);
                                    }
                                    if (selectedSymbol) {
                                        try {
                                            const key = selectedSymbol.toUpperCase();
                                            const mapRaw = localStorage.getItem('fair_value_params_map');
                                            const map = mapRaw ? JSON.parse(mapRaw) : {};
                                            const existing = map[key] || {};
                                            const currentLinks = existing.fairValueQuickLinks || [];
                                            map[key] = {
                                                ...existing,
                                                fairValueQuickLinks: [
                                                    ...currentLinks,
                                                    {
                                                        id: crypto.randomUUID(),
                                                        url: formattedUrl,
                                                        label: newLinkLabel.trim() || undefined,
                                                        createdAt: new Date().toISOString()
                                                    }
                                                ]
                                            };
                                            localStorage.setItem('fair_value_params_map', JSON.stringify(map));
                                        } catch (e) {
                                            console.warn('Failed saving fv link', e);
                                        }
                                    }
                                    setShowAddLinkModal(false);
                                    setNewLinkUrl('');
                                    setNewLinkLabel('');
                                }}
                                className="px-4 py-2 text-xs font-bold bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 disabled:opacity-50 transition-colors shadow-sm"
                            >
                                Link speichern
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Guide Modal */}
            {showGuide && (
                <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
                    <div className="bg-card border border-border rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto overflow-x-hidden flex flex-col animate-in zoom-in-95 duration-200">
                        <div className="p-6 border-b border-border flex items-center justify-between sticky top-0 bg-card z-10">
                            <div className="flex items-center gap-3">
                                <div className="size-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
                                    <BookOpen className="size-6" />
                                </div>
                                <h2 className="text-xl font-bold">Anleitung: Das Finanzteleskop</h2>
                            </div>
                            <button onClick={() => setShowGuide(false)} className="p-2 hover:bg-muted rounded-full transition-colors">
                                <X className="size-5" />
                            </button>
                        </div>

                        <div className="p-6 space-y-6">
                            <section className="space-y-3">
                                <p className="text-sm leading-relaxed text-muted-foreground">
                                    Dieses Tool berechnet den <strong>inneren Wert</strong> einer Aktie basierend auf der Methode von Phil Town (Rule #1) und einer Dividenden-Barwert-Rechnung. Hier erfährst du, was die Eingaben bedeuten:
                                </p>
                            </section>

                            <div className="grid gap-6">
                                <div className="p-4 rounded-xl bg-primary/10 border border-primary/25 space-y-2">
                                    <h3 className="font-bold flex items-center gap-2 text-foreground text-sm">
                                        <ShieldCheck className="size-4 text-blue-500" />
                                        Zwei Auto-Sichtweisen: Sicherheit (A) vs. Qualität (B)
                                    </h3>
                                    <p className="text-xs text-muted-foreground leading-relaxed">
                                        <strong>🛡️ Auto Sicherheit (A):</strong> Konservative Value-Schule (Buffett-Baseline). Das KGV wird so begrenzt (max. 20 für Big Tech, 17 für Konsumgüter), dass das mathematisch implizierte ewige Wachstum (Terminal Growth) strikt unter der Weltwirtschafts-Wachstumsgrenze (&le; 2,0 %) bleibt.
                                    </p>
                                    <p className="text-xs text-muted-foreground leading-relaxed">
                                        <strong>⭐ Auto Qualität (B):</strong> Markt- und Qualitätsschule. Erlaubt historische Qualitätsmultiples (bis KGV 25 für Ausnahme-Unternehmen mit unangefochtenem Moat wie Microsoft oder Amazon), da diese Champions über Jahrzehnte mit Bewertungsprämie gehandelt werden.
                                    </p>
                                </div>
                                <div className="p-4 rounded-xl bg-muted/30 border border-border/50">
                                    <h3 className="font-bold flex items-center gap-2 mb-2">
                                        <div className="size-2 rounded-full bg-blue-500" />
                                        Gewinn pro Aktie (EPS)
                                    </h3>
                                    <p className="text-xs text-muted-foreground leading-relaxed">
                                        Dies ist der Reingewinn, den die Firma pro Aktie in den letzten 12 Monaten (TTM) erzielt hat. Er ist das Fundament für die gesamte Rechnung.
                                    </p>
                                </div>

                                <div className="p-4 rounded-xl bg-muted/30 border border-border/50">
                                    <h3 className="font-bold flex items-center gap-2 mb-2">
                                        <div className="size-2 rounded-full bg-blue-500" />
                                        Wachstum pro Jahr
                                    </h3>
                                    <p className="text-xs text-muted-foreground leading-relaxed">
                                        Deine Schätzung, wie stark der Gewinn (EPS) in den nächsten 5 Jahren <strong>jährlich</strong> wachsen wird. <br />
                                        <span className="text-primary italic">Tipp: Bluechips wie Nestlé wachsen oft mit 4-7%, starke Wachstumsfirmen mit 15%+. Sei konservativ!</span>
                                    </p>
                                </div>

                                <div className="p-4 rounded-xl bg-muted/30 border border-border/50">
                                    <h3 className="font-bold flex items-center gap-2 mb-2">
                                        <div className="size-2 rounded-full bg-blue-500" />
                                        Dividendenrendite
                                    </h3>
                                    <p className="text-xs text-muted-foreground leading-relaxed">
                                        Gibt an, wie viel Prozent des aktuellen Kurses als Dividende ausgeschüttet werden. Wir rechnen diese Erträge für die nächsten 5 Jahre in den fairen Wert mit ein.
                                    </p>
                                </div>

                                <div className="p-4 rounded-xl bg-muted/30 border border-border/50">
                                    <h3 className="font-bold flex items-center gap-2 mb-2">
                                        <div className="size-2 rounded-full bg-blue-500" />
                                        Verkaufs-KGV (5J vs. 10J Durchschnitt)
                                    </h3>
                                    <p className="text-xs text-muted-foreground leading-relaxed">
                                        Das Kurs-Gewinn-Verhältnis, zu dem du die Aktie in 5 Jahren bewertest. Über die Umschalter wählst du direkt: <br />
                                        &bull; <strong>5J Ø:</strong> Spiegelt das aktuelle Markt- und Zinsumfeld der letzten 5 Jahre wider. <br />
                                        &bull; <strong>10J Ø:</strong> Glättet über einen vollen 10-Jahres-Wirtschaftszyklus (Mean Reversion, Buffett-Stil) – ideal für Zykliker &amp; als Stresstest gegen Hypes.
                                    </p>
                                </div>

                                <div id="guide-terminal-growth" className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-3">
                                    <h3 className="font-bold flex items-center gap-2 text-rose-400 text-sm">
                                        <span className="text-base">⚠️</span>
                                        Negatives Terminal Growth (Ewiges Schrumpfen im DCF)
                                    </h3>
                                    <p className="text-xs text-muted-foreground leading-relaxed">
                                        <strong>Negatives Terminal Growth</strong> bedeutet, dass der langfristige Wert eines Unternehmens nach dem expliziten Prognosezeitraum mit einer <strong>negativen Wachstumsrate</strong> berechnet wird. Man unterstellt also, dass der nachhaltige Cashflow langfristig schrumpft &ndash; etwa wegen sinkender Nachfrage, erschöpfter Ressourcen oder dauerhaftem Wettbewerbsdruck.
                                    </p>

                                    <div className="p-3 rounded-lg bg-background/80 border border-border/60 space-y-2">
                                        <div className="text-xs font-semibold text-foreground">
                                            In einem DCF-Modell mit der Gordon-Growth-Formel lautet der Terminal Value:
                                        </div>
                                        <div className="py-2.5 flex items-center justify-center gap-3 text-sm font-mono font-bold text-foreground">
                                            <span className="text-base text-primary">TV</span>
                                            <span className="text-muted-foreground">=</span>
                                            <div className="inline-flex flex-col items-center">
                                                <span className="border-b-2 border-border/80 px-3 pb-1 text-foreground">
                                                    FCF<span className="text-[10px] align-sub">n+1</span>
                                                </span>
                                                <span className="px-3 pt-1 text-foreground">
                                                    WACC &minus; g
                                                </span>
                                            </div>
                                        </div>
                                        <div className="text-xs text-muted-foreground leading-relaxed">
                                            Dabei ist <em>g</em> die Terminal-Wachstumsrate. Ist <em>g</em> negativ, wird der Terminal Value niedriger als bei einem Wachstum von null oder einer positiven Rate.
                                        </div>
                                    </div>

                                    <div className="p-3 rounded-lg bg-background/60 border border-border/50 text-xs space-y-2">
                                        <div className="font-bold text-foreground">
                                            Beispiel:
                                        </div>
                                        <div className="text-muted-foreground leading-relaxed">
                                            Bei einem erwarteten Cashflow von 100, einem WACC von 8 % und <em>g</em> = &minus;2 % ergibt sich:
                                        </div>
                                        <div className="py-2.5 flex flex-wrap items-center justify-center gap-2 text-xs sm:text-sm font-mono font-bold text-foreground">
                                            <span className="text-primary font-bold">TV</span>
                                            <span className="text-muted-foreground">=</span>
                                            <div className="inline-flex flex-col items-center">
                                                <span className="border-b-2 border-border/80 px-2 pb-0.5 text-foreground">100</span>
                                                <span className="px-2 pt-0.5 text-foreground">0,08 &minus; (&minus;0,02)</span>
                                            </div>
                                            <span className="text-muted-foreground">=</span>
                                            <div className="inline-flex flex-col items-center">
                                                <span className="border-b-2 border-border/80 px-2 pb-0.5 text-foreground">100</span>
                                                <span className="px-2 pt-0.5 text-foreground">0,10</span>
                                            </div>
                                            <span className="text-muted-foreground">=</span>
                                            <span className="text-emerald-400 font-extrabold text-base">1.000</span>
                                        </div>
                                    </div>

                                    <p className="text-xs text-muted-foreground leading-relaxed">
                                        Die Annahme sollte eine <strong>dauerhafte Schrumpfung</strong> plausibel abbilden. Wichtig ist außerdem, dieselbe Bezugsbasis zu verwenden: nominale Cashflows mit nominalem WACC und realistischem nominalen <em>g</em>, oder reale Cashflows mit realen Größen.
                                    </p>
                                </div>

                                <div className="p-4 rounded-xl bg-muted/30 border border-border/50">
                                    <h3 className="font-bold flex items-center gap-2 mb-2">
                                        <div className="size-2 rounded-full bg-blue-500" />
                                        Zielrendite pro Jahr
                                    </h3>
                                    <p className="text-xs text-muted-foreground leading-relaxed">
                                        Deine gewünschte Gesamtrendite (Kursgewinn + Dividende), die du mit diesem Investment erreichen willst. <br />
                                        <span className="text-primary italic">Tipp: 8-10% ist ein typischer Marktdurchschnitt.</span>
                                    </p>
                                </div>

                                <div className="p-4 rounded-xl bg-muted/30 border border-border/50">
                                    <h3 className="font-bold flex items-center gap-2 mb-2">
                                        <div className="size-2 rounded-full bg-blue-500" />
                                        Sicherheitsmarge (Margin of Safety) nach Sektoren
                                    </h3>
                                    <p className="text-xs text-muted-foreground leading-relaxed mb-3">
                                        Puffer gegen Schätzfehler, Konjunkturkrisen und Marktschwankungen (nach Benjamin Graham &amp; Warren Buffett). Je krisensicherer und stabiler die Erträge, desto geringer darf die Marge gewählt werden:
                                    </p>
                                    <div className="space-y-2 text-xs">
                                        <div className="p-2.5 rounded-lg bg-background/60 border border-border/60">
                                            <div className="font-bold text-foreground flex items-center justify-between">
                                                <span>15 % – Defensive Qualitätsführer &amp; Schweizer Bluechips</span>
                                                <span className="text-emerald-500 font-mono font-bold">15 %</span>
                                            </div>
                                            <div className="text-muted-foreground text-[11px] mt-1 leading-snug">
                                                Schweizer Qualitätswerte in CHF (Nestlé, Roche, Novartis), globale Basiskonsumgüter (Procter &amp; Gamble, Coca-Cola) und Wide-Moat-Giganten (Microsoft, Apple, Berkshire Hathaway) mit hoher Preissetzungsmacht und planbaren Cashflows.
                                            </div>
                                        </div>

                                        <div className="p-2.5 rounded-lg bg-background/60 border border-border/60">
                                            <div className="font-bold text-foreground flex items-center justify-between">
                                                <span>20 % – Standard-Werte, Tabak, REITs &amp; Versorger</span>
                                                <span className="text-blue-500 font-mono font-bold">20 %</span>
                                            </div>
                                            <div className="text-muted-foreground text-[11px] mt-1 leading-snug">
                                                Reguläre Industrie- und Standard-Aktien, Tabakkonzerne (BAT, Philip Morris) mit regulatorischen Sonderrisiken, Immobilien / REITs (Realty Income) sowie Versorger. Der klassische Standard-Puffer für solide Dividendenwerte.
                                            </div>
                                        </div>

                                        <div className="p-2.5 rounded-lg bg-background/60 border border-border/60">
                                            <div className="font-bold text-foreground flex items-center justify-between">
                                                <span>25 % – 30 % – Zykliker, Halbleiter &amp; Turnarounds</span>
                                                <span className="text-amber-500 font-mono font-bold">25–30 %</span>
                                            </div>
                                            <div className="text-muted-foreground text-[11px] mt-1 leading-snug">
                                                Stark konjunkturabhängige Branchen (Automobilbau, Halbleiter / Chips, Chemie, Rohstoffe / Bergbau) sowie Unternehmen mit hoher Verschuldung. Hier ist ein größerer Sicherheitspuffer unerlässlich.
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="p-4 rounded-xl bg-primary/5 border border-primary/20">
                                    <h3 className="font-bold flex items-center gap-2 mb-2 text-primary">
                                        <Calculator className="size-4" />
                                        Tipp: Wachstums-Rechner benutzen
                                    </h3>
                                    <p className="text-xs leading-relaxed">
                                        Fällt dir die Schätzung in % schwer? <br />
                                        Nutze den <strong>Wachstums-Rechner</strong> direkt unter dem Eingabefeld. Gib einfach zwei Gewinn-Werte (z.B. 2026 und 2029) aus der Analysten-Tabelle ein. Das Tool rechnet dir die jährliche Rate (CAGR) automatisch aus.
                                    </p>
                                </div>

                                <div className="p-4 rounded-xl bg-muted/30 border border-border/50">
                                    <h3 className="font-bold flex items-center gap-2 mb-2">
                                        <div className="size-2 rounded-full bg-blue-500" />
                                        Tipps für die Suche (Wachstum)
                                    </h3>
                                    <p className="text-xs text-muted-foreground leading-relaxed">
                                        Analysten-Prognosen sind oft unter dem Reiter <strong>&quot;Schätzungen&quot;</strong> (Onvista, Finanzen.net) oder <strong>&quot;Analysen&quot;</strong> (MarketScreener) zu finden. <br />
                                        Suche dort nach dem &quot;Gewinnwachstum&quot; oder schaue dir an, wie sich der geschätzte &quot;Gewinn pro Aktie&quot; über die nächsten 3 Jahre entwickelt.
                                    </p>
                                </div>
                            </div>
                        </div>

                        <div className="p-6 border-t border-border mt-auto">
                            <button
                                onClick={() => setShowGuide(false)}
                                className="w-full py-3 bg-primary text-primary-foreground rounded-xl font-bold hover:opacity-90 transition-opacity"
                            >
                                Alles klar!
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Sticky Header - Consistent Design across app */}
            <div className="shrink-0 bg-background pb-4 -mt-4 -mx-4 px-4 md:-mt-6 md:-mx-6 md:px-6 iphone-landscape-portfolio-header-wrap">
                <div className="border-b bg-card rounded-t-xl -mx-4 md:-mx-6">
                    <div className="w-full pl-14 pr-4 py-4 md:px-6 md:pl-14 xl:pl-6 iphone-landscape-portfolio-header-content">
                        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 iphone-landscape-portfolio-header-row">
                            <div className="flex items-center gap-3 w-full sm:w-auto iphone-landscape-portfolio-title-group">
                                <LandscapeBackButton onClick={handleBack} title={backButtonTitle} />
                                <div className="p-3 rounded-xl bg-gradient-to-br from-blue-500/20 to-indigo-500/20 text-blue-600 dark:text-blue-400 shrink-0 iphone-landscape-portfolio-icon">
                                    <Telescope className="size-6" />
                                </div>
                                <div>
                                    <h1 className="text-3xl font-bold tracking-tight whitespace-nowrap iphone-landscape-portfolio-title">Fairer Wert</h1>
                                    <p className="text-muted-foreground hidden md:block iphone-landscape-portfolio-subtitle">Fundamentalanalyse &amp; Innerer Wert</p>
                                </div>
                            </div>

                            <div className="flex items-center gap-2 ml-auto w-full sm:w-auto justify-end iphone-landscape-portfolio-actions">
                                <button
                                    onClick={() => setShowGuide(true)}
                                    title="Wie funktioniert das? (Anleitung)"
                                    className="text-xs flex items-center gap-1.5 border border-border px-3 py-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shadow-xs group shrink-0"
                                >
                                    <BookOpen size={14} className="text-blue-500 group-hover:scale-110 transition-transform" />
                                    <span className="hidden sm:inline iphone-landscape-hide">Wie funktioniert das? </span>
                                    <span>Anleitung</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Search Bar OR Selected Stock Card */}
            <div className="relative shrink-0">
                    {!selectedSymbol || searchTerm ? (
                        <div className="relative" ref={searchRef}>
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                            <input
                                type="text"
                                placeholder="Aktie suchen (Bestände, Watchlist oder Global)..."
                                value={searchTerm}
                                onChange={(e) => {
                                    setSearchTerm(e.target.value);
                                    setShowStockList(true);
                                }}
                                onFocus={() => setShowStockList(true)}
                                className="w-full pl-9 pr-4 py-2 sm:py-2.5 rounded-xl border border-border bg-card shadow-sm text-sm sm:text-base focus:outline-none focus:ring-2 focus:ring-primary/20"
                            />
                            {isSearching && (
                                <div className="absolute right-3 top-1/2 -translate-y-1/2">
                                    <div className="size-4 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                                </div>
                            )}

                            {showStockList && (
                                <div className="absolute left-0 right-0 top-full max-h-[calc(100vh-180px)] overflow-y-auto border border-border rounded-xl divide-y divide-border bg-card shadow-2xl z-50 mt-2 animate-in fade-in slide-in-from-top-2 duration-200">
                                    <StockTypeFilter
                                        value={typeFilter}
                                        onChange={setTypeFilter}
                                        counts={localMatches.counts}
                                        className="sticky top-0 z-10"
                                    />
                                    {searchTerm ? (
                                        // SEARCH RESULTS (Local + Global)
                                        <>
                                            {localMatches.filtered.length > 0 && (
                                                <div className="bg-primary/5 border-b border-border/50">
                                                    <div className="px-3 py-2 text-xs font-bold text-primary uppercase tracking-widest flex items-center justify-between">
                                                        <span>Deine Bestände / Watchlist</span>
                                                        <span className="bg-primary/10 px-2 py-0.5 rounded-full">{localMatches.filtered.length}</span>
                                                    </div>
                                                    {localMatches.filtered.map(stock => (
                                                        <StockListItem
                                                            key={stock.id}
                                                            stock={stock}
                                                            onClick={() => handleLocalSelect(stock)}
                                                            subtitle={positions.some(p => p.stockId === stock.id) ? "Portfolio" : "Watchlist"}
                                                        />
                                                    ))}
                                                </div>
                                            )}

                                            {searchResults.length > 0 ? (
                                                <div>
                                                    {localMatches.filtered.length > 0 && (
                                                        <div className="px-3 py-2 text-xs font-bold text-muted-foreground uppercase tracking-widest bg-muted/30 border-b border-border/50">
                                                            Globaler Markt
                                                        </div>
                                                    )}
                                                    {searchResults
                                                        // Filter out items already shown in local results to avoid duplicates
                                                        .filter(res => !localMatches.filtered.some(local => local.symbol.toLowerCase() === res.symbol.toLowerCase()))
                                                        .map((res, idx) => (
                                                            <button
                                                                key={`${res.symbol}-${idx}`}
                                                                onClick={() => loadStockData(res.symbol, res.name || res.shortname, false, res.isin)}
                                                                className="w-full p-3 hover:bg-muted transition-colors text-left flex items-center justify-between group border-b border-border/50 last:border-0"
                                                            >
                                                                <div>
                                                                    <div className="font-semibold flex items-center gap-2">
                                                                        <span>{res.symbol}</span>
                                                                        <span className="text-xs text-muted-foreground font-bold border px-1.5 py-0.5 rounded uppercase">{res.exchDisp || res.exch}</span>
                                                                    </div>
                                                                    <div className="text-sm text-muted-foreground truncate max-w-[200px] md:max-w-md">
                                                                        {res.name || res.shortname || res.longname}
                                                                    </div>
                                                                </div>
                                                                <div className="text-right">
                                                                    <div className="text-xs font-bold text-primary/70 uppercase tracking-tighter">Yahoo Global</div>
                                                                </div>
                                                            </button>
                                                        ))}
                                                </div>
                                            ) : !isSearching && localMatches.filtered.length === 0 ? (
                                                <div className="p-8 text-center text-muted-foreground italic">Keine Treffer gefunden</div>
                                            ) : null}
                                        </>
                                    ) : (
                                        // CATEGORIZED SUGGESTIONS (Holdings & Watchlist - No search term)
                                        localMatches && (
                                            <>
                                                {localMatches.owned.length > 0 && (
                                                    <div className="bg-muted/30">
                                                        <div className="px-3 py-2 text-xs font-bold text-muted-foreground uppercase tracking-widest flex items-center justify-between">
                                                            <span>Deine Bestände</span>
                                                            <span className="bg-primary/10 text-primary px-2 py-0.5 rounded-full">{localMatches.owned.length}</span>
                                                        </div>
                                                        {localMatches.owned.map(stock => (
                                                            <StockListItem key={stock.id} stock={stock} onClick={() => handleLocalSelect(stock)} subtitle="Im Portfolio" />
                                                        ))}
                                                    </div>
                                                )}
                                                {localMatches.watch.length > 0 && (
                                                    <div>
                                                        <div className="px-3 py-2 text-xs font-bold text-muted-foreground uppercase tracking-widest flex items-center justify-between border-t border-border/50">
                                                            <span>Watchlist</span>
                                                            <span className="bg-blue-500/10 text-blue-600 px-2 py-0.5 rounded-full">{localMatches.watch.length}</span>
                                                        </div>
                                                        {localMatches.watch.map((stock: any) => (
                                                            <StockListItem key={stock.id} stock={stock} onClick={() => handleLocalSelect(stock)} subtitle="Beobachtet" />
                                                        ))}
                                                    </div>
                                                )}
                                                {localMatches.owned.length === 0 && localMatches.watch.length === 0 && (
                                                    <div className="p-8 text-center text-muted-foreground">
                                                        Keine Bestände oder Watchlist-Einträge gefunden. Nutze die Suche für neue Titel.
                                                    </div>
                                                )}
                                            </>
                                        )
                                    )}
                                </div>
                            )}
                        </div>
                    ) : (
                        // SELECTED STOCK DISPLAY (Stays sticky with header!)
                        <div className="fair-value-stock-card flex items-center gap-2.5 sm:gap-3 p-1.5 sm:p-2 lg:py-1.5 lg:px-3 bg-card/90 backdrop-blur border border-border rounded-xl shadow-sm">
                            {quote?.logoUrl || stocks.find(s => s.symbol === selectedSymbol)?.logoUrl ? (
                                <div className="size-10 sm:size-12 rounded-lg p-1 bg-white border border-border flex items-center justify-center overflow-hidden shrink-0">
                                    <img
                                        src={quote?.logoUrl || stocks.find(s => s.symbol === selectedSymbol)?.logoUrl}
                                        alt="Logo"
                                        className="w-full h-full object-contain"
                                    />
                                </div>
                            ) : (
                                <div className="size-10 sm:size-12 rounded-lg bg-primary/10 flex items-center justify-center text-primary font-bold border border-primary/20 text-sm shrink-0">
                                    {selectedSymbol?.slice(0, 2)}
                                </div>
                            )}
                            <div className="min-w-0 shrink">
                                <Link
                                    to={`/stock/${selectedSymbol}`}
                                    className="font-bold text-sm sm:text-base lg:text-sm hover:text-primary transition-colors block leading-tight"
                                    title="Zur Detailansicht"
                                >
                                    <StockName name={stocks.find(s => s.symbol?.toUpperCase() === selectedSymbol?.toUpperCase() || s.id === selectedSymbol)?.name || quote?.name || selectedSymbol} />
                                </Link>
                                <div className="flex items-center gap-1.5 text-muted-foreground mt-0.5 text-xs flex-wrap">
                                    <span className="font-bold text-foreground">{selectedSymbol}</span>
                                    {(() => {
                                        const matchedStock = stocks.find(s => s.symbol.toLowerCase() === selectedSymbol?.toLowerCase());
                                        const isCurEtf = isEtfAsset(matchedStock, quote, selectedSymbol);
                                        const etfDist = isCurEtf ? getEtfDistributionType(matchedStock, quote, selectedSymbol, typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : Number(dividendYield) || 0) : null;
                                        const stockSect = matchedStock?.sector;
                                        const rawSec = quote?.sector || stockSect;
                                        const displaySec = rawSec && rawSec !== 'Simuliert' ? translateSector(rawSec) : null;
                                        return (
                                            <>
                                                {isCurEtf && etfDist && (
                                                    <span className={cn(
                                                        "text-xs font-bold px-1.5 py-0.5 rounded border leading-none",
                                                        etfDist === 'accumulating'
                                                            ? "bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/35"
                                                            : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/35"
                                                    )}>
                                                        {etfDist === 'accumulating' ? 'ETF · Thesaurierend' : 'ETF · Ausschüttend'}
                                                    </span>
                                                )}
                                                {displaySec && (
                                                    <>
                                                        <span>•</span>
                                                        <span>{displaySec}</span>
                                                    </>
                                                )}
                                            </>
                                        );
                                    })()}
                                </div>
                            </div>
                            {(() => {
                                const headStock = stocks.find(s => s.symbol?.toUpperCase() === selectedSymbol?.toUpperCase() || s.id === selectedSymbol);
                                // Der Live-Kurs aus der Abfrage (quote) ist schon in der Hauptwährung (z. B. GBP). Nur Bestandskurse in Pence (GBp) werden durch 100 geteilt.
                                const stockIsPence = headStock?.currency === 'GBp';
                                const toMajor = (v: number) => (stockIsPence ? v / 100 : v);
                                const quotePrice = quote?.price && quote.price > 0 ? quote.price : 0;
                                const rawLive = quotePrice > 0 ? quotePrice : toMajor(headStock?.currentPrice || 0);
                                if (!(rawLive > 0)) return null;
                                const liveNorm = rawLive;
                                const rawPrev = headStock?.previousClose || 0;
                                const prevNorm = rawPrev > 0 ? toMajor(rawPrev) : 0;
                                const dayPct = prevNorm > 0 ? ((liveNorm - prevNorm) / prevNorm) * 100 : null;
                                const baseCurr = quote?.currency || headStock?.currency || 'USD';
                                const liveCurr = baseCurr === 'GBp' ? 'GBP' : baseCurr;
                                const heldPos = headStock ? positions.find(p => p.stockId === headStock.id && p.shares > 0) : undefined;
                                const heldAvgNorm = heldPos && heldPos.buyPriceAvg > 0 ? toMajor(heldPos.buyPriceAvg) : 0;
                                const depotPct = heldAvgNorm > 0 ? ((liveNorm - heldAvgNorm) / heldAvgNorm) * 100 : null;
                                return (
                                    <div
                                        className="px-4 py-1.5 rounded-xl bg-background/85 border border-border/80 shadow-2xs flex flex-col items-center justify-center text-center shrink-0"
                                        title="Aktueller Marktkurs"
                                    >
                                        <span className="text-xs uppercase tracking-wider font-semibold text-muted-foreground leading-none">
                                            Aktueller Kurs
                                        </span>
                                        <span className="text-2xl font-black font-mono tabular-nums text-foreground leading-tight mt-0.5 whitespace-nowrap">
                                            {liveNorm.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {liveCurr}
                                        </span>
                                        {(dayPct !== null || depotPct !== null) && (
                                            <div className="flex items-center justify-center gap-1.5 text-xs font-mono font-semibold tabular-nums leading-none mt-1 whitespace-nowrap">
                                                {dayPct !== null && (
                                                    <span className={dayPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                                                        {dayPct >= 0 ? '+' : ''}{dayPct.toFixed(2)} %
                                                    </span>
                                                )}
                                                {dayPct !== null && depotPct !== null && (
                                                    <span className="text-muted-foreground/60">·</span>
                                                )}
                                                {depotPct !== null && (
                                                    <span className={depotPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                                                        Depot {depotPct >= 0 ? '+' : ''}{depotPct.toFixed(1)} %
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                );
                            })()}
                            <div className="flex-1 min-w-0" />
                            <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setIsTradeRadarOpen(true)}
                                    className="h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1.5 leading-none text-xs font-semibold rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 transition-all cursor-pointer shadow-sm active:scale-95 whitespace-nowrap"
                                    title="Im Kauf-Radar öffnen (springt direkt zur Watchlist & Aktie)"
                                >
                                    <Radar className="size-3.5 shrink-0" />
                                    <span>Kauf-Radar</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleGoToBuySell('buy')}
                                    className="h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1.5 leading-none text-xs font-semibold rounded-lg bg-blue-600/20 hover:bg-blue-600/35 text-blue-700 dark:text-blue-300 border border-blue-400/35 transition-all cursor-pointer shadow-sm active:scale-95 whitespace-nowrap"
                                    title="Aktie direkt in Kauf / Verkauf öffnen"
                                >
                                    <Calculator className="size-3.5 shrink-0" />
                                    <span>Kauf / Verkauf</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSelectedSymbol(null);
                                        setQuote(null);
                                        setAnalysis(null);
                                        localStorage.removeItem('fair_value_state');
                                    }}
                                    className="h-7 w-7 p-0 inline-flex items-center justify-center leading-none text-muted-foreground hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-all shrink-0 cursor-pointer"
                                    title="Aktie entfernen"
                                >
                                    <X className="size-4" />
                                </button>
                            </div>
                        </div>
                    )}
            </div>

            {
                error && (
                    <div className="p-4 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 rounded-xl border border-red-200 dark:border-red-900/50 flex items-center justify-between gap-3 animate-in fade-in">
                        <div className="flex items-center gap-3 min-w-0">
                            <TriangleAlert className="size-5 shrink-0 text-red-500" />
                            <div className="text-sm font-medium">{error}</div>
                        </div>
                        <button
                            type="button"
                            onClick={() => setError(null)}
                            className="p-1 rounded-lg hover:bg-red-100 dark:hover:bg-red-900/50 text-red-500 hover:text-red-700 dark:hover:text-red-300 transition-colors shrink-0"
                            title="Banner schliessen"
                        >
                            <X className="size-5" />
                        </button>
                    </div>
                )
            }

            {
                loadingData && (
                    <div className="py-12 flex flex-col items-center justify-center text-muted-foreground">
                        <div className="size-8 rounded-full border-2 border-primary border-t-transparent animate-spin mb-4" />
                        <p>Analysiere Fundamentaldaten...</p>
                    </div>
                )
            }

            {
                !selectedSymbol && !loadingData && (
                    <div className="text-center py-20 text-muted-foreground border-2 border-dashed border-border rounded-xl">
                        <Search className="size-10 mx-auto mb-4 opacity-50" />
                        <p className="text-lg font-medium">Suche nach einer Aktie, um zu beginnen</p>
                        <p className="text-sm">Wir laden automatisch EPS, KGV und Wachstumsprognosen.</p>
                    </div>
                )
            }

            {
                quote && !loadingData && (
                    <div className="fair-value-grid flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-3.5 lg:gap-4 animate-in slide-in-from-bottom-4 duration-500 w-full overflow-hidden">

                        {/* INPUTS COLUMN */}
                        <div className="flex flex-col h-full min-h-0 overflow-hidden">
                            <div className="fair-value-col-card bg-card border border-border rounded-xl p-3 md:p-3.5 shadow-sm h-full flex flex-col justify-between gap-2 overflow-y-auto overflow-x-hidden">
                                <div className="space-y-1.5 sm:space-y-2 lg:space-y-1.5 flex-1">
                                    <div className="space-y-1 sm:space-y-1.5 pb-1.5 border-b border-border">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                                            <h2 className="text-base font-semibold flex items-center gap-1.5 shrink-0">
                                                <span className="size-2 rounded-full bg-blue-500 shrink-0" />
                                                Parameter
                                            </h2>
                                        </div>
                                        {isSavedForStock ? (
                                            <span className="inline-flex items-center gap-1.5 text-xs font-bold pl-2.5 pr-1 py-0.5 rounded-lg bg-pink-500/20 text-pink-300 border border-pink-500/50 whitespace-nowrap shrink-0 shadow-2xs">
                                                <Check className="size-3.5 shrink-0 text-pink-400" />
                                                <span>Manuell</span>
                                                <button
                                                    type="button"
                                                    onClick={clearManualValues}
                                                    className="ml-0.5 p-0.5 rounded hover:bg-rose-500/30 text-pink-300/80 hover:text-rose-200 transition-colors"
                                                    title="Manuelle Eingabe löschen und auf Auto-Werte zurücksetzen"
                                                >
                                                    <X className="size-3.5 shrink-0" />
                                                </button>
                                            </span>
                                        ) : (
                                            getCustomBackupForSymbol(selectedSymbol) && (
                                                <div className="inline-flex items-center rounded-lg bg-card/80 hover:bg-card border border-border hover:border-muted-foreground/40 whitespace-nowrap shrink-0 overflow-hidden shadow-2xs transition-colors">
                                                    <button
                                                        type="button"
                                                        onClick={restoreManualValues}
                                                        className="flex items-center gap-1.5 text-xs font-medium pl-2.5 pr-1.5 py-0.5 text-muted-foreground hover:text-foreground transition-colors"
                                                        title="Deine zuvor manuell eingegebenen Werte für diese Aktie wiederherstellen"
                                                    >
                                                        <span>Manuell</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={clearManualValues}
                                                        className="px-1.5 py-0.5 hover:bg-rose-500/20 text-muted-foreground/70 hover:text-rose-400 border-l border-border transition-colors"
                                                        title="Gespeicherte manuelle Eingabe löschen"
                                                    >
                                                        <X className="size-3 shrink-0" />
                                                    </button>
                                                </div>
                                            )
                                        )}
                                    </div>
                                    <div className="grid grid-cols-3 rounded-xl border border-border/80 p-0.5 bg-background/60 shadow-2xs gap-1 w-full">
                                        <button
                                            type="button"
                                            onClick={() => applyAutoValues('conservative')}
                                            className={cn(
                                                "flex items-center justify-center gap-1.5 text-xs px-2 py-1 rounded-lg transition-all whitespace-nowrap font-semibold border cursor-pointer active:scale-[0.98]",
                                                !isSavedForStock && valuationProfile === 'conservative'
                                                    ? "bg-blue-600 text-white border-blue-400 shadow-sm"
                                                    : "bg-card/80 hover:bg-card text-muted-foreground hover:text-foreground border-border hover:border-blue-400/60 shadow-2xs"
                                            )}
                                            title="Sichtweise A: Auto Sicherheit (KGV max. 20, Terminal Growth ≤ 2.0 %, Buffett-Baseline)"
                                        >
                                            <ShieldCheck className={cn("size-3.5 shrink-0", !isSavedForStock && valuationProfile === 'conservative' ? "text-white" : "text-blue-400")} />
                                            <span className="truncate">Sicherheit (A)</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => applyAutoValues('quality')}
                                            className={cn(
                                                "flex items-center justify-center gap-1.5 text-xs px-2 py-1 rounded-lg transition-all whitespace-nowrap font-semibold border cursor-pointer active:scale-[0.98]",
                                                !isSavedForStock && valuationProfile === 'quality'
                                                    ? "bg-purple-600 text-white border-purple-400 shadow-sm"
                                                    : "bg-card/80 hover:bg-card text-muted-foreground hover:text-foreground border-border hover:border-purple-400/60 shadow-2xs"
                                            )}
                                            title="Sichtweise B: Auto Qualität (Historische Qualitätsbewertung KGV bis 25 für Wide-Moat Compounder)"
                                        >
                                            <Sparkles className={cn("size-3.5 shrink-0", !isSavedForStock && valuationProfile === 'quality' ? "text-white" : "text-purple-400")} />
                                            <span className="truncate">Qualität (B)</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => applyAutoValues('risk')}
                                            className={cn(
                                                "flex items-center justify-center gap-1.5 text-xs px-2 py-1 rounded-lg transition-all whitespace-nowrap font-semibold border cursor-pointer active:scale-[0.98]",
                                                !isSavedForStock && valuationProfile === 'risk'
                                                    ? "bg-amber-600 text-white border-amber-400 shadow-sm"
                                                    : "bg-card/80 hover:bg-card text-muted-foreground hover:text-foreground border-border hover:border-amber-400/60 shadow-2xs"
                                            )}
                                            title="Sichtweise C: Risiko-Abschlag (Dämpft Wachstum -25%, KGV max. 20, Sicherheitsmarge +10%)"
                                        >
                                            <TriangleAlert className={cn("size-3.5 shrink-0", !isSavedForStock && valuationProfile === 'risk' ? "text-white" : "text-amber-400")} />
                                            <span className="truncate">Risiko-Abschlag (C)</span>
                                        </button>
                                    </div>
                                </div>

                                {/* Krypto-Bewertungsmodell (ersetzt Aktien-EPS/KGV bei Spot-Kryptos) */}
                                {isCryptoAsset ? (
                                    (() => {
                                        const curP = quote?.price || 0;
                                        const curr = quote?.currency || 'CHF';
                                        const m = cryptoHistoryMetrics;
                                        const distW200 = m && m.sma200W > 0 && curP > 0 ? ((curP - m.sma200W) / m.sma200W) * 100 : null;
                                        const distD200 = m && m.sma200D > 0 && curP > 0 ? ((curP - m.sma200D) / m.sma200D) * 100 : null;
                                        const distD50 = m && m.sma50D > 0 && curP > 0 ? ((curP - m.sma50D) / m.sma50D) * 100 : null;
                                        const ddHigh = m && m.cycleHigh > 0 && curP > 0 ? ((curP - m.cycleHigh) / m.cycleHigh) * 100 : null;

                                        const modelTitle = cryptoCoinBase === 'BTC'
                                            ? 'Bitcoin · Wertspeicher- & Zyklus-Modell'
                                            : cryptoCoinBase === 'ETH'
                                                ? 'Ethereum · Netzwerk- & Zyklus-Modell'
                                                : `${cryptoCoinBase || 'Krypto'} · Zyklus- & Trend-Modell`;

                                        const formulaLabel = valuationProfile === 'quality'
                                            ? 'Qualität B · 35 % 200W-SMA + 65 % SMA 200 (Trend-Mittel)'
                                            : valuationProfile === 'risk'
                                                ? 'Risiko-Abschlag C · 100 % 200W-SMA (Langfrist-Boden)'
                                                : 'Sicherheit A · 65 % 200W-SMA + 35 % SMA 200 (Langfrist-Anker)';

                                        return (
                                            <div className="space-y-3 pt-1">
                                                {/* Modell-Info Banner */}
                                                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="text-xs font-bold text-amber-500 dark:text-amber-400 flex items-center gap-1.5">
                                                            <Coins className="size-4 shrink-0" />
                                                            <span>{modelTitle}</span>
                                                        </span>
                                                        <div className="flex items-center gap-2">
                                                            {m?.loading && (
                                                                <span className="text-xs text-muted-foreground">Lädt Historie…</span>
                                                            )}
                                                            <InfoHelp
                                                                title="Krypto-Bewertung – So liest du die Kennzahlen richtig"
                                                                buttonClassName="h-7 px-2 py-0 inline-flex items-center justify-center gap-1 leading-none rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-500 dark:text-amber-400 text-xs font-semibold transition-colors cursor-pointer shrink-0"
                                                                trigger={
                                                                    <>
                                                                        <HelpCircle className="size-3.5 shrink-0" />
                                                                        <span>Info</span>
                                                                    </>
                                                                }
                                                                items={[
                                                                    {
                                                                        term: '1. Warum kein EPS / KGV?',
                                                                        text: 'Kryptowährungen sind keine Unternehmen und erwirtschaften keinen klassischen Gewinn pro Aktie. Darum nutzt das Krypto-Modell stattdessen historische Zyklus- und Trend-Anker aus der 5-Jahres-Kurshistorie.'
                                                                    },
                                                                    {
                                                                        term: '2. 200-Wochen-Linie (200W-SMA) – Langfrist-Boden',
                                                                        text: 'Der Durchschnitt der letzten 200 Wochen (ca. 4 Jahre). Bei Bitcoin markierte diese Linie historisch die wichtigsten langfristigen Boden- und Akkumulationszonen. Ein Kurs nahe an oder unter der 200W-Linie signalisiert einen starken Zyklus-Rabatt.'
                                                                    },
                                                                    {
                                                                        term: '3. 200-Tage-Linie (SMA 200) & GD 50 – Trend & Timing',
                                                                        text: 'Zeigt die mittelfristige Richtung. Wichtig: Auch wenn der Kurs langfristig günstig ist, bedeutet ein fallender SMA 200 mit GD 50 darunter einen laufenden Abwärtstrend. Deshalb nie alles auf einmal kaufen, sondern gestaffelt in Tranchen.'
                                                                    },
                                                                    {
                                                                        term: '4. 5J-Zyklus-Hoch (Drawdown)',
                                                                        text: 'Krypto-Bärenmärkte korrigieren typischerweise −50 % bis −75 % vom Mehrjahres-Hoch. Ein starker Drawdown zeigt, wie viel Hype bereits abgebaut wurde – garantiert aber allein noch keinen sofortigen Boden.'
                                                                    },
                                                                    {
                                                                        term: '5. Unterschied Bitcoin vs. Ethereum',
                                                                        text: 'Bitcoin (BTC) gilt als digitales Gold (festes 21-Mio.-Limit, geringere Schwankung im Krypto-Bereich). Ethereum (ETH) ist ein Smart-Contract-Netzwerk mit Staking-Ertrag (~2.5–3.5 % p.a.), schwankt aber stärker – hier zusätzlich auf das ETH/BTC-Verhältnis achten.'
                                                                    },
                                                                    {
                                                                        term: '6. Modi A / B / C im Krypto-Modell',
                                                                        text: 'Qualität B (35 % 200W + 65 % SMA 200) bildet den Trend-Mittelwert ab. Sicherheit A (65 % 200W + 35 % SMA 200) ist deutlich konservativer. Risiko-Abschlag C (100 % 200W-SMA) orientiert sich strikt am langfristigen Zyklus-Boden.'
                                                                    }
                                                                ]}
                                                                footer={
                                                                    <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 text-xs space-y-1">
                                                                        <p className="font-bold text-amber-600 dark:text-amber-400">
                                                                            Worauf du im Speziellen achten solltest:
                                                                        </p>
                                                                        <p className="text-muted-foreground leading-relaxed">
                                                                            1. <strong>Immer in Tranchen kaufen</strong> (z. B. über deine Kaufzonen 1 / 2 / 3), nie All-in bei fallendem GD 50.<br />
                                                                            2. <strong>Bodenbildung abwarten</strong> für grössere Nachkäufe – idealerweise erst, wenn der Kurs den GD 50 zurückerobert oder sich stabilisiert.<br />
                                                                            3. <strong>Positionsgrösse begrenzen:</strong> Krypto als gezielte Beimischung im Gesamtdepot halten.
                                                                        </p>
                                                                    </div>
                                                                }
                                                            />
                                                        </div>
                                                    </div>
                                                    <p className="text-xs text-muted-foreground leading-snug">
                                                        Kryptos haben keinen Unternehmensgewinn (EPS / KGV). Der Faire Wert wird aus der <strong>200-Wochen-Linie</strong> und der <strong>200-Tage-Linie</strong> berechnet.
                                                    </p>
                                                </div>

                                                {/* 4 Krypto-Anker Kacheln */}
                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                                    <div className="p-2.5 rounded-xl bg-muted/35 border border-border/70 space-y-1">
                                                        <div className="flex items-center justify-between gap-1 text-xs text-muted-foreground">
                                                            <span className="font-semibold">200-Wochen-Linie</span>
                                                            {m && m.weeksCount > 0 && (
                                                                <span className="text-xs opacity-75">{m.weeksCount} W</span>
                                                            )}
                                                        </div>
                                                        <div className="flex items-baseline justify-between gap-2">
                                                            <span className="font-mono font-bold text-sm text-foreground tabular-nums">
                                                                {m && m.sma200W > 0 ? formatCurrency(m.sma200W, curr, false) : '–'}
                                                            </span>
                                                            {distW200 !== null && (
                                                                <span className={cn("text-xs font-mono font-bold tabular-nums", distW200 <= 15 ? "text-emerald-400" : distW200 >= 80 ? "text-rose-400" : "text-amber-400")}>
                                                                    {distW200 >= 0 ? '+' : ''}{distW200.toFixed(1)} %
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="text-xs text-muted-foreground">Langfristiger Zyklus-Boden</div>
                                                    </div>

                                                    <div className="p-2.5 rounded-xl bg-muted/35 border border-border/70 space-y-1">
                                                        <div className="flex items-center justify-between gap-1 text-xs text-muted-foreground">
                                                            <span className="font-semibold">200-Tage-Linie</span>
                                                            <span className="text-xs opacity-75">SMA 200</span>
                                                        </div>
                                                        <div className="flex items-baseline justify-between gap-2">
                                                            <span className="font-mono font-bold text-sm text-foreground tabular-nums">
                                                                {m && m.sma200D > 0 ? formatCurrency(m.sma200D, curr, false) : '–'}
                                                            </span>
                                                            {distD200 !== null && (
                                                                <span className={cn("text-xs font-mono font-bold tabular-nums", distD200 < 0 ? "text-emerald-400" : distD200 >= 30 ? "text-rose-400" : "text-blue-400")}>
                                                                    {distD200 >= 0 ? '+' : ''}{distD200.toFixed(1)} %
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="text-xs text-muted-foreground">Mittelfristiger Trend-Anker</div>
                                                    </div>

                                                    <div className="p-2.5 rounded-xl bg-muted/35 border border-border/70 space-y-1">
                                                        <div className="flex items-center justify-between gap-1 text-xs text-muted-foreground">
                                                            <span className="font-semibold">5J-Zyklus-Hoch</span>
                                                            <span className="text-xs opacity-75">Drawdown</span>
                                                        </div>
                                                        <div className="flex items-baseline justify-between gap-2">
                                                            <span className="font-mono font-bold text-sm text-foreground tabular-nums">
                                                                {m && m.cycleHigh > 0 ? formatCurrency(m.cycleHigh, curr, false) : '–'}
                                                            </span>
                                                            {ddHigh !== null && (
                                                                <span className={cn("text-xs font-mono font-bold tabular-nums", ddHigh <= -40 ? "text-emerald-400" : ddHigh <= -15 ? "text-amber-400" : "text-rose-400")}>
                                                                    {ddHigh.toFixed(1)} %
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="text-xs text-muted-foreground">Abstand vom Mehrjahres-Hoch</div>
                                                    </div>

                                                    <div className="p-2.5 rounded-xl bg-muted/35 border border-border/70 space-y-1">
                                                        <div className="flex items-center justify-between gap-1 text-xs text-muted-foreground">
                                                            <span className="font-semibold">
                                                                {cryptoCoinBase === 'ETH' && m?.ethBtcRatio ? 'ETH / BTC Verhältnis' : '50-Tage-Linie'}
                                                            </span>
                                                            <span className="text-xs opacity-75">
                                                                {cryptoCoinBase === 'ETH' && m?.ethBtcRatio ? 'Relativkraft' : 'GD 50'}
                                                            </span>
                                                        </div>
                                                        <div className="flex items-baseline justify-between gap-2">
                                                            {cryptoCoinBase === 'ETH' && m?.ethBtcRatio ? (
                                                                <>
                                                                    <span className="font-mono font-bold text-sm text-foreground tabular-nums">
                                                                        {m.ethBtcRatio.toFixed(4)} BTC
                                                                    </span>
                                                                    <span className="text-xs font-medium text-muted-foreground">
                                                                        {m.ethBtcRatio < 0.04 ? 'Günstig vs. BTC' : m.ethBtcRatio > 0.07 ? 'Stark vs. BTC' : 'Neutral'}
                                                                    </span>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <span className="font-mono font-bold text-sm text-foreground tabular-nums">
                                                                        {m && m.sma50D > 0 ? formatCurrency(m.sma50D, curr, false) : '–'}
                                                                    </span>
                                                                    {distD50 !== null && (
                                                                        <span className={cn("text-xs font-mono font-bold tabular-nums", distD50 < 0 ? "text-emerald-400" : "text-blue-400")}>
                                                                            {distD50 >= 0 ? '+' : ''}{distD50.toFixed(1)} %
                                                                        </span>
                                                                    )}
                                                                </>
                                                            )}
                                                        </div>
                                                        <div className="text-xs text-muted-foreground">
                                                            {cryptoCoinBase === 'ETH' && m?.ethBtcRatio ? 'Staking-Ertrag ~2.5–3.5 % p.a.' : 'Kurzfristiges Momentum'}
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* Aktive Formel-Erklärung */}
                                                <div className="p-2.5 rounded-lg bg-background/60 border border-border/60 text-xs text-muted-foreground flex items-center justify-between gap-2">
                                                    <span><strong className="text-foreground">Aktive Berechnung:</strong> {formulaLabel}</span>
                                                </div>

                                                {/* Krypto-Recherche Links */}
                                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs pt-0.5">
                                                    <a
                                                        href="https://de.tradingeconomics.com/crypto"
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="text-blue-500 hover:underline inline-flex items-center gap-1"
                                                    >
                                                        <ExternalLink className="size-3 shrink-0" />
                                                        <span>Trading Economics</span>
                                                    </a>
                                                    <a
                                                        href={cryptoCoinBase === 'ETH' ? 'https://defillama.com/chain/Ethereum' : 'https://www.bitcoinmagazinepro.com/charts/'}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="text-blue-500 hover:underline inline-flex items-center gap-1"
                                                    >
                                                        <ExternalLink className="size-3 shrink-0" />
                                                        <span>{cryptoCoinBase === 'ETH' ? 'DefiLlama TVL' : 'On-Chain Charts'}</span>
                                                    </a>
                                                    <a
                                                        href="https://www.coinglass.com/"
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="text-blue-500 hover:underline inline-flex items-center gap-1"
                                                    >
                                                        <ExternalLink className="size-3 shrink-0" />
                                                        <span>CoinGlass</span>
                                                    </a>
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowAddLinkModal(true)}
                                                        className="text-muted-foreground hover:text-primary font-medium hover:underline inline-flex items-center gap-1 cursor-pointer transition-colors"
                                                        title="Eigenen Recherche-Link hinzufügen"
                                                    >
                                                        <Plus className="size-3" />
                                                        <span>Link hinzufügen</span>
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })()
                                ) : (
                                <>
                                {/* EPS */}
                                {(() => {
                                    const symUpper = (selectedSymbol || '').toUpperCase();
                                    const matchedStock = stocks.find(s => s.symbol.toLowerCase() === symUpper.toLowerCase());
                                    const isCurEtf = isEtfAsset(matchedStock, quote, selectedSymbol);
                                    const curEtfPreset = isCurEtf ? ETF_PRESETS[symUpper] : undefined;
                                    const curPresetResolved = curEtfPreset
                                        ? resolveEtfPresetEps(curEtfPreset, quote?.currency || matchedStock?.currency, fxRates as any)
                                        : null;
                                    const pStatus = curPresetResolved?.status;
                                    const isUnanchoredEtf = isCurEtf && !curEtfPreset && !isSavedForStock;

                                    const handleFreezeEtfAnchor = () => {
                                        if (!selectedSymbol) return;
                                        const numEps = typeof eps === 'string' ? parseFloat(eps) || 0 : Number(eps) || 0;
                                        if (numEps <= 0) return;
                                        const numGrowth = typeof growthRate === 'string' ? parseFloat(growthRate) || 0 : Number(growthRate) || 0;
                                        const numPe = typeof pe === 'string' ? parseFloat(pe) || 0 : Number(pe) || 0;
                                        const numDiv = typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : Number(dividendYield) || 0;
                                        const numDisc = typeof discountRate === 'string' ? parseFloat(discountRate) || 8 : Number(discountRate) || 8;
                                        const numMos = typeof mos === 'string' ? parseFloat(mos) || 15 : Number(mos) || 15;
                                        saveSymbolParamsToLocal(selectedSymbol, {
                                            eps: numEps,
                                            growthRate: numGrowth,
                                            pe: numPe,
                                            dividendYield: numDiv,
                                            discountRate: numDisc,
                                            mos: numMos,
                                            isCustom: true,
                                            valuationMode: valuationProfile,
                                            peHorizon: selectedPeHorizon
                                        });
                                        if (matchedStock) {
                                            updateStock(matchedStock.id, {
                                                fairValueParams: {
                                                    eps: numEps,
                                                    growthRate: numGrowth,
                                                    pe: numPe,
                                                    dividendYield: numDiv,
                                                    discountRate: numDisc,
                                                    mos: numMos,
                                                    isCustom: true,
                                                    updatedAt: new Date().toISOString()
                                                }
                                            });
                                        }
                                        setEpsSourceLabel('Basis-Anker eingefroren');
                                        setIsSavedForStock(true);
                                    };

                                    return (
                                        <div className="space-y-1">
                                            <label className="text-xs sm:text-sm font-medium flex items-center justify-between gap-2 flex-wrap">
                                                <span className="shrink-0 whitespace-nowrap">Gewinn pro Aktie (EPS)</span>
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="text-xs text-muted-foreground font-light whitespace-nowrap truncate">{epsSourceLabel}</span>
                                                    {isCurEtf && pStatus?.asOfLabel && (
                                                        <span
                                                            title={
                                                                pStatus.isGrowthCapped
                                                                    ? `${pStatus.asOfLabel} · Automatische EPS-Fortschreibung nach 12 Monaten gestoppt – bitte Index-KGV prüfen`
                                                                    : pStatus.isStaleWarning
                                                                        ? `${pStatus.asOfLabel} · Preset älter als 6 Monate – Abgleich mit aktuellem Factsheet empfohlen`
                                                                        : `${pStatus.asOfLabel}${pStatus.fxConverted ? ` · Basis ${pStatus.baseCurrency} live in ${pStatus.quoteCurrency} umgerechnet` : ''} · Gedämpfte Fortschreibung (max. 12 M)`
                                                            }
                                                            className={cn(
                                                                "text-xs font-semibold px-1.5 py-0.5 rounded border leading-none whitespace-nowrap shrink-0",
                                                                pStatus.isStaleWarning || pStatus.isGrowthCapped
                                                                    ? "bg-amber-500/15 text-amber-400 border-amber-500/40"
                                                                    : "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                                            )}
                                                        >
                                                            {pStatus.asOfLabel}{pStatus.isGrowthCapped ? ' · Deckel 12M' : ''}
                                                        </span>
                                                    )}
                                                    {isUnanchoredEtf && (
                                                        <span
                                                            title="Kein festes Index-Preset hinterlegt: EPS wird aktuell dynamisch aus Kurs / Index-KGV abgeleitet"
                                                            className="text-xs font-semibold px-1.5 py-0.5 rounded border leading-none whitespace-nowrap shrink-0 bg-amber-500/15 text-amber-400 border-amber-500/40"
                                                        >
                                                            Kein fester Anker
                                                        </span>
                                                    )}
                                                </div>
                                            </label>
                                            <div className="relative">
                                                <input
                                                    type="number"
                                                    step="0.01"
                                                    value={eps}
                                                    onChange={(e) => {
                                                        setEps(e.target.value);
                                                        setEpsSourceLabel('Manuell / Gespeichert');
                                                        setIsSavedForStock(true);
                                                    }}
                                                    className="w-full p-2 lg:py-1 lg:px-2 rounded-lg border border-border bg-background font-mono [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:ring-1 focus:ring-primary h-8 sm:h-8.5 lg:h-7 text-xs sm:text-sm lg:text-xs"
                                                />
                                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-mono">{quote.currency === 'GBp' ? 'GBP' : (quote.currency || 'USD')}</span>
                                            </div>
                                            {isUnanchoredEtf && (
                                                <div className="mt-1 p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2 text-xs">
                                                    <span className="text-amber-300/95 leading-snug">
                                                        <strong>Ohne Preset:</strong> <code className="font-mono">Kurs / Index-KGV</code> wandert mit dem Kurs mit.
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={handleFreezeEtfAnchor}
                                                        className="h-7 inline-flex items-center justify-center leading-none gap-1 px-2.5 py-0 rounded-md bg-amber-500/20 hover:bg-amber-500/35 text-amber-300 border border-amber-400/40 font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                                                        title="Aktuelles EPS einmalig als festen Basis-Anker speichern, damit Kursrückgänge korrekt zu BUY führen"
                                                    >
                                                        <Lock className="size-3 shrink-0" />
                                                        <span>Als Basis-Anker einfrieren</span>
                                                    </button>
                                                </div>
                                            )}
                                            <div className="flex gap-3 mt-1 text-[12px] flex-wrap items-center">
                                                <a
                                                    href={`https://finance.yahoo.com/quote/${selectedSymbol}`}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="text-primary font-medium hover:underline flex items-center gap-1"
                                                >
                                                    <ExternalLink className="size-3" />
                                                    Yahoo Summary
                                                </a>
                                                <a
                                                    href={quote?.isin ? `https://www.finanzen.ch/suchergebnisse?_search=${quote.isin}` : `https://www.finanzen.ch/fundamentalanalyse/${getCleanSearchName(quote?.name || selectedSymbol).toLowerCase().replace(/\s+/g, '-')}`}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="text-primary font-medium hover:underline flex items-center gap-1"
                                                    title={quote?.isin ? "Suche via ISIN" : "Direkt zur Fundamentalanalyse"}
                                                >
                                                    <ExternalLink className="size-3" />
                                                    finanzen.ch
                                                </a>
                                                <a
                                                    href="https://boerse.raiffeisen.ch/"
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="text-primary font-medium hover:underline flex items-center gap-1"
                                                    title="Raiffeisen Börse: Aktuelle Börsenkurse & globale Märkte"
                                                >
                                                    <ExternalLink className="size-3" />
                                                    Raiffeisen Börse
                                                </a>
                                            </div>
                                        </div>
                                    );
                                })()}

                                {/* GROWTH */}
                                <div className="space-y-1">
                                    <label className="text-xs sm:text-sm font-medium flex items-center justify-between gap-2">
                                        <span className="shrink-0 whitespace-nowrap">Wachstum pro Jahr (5J)</span>
                                        <span className={cn("text-xs font-light whitespace-nowrap truncate", growthSourceLabel.includes('Prognose') ? "text-green-500" : "text-muted-foreground")}>
                                            {growthSourceLabel}
                                        </span>
                                    </label>
                                    <div className="space-y-2">
                                        <div className="relative">
                                            <input
                                                type="number"
                                                step="0.5"
                                                value={growthRate}
                                                onChange={(e) => {
                                                    setGrowthRate(e.target.value);
                                                    setGrowthSourceLabel('Manuell / Gespeichert');
                                                    setIsSavedForStock(true);
                                                }}
                                                className="w-full p-2 lg:py-1 lg:px-2 rounded-lg border border-border bg-background font-mono [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:ring-1 focus:ring-primary h-8 sm:h-8.5 lg:h-7 text-xs sm:text-sm lg:text-xs"
                                            />
                                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-mono">%</span>
                                        </div>

                                        {/* GROWTH HELPER TOGGLE */}
                                        <button
                                            type="button"
                                            onClick={() => setShowGrowthHelper(!showGrowthHelper)}
                                            className={cn(
                                                "flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider transition-colors",
                                                showGrowthHelper ? "text-primary" : "text-muted-foreground hover:text-primary"
                                            )}
                                        >
                                            <Calculator className="size-3" />
                                            <span>Wachstums-Rechner (Zinseszins)</span>
                                            {showGrowthHelper ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                                        </button>

                                        {/* GROWTH HELPER PANEL */}
                                        {showGrowthHelper && (
                                            <div className="p-3 bg-primary/5 rounded-xl border border-primary/20 space-y-3 animate-in slide-in-from-top-1 duration-200">
                                                <div className="grid grid-cols-3 gap-2.5">
                                                    <div className="space-y-1">
                                                        <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">Start EPS</label>
                                                        <input
                                                            type="number"
                                                            step="0.01"
                                                            value={startEps || ''}
                                                            onChange={(e) => setStartEps(e.target.value)}
                                                            placeholder="6.67"
                                                            className="w-full p-1.5 text-xs rounded border border-border bg-background font-mono focus:ring-1 focus:ring-primary h-8 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                        />
                                                    </div>
                                                    <div className="space-y-1">
                                                        <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">Ende EPS</label>
                                                        <input
                                                            type="number"
                                                            step="0.01"
                                                            value={endEps || ''}
                                                            onChange={(e) => setEndEps(e.target.value)}
                                                            placeholder="12.19"
                                                            className="w-full p-1.5 text-xs rounded border border-border bg-background font-mono focus:ring-1 focus:ring-primary h-8 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                        />
                                                    </div>
                                                    <div className="space-y-1">
                                                        <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">Jahre</label>
                                                        <input
                                                            type="number"
                                                            step="1"
                                                            value={periodYears || ''}
                                                            onChange={(e) => setPeriodYears(e.target.value)}
                                                            className="w-full p-1.5 text-xs rounded border border-border bg-background font-mono focus:ring-1 focus:ring-primary h-8 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                        />
                                                    </div>
                                                </div>

                                                <div className="flex items-center justify-between pt-2 border-t border-primary/10">
                                                    <div className="text-xs">
                                                        <span className="text-muted-foreground font-medium">Ergebnis: </span>
                                                        <span className="font-bold text-primary font-mono text-sm">{calculatedCagr}%</span>
                                                        <span className="text-muted-foreground text-[10px] ml-1">/ Jahr</span>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setGrowthRate(calculatedCagr);
                                                            setGrowthSourceLabel('Manuell / Gespeichert');
                                                            setIsSavedForStock(true);
                                                            setShowGrowthHelper(false);
                                                        }}
                                                        disabled={calculatedCagr <= 0}
                                                        className="flex items-center gap-1.5 px-3 py-1 bg-primary text-white rounded-lg text-xs font-bold hover:bg-primary/90 disabled:opacity-50 transition-all shadow-xs active:scale-95"
                                                    >
                                                        <Check className="size-3.5" />
                                                        Übernehmen
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                    <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1 text-[12px]">
                                        <a
                                            href={`https://finance.yahoo.com/quote/${selectedSymbol}/analysis`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-primary font-medium hover:underline flex items-center gap-1"
                                        >
                                            <ExternalLink className="size-2.5" />
                                            Yahoo (Analysis)
                                        </a>
                                        <a
                                            href={`https://www.marketscreener.com/search/?q=${encodeURIComponent(quote?.isin || getCleanSearchName(quote?.name || ''))}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-primary font-medium hover:underline flex items-center gap-1"
                                        >
                                            <ExternalLink className="size-2.5" />
                                            MarketScreener
                                        </a>
                                        <a
                                            href={quote?.isin ? `https://www.onvista.de/aktien/isin/${quote.isin}` : `https://www.onvista.de/suche.html?searchText=${encodeURIComponent(getCleanSearchName(quote?.name || ''))}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-primary font-medium hover:underline flex items-center gap-1"
                                        >
                                            <ExternalLink className="size-2.5" />
                                            Onvista.de
                                        </a>
                                        <a
                                            href={quote?.isin ? `https://www.finanzen.net/suchergebnis.asp?key=${quote.isin}` : `https://www.finanzen.net/suchergebnisse?_search=${encodeURIComponent(getCleanSearchName(quote?.name || ''))}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-primary font-medium hover:underline flex items-center gap-1"
                                        >
                                            <ExternalLink className="size-2.5" />
                                            finanzen.net
                                        </a>
                                    </div>
                                </div>

                                {/* 2-COLUMN ROW: DIVIDEND YIELD + DISCOUNT RATE */}
                                <div className="grid grid-cols-2 gap-3 pt-0.5">
                                    {/* DIVIDEND YIELD */}
                                    <div className="space-y-1">
                                        <label className="text-xs sm:text-sm font-medium flex justify-between">
                                            <span>Dividende</span>
                                            <span className="text-[12px] text-muted-foreground font-medium">Aktuell</span>
                                        </label>
                                        <div className="relative">
                                            <input
                                                type="number"
                                                step="0.1"
                                                value={dividendYield}
                                                onChange={(e) => {
                                                    setDividendYield(e.target.value);
                                                    setIsSavedForStock(true);
                                                }}
                                                className="w-full p-2 lg:py-1 lg:px-2 rounded-lg border border-border bg-background font-mono [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:ring-1 focus:ring-primary h-8 sm:h-8.5 lg:h-7 text-xs sm:text-sm lg:text-xs"
                                            />
                                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-mono">%</span>
                                        </div>
                                    </div>

                                    {/* DISCOUNT RATE */}
                                    <div className="space-y-1">
                                        <label className="text-xs sm:text-sm font-medium flex justify-between">
                                            <span>Zielrendite</span>
                                            <span className="text-[12px] text-muted-foreground font-medium">MARR (8%)</span>
                                        </label>
                                        <div className="relative">
                                            <input
                                                type="number"
                                                step="0.5"
                                                value={discountRate}
                                                onChange={(e) => {
                                                    setDiscountRate(e.target.value);
                                                    setIsSavedForStock(true);
                                                }}
                                                className="w-full p-2 lg:py-1 lg:px-2 rounded-lg border border-border bg-background font-mono [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:ring-1 focus:ring-primary h-8 sm:h-8.5 lg:h-7 text-xs sm:text-sm lg:text-xs"
                                            />
                                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-mono">%</span>
                                        </div>
                                    </div>
                                </div>

                                {/* PE RATIO */}
                                <div className="space-y-1">
                                    <div className="flex items-center justify-between gap-1">
                                        <label className="text-xs sm:text-sm font-medium">
                                            Verkaufs-KGV
                                        </label>
                                        <div className="inline-flex items-center rounded-lg border border-border/80 p-0.5 bg-muted/60 gap-1 shadow-2xs">
                                            {(() => {
                                                const is10Y = (selectedPeHorizon === '10Y' && Math.abs(Number(pe) - pe10Year) < 0.01) || (Math.abs(Number(pe) - pe10Year) < 0.01 && Math.abs(Number(pe) - pe5Year) > 0.01);
                                                const is5Y = (selectedPeHorizon === '5Y' && Math.abs(Number(pe) - pe5Year) < 0.01) || (Math.abs(Number(pe) - pe5Year) < 0.01 && Math.abs(Number(pe) - pe10Year) > 0.01 && selectedPeHorizon !== '10Y');
                                                return (
                                                    <>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setPe(pe5Year);
                                                                setSelectedPeHorizon('5Y');
                                                            }}
                                                            className={cn(
                                                                "px-2 py-0.5 text-xs font-bold rounded-md transition-all cursor-pointer flex items-center gap-1",
                                                                is5Y
                                                                    ? "bg-blue-600 text-white shadow-xs"
                                                                    : "text-muted-foreground hover:text-foreground hover:bg-card/80"
                                                            )}
                                                            title={`Historischer 5-Jahres-KGV-Schnitt: ${pe5Year.toFixed(1)}`}
                                                        >
                                                            <span>5J Ø</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setPe(pe10Year);
                                                                setSelectedPeHorizon('10Y');
                                                            }}
                                                            className={cn(
                                                                "px-2 py-0.5 text-xs font-bold rounded-md transition-all cursor-pointer flex items-center gap-1",
                                                                is10Y
                                                                    ? "bg-blue-600 text-white shadow-xs"
                                                                    : "text-muted-foreground hover:text-foreground hover:bg-card/80"
                                                            )}
                                                            title={`Historischer 10-Jahres-KGV-Schnitt: ${pe10Year.toFixed(1)}${isEtfAsset(currentStock, quote, selectedSymbol) ? ' (Standard für ETFs)' : isOilEnergyStock(currentStock, quote, selectedSymbol) ? ' (Standard für Öl-/Energie-Aktien)' : ''}`}
                                                        >
                                                            <span>10J Ø</span>
                                                        </button>
                                                    </>
                                                );
                                            })()}
                                        </div>
                                    </div>
                                    {(() => {
                                        const numEps = typeof eps === 'string' ? parseFloat(eps) || 0 : Number(eps) || 0;
                                        const numGrowth = typeof growthRate === 'string' ? parseFloat(growthRate) || 0 : Number(growthRate) || 0;
                                        const numDiv = typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : Number(dividendYield) || 0;
                                        const symUpper = (selectedSymbol || '').toUpperCase();
                                        const isCurEtf = isEtfAsset(currentStock, quote, selectedSymbol);
                                        const etfDist = isCurEtf ? getEtfDistributionType(currentStock, quote, selectedSymbol, numDiv) : null;
                                        const isBerkshire = symUpper.startsWith('BRK-') || symUpper.startsWith('BRK.') || symUpper === 'BRK';
                                        const usePegy = !isBerkshire && numDiv >= 1.0;
                                        const driverRate = usePegy ? (numGrowth + numDiv) : numGrowth;

                                        const trailingPeVal = (quote?.trailingPE && quote.trailingPE > 3 && quote.trailingPE < 250)
                                            ? quote.trailingPE
                                            : (quote?.price && numEps > 0 ? quote.price / numEps : null);
                                        const forwardPeVal = (quote?.forwardPE && quote.forwardPE > 2 && quote.forwardPE < 200)
                                            ? quote.forwardPE
                                            : ((analysis?.forwardPE && analysis.forwardPE > 2 && analysis.forwardPE < 200)
                                                ? analysis.forwardPE
                                                : (quote?.price && numEps > 0 ? quote.price / numEps : null));
                                        const activePe = forwardPeVal || (typeof pe === 'string' ? parseFloat(pe) : Number(pe)) || trailingPeVal;
                                        const pegVal = (driverRate > 0 && activePe && activePe > 0)
                                            ? parseFloat((activePe / driverRate).toFixed(2))
                                            : (!usePegy && analysis?.pegRatio && analysis.pegRatio > 0 && analysis.pegRatio < 20 ? parseFloat(Number(analysis.pegRatio).toFixed(2)) : null);

                                        const pegTooltip = pegVal === null
                                            ? 'Price/Earnings-to-Growth Verhältnis'
                                            : isCurEtf
                                                ? (etfDist === 'accumulating'
                                                    ? `ETF-PEG ${pegVal.toFixed(2)}: Index-KGV (${activePe ? activePe.toFixed(1) : '-'}) geteilt durch ${numGrowth.toFixed(1)} % Total-Return-Wachstum (Thesaurierend inkl. Wiederanlage). Breite Markt-ETFs notieren typischerweise bei 1.8–2.5.`
                                                    : `ETF-PEGY ${pegVal.toFixed(2)}: Index-KGV (${activePe ? activePe.toFixed(1) : '-'}) geteilt durch ${driverRate.toFixed(1)} % Gesamtertrag (${numGrowth.toFixed(1)} % Kurswachstum + ${numDiv.toFixed(1)} % Ausschüttung). Breite Dividenden-/Markt-ETFs notieren typischerweise bei 1.6–2.4.`)
                                                : isBerkshire
                                                    ? `PEG ${pegVal.toFixed(2)}: KGV (${activePe ? activePe.toFixed(1) : '-'}) geteilt durch ${numGrowth.toFixed(1)} % Wachstum. Hinweis für Berkshire: Die Faustregel „unter 1.5“ gilt nur für Wachstumsaktien — Substanz-Holdings mit hohem Buchwert & Cash-Berg notieren typischerweise bei PEG 2.0–2.6 (fairer Bereich: KGV 18–21).`
                                                    : usePegy
                                                        ? `PEGY ${pegVal.toFixed(2)}: KGV (${activePe ? activePe.toFixed(1) : '-'}) geteilt durch ${driverRate.toFixed(1)} % Gesamtertrag (${numGrowth.toFixed(1)} % Wachstum + ${numDiv.toFixed(1)} % Dividende). Unter 1.5 gilt als gesund.`
                                                        : `PEG ${pegVal.toFixed(2)}: KGV (${activePe ? activePe.toFixed(1) : '-'}) geteilt durch ${numGrowth.toFixed(1)} % EPS-Wachstum. Unter 1.5 gilt als gesunde Wachstumsprämie.`;

                                        const pegColorClass = pegVal === null
                                            ? "text-foreground"
                                            : isCurEtf
                                                ? (pegVal <= 2.2 ? "text-emerald-400" : pegVal <= 2.8 ? "text-amber-400" : "text-rose-400")
                                                : isBerkshire
                                                    ? ((activePe && activePe <= 19.0) ? "text-emerald-400" : (activePe && activePe <= 23.5) ? "text-amber-400" : "text-rose-400")
                                                    : pegVal < 1.0
                                                        ? "text-emerald-400"
                                                        : pegVal <= 1.5
                                                            ? "text-emerald-300"
                                                            : pegVal <= 2.0
                                                                ? "text-amber-400"
                                                                : "text-rose-400";

                                        return (
                                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 lg:gap-1.5 text-[11px] lg:text-[10px] text-muted-foreground bg-muted/40 p-1.5 lg:p-1 rounded-lg border border-border/50">
                                                <div title="Historisches KGV der vergangenen 12 Monate (Trailing Twelve Months)">
                                                    <span className="block text-[10px] uppercase font-semibold text-muted-foreground/75">KGV (TTM):</span>
                                                    <span className="font-mono font-bold text-foreground">
                                                        {trailingPeVal !== null ? trailingPeVal.toFixed(1) : '-'}
                                                    </span>
                                                </div>
                                                <div title="Erwartetes KGV bezogen auf den geschätzten Konsens-Gewinn der nächsten 12 Monate">
                                                    <span className="block text-[10px] uppercase font-semibold text-muted-foreground/75">Forward (1J):</span>
                                                    <span className="font-mono font-bold text-foreground">
                                                        {forwardPeVal !== null ? forwardPeVal.toFixed(1) : '-'}
                                                    </span>
                                                </div>
                                                <div title={pegTooltip}>
                                                    <span className="block text-[10px] uppercase font-semibold text-muted-foreground/75">
                                                        {usePegy ? 'PEGY-Ratio:' : 'PEG-Ratio:'}
                                                    </span>
                                                    <span className={cn("font-mono font-bold", pegColorClass)}>
                                                        {pegVal !== null ? pegVal.toFixed(2) : '-'}
                                                    </span>
                                                </div>
                                                <div title="Impliziertes ewiges Wachstum für Phase 2 (DCF-Äquivalent)">
                                                    <span className="block text-[10px] uppercase font-semibold text-muted-foreground/75">Terminal:</span>
                                                    <span className={cn(
                                                        "font-mono font-bold",
                                                        calculation.equivalentTerminalGrowth === null
                                                            ? "text-foreground"
                                                            : calculation.equivalentTerminalGrowth < 0
                                                                ? "text-rose-400"
                                                                : calculation.equivalentTerminalGrowth <= 2.0
                                                                    ? "text-emerald-400"
                                                                    : "text-purple-400"
                                                    )}>
                                                        {calculation.equivalentTerminalGrowth !== null ? ((calculation.equivalentTerminalGrowth > 0 ? '+' : '') + calculation.equivalentTerminalGrowth.toFixed(1) + ' %') : '-'}
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })()}
                                    <div className="relative">
                                        <input
                                            type="number"
                                            step="0.5"
                                            value={pe}
                                            onChange={(e) => {
                                                setPe(e.target.value);
                                                setSelectedPeHorizon('custom');
                                                setIsSavedForStock(true);
                                            }}
                                            className="w-full p-2 lg:py-1 lg:px-2 rounded-lg border border-border bg-background font-mono [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:ring-1 focus:ring-primary h-8 sm:h-8.5 lg:h-7 text-xs sm:text-sm lg:text-xs"
                                        />
                                        {calculation.isCorrectionNeeded && (
                                            <div className="text-xs text-amber-600 mt-1 flex items-center gap-1.5 leading-tight font-medium">
                                                <TriangleAlert className="size-3.5 shrink-0" />
                                                <span>KGV über gewähltem Limit (Ref: {calculation.ruleOneLimit.toFixed(1)})</span>
                                            </div>
                                        )}
                                    </div>
                                    {calculation.equivalentTerminalGrowth !== null && (
                                        <div className="text-[12px] text-muted-foreground/90 mt-1.5 space-y-1.5 leading-normal">
                                            <div className="flex items-start gap-1">
                                                <span className="shrink-0 select-none">💡</span>
                                                <div className="flex-1">
                                                    <strong className={calculation.equivalentTerminalGrowth < 0 ? "text-rose-400" : calculation.equivalentTerminalGrowth <= 2.0 ? "text-emerald-400" : "text-purple-400"}>
                                                        Entspricht {calculation.equivalentTerminalGrowth > 0 ? '+' : ''}{calculation.equivalentTerminalGrowth.toFixed(1)} %
                                                    </strong>{' '}
                                                    langfristigem Wachstum (Terminal Growth).
                                                </div>
                                            </div>

                                            {calculation.equivalentTerminalGrowth < 0 ? (
                                                <div className="flex items-start gap-1 text-rose-400/90 font-medium">
                                                    <span className="shrink-0 select-none">⚠️</span>
                                                    <div className="flex-1">
                                                        <em>Negatives Terminal Growth:</em> Ein KGV von {pe} impliziert rechnerisch schrumpfende Dauererträge.
                                                    </div>
                                                </div>
                                            ) : valuationProfile === 'conservative' ? (
                                                <div className="flex items-start gap-1 text-blue-400/90 font-medium">
                                                    <span className="shrink-0 select-none">🛡️</span>
                                                    <div className="flex-1">
                                                        <em>Sichtweise A (Sicherheit):</em> KGV gedeckelt, damit ewiges Wachstum strikt &le; 2,0 % (BIP-Grenze) bleibt.
                                                    </div>
                                                </div>
                                            ) : valuationProfile === 'risk' ? (
                                                <div className="flex items-start gap-1 text-amber-400/90 font-medium">
                                                    <span className="shrink-0 select-none">⚠️</span>
                                                    <div className="flex-1">
                                                        <em>Sichtweise C (Risiko-Abschlag):</em> Temporärer Dämpfungsabschlag (Wachstum -25%, KGV max. 20, Sicherheitsmarge +10%).
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="flex items-start gap-1 text-purple-400/90 font-medium">
                                                    <span className="shrink-0 select-none">⭐</span>
                                                    <div className="flex-1">
                                                        <em>Sichtweise B (Qualität):</em> Historischer Qualitätsaufschlag erlaubt (bis KGV 25 für Wide-Moat-Champions).
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Custom links for Fair Value / Valuation */}
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 pt-1.5 border-t border-border/40 text-[12px]">
                                        {(() => {
                                            const savedMap = selectedSymbol ? getSavedSymbolParams(selectedSymbol) : null;
                                            const fvLinks: any[] = currentStock?.fairValueQuickLinks && currentStock.fairValueQuickLinks.length > 0
                                                ? currentStock.fairValueQuickLinks
                                                : (savedMap?.fairValueQuickLinks || []);

                                            return fvLinks.map((link: any) => {
                                                const label = link.label?.trim() || link.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
                                                return (
                                                    <div key={link.id} className="inline-flex items-center gap-1 group">
                                                        <a
                                                            href={link.url}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="text-primary font-medium hover:underline flex items-center gap-1"
                                                            title={link.url}
                                                        >
                                                            <ExternalLink className="size-2.5 shrink-0" />
                                                            <span className="truncate max-w-[180px]">{label}</span>
                                                        </a>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                if (currentStock) {
                                                                    removeFairValueQuickLink(currentStock.id, link.id);
                                                                }
                                                                if (selectedSymbol) {
                                                                    try {
                                                                        const key = selectedSymbol.toUpperCase();
                                                                        const mapRaw = localStorage.getItem('fair_value_params_map');
                                                                        if (mapRaw) {
                                                                            const map = JSON.parse(mapRaw);
                                                                            if (map[key] && map[key].fairValueQuickLinks) {
                                                                                map[key].fairValueQuickLinks = map[key].fairValueQuickLinks.filter((l: any) => l.id !== link.id);
                                                                                localStorage.setItem('fair_value_params_map', JSON.stringify(map));
                                                                            }
                                                                        }
                                                                    } catch (e) {
                                                                        console.warn('Failed removing fv link', e);
                                                                    }
                                                                }
                                                            }}
                                                            className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded p-0.5 transition-colors opacity-60 group-hover:opacity-100"
                                                            title="Link entfernen"
                                                        >
                                                            <X className="size-2.5" />
                                                        </button>
                                                    </div>
                                                );
                                            });
                                        })()}

                                        <button
                                            type="button"
                                            onClick={() => setShowAddLinkModal(true)}
                                            className="text-muted-foreground hover:text-primary font-medium hover:underline flex items-center gap-1 cursor-pointer transition-colors"
                                            title="Eigenen Recherche-Link für den Fairen Wert hinzufügen"
                                        >
                                            <Plus className="size-2.5" />
                                            <span>Link hinzufügen</span>
                                        </button>
                                    </div>
                                </div>
                                </>
                                )}
                                </div>

                                {/* MARGIN OF SAFETY (Anchored to bottom so left card ends exactly aligned with right card) */}
                                <div className="fair-value-mos-box space-y-1 pt-1.5 mt-auto border-t border-border/50">
                                    <label className="text-xs sm:text-sm font-medium flex justify-between items-center">
                                        <span>Sicherheitsmarge</span>
                                        <span className="text-[12px] text-muted-foreground font-medium">
                                            {(() => {
                                                if (isCryptoAsset) {
                                                    return Number(mos) <= 15 ? 'Krypto Standard-Puffer' : Number(mos) <= 25 ? 'Krypto Zyklus-Puffer' : 'Krypto Crash-Puffer';
                                                }
                                                const isCurrentEtf = isEtfAsset(currentStock, quote, selectedSymbol);
                                                if (isCurrentEtf) {
                                                    return Number(mos) <= 10 ? 'ETF Qualität / Markt (10%)' : Number(mos) <= 15 ? 'ETF Sicherheit (15%)' : 'ETF Strenger Crash-Puffer';
                                                }
                                                return Number(mos) <= 15 ? 'Qualitätsführer / Defensiv' : Number(mos) <= 20 ? 'Standard / Tabak / REITs' : 'Zykliker / Risiko';
                                            })()}
                                        </span>
                                    </label>
                                    <div className="flex items-center gap-2">
                                        <div className="relative w-24 sm:w-28 shrink-0">
                                            <input
                                                type="number"
                                                step="5"
                                                value={mos}
                                                onChange={(e) => {
                                                    setMos(e.target.value);
                                                    setIsSavedForStock(true);
                                                }}
                                                className="w-full p-2 lg:py-1 lg:px-2 rounded-lg border border-border bg-background font-mono [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:ring-1 focus:ring-primary h-8 sm:h-8.5 lg:h-7 text-xs sm:text-sm lg:text-xs"
                                            />
                                            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-mono">%</span>
                                        </div>
                                        <div className="grid grid-cols-4 gap-1.5 flex-1">
                                            {(isEtfAsset(currentStock, quote, selectedSymbol) ? [10, 15, 20, 25] : [15, 20, 25, 30]).map((val) => (
                                                <button
                                                    key={val}
                                                    type="button"
                                                    onClick={() => {
                                                        setMos(val);
                                                        setIsSavedForStock(true);
                                                    }}
                                                    className={cn(
                                                        "py-1 text-xs rounded-md border font-mono transition-colors text-center font-medium",
                                                        Number(mos) === val
                                                            ? "bg-primary text-primary-foreground border-primary font-bold shadow-2xs"
                                                            : "bg-muted/50 hover:bg-muted text-muted-foreground border-border/60"
                                                    )}
                                                >
                                                    {val}%
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* RESULTS COLUMN */}
                        <div className="flex flex-col h-full min-h-0 overflow-hidden">
                            <div className="fair-value-col-card bg-card border border-border rounded-xl p-3 md:p-3.5 shadow-sm h-full flex flex-col justify-between overflow-y-auto overflow-x-hidden">
                                {/* Upper Header & Traffic Light Area - Vertically centered between top field edge and Bewertung card */}
                                <div className="fair-value-circle-wrap relative flex flex-col items-center justify-center py-0.5 shrink-0">
                                    <h2 className="text-sm sm:text-base font-semibold flex items-center gap-2 self-start mb-1 xl:mb-0 xl:absolute xl:top-0 xl:left-0">
                                        <span className="size-2 rounded-full bg-purple-500" />
                                        Bewertung
                                    </h2>

                                    {/* Erklärung im freien Raum unter '● Bewertung', linksbündig mit dem unteren Feld */}
                                    {(() => {
                                        const ratingLines = isUndervalued
                                            ? { line1: 'Kurs unter dem Kauflimit', line2: '(inkl. Sicherheitsmarge)' }
                                            : isFairHold
                                                ? { line1: 'Bis zu +12 % über fairem Wert', line2: 'Bestände entspannt halten' }
                                                : isRichHold
                                                    ? { line1: '+12 % bis +45 % über fairem Wert', line2: 'Bestände halten, kein Neukauf' }
                                                    : { line1: 'Mehr als +45 % über fairem Wert', line2: 'Hohes Korrekturrisiko' };

                                        const ratingTitle = isUndervalued
                                            ? 'KAUFEN (Unterbewertet)'
                                            : isFairHold
                                                ? 'HOLD (Fair bewertet)'
                                                : isRichHold
                                                    ? 'HOLD (Hoch bewertet)'
                                                    : 'TEUER (Überbewertet)';

                                        return (
                                            <>
                                                {/* Eingepasste Erklärung unter '● Bewertung', bündig mit der linken Außenkante des unteren Felds */}
                                                <div
                                                    className={cn(
                                                        "pointer-events-none absolute left-0 top-6 xl:top-6.5 w-[calc(50%-4rem)] xl:w-[calc(50%-5rem)] max-w-[210px] text-left transition-all duration-200 z-10",
                                                        isRatingHovered ? "opacity-100 translate-y-0" : "opacity-0 -translate-y-1"
                                                    )}
                                                >
                                                    <div className={cn("font-bold text-[12px] leading-tight", isUndervalued ? "text-emerald-400" : isFairHold ? "text-yellow-400" : isRichHold ? "text-amber-400" : "text-rose-400")}>
                                                        {ratingTitle}
                                                    </div>
                                                    <div className="text-foreground/90 text-[11px] leading-snug mt-0.5 font-medium">
                                                        <div>{ratingLines.line1}</div>
                                                        <div className="text-muted-foreground">{ratingLines.line2}</div>
                                                    </div>
                                                </div>

                                                {/* Traffic Light Badge (Abgerundetes Quadrat) */}
                                                <div
                                                    onMouseEnter={() => setIsRatingHovered(true)}
                                                    onMouseLeave={() => setIsRatingHovered(false)}
                                                    className={cn(
                                                        "fair-value-circle fair-value-badge relative w-40 sm:w-48 lg:w-44 xl:w-52 py-2 px-3 sm:py-2.5 sm:px-4 rounded-2xl flex flex-col items-center justify-center border-2 shadow-md transition-all duration-500 text-center cursor-help",
                                                        isUndervalued
                                                            ? "bg-emerald-500/10 border-emerald-500 text-emerald-400 shadow-emerald-500/20"
                                                            : isFairHold
                                                                ? "bg-yellow-500/10 border-yellow-500 text-yellow-500 shadow-yellow-500/20"
                                                                : isRichHold
                                                                    ? "bg-amber-500/10 border-amber-500 text-amber-500 shadow-amber-500/20"
                                                                    : "bg-red-500/10 border-red-500 text-red-500 shadow-red-500/20"
                                                    )}
                                                >
                                                    <div className="flex flex-col items-center justify-center w-full">
                                                        <div className="text-sm sm:text-base lg:text-base xl:text-lg font-black leading-tight whitespace-nowrap tabular-nums">
                                                            {formatCurrency(currentPrice, quote.currency, false)}
                                                        </div>
                                                        <div className="text-[10px] sm:text-xs font-semibold opacity-85 leading-tight mb-1 sm:mb-1.5">
                                                            Aktueller Kurs
                                                        </div>
                                                        <div className="text-xs sm:text-sm font-black tracking-wider uppercase opacity-90 leading-tight">
                                                            {isUndervalued ? 'KAUFEN' : (isFairHold || isRichHold) ? 'HOLD' : 'TEUER'}
                                                        </div>
                                                        <div className="text-[10px] sm:text-xs font-bold tracking-tight opacity-75 mt-0.5 leading-tight">
                                                            {isUndervalued ? 'Unterbewertet' : isFairHold ? 'Fair bewertet' : isRichHold ? 'Hoch bewertet' : 'Überbewertet'}
                                                        </div>
                                                    </div>
                                                </div>
                                            </>
                                        );
                                    })()}
                                </div>

                                {/* DeltaValue Style Bewertung Card */}
                                {calculation.fairValue > 0 && currentPrice > 0 && (() => {
                                    const fv = calculation.fairValue;
                                    const curP = currentPrice;
                                    const diffPct = Math.round(((fv - curP) / fv) * 100);
                                    const potentialPct = curP > 0 ? Math.round(((fv - curP) / curP) * 100) : 0;
                                    const overvaluationPct = Math.round(((curP - fv) / fv) * 100);

                                    const activeLimit = (currentStock?.targetPrice && currentStock.targetPrice > 0)
                                        ? currentStock.targetPrice
                                        : calculation.buyPrice;
                                    const isMatchingBuyPrice = Math.abs(activeLimit - calculation.buyPrice) < 0.01;
                                    const isMatchingFairValue = Math.abs(activeLimit - calculation.fairValue) < 0.01;

                                    const savedType = currentStock?.targetPriceType;
                                    let effectiveLimitType: 'conservative' | 'quality' | 'risk' | 'fairValue' | 'manual' = 'manual';
                                    if (savedType) {
                                        effectiveLimitType = savedType;
                                    } else if (isMatchingBuyPrice) {
                                        effectiveLimitType = valuationProfile;
                                    } else if (isMatchingFairValue) {
                                        effectiveLimitType = 'fairValue';
                                    } else {
                                        effectiveLimitType = 'manual';
                                    }

                                    const limitName = effectiveLimitType === 'manual'
                                        ? 'Kauflimit (Manuell)'
                                        : effectiveLimitType === 'risk'
                                            ? 'Kauflimit (C)'
                                            : effectiveLimitType === 'quality'
                                                ? 'Kauflimit (B)'
                                                : effectiveLimitType === 'conservative'
                                                    ? 'Kauflimit (A)'
                                                    : 'fairem Wert';
                                    const limitDiffPct = activeLimit > 0 ? ((curP - activeLimit) / activeLimit) * 100 : 0;

                                    return (
                                        <div className={cn(
                                            "fair-value-bewertung-box p-2.5 sm:p-3 lg:py-2.5 lg:px-3 rounded-xl border text-center transition-all shrink-0 min-h-[148px] lg:min-h-[138px] xl:min-h-[148px] flex flex-col justify-between",
                                            isUndervalued
                                                ? "bg-emerald-500/10 border-emerald-500/30"
                                                : isFairHold
                                                    ? "bg-yellow-500/10 border-yellow-500/30"
                                                    : isRichHold
                                                        ? "bg-amber-500/10 border-amber-500/30"
                                                        : "bg-rose-500/10 border-rose-500/30"
                                        )}>
                                            <div className="flex flex-col items-center justify-center">
                                                {/* 1. Zeile: Abstand zum fairen Wert */}
                                                <div className={cn(
                                                    "text-base sm:text-lg font-black font-mono tracking-tight flex items-baseline justify-center gap-1.5 flex-wrap",
                                                    isUndervalued
                                                        ? "text-emerald-400"
                                                        : isFairHold
                                                            ? (diffPct >= 0 ? "text-emerald-400" : "text-yellow-400")
                                                            : isRichHold
                                                                ? "text-amber-400"
                                                                : "text-rose-400"
                                                )}>
                                                    <span>{diffPct > 0 ? `+${diffPct}%` : diffPct < 0 ? `+${overvaluationPct}%` : `0%`}</span>
                                                    <span className="text-sm sm:text-base font-bold font-sans tracking-normal opacity-90">
                                                        {diffPct > 0 ? 'unter fairem Wert' : diffPct < 0 ? 'über fairem Wert' : 'Exakt auf fairem Wert'}
                                                    </span>
                                                </div>

                                                {/* 2. Zeile direkt darunter: Abstand zum Limit (gleich groß, Signal-Farben: Rot wenn über Limit, Grün wenn unter Limit) */}
                                                {activeLimit > 0 && !isMatchingFairValue && (
                                                    <div className={cn(
                                                        "text-base sm:text-lg font-black font-mono tracking-tight flex items-baseline justify-center gap-1.5 flex-wrap mt-0.5",
                                                        limitDiffPct > 0 ? "text-rose-400" : "text-emerald-400"
                                                    )}>
                                                        <span>{limitDiffPct > 0 ? `+${limitDiffPct.toFixed(1)}%` : `${limitDiffPct.toFixed(1)}%`}</span>
                                                        <span className="text-sm sm:text-base font-bold font-sans tracking-normal opacity-90">
                                                            {limitDiffPct >= 0 ? `über ${limitName}` : `unter ${limitName}`}
                                                        </span>
                                                    </div>
                                                )}

                                                <div className="text-[13px] font-medium mt-2 mb-1.5 text-muted-foreground leading-normal">
                                                    {isUndervalued && (
                                                        <>
                                                            <div className="text-emerald-400 font-medium">Unterbewertet mit attraktiver Sicherheitsmarge für Neukäufe.</div>
                                                            <div className="mt-0.5 font-bold text-emerald-400">
                                                                +{potentialPct} % Kurspotenzial
                                                            </div>
                                                        </>
                                                    )}
                                                    {isFairHold && (
                                                        <>
                                                            <div className="text-yellow-400 font-medium">Kurs im fairen Bewertungskorridor.</div>
                                                            <div className="mt-0.5 font-bold text-yellow-400">Bestände halten.</div>
                                                        </>
                                                    )}
                                                    {isRichHold && (
                                                        <>
                                                            <div className="text-amber-400 font-medium">Hoch bewertet gegenüber dem fundamentalen Wert.</div>
                                                            <div className="mt-0.5 font-bold text-amber-400">
                                                                Für Bestände: Entspannt halten – aktuell kein Neukauf.
                                                            </div>
                                                        </>
                                                    )}
                                                    {isOverheated && (
                                                        <>
                                                            <div className="text-rose-400 font-medium">Überbewertet – hohes Korrekturrisiko bezogen auf fundamentale Kennzahlen.</div>
                                                            <div className="mt-0.5 font-bold text-rose-400">Aktuell kein Neukauf.</div>
                                                        </>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Wachstums- & Plausibilitäts-Check (PEG-Fazit) - Einheitlich 12px */}
                                            {growthCheck && (
                                                <div className="pt-2.5 border-t border-border/40 text-[12px] text-left leading-normal flex items-start gap-1.5 text-foreground">
                                                    <span className="text-sm shrink-0 select-none mt-0.5">{growthCheck.icon}</span>
                                                    <div className="min-w-0 flex-1">
                                                        <strong className={cn("font-bold mr-1.5 text-[12px]", growthCheck.badgeColor)}>{growthCheck.title}:</strong>
                                                        <span className="text-foreground/95 text-[12px]">{growthCheck.text}</span>
                                                    </div>
                                                </div>
                                            )}

                                            {/* Fundamentale Abwärtsabsicherung / Risikoprofil - Einheitlich 12px */}
                                            <div className="pt-2.5 border-t border-border/40 text-[12px] text-left leading-normal flex items-start gap-1.5 text-foreground">
                                                <span className="text-sm shrink-0 select-none mt-0.5">{downsideProtection.icon}</span>
                                                <div className="min-w-0 flex-1">
                                                    <strong className="font-bold text-foreground mr-1.5 text-[12px]">{downsideProtection.title}:</strong>
                                                    <span className="text-foreground/95 text-[12px]">{downsideProtection.text}</span>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })()}

                                    {/* Fair Value */}
                                    {(() => {
                                        const isQualityMode = !isSavedForStock && valuationProfile === 'quality';
                                        const isRiskMode = !isSavedForStock && valuationProfile === 'risk';
                                        const isManualMode = isSavedForStock;

                                        const profileColor = isManualMode
                                            ? "text-pink-400"
                                            : isRiskMode
                                                ? "text-amber-400"
                                                : isQualityMode
                                                    ? "text-purple-400"
                                                    : "text-blue-400";

                                        const profileSubtextColor = isManualMode
                                            ? "text-pink-300/85"
                                            : isRiskMode
                                                ? "text-amber-300/85"
                                                : isQualityMode
                                                    ? "text-purple-300/85"
                                                    : "text-blue-300/85";

                                        const profileBorderBg = isManualMode
                                            ? "border-pink-500/35 bg-pink-500/5"
                                            : isRiskMode
                                                ? "border-amber-500/40 bg-amber-500/10"
                                                : isQualityMode
                                                    ? "border-purple-500/35 bg-purple-500/5"
                                                    : "border-blue-500/35 bg-blue-500/5";

                                        return (
                                            <div className={cn(
                                                "fair-value-fairvalue-box p-2 sm:p-2.5 lg:py-2 lg:px-3 rounded-xl border transition-all shadow-xs shrink-0",
                                                profileBorderBg
                                            )}>
                                                <div className="flex justify-between items-center gap-2 mb-0.5">
                                                    <span className={cn("font-bold text-base sm:text-lg shrink-0 whitespace-nowrap", profileColor)}>
                                                        Fairer Wert
                                                    </span>
                                                    <div className="flex items-center gap-1.5 sm:gap-2">
                                                        <span className={cn("font-mono font-black text-base sm:text-lg whitespace-nowrap tabular-nums", profileColor)}>
                                                            {formatCurrency(calculation.fairValue, quote.currency, false)}
                                                        </span>
                                                        {calculation.fairValue > 0 && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    const val = calculation.fairValue.toFixed(2);
                                                                    setBuyLimitInput(val);
                                                                    handleSaveBuyLimit(val, 'fairValue');
                                                                }}
                                                                className={cn(
                                                                    "px-2 py-0.5 text-[11px] font-semibold rounded-md border transition-all flex items-center gap-1 shadow-2xs active:scale-95 cursor-pointer whitespace-nowrap",
                                                                    isManualMode
                                                                        ? "bg-pink-600/20 hover:bg-pink-600/35 text-pink-300 border-pink-400/30"
                                                                        : isRiskMode
                                                                            ? "bg-amber-600/20 hover:bg-amber-600/35 text-amber-300 border-amber-400/30"
                                                                            : isQualityMode
                                                                                ? "bg-purple-600/20 hover:bg-purple-600/35 text-purple-300 border-purple-400/30"
                                                                                : "bg-blue-600/20 hover:bg-blue-600/35 text-blue-300 border-blue-400/30"
                                                                )}
                                                                title="Fairen Wert (ohne Sicherheitsmarge) direkt als aktives Kauflimit übernehmen"
                                                            >
                                                                <Target className="size-3 shrink-0" />
                                                                <span>Als Kauflimit</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                                <p className={cn("text-xs", profileSubtextColor)}>
                                                    {isCryptoAsset
                                                        ? 'Krypto-Zykluswert aus 200-Wochen-Linie & 200-Tage-Linie'
                                                        : `Innerer Wert heute (${discountRate}% Zielrendite + Dividenden)`}
                                                </p>
                                                {!isCryptoAsset && isYieldGap && (
                                                    <p className="text-xs text-amber-400/90 mt-1.5 leading-snug italic font-medium">
                                                        Hinweis: Renditeerwartung ({discountRate}%) liegt über Ertrag ({growthRate}% + {dividendYield}%) bei steigendem KGV.
                                                    </p>
                                                )}
                                            </div>
                                        );
                                    })()}

                                    {/* Buy Price */}
                                    {(() => {
                                        const isQualityMode = !isSavedForStock && valuationProfile === 'quality';
                                        const isRiskMode = !isSavedForStock && valuationProfile === 'risk';
                                        const isManualMode = isSavedForStock;

                                        const kaufpreisTextColor = isManualMode
                                            ? "text-pink-400"
                                            : isRiskMode
                                                ? "text-amber-400"
                                                : isQualityMode
                                                    ? "text-purple-400"
                                                    : "text-blue-400";

                                        const kaufpreisBorderBg = isManualMode
                                            ? "border-pink-500 bg-pink-500/5"
                                            : isRiskMode
                                                ? "border-amber-500 bg-amber-500/10"
                                                : isQualityMode
                                                    ? "border-purple-500 bg-purple-500/5"
                                                    : "border-blue-500 bg-blue-500/5";

                                        const kaufpreisQuickBtnColor = isManualMode
                                            ? "bg-pink-600/20 hover:bg-pink-600/35 text-pink-300 border-pink-400/30"
                                            : isRiskMode
                                                ? "bg-amber-600/20 hover:bg-amber-600/35 text-amber-300 border-amber-400/30"
                                                : isQualityMode
                                                    ? "bg-purple-600/20 hover:bg-purple-600/35 text-purple-300 border-purple-400/30"
                                                    : "bg-blue-600/20 hover:bg-blue-600/35 text-blue-300 border-blue-400/30";

                                        const kaufpreisSubtextColor = isManualMode
                                            ? "text-pink-300/85"
                                            : isRiskMode
                                                ? "text-amber-300/85"
                                                : isQualityMode
                                                    ? "text-purple-300/85"
                                                    : "text-blue-300/85";

                                        const modeLabel = isSavedForStock
                                            ? 'Manuell'
                                            : valuationProfile === 'quality'
                                                ? 'Qualität B'
                                                : valuationProfile === 'risk'
                                                    ? 'Risiko-Abschlag C'
                                                    : 'Sicherheit A';

                                        const dispCurr = quote.currency === 'GBp' ? 'GBP' : quote.currency;
                                        const parsedSellInput = parseFloat(sellLimitInput.replace(/['\s]/g, '').replace(',', '.'));
                                        const isSellDirty = !isNaN(parsedSellInput) && parsedSellInput > 0
                                            ? !(currentStock?.sellLimit && Math.abs(parsedSellInput - currentStock.sellLimit) < 0.01)
                                            : Boolean(currentStock?.sellLimit && sellLimitInput.trim() === '');
                                        const sellGapFromCurrent = currentPrice > 0 && calculation.sellPrice > 0
                                            ? ((calculation.sellPrice - currentPrice) / currentPrice) * 100
                                            : null;

                                        return (
                                            <div className="space-y-2 shrink-0">
                                                {/* Kauflimit & Verkaufslimit nebeneinander — kompakt auf einer Seite */}
                                                <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
                                                    {/* 1. Kauflimit Box */}
                                                    <div className={cn(
                                                        "fair-value-kaufpreis-box p-2.5 rounded-xl border-2 transition-all shadow-sm flex flex-col justify-between gap-2",
                                                        kaufpreisBorderBg
                                                    )}>
                                                        <div className="space-y-0.5">
                                                            <div className="flex justify-between items-center gap-1.5 flex-wrap">
                                                                <span className={cn("font-bold text-sm sm:text-base shrink-0 whitespace-nowrap", kaufpreisTextColor)}>
                                                                    Kauflimit
                                                                </span>
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className={cn(
                                                                        "font-mono font-black text-sm sm:text-base whitespace-nowrap tabular-nums",
                                                                        kaufpreisTextColor
                                                                    )}>
                                                                        {formatCurrency(calculation.buyPrice, quote.currency, false)}
                                                                    </span>
                                                                    {calculation.buyPrice > 0 && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                const val = calculation.buyPrice.toFixed(2);
                                                                                setBuyLimitInput(val);
                                                                                handleSaveBuyLimit(val, isSavedForStock ? 'manual' : valuationProfile);
                                                                            }}
                                                                            className={cn(
                                                                                "h-7 px-2 py-0 text-xs font-semibold rounded-md border transition-all inline-flex items-center justify-center gap-1 leading-none shadow-2xs active:scale-95 cursor-pointer whitespace-nowrap",
                                                                                kaufpreisQuickBtnColor
                                                                            )}
                                                                            title="Berechnetes Kauflimit direkt übernehmen"
                                                                        >
                                                                            <Target className="size-3 shrink-0" />
                                                                            <span>Übernehmen</span>
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            </div>
                                                            <div className="text-xs">
                                                                <span className={cn("font-medium", kaufpreisSubtextColor)}>Inkl. {mos} % Marge · {modeLabel}</span>
                                                            </div>
                                                        </div>

                                                        {/* Aktives Kauflimit Input */}
                                                        <div className="pt-2 border-t border-border/50 space-y-1.5">
                                                            <div className="flex items-center justify-between gap-1 text-xs flex-wrap">
                                                                {(() => {
                                                                    const hasSavedBuyLimit = Boolean(currentStock?.targetPrice && currentStock.targetPrice > 0);
                                                                    let iconAndLabelColor = kaufpreisTextColor;
                                                                    if (hasSavedBuyLimit && currentStock?.targetPrice) {
                                                                        const activeLimit = currentStock.targetPrice;
                                                                        const isMatchingBuyPrice = Math.abs(activeLimit - calculation.buyPrice) <= 0.05;
                                                                        const isMatchingFairValue = Math.abs(activeLimit - calculation.fairValue) <= 0.05;

                                                                        const savedType = currentStock.targetPriceType;
                                                                        let effectiveLimitType: 'conservative' | 'quality' | 'risk' | 'fairValue' | 'manual' = 'manual';
                                                                        if (savedType) {
                                                                            effectiveLimitType = savedType;
                                                                        } else if (isMatchingBuyPrice) {
                                                                            effectiveLimitType = isSavedForStock ? 'manual' : valuationProfile;
                                                                        } else if (isMatchingFairValue) {
                                                                            effectiveLimitType = 'fairValue';
                                                                        } else {
                                                                            effectiveLimitType = 'manual';
                                                                        }

                                                                        if (effectiveLimitType === 'fairValue') {
                                                                            effectiveLimitType = isSavedForStock ? 'manual' : valuationProfile === 'risk' ? 'risk' : valuationProfile === 'quality' ? 'quality' : 'conservative';
                                                                        }
                                                                        const isCustom = effectiveLimitType === 'manual';
                                                                        iconAndLabelColor = isCustom
                                                                            ? "text-pink-400"
                                                                            : effectiveLimitType === 'risk'
                                                                                ? "text-amber-400"
                                                                                : effectiveLimitType === 'quality'
                                                                                    ? "text-purple-400"
                                                                                    : "text-blue-400";
                                                                    }

                                                                    return (
                                                                        <span className={cn("font-semibold flex items-center gap-1", iconAndLabelColor)}>
                                                                            <Target className="size-3.5 shrink-0" />
                                                                            <span>Aktives Kauflimit</span>
                                                                        </span>
                                                                    );
                                                                })()}
                                                                {buyLimitSavedToast ? (() => {
                                                                    const rawSavedType = currentStock?.targetPriceType || valuationProfile;
                                                                    const savedColorMode = rawSavedType === 'fairValue'
                                                                        ? (isSavedForStock ? 'manual' : valuationProfile)
                                                                        : rawSavedType;
                                                                    const toastColor = savedColorMode === 'manual'
                                                                        ? "text-pink-400 bg-pink-500/10 border-pink-500/30"
                                                                        : savedColorMode === 'risk'
                                                                            ? "text-amber-400 bg-amber-500/10 border-amber-500/30"
                                                                            : savedColorMode === 'quality'
                                                                                ? "text-purple-400 bg-purple-500/10 border-purple-500/30"
                                                                                : "text-blue-400 bg-blue-500/10 border-blue-500/30";

                                                                    return (
                                                                        <span className={cn("text-xs font-bold px-1.5 py-0.5 rounded border inline-flex items-center gap-1 animate-pulse leading-normal", toastColor)}>
                                                                            <Check className="size-3" />
                                                                            <span>Gespeichert</span>
                                                                        </span>
                                                                    );
                                                                })() : currentStock?.targetPrice && currentStock.targetPrice > 0 ? (() => {
                                                                    const savedType = currentStock?.targetPriceType;
                                                                    const isMatchingBuyPrice = Math.abs(currentStock.targetPrice - calculation.buyPrice) <= 0.05;
                                                                    const isMatchingFairValue = Math.abs(currentStock.targetPrice - calculation.fairValue) <= 0.05;

                                                                    let effectiveLimitType: 'conservative' | 'quality' | 'risk' | 'fairValue' | 'manual' = 'manual';
                                                                    if (savedType) {
                                                                        effectiveLimitType = savedType;
                                                                    } else if (isMatchingBuyPrice) {
                                                                        effectiveLimitType = isSavedForStock ? 'manual' : valuationProfile;
                                                                    } else if (isMatchingFairValue) {
                                                                        effectiveLimitType = 'fairValue';
                                                                    } else {
                                                                        effectiveLimitType = 'manual';
                                                                    }

                                                                    let badgeLabel = 'Manuell';
                                                                    let badgeColor = 'text-pink-400';

                                                                    if (effectiveLimitType === 'risk') {
                                                                        badgeLabel = 'Risiko C';
                                                                        badgeColor = 'text-amber-400';
                                                                    } else if (effectiveLimitType === 'quality') {
                                                                        badgeLabel = 'Qualität B';
                                                                        badgeColor = 'text-purple-400';
                                                                    } else if (effectiveLimitType === 'conservative') {
                                                                        badgeLabel = 'Sicherheit A';
                                                                        badgeColor = 'text-blue-400';
                                                                    } else if (effectiveLimitType === 'fairValue') {
                                                                        badgeLabel = isSavedForStock ? 'Fairer Wert Manuell' : valuationProfile === 'risk' ? 'Fairer Wert C' : valuationProfile === 'quality' ? 'Fairer Wert B' : 'Fairer Wert A';
                                                                        badgeColor = isSavedForStock ? 'text-pink-400' : valuationProfile === 'risk' ? 'text-amber-400' : valuationProfile === 'quality' ? 'text-purple-400' : 'text-blue-400';
                                                                    }

                                                                    return (
                                                                        <span className={cn("text-xs font-medium inline-flex items-center gap-1 truncate", badgeColor)}>
                                                                            <Check className="size-3 shrink-0" />
                                                                            <span className="truncate">{badgeLabel}</span>
                                                                        </span>
                                                                    );
                                                                })() : (
                                                                    <span className="text-xs font-semibold text-muted-foreground">
                                                                        Nicht gesetzt
                                                                    </span>
                                                                )}
                                                            </div>

                                                            <div className="flex items-center gap-1.5">
                                                                {(() => {
                                                                    const hasSavedBuyLimit = Boolean(currentStock?.targetPrice && currentStock.targetPrice > 0);
                                                                    const hasInputText = buyLimitInput.trim() !== '';
                                                                    const parsedInput = parseFloat(buyLimitInput.replace(/['\s]/g, '').replace(',', '.'));
                                                                    const isLimitDirty = !isNaN(parsedInput) && parsedInput > 0
                                                                        ? !(hasSavedBuyLimit && Math.abs(parsedInput - (currentStock?.targetPrice || 0)) < 0.01)
                                                                        : Boolean(hasSavedBuyLimit && !hasInputText);

                                                                    let inputColorType: 'conservative' | 'quality' | 'risk' | 'fairValue' | 'manual' = isSavedForStock ? 'manual' : valuationProfile;
                                                                    if (hasInputText || hasSavedBuyLimit) {
                                                                        const numInput = (!isNaN(parsedInput) && parsedInput > 0) ? parsedInput : (currentStock?.targetPrice || 0);
                                                                        const isMatchingActiveStock = Boolean(hasSavedBuyLimit && currentStock?.targetPrice && Math.abs(numInput - currentStock.targetPrice) < 0.01);
                                                                        const isMatchingBuyPrice = numInput > 0 && Math.abs(numInput - calculation.buyPrice) < 0.01;
                                                                        const isMatchingFairValue = numInput > 0 && Math.abs(numInput - calculation.fairValue) < 0.01;

                                                                        if (isMatchingActiveStock && currentStock?.targetPriceType) {
                                                                            inputColorType = currentStock.targetPriceType;
                                                                        } else if (isMatchingBuyPrice) {
                                                                            inputColorType = isSavedForStock ? 'manual' : valuationProfile;
                                                                        } else if (isMatchingFairValue) {
                                                                            inputColorType = 'fairValue';
                                                                        } else if (numInput > 0) {
                                                                            inputColorType = 'manual';
                                                                        }
                                                                    }

                                                                    if (inputColorType === 'fairValue') {
                                                                        inputColorType = isSavedForStock ? 'manual' : valuationProfile === 'risk' ? 'risk' : valuationProfile === 'quality' ? 'quality' : 'conservative';
                                                                    }

                                                                    const inputTextColor = inputColorType === 'manual'
                                                                        ? "text-pink-400 font-bold"
                                                                        : inputColorType === 'risk'
                                                                            ? "text-amber-400 font-bold"
                                                                            : inputColorType === 'quality'
                                                                                ? "text-purple-400 font-bold"
                                                                                : "text-blue-400 font-bold";

                                                                    const inputBorderColor = inputColorType === 'manual'
                                                                        ? "border-pink-500/50 focus:ring-pink-400"
                                                                        : inputColorType === 'risk'
                                                                            ? "border-amber-500/50 focus:ring-amber-400"
                                                                            : inputColorType === 'quality'
                                                                                ? "border-purple-500/50 focus:ring-purple-400"
                                                                                : "border-blue-500/50 focus:ring-blue-400";

                                                                    const inputCurrencyColor = inputColorType === 'manual'
                                                                        ? "text-pink-400/90 font-bold"
                                                                        : inputColorType === 'risk'
                                                                            ? "text-amber-400/90 font-bold"
                                                                            : inputColorType === 'quality'
                                                                                ? "text-purple-400/90 font-bold"
                                                                                : "text-blue-400/90 font-bold";

                                                                    const effectiveSaveBtnColor = inputColorType === 'manual'
                                                                        ? "bg-pink-600 hover:bg-pink-500"
                                                                        : inputColorType === 'risk'
                                                                            ? "bg-amber-600 hover:bg-amber-500"
                                                                            : inputColorType === 'quality'
                                                                                ? "bg-purple-600 hover:bg-purple-500"
                                                                                : "bg-blue-600 hover:bg-blue-500";

                                                                    return (
                                                                        <>
                                                                            <div className="relative flex-1 min-w-0">
                                                                                <input
                                                                                    type="text"
                                                                                    inputMode="decimal"
                                                                                    value={buyLimitInput}
                                                                                    onChange={(e) => setBuyLimitInput(e.target.value)}
                                                                                    onKeyDown={(e) => {
                                                                                        if (e.key === 'Enter') {
                                                                                            handleSaveBuyLimit(buyLimitInput);
                                                                                        }
                                                                                    }}
                                                                                    placeholder="Kein Kauflimit"
                                                                                    className={cn(
                                                                                        "w-full px-2.5 py-0 rounded-lg border bg-background text-xs sm:text-sm font-mono focus:ring-1 h-7 transition-colors placeholder:font-sans placeholder:text-xs placeholder:font-normal placeholder:text-muted-foreground/75",
                                                                                        hasInputText ? "pr-11" : "pr-2.5",
                                                                                        inputBorderColor,
                                                                                        inputTextColor
                                                                                    )}
                                                                                />
                                                                                {hasInputText && (
                                                                                    <span className={cn("absolute right-2 top-1/2 -translate-y-1/2 text-xs font-mono pointer-events-none transition-colors", inputCurrencyColor)}>
                                                                                        {dispCurr}
                                                                                    </span>
                                                                                )}
                                                                            </div>

                                                                            {isLimitDirty ? (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => handleSaveBuyLimit(buyLimitInput)}
                                                                                    className={cn("h-7 px-2.5 py-0 text-white text-xs font-semibold rounded-lg shadow-sm transition-all inline-flex items-center justify-center gap-1 leading-normal shrink-0 active:scale-95 cursor-pointer", effectiveSaveBtnColor)}
                                                                                    title={hasInputText ? "In Kursdaten als Kauflimit speichern" : "Kauflimit entfernen"}
                                                                                >
                                                                                    <Check className="size-3.5" />
                                                                                    <span>{hasInputText ? 'Speichern' : 'Entfernen'}</span>
                                                                                </button>
                                                                            ) : hasSavedBuyLimit ? (
                                                                                <span className={cn("h-7 px-2 py-0 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1 leading-normal shrink-0 select-none", inputTextColor)} title="Kauflimit ist aktiv und gespeichert">
                                                                                    <Check className="size-3.5" />
                                                                                    <span>Aktiv</span>
                                                                                </span>
                                                                            ) : (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => {
                                                                                        const val = calculation.buyPrice > 0 ? calculation.buyPrice.toFixed(2) : '';
                                                                                        if (val) {
                                                                                            setBuyLimitInput(val);
                                                                                            handleSaveBuyLimit(val, isSavedForStock ? 'manual' : valuationProfile);
                                                                                        }
                                                                                    }}
                                                                                    disabled={!(calculation.buyPrice > 0)}
                                                                                    className={cn(
                                                                                        "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-normal shrink-0 transition-colors cursor-pointer disabled:opacity-40",
                                                                                        kaufpreisQuickBtnColor
                                                                                    )}
                                                                                    title="Berechnetes Kauflimit aktivieren"
                                                                                >
                                                                                    <Check className="size-3.5" />
                                                                                    <span>Setzen</span>
                                                                                </button>
                                                                            )}
                                                                        </>
                                                                    );
                                                                })()}
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* 2. Verkaufslimit Box (Berechnet & manuell anpassbar — für ETFs als optionales Rebalancing-Ziel) */}
                                                    {(() => {
                                                        const isSellBoxEtf = isEtfAsset(currentStock, quote, selectedSymbol);
                                                        const sellBoxDivNum = typeof dividendYield === 'string' ? parseFloat(dividendYield) || 0 : Number(dividendYield) || 0;
                                                        const sellBoxEtfDist = isSellBoxEtf
                                                            ? getEtfDistributionType(currentStock, quote, selectedSymbol, sellBoxDivNum)
                                                            : null;
                                                        const sellPresets = isSellBoxEtf ? [25, 35, 50] : [20, 25, 30, 45];
                                                        const sellPresetActiveCls = isManualMode
                                                            ? "bg-pink-600 text-white border-pink-400"
                                                            : isRiskMode
                                                                ? "bg-amber-600 text-white border-amber-400"
                                                                : isQualityMode
                                                                    ? "bg-purple-600 text-white border-purple-400"
                                                                    : "bg-blue-600 text-white border-blue-400";
                                                        const sellPresetHoverCls = isManualMode
                                                            ? "hover:border-pink-500/50 hover:text-pink-300"
                                                            : isRiskMode
                                                                ? "hover:border-amber-500/50 hover:text-amber-300"
                                                                : isQualityMode
                                                                    ? "hover:border-purple-500/50 hover:text-purple-300"
                                                                    : "hover:border-blue-500/50 hover:text-blue-300";
                                                        const profileDefaultMeta = isManualMode
                                                            ? { text: 'text-pink-400', border: 'border-pink-500/50 focus:ring-pink-400', curr: 'text-pink-400/90', saveBtn: 'bg-pink-600 hover:bg-pink-500' }
                                                            : isRiskMode
                                                                ? { text: 'text-amber-400', border: 'border-amber-500/50 focus:ring-amber-400', curr: 'text-amber-400/90', saveBtn: 'bg-amber-600 hover:bg-amber-500' }
                                                                : isQualityMode
                                                                    ? { text: 'text-purple-400', border: 'border-purple-500/50 focus:ring-purple-400', curr: 'text-purple-400/90', saveBtn: 'bg-purple-600 hover:bg-purple-500' }
                                                                    : { text: 'text-blue-400', border: 'border-blue-500/50 focus:ring-blue-400', curr: 'text-blue-400/90', saveBtn: 'bg-blue-600 hover:bg-blue-500' };

                                                        return (
                                                    <div className={cn(
                                                        "fair-value-verkaufspreis-box p-2.5 rounded-xl border-2 transition-all shadow-sm flex flex-col justify-between gap-2",
                                                        kaufpreisBorderBg
                                                    )}>
                                                        <div className="space-y-1">
                                                            <div className="flex justify-between items-center gap-1.5 flex-wrap">
                                                                <span className={cn("font-bold text-sm sm:text-base shrink-0 whitespace-nowrap", kaufpreisTextColor)}>
                                                                    Verkaufslimit
                                                                </span>
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className={cn("font-mono font-black text-sm sm:text-base whitespace-nowrap tabular-nums", kaufpreisTextColor)}>
                                                                        {calculation.sellPrice > 0 ? formatCurrency(calculation.sellPrice, quote.currency, false) : '—'}
                                                                    </span>
                                                                     {calculation.sellPrice > 0 && (
                                                                         <button
                                                                             type="button"
                                                                             onClick={() => {
                                                                                 const val = calculation.sellPrice.toFixed(2);
                                                                                 setSellLimitInput(val);
                                                                                 handleSaveSellLimit(val, isSavedForStock ? 'manual' : valuationProfile);
                                                                             }}
                                                                             className={cn(
                                                                                 "h-7 px-2 py-0 text-xs font-semibold rounded-md border transition-all inline-flex items-center justify-center gap-1 leading-none shadow-2xs active:scale-95 cursor-pointer whitespace-nowrap",
                                                                                 kaufpreisQuickBtnColor
                                                                             )}
                                                                             title="Berechnetes Verkaufslimit direkt übernehmen"
                                                                         >
                                                                             <Target className="size-3 shrink-0" />
                                                                             <span>Übernehmen</span>
                                                                         </button>
                                                                     )}
                                                                 </div>
                                                             </div>
                                                             <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                                                 <div className="flex items-center gap-1 flex-wrap">
                                                                     {sellPresets.map((pct) => (
                                                                         <button
                                                                             key={pct}
                                                                             type="button"
                                                                             onClick={() => setSellPremiumPct(pct)}
                                                                             className={cn(
                                                                                 "h-6 px-2 py-0 rounded-md border text-xs font-semibold inline-flex items-center justify-center leading-none transition-colors cursor-pointer",
                                                                                 sellPremiumPct === pct
                                                                                     ? sellPresetActiveCls
                                                                                     : cn("bg-background/80 text-muted-foreground border-border hover:text-foreground", sellPresetHoverCls)
                                                                             )}
                                                                             title={isSellBoxEtf
                                                                                 ? `Fairer Wert +${pct} % als ETF Rebalancing-Ziel berechnen`
                                                                                 : `Fairer Wert +${pct} % als Verkaufslimit berechnen`}
                                                                         >
                                                                             +{pct}%
                                                                         </button>
                                                                     ))}
                                                                     {calculation.futurePrice > calculation.fairValue * 1.05 && (
                                                                         <button
                                                                             type="button"
                                                                             onClick={() => {
                                                                                 const val = calculation.futurePrice.toFixed(2);
                                                                                 setSellLimitInput(val);
                                                                                 handleSaveSellLimit(val, 'manual');
                                                                             }}
                                                                             className={cn(
                                                                                 "h-6 px-2 py-0 rounded-md border border-border bg-background/80 text-xs font-semibold text-muted-foreground inline-flex items-center justify-center leading-none transition-colors cursor-pointer",
                                                                                 sellPresetHoverCls
                                                                             )}
                                                                             title={`5J-Zielkurs (${formatCurrency(calculation.futurePrice, quote.currency, false)}) direkt als Verkaufslimit setzen`}
                                                                         >
                                                                             5J-Ziel
                                                                         </button>
                                                                     )}
                                                                 </div>
                                                                 {sellGapFromCurrent !== null && (
                                                                     <span className={cn(
                                                                         "text-xs font-mono font-semibold tabular-nums whitespace-nowrap",
                                                                         sellGapFromCurrent <= 0 ? "text-fuchsia-400" : kaufpreisSubtextColor
                                                                     )}>
                                                                         {sellGapFromCurrent >= 0 ? `+${sellGapFromCurrent.toFixed(1)}%` : `${sellGapFromCurrent.toFixed(1)}%`}
                                                                     </span>
                                                                 )}
                                                             </div>
                                                             {isSellBoxEtf && (
                                                                 <p className="text-xs text-foreground/80 leading-snug pt-0.5">
                                                                     {sellBoxEtfDist === 'accumulating'
                                                                         ? 'Thesaurierend: Dividenden steigen im Kurs mit — als Rebalancing-Ziel nutzen oder für Buy & Hold leer lassen.'
                                                                         : 'Ausschüttend: Für laufende Dividende halten — VK-Limit nur bei gewünschter Reduktion setzen.'}
                                                                 </p>
                                                             )}
                                                         </div>

                                                         {/* Aktives Verkaufslimit Input (manuell änderbar) */}
                                                         {(() => {
                                                             const savedSellType = currentStock?.sellLimitType || currentStock?.fairValueParams?.sellLimitType || 'manual';
                                                             const sellMeta =
                                                                 savedSellType === 'conservative'
                                                                     ? { label: 'Sicherheit A', text: 'text-blue-400', border: 'border-blue-500/50 focus:ring-blue-400', curr: 'text-blue-400/90', toast: 'text-blue-400 bg-blue-500/10 border-blue-500/30', saveBtn: 'bg-blue-600 hover:bg-blue-500' }
                                                                     : savedSellType === 'quality'
                                                                         ? { label: 'Qualität B', text: 'text-purple-400', border: 'border-purple-500/50 focus:ring-purple-400', curr: 'text-purple-400/90', toast: 'text-purple-400 bg-purple-500/10 border-purple-500/30', saveBtn: 'bg-purple-600 hover:bg-purple-500' }
                                                                         : savedSellType === 'risk'
                                                                             ? { label: 'Risiko C', text: 'text-amber-400', border: 'border-amber-500/50 focus:ring-amber-400', curr: 'text-amber-400/90', toast: 'text-amber-400 bg-amber-500/10 border-amber-500/30', saveBtn: 'bg-amber-600 hover:bg-amber-500' }
                                                                             : { label: 'Manuell', text: 'text-pink-400', border: 'border-pink-500/50 focus:ring-pink-400', curr: 'text-pink-400/90', toast: 'text-pink-400 bg-pink-500/10 border-pink-500/30', saveBtn: 'bg-pink-600 hover:bg-pink-500' };
                                                             const activeInputMeta = isSellDirty
                                                                 ? { text: 'text-pink-400', border: 'border-pink-500/50 focus:ring-pink-400', curr: 'text-pink-400/90', saveBtn: 'bg-pink-600 hover:bg-pink-500' }
                                                                 : currentStock?.sellLimit && currentStock.sellLimit > 0
                                                                     ? sellMeta
                                                                     : profileDefaultMeta;

                                                             return (
                                                                 <div className="pt-2 border-t border-border/50 space-y-1.5">
                                                                     <div className="flex items-center justify-between gap-1 text-xs flex-wrap">
                                                                         <span className={cn("font-semibold flex items-center gap-1", currentStock?.sellLimit ? sellMeta.text : kaufpreisTextColor)}>
                                                                             <Target className="size-3.5 shrink-0" />
                                                                             <span>Aktives Verkaufslimit</span>
                                                                         </span>
                                                                         {sellLimitSavedToast ? (
                                                                             <span className={cn("text-xs font-bold px-1.5 py-0.5 rounded border inline-flex items-center gap-1 animate-pulse leading-none", sellMeta.toast)}>
                                                                                 <Check className="size-3" />
                                                                                 <span>Gespeichert</span>
                                                                             </span>
                                                                         ) : currentStock?.sellLimit && currentStock.sellLimit > 0 ? (
                                                                             <span className={cn("text-xs font-medium inline-flex items-center gap-1 truncate", sellMeta.text)}>
                                                                                 <Check className="size-3 shrink-0" />
                                                                                 <span>
                                                                                     {currentPrice > 0 && currentPrice >= currentStock.sellLimit
                                                                                         ? `Erreicht · ${sellMeta.label}`
                                                                                         : sellMeta.label}
                                                                                 </span>
                                                                             </span>
                                                                         ) : (
                                                                             <span className={cn("text-xs font-semibold", isSellBoxEtf ? "text-emerald-400" : "text-muted-foreground")}>
                                                                                 {isSellBoxEtf ? 'Buy & Hold' : 'Optional'}
                                                                             </span>
                                                                         )}
                                                                     </div>

                                                                     <div className="flex items-center gap-1.5">
                                                                         <div className="relative flex-1 min-w-0">
                                                                             <input
                                                                                 type="text"
                                                                                 inputMode="decimal"
                                                                                 value={sellLimitInput}
                                                                                 onChange={(e) => setSellLimitInput(e.target.value)}
                                                                                 onKeyDown={(e) => {
                                                                                     if (e.key === 'Enter') {
                                                                                         handleSaveSellLimit(sellLimitInput, 'manual');
                                                                                     }
                                                                                 }}
                                                                                 placeholder={isSellBoxEtf ? "Buy & Hold" : "Kein VK-Limit"}
                                                                                 className={cn(
                                                                                     "w-full px-2.5 py-0 rounded-lg border bg-background text-xs sm:text-sm font-mono font-bold focus:ring-1 h-7 transition-colors placeholder:font-sans placeholder:text-xs",
                                                                                     isSellBoxEtf ? "placeholder:font-semibold placeholder:text-emerald-400" : "placeholder:font-normal placeholder:text-muted-foreground/75",
                                                                                     sellLimitInput.trim() !== '' ? "pr-11" : "pr-2.5",
                                                                                     activeInputMeta.border,
                                                                                     activeInputMeta.text
                                                                                 )}
                                                                             />
                                                                             {sellLimitInput.trim() !== '' && (
                                                                                 <span className={cn("absolute right-2 top-1/2 -translate-y-1/2 text-xs font-mono font-bold pointer-events-none", activeInputMeta.curr)}>
                                                                                     {dispCurr}
                                                                                 </span>
                                                                             )}
                                                                         </div>

                                                                         {isSellDirty ? (
                                                                             <button
                                                                                 type="button"
                                                                                 onClick={() => handleSaveSellLimit(sellLimitInput, 'manual')}
                                                                                 className={cn("h-7 px-2.5 py-0 text-white text-xs font-semibold rounded-lg shadow-sm transition-all inline-flex items-center justify-center gap-1 leading-none shrink-0 active:scale-95 cursor-pointer", activeInputMeta.saveBtn)}
                                                                                 title="Verkaufslimit in Kursdaten, Watchlist & Radar speichern"
                                                                             >
                                                                                 <Check className="size-3.5" />
                                                                                 <span>Speichern</span>
                                                                             </button>
                                                                         ) : currentStock?.sellLimit && currentStock.sellLimit > 0 ? (
                                                                             <button
                                                                                 type="button"
                                                                                 onClick={() => handleSaveSellLimit('')}
                                                                                 className="h-7 w-7 p-0 rounded-lg border border-border bg-background hover:bg-rose-500/15 hover:border-rose-500/40 text-muted-foreground hover:text-rose-400 inline-flex items-center justify-center leading-none shrink-0 transition-colors cursor-pointer"
                                                                                 title="Verkaufslimit entfernen"
                                                                                 aria-label="Verkaufslimit entfernen"
                                                                             >
                                                                                 <X className="size-3.5" />
                                                                             </button>
                                                                         ) : (
                                                                             <button
                                                                                 type="button"
                                                                                 onClick={() => {
                                                                                     const val = calculation.sellPrice > 0 ? calculation.sellPrice.toFixed(2) : '';
                                                                                     if (val) {
                                                                                         setSellLimitInput(val);
                                                                                         handleSaveSellLimit(val, isSavedForStock ? 'manual' : valuationProfile);
                                                                                     }
                                                                                 }}
                                                                                 disabled={!(calculation.sellPrice > 0)}
                                                                                 className={cn(
                                                                                     "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none shrink-0 transition-colors cursor-pointer disabled:opacity-40",
                                                                                     kaufpreisQuickBtnColor
                                                                                 )}
                                                                                 title="Berechnetes Verkaufslimit aktivieren"
                                                                             >
                                                                                 <Check className="size-3.5" />
                                                                                 <span>Setzen</span>
                                                                             </button>
                                                                         )}
                                                                     </div>
                                                                 </div>
                                                             );
                                                         })()}
                                                    </div>
                                                        );
                                                    })()}
                                                </div>

                                                {/* Direkt zu Kauf / Verkauf (einheitliche h-8 Button-Zeile) */}
                                                <div className="grid grid-cols-2 gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleGoToBuySell('buy')}
                                                        className={cn(
                                                            "h-8 px-3 py-0 text-xs font-semibold rounded-lg border transition-all inline-flex items-center justify-center gap-1.5 leading-none shadow-sm active:scale-95 cursor-pointer",
                                                            kaufpreisQuickBtnColor
                                                        )}
                                                        title="Kauf direkt in Kauf / Verkauf simulieren"
                                                    >
                                                        <Calculator className="size-3.5 shrink-0" />
                                                        <span>Kauf simulieren</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleGoToBuySell('sell')}
                                                        className={cn(
                                                            "h-8 px-3 py-0 text-xs font-semibold rounded-lg border transition-all inline-flex items-center justify-center gap-1.5 leading-none shadow-sm active:scale-95 cursor-pointer",
                                                            kaufpreisQuickBtnColor
                                                        )}
                                                        title="Verkauf direkt in Kauf / Verkauf simulieren"
                                                    >
                                                        <Calculator className="size-3.5 shrink-0" />
                                                        <span>Verkauf simulieren</span>
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })()}

                                {/* Bodenbildung & Trendwende (Kompakt-Anzeige direkt über den Kaufzonen) */}
                                {(bottomingAnalysis || bottomingLoading) && (
                                    <BottomingPhaseCard
                                        analysis={bottomingAnalysis}
                                        currency={quote?.currency || currentStock?.currency || 'CHF'}
                                        loading={bottomingLoading}
                                        variant="compact"
                                        className="my-2 shrink-0"
                                    />
                                )}

                                {/* 🎯 Unterstützungs- & Kaufzonen (Für alle Aktien & ETFs) */}
                                {supportZones && supportZones.length > 0 && (
                                    <div className="fair-value-support-zones-box my-2 p-2 sm:p-2.5 rounded-xl border border-border/80 bg-muted/25 shadow-2xs space-y-2 shrink-0">
                                        <div className="flex items-center justify-between gap-1.5 border-b border-border/40 pb-1.5">
                                            <div className="flex items-center gap-1.5 font-bold text-xs sm:text-sm text-foreground">
                                                <Target className="size-3.5 text-primary shrink-0" />
                                                <span>🎯 Unterstützungs- & Kaufzonen</span>
                                            </div>
                                            <span className="text-xs text-muted-foreground font-medium hidden sm:inline">
                                                Kauf-Staffelung
                                            </span>
                                        </div>

                                        <div className="space-y-1.5">
                                            {supportZones.map((zone) => {
                                                const activeTarget = (currentStock?.targetPrice && currentStock.targetPrice > 0)
                                                    ? currentStock.targetPrice
                                                    : (parseFloat(buyLimitInput.replace(',', '.')) || 0);
                                                const isSetFromSupportZone = currentStock?.targetPriceType === 'manual';
                                                const isActive = Boolean(
                                                    isSetFromSupportZone &&
                                                    activeTarget > 0 &&
                                                    Math.abs(activeTarget - zone.targetPrice) < 0.05
                                                );

                                                return (
                                                    <div
                                                        key={zone.id}
                                                        className={cn(
                                                            "p-2 rounded-lg border transition-all text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2",
                                                            zone.id === 'zone1'
                                                                ? "bg-emerald-500/5 border-emerald-500/30 hover:border-emerald-500/50"
                                                                : zone.id === 'zone2'
                                                                    ? "bg-amber-500/5 border-amber-500/30 hover:border-amber-500/50"
                                                                    : "bg-rose-500/5 border-rose-500/35 hover:border-rose-500/55"
                                                        )}
                                                    >
                                                        <div className="min-w-0 flex-1">
                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                <span className="font-bold text-foreground text-xs">{zone.level}</span>
                                                                {zone.badgeText && (
                                                                    <span className="text-xs px-1.5 py-0.5 rounded font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 leading-none">
                                                                        {zone.badgeText}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="text-xs text-muted-foreground leading-normal mt-0.5">
                                                                {zone.description}
                                                            </div>
                                                        </div>

                                                        <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-1 sm:pt-0 border-t sm:border-0 border-border/30">
                                                            <div className="text-left sm:text-right">
                                                                <div className="font-mono font-bold text-xs sm:text-sm text-foreground">
                                                                    {zone.id === 'zone3'
                                                                        ? `≤ ${zone.maxPrice.toFixed(2)} ${quote.currency === 'GBp' ? 'GBP' : quote.currency}`
                                                                        : `${zone.minPrice.toFixed(2)} – ${zone.maxPrice.toFixed(2)} ${quote.currency === 'GBp' ? 'GBP' : quote.currency}`}
                                                                </div>
                                                                <div className={cn(
                                                                    "text-xs font-mono font-semibold",
                                                                    zone.distancePct > 0
                                                                        ? "text-emerald-400"
                                                                        : zone.distancePct < -22
                                                                            ? "text-amber-400"
                                                                            : "text-muted-foreground"
                                                                )}>
                                                                    {zone.distancePct > 0 ? `+${zone.distancePct}%` : `${zone.distancePct}%`} vom Kurs
                                                                </div>
                                                            </div>

                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    const val = zone.targetPrice.toFixed(2);
                                                                    setBuyLimitInput(val);
                                                                    handleSaveBuyLimit(val, 'manual');
                                                                }}
                                                                className={cn(
                                                                    "h-7 px-2.5 text-xs font-semibold rounded-md border transition-all cursor-pointer whitespace-nowrap active:scale-95 inline-flex items-center justify-center leading-none py-0 gap-1",
                                                                    isActive
                                                                        ? "bg-emerald-600 text-white border-emerald-500 shadow-xs"
                                                                        : "bg-card hover:bg-muted text-foreground border-border hover:border-primary/50 shadow-2xs"
                                                                )}
                                                                title={`Kauflimit ${zone.targetPrice.toFixed(2)} ${quote.currency} übernehmen`}
                                                            >
                                                                <Check className={cn("size-3", isActive ? "opacity-100" : "opacity-0")} />
                                                                <span>{isActive ? 'Aktiv' : zone.buttonLabel}</span>
                                                            </button>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>

                                        {/* Mischkurs / Kauf bei Ø (1. + 2. Tranche) */}
                                        {calculation.fairValue > 0 && (() => {
                                            const p1 = calculation.fairValue;
                                            const m2 = Number(mos) || (isEtfAsset(currentStock, quote, selectedSymbol) ? 10 : 15);
                                            const p2 = calculation.buyPrice > 0 ? calculation.buyPrice : calculation.fairValue * (1 - m2 / 100);
                                            const pMix = (p1 + p2) / 2;
                                            const mMix = (m2 / 2).toFixed(1);
                                            const activeLimit = currentStock?.targetPrice ?? (calculation.buyPrice > 0 ? calculation.buyPrice : 0);
                                            const isMixActive = currentStock?.targetPriceType === 'manual' && activeLimit > 0 && Math.abs(activeLimit - pMix) < 0.25;

                                            return (
                                                <div className="pt-2 mt-1.5 border-t border-border/40 flex items-center justify-between gap-2 flex-wrap text-[13px]">
                                                    <div className="flex items-center gap-1.5 text-muted-foreground text-[13px]">
                                                        <span className="font-semibold text-foreground">Kauf bei Ø (1. + 2. Tranche):</span>
                                                        <span>• {mMix}% Marge</span>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                             const val = pMix.toFixed(2);
                                                             setBuyLimitInput(val);
                                                             handleSaveBuyLimit(val, 'manual');
                                                        }}
                                                        className={cn(
                                                            "px-2.5 py-1 text-[13px] font-semibold rounded-md border transition-all cursor-pointer whitespace-nowrap active:scale-95 flex items-center gap-1.5",
                                                            isMixActive
                                                                ? "bg-emerald-600 text-white border-emerald-500 shadow-xs"
                                                                : "bg-card hover:bg-muted text-foreground border-border hover:border-primary/50 shadow-2xs"
                                                        )}
                                                        title={`Kauf bei Ø ${mMix}% Marge (${formatCurrency(pMix, quote.currency, false)}) als Kauflimit eintragen`}
                                                    >
                                                        <Check className={cn("size-3.5", isMixActive ? "opacity-100" : "opacity-0")} />
                                                        <span className="font-mono font-bold">{formatCurrency(pMix, quote.currency, false)}</span>
                                                        <span>{isMixActive ? 'Aktiv' : 'Als Kauflimit'}</span>
                                                    </button>
                                                </div>
                                            );
                                        })()}

                                        {/* Wenn-Dann-Szenarien & Risiko-Check (Positionsgrösse + Cash-Quote) */}
                                        {(() => {
                                            const z1 = supportZones[0];
                                            const z2 = supportZones[1];
                                            const z3 = supportZones[2];
                                            const curLabel = quote.currency === 'GBp' ? 'GBP' : quote.currency;
                                            const isSteepDrop = portfolioRiskStats.drawdownFrom52wHigh !== null && portfolioRiskStats.drawdownFrom52wHigh <= -25;
                                            const isBelowZone1 = Boolean(z1 && currentPrice > 0 && currentPrice < z1.minPrice);
                                            const posFillPct = maxPositionPct > 0 ? Math.min(100, (portfolioRiskStats.positionSharePct / maxPositionPct) * 100) : 0;
                                            const isOverLimit = portfolioRiskStats.positionSharePct >= maxPositionPct;
                                            const isNearLimit = !isOverLimit && portfolioRiskStats.positionSharePct >= maxPositionPct * 0.8;

                                            return (
                                                <div className="pt-2.5 mt-2 border-t border-border/50 space-y-2.5">
                                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                                        <div className="flex items-center gap-1.5 font-bold text-xs sm:text-[13px] text-foreground">
                                                            <ShieldCheck className="size-3.5 text-blue-400 shrink-0" />
                                                            <span>Wenn-Dann-Plan & Risiko-Check</span>
                                                        </div>
                                                        {(isSteepDrop || isBelowZone1) && (
                                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                                                                <TriangleAlert className="size-3 shrink-0" />
                                                                <span>
                                                                    {isSteepDrop
                                                                        ? `Abverkauf ${portfolioRiskStats.drawdownFrom52wHigh!.toFixed(0)} % vom 52W-Hoch · Tagesschluss abwarten`
                                                                        : 'Unter Zone 1 · Tagesschluss abwarten'}
                                                                </span>
                                                            </span>
                                                        )}
                                                    </div>

                                                    {/* Klare Wenn-Dann-Szenarien */}
                                                    {z1 && z2 && z3 && (
                                                        <div className="space-y-1.5 text-xs">
                                                            <div className="flex items-start gap-2 p-2 rounded-lg bg-emerald-500/5 border border-emerald-500/30">
                                                                <span className="shrink-0 font-bold text-emerald-400">Hält:</span>
                                                                <span className="text-muted-foreground leading-snug">
                                                                    Wenn Zone 1 ab <strong className="font-mono text-emerald-400">{z1.minPrice.toFixed(2)} {curLabel}</strong> per Tagesschluss hält & sich stabilisiert → <strong className="text-foreground">Tranche 1 / Halten</strong>.
                                                                </span>
                                                            </div>
                                                            <div className="flex items-start gap-2 p-2 rounded-lg bg-rose-500/5 border border-rose-500/35">
                                                                <span className="shrink-0 font-bold text-rose-400">Bricht:</span>
                                                                <span className="text-muted-foreground leading-snug">
                                                                    Fällt <strong className="font-mono text-foreground">{z1.minPrice.toFixed(2)} {curLabel}</strong> per Tagesschluss → kein Griff ins fallende Messer, Geduld bis Zone 2 <strong className="font-mono text-amber-400">~{z2.minPrice.toFixed(2)} {curLabel}</strong> oder Crash-Zone <strong className="font-mono text-rose-400">~{z3.minPrice.toFixed(2)} {curLabel}</strong>.
                                                                </span>
                                                            </div>
                                                        </div>
                                                    )}

                                                    {/* Positionsgrösse & Cash-Quote */}
                                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                        {/* Depot-Anteil & Maximal-Limit */}
                                                        <div className="p-2 rounded-lg bg-card/70 border border-border/60 space-y-1.5">
                                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                                                <span className="text-xs font-semibold text-muted-foreground">Depot-Anteil</span>
                                                                <div className="flex items-center gap-1">
                                                                    <span className="text-xs text-muted-foreground mr-0.5">Max</span>
                                                                    {[5, 8, 10, 15].map((pct) => (
                                                                        <button
                                                                            key={pct}
                                                                            type="button"
                                                                            onClick={() => handleSelectMaxPositionPct(pct)}
                                                                            className={cn(
                                                                                "h-7 px-2 inline-flex items-center justify-center leading-none py-0 rounded-md text-xs font-semibold border transition-all cursor-pointer",
                                                                                maxPositionPct === pct
                                                                                    ? "bg-primary text-primary-foreground border-primary"
                                                                                    : "bg-background text-muted-foreground border-border hover:text-foreground hover:bg-accent"
                                                                            )}
                                                                            title={`Maximale Positionsgrösse auf ${pct} % setzen`}
                                                                        >
                                                                            {pct} %
                                                                        </button>
                                                                    ))}
                                                                </div>
                                                            </div>

                                                            <div className="flex items-baseline justify-between gap-2">
                                                                <span className={cn(
                                                                    "font-mono font-bold text-sm",
                                                                    isOverLimit ? "text-rose-400" : isNearLimit ? "text-amber-400" : "text-emerald-400"
                                                                )}>
                                                                    {portfolioRiskStats.positionSharePct.toFixed(1)} %
                                                                </span>
                                                                <span className="text-xs font-mono text-muted-foreground">
                                                                    {formatCurrency(portfolioRiskStats.positionValueChf, 'CHF', false)} / {formatCurrency(portfolioRiskStats.maxAllowedChf, 'CHF', false)}
                                                                </span>
                                                            </div>

                                                            <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
                                                                <div
                                                                    className={cn(
                                                                        "h-full rounded-full transition-all",
                                                                        isOverLimit ? "bg-rose-500" : isNearLimit ? "bg-amber-500" : "bg-emerald-500"
                                                                    )}
                                                                    style={{ width: `${posFillPct}%` }}
                                                                />
                                                            </div>

                                                            <div className="text-xs text-muted-foreground space-y-0.5">
                                                                {isOverLimit ? (
                                                                    <span className="text-rose-400 font-medium">
                                                                        Max-Limit {maxPositionPct} % erreicht · Zukauf nur mit Vorsicht
                                                                    </span>
                                                                ) : (
                                                                    <>
                                                                        <div>
                                                                            Spielraum: <strong className="font-mono text-foreground">+{formatCurrency(portfolioRiskStats.remainingBudgetChf, 'CHF', false)}</strong>
                                                                            {portfolioRiskStats.remainingSharesApprox > 0 && (
                                                                                <span> · ca. {portfolioRiskStats.remainingSharesApprox.toLocaleString('de-CH')} Stk.</span>
                                                                            )}
                                                                        </div>
                                                                        {portfolioRiskStats.remainingBudgetChf > 0 && (
                                                                            <div className="text-muted-foreground/90">
                                                                                1/3-Tranche: <strong className="font-mono text-foreground">~{formatCurrency(portfolioRiskStats.remainingBudgetChf / 3, 'CHF', false)}</strong>
                                                                                {portfolioRiskStats.remainingSharesApprox >= 3 && (
                                                                                    <span> · ca. {Math.floor(portfolioRiskStats.remainingSharesApprox / 3).toLocaleString('de-CH')} Stk.</span>
                                                                                )}
                                                                            </div>
                                                                        )}
                                                                    </>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {/* Cash-Reserve */}
                                                        {(() => {
                                                            const oneTrancheChf = portfolioRiskStats.remainingBudgetChf / 3;
                                                            const trancheCashPct = portfolioRiskStats.totalValueBank > 0 && oneTrancheChf > 0
                                                                ? (oneTrancheChf / portfolioRiskStats.totalValueBank) * 100
                                                                : 0;
                                                            const cashBarPct = Math.min(100, (portfolioRiskStats.cashRatioPct / 30) * 100);
                                                            return (
                                                                <div className="p-2 rounded-lg bg-card/70 border border-border/60 flex flex-col justify-between gap-1.5">
                                                                    <div className="flex items-center justify-between gap-2">
                                                                        <span className="text-xs font-semibold text-muted-foreground">Cash-Reserve</span>
                                                                        <span className={cn(
                                                                            "text-xs font-mono font-bold",
                                                                            portfolioRiskStats.cashRatioPct >= 10
                                                                                ? "text-emerald-400"
                                                                                : portfolioRiskStats.cashRatioPct >= 5
                                                                                    ? "text-amber-400"
                                                                                    : "text-rose-400"
                                                                        )}>
                                                                            {portfolioRiskStats.cashRatioPct.toFixed(1)} % Quote
                                                                        </span>
                                                                    </div>

                                                                    <div className="font-mono font-bold text-sm text-foreground">
                                                                        {formatCurrency(portfolioRiskStats.totalValueBank, 'CHF', false)}
                                                                    </div>

                                                                    <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
                                                                        <div
                                                                            className={cn(
                                                                                "h-full rounded-full transition-all",
                                                                                portfolioRiskStats.cashRatioPct >= 10
                                                                                    ? "bg-emerald-500"
                                                                                    : portfolioRiskStats.cashRatioPct >= 5
                                                                                        ? "bg-amber-500"
                                                                                        : "bg-rose-500"
                                                                            )}
                                                                            style={{ width: `${cashBarPct}%` }}
                                                                        />
                                                                    </div>

                                                                    <div className="text-xs text-muted-foreground space-y-0.5">
                                                                        <div>
                                                                            {portfolioRiskStats.cashRatioPct >= 10 ? (
                                                                                <span className="text-emerald-400">Solide Reserve für gestaffelte Tranchen</span>
                                                                            ) : portfolioRiskStats.cashRatioPct >= 5 ? (
                                                                                <span className="text-amber-400">Mittlere Reserve · Tranchen klein halten</span>
                                                                            ) : (
                                                                                <span className="text-rose-400">Wenig Cash · Reserve für Crash-Zone schonen</span>
                                                                            )}
                                                                        </div>
                                                                        {!isOverLimit && trancheCashPct > 0 && (
                                                                            <div className="text-muted-foreground/90">
                                                                                1/3-Tranche ≈ <strong className="font-mono text-foreground">{trancheCashPct.toFixed(1)} %</strong> vom Cash
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            );
                                                        })()}
                                                    </div>
                                                </div>
                                            );
                                        })()}
                                    </div>
                                )}

                                {/* 📈 Zielkurs (5 Jahre) & Portfolio-Projektion - Harmonische Kachel zuunterst */}
                                <div className="fair-value-target-box p-2.5 sm:p-3 rounded-xl border border-border/70 bg-card/60 shadow-2xs shrink-0 space-y-2 mt-2">
                                    <div className="flex justify-between items-baseline gap-2">
                                        <div>
                                            <div className="font-bold text-[13.5px] sm:text-sm text-foreground flex items-center gap-1.5">
                                                <span>Zielkurs (5 Jahre)</span>
                                            </div>
                                            <div className="text-[13px] text-muted-foreground mt-0.5">
                                                Gewinn {calculation.futureEps.toFixed(2)} × KGV {calculation.exitPe.toFixed(1)}
                                            </div>
                                        </div>
                                        <div className="text-right shrink-0">
                                            <div className="font-mono font-black text-sm sm:text-base text-foreground">
                                                {formatCurrency(calculation.futurePrice, quote.currency, false)}
                                            </div>
                                            {currentPrice > 0 && calculation.futurePrice > 0 && (
                                                <div className="font-mono font-bold text-[13px] text-emerald-400">
                                                    +{((Math.pow(calculation.futurePrice / currentPrice, 0.2) - 1) * 100).toFixed(1)}% p.a.
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {(() => {
                                        if (!selectedSymbol) return null;
                                        const activeStock = stocks.find(s => s.symbol.toLowerCase() === selectedSymbol.toLowerCase());
                                        const activePosition = activeStock ? positions.find(p => p.stockId === activeStock.id) : null;
                                        if (!activePosition || !activePosition.shares || activePosition.shares <= 0) return null;

                                        const invested = activePosition.shares * activePosition.buyPriceAvg;
                                        const futureVal = activePosition.shares * calculation.futurePrice;
                                        const futureGain = futureVal - invested;
                                        const gainPct = invested > 0 ? (futureGain / invested) * 100 : 0;

                                        return (
                                            <div className="border-t border-border/40 pt-2 space-y-1 text-[13px]">
                                                <div className="flex justify-between items-center text-muted-foreground font-semibold">
                                                    <span>Ihr Bestand ({activePosition.shares} Stk. • Ø {formatCurrency(activePosition.buyPriceAvg, quote.currency, false)}):</span>
                                                </div>
                                                <div className="flex justify-between items-baseline pt-0.5 gap-2">
                                                    <span className="text-muted-foreground">
                                                        Depotwert in 5J: <strong className="text-foreground font-mono font-bold text-[13px] sm:text-sm">{formatCurrency(futureVal, quote.currency, false)}</strong>
                                                    </span>
                                                    <span className={cn("font-bold font-mono text-[13px] sm:text-sm text-right shrink-0", futureGain >= 0 ? "text-emerald-400" : "text-rose-400")}>
                                                        Gewinn: {futureGain >= 0 ? '+' : ''}{formatCurrency(futureGain, quote.currency, false)}
                                                        {' '}({gainPct >= 0 ? '+' : ''}{gainPct.toFixed(1)}%)
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })()}
                                </div>

                            </div>
                        </div>

                    </div>
                )
            }

            {selectedSymbol && isTradeRadarOpen && (() => {
                const symLower = selectedSymbol.trim().toLowerCase();
                const matchedStock =
                    stocks.find(s => (s.symbol || '').trim().toLowerCase() === symLower) ||
                    stocks.find(s => String(s.id) === selectedSymbol) ||
                    null;

                const radarStocks = matchedStock
                    ? stocks
                    : quote
                        ? [
                            ...stocks,
                            {
                                id: selectedSymbol,
                                name: quote.name || selectedSymbol,
                                symbol: selectedSymbol,
                                currentPrice: Number(quote.price) || 0,
                                previousClose: Number(quote.previousClose) || Number(quote.price) || 0,
                                currency: (quote.currency || 'USD') as any,
                                sector: quote.sector || 'Unbekannt',
                                eps: quote.eps,
                                forwardEps: quote.forwardEps,
                                trailingPE: quote.trailingPE,
                                forwardPE: quote.forwardPE,
                                dividendYield: quote.dividendYield,
                                fiftyDayAverage: quote.fiftyDayAverage,
                                twoHundredDayAverage: quote.twoHundredDayAverage,
                                fiftyTwoWeekHigh: quote.fiftyTwoWeekHigh,
                                fiftyTwoWeekLow: quote.fiftyTwoWeekLow
                            }
                        ]
                        : stocks;

                const matchingIds = new Set<string>(matchedStock ? [String(matchedStock.id)] : [selectedSymbol]);
                for (const s of stocks) {
                    if ((s.symbol || '').trim().toLowerCase() === symLower) {
                        matchingIds.add(String(s.id));
                    }
                }

                const radarData = buildTradeRadar({
                    stocks: radarStocks as any,
                    positions,
                    watchlists,
                    orderBook,
                    fxRates: fxRates as any,
                    includeStockIds: Array.from(matchingIds)
                });

                const matchingWatchlists = watchlists.filter(wl =>
                    (wl.stockIds || []).some(sid => matchingIds.has(String(sid)))
                );
                const isInPortfolio = positions.some(
                    p => p.shares > 0 && matchingIds.has(String(p.stockId))
                );
                let lastActiveTab: string | null = null;
                try {
                    lastActiveTab = localStorage.getItem('watchlist_active_tab');
                } catch {
                    lastActiveTab = null;
                }
                const lastActiveMatch = lastActiveTab
                    ? matchingWatchlists.find(wl => wl.id === lastActiveTab)
                    : undefined;

                let initialSourceFilter = 'all';
                let initialSearchTerm = selectedSymbol;

                if (lastActiveMatch) {
                    initialSourceFilter = `wl:${lastActiveMatch.id}`;
                    initialSearchTerm = '';
                } else if (lastActiveTab === 'owned' && isInPortfolio) {
                    initialSourceFilter = 'portfolio_all';
                    initialSearchTerm = '';
                } else if (matchingWatchlists.length > 0) {
                    initialSourceFilter = `wl:${matchingWatchlists[0].id}`;
                    initialSearchTerm = '';
                } else if (isInPortfolio) {
                    initialSourceFilter = 'portfolio_all';
                    initialSearchTerm = '';
                }

                return (
                    <TradeRadarModal
                        isOpen={isTradeRadarOpen}
                        onClose={() => {
                            setIsTradeRadarOpen(false);
                            setRadarReturnSnapshot(null);
                            if (searchParams.get('radar') === 'true') {
                                const nextParams = new URLSearchParams(searchParams);
                                nextParams.delete('radar');
                                nextParams.delete('radarMode');
                                nextParams.delete('radarSource');
                                nextParams.delete('radarCategory');
                                nextParams.delete('radarHighlight');
                                const qs = nextParams.toString();
                                navigate(qs ? `/fair-value?${qs}` : '/fair-value', { replace: true });
                            }
                        }}
                        radar={radarData}
                        initialTradeMode={radarReturnSnapshot?.mode || 'buy'}
                        initialCategory={radarReturnSnapshot?.category || 'all_assets'}
                        initialSourceFilter={radarReturnSnapshot?.sourceFilter || initialSourceFilter}
                        initialSearchTerm={radarReturnSnapshot ? '' : initialSearchTerm}
                        highlightStockId={radarReturnSnapshot ? undefined : (matchedStock ? String(matchedStock.id) : selectedSymbol)}
                        highlightSymbol={radarReturnSnapshot?.highlightSymbol || matchedStock?.symbol || selectedSymbol}
                        watchlists={watchlists}
                        isRefreshing={isGlobalRefreshing}
                        onRefreshPrices={() => refreshAllPrices(true)}
                        onOpenFairValue={(targetSym, snapshot) => {
                            setRadarReturnSnapshot(snapshot);
                            setIsTradeRadarOpen(false);
                            const matched = stocks.find(s => s.symbol.toLowerCase() === targetSym.toLowerCase());
                            loadStockData(matched?.symbol || targetSym, matched?.name || targetSym, false, matched?.isin);
                        }}
                        onSelectForTrade={(targetStockId, tradeMode, suggestedPrice) => {
                            setIsTradeRadarOpen(false);
                            setRadarReturnSnapshot(null);
                            const params = new URLSearchParams();
                            params.set('stock', String(targetStockId));
                            params.set('mode', tradeMode);
                            if (suggestedPrice && suggestedPrice > 0) {
                                params.set('price', suggestedPrice.toFixed(2));
                            }
                            navigate(`/calculator?${params.toString()}`);
                        }}
                    />
                );
            })()}
        </div >
    );
}
