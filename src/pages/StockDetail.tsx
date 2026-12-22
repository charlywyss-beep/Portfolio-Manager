import { StockName } from '../components/StockName';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { usePortfolio } from '../context/PortfolioContext';
import { usePortfolioData } from '../hooks/usePortfolioData';

import { useCurrencyFormatter } from '../utils/currency';
import { LandscapeBackButton } from '../components/LandscapeBackButton';
import { ArrowLeft, ArrowRight, RefreshCw, TrendingUp, Map as MapIcon, Save, Trash2, Calculator, ShieldCheck, Sparkles, Sliders, TriangleAlert, Pencil, Edit, Landmark, Activity, BarChart3, Calendar, Layers, Link2, Info, Maximize2, Telescope, ChevronDown, ChevronUp, Radar, Plus, X, FileText, Bell, BellRing } from 'lucide-react';
import { createPortal } from 'react-dom';
import { InfoHelp } from '../components/InfoHelp';
import { DelayedDataBadge } from '../components/DelayedDataBadge';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { FALLBACK_ALLOCATIONS, getFallbackAllocation } from '../data/fallbackAllocations';
import { estimateMarketState, isSpotCryptoSymbol } from '../utils/market';
import { getWithholdingTaxRate } from '../utils/tax';
import { TARGET_SELL_TRANSFER_KEY, resolveTargetFeesForAsset, type TargetSellTransferPayload } from '../utils/targetSellCalculator';
import { PriceHistoryChart } from '../components/PriceHistoryChart';
import { BottomingPhaseCard } from '../components/BottomingPhaseCard';
import { analyzeBottomingPhase, getDailyHistoryForBottoming } from '../utils/bottomingAnalysis';
import { cn } from '../utils';
import { computeSmartAutoParams, applyRiskModeParams, calculateDcfFairValue, computeStockSupportZones, isActiveParamsFreshForSymbol, loadCryptoFairValueAnchor, saveCryptoFairValueAnchor, computeCryptoFairValueForMode } from '../utils/fairValue';
import { translateSector } from '../utils/sectorTranslation';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { getEuropeanTicker, EUROPEAN_MARKET_INFO_ITEMS, type EuropeanIndicationQuote } from '../utils/europeanMarket';
import { Logo } from '../components/Logo';
import { AddToWatchlistModal } from '../components/AddToWatchlistModal'; // New Import
import { EditPositionModal } from '../components/EditPositionModal';
import { OrderBookModal } from '../components/OrderBookModal';
import { PerformanceDetailsModal } from '../components/PerformanceDetailsModal';
import { TradeRadarModal } from '../components/TradeRadarModal';
import { EVENT_TITLE_PRESETS, formatEventCountdown, formatEventDateCH, getDaysUntilEvent } from '../components/EventAlertWidget';
import { StockPriceAlertModal, isPriceAlertTriggered, getPriceAlertDistancePct } from '../components/PriceAlertWidget';
import { MARKET_PRICE_ALERTS_EVENT, getMarketPriceAlertsForSymbol } from '../utils/marketPriceAlerts';
import { buildRadarReturnUrl, buildTradeRadar, parseRadarReturnParams, type RadarCategory, type RadarViewSnapshot } from '../utils/tradeRadar';

import { fetchStockHistory, fetchStockQuote, fetchEtfTopHoldings, type EtfTopHoldingsResult, type TimeRange, type ChartDataPoint } from '../services/yahoo-finance';

function parseBuyDate(dateStr?: string | null): Date | null {
    if (!dateStr) return null;
    try {
        if (typeof dateStr === 'string' && dateStr.includes('.')) {
            const parts = dateStr.trim().split('.');
            if (parts.length === 3) {
                const d = parseInt(parts[0], 10);
                const m = parseInt(parts[1], 10);
                let y = parseInt(parts[2], 10);
                if (y < 100) y += 2000;
                const dt = new Date(y, m - 1, d);
                return isNaN(dt.getTime()) ? null : dt;
            }
        }
        const dt = new Date(dateStr);
        return isNaN(dt.getTime()) ? null : dt;
    } catch {
        return null;
    }
}

interface ExtendedHoursSource {
    marketState?: string | null;
    preMarketPrice?: number | null;
    preMarketChangePercent?: number | null;
    preMarketTime?: number | null;
    postMarketPrice?: number | null;
    postMarketChangePercent?: number | null;
    postMarketTime?: number | null;
}

function getExtendedHoursInfo(stock: ExtendedHoursSource | null | undefined) {
    if (!stock) return null;
    const st = stock.marketState;
    const isPre = st === 'PRE' || st === 'PREPRE';
    const isPost = st === 'POST' || st === 'POSTPOST' || st === 'CLOSED';
    const ext = isPre
        ? { isPre: true, label: 'US Vorbörse', price: stock.preMarketPrice, pct: stock.preMarketChangePercent, time: stock.preMarketTime }
        : isPost
            ? { isPre: false, label: 'US Nachbörse', price: stock.postMarketPrice, pct: stock.postMarketChangePercent, time: stock.postMarketTime }
            : (stock.postMarketPrice
                ? { isPre: false, label: 'US Nachbörse', price: stock.postMarketPrice, pct: stock.postMarketChangePercent, time: stock.postMarketTime }
                : (stock.preMarketPrice
                    ? { isPre: true, label: 'US Vorbörse', price: stock.preMarketPrice, pct: stock.preMarketChangePercent, time: stock.preMarketTime }
                    : null));
    if (!ext || !ext.price) return null;
    const timeText = ext.time ? (() => {
        const d = typeof ext.time === 'number' ? new Date(ext.time > 1e12 ? ext.time : ext.time * 1000) : new Date(ext.time);
        if (isNaN(d.getTime())) return '';
        const hm = d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
        const dateStr = d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' });
        return `${dateStr} ${hm}`;
    })() : '';
    return { ...ext, timeText };
}

export function StockDetail() {
    const { id } = useParams();
    const navigate = useNavigate();
    const location = useLocation();
    const [searchParams, setSearchParams] = useSearchParams();
    const returnToCompare = useMemo<{ url: string; label: string } | null>(() => {
        const fromState = (location.state as { returnToCompare?: { url: string; label: string } } | null)?.returnToCompare;
        if (fromState?.url) return fromState;
        if (!id) return null;
        try {
            const raw = sessionStorage.getItem(`portfolio_compare_return_${id.toUpperCase()}`);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed?.url) return parsed;
            }
        } catch {
            // ignore storage errors
        }
        return null;
    }, [location.state, id]);
    const { stocks, positions, updateStock, updateStockPrice, addQuickLink, removeQuickLink, watchlists, updatePosition, deletePosition, orderBook, refreshAllPrices, isGlobalRefreshing, simulatorState } = usePortfolio();
    const { formatCurrency, convertToCHF } = useCurrencyFormatter();
    const { rates } = useExchangeRates();
    const [isWatchlistModalOpen, setIsWatchlistModalOpen] = useState(false); // Modal State
    const [isEditPositionModalOpen, setIsEditPositionModalOpen] = useState(false);
    const [isPriceAlertModalOpen, setIsPriceAlertModalOpen] = useState(false);
    const [isTradeRadarOpen, setIsTradeRadarOpen] = useState(() => searchParams.get('radar') === 'true');
    const [radarReturnOverride, setRadarReturnOverride] = useState<RadarViewSnapshot | null>(() => parseRadarReturnParams(searchParams));

    useEffect(() => {
        const parsed = parseRadarReturnParams(searchParams);
        if (parsed) {
            setRadarReturnOverride(parsed);
            setIsTradeRadarOpen(true);
        }
    }, [searchParams]);

    // Find stock by ID or Symbol (case-insensitive)
    const stockFromContext = stocks.find(s =>
        s.id.trim() === id?.trim() ||
        s.symbol.toLowerCase() === id?.toLowerCase()
    );

    // Resolve virtual stock synchronously when symbol is not in portfolio/watchlist so symbol switches never lag a render
    const resolvedVirtualFallback = useMemo(() => {
        if (stockFromContext || !id) return null;
        const paramName = searchParams.get('name');
        const paramCurrency = searchParams.get('currency');
        const matchingOrder = (orderBook || []).find(o =>
            o.stockId === id ||
            o.stockSymbol?.toLowerCase() === id.toLowerCase()
        );
        const symUpper = (matchingOrder?.stockSymbol || id).toUpperCase();
        const inferredCurrencyFromSuffix =
            /\.(DE|PA|AS|MI|MC|BR|VI|F)$/.test(symUpper) ? 'EUR'
            : symUpper.endsWith('.SW') ? 'CHF'
            : symUpper.endsWith('.L') ? 'GBP'
            : symUpper.endsWith('.T') ? 'JPY'
            : 'USD';
        const resolvedName = paramName
            ? decodeURIComponent(paramName)
            : (matchingOrder?.stockName || symUpper);
        const resolvedCurrency = paramCurrency
            ? decodeURIComponent(paramCurrency)
            : (matchingOrder?.currency || inferredCurrencyFromSuffix);
        const isLikelyEtfFallback = /\b(ETF|UCITS|MSCI|FTSE|NASDAQ|S&P|ALL-WORLD)\b/i.test(resolvedName) || /^(EQQQ|SXRV|CSNDX|VWCE|VWRA|VWRL|VHYL|SWDA|IWDA|VUSA|TDIV|FUSD|WINC)\b/i.test(symUpper);

        return {
            id: id,
            symbol: symUpper,
            name: resolvedName,
            isin: matchingOrder?.stockIsin || '',
            currentPrice: matchingOrder?.limitPrice || 0,
            currency: resolvedCurrency,
            type: isLikelyEtfFallback ? 'etf' : 'stock',
            dividendYield: matchingOrder?.grossYield || 0,
            dividendFrequency: matchingOrder?.dividendFrequency || 'quarterly',
        };
    }, [stockFromContext, id, searchParams, orderBook]);

    const [virtualStock, setVirtualStock] = useState<any>(() => resolvedVirtualFallback);

    const activeVirtualStock = (!stockFromContext && virtualStock && id && virtualStock.id?.toLowerCase() === id.toLowerCase())
        ? virtualStock
        : resolvedVirtualFallback;

    const stock = stockFromContext || activeVirtualStock;

    // Live-Synchronisierung der Kursalarme (führt stock.priceAlerts und Markt-Alarme nach Symbol zusammen, z. B. BTC-CHF, SI=F, GC=F)
    const [virtualAlertsTick, setVirtualAlertsTick] = useState(0);
    useEffect(() => {
        const onChanged = () => setVirtualAlertsTick(t => t + 1);
        window.addEventListener(MARKET_PRICE_ALERTS_EVENT, onChanged);
        return () => window.removeEventListener(MARKET_PRICE_ALERTS_EVENT, onChanged);
    }, []);

    const effectivePriceAlerts = useMemo(() => {
        void virtualAlertsTick;
        if (!stock) return [];
        const ctxAlerts = stockFromContext?.priceAlerts || [];
        const marketAlerts = getMarketPriceAlertsForSymbol(stock.symbol);
        if (marketAlerts.length === 0) return ctxAlerts;
        if (ctxAlerts.length === 0) return marketAlerts;
        const seen = new Set(ctxAlerts.map(a => a.id));
        return [...ctxAlerts, ...marketAlerts.filter(a => !seen.has(a.id))];
    }, [stock, stockFromContext, virtualAlertsTick]);

    const tradeRadar = useMemo(() => {
        if (!isTradeRadarOpen) {
            return {
                items: [],
                counts: {
                    allSignals: 0,
                    buyLimit: 0,
                    zone1: 0,
                    zone2: 0,
                    zone3: 0,
                    belowSma200: 0,
                    sellApproaching: 0,
                    sellReached: 0,
                    allAssets: 0
                }
            };
        }
        const allStocks = stock && !stockFromContext ? [...stocks, stock] : stocks;
        return buildTradeRadar({
            stocks: allStocks,
            positions,
            watchlists,
            orderBook,
            fxRates: rates,
            includeStockIds: stock ? [String(stock.id)] : undefined
        });
    }, [isTradeRadarOpen, stocks, stock, stockFromContext, positions, watchlists, orderBook, rates]);

    useEffect(() => {
        if (stockFromContext) {
            if (virtualStock) setVirtualStock(null);
            return;
        }
        if (resolvedVirtualFallback && (!virtualStock || virtualStock.id?.toLowerCase() !== id?.toLowerCase())) {
            setChartData(null);
            setQuoteDate(null);
            setVirtualStock(resolvedVirtualFallback);
        }
    }, [stockFromContext, id, resolvedVirtualFallback, virtualStock]);

    const { positions: dataPositions } = usePortfolioData();
    const [showPerformanceDetails, setShowPerformanceDetails] = useState(false);
    const [isOrderBookModalOpen, setIsOrderBookModalOpen] = useState(false);

    useEffect(() => {
        if (searchParams.get('openPerformance') === 'true') {
            setShowPerformanceDetails(true);
            const next = new URLSearchParams(searchParams);
            next.delete('openPerformance');
            setSearchParams(next, { replace: true });
        }
    }, [searchParams, setSearchParams]);

    const [notes, setNotes] = useState('');
    const [isSaving, setIsSaving] = useState(false);
    const notesTextareaRef = useRef<HTMLTextAreaElement>(null);
    const notesCardRef = useRef<HTMLDivElement>(null);
    const [notesHighlight, setNotesHighlight] = useState(false);
    const [isQuickLinksCollapsed, setIsQuickLinksCollapsed] = useState<boolean>(() => {
        try { return localStorage.getItem('stock_detail_quicklinks_collapsed') === 'true'; } catch { return false; }
    });
    const [isNotesCollapsed, setIsNotesCollapsed] = useState<boolean>(() => {
        try { return localStorage.getItem('stock_detail_notes_collapsed') === 'true'; } catch { return false; }
    });

    const toggleQuickLinksCollapsed = () => {
        setIsQuickLinksCollapsed(prev => {
            const next = !prev;
            try { localStorage.setItem('stock_detail_quicklinks_collapsed', String(next)); } catch { /* ignore */ }
            return next;
        });
    };

    const toggleNotesCollapsed = () => {
        setIsNotesCollapsed(prev => {
            const next = !prev;
            try { localStorage.setItem('stock_detail_notes_collapsed', String(next)); } catch { /* ignore */ }
            return next;
        });
    };

    // Auto-grow personal notes textarea cleanly with every line of text (up to 520px, then smooth internal scroll)
    useEffect(() => {
        if (isNotesCollapsed) return;
        const el = notesTextareaRef.current;
        if (!el) return;

        const syncHeight = () => {
            const prevFlexGrow = el.style.flexGrow;
            el.style.flexGrow = '0';
            el.style.height = '180px';
            const contentHeight = el.scrollHeight + 6;
            const maxAutoHeight = 520;
            el.style.height = `${Math.min(maxAutoHeight, Math.max(180, contentHeight))}px`;
            el.style.flexGrow = prevFlexGrow;
        };

        syncHeight();
        const rafId = requestAnimationFrame(syncHeight);

        let lastWidth = el.clientWidth;
        const ro = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => {
                if (Math.abs(el.clientWidth - lastWidth) > 2) {
                    lastWidth = el.clientWidth;
                    syncHeight();
                }
            })
            : null;
        ro?.observe(el);

        return () => {
            cancelAnimationFrame(rafId);
            ro?.disconnect();
        };
    }, [notes, isNotesCollapsed, id]);
    const [timeRange, setTimeRange] = useState<TimeRange>('1D');
    const [chartData, setChartData] = useState<ChartDataPoint[] | null>(null);
    const [bottomingDailyData, setBottomingDailyData] = useState<ChartDataPoint[] | null>(null);
    const [bottomingLoading, setBottomingLoading] = useState(false);
    const [etfHoldingsResult, setEtfHoldingsResult] = useState<EtfTopHoldingsResult | null>(null);
    const [etfHoldingsLoading, setEtfHoldingsLoading] = useState(false);

    // Top-10-Positionen für ETFs laden (Live Yahoo -> US Index-Pendant -> Factsheet)
    useEffect(() => {
        if (!stock || stock.type !== 'etf' || !stock.symbol) {
            setEtfHoldingsResult(null);
            setEtfHoldingsLoading(false);
            return;
        }
        let cancelled = false;
        setEtfHoldingsLoading(true);
        fetchEtfTopHoldings({ symbol: stock.symbol, isin: stock.isin, name: stock.name }).then(res => {
            if (!cancelled) {
                setEtfHoldingsResult(res);
                setEtfHoldingsLoading(false);
            }
        });
        return () => { cancelled = true; };
    }, [stock?.symbol, stock?.type, stock?.isin, stock?.name]);

    // Immer konsistente 1J-Tageshistorie für Bodenbildung & Trendwende (unabhängig vom gewählten Chart-Zeitfenster)
    useEffect(() => {
        const sym = stock?.symbol;
        if (!sym) {
            setBottomingDailyData(null);
            return;
        }
        let cancelled = false;
        const existingDaily = (timeRange === '1Y' || timeRange === '3Y') ? chartData : null;
        if (existingDaily && existingDaily.length >= 180) {
            setBottomingDailyData(existingDaily);
            setBottomingLoading(false);
            // Cache aktualisieren
            getDailyHistoryForBottoming(sym, existingDaily);
            return;
        }
        setBottomingLoading(true);
        getDailyHistoryForBottoming(sym, existingDaily).then(pts => {
            if (!cancelled) {
                setBottomingDailyData(pts);
                setBottomingLoading(false);
            }
        });
        return () => { cancelled = true; };
    }, [stock?.symbol, timeRange, chartData]);

    const bottomingAnalysis = useMemo(() => {
        if (!stock || !bottomingDailyData || bottomingDailyData.length < 30) return null;
        const liveVal = stock.currency === 'GBp' && stock.currentPrice > 25 ? stock.currentPrice / 100 : stock.currentPrice;
        return analyzeBottomingPhase(bottomingDailyData, stock.symbol, stock.currency, liveVal);
    }, [stock?.symbol, stock?.currency, stock?.currentPrice, bottomingDailyData]);

    // Krypto-Fairer-Wert-Anker (200W-SMA + SMA 200) automatisch nachladen, falls noch nicht in localStorage vorhanden
    useEffect(() => {
        const sym = stock?.symbol;
        if (!sym || !isSpotCryptoSymbol(sym)) return;
        const existing = loadCryptoFairValueAnchor(sym);
        const isFresh = existing && (Date.now() - new Date(existing.updatedAt).getTime()) < 6 * 60 * 60 * 1000;
        if (isFresh) return;
        let cancelled = false;
        fetchStockHistory(sym, '5Y').then(res => {
            if (cancelled) return;
            const pts = (res?.data || []).filter(p => typeof p.value === 'number' && Number.isFinite(p.value) && p.value > 0);
            if (pts.length === 0) return;
            const tail200 = pts.slice(-200);
            const sma200W = tail200.reduce((acc, p) => acc + p.value, 0) / tail200.length;
            const sma200D = bottomingAnalysis?.sma200 || (stock?.twoHundredDayAverage && stock.twoHundredDayAverage > 0 ? stock.twoHundredDayAverage : (() => {
                const tail29 = pts.slice(-29);
                return tail29.reduce((acc, p) => acc + p.value, 0) / tail29.length;
            })());
            if (sma200W > 0 || sma200D > 0) {
                saveCryptoFairValueAnchor(sym, sma200W, sma200D);
                setFvModeTick(t => t + 1);
            }
        }).catch(() => {});
        return () => { cancelled = true; };
    }, [stock?.symbol, stock?.twoHundredDayAverage, bottomingAnalysis?.sma200]);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [isChartFullscreen, setIsChartFullscreen] = useState(false);
    const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
    const [quoteDate, setQuoteDate] = useState<Date | null>(null);
    const [minutesAgo, setMinutesAgo] = useState(0);
    const [fvModeTick, setFvModeTick] = useState(0);
    const [showKursInfo, setShowKursInfo] = useState(false);
    const [isAddingEvent, setIsAddingEvent] = useState(false);
    const [newEventDate, setNewEventDate] = useState('');
    const [newEventTitle, setNewEventTitle] = useState('Quartalszahlen');
    const [newEventNote, setNewEventNote] = useState('');
    const [activeNoteEventId, setActiveNoteEventId] = useState<string | null>(null);
    const [editingEventNote, setEditingEventNote] = useState('');

    const handleAddImportantEvent = () => {
        if (!stock || !newEventDate) return;
        const title = newEventTitle.trim() || 'Quartalszahlen';
        const note = newEventNote.trim() || undefined;
        const eventId = typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const nextEvents = [...(stock.importantEvents || []), { id: eventId, date: newEventDate, title, ...(note ? { note } : {}) }];
        updateStock(stock.id, { importantEvents: nextEvents });
        setNewEventDate('');
        setNewEventTitle('Quartalszahlen');
        setNewEventNote('');
        setIsAddingEvent(false);
    };

    const handleSaveImportantEventNote = (eventId: string) => {
        if (!stock) return;
        const cleaned = editingEventNote.trim();
        const nextEvents = (stock.importantEvents || []).map((ev: { id: string; date: string; title: string; note?: string }) =>
            ev.id === eventId ? { ...ev, note: cleaned || undefined } : ev
        );
        updateStock(stock.id, { importantEvents: nextEvents });
        setActiveNoteEventId(null);
    };

    const handleJumpToNotes = () => {
        if (isNotesCollapsed) {
            setIsNotesCollapsed(false);
            try { localStorage.setItem('stock_detail_notes_collapsed', 'false'); } catch { /* ignore */ }
        }
        setNotesHighlight(true);
        window.setTimeout(() => {
            notesCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 60);
        window.setTimeout(() => setNotesHighlight(false), 1800);
    };

    const handleDeleteImportantEvent = (eventId: string) => {
        if (!stock) return;
        const nextEvents = (stock.importantEvents || []).filter((ev: { id: string }) => ev.id !== eventId);
        updateStock(stock.id, { importantEvents: nextEvents.length > 0 ? nextEvents : undefined });
        if (activeNoteEventId === eventId) setActiveNoteEventId(null);
    };
    const [showPrePost, setShowPrePost] = useState<boolean>(() => {
        return localStorage.getItem('chart_show_prepost') !== 'false';
    });

    // Check if stock is traded on US markets (only US stocks/ETFs have real Yahoo Pre/Post-Market sessions)
    const isUSStock = useMemo(() => {
        if (!stock) return false;
        const sym = (stock.symbol || '').toUpperCase();
        if (!sym || sym.startsWith('^') || sym.includes('=')) return false;
        if (sym.includes('.') && !sym.endsWith('.US')) return false;
        if (/-(USD|CHF|EUR|GBP)$/.test(sym)) return false;
        return true;
    }, [stock?.symbol]);

    // European Indication Quote (Tradegate / Xetra early market)
    const [europeanQuote, setEuropeanQuote] = useState<EuropeanIndicationQuote | null>(null);

    const euTickerInfo = useMemo(() => {
        return stock ? getEuropeanTicker(stock.symbol, (stock as any).europeanSymbol) : null;
    }, [stock?.symbol, (stock as any)?.europeanSymbol]);

    useEffect(() => {
        if (!euTickerInfo?.symbol) {
            setEuropeanQuote(null);
            return;
        }
        let cancelled = false;
        const fetchEuQuote = async () => {
            try {
                const sym = euTickerInfo.symbol;
                const res = await fetch(`/api/yahoo-quote?symbol=${encodeURIComponent(sym)}&_=${Date.now()}`);
                if (!res.ok) return;
                const json = await res.json();
                const result = json.quoteResponse?.result?.[0];
                if (result && result.regularMarketPrice && !cancelled) {
                    const priceEUR = result.regularMarketPrice;
                    const prevCloseEUR = result.regularMarketPreviousClose || priceEUR;
                    const changeAmount = priceEUR - prevCloseEUR;
                    const changePercent = prevCloseEUR > 0 ? (changeAmount / prevCloseEUR) * 100 : (result.regularMarketChangePercent || 0);
                    const time = result.regularMarketTime;

                    const timeText = time ? (() => {
                        const d = typeof time === 'number' ? new Date(time > 1e12 ? time : time * 1000) : new Date(time);
                        if (isNaN(d.getTime())) return undefined;
                        const hm = d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
                        const dateStr = d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' });
                        return `${dateStr} ${hm}`;
                    })() : undefined;

                    let impliedTargetPrice: number | undefined;
                    let impliedDeltaPercent: number | undefined;

                    const eurRate = rates['EUR'] || 1.06;
                    const targetRate = rates[stock?.currency || 'USD'] || 1.12;
                    if (eurRate > 0 && targetRate > 0) {
                        const eurToTarget = targetRate / eurRate;
                        impliedTargetPrice = priceEUR * eurToTarget;
                        if (stock && stock.currentPrice > 0) {
                            impliedDeltaPercent = ((impliedTargetPrice - stock.currentPrice) / stock.currentPrice) * 100;
                        }
                    }

                    setEuropeanQuote({
                        symbol: sym,
                        priceEUR,
                        previousCloseEUR: prevCloseEUR,
                        changePercent,
                        changeAmount,
                        time,
                        timeText,
                        impliedTargetPrice,
                        impliedTargetCurrency: stock?.currency || 'USD',
                        impliedDeltaPercent
                    });
                }
            } catch (e) {
                console.warn('[StockDetail] European quote fetch skipped:', e);
            }
        };
        fetchEuQuote();
        return () => { cancelled = true; };
    }, [euTickerInfo?.symbol, stock?.currency, stock?.currentPrice, rates]);

    useEffect(() => {
        localStorage.setItem('chart_show_prepost', String(showPrePost));
    }, [showPrePost]);

    // Update time ago string every minute
    useEffect(() => {
        if (!lastUpdate) return;

        const updateDiff = () => {
            const diff = Math.floor((new Date().getTime() - lastUpdate.getTime()) / 60000);
            setMinutesAgo(diff);
        };

        // Initial update
        updateDiff();

        const interval = setInterval(updateDiff, 5000); // Check every 5 seconds to be precise enough (doesn't hurt performance)
        return () => clearInterval(interval);
    }, [lastUpdate]);

    // Sanity Check for Previous Close (v3.12.111)
    // Fixes WINC.L reporting 0.04 instead of 4.2x in Chart Header AND Sidebar
    const safePreviousClose = (() => {
        let prev = stock?.previousClose;
        if (prev && stock?.currentPrice) {
            const ratio = stock.currentPrice / prev;
            if (ratio > 90 && ratio < 110) prev = prev * 100;
            if (ratio > 0.009 && ratio < 0.011) prev = prev / 100;
        }
        return prev;
    })();

    // Navigation directly to edit section
    const navigateToEditSection = (section: 'stammdaten' | 'kursdaten' | 'termine') => {
        const from = searchParams.get('from') || 'dividends';
        const query = from ? `?from=${from}&section=${section}` : `?section=${section}`;
        const targetId = stockFromContext?.id || stock?.id || stock?.symbol || id;
        const navState = !stockFromContext && stock
            ? {
                prefillStock: {
                    name: stock.name,
                    symbol: stock.symbol,
                    currentPrice: stock.currentPrice,
                    currency: stock.currency,
                    sector: stock.sector,
                    isin: stock.isin,
                    logoUrl: stock.logoUrl,
                    type: stock.type
                }
            }
            : undefined;
        navigate(`/dividends/edit/${encodeURIComponent(String(targetId))}${query}`, navState ? { state: navState } : undefined);
    };

    // Next Ex-Date and Payment Date calculation
    const upcomingDividendDates = useMemo(() => {
        if (!stock) return { exDate: '-', payDate: '-', exDateIso: null as string | null, payDateIso: null as string | null };
        const now = new Date();
        now.setHours(0, 0, 0, 0);

        const pairs: { exDate?: string; payDate?: string }[] = [];
        if (stock.dividendDates && Array.isArray(stock.dividendDates)) {
            pairs.push(...stock.dividendDates);
        }
        if (stock.dividendExDate || stock.dividendPayDate) {
            pairs.push({ exDate: stock.dividendExDate, payDate: stock.dividendPayDate });
        }

        let nextPair: { exDate?: string; payDate?: string } | null = null;
        let minFutureDiff = Infinity;

        for (const p of pairs) {
            const exTime = p.exDate ? new Date(p.exDate).getTime() : NaN;
            const payTime = p.payDate ? new Date(p.payDate).getTime() : NaN;
            const targetTime = !isNaN(exTime) ? exTime : payTime;

            if (!isNaN(targetTime)) {
                const diff = targetTime - now.getTime();
                if (diff >= 0 && diff < minFutureDiff) {
                    minFutureDiff = diff;
                    nextPair = p;
                }
            }
        }

        if (!nextPair && pairs.length > 0) {
            nextPair = pairs.filter(p => p.exDate || p.payDate).pop() || null;
        }

        const toIsoDay = (d?: string): string | null => {
            if (!d) return null;
            const trimmed = d.trim();
            const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
            if (m) return `${m[1]}-${m[2]}-${m[3]}`;
            const dt = new Date(trimmed);
            if (isNaN(dt.getTime())) return null;
            return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        };

        const fmt = (d?: string) => {
            if (!d) return '-';
            try {
                const iso = toIsoDay(d);
                if (iso) {
                    const parts = iso.split('-');
                    return `${parts[2]}.${parts[1]}.${parts[0]}`;
                }
                return new Date(d).toLocaleDateString('de-CH');
            } catch {
                return d;
            }
        };

        return {
            exDate: fmt(nextPair?.exDate),
            payDate: fmt(nextPair?.payDate),
            exDateIso: toIsoDay(nextPair?.exDate),
            payDateIso: toIsoDay(nextPair?.payDate)
        };
    }, [stock]);

    // Get position to determine buy date
    const position = positions.find(p => p.stockId === stock?.id);
    const hasOwnedPosition = Boolean(position && position.shares > 0);

    // 'Seit Kauf' nur bei Bestands-Titeln zulassen; bei Watchlist-/Markttiteln sofort auf '1Y' wechseln
    useEffect(() => {
        if (timeRange === 'BUY' && !hasOwnedPosition) {
            setTimeRange('1Y');
        }
    }, [timeRange, hasOwnedPosition]);

    // Position buy date ref
    const buyDateRef = (() => {
        if (position?.purchases && position.purchases.length > 0) {
            const sorted = [...position.purchases].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
            return sorted[0].date;
        }
        return position?.buyDate;
    })();

    // Memoized computed fair value and valuation mode for chart and metrics
    const valuationData = useMemo(() => {
        void fvModeTick;
        if (!stock) {
            return {
                mode: 'conservative' as const,
                fairValue: 0,
                buyPrice: null,
                futurePrice: null,
                mos: 20,
                resolvedTargetType: 'conservative' as const,
                smartAutoConservative: null as any,
                smartAutoQuality: null as any,
                smartAutoRisk: null as any,
                activeParams: null as any,
                symKey: '',
                effectivePrice: 1
            };
        }
        const symKey = (stock.symbol || '').toUpperCase();
        let localParams: any = null;
        try {
            const mapRaw = localStorage.getItem('fair_value_params_map');
            if (symKey && mapRaw) {
                const map = JSON.parse(mapRaw);
                if (map[symKey]) localParams = map[symKey];
            }
        } catch {
            // ignore
        }
        const stockParams = stock.fairValueParams;
        let activeParams = stockParams || localParams;
        if (localParams && stockParams) {
            const localTime = localParams.updatedAt ? new Date(localParams.updatedAt).getTime() : 0;
            const stockTime = stockParams.updatedAt ? new Date(stockParams.updatedAt).getTime() : 0;
            activeParams = localTime >= stockTime ? localParams : stockParams;
        }

        const effectivePrice = stock.currentPrice || 1;
        const smartAutoConservative = computeSmartAutoParams(
            { price: effectivePrice, dividendYield: stock.dividendYield },
            null,
            stock,
            symKey,
            'conservative',
            rates
        );
        const smartAutoQuality = computeSmartAutoParams(
            { price: effectivePrice, dividendYield: stock.dividendYield },
            null,
            stock,
            symKey,
            'quality',
            rates
        );
        const smartAutoRisk = applyRiskModeParams(smartAutoConservative);

        const savedTargetPriceType = (stock as any).targetPriceType;
        let currentMode: 'conservative' | 'quality' | 'risk' | 'manual' = 'conservative';
        if (activeParams?.valuationMode === 'quality') {
            currentMode = 'quality';
        } else if (activeParams?.valuationMode === 'risk') {
            currentMode = 'risk';
        } else if (activeParams?.valuationMode === 'conservative') {
            currentMode = 'conservative';
        } else if (activeParams?.valuationMode === 'manual' || activeParams?.isCustom) {
            currentMode = 'manual';
        } else if (savedTargetPriceType === 'quality' || savedTargetPriceType === 'risk' || savedTargetPriceType === 'conservative') {
            currentMode = savedTargetPriceType;
        } else if (savedTargetPriceType === 'manual') {
            currentMode = 'manual';
        }

        const isEtfItem = Boolean(smartAutoConservative.isEtf);
        const withHorizon = <T extends { pe: number; pe5?: number; pe10?: number }>(smart: T): T =>
            activeParams?.peHorizon === '5Y' && smart.pe5
                ? { ...smart, pe: smart.pe5 }
                : smart;

        let fairValue = 0;
        let buyPrice: number | null = null;
        let futurePrice: number | null = null;
        let mos = 20;

        const cryptoAnchor = isSpotCryptoSymbol(symKey) ? loadCryptoFairValueAnchor(symKey) : null;

        if (cryptoAnchor && currentMode !== 'manual') {
            const cryptoRes = computeCryptoFairValueForMode(currentMode, cryptoAnchor.sma200W, cryptoAnchor.sma200D);
            fairValue = cryptoRes.fairValue;
            buyPrice = cryptoRes.buyPrice;
            mos = cryptoRes.mos;
            futurePrice = fairValue * (currentMode === 'quality' ? 1.30 : 1.25);
        } else if (currentMode === 'manual') {
            mos = activeParams?.mos ?? smartAutoConservative.mos ?? 20;
            const manualDcf = (activeParams && Number(activeParams.eps) > 0)
                ? calculateDcfFairValue(activeParams, effectivePrice)
                : null;
            fairValue = (activeParams?.manualFairValue && Number(activeParams.manualFairValue) > 0)
                ? Number(activeParams.manualFairValue)
                : (manualDcf ? manualDcf.fairValue : (stock.fairValue || 0));
            buyPrice = (stock.targetPrice && stock.targetPrice > 0)
                ? stock.targetPrice
                : (activeParams?.manualTargetPrice && Number(activeParams.manualTargetPrice) > 0)
                    ? Number(activeParams.manualTargetPrice)
                    : (activeParams && activeParams.eps > 0 && manualDcf)
                        ? manualDcf.buyPrice
                        : (fairValue > 0 ? parseFloat((fairValue * (1 - (mos / 100))).toFixed(2)) : null);
            futurePrice = manualDcf?.futurePrice ?? null;
        } else if (currentMode === 'quality') {
            const qParams = (!isEtfItem && isActiveParamsFreshForSymbol(symKey, activeParams) && activeParams?.valuationMode === 'quality' && !activeParams?.isCustom && activeParams?.eps > 0) ? activeParams : withHorizon(smartAutoQuality);
            const dcf = calculateDcfFairValue(qParams, effectivePrice);
            fairValue = dcf.fairValue;
            buyPrice = dcf.buyPrice;
            futurePrice = (dcf as any)?.futurePrice ?? null;
            mos = dcf.mos;
        } else if (currentMode === 'risk') {
            const rParams = (!isEtfItem && isActiveParamsFreshForSymbol(symKey, activeParams) && activeParams?.valuationMode === 'risk' && !activeParams?.isCustom && activeParams?.eps > 0) ? activeParams : withHorizon(smartAutoRisk);
            const dcf = calculateDcfFairValue(rParams, effectivePrice);
            fairValue = dcf.fairValue;
            buyPrice = dcf.buyPrice;
            futurePrice = (dcf as any)?.futurePrice ?? null;
            mos = dcf.mos;
        } else {
            const cParams = (!isEtfItem && isActiveParamsFreshForSymbol(symKey, activeParams) && activeParams?.valuationMode === 'conservative' && !activeParams?.isCustom && activeParams?.eps > 0) ? activeParams : withHorizon(smartAutoConservative);
            const dcf = calculateDcfFairValue(cParams, effectivePrice);
            fairValue = dcf.fairValue;
            buyPrice = dcf.buyPrice;
            futurePrice = (dcf as any)?.futurePrice ?? null;
            mos = dcf.mos;
        }

        const resolvedTargetType: 'conservative' | 'quality' | 'risk' | 'fairValue' | 'manual' =
            savedTargetPriceType === 'fairValue' ||
            savedTargetPriceType === 'manual' ||
            savedTargetPriceType === 'conservative' ||
            savedTargetPriceType === 'quality' ||
            savedTargetPriceType === 'risk'
                ? savedTargetPriceType
                : currentMode;
        const effectiveBuyPrice = (stock.targetPrice && stock.targetPrice > 0)
            ? stock.targetPrice
            : buyPrice;

        const dcfSafetyForZones = smartAutoConservative ? calculateDcfFairValue(smartAutoConservative, effectivePrice) : null;
        const dcfQualityForZones = smartAutoQuality ? calculateDcfFairValue(smartAutoQuality, effectivePrice) : null;
        const supportZones = effectivePrice > 0
            ? computeStockSupportZones({
                currentPrice: effectivePrice,
                isEtf: isEtfItem,
                dcfSafety: dcfSafetyForZones,
                dcfQuality: dcfQualityForZones,
                fiftyDayAverage: (stock as any)?.fiftyDayAverage,
                twoHundredDayAverage: (stock as any)?.twoHundredDayAverage,
                fiftyTwoWeekHigh: (stock as any)?.fiftyTwoWeekHigh,
                fiftyTwoWeekLow: (stock as any)?.fiftyTwoWeekLow,
            })
            : [];

        return {
            mode: currentMode,
            fairValue,
            buyPrice: effectiveBuyPrice,
            modelBuyPrice: buyPrice,
            futurePrice,
            mos,
            resolvedTargetType,
            smartAutoConservative,
            smartAutoQuality,
            smartAutoRisk,
            activeParams,
            symKey,
            effectivePrice,
            supportZones
        };
    }, [stock, fvModeTick]);

    const handleToggleValuationMode = () => {
        const { symKey, mode, smartAutoConservative, smartAutoQuality, smartAutoRisk, activeParams, fairValue, effectivePrice } = valuationData;
        if (!symKey) return;
        const now = new Date().toISOString();
        let map: Record<string, any> = {};
        try {
            const mapRaw = localStorage.getItem('fair_value_params_map');
            if (mapRaw) map = JSON.parse(mapRaw);
        } catch {
            // ignore
        }
        const existingLocal = map[symKey] || {};
        const existingBackup = existingLocal.customBackup || stock?.fairValueParams?.customBackup || (activeParams?.isCustom ? activeParams : null);

        let nextMode: 'conservative' | 'quality' | 'risk' | 'manual' = 'conservative';
        if (mode === 'conservative') {
            nextMode = 'quality';
        } else if (mode === 'quality') {
            nextMode = 'risk';
        } else if (mode === 'risk') {
            nextMode = 'manual';
        } else {
            nextMode = 'conservative';
        }

        if (nextMode === 'manual') {
            const manualBuyPrice = existingBackup?.manualTargetPrice || stock?.targetPrice || (fairValue > 0 ? parseFloat((fairValue * 0.8).toFixed(2)) : undefined);
            const manualFv = (existingBackup?.manualFairValue && Number(existingBackup.manualFairValue) > 0)
                ? Number(existingBackup.manualFairValue)
                : (stock?.fairValue || fairValue);

            const nextEntry = {
                ...(existingBackup || activeParams || smartAutoConservative),
                ...(existingLocal.sellLimit !== undefined ? { sellLimit: existingLocal.sellLimit } : {}),
                ...((stock?.sellLimitType || stock?.fairValueParams?.sellLimitType || existingLocal.sellLimitType) ? { sellLimitType: stock?.sellLimitType || stock?.fairValueParams?.sellLimitType || existingLocal.sellLimitType } : {}),
                ...((stock?.fairValueParams?.manualSellLimit || existingLocal.manualSellLimit) ? { manualSellLimit: stock?.fairValueParams?.manualSellLimit || existingLocal.manualSellLimit } : {}),
                isCustom: true,
                valuationMode: 'manual',
                manualFairValue: manualFv,
                manualTargetPrice: manualBuyPrice,
                customBackup: existingBackup || { manualFairValue: manualFv, manualTargetPrice: manualBuyPrice },
                updatedAt: now
            };
            map[symKey] = nextEntry;
            try { localStorage.setItem('fair_value_params_map', JSON.stringify(map)); } catch {}

            const stockUpdates: any = {
                fairValueParams: nextEntry,
                ...(manualFv > 0 ? { fairValue: manualFv } : {}),
                ...(manualBuyPrice && manualBuyPrice > 0 ? { targetPrice: manualBuyPrice, targetPriceType: 'manual' } : { targetPriceType: 'manual' })
            };
            if (stockFromContext && stock) {
                updateStock(stock.id, stockUpdates);
            } else {
                setVirtualStock((prev: any) => ({ ...prev, ...stockUpdates }));
            }
        } else {
            const targetSmartParams =
                nextMode === 'quality'
                    ? smartAutoQuality
                    : nextMode === 'risk'
                        ? smartAutoRisk
                        : smartAutoConservative;

            const manualBackupToSave = mode === 'manual' ? {
                ...(existingBackup || activeParams || smartAutoConservative),
                ...(fairValue > 0 ? { manualFairValue: fairValue } : {}),
                ...(stock?.targetPrice ? { manualTargetPrice: stock.targetPrice } : {}),
                updatedAt: now
            } : existingBackup;

            const dcfNext = calculateDcfFairValue(targetSmartParams, effectivePrice);
            const newFv = parseFloat(dcfNext.fairValue.toFixed(2));
            const newBuyPrice = parseFloat(dcfNext.buyPrice.toFixed(2));

            const nextEntry = {
                ...targetSmartParams,
                ...(existingLocal.sellLimit !== undefined ? { sellLimit: existingLocal.sellLimit } : {}),
                ...((stock?.sellLimitType || stock?.fairValueParams?.sellLimitType || existingLocal.sellLimitType) ? { sellLimitType: stock?.sellLimitType || stock?.fairValueParams?.sellLimitType || existingLocal.sellLimitType } : {}),
                ...((stock?.fairValueParams?.manualSellLimit || existingLocal.manualSellLimit) ? { manualSellLimit: stock?.fairValueParams?.manualSellLimit || existingLocal.manualSellLimit } : {}),
                isCustom: false,
                valuationMode: nextMode,
                ...(manualBackupToSave ? { customBackup: manualBackupToSave } : {}),
                updatedAt: now
            };
            map[symKey] = nextEntry;
            try { localStorage.setItem('fair_value_params_map', JSON.stringify(map)); } catch {}

            const stockUpdates: any = {
                fairValueParams: nextEntry,
                targetPriceType: nextMode,
                ...(newFv > 0 ? { fairValue: newFv } : {}),
                ...(newBuyPrice > 0 ? { targetPrice: newBuyPrice } : {})
            };

            if (stockFromContext && stock) {
                updateStock(stock.id, stockUpdates);
            } else {
                setVirtualStock((prev: any) => ({ ...prev, ...stockUpdates }));
            }
        }
        setFvModeTick(t => t + 1);
    };

    const handleUpdatePosition = (posId: string, newShares: number, newAvgPrice?: number, newBuyDate?: string, newFxRate?: number, newPurchases?: any[], newBroker?: string) => {
        const updates: any = { shares: newShares };
        if (newAvgPrice !== undefined) updates.buyPriceAvg = newAvgPrice;
        if (newBuyDate !== undefined) updates.buyDate = newBuyDate;
        if (newFxRate !== undefined) updates.averageEntryFxRate = newFxRate;
        if (newPurchases !== undefined) updates.purchases = newPurchases;
        if (newBroker !== undefined) updates.broker = newBroker;
        updatePosition(posId, updates);
    };

    // Load data function (memoized for auto-refresh)
    // Use a Ref to always access the LATEST stock state in callbacks without recreating them
    const latestStockRef = useRef(stock);
    useEffect(() => {
        latestStockRef.current = stock;
    }, [stock]);

    // Load data function (memoized for auto-refresh)
    const loadData = useCallback(async () => {
        const currentStock = latestStockRef.current;
        if (!currentStock?.symbol || !currentStock?.id) {
            setChartData(null);
            return;
        }

        const { symbol, trailingPE, forwardPE, eps, dividendYield } = currentStock;

        setIsRefreshing(true);
        // console.log('[StockDetail] Fetching Yahoo Finance data for:', symbol, 'Range:', timeRange);

        let rangeToUse = (timeRange === 'BUY' && !hasOwnedPosition) ? '1Y' : timeRange;

        // Handle 'BUY' range (Seit Kauf)
        if (timeRange === 'BUY' && hasOwnedPosition) {
            const buyDate = parseBuyDate(buyDateRef);
            if (buyDate) {
                buyDate.setHours(0, 0, 0, 0);
                const now = new Date();
                const elapsedMs = Math.max(0, now.getTime() - buyDate.getTime());
                const elapsedDays = elapsedMs / (1000 * 60 * 60 * 24);

                let bufferDays = 28;
                if (elapsedDays < 14) {
                    bufferDays = 28;
                } else if (elapsedDays <= 180) {
                    bufferDays = Math.max(21, Math.round(elapsedDays * 0.4));
                } else {
                    bufferDays = Math.min(90, Math.max(45, Math.round(elapsedDays * 0.15)));
                }

                const bufferDate = new Date(buyDate);
                bufferDate.setDate(bufferDate.getDate() - bufferDays);

                const oneYearAgo = new Date();
                oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
                const threeYearsAgo = new Date();
                threeYearsAgo.setFullYear(threeYearsAgo.getFullYear() - 3);

                if (bufferDate > oneYearAgo) {
                    rangeToUse = '1Y'; // Daily data
                } else if (bufferDate > threeYearsAgo) {
                    rangeToUse = '3Y'; // Daily data (3 years)
                } else {
                    rangeToUse = '5Y'; // Weekly data
                }
            } else {
                rangeToUse = '5Y'; // Default fallback
            }
        }

        let response = await fetchStockHistory(
            symbol,
            rangeToUse,
            undefined,
            rangeToUse === '1D' && isUSStock ? { includePrePost: showPrePost } : undefined
        );

        // FALLBACK: If 1D data is empty (common for EU stocks before first Xetra candle), try 1W and slice to the last trading day only
        if ((!response.data || response.data.length === 0) && rangeToUse === '1D') {
            console.warn('[StockDetail] 1D data empty, trying fallback to last day of 1W for', symbol);
            const wResp = await fetchStockHistory(symbol, '1W');
            if (wResp.data && wResp.data.length > 0) {
                const lastPtDateStr = new Date(wResp.data[wResp.data.length - 1].date).toDateString();
                const singleDayPoints = wResp.data.filter(p => new Date(p.date).toDateString() === lastPtDateStr);
                const priorDayPoints = wResp.data.filter(p => new Date(p.date).toDateString() !== lastPtDateStr);
                const priorDayClose = priorDayPoints.length > 0 ? priorDayPoints[priorDayPoints.length - 1].value : wResp.previousClose;
                response = {
                    ...wResp,
                    data: singleDayPoints.length > 0 ? singleDayPoints : wResp.data,
                    open: singleDayPoints.length > 0 ? singleDayPoints[0].value : wResp.open,
                    previousClose: priorDayClose
                };
            } else {
                response = wResp;
            }
        }

        // Filter for 'BUY' range (Seit Kauf)
        // Include context buffer before buy date so buy date is well visible and not cut off
        if (timeRange === 'BUY' && buyDateRef && response.data && response.data.length > 0) {
            try {
                const buyDate = parseBuyDate(buyDateRef);
                if (buyDate) {
                    buyDate.setHours(0, 0, 0, 0);
                    const now = new Date();
                    const elapsedMs = Math.max(0, now.getTime() - buyDate.getTime());
                    const elapsedDays = elapsedMs / (1000 * 60 * 60 * 24);

                    let bufferDays = 28;
                    if (elapsedDays < 14) {
                        bufferDays = 28;
                    } else if (elapsedDays <= 180) {
                        bufferDays = Math.max(21, Math.round(elapsedDays * 0.4));
                    } else {
                        bufferDays = Math.min(90, Math.max(45, Math.round(elapsedDays * 0.15)));
                    }

                    const bufferDate = new Date(buyDate);
                    bufferDate.setDate(bufferDate.getDate() - bufferDays);

                    const filteredData = response.data.filter(point => {
                        const pointDate = new Date(point.date);
                        return pointDate >= bufferDate;
                    });

                    if (filteredData.length > 0) {
                        console.log(`[StockDetail] Filtering BUY range with ${bufferDays}d buffer: ${filteredData.length} points from ${bufferDate.toISOString()}`);
                        response.data = filteredData;
                    } else {
                        console.warn('[StockDetail] BUY range filter resulted in empty data, showing full history.');
                    }
                }
            } catch (e) {
                console.error('[StockDetail] Error filtering BUY range:', e);
            }
        }



        let chartRegDate: Date | undefined;

        if (response.error) {
            console.warn('[StockDetail] Error from Yahoo:', response.error);
            setChartData(null);
        } else {
            // Price is already normalized by fetchStockHistory (v3.12.72)
            setChartData(response.data);

            // Sync regular market price & Open & PreviousClose from 1D Chart (never overwrite with Pre/Post price)
            if (rangeToUse === '1D' && response.data && response.data.length > 0) {
                const lastRegularPoint = [...response.data].reverse().find(p => p.session === 'regular')
                    || (!showPrePost ? response.data[response.data.length - 1] : undefined);
                const regPrice = response.regularMarketPrice ?? lastRegularPoint?.value;
                const candDate = response.regularMarketTime || (lastRegularPoint ? new Date(lastRegularPoint.date) : undefined);
                if (candDate && !isNaN(candDate.getTime())) {
                    chartRegDate = candDate;
                    setQuoteDate(candDate);
                }
                const regDateStr = chartRegDate?.toISOString();
                if (regPrice && regPrice > 0) {
                    if (stockFromContext) {
                        updateStockPrice(currentStock.id, regPrice, undefined, regDateStr, true);
                    } else if (!currentStock.currentPrice || Math.abs(currentStock.currentPrice - regPrice) > 0.001) {
                        setVirtualStock((prev: any) => ({ ...prev, currentPrice: regPrice, ...(regDateStr ? { lastQuoteDate: regDateStr } : {}) }));
                    }
                }

                const chartUpdates: any = {};
                const derivedOpen = (response as any).open || response.data[0].value;
                if (derivedOpen && Math.abs((currentStock.open || 0) - derivedOpen) > 0.001) {
                    chartUpdates.open = derivedOpen;
                }
                if (response.previousClose && Math.abs((currentStock.previousClose || 0) - response.previousClose) > 0.001) {
                    chartUpdates.previousClose = response.previousClose;
                }
                if (Object.keys(chartUpdates).length > 0) {
                    if (latestStockRef.current?.id?.toLowerCase() !== currentStock.id.toLowerCase()) return;
                    if (stockFromContext) {
                        updateStock(currentStock.id, chartUpdates);
                    } else {
                        setVirtualStock((prev: any) =>
                            prev && prev.id?.toLowerCase() === currentStock.id.toLowerCase()
                                ? { ...prev, ...chartUpdates }
                                : prev
                        );
                    }
                }
            }
        }

        // Parallel: Fetch latest Quote (METADATA ONLY)
        // STRICT: Price is handled by Chart Sync (useEffect). Quote is only for PE/EPS/Yield.
        if (timeRange !== 'BUY') {
            const quoteResponse = await fetchStockQuote(symbol);
            if (quoteResponse.price) {
                if (quoteResponse.marketTime && !isNaN(quoteResponse.marketTime.getTime())) {
                    if (!chartRegDate || quoteResponse.marketTime.getTime() >= chartRegDate.getTime()) {
                        setQuoteDate(quoteResponse.marketTime);
                    }
                }

                // Removed: Logic that updated price from Quote or merged Chart/Quote.
                // Principle: "Chart has the truth for current price."

                const updates: any = {};
                let hasUpdates = false;

                if (quoteResponse.open !== undefined && quoteResponse.open !== null && rangeToUse !== '1D' && Math.abs((currentStock.open || 0) - quoteResponse.open) > 0.01) {
                    updates.open = quoteResponse.open;
                    hasUpdates = true;
                }
                if (quoteResponse.previousClose !== undefined && quoteResponse.previousClose !== null && Math.abs((currentStock.previousClose || 0) - quoteResponse.previousClose) > 0.01) {
                    updates.previousClose = quoteResponse.previousClose;
                    hasUpdates = true;
                }
                if (quoteResponse.trailingPE !== undefined && quoteResponse.trailingPE !== null && Math.abs((trailingPE || 0) - quoteResponse.trailingPE) > 0.01) {
                    updates.trailingPE = quoteResponse.trailingPE;
                    hasUpdates = true;
                }
                if (quoteResponse.forwardPE !== undefined && quoteResponse.forwardPE !== null && Math.abs((forwardPE || 0) - quoteResponse.forwardPE) > 0.01) {
                    updates.forwardPE = quoteResponse.forwardPE;
                    hasUpdates = true;
                }
                if (quoteResponse.eps !== undefined && quoteResponse.eps !== null && Math.abs((eps || 0) - quoteResponse.eps) > 0.001) {
                    updates.eps = quoteResponse.eps;
                    hasUpdates = true;
                }
                if (quoteResponse.dividendYield !== undefined && quoteResponse.dividendYield !== null && Math.abs((dividendYield || 0) - quoteResponse.dividendYield) > 0.01) {
                    updates.dividendYield = quoteResponse.dividendYield;
                    hasUpdates = true;
                }
                if (quoteResponse.sectorWeights !== undefined && quoteResponse.sectorWeights !== null) {
                    updates.sectorWeights = quoteResponse.sectorWeights;
                    hasUpdates = true;
                }
                if (quoteResponse.countryWeights !== undefined && quoteResponse.countryWeights !== null) {
                    updates.countryWeights = quoteResponse.countryWeights;
                    hasUpdates = true;
                }

                if (quoteResponse.sector && (!currentStock.sector || currentStock.sector === 'Simuliert')) {
                    updates.sector = quoteResponse.sector;
                    hasUpdates = true;
                }
                
                if (quoteResponse.kcv !== undefined && quoteResponse.kcv !== null && Math.abs((stockFromContext?.kcv || virtualStock?.kcv || 0) - quoteResponse.kcv) > 0.01) {
                    updates.kcv = quoteResponse.kcv;
                    hasUpdates = true;
                }

                // Chart-Marken (GD50, GD200, 52W-Hoch/Tief) für Unterstützungs- & Kaufzonen synchronisieren
                const techKeys = ['fiftyDayAverage', 'twoHundredDayAverage', 'fiftyTwoWeekHigh', 'fiftyTwoWeekLow'] as const;
                for (const key of techKeys) {
                    const nv = (quoteResponse as any)[key];
                    if (typeof nv === 'number' && nv > 0 && Math.abs(((currentStock as any)[key] || 0) - nv) > 0.01) {
                        updates[key] = nv;
                        hasUpdates = true;
                    }
                }

                if (quoteResponse.earningsDate && quoteResponse.earningsDate !== currentStock.earningsDate) {
                    updates.earningsDate = quoteResponse.earningsDate;
                    hasUpdates = true;
                }

                // Pre-Market / After-Hours Indikation (immer synchronisieren, auch zum Zuruecksetzen)
                const extKeys = ['marketState', 'preMarketPrice', 'preMarketChangePercent', 'postMarketPrice', 'postMarketChangePercent', 'preMarketTime', 'postMarketTime'] as const;
                for (const key of extKeys) {
                    const nv = (quoteResponse as any)[key] ?? undefined;
                    if (nv !== ((currentStock as any)[key] ?? undefined)) {
                        updates[key] = nv;
                        hasUpdates = true;
                    }
                }

                if (hasUpdates) {
                    if (latestStockRef.current?.id?.toLowerCase() !== currentStock.id.toLowerCase()) return;
                    if (stockFromContext) {
                        updateStock(currentStock.id, updates);
                    } else {
                        setVirtualStock((prev: any) =>
                            prev && prev.id?.toLowerCase() === currentStock.id.toLowerCase()
                                ? { ...prev, ...updates }
                                : prev
                        );
                    }
                }
            }
        }
        setIsRefreshing(false);
        setLastUpdate(new Date());
    }, [timeRange, id, position?.buyDate, isUSStock ? showPrePost : false]); // STABLE: only depend on id string, not stock object

    // Initial load
    useEffect(() => {
        loadData();
    }, [loadData]);

    // Auto-refresh every 5 minutes during trading hours (09:00-22:00)
    useAutoRefresh({
        onRefresh: loadData,
        enabled: !!stock
    });

    // Initialize notes
    useEffect(() => {
        if (stock) {
            setNotes(stock.notes || '');
        }
    }, [stock]);

    // Keep regular session close/price synced safely when regular-only chartData updates
    useEffect(() => {
        if (timeRange === '1D' && !showPrePost && chartData && chartData.length > 0 && stock) {
            const lastRegularPoint = [...chartData].reverse().find(p => !p.session || p.session === 'regular');
            if (lastRegularPoint && lastRegularPoint.value) {
                const ptTime = new Date(lastRegularPoint.date).getTime();
                const existingTime = stock.lastQuoteDate ? new Date(stock.lastQuoteDate).getTime() : 0;
                if (!isNaN(ptTime) && ptTime >= existingTime) {
                    if (stockFromContext) {
                        updateStockPrice(stock.id, lastRegularPoint.value, undefined, lastRegularPoint.date, true);
                    } else if (!virtualStock?.currentPrice || Math.abs(virtualStock.currentPrice - lastRegularPoint.value) > 0.001) {
                        setVirtualStock((prev: any) => ({ ...prev, currentPrice: lastRegularPoint.value }));
                    }
                }
            }
        }
    }, [chartData, timeRange, showPrePost, id, !!stockFromContext]); // STABLE: only depend on id and flag

    if (!stock) return <div className="p-8">Aktie nicht gefunden.</div>;

    const handleSaveNotes = async () => {
        setIsSaving(true);
        // Simulate small delay for UI feedback
        await new Promise(r => setTimeout(r, 500));
        updateStock(stock.id, { notes });
        setIsSaving(false);
    };

    // Helper for KGV/KCV Coloring
    let calculatedKgv = stock.trailingPE || stock.forwardPE || null;
    if (!calculatedKgv && stock.eps && stock.eps > 0 && stock.currentPrice) {
        calculatedKgv = stock.currentPrice / stock.eps;
    }

    const isStockMarketOpen = estimateMarketState(stock.symbol, stock.currency) === 'REGULAR';
    const quoteTimestamp = stock.lastQuoteDate ? new Date(stock.lastQuoteDate).getTime() : 0;
    const effectiveStockDate = (!isStockMarketOpen && quoteTimestamp > 0) ? new Date(quoteTimestamp) : new Date();
    const stockDateStr = effectiveStockDate.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: '2-digit' });

    const handleBackNavigation = () => {
        if (returnToCompare?.url) {
            try {
                if (id) sessionStorage.removeItem(`portfolio_compare_return_${id.toUpperCase()}`);
            } catch {
                // ignore
            }
            navigate(returnToCompare.url, { replace: true });
            return;
        }
        const from = searchParams.get('from');
        if (from === 'radar') {
            const returnTo = searchParams.get('returnTo') || '/calculator';
            const mode: 'buy' | 'sell' = searchParams.get('radarMode') === 'sell' ? 'sell' : 'buy';
            const sourceFilter = searchParams.get('radarSource') || (mode === 'sell' ? 'portfolio_all' : 'all');
            const category = (searchParams.get('radarCategory') as RadarCategory) || 'all_assets';
            const highlightSymbol = stock?.symbol || searchParams.get('radarHighlight') || undefined;
            navigate(buildRadarReturnUrl(returnTo, { mode, sourceFilter, category, highlightSymbol }));
        } else if (from === 'performance') {
            navigate('/?openPerformance=true');
        } else if (from === 'portfolio-performance') {
            navigate('/portfolio?openPerformance=true');
        } else if (from === 'stock-performance') {
            const returnTo = searchParams.get('returnTo');
            if (returnTo && returnTo.startsWith('/stock/')) {
                const sep = returnTo.includes('?') ? '&' : '?';
                navigate(`${returnTo}${sep}openPerformance=true`);
            } else {
                navigate('/?openPerformance=true');
            }
        } else if (from === 'market-overview-performance') {
            const tab = searchParams.get('tab') || sessionStorage.getItem('portfolio_market_overview_tab');
            const params = new URLSearchParams();
            if (tab && tab !== 'all') params.set('tab', tab);
            params.set('openPerformance', 'true');
            navigate(`/market-overview?${params.toString()}`);
        } else if (from === 'watchlist-performance') {
            navigate('/watchlist?openPerformance=true');
        } else if (from === 'orderbook') {
            navigate('/calculator?orderbook=true');
        } else if (from === 'watchlist') {
            navigate('/watchlist');
        } else if (from === 'portfolio') {
            navigate('/portfolio');
        } else if (from === 'dividends') {
            navigate('/dividends');
        } else if (from === 'exchange-rates') {
            navigate('/exchange-rates');
        } else if (from === 'dashboard') {
            navigate('/');
        } else if (from === 'market-overview') {
            const tab = searchParams.get('tab') || sessionStorage.getItem('portfolio_market_overview_tab');
            navigate(tab && tab !== 'all' ? `/market-overview?tab=${encodeURIComponent(tab)}` : '/market-overview');
        } else if (window.history.state && typeof window.history.state.idx === 'number' && window.history.state.idx > 0) {
            navigate(-1);
        } else {
            navigate('/');
        }
    };

    const backButtonTitle =
        searchParams.get('from') === 'radar'
            ? (searchParams.get('radarMode') === 'sell' ? 'Zurück zum Verkaufs-Radar' : 'Zurück zum Kauf-Radar')
            : searchParams.get('from') === 'performance' || searchParams.get('from') === 'portfolio-performance' || searchParams.get('from') === 'stock-performance' || searchParams.get('from') === 'market-overview-performance'
                ? 'Zurück zu Performance Details'
                : searchParams.get('from') === 'watchlist-performance'
                    ? 'Zurück zur Watchlist Performance'
                    : searchParams.get('from') === 'orderbook'
                        ? 'Zurück zum Auftragsbuch'
                        : searchParams.get('from') === 'dashboard'
                            ? 'Zurück zur Übersicht'
                            : searchParams.get('from') === 'market-overview'
                                ? 'Zurück zur Marktübersicht'
                                : searchParams.get('from') === 'portfolio'
                                    ? 'Zurück zu Positionen'
                                    : searchParams.get('from') === 'watchlist'
                                        ? 'Zurück zur Watchlist'
                                        : searchParams.get('from') === 'dividends'
                                            ? 'Zurück zu Dividenden'
                                            : searchParams.get('from') === 'exchange-rates'
                                                ? 'Zurück zum Finanz Rechner'
                                                : 'Zurück';

    return (
        <div className="stock-detail-page p-2 md:px-0.5 md:py-2 space-y-4 md:space-y-6 duration-500 pb-16 landscape:pb-10 pl-[max(env(safe-area-inset-left,0px),0.5rem)] pr-[max(env(safe-area-inset-right,0px),0.5rem)] xl:pl-0 xl:pr-0">
            {/* Sticky Header on Desktop and Mobile */}
            <div className="stock-detail-sticky-header sticky top-0 -mx-2 md:-mx-3.5 xl:mx-0 px-3 py-1.5 sm:pt-[20px] sm:pb-2.5 lg:py-2 xl:py-1.5 md:px-4 lg:min-h-[88px] xl:min-h-[92px] lg:flex lg:flex-col lg:justify-center z-50 bg-background border-b border-border shadow-md transition-all -mt-2 mb-0 pl-[max(env(safe-area-inset-left,0px),0.75rem)] pr-[max(env(safe-area-inset-right,0px),0.75rem)] md:pl-4 md:pr-4">
                {/* Desktop & iPad Landscape: einheitlicher 48x48 Zurück-Button (exakt gleich gross wie Hamburger & Aktien-Logo) */}
                <LandscapeBackButton
                    onClick={handleBackNavigation}
                    title={backButtonTitle}
                    className="hidden lg:flex absolute lg:left-[72px] xl:left-6 lg:top-[20px] xl:top-[22px] z-10"
                />
                <div className="stock-detail-top-actions flex lg:hidden items-center justify-between gap-1.5 sm:gap-2 mb-2 landscape:mb-1 pl-12 sm:pl-[56px] w-full overflow-hidden">
                    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        <button
                            onClick={handleBackNavigation}
                            className="lg:hidden h-7 w-7 sm:size-12 [@media(max-height:500px)]:size-7 inline-flex items-center justify-center leading-none rounded-lg sm:rounded-xl [@media(max-height:500px)]:rounded-lg bg-secondary/90 hover:bg-secondary text-foreground border border-foreground/40 hover:border-foreground/75 shadow-sm p-0 transition-all group active:scale-95 shrink-0 cursor-pointer"
                            title={backButtonTitle}
                            aria-label="Zurück"
                        >
                            <ArrowLeft className="size-3.5 sm:size-6 [@media(max-height:500px)]:size-3.5 transition-transform group-hover:-translate-x-0.5" />
                        </button>
                    </div>

                    {/* Right group */}
                    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">

                        <DelayedDataBadge
                            quoteDate={quoteDate || (stock.lastQuoteDate ? new Date(stock.lastQuoteDate) : null)}
                            lastDataDate={chartData && chartData.length > 0 ? new Date(chartData[chartData.length - 1].date) : null}
                            isMarketOpen={isStockMarketOpen}
                        />
                        <button
                            onClick={loadData}
                            disabled={isRefreshing}
                            className={cn(
                                "h-7 inline-flex items-center gap-1.5 px-2 sm:px-2.5 rounded-lg border text-xs font-semibold leading-none py-0 transition-all shadow-sm",
                                "bg-blue-600 text-white border-blue-700 hover:bg-blue-700 hover:border-blue-800",
                                "active:scale-95 shrink-0 cursor-pointer",
                                isRefreshing && "opacity-50 cursor-not-allowed"
                            )}
                            title={lastUpdate ? `Zuletzt aktualisiert: Vor ${minutesAgo} Min (${lastUpdate.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })} Uhr). Klick zum Aktualisieren.` : 'Kursdaten aktualisieren'}
                        >
                            <RefreshCw className={cn("size-3.5 shrink-0", isRefreshing && "animate-spin")} />
                            <span className="whitespace-nowrap font-bold">
                                {isRefreshing ? 'Laden...' : lastUpdate ? `${minutesAgo} Min` : 'Laden'}
                            </span>
                        </button>
                    </div>
                </div>

                <div className="flex flex-col md:grid md:grid-cols-[1fr_auto_1fr] md:items-center gap-2 md:gap-4 pl-0">
                    {/* Left: Stock Info */}
                    <div className="flex items-center gap-2.5 md:gap-3 min-w-0 lg:pl-[116px] xl:pl-[68px]">
                        <div
                            className={cn(
                                "stock-detail-logo-wrap bg-card rounded-xl shrink-0 flex items-center justify-center",
                                positions.find(p => p.stockId === stock.id) && "cursor-pointer hover:scale-105 transition-transform"
                            )}
                            onClick={() => {
                                if (positions.find(p => p.stockId === stock.id)) {
                                    navigate('/portfolio');
                                }
                            }}
                            title={positions.find(p => p.stockId === stock.id) ? "Zurück zum Portfolio" : undefined}
                        >
                            <Logo
                                url={stock.logoUrl}
                                alt={stock.name}
                                size="size-10 sm:size-12 [@media(max-height:520px)]:size-8"
                                fallback={
                                    <span className="text-base md:text-lg [@media(max-height:520px)]:text-sm">{stock.symbol.slice(0, 2)}</span>
                                }
                                className="text-lg"
                            />
                        </div>
                        <div className="min-w-0 flex-1">
                            <div className="flex items-center flex-wrap gap-1.5 md:gap-2">
                                <h1 className="text-base md:text-xl [@media(max-height:520px)]:text-sm font-bold tracking-tight text-foreground leading-tight">
                                    <StockName name={stock.name} />
                                </h1>
                                {(() => {
                                    const calculatedState = estimateMarketState(stock.symbol, stock.currency);
                                    const isMarketOpen = calculatedState === 'REGULAR';
                                    const displayLabel = calculatedState;

                                    return isMarketOpen ? (
                                        <div className="size-2 md:size-2.5 rounded-full bg-green-500 animate-pulse shadow-[0_0_8px_rgba(34,197,94,0.5)] cursor-help border border-background shrink-0" title={`Markt geöffnet (${displayLabel})`} />
                                    ) : (
                                        <div className="size-2 md:size-2.5 rounded-full bg-red-500 cursor-help border border-background shrink-0" title={`Markt geschlossen (${displayLabel})`} />
                                    );
                                })()}
                                <div className="flex items-center gap-1 ml-auto sm:ml-0">
                                    <button
                                        onClick={() => {
                                            const returnTo = `${location.pathname}${location.search}`;
                                            navigate(`/calculator?stock=${encodeURIComponent(String(stock.id))}&mode=buy&from=stock&returnTo=${encodeURIComponent(returnTo)}`);
                                        }}
                                        className="p-1 md:p-1.5 landscape:p-1 text-blue-500 dark:text-blue-400 hover:text-blue-400 hover:bg-blue-500/15 rounded-lg transition-colors cursor-pointer"
                                        title="Kauf / Verkauf öffnen"
                                    >
                                        <Calculator className="size-3.5 md:size-4" />
                                    </button>
                                    <button
                                        onClick={() => navigateToEditSection('stammdaten')}
                                        className="p-1 md:p-1.5 landscape:p-1 text-foreground dark:text-white hover:bg-muted dark:hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
                                        title="Daten bearbeiten"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-pencil"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /><path d="m15 5 4 4" /></svg>
                                    </button>

                                    {/* Watchlist Button */}
                                    <button
                                        onClick={() => setIsWatchlistModalOpen(true)}
                                        className="p-1 md:p-1.5 landscape:p-1 text-yellow-500 dark:text-yellow-400 hover:text-yellow-400 hover:bg-yellow-500/15 rounded-lg transition-colors cursor-pointer"
                                        title="Zu Watchlist hinzufügen"
                                    >
                                        {watchlists.some(wl => wl.stockIds.includes(stock.id)) ? (
                                            <div className="relative">
                                                <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-star"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>
                                            </div>
                                        ) : (
                                            <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-star"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>
                                        )}
                                    </button>
                                </div>
                            </div>
                            <div className="flex items-center gap-2 text-muted-foreground mt-0.5 landscape:mt-0 text-xs md:text-sm">
                                <span className="font-bold text-foreground">{stock.symbol}</span>
                                {stock.sector && stock.sector !== 'Simuliert' && (
                                    <>
                                        <span>•</span>
                                        <span className="truncate max-w-[120px] sm:max-w-none">{translateSector(stock.sector)}</span>
                                    </>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Center: Prominenter Kurs (Mittig) + kompakte Performance-Zeile exakt zentriert darunter */}
                    <div className="flex flex-col items-center justify-center text-center py-0.5 sm:py-0 px-2 sm:px-4 shrink-0">
                        {(() => {
                            const position = positions.find(p => p.stockId === stock.id);

                            let referencePrice = stock.previousClose;
                            if (timeRange === 'BUY' && position?.buyPriceAvg && position.buyPriceAvg > 0) {
                                referencePrice = position.buyPriceAvg;
                            } else if (timeRange !== '1D' && chartData && chartData.length > 0) {
                                referencePrice = chartData[0].value;
                            } else if (timeRange === '1D') {
                                referencePrice = stock.previousClose || (chartData && chartData.length > 0 ? chartData[0].value : stock.currentPrice);
                            } else if (chartData && chartData.length > 0) {
                                referencePrice = chartData[0].value;
                            }

                            // Determine if we have performance data
                            const hasPerf = (timeRange === '1D' && referencePrice && referencePrice > 0) ||
                                            (timeRange === 'BUY' && position?.buyPriceAvg && position.buyPriceAvg > 0) ||
                                            (chartData && chartData.length > 0 && referencePrice && referencePrice > 0);

                            // Für Mehrtages-Zeiträume (1W..10J) exakt denselben Endkurs wie im Chart verwenden,
                            // damit Header-Performance, Chart-Performance und Vergleichs-Legende immer 100 % übereinstimmen.
                            const effectiveEndPrice = (timeRange !== '1D' && timeRange !== 'BUY' && chartData && chartData.length > 0)
                                ? chartData[chartData.length - 1].value
                                : stock.currentPrice;

                            const diffPerShare = (hasPerf && referencePrice) ? (effectiveEndPrice - referencePrice) : 0;
                            const percentChange = (hasPerf && referencePrice && referencePrice > 0) ? (diffPerShare / referencePrice) * 100 : 0;

                            const isBuyView = timeRange === 'BUY' && position && position.shares > 0;

                            let origDiffStr = '';
                            let isPositive = diffPerShare >= 0;

                            if (hasPerf) {
                                if (isBuyView) {
                                    // Seit Kauf: Calculated strictly on total portfolio holding (matches Positionen table)
                                    const totalDiff = diffPerShare * position.shares;
                                    isPositive = totalDiff >= 0;
                                    origDiffStr = (totalDiff > 0 ? '+' : '') + formatCurrency(totalDiff, stock.currency, false);
                                } else {
                                    // Standard timeframes (1D, 1W, 1M, 3M, 6M, 1Y, 5Y):
                                    // Per-share price performance of the stock (NOT multiplied by shares, native currency only)
                                    isPositive = diffPerShare >= 0;
                                    origDiffStr = (diffPerShare > 0 ? '+' : '') + formatCurrency(diffPerShare, stock.currency, false);
                                }
                            }

                            const isStockMarketOpen = estimateMarketState(stock.symbol, stock.currency) === 'REGULAR';
                            const quoteTimestamp = stock.lastQuoteDate ? new Date(stock.lastQuoteDate).getTime() : 0;
                            const effectiveStockDate = (!isStockMarketOpen && quoteTimestamp > 0) ? new Date(quoteTimestamp) : new Date();
                            const stockDateStr = effectiveStockDate.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: '2-digit' });

                            const effectiveRange = (timeRange === 'BUY' && !hasOwnedPosition) ? '1Y' : timeRange;
                            const rangeFormatted = effectiveRange === '1Y' ? '1J' : effectiveRange === '3Y' ? '3J' : effectiveRange === '5Y' ? '5J' : effectiveRange === '10Y' ? '10J' : effectiveRange;
                            const perfLabel = effectiveRange === 'BUY'
                                ? 'Performance Seit Kauf'
                                : effectiveRange === '1D'
                                    ? 'Tages Performance'
                                    : `Performance ${rangeFormatted}`;

                            return (
                                <div className="flex flex-col items-center justify-center text-center max-w-full">
                                    {/* Row 1: Kurs & Datum gemeinsam im normalen Fluss zentriert (exakte Grundlinie) */}
                                    <div className="inline-flex items-baseline justify-center gap-2 sm:gap-2.5">
                                        <span className="stock-detail-price-main text-xl sm:text-2xl lg:text-[28px] xl:text-[32px] font-black tracking-tight tabular-nums leading-none text-foreground whitespace-nowrap drop-shadow-sm">
                                            {formatCurrency(stock.currentPrice, stock.currency, false)}
                                        </span>
                                        <span className="text-xs sm:text-sm font-semibold text-muted-foreground tabular-nums whitespace-nowrap leading-none">
                                            {stockDateStr}
                                        </span>
                                    </div>

                                    {/* Row 2: Performance Label & Werte exakt auf derselben Mittelachse darunter */}
                                    {hasPerf && (
                                        <div className="inline-flex flex-wrap items-baseline justify-center gap-x-2 gap-y-0.5 mt-1">
                                            <span className="stock-detail-perf-meta text-xs text-muted-foreground font-medium whitespace-nowrap leading-none">
                                                {perfLabel}
                                            </span>
                                            <div className={cn(
                                                "stock-detail-perf-values text-sm sm:text-base font-bold inline-flex items-baseline justify-center gap-2 tabular-nums whitespace-nowrap leading-none",
                                                isPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                            )}>
                                                <span>{isPositive ? '+' : ''}{percentChange.toFixed(2)} %</span>
                                                <span>{origDiffStr}</span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })()}
                    </div>

                    {/* Right slot on desktop & iPad landscape: hält den Kurs exakt zentriert und zeigt Live-Kurs / Aktualisieren */}
                    <div className="hidden md:flex flex-col items-end justify-center gap-1.5 min-w-0">
                        <div className="hidden lg:flex items-center justify-end gap-1.5 sm:gap-2 shrink-0">
                            <DelayedDataBadge
                                quoteDate={quoteDate || (stock.lastQuoteDate ? new Date(stock.lastQuoteDate) : null)}
                                lastDataDate={chartData && chartData.length > 0 ? new Date(chartData[chartData.length - 1].date) : null}
                                isMarketOpen={isStockMarketOpen}
                            />
                            <button
                                onClick={loadData}
                                disabled={isRefreshing}
                                className={cn(
                                    "h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg border text-xs font-semibold leading-none py-0 transition-all shadow-sm",
                                    "bg-blue-600 text-white border-blue-700 hover:bg-blue-700 hover:border-blue-800",
                                    "active:scale-95 shrink-0 cursor-pointer",
                                    isRefreshing && "opacity-50 cursor-not-allowed"
                                )}
                                title={lastUpdate ? `Zuletzt aktualisiert: Vor ${minutesAgo} Min · ${lastUpdate.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })} Uhr · Klick zum Aktualisieren` : 'Kursdaten aktualisieren'}
                            >
                                <RefreshCw className={cn("size-3.5 shrink-0", isRefreshing && "animate-spin")} />
                                <span className="whitespace-nowrap font-bold">
                                    {isRefreshing ? 'Laden...' : lastUpdate ? `${minutesAgo} Min` : 'Laden'}
                                </span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            {/* Price Chart (Kursverlauf) - Über ganze Breite */}
            <div className="stock-detail-chart-card !mt-2 bg-card dark:bg-[#080d1a] border border-border dark:border-slate-800/90 rounded-xl px-1.5 md:px-2.5 pt-2 pb-1.5 landscape:py-1.5 shadow-sm min-h-[340px] landscape:min-h-0 h-auto flex flex-col w-full mb-4 overflow-hidden isolate relative z-0">
                <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 mb-1.5 shrink-0">
                    {/* Left: Title + inline Performance & Data Source */}
                    <div className="flex items-center gap-2 min-w-0">
                        <TrendingUp className="size-4 sm:size-5 text-blue-500 shrink-0" />
                        <h3 className="font-bold text-base sm:text-lg leading-none whitespace-nowrap"><span className="md:hidden">Kurs</span><span className="hidden md:inline">Kursverlauf</span></h3>
                        <InfoHelp title="Kursverlauf & Live-Daten Spickzettel" items={[
                            { term: "Spickzettel • Wann kommen welche Live-Daten rein?", text: "1. Ab 00:00 Uhr: US-Futures (Nasdaq, S&P 500), Rohstoffe (Gold, Öl), Währungen & Asien (sofort).\n2. Ab 08:15 Uhr: Erste Früh-Indikation aus Frankfurt / Tradegate (*.F, da Handel ab 08:00 Uhr + 15 Min. Verzögerung).\n3. Ab 09:15 / 09:16 Uhr • Schweiz (SIX), Xetra (*.DE), London (*.L) & Paris (*.PA) (09:00 Uhr + 15 Min. Verzögerung).\n4. Ab 10:00 Uhr: Offizielle US Vorbörse (Pre-Market) ohne Verzögerung in Echtzeit!\n5. Ab 15:30 Uhr: Wall Street (New York) ohne Verzögerung in Echtzeit!" },
                            { term: "Faustregel ab 10:00 Uhr • Gelbe US Vorbörse vs. Blaue Europa-Pille", text: "**• Gelbe Pille (US Vorbörse) ist BESSER als Blaue Pille (Europa):** Die Amerikaner kaufen den Rücksetzer auf ➔ Der Euro-Kurs zieht ab ca. 10:20 Uhr nach oben!\n\n**• Gelbe Pille (US Vorbörse) ist SCHLECHTER als Blaue Pille (Europa):** Die Amerikaner drücken den Kurs weiter runter ➔ Vorsicht, mit Nachkäufen geduldig bis 15:30 / 16:00 Uhr warten!" },
                            { term: "Tradegate für US-Aktien nutzen • Die 3 konkreten Vorteile", text: "Europa handelt von 08:00 bis 15:30 Uhr MEZ – während Amerika noch schläft. Du hast 7,5 Stunden Zeitvorsprung:\n\n**• Vorteil 1 – Kauflimits vor 15:30 Uhr anpassen (Fehlkäufe verhindern):**\nFällt der Kurs morgens an Tradegate oder in der US Vorbörse (z. B. NVIDIA -1.77%), kannst du ein bestehendes US-Kauflimit (z. B. 162 USD) vor US-Start in aller Ruhe stornieren oder tiefer setzen (z. B. 159 USD). Du kaufst um 15:30 Uhr nicht ins fallende Messer, sondern sparst bares Geld.\n\n**• Vorteil 2 – Verkaufslimits anheben (Höhere Gewinne mitnehmen):**\nSteigt die Aktie morgens an Tradegate kräftig (z. B. General Mills +1.22% auf 34.74 USD statt Schlusskurs 34.32 USD), eröffnet die Wall Street um 15:30 Uhr mit hoher Wahrscheinlichkeit ebenfalls höher (Gap Up). Du kannst dein Verkaufslimit vor 15:30 Uhr rechtzeitig heraufsetzen, statt zu früh und zu billig abgefischt zu werden.\n\n**• Vorteil 3 – Den 15:30-Uhr-Dip gezielt abfischen (Günstig einsteigen):**\nIn den ersten 15–30 Minuten nach US-Eröffnung (15:30 bis 16:00 Uhr) kommt es durch riesige computergesteuerte Orders oft zu extremen Übertreibungen. Da du den fairen Preis aus Europa und der US Vorbörse bereits kennst, kannst du Abfisch-Limits knapp unter das Vormittagsniveau platzieren und kurze Panik-Dips günstig einsammeln." },
                            { term: "Börsenkette vor 09:00 Uhr (Asien & Rohstoffe)", text: "• Asien (Tokio, Hongkong, Taiwan): Fällt dort Taiwan (Chip-Hersteller TSMC) stark, ist das ein klares Frühwarnsignal für Tech-Werte (NVIDIA, Alphabet).\n• Rohstoffe: Öl grün = Rückenwind für Energie-Aktien (TotalEnergies). Kupfer/Silber rot = Druck auf Minenwerte (Rio Tinto)." },
                            { term: "Warum 15 Minuten Verzögerung in Europa?", text: "Europäische Börsen (Zürich, Xetra, London, Paris) öffnen um 09:00 Uhr MEZ, liefern kostenlose Kurse an Yahoo Finance aber gesetzlich/lizenzrechtlich mit 15 Minuten Verzögerung aus. Deshalb springt der erste 09:00-Uhr-Kurs immer um 09:15 / 09:16 Uhr auf Live um." },
                            { term: "Zeiträume (1D bis 5J)", text: "Wählt die Zeitspanne des Charts. 1D ist der heutige Handelstag, 1W eine Woche, 1M ein Monat, 3M und 6M drei und sechs Monate, 1J, 3J und 5J ein, drei und fünf Jahre." },
                            { term: "Seit Kauf", text: "Zeigt den Verlauf ab etwa deinem Kaufdatum (mit kurzem Vorlauf). Nur bei Titeln im eigenen Bestand anklickbar." },
                            { term: "Performance", text: "Veränderung im gewählten Zeitraum in Prozent und als Betrag. Bei 1D wird gegen den Schlusskurs des Vortages gerechnet." },
                            { term: "H und T", text: "Höchster (H) und tiefster (T) Kurs im gewählten Zeitraum." },
                            { term: "CHF", text: "Rechnet die Kurse in Schweizer Franken um. Der Schalter erscheint nur bei Aktien in Fremdwährung." },
                            { term: "Messen", text: "Messmodus: Klicke zwei Punkte im Chart an oder wähle Hoch (H) oder Tief (T). Die App zeigt dann die Veränderung dazwischen. Mit dem Pfeil kannst du Start und Ziel vertauschen." },
                            { term: "Hinweis zur Datenaktualität", text: "Das Schild oben rechts im Chart zeigt, wie aktuell die Daten sind: Live-Kurs, Verzögerte Daten (die Börse liefert den Kurs mit Verspätung) oder Schlusskurs mit Datum und Uhrzeit, wenn die Börse geschlossen ist." }
                        ]} />
                        <span className="hidden lg:inline text-xs text-muted-foreground whitespace-nowrap truncate ml-1">
                            · Performance {(() => {
                                const r = (timeRange === 'BUY' && !hasOwnedPosition) ? '1Y' : timeRange;
                                return r === '1Y' ? '1J' : r === '3Y' ? '3J' : r === '5Y' ? '5J' : r === '10Y' ? '10J' : r === 'BUY' ? 'Seit Kauf' : r;
                            })()}
                            <span className="italic"> · {chartData && chartData.length > 0 ? 'Marktdaten Yahoo Finance' : 'Demo-Modus'}</span>
                        </span>
                    </div>

                    {/* Right: Action Buttons (Performance Details, Position & Vollbild auf gleicher Höhe h-7) */}
                    <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
                        {position && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => setShowPerformanceDetails(true)}
                                    className="h-7 inline-flex items-center justify-center gap-1 bg-white dark:bg-card text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-all font-semibold rounded-lg shadow-2xs border border-blue-200 dark:border-blue-800 py-0 px-2.5 text-xs group active:scale-95 whitespace-nowrap leading-none cursor-pointer shrink-0"
                                    title="Performance Details aller Positionen öffnen"
                                >
                                    <ArrowRight className="size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
                                    <span className="hidden sm:inline">Performance Details</span>
                                    <span className="sm:hidden">Details</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsEditPositionModalOpen(true)}
                                    className="h-7 inline-flex items-center justify-center gap-1 bg-white dark:bg-card text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-all font-semibold rounded-lg shadow-2xs border border-blue-200 dark:border-blue-800 py-0 px-2.5 text-xs group active:scale-95 whitespace-nowrap leading-none cursor-pointer shrink-0"
                                    title="Position bearbeiten (Käufe, Stückzahl, Kaufpreise)"
                                >
                                    <ArrowRight className="size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
                                    <span>Position</span>
                                </button>
                            </>
                        )}
                        <button
                            type="button"
                            onClick={() => setIsChartFullscreen(true)}
                            className="h-7 inline-flex items-center justify-center gap-1.5 px-2.5 rounded-lg border text-xs font-semibold leading-none py-0 transition-all shadow-2xs bg-amber-500/15 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 border-amber-500/40 dark:border-amber-400/50 hover:bg-amber-500 hover:text-white dark:hover:bg-amber-500 dark:hover:text-white hover:border-amber-400 active:scale-95 cursor-pointer shrink-0"
                            title="Vollbild / Großansicht öffnen"
                        >
                            <Maximize2 className="size-3.5 shrink-0" />
                            <span>Vollbild</span>
                        </button>
                    </div>
                </div>
                {/* Price History Chart */}
                <div className="flex-1 w-full min-h-0">
                    <PriceHistoryChart
                        currentPrice={stock.currentPrice}
                        currency={stock.currency}
                        trend={stock.dividendYield && stock.dividendYield > 2 ? 'up' : 'neutral'}
                        historyData={chartData}
                        selectedRange={(timeRange === 'BUY' && !hasOwnedPosition) ? '1Y' : timeRange}
                        onRangeChange={(range) => setTimeRange(range === 'BUY' && !hasOwnedPosition ? '1Y' : range)}
                        showPrePost={isUSStock ? showPrePost : false}
                        onTogglePrePost={isUSStock ? () => setShowPrePost(prev => !prev) : undefined}
                        isRealtime={true}
                        quoteDate={quoteDate}
                        previousClose={safePreviousClose || 0}
                        isMarketOpen={estimateMarketState(stock.symbol, stock.currency) === 'REGULAR'}
                        purchasePrice={position?.buyPriceAvg}
                        purchaseDate={buyDateRef}
                        positionShares={position?.shares}
                        averageEntryFxRate={position?.averageEntryFxRate}
                        purchases={position?.purchases}
                        sellLimit={stock.sellLimit}
                        buyLimit={valuationData.buyPrice || stock.targetPrice}
                        priceAlerts={effectivePriceAlerts}
                        onOpenPriceAlerts={() => setIsPriceAlertModalOpen(true)}
                        onOpenBuyOrder={() => {
                            setIsChartFullscreen(false);
                            const returnTo = `${location.pathname}${location.search}`;
                            navigate(`/calculator?stock=${encodeURIComponent(String(stock.id))}&mode=buy&from=stock&returnTo=${encodeURIComponent(returnTo)}`);
                        }}
                        onOpenOrderBook={() => setIsOrderBookModalOpen(true)}
                        openOrderCount={(orderBook || []).filter(o => o.status === 'open').length}
                        onOpenSeasonality={() => {
                            setIsChartFullscreen(false);
                            navigate(`/seasonality/${stock.symbol}`);
                        }}
                        modelBuyPrice={valuationData.modelBuyPrice ?? undefined}
                        zone1Price={valuationData.supportZones?.find((z: any) => z.id === 'zone1')?.targetPrice}
                        fairValue={valuationData.fairValue || stock.fairValue}
                        valuationMode={valuationData.mode}
                        buyLimitType={valuationData.resolvedTargetType}
                        onToggleValuationMode={handleToggleValuationMode}
                        stockName={stock.name}
                        stockSymbol={stock.symbol}
                        knownDividendYieldPct={(() => {
                            if (!stockFromContext) return undefined;
                            const freqMap: Record<string, number> = { monthly: 12, quarterly: 4, 'semi-annually': 2, annually: 1, none: 0 };
                            const freqFactor = stock.dividendFrequency ? (freqMap[stock.dividendFrequency] ?? 4) : 4;
                            const calcFromAmt = (stock.dividendAmount && stock.dividendAmount > 0 && stock.currentPrice > 0 && freqFactor > 0)
                                ? ((stock.dividendAmount * freqFactor) / stock.currentPrice) * 100
                                : 0;
                            const rawYield = typeof stock.dividendYield === 'number' && Number.isFinite(stock.dividendYield) ? stock.dividendYield : 0;
                            return Math.max(rawYield, calcFromAmt);
                        })()}
                        stockLogoUrl={stock.logoUrl}
                        stockDate={stockDateStr}
                        onRefresh={loadData}
                        isRefreshing={isRefreshing}
                        minutesAgo={minutesAgo}
                        isFullscreen={isChartFullscreen}
                        onToggleFullscreen={setIsChartFullscreen}
                        extendedHours={isUSStock ? getExtendedHoursInfo(stock) : null}
                        rightMetaSlot={europeanQuote ? (
                            <div className="h-7 inline-flex items-center gap-1.5 px-2.5 py-0 rounded-lg border border-blue-500/35 bg-blue-500/10 text-xs font-bold tabular-nums leading-none whitespace-nowrap shadow-2xs shrink-0">
                                <span className="text-blue-600 dark:text-blue-400 font-bold flex items-center gap-1">
                                    <span>🇪🇺 Tradegate</span>
                                    {europeanQuote.timeText && <span>· {europeanQuote.timeText}</span>}
                                </span>
                                <span className="font-bold text-foreground">
                                    {europeanQuote.priceEUR.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR
                                </span>
                                {europeanQuote.impliedTargetPrice && (
                                    <span className="font-bold text-blue-600 dark:text-blue-400">
                                        ≈ {formatCurrency(europeanQuote.impliedTargetPrice, stock.currency, false)}
                                    </span>
                                )}
                                {europeanQuote.impliedDeltaPercent !== undefined && (
                                    <span className={cn("font-bold", europeanQuote.impliedDeltaPercent >= 0 ? "text-green-500" : "text-red-500")}>
                                        {europeanQuote.impliedDeltaPercent >= 0 ? '+' : ''}{europeanQuote.impliedDeltaPercent.toFixed(2)}%
                                    </span>
                                )}
                                <InfoHelp
                                    title="Europa-Frühstart & Faustregeln zur Kurs-Deutung"
                                    items={EUROPEAN_MARKET_INFO_ITEMS}
                                />
                            </div>
                        ) : undefined}
                        initialCompareTarget={(() => {
                            const cmpSym = searchParams.get('compare');
                            if (!cmpSym) return null;
                            return {
                                symbol: cmpSym,
                                name: searchParams.get('compareName') || cmpSym,
                                currency: searchParams.get('compareCurrency') || undefined,
                            };
                        })()}
                        onOpenCompareSymbol={(target) => {
                            const returnParams = new URLSearchParams(searchParams);
                            returnParams.set('compare', target.symbol);
                            returnParams.set('compareName', target.name);
                            returnParams.set('compareCurrency', target.currency);
                            const returnUrl = `/stock/${encodeURIComponent(stock.id)}?${returnParams.toString()}`;
                            const returnInfo = {
                                url: returnUrl,
                                label: `${stock.symbol} vs. ${target.symbol}`,
                            };
                            try {
                                sessionStorage.setItem(`portfolio_compare_return_${target.symbol.toUpperCase()}`, JSON.stringify(returnInfo));
                            } catch {
                                // ignore storage errors
                            }
                            navigate(
                                `/stock/${encodeURIComponent(target.symbol)}?name=${encodeURIComponent(target.name)}&currency=${encodeURIComponent(target.currency)}`,
                                { state: { returnToCompare: returnInfo } }
                            );
                        }}
                        onReturnToCompare={handleBackNavigation}
                        returnToCompareLabel={returnToCompare?.label}
                    />
                </div>
            </div>

            {/* Bodenbildung & Trendwende (5-Phasen-Analyse aus 1J-Tagesdaten) */}
            {(bottomingAnalysis || bottomingLoading) && (
                <BottomingPhaseCard
                    analysis={bottomingAnalysis}
                    currency={stock.currency}
                    loading={bottomingLoading}
                    variant="full"
                    className="iphone-landscape-section"
                />
            )}

            {/* Kursdaten, Stammdaten, Quick Links & Notizen - Symmetrisches 2x2-Kreuz-Raster */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6 items-stretch iphone-landscape-section">
                {/* Zeile 1 Links: Kursdaten */}
                <div className="order-1 h-full">
                    {/* Kursdaten */}
                    <div
                    onClick={() => navigateToEditSection('kursdaten')}
                    className="bg-card border border-border hover:border-primary/50 rounded-xl p-4 md:p-6 shadow-sm cursor-pointer transition-colors group flex flex-col justify-start h-full overflow-hidden"
                    title="Daten bearbeiten"
                >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2 md:mb-4 landscape:mb-1">
                        <div className="flex items-center gap-1.5 md:gap-2 group-hover:text-primary transition-colors">
                            <Activity className="size-4 md:size-5 text-blue-500 shrink-0" />
                            <h3 className="font-bold text-base md:text-lg landscape:text-xs">Kursdaten</h3>
                            <Pencil className="size-3 md:size-3.5 text-muted-foreground group-hover:text-primary transition-colors" />
                            <button
                                type="button"
                                onClick={(ev) => { ev.stopPropagation(); setShowKursInfo(true); }}
                                className="p-0.5 rounded-full text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                                title="Erklärung zu den Kursdaten"
                                aria-label="Erklärung zu den Kursdaten"
                            >
                                <Info className="size-4 md:size-[18px]" />
                            </button>
                            {showKursInfo && createPortal(
                                <div
                                    className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
                                    onClick={(ev) => { ev.stopPropagation(); setShowKursInfo(false); }}
                                >
                                    <div
                                        className="bg-card text-foreground border border-border rounded-xl shadow-2xl w-full max-w-lg max-h-[85vh] overflow-y-auto p-5 cursor-default"
                                        onClick={(ev) => ev.stopPropagation()}
                                    >
                                        <div className="flex items-center justify-between mb-3">
                                            <h4 className="font-bold text-lg flex items-center gap-2"><Info className="size-5 text-blue-500" /> Erklärung: Kursdaten</h4>
                                            <button type="button" onClick={() => setShowKursInfo(false)} className="px-2.5 py-1 rounded-lg text-sm font-semibold bg-muted hover:bg-muted/70">Schliessen</button>
                                        </div>
                                        <dl className="space-y-2.5 text-sm">
                                            {[
                                                ['Bestand', 'Anzahl Aktien, die du aktuell besitzt.'],
                                                ['Kaufpreis Ø', 'Durchschnittlicher Einstandskurs über alle Käufe (inkl. Nachkäufe).'],
                                                ['Gewinn/Verlust', 'Aktueller Kurs gegenüber Kaufpreis Ø, in Prozent und als Betrag. Noch nicht realisiert, also nur auf dem Papier.'],
                                                ['Aktueller Kurs', 'Letzter Kurs der Börse. Ausserhalb der Handelszeit ist das der Schlusskurs.'],
                                                ['Eröffnung / Vortag', 'Erster Kurs des heutigen Handelstages / Schlusskurs des Vortages. Die Tagesperformance rechnet gegen den Vortag.'],
                                                ['Pre-Market', 'Handel vor der Börseneröffnung (nur US-Aktien). Der Kurs ist nur eine Indikation und kann sich bis zur Eröffnung stark ändern.'],
                                                ['After-Hours', 'Handel nach Börsenschluss (nur US-Aktien). Gibt einen Hinweis, wie die Eröffnung am nächsten Tag ausfallen könnte. Die Uhrzeit hinter dem Namen zeigt, wann der Kurs zuletzt gehandelt wurde.'],
                                                ['Kauflimit', 'Preis, bis zu dem du kaufen oder nachkaufen willst. Das Etikett zeigt die Herkunft: Sicherheit (A), Qualität (B), Risiko-Abschlag (C), Fairer Wert oder Manuell.'],
                                                ['Verkaufslimit', 'Preis, ab dem du verkaufen willst.'],
                                                ['Kaufpreis (A / B / C)', 'Aus dem Fairen-Wert-Rechner berechneter Kaufpreis (Fairer Wert minus Sicherheitsmarge). Ein Klick auf die Beschriftung wechselt zwischen Sicherheit (A), Qualität (B) und Risiko-Abschlag (C).'],
                                                ['Fairer Wert', 'Innerer Wert der Aktie heute laut deinen Parametern im Fairen-Wert-Rechner (Zielrendite und Dividenden).'],
                                                ['Zielkurs (5J)', 'Erwarteter Kurs in 5 Jahren laut deinen Parametern im Fairen-Wert-Rechner (Wachstum und Verkaufs-KGV).'],
                                                ['Gewinn 5J (Bestand)', 'Erwarteter Gewinn deines aktuellen Bestands bis zum Zielkurs. Darunter steht die Rendite pro Jahr ab heute.'],
                                            ].map(([t, d]) => (
                                                <div key={t}>
                                                    <dt className="font-semibold text-foreground">{t}</dt>
                                                    <dd className="text-muted-foreground">{d}</dd>
                                                </div>
                                            ))}
                                        </dl>
                                        <div className="mt-4 pt-3 border-t border-border text-sm">
                                            <div className="font-semibold mb-1">US-Handelszeiten in deiner Zeit (MEZ)</div>
                                            <table className="w-full text-sm">
                                                <thead><tr className="text-muted-foreground text-left"><th className="py-0.5 font-medium">Phase</th><th className="py-0.5 font-medium">US-Zeit (ET)</th><th className="py-0.5 font-medium">Deine Zeit</th></tr></thead>
                                                <tbody>
                                                    <tr><td className="py-0.5">Pre-Market</td><td>04:00 – 09:30</td><td>10:00 – 15:30</td></tr>
                                                    <tr><td className="py-0.5">Regulärer Handel</td><td>09:30 – 16:00</td><td>15:30 – 22:00</td></tr>
                                                    <tr><td className="py-0.5">After-Hours</td><td>16:00 – 20:00</td><td>22:00 – 02:00</td></tr>
                                                </tbody>
                                            </table>
                                            <p className="text-muted-foreground mt-2">In den Wochen, in denen USA und Europa nicht am selben Tag auf Sommer- oder Winterzeit umstellen, verschiebt sich der Unterschied um eine Stunde. Für Aktien aus der Schweiz, Deutschland oder Grossbritannien gibt es keine Pre-Market- und After-Hours-Werte.</p>
                                        </div>
                                    </div>
                                </div>,
                                document.body
                            )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    const ownedPos = positions.find(p => p.stockId === stock.id && p.shares > 0);
                                    const rawCur = String(stock.currency || 'CHF');
                                    const isGBp = rawCur === 'GBp';
                                    const normCur = isGBp ? 'GBP' : (['CHF', 'USD', 'EUR', 'GBP'].includes(rawCur) ? rawCur : 'USD');
                                    const rawCurrentPrice = Number(stock.currentPrice || 0);
                                    const normCurrentPrice = isGBp ? rawCurrentPrice / 100 : rawCurrentPrice;
                                    const isCrypto = stock.type?.toLowerCase() === 'crypto' || isSpotCryptoSymbol(stock.symbol || '');
                                    const isAccumulating = stock.distributionPolicy === 'accumulating';

                                    const getFreqFactor = (freq?: string) => {
                                        switch (freq?.toLowerCase()) {
                                            case 'monthly':
                                            case 'monatlich': return 12;
                                            case 'quarterly':
                                            case 'quartalsweise':
                                            case 'im quartal': return 4;
                                            case 'semi-annually':
                                            case 'halbjährlich': return 2;
                                            default: return 1;
                                        }
                                    };
                                    let divPerShare = 0;
                                    if (!isCrypto && !isAccumulating) {
                                        if (stock.dividendAmount && stock.dividendAmount > 0) {
                                            const rawDiv = stock.dividendAmount * getFreqFactor(stock.dividendFrequency);
                                            divPerShare = isGBp ? rawDiv / 100 : rawDiv;
                                        } else if (stock.dividendYield && stock.dividendYield > 0 && normCurrentPrice > 0) {
                                            divPerShare = normCurrentPrice * (stock.dividendYield / 100);
                                        }
                                    }

                                    const resolvedFees = resolveTargetFeesForAsset({
                                        broker: ownedPos?.broker || '',
                                        asset: { symbol: stock.symbol, isin: stock.isin, currency: rawCur, type: stock.type },
                                        fallbackFees: simulatorState.fees,
                                        isCrypto
                                    });

                                    if (ownedPos) {
                                        const rawPurchases = Array.isArray(ownedPos.purchases)
                                            ? ownedPos.purchases.filter((p: any) => p && Number(p.shares) > 0 && Number(p.price) > 0)
                                            : [];
                                        const sortedPurchases = rawPurchases.slice().sort((a: any, b: any) => {
                                            const ta = a.date ? new Date(a.date).getTime() : 0;
                                            const tb = b.date ? new Date(b.date).getTime() : 0;
                                            return tb - ta;
                                        });
                                        const latestLot = sortedPurchases[0] || null;
                                        const lotShares = latestLot ? Number(latestLot.shares) : Number(ownedPos.shares || 0);
                                        const rawLotBuyPrice = latestLot ? Number(latestLot.price) : Number(ownedPos.buyPriceAvg || 0);
                                        const normLotBuyPrice = isGBp ? rawLotBuyPrice / 100 : rawLotBuyPrice;
                                        const isPartial = lotShares > 0 && lotShares < Number(ownedPos.shares || 0) - 0.00001;
                                        const tradeAction: 'sell' | 'partialSell' = isPartial ? 'partialSell' : 'sell';
                                        const evalPrice = normCurrentPrice > 0 ? normCurrentPrice : normLotBuyPrice;

                                        try {
                                            const targetPayload: TargetSellTransferPayload = {
                                                ts: Date.now(),
                                                stockId: stock.id,
                                                positionId: ownedPos.id,
                                                name: stock.name || '',
                                                symbol: stock.symbol || '',
                                                isin: stock.isin || '',
                                                currency: normCur,
                                                rawCurrency: rawCur,
                                                type: (isCrypto ? 'crypto' : (stock.type || 'stock')) as TargetSellTransferPayload['type'],
                                                distributionPolicy: isAccumulating ? 'accumulating' : 'distributing',
                                                frequency: isAccumulating ? undefined : (stock.dividendFrequency as TargetSellTransferPayload['frequency']),
                                                shares: lotShares,
                                                buyPrice: normLotBuyPrice,
                                                sellPrice: normCurrentPrice > 0 ? normCurrentPrice : undefined,
                                                action: tradeAction,
                                                dividendPerShare: Number.isFinite(divPerShare) && divPerShare > 0 ? divPerShare : 0,
                                                taxRate: getWithholdingTaxRate(stock),
                                                broker: ownedPos.broker || '',
                                                onlyIfTargetMode: false,
                                                purchaseId: latestLot?.id || undefined,
                                                useLatestPurchase: true,
                                                fees: resolvedFees.fees
                                            };
                                            localStorage.setItem(TARGET_SELL_TRANSFER_KEY, JSON.stringify(targetPayload));
                                            localStorage.setItem('finanz_rechner_share_calc', JSON.stringify({
                                                selectedStockId: stock.id,
                                                amount: lotShares > 0 && evalPrice > 0 ? String(Number((lotShares * evalPrice).toFixed(2))) : '',
                                                price: evalPrice > 0 ? String(Number(evalPrice.toFixed(4))) : '',
                                                currency: normCur,
                                                budgetInChf: false,
                                                fractionalMode: isCrypto,
                                                tradeAction
                                            }));
                                            const currentValCHF = convertToCHF(Number(ownedPos.shares || 0) * rawCurrentPrice, rawCur);
                                            const annualDivNative = divPerShare * Number(ownedPos.shares || 0);
                                            const divCurrency = stock.dividendCurrency || normCur;
                                            const annualDivCHF = isAccumulating || isCrypto ? 0 : convertToCHF(annualDivNative, divCurrency === 'GBp' ? 'GBP' : divCurrency);
                                            const yieldPct = currentValCHF > 0 ? (annualDivCHF / currentValCHF) * 100 : 0;
                                            localStorage.setItem('finanz_rechner_interest_calc', JSON.stringify({
                                                mode: 'income',
                                                selectedPreset: `pos:${ownedPos.id}`,
                                                syncedAggregate: null,
                                                capital: currentValCHF > 0 ? currentValCHF.toFixed(2) : '',
                                                interestIncome: annualDivCHF.toFixed(2),
                                                interestRate: yieldPct.toFixed(2),
                                                currency: 'CHF',
                                                horizon: 'sinceBuy'
                                            }));
                                        } catch {}
                                        navigate('/exchange-rates?from=stock&focus=gain-calc');
                                    } else {
                                        try {
                                            localStorage.setItem('finanz_rechner_share_calc', JSON.stringify({
                                                selectedStockId: stock.id,
                                                amount: '',
                                                price: normCurrentPrice > 0 ? String(Number(normCurrentPrice.toFixed(4))) : '',
                                                currency: normCur,
                                                budgetInChf: false,
                                                fractionalMode: isCrypto,
                                                tradeAction: 'buy'
                                            }));
                                        } catch {}
                                        navigate('/exchange-rates?from=stock&focus=share-calc');
                                    }
                                }}
                                className="h-7 inline-flex items-center justify-center gap-1 sm:gap-1.5 text-xs font-semibold leading-normal px-2 sm:px-2.5 py-0 landscape:px-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 transition-colors shadow-sm cursor-pointer shrink-0 whitespace-nowrap"
                                title={positions.some(p => p.stockId === stock.id && p.shares > 0)
                                    ? 'Im Finanz Rechner öffnen · letzten Kauf direkt laden'
                                    : 'Titel direkt im Finanz Rechner öffnen'}
                            >
                                <Calculator className="size-3.5 landscape:size-3 shrink-0" />
                                <span>Rechner</span>
                            </button>
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    navigate(`/calculator?stock=${encodeURIComponent(String(stock.id))}`);
                                }}
                                className="h-7 inline-flex items-center justify-center gap-1 sm:gap-1.5 text-xs font-semibold leading-normal px-2 sm:px-2.5 py-0 landscape:px-1.5 rounded-lg bg-blue-500/15 hover:bg-blue-500/25 text-blue-700 dark:text-blue-300 border border-blue-500/30 transition-colors shadow-sm cursor-pointer shrink-0 whitespace-nowrap"
                                title="Titel direkt in Kauf / Verkauf öffnen"
                            >
                                <Calculator className="size-3.5 landscape:size-3 shrink-0" />
                                <span>Kauf / Verkauf</span>
                            </button>
                        </div>
                    </div>
                    {positions.find(p => p.stockId === stock.id) && (() => {
                        const pos = positions.find(p => p.stockId === stock.id)!;

                        // Native Calculation
                        const diffNative = stock.currentPrice - pos.buyPriceAvg;
                        const totalDiffNative = diffNative * pos.shares;
                        const percentChangeNative = pos.buyPriceAvg > 0 ? (diffNative / pos.buyPriceAvg) * 100 : 0;
                        const isPositiveNative = totalDiffNative >= 0;

                        return (
                            <>
                                <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                    <span className="text-muted-foreground">Bestand</span>
                                    <div className="text-right flex items-center">
                                        <span className="font-semibold text-foreground tabular-nums">
                                            {pos.shares.toLocaleString('de-CH')} Stk.
                                        </span>
                                    </div>
                                </div>
                                <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                    <span className="text-muted-foreground">Kaufpreis Ø</span>
                                    <div className="text-right flex items-center">
                                        <span className="font-medium tabular-nums">
                                            {formatCurrency(pos.buyPriceAvg, stock.currency, false)}
                                        </span>
                                    </div>
                                </div>
                                <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                    <span className="text-muted-foreground">Gewinn/Verlust</span>
                                    <div className="text-right flex items-center gap-2">
                                        <span className={cn(
                                            "font-bold tabular-nums",
                                            isPositiveNative ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                        )}>
                                            {isPositiveNative ? '+' : ''}{percentChangeNative.toFixed(2)}%
                                        </span>
                                        <span className={cn(
                                            "font-medium tabular-nums",
                                            isPositiveNative ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                        )}>
                                            {isPositiveNative ? '+' : ''}{formatCurrency(totalDiffNative, stock.currency, false)}
                                        </span>
                                    </div>
                                </div>
                                <div 
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setIsEditPositionModalOpen(true);
                                        setTimeout(() => {
                                            const el = document.getElementById('position-broker-input');
                                            if (el) {
                                                el.focus();
                                                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                            }
                                        }, 120);
                                    }}
                                    className="flex justify-between items-center py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm gap-2 cursor-pointer hover:bg-muted/40 px-1 -mx-1 rounded transition-colors group"
                                    title="Bank / Broker bearbeiten (Klicken zum Ändern)"
                                >
                                    <span className="text-muted-foreground flex items-center gap-1.5 shrink-0 group-hover:text-primary transition-colors">
                                        <Landmark className="size-3.5 text-primary shrink-0" />
                                        Bank / Broker
                                    </span>
                                    <span className="font-medium text-foreground text-right truncate max-w-[200px] sm:max-w-[280px] flex items-center gap-1.5" title={pos.broker || 'Klicken zum Festlegen'}>
                                        <span className="group-hover:text-primary transition-colors underline decoration-dotted decoration-muted-foreground/60 underline-offset-2">{pos.broker || '-'}</span>
                                        <Edit className="size-3 text-muted-foreground/60 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                                    </span>
                                </div>
                            </>
                        );
                    })()}

                    {/* Trenner 1: Zwischen Mein Depot und Börsenkursen */}
                    <div className="my-2.5 h-px bg-border" />

                    {/* Eröffnung und Vortag vor Aktuellem Kurs */}
                    <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                        <span className="text-muted-foreground">Eröffnung / Vortag</span>
                        <span className="font-medium tabular-nums text-right">
                            {stock.open ? formatCurrency(stock.open, stock.currency, false) : '-'} / {formatCurrency(safePreviousClose || 0, stock.currency, false)}
                        </span>
                    </div>

                    <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                        <span className="text-muted-foreground">Aktueller Kurs</span>
                        <span className="font-medium tabular-nums text-right">
                            <span>{formatCurrency(stock.currentPrice, stock.currency, false)}</span>
                            {safePreviousClose && safePreviousClose > 0 && stock.currentPrice > 0 && (() => {
                                const diff = stock.currentPrice - safePreviousClose;
                                const pct = (diff / safePreviousClose) * 100;
                                return (
                                    <span className={cn("ml-2 font-bold", diff >= 0 ? "text-green-500" : "text-red-500")}>
                                        {diff >= 0 ? '+' : ''}{pct.toFixed(2)}%
                                    </span>
                                );
                            })()}
                        </span>
                    </div>

                    {/* Vorbörse / Nachbörse Indikation (Yahoo) */}
                    {(() => {
                        const ext = isUSStock ? getExtendedHoursInfo(stock) : null;
                        if (!ext) return null;
                        const pct = ext.pct ?? 0;
                        return (
                            <div className={cn(
                                "flex justify-between items-center py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm transition-colors",
                                showPrePost && (ext.isPre
                                    ? "bg-amber-500/15 -mx-2 px-2 rounded-md border-amber-500/35"
                                    : "bg-indigo-500/10 -mx-2 px-2 rounded-md border-indigo-500/30")
                            )}>
                                <span className={cn(
                                    "inline-flex items-center gap-1.5",
                                    showPrePost
                                        ? (ext.isPre ? "text-amber-600 dark:text-amber-400 font-semibold" : "text-indigo-600 dark:text-indigo-400 font-semibold")
                                        : "text-muted-foreground"
                                )}>
                                    {showPrePost && <span className={cn("size-1.5 rounded-full shrink-0", ext.isPre ? "bg-amber-500 dark:bg-amber-400" : "bg-indigo-500 dark:bg-indigo-400")} />}
                                    <span>{ext.label}{ext.timeText ? ` · ${ext.timeText}` : ''}</span>
                                </span>
                                <span className="font-medium tabular-nums text-right">
                                    <span className={showPrePost ? (ext.isPre ? "font-bold text-amber-700 dark:text-amber-300" : "font-bold text-indigo-700 dark:text-indigo-300") : ""}>
                                        {formatCurrency(ext.price!, stock.currency, false)}
                                    </span>
                                    {ext.pct !== null && ext.pct !== undefined && (
                                        <span className={`ml-2 ${pct >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                                            {pct >= 0 ? '+' : ''}{pct.toFixed(2)}%
                                        </span>
                                    )}
                                </span>
                            </div>
                        );
                    })()}

                    {/* Europa-Frühstart Indikation (Tradegate / Xetra in EUR) */}
                    {europeanQuote && (
                        <div className="flex justify-between items-center py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm transition-colors">
                            <span className="inline-flex items-center gap-1.5">
                                <span className="text-blue-600 dark:text-blue-400 font-bold">🇪🇺 Europa / Tradegate</span>
                                {europeanQuote.timeText && <span className="text-blue-600 dark:text-blue-400 font-bold">· {europeanQuote.timeText}</span>}
                                <InfoHelp
                                    title="Europa-Frühstart & Faustregeln zur Kurs-Deutung"
                                    items={EUROPEAN_MARKET_INFO_ITEMS}
                                />
                            </span>
                            <span className="font-bold tabular-nums text-right">
                                <span className="font-bold text-foreground">
                                    {europeanQuote.priceEUR.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR
                                </span>
                                {europeanQuote.impliedTargetPrice && (
                                    <span className="text-blue-600 dark:text-blue-400 font-bold ml-1.5">
                                        ≈ {formatCurrency(europeanQuote.impliedTargetPrice, stock.currency, false)}
                                    </span>
                                )}
                                {europeanQuote.impliedDeltaPercent !== undefined && (
                                    <span className={cn("ml-2 font-bold", europeanQuote.impliedDeltaPercent >= 0 ? "text-green-500" : "text-red-500")}>
                                        {europeanQuote.impliedDeltaPercent >= 0 ? '+' : ''}{europeanQuote.impliedDeltaPercent.toFixed(2)}%
                                    </span>
                                )}
                            </span>
                        </div>
                    )}

                    {/* Trenner 2: Klar sichtbarer dünner Strich zwischen Börsenkursen und Bewertung / Limiten */}
                    <div className="mt-3 pt-2.5 border-t border-slate-400/35 dark:border-slate-500/45 flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400">
                            <Telescope className="size-3.5 shrink-0" />
                            <span>Bewertung &amp; Limiten</span>
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setIsTradeRadarOpen(true);
                                }}
                                className="h-7 inline-flex items-center justify-center gap-1.5 text-xs font-semibold leading-none px-2.5 py-0 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 transition-colors shadow-sm cursor-pointer shrink-0"
                                title="Kauf-Radar direkt für diese Aktie öffnen"
                            >
                                <Radar className="size-3.5 shrink-0" />
                                <span>Kauf-Radar</span>
                            </button>
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    navigate(`/fair-value?stock=${encodeURIComponent(String(stock.symbol || stock.id))}`);
                                }}
                                className="h-7 inline-flex items-center justify-center gap-1.5 text-xs font-semibold leading-none px-2.5 py-0 rounded-lg bg-blue-500/15 hover:bg-blue-500/25 text-blue-700 dark:text-blue-300 border border-blue-500/30 transition-colors shadow-sm cursor-pointer shrink-0 group/fvbtn"
                                title="Aktie direkt im Fairer-Wert-Rechner öffnen"
                            >
                                <Telescope className="size-3.5 shrink-0" />
                                <span>Fairer Wert</span>
                                <ArrowRight className="size-3 shrink-0 transition-transform group-hover/fvbtn:translate-x-0.5" />
                            </button>
                        </div>
                    </div>

                    {(() => {
                        void fvModeTick;
                        const {
                            mode: currentMode,
                            fairValue: effectiveFairValue,
                            buyPrice: effectiveBuyLimit,
                            modelBuyPrice: calcBuyPrice,
                            futurePrice: calcFuturePrice,
                            mos: modelMos,
                            resolvedTargetType,
                            activeParams,
                            supportZones
                        } = valuationData;

                        const existingBackup = stock?.fairValueParams?.customBackup || (activeParams?.isCustom ? activeParams : null);
                        const hasCustomBackup = Boolean(existingBackup?.isCustom || existingBackup?.manualFairValue || activeParams?.isCustom);

                        const displayTargetPrice = (resolvedTargetType === 'manual' && stock.targetPrice)
                            ? stock.targetPrice
                            : (stock.targetPrice ?? effectiveBuyLimit ?? calcBuyPrice);

                        const handleToggleFvMode = (e: React.MouseEvent) => {
                            e.stopPropagation();
                            handleToggleValuationMode();
                        };

                        const targetColorMode = resolvedTargetType === 'fairValue' ? currentMode : resolvedTargetType;
                        const targetBadgeLabel = resolvedTargetType === 'risk'
                            ? 'Risiko C'
                            : resolvedTargetType === 'quality'
                                ? 'Qualität B'
                                : resolvedTargetType === 'conservative'
                                    ? 'Sicherheit A'
                                    : resolvedTargetType === 'fairValue'
                                        ? (currentMode === 'risk'
                                            ? 'Fairer Wert C'
                                            : currentMode === 'quality'
                                                ? 'Fairer Wert B'
                                                : currentMode === 'manual'
                                                    ? 'Fairer Wert M'
                                                    : 'Fairer Wert A')
                                        : 'Manuell';

                        const renderModeIcon = (m: string) => {
                            if (m === 'quality') return <Sparkles className="size-3 shrink-0" />;
                            if (m === 'risk') return <TriangleAlert className="size-3 shrink-0" />;
                            if (m === 'manual') return <Sliders className="size-3 shrink-0" />;
                            return <ShieldCheck className="size-3 shrink-0" />;
                        };

                        const getModePillColors = (m: string, interactive = false) => {
                            if (m === 'manual') {
                                return interactive
                                    ? "text-pink-800 dark:text-pink-300 bg-pink-500/15 hover:bg-pink-500/25 border-pink-500/30 dark:border-pink-500/40"
                                    : "text-pink-800 dark:text-pink-300 bg-pink-500/15 border-pink-500/30";
                            }
                            if (m === 'risk') {
                                return interactive
                                    ? "text-amber-800 dark:text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/30 dark:border-amber-500/40"
                                    : "text-amber-800 dark:text-amber-300 bg-amber-500/15 border-amber-500/30";
                            }
                            if (m === 'quality') {
                                return interactive
                                    ? "text-purple-800 dark:text-purple-300 bg-purple-500/15 hover:bg-purple-500/25 border-purple-500/30 dark:border-purple-500/40"
                                    : "text-purple-800 dark:text-purple-300 bg-purple-500/15 border-purple-500/30";
                            }
                            return interactive
                                ? "text-blue-800 dark:text-blue-300 bg-blue-500/15 hover:bg-blue-500/25 border-blue-500/30 dark:border-blue-500/40"
                                : "text-blue-800 dark:text-blue-300 bg-blue-500/15 border-blue-500/30";
                        };

                        const unifiedPillBase = "h-6 min-w-[116px] px-2 py-0 inline-flex items-center justify-start gap-1.5 text-xs leading-none font-semibold rounded border shadow-xs whitespace-nowrap transition-colors";
                        const currentModeLabel =
                            currentMode === 'manual'
                                ? 'Manuell'
                                : currentMode === 'risk'
                                    ? 'Risiko C'
                                    : currentMode === 'quality'
                                        ? 'Qualität B'
                                        : 'Sicherheit A';
                        const modeToggleTooltip =
                            currentMode === 'conservative'
                                ? "Bewertungsmodell Sicherheit A · Klick wechselt zu Qualität B"
                                : currentMode === 'quality'
                                    ? "Bewertungsmodell Qualität B · Klick wechselt zu Risiko C"
                                    : currentMode === 'risk'
                                        ? (hasCustomBackup ? "Bewertungsmodell Risiko C · Klick wechselt zu Manuell" : "Bewertungsmodell Risiko C · Klick wechselt zu Sicherheit A")
                                        : "Bewertungsmodell Manuell · Klick wechselt zu Sicherheit A";

                        return (
                            <>
                                <div className={cn(
                                    "flex justify-between items-center gap-2 py-1 md:py-1.5 landscape:py-0.5 text-xs sm:text-sm",
                                    position && position.shares > 0 && "border-b border-border/50"
                                )}>
                                    <div className="flex items-center gap-x-2 gap-y-1 min-w-0 flex-wrap">
                                        <span className="w-24 lg:w-28 shrink-0 text-muted-foreground">Kauflimit</span>
                                        {(displayTargetPrice || stock.targetPrice) ? (
                                            <span className={cn(unifiedPillBase, getModePillColors(targetColorMode, false))}>
                                                {renderModeIcon(targetColorMode)}
                                                <span>{targetBadgeLabel}</span>
                                            </span>
                                        ) : null}
                                        {(() => {
                                            const buyLimitVal = displayTargetPrice || stock.targetPrice || 0;
                                            const curPx = stock.currentPrice || 0;
                                            if (!(buyLimitVal > 0) || !(curPx > 0)) return null;
                                            if (curPx <= buyLimitVal) {
                                                const underPct = ((curPx - buyLimitVal) / buyLimitVal) * 100;
                                                return (
                                                    <span className="text-xs font-mono font-semibold tabular-nums whitespace-nowrap text-emerald-600 dark:text-emerald-400">
                                                        {underPct <= -0.05 ? `Ziel erreicht · ${underPct.toFixed(1)} %` : 'Ziel erreicht'}
                                                    </span>
                                                );
                                            }
                                            const gapPct = ((buyLimitVal - curPx) / curPx) * 100;
                                            const gapCls = targetColorMode === 'risk'
                                                ? "text-amber-700 dark:text-amber-400"
                                                : targetColorMode === 'quality'
                                                    ? "text-purple-700 dark:text-purple-400"
                                                    : targetColorMode === 'conservative'
                                                        ? "text-blue-700 dark:text-blue-400"
                                                        : "text-pink-700 dark:text-pink-400";
                                            return (
                                                <span className={cn("text-xs font-mono font-semibold tabular-nums whitespace-nowrap", gapCls)}>
                                                    Noch {gapPct.toFixed(1)} %
                                                </span>
                                            );
                                        })()}
                                    </div>
                                    <span className={cn(
                                        "font-medium tabular-nums shrink-0 whitespace-nowrap text-right",
                                        targetColorMode === 'risk'
                                            ? "text-amber-700 dark:text-amber-400 font-semibold"
                                            : targetColorMode === 'quality'
                                                ? "text-purple-700 dark:text-purple-400 font-semibold"
                                                : targetColorMode === 'conservative'
                                                    ? "text-blue-700 dark:text-blue-400 font-semibold"
                                                    : "text-pink-700 dark:text-pink-400 font-semibold"
                                    )}>
                                        {displayTargetPrice ? formatCurrency(displayTargetPrice, stock.currency, false) : (stock.targetPrice ? formatCurrency(stock.targetPrice, stock.currency, false) : '-')}
                                    </span>
                                </div>
                                {position && position.shares > 0 && (
                                    <div className="flex justify-between items-center gap-2 py-1 md:py-1.5 landscape:py-0.5 text-xs sm:text-sm">
                                        {(() => {
                                            const resolvedSellMode = stock.sellLimitType || stock.fairValueParams?.sellLimitType || 'manual';
                                            const sellBadgeLabel =
                                                resolvedSellMode === 'conservative'
                                                    ? 'Sicherheit A'
                                                    : resolvedSellMode === 'quality'
                                                        ? 'Qualität B'
                                                        : resolvedSellMode === 'risk'
                                                            ? 'Risiko C'
                                                            : 'Manuell';
                                            const sellValCls =
                                                resolvedSellMode === 'conservative'
                                                    ? "text-blue-700 dark:text-blue-400 font-semibold"
                                                    : resolvedSellMode === 'quality'
                                                        ? "text-purple-700 dark:text-purple-400 font-semibold"
                                                        : resolvedSellMode === 'risk'
                                                            ? "text-amber-700 dark:text-amber-400 font-semibold"
                                                            : "text-pink-700 dark:text-pink-400 font-semibold";
                                            return (
                                                <>
                                                    <div className="flex items-center gap-x-2 gap-y-1 min-w-0 flex-wrap">
                                                        <span className="w-24 lg:w-28 shrink-0 text-muted-foreground">Verkaufslimit</span>
                                                        {stock.sellLimit ? (
                                                            <span className={cn(unifiedPillBase, getModePillColors(resolvedSellMode, false))}>
                                                                {renderModeIcon(resolvedSellMode)}
                                                                <span>{sellBadgeLabel}</span>
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                    <span className={cn("font-medium tabular-nums shrink-0 whitespace-nowrap text-right", stock.sellLimit ? sellValCls : "")}>
                                                        {stock.sellLimit ? formatCurrency(stock.sellLimit, stock.currency, false) : '-'}
                                                    </span>
                                                </>
                                            );
                                        })()}
                                    </div>
                                )}

                                {/* Manuelle Kursalarme (unabhängig vom Kauflimit – auch für Krypto, Gold & Silber) */}
                                {(() => {
                                    const alerts = effectivePriceAlerts;
                                    if (alerts.length === 0) {
                                        return (
                                            <div
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setIsPriceAlertModalOpen(true);
                                                }}
                                                className="flex justify-between items-center gap-2 py-1 md:py-1.5 landscape:py-0.5 text-xs sm:text-sm cursor-pointer hover:bg-sky-500/10 -mx-1.5 px-1.5 rounded transition-colors"
                                                title="Unabhängigen Kursalarm setzen (lässt dein Kauflimit unverändert)"
                                            >
                                                <div className="flex items-center gap-x-2 gap-y-1 min-w-0 flex-wrap">
                                                    <span className="w-24 lg:w-28 shrink-0 text-muted-foreground">Kursalarm</span>
                                                    <span className="h-6 px-2 py-0 inline-flex items-center justify-center gap-1 text-xs leading-none font-semibold rounded border border-sky-500/35 bg-sky-500/10 text-sky-600 dark:text-sky-400 whitespace-nowrap">
                                                        <Bell className="size-3 shrink-0" />
                                                        <span>+ Alarm setzen</span>
                                                    </span>
                                                </div>
                                                <span className="text-muted-foreground font-medium tabular-nums shrink-0">-</span>
                                            </div>
                                        );
                                    }
                                    return alerts.map((alert: any) => {
                                        const triggered = isPriceAlertTriggered(alert, stock.currentPrice);
                                        const distPct = getPriceAlertDistancePct(alert, stock.currentPrice);
                                        const isAbove = alert.direction === 'above';
                                        return (
                                            <div
                                                key={alert.id}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setIsPriceAlertModalOpen(true);
                                                }}
                                                className={cn(
                                                    "flex justify-between items-center gap-2 py-1 md:py-1.5 landscape:py-0.5 text-xs sm:text-sm cursor-pointer -mx-1.5 px-1.5 rounded transition-colors",
                                                    triggered
                                                        ? (isAbove ? "bg-emerald-500/15 hover:bg-emerald-500/20" : "bg-rose-500/15 hover:bg-rose-500/20")
                                                        : (isAbove ? "hover:bg-emerald-500/10" : "hover:bg-rose-500/10")
                                                )}
                                                title={alert.note ? `Kursalarm · ${alert.note} · Klick zum Bearbeiten` : 'Kursalarm bearbeiten oder neuen Alarm hinzufügen'}
                                            >
                                                <div className="flex items-center gap-x-2 gap-y-1 min-w-0 flex-wrap">
                                                    <span className="w-24 lg:w-28 shrink-0 text-muted-foreground">Kursalarm</span>
                                                    <span className={cn(
                                                        unifiedPillBase,
                                                        triggered
                                                            ? (isAbove ? "bg-emerald-500 text-white border-emerald-500" : "bg-rose-500 text-white border-rose-500")
                                                            : isAbove
                                                                ? "text-emerald-800 dark:text-emerald-300 bg-emerald-500/15 border-emerald-500/35"
                                                                : "text-rose-800 dark:text-rose-300 bg-rose-500/15 border-rose-500/35"
                                                    )}>
                                                        {triggered ? <BellRing className="size-3 shrink-0" /> : <Bell className="size-3 shrink-0" />}
                                                        <span>{isAbove ? 'Steigt über ≥' : 'Fällt unter ≤'}</span>
                                                    </span>
                                                    {triggered ? (
                                                        <span className={cn(
                                                            "text-xs font-bold whitespace-nowrap",
                                                            isAbove ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                                        )}>
                                                            Erreicht
                                                        </span>
                                                    ) : distPct !== null ? (
                                                        <span className={cn(
                                                            "text-xs font-mono font-semibold tabular-nums whitespace-nowrap",
                                                            isAbove ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                                        )}>
                                                            Noch {distPct > 0 ? '+' : ''}{distPct.toFixed(1)} %
                                                        </span>
                                                    ) : null}
                                                </div>
                                                <span className={cn(
                                                    "font-semibold tabular-nums shrink-0 whitespace-nowrap text-right",
                                                    isAbove ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                                )}>
                                                    {formatCurrency(alert.targetPrice, stock.currency, false)}
                                                </span>
                                            </div>
                                        );
                                    });
                                })()}

                                {/* Trennlinie zwischen gesetzten Limiten und DCF-Bewertungsmodell */}
                                <div className="my-1.5 h-px bg-slate-400/25 dark:bg-slate-500/30" />

                                <div
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        navigate(`/fair-value?stock=${encodeURIComponent(String(stock.symbol || stock.id))}`);
                                    }}
                                    className="flex justify-between items-center gap-2 py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm cursor-pointer hover:bg-blue-500/10 -mx-1.5 px-1.5 rounded transition-colors group/fvrow"
                                    title="Im Fairer-Wert-Rechner öffnen"
                                >
                                    <div className="flex items-center gap-x-2 gap-y-1 min-w-0 flex-wrap">
                                        <span className="w-24 lg:w-28 shrink-0 inline-flex items-center gap-1 text-muted-foreground group-hover/fvrow:text-blue-500 transition-colors">
                                            <span>Fairer Wert</span>
                                            <ArrowRight className="size-3 opacity-60 group-hover/fvrow:opacity-100 group-hover/fvrow:translate-x-0.5 transition-all" />
                                        </span>
                                        <button
                                            type="button"
                                            onClick={handleToggleFvMode}
                                            className={cn(unifiedPillBase, getModePillColors(currentMode, true), "cursor-pointer")}
                                            title={modeToggleTooltip}
                                        >
                                            {renderModeIcon(currentMode)}
                                            <span>{currentModeLabel}</span>
                                        </button>
                                    </div>
                                    <span className={cn(
                                        "font-medium tabular-nums shrink-0 whitespace-nowrap text-right",
                                        effectiveFairValue > 0
                                            ? currentMode === 'manual'
                                                ? "text-pink-700 dark:text-pink-400 font-semibold"
                                                : currentMode === 'risk'
                                                    ? "text-amber-700 dark:text-amber-400 font-semibold"
                                                    : currentMode === 'quality'
                                                        ? "text-purple-700 dark:text-purple-400 font-semibold"
                                                        : "text-blue-700 dark:text-blue-400 font-semibold"
                                            : ""
                                    )}>
                                        {effectiveFairValue > 0 ? formatCurrency(effectiveFairValue, stock.currency, false) : '-'}
                                    </span>
                                </div>
                                {(() => {
                                    const savedTargetVal = displayTargetPrice || stock.targetPrice || 0;
                                    const isSameAsSavedBuyLimit = Boolean(
                                        savedTargetVal > 0 &&
                                        typeof calcBuyPrice === 'number' &&
                                        Math.abs(savedTargetVal - calcBuyPrice) < 0.05 &&
                                        targetColorMode === currentMode &&
                                        targetBadgeLabel === currentModeLabel
                                    );
                                    if (isSameAsSavedBuyLimit) return null;
                                    return (
                                        <div
                                            className="flex items-center justify-between gap-2 py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm"
                                            title={modelMos > 0 ? `Berechneter Modell-Kaufpreis inkl. ${modelMos} % Sicherheitsmarge` : undefined}
                                        >
                                            <div className="flex items-center gap-x-2 gap-y-1 min-w-0 flex-wrap">
                                                <span className="w-24 lg:w-28 shrink-0 text-muted-foreground">Modell-Kaufpreis</span>
                                                <button
                                                    type="button"
                                                    onClick={handleToggleFvMode}
                                                    className={cn(unifiedPillBase, getModePillColors(currentMode, true), "cursor-pointer")}
                                                    title={modeToggleTooltip}
                                                >
                                                    {renderModeIcon(currentMode)}
                                                    <span>{currentModeLabel}</span>
                                                </button>
                                            </div>
                                            <span className={cn(
                                                "font-medium tabular-nums shrink-0 whitespace-nowrap text-right",
                                                typeof calcBuyPrice === 'number'
                                                    ? currentMode === 'manual'
                                                        ? "text-pink-700 dark:text-pink-400 font-semibold"
                                                        : currentMode === 'risk'
                                                            ? "text-amber-700 dark:text-amber-400 font-semibold"
                                                            : currentMode === 'quality'
                                                                ? "text-purple-700 dark:text-purple-400 font-semibold"
                                                                : "text-blue-700 dark:text-blue-400 font-semibold"
                                                    : ""
                                            )}>
                                                {typeof calcBuyPrice === 'number' ? formatCurrency(calcBuyPrice, stock.currency, false) : '-'}
                                            </span>
                                        </div>
                                    );
                                })()}
                                <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                    <span className="text-muted-foreground">Zielkurs 5 J</span>
                                    <span className="font-medium tabular-nums text-foreground">
                                        {calcFuturePrice !== null && calcFuturePrice > 0 ? formatCurrency(calcFuturePrice, stock.currency, false) : '-'}
                                    </span>
                                </div>
                                {supportZones && supportZones.length > 0 && (() => {
                                    const activeLiveZone = supportZones.find(z => Boolean(z.badgeText)) || null;
                                    const z1 = supportZones.find(z => z.id === 'zone1') || supportZones[0];
                                    const z2 = supportZones.find(z => z.id === 'zone2');
                                    const z3 = supportZones.find(z => z.id === 'zone3');
                                    const limitForZone = displayTargetPrice || stock.targetPrice || 0;
                                    const limitMatchedZone = limitForZone > 0
                                        ? (z3 && limitForZone <= z3.maxPrice
                                            ? z3
                                            : z2 && limitForZone <= z2.maxPrice
                                                ? z2
                                                : z1 && limitForZone <= z1.maxPrice
                                                    ? z1
                                                    : null)
                                        : null;
                                    const displayZone = activeLiveZone || limitMatchedZone || z1;
                                    const curLabel = stock.currency === 'GBp' ? 'GBP' : stock.currency;
                                    const zoneMeta =
                                        displayZone.id === 'zone3'
                                            ? {
                                                rowLabel: 'Kaufzone 3',
                                                pillLabel: 'Crash',
                                                cls: 'text-rose-800 dark:text-rose-300 bg-rose-500/15 border-rose-500/35',
                                                priceCls: 'text-rose-700 dark:text-rose-400 font-semibold'
                                            }
                                            : displayZone.id === 'zone2'
                                                ? {
                                                    rowLabel: 'Kaufzone 2',
                                                    pillLabel: 'Nachkauf',
                                                    cls: 'text-amber-800 dark:text-amber-300 bg-amber-500/15 border-amber-500/35',
                                                    priceCls: 'text-amber-700 dark:text-amber-400 font-semibold'
                                                }
                                                : {
                                                    rowLabel: 'Kaufzone 1',
                                                    pillLabel: 'Einstieg',
                                                    cls: 'text-emerald-800 dark:text-emerald-300 bg-emerald-500/15 border-emerald-500/35',
                                                    priceCls: 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                                };
                                    const isLiveInZone = Boolean(activeLiveZone);
                                    const curPriceForZone = stock.currentPrice || 0;
                                    const zoneDistanceLabel = curPriceForZone > 0
                                        ? (isLiveInZone
                                            ? 'Im Bereich'
                                            : curPriceForZone > displayZone.maxPrice && displayZone.maxPrice > 0
                                                ? `Noch ${(((displayZone.maxPrice - curPriceForZone) / curPriceForZone) * 100).toFixed(1)} % bis Zone`
                                                : curPriceForZone < displayZone.minPrice
                                                    ? 'Unter Zone'
                                                    : 'Im Bereich')
                                        : null;
                                    return (
                                        <div
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                navigate(`/fair-value?stock=${encodeURIComponent(String(stock.symbol || stock.id))}`);
                                            }}
                                            className="flex justify-between items-center gap-2 py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm cursor-pointer hover:bg-accent/40 rounded px-1.5 -mx-1.5 transition-colors flex-wrap sm:flex-nowrap"
                                            title={isLiveInZone
                                                ? `Aktueller Kurs liegt direkt in ${zoneMeta.rowLabel} · ${zoneMeta.pillLabel} · Klick öffnet Fairer-Wert-Rechner`
                                                : `${zoneMeta.rowLabel} · ${zoneMeta.pillLabel} · Klick öffnet Unterstützungs- & Kaufzonen im Fairer-Wert-Rechner`}
                                        >
                                            <div className="flex items-center gap-x-2 gap-y-1 min-w-0 flex-wrap">
                                                <span className="w-24 lg:w-28 shrink-0 text-muted-foreground">{zoneMeta.rowLabel}</span>
                                                <span className={cn(unifiedPillBase, zoneMeta.cls)}>
                                                    <Radar className="size-3 shrink-0" />
                                                    <span>{zoneMeta.pillLabel}</span>
                                                    {isLiveInZone && <span className="size-1.5 rounded-full bg-current ml-auto animate-pulse shrink-0" />}
                                                </span>
                                                {zoneDistanceLabel && (
                                                    <span className={cn("text-xs font-mono font-semibold tabular-nums whitespace-nowrap", zoneMeta.priceCls)}>
                                                        {zoneDistanceLabel}
                                                    </span>
                                                )}
                                            </div>
                                            <span className={cn(
                                                "font-mono tabular-nums whitespace-nowrap shrink-0",
                                                zoneMeta.priceCls
                                            )}>
                                                {displayZone.id === 'zone3'
                                                    ? `≤ ${displayZone.maxPrice.toFixed(2)} ${curLabel}`
                                                    : `${displayZone.minPrice.toFixed(2)} – ${displayZone.maxPrice.toFixed(2)} ${curLabel}`}
                                            </span>
                                        </div>
                                    );
                                })()}
                                {position && position.shares > 0 && calcFuturePrice !== null && calcFuturePrice > 0 && (() => {
                                    const invested = position.shares * position.buyPriceAvg;
                                    const expectedVal = position.shares * calcFuturePrice;
                                    const expectedGain = expectedVal - invested;
                                    const gainPct = invested > 0 ? (expectedGain / invested) * 100 : 0;
                                    const curPrice = stock.currentPrice || 0;
                                    const cagr = (curPrice > 0 && calcFuturePrice > 0)
                                        ? (Math.pow(calcFuturePrice / curPrice, 0.2) - 1) * 100
                                        : 0;

                                    return (
                                        <div className="flex justify-between items-center py-1.5 md:py-2 landscape:py-1 border border-emerald-500/30 dark:border-emerald-500/20 text-xs sm:text-sm bg-emerald-500/15 dark:bg-emerald-500/10 px-2.5 rounded-lg mt-1 shadow-2xs">
                                            <div className="flex flex-col">
                                                <span className="text-emerald-900 dark:text-emerald-300 font-bold text-xs">Gewinn 5 J Bestand</span>
                                                <span className="text-xs text-emerald-800/80 dark:text-muted-foreground">~{cagr.toFixed(1)}% p.a. ab heute</span>
                                            </div>
                                            <div className="text-right">
                                                <span className="font-bold text-emerald-800 dark:text-emerald-400 font-mono text-xs sm:text-sm">
                                                    {expectedGain >= 0 ? '+' : ''}{formatCurrency(expectedGain, stock.currency, false)}
                                                </span>
                                                <span className="block text-xs text-emerald-700 dark:text-emerald-400/90 font-semibold font-mono">
                                                    {gainPct >= 0 ? '+' : ''}{gainPct.toFixed(1)}%
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </>
                        );
                    })()}
                </div>
            </div>

            {/* Zeile 2 Links: Quick Links (einklappbar, gleiche Höhe wie Notizen wenn beide aufgeklappt) */}
            <div className={cn("order-3", !isQuickLinksCollapsed && !isNotesCollapsed ? "h-full" : "self-start")}>
                <div className={cn(
                    "bg-card border border-border rounded-xl p-4 md:p-6 shadow-sm flex flex-col justify-start overflow-hidden",
                    !isQuickLinksCollapsed && !isNotesCollapsed && "h-full"
                )}>
                    <div
                        onClick={toggleQuickLinksCollapsed}
                        className={cn(
                            "flex items-center justify-between gap-2 cursor-pointer select-none",
                            !isQuickLinksCollapsed && "mb-3 md:mb-4"
                        )}
                    >
                        <h3 className="font-bold text-base md:text-lg flex items-center gap-1.5 md:gap-2">
                            <Link2 className="size-4 md:size-5 text-blue-500 shrink-0" />
                            <span>Quick Links</span>
                            {stock?.quickLinks && stock.quickLinks.length > 0 && (
                                <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-muted text-muted-foreground tabular-nums">
                                    {stock.quickLinks.length}
                                </span>
                            )}
                        </h3>
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); toggleQuickLinksCollapsed(); }}
                            className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-border/70 bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
                            title={isQuickLinksCollapsed ? "Quick Links aufklappen" : "Quick Links einklappen"}
                            aria-label={isQuickLinksCollapsed ? "Quick Links aufklappen" : "Quick Links einklappen"}
                        >
                            {isQuickLinksCollapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
                        </button>
                    </div>
                    {!isQuickLinksCollapsed && (
                    <div className="space-y-3 flex-1">
                        {/* Input for adding new links */}
                        <div className="flex gap-2">
                            <input
                                type="url"
                                placeholder="URL einfügen oder reinziehen..."
                                className="flex-1 px-3 py-2 text-xs sm:text-sm rounded-lg border border-border bg-background/50 focus:outline-none focus:ring-2 focus:ring-primary/20"
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && stock && e.currentTarget.value.trim()) {
                                        const url = e.currentTarget.value.trim();
                                        addQuickLink(stock.id, url);
                                        e.currentTarget.value = '';
                                    }
                                }}
                            />
                            <button
                                onClick={(e) => {
                                    const input = e.currentTarget.previousElementSibling as HTMLInputElement;
                                    if (stock && input.value.trim()) {
                                        addQuickLink(stock.id, input.value.trim());
                                        input.value = '';
                                    }
                                }}
                                className="px-3 md:px-4 py-2 text-xs sm:text-sm bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors whitespace-nowrap"
                            >
                                + Hinzufügen
                            </button>
                        </div>

                        {/* List of saved links */}
                        {stock?.quickLinks && stock.quickLinks.length > 0 && (
                            <div className="space-y-2">
                                {stock.quickLinks.map((link: any) => (
                                    <div
                                        key={link.id}
                                        className="flex items-center gap-2 p-2 rounded-lg bg-muted/30 hover:bg-muted/50 transition-colors group"
                                    >
                                        <a
                                            href={link.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="flex-1 text-xs sm:text-sm text-primary hover:underline truncate"
                                        >
                                            {link.label || link.url}
                                        </a>
                                        <button
                                            onClick={() => removeQuickLink(stock.id, link.id)}
                                            className="p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md transition-all opacity-70 hover:opacity-100"
                                            title="Link entfernen"
                                        >
                                            <Trash2 className="size-4" />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}

                        {/* Empty state */}
                        {(!stock?.quickLinks || stock.quickLinks.length === 0) && (
                            <div className="flex items-center justify-center text-center py-6 px-4">
                                <p className="text-xs sm:text-sm text-muted-foreground">
                                    Keine Links gespeichert.<br />
                                    Füge Chart- oder Finanz-URLs hinzu.
                                </p>
                            </div>
                        )}
                    </div>
                    )}
                </div>
            </div>

            {/* Zeile 1 Rechts: Stammdaten (streckt sich sauber auf exakt dieselbe Höhe wie Kursdaten → symmetrisches Kreuz) */}
            <div className="order-2 h-full">
                {/* Stammdaten */}
                <div className="bg-card border border-border rounded-xl p-4 md:p-6 shadow-sm flex flex-col justify-start h-full overflow-hidden space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2 md:mb-4 landscape:mb-1">
                        <div className="flex items-center gap-1.5 md:gap-2">
                            <Layers className="size-4 md:size-5 text-blue-500 shrink-0" />
                            <h3 className="font-bold text-base md:text-lg landscape:text-xs">Stammdaten</h3>
                        </div>
                    </div>

                    {/* Bereich 1: Basisdaten */}
                    <div
                        onClick={() => navigateToEditSection('stammdaten')}
                        className="group/sec cursor-pointer transition-colors"
                        title="Basisdaten bearbeiten (Öffnet Stammdaten)"
                    >
                        <div className="flex items-center justify-between pb-1 mb-1 border-b border-border/70 group-hover/sec:border-primary/50 transition-colors">
                            <span className="text-xs sm:text-sm font-semibold text-primary flex items-center gap-1.5 transition-colors">
                                <TrendingUp className="size-3.5 text-blue-400 shrink-0" />
                                Basisdaten
                            </span>
                            <Pencil className="size-3 text-muted-foreground group-hover/sec:text-primary transition-colors opacity-60 group-hover/sec:opacity-100" />
                        </div>
                        <div>
                            <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                <span className="text-muted-foreground">Name</span>
                                <span className="font-medium text-foreground text-right truncate max-w-[180px] sm:max-w-[240px]">{stock.name}</span>
                            </div>
                            <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                <span className="text-muted-foreground">Symbol</span>
                                <span className="font-medium font-mono text-foreground">{stock.symbol}</span>
                            </div>
                            <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                <span className="text-muted-foreground">ISIN</span>
                                <span className="font-medium font-mono text-foreground">{stock.isin || '-'}</span>
                            </div>
                            <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                <span className="text-muted-foreground">Typ</span>
                                <span className="font-medium capitalize text-foreground">{stock.type || 'Aktie'}</span>
                            </div>
                            <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                <span className="text-muted-foreground">Währung</span>
                                <span className="font-medium text-foreground">{stock.currency}</span>
                            </div>
                        </div>
                    </div>

                    {/* Bereich 2: Bewertung & Kennzahlen */}
                    <div
                        onClick={() => navigateToEditSection('kursdaten')}
                        className="group/sec cursor-pointer transition-colors"
                        title="Bewertung & Kennzahlen bearbeiten (Öffnet Kursdaten)"
                    >
                        <div className="flex items-center justify-between pb-1 mb-1 border-b border-border/70 group-hover/sec:border-primary/50 transition-colors">
                            <span className="text-xs sm:text-sm font-semibold text-primary flex items-center gap-1.5 transition-colors">
                                <BarChart3 className="size-3.5 text-blue-400 shrink-0" />
                                Bewertung & Kennzahlen
                                <InfoHelp title="Bewertung & Kennzahlen" items={[{ term: "KGV (P/E)", text: "Kurs-Gewinn-Verhältnis: Kurs geteilt durch den Gewinn pro Aktie der letzten 12 Monate. Niedrig bedeutet günstiger bewertet, hoch bedeutet, dass der Markt starkes Wachstum erwartet. Steht \"(Fwd)\" dahinter, ist es das erwartete KGV auf Basis der Gewinnschätzung fürs nächste Jahr." }, { term: "KCV (P/CF)", text: "Kurs-Cashflow-Verhältnis: Marktwert geteilt durch den operativen Cashflow. Funktioniert wie das KGV, ist aber weniger anfällig für Buchhaltungseffekte. Auch hier gilt: niedriger heisst günstiger." }, { term: "Einordnung", text: "Vergleiche Kennzahlen nur innerhalb derselben Branche und immer zusammen mit dem Wachstum. Forward-KGV und PEG findest du im Fairen-Wert-Rechner." }]} />
                            </span>
                            <Pencil className="size-3 text-muted-foreground group-hover/sec:text-primary transition-colors opacity-60 group-hover/sec:opacity-100" />
                        </div>
                        <div>
                            <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                <span className="text-muted-foreground">KGV (P/E)</span>
                                <span className="font-medium text-foreground tabular-nums">
                                    {stock.trailingPE
                                        ? stock.trailingPE.toFixed(2)
                                        : (stock.forwardPE ? `${stock.forwardPE.toFixed(2)} (Fwd)` : (stock.eps && stock.eps > 0 ? (stock.currentPrice / stock.eps).toFixed(2) : '-'))}
                                </span>
                            </div>
                            <div className="flex justify-between py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                <span className="text-muted-foreground">KCV (P/CF)</span>
                                <span className="font-medium text-foreground tabular-nums">
                                    {stock.kcv ? stock.kcv.toFixed(2) : '-'}
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* Bereich 3: Dividenden & Termine */}
                    <div
                        onClick={() => navigateToEditSection('termine')}
                        className="group/sec cursor-pointer transition-colors"
                        title="Dividenden & Termine bearbeiten (Öffnet direkt auf Höhe von Terminen)"
                    >
                        <div className="flex items-center justify-between pb-1 mb-1 border-b border-border/70 group-hover/sec:border-primary/50 transition-colors">
                            <span className="text-xs sm:text-sm font-semibold text-primary flex items-center gap-1.5 transition-colors">
                                <Calendar className="size-3.5 text-blue-400 shrink-0" />
                                Dividenden & Termine
                                <InfoHelp title="Dividenden & Termine" items={[{ term: "Div. Frequenz", text: "Wie oft die Dividende ausgezahlt wird: monatlich, quartalsweise, halbjährlich oder jährlich." }, { term: "Div. Rendite", text: "Jahresdividende im Verhältnis zum Kurs. \"% Kurs\" bezieht sich auf den aktuellen Kurs. \"% Käufe\" bezieht sich auf deinen durchschnittlichen Kaufpreis. Der CHF-Betrag ist die erwartete Jahresdividende für deinen Bestand in Franken, ohne Abzug von Steuern." }, { term: "Nächster Ex-Tag", text: "Ab diesem Tag wird die Aktie ohne die nächste Dividende gehandelt. Die Dividende bekommt, wer die Aktie vor dem Ex-Tag besitzt." }, { term: "Nächster Zahltag", text: "Tag, an dem die Dividende ausgezahlt wird. Auf deinem Konto kann sie beim Broker einige Tage später erscheinen." }, { term: "Wichtige Termine", text: "Hier eingetragene Termine wie Quartalszahlen oder Hauptversammlung lösen 1 Tag vorher den rot blinkenden Termin-Warnmelder links in der Seitenleiste aus." }]} />
                            </span>
                            <Pencil className="size-3 text-muted-foreground group-hover/sec:text-primary transition-colors opacity-60 group-hover/sec:opacity-100" />
                        </div>
                        <div>
                            <div className="flex justify-between items-center py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                <span className="text-muted-foreground">Div. Frequenz</span>
                                <span className="font-medium capitalize text-foreground">
                                    {stock.dividendFrequency && stock.dividendFrequency !== 'none' ? (
                                        stock.dividendFrequency === 'quarterly' ? 'Quartalsweise' :
                                            stock.dividendFrequency === 'monthly' ? 'Monatlich' :
                                                stock.dividendFrequency === 'semi-annually' ? 'Halbjährlich' : 'Jährlich'
                                    ) : '-'}
                                </span>
                            </div>
                            <div className="flex justify-between items-center py-1 md:py-1.5 landscape:py-0.5 border-b border-border/50 text-xs sm:text-sm">
                                <span className="text-muted-foreground">Div. Rendite</span>
                                <span className="font-medium text-right">
                                    {(() => {
                                        const pos = positions.find(p => p.stockId === stock.id);
                                        const freqFactor = stock.dividendFrequency === 'quarterly' ? 4 : stock.dividendFrequency === 'semi-annually' ? 2 : stock.dividendFrequency === 'monthly' ? 12 : 1;
                                        const annualPayout = (stock.dividendAmount && stock.dividendAmount > 0) ? stock.dividendAmount * freqFactor : 0;
                                        const yieldCost = (annualPayout > 0 && pos && pos.buyPriceAvg > 0) ? (annualPayout / pos.buyPriceAvg) * 100 : null;
                                        const marketYield = (annualPayout > 0 && stock.currentPrice > 0) ? (annualPayout / stock.currentPrice) * 100 : (stock.dividendYield || null);

                                        let annualDividendNative = 0;
                                        if (pos && pos.shares > 0) {
                                            if (annualPayout > 0) {
                                                annualDividendNative = annualPayout * pos.shares;
                                            } else if (marketYield) {
                                                annualDividendNative = pos.shares * stock.currentPrice * (marketYield / 100);
                                            }
                                        }
                                        const divCurrency = stock.dividendCurrency || stock.currency;
                                        const annualDividendCHF = annualDividendNative > 0 ? convertToCHF(annualDividendNative, divCurrency) : 0;

                                        if (!marketYield && !yieldCost && annualDividendCHF === 0) return '-';

                                        if (yieldCost !== null && marketYield !== null && Math.abs(yieldCost - marketYield) > 0.01) {
                                            return (
                                                <div className="flex flex-col items-end leading-tight gap-0.5">
                                                    <span className="font-medium text-foreground/80 tabular-nums">{marketYield.toFixed(2)}% Kurs</span>
                                                    <span className="font-bold text-green-600 dark:text-green-400 tabular-nums">{yieldCost.toFixed(2)}% Käufe</span>
                                                    {annualDividendCHF > 0 && (
                                                        <span className="font-bold text-green-600 dark:text-green-400 tabular-nums" title={`Erwartete Jahresdividende für ${pos?.shares} Stk.: ${annualDividendCHF.toFixed(2)} CHF`}>
                                                            {annualDividendCHF.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                                        </span>
                                                    )}
                                                </div>
                                            );
                                        }

                                        return (
                                            <div className="flex flex-col items-end leading-tight gap-0.5">
                                                <span className="font-medium text-foreground/80 tabular-nums">{(marketYield ?? yieldCost)?.toFixed(2)}% Kurs</span>
                                                {annualDividendCHF > 0 && (
                                                    <span className="font-bold text-green-600 dark:text-green-400 tabular-nums" title={`Erwartete Jahresdividende für ${pos?.shares} Stk.: ${annualDividendCHF.toFixed(2)} CHF`}>
                                                        {annualDividendCHF.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                                    </span>
                                                )}
                                            </div>
                                        );
                                    })()}
                                </span>
                            </div>
                            {/* Chronologisch sortierte Termine: Quartalszahlen (Yahoo & Manuell), sonstige Termine, Nächster Ex-Tag & Nächster Zahltag */}
                            {(() => {
                                type ScheduleItem = {
                                    key: string;
                                    kind: 'earnings' | 'manual' | 'ex' | 'pay';
                                    label: string;
                                    isoDate: string | null;
                                    displayDate: string;
                                    source?: 'Yahoo' | 'Manuell';
                                    eventId?: string;
                                    note?: string;
                                };

                                const manualEvents = stock.importantEvents || [];
                                const hasManualEarnings = manualEvents.some((ev: { title: string }) => /quartal/i.test(ev.title));
                                const items: ScheduleItem[] = [];

                                if (stock.earningsDate && stock.earningsDate !== stock.earningsDateDismissed && !hasManualEarnings) {
                                    items.push({
                                        key: `yahoo-earnings-${stock.earningsDate}`,
                                        kind: 'earnings',
                                        label: 'Quartalszahlen',
                                        isoDate: stock.earningsDate,
                                        displayDate: formatEventDateCH(stock.earningsDate),
                                        source: 'Yahoo'
                                    });
                                }

                                for (const ev of manualEvents) {
                                    items.push({
                                        key: `manual-${ev.id}`,
                                        kind: /quartal/i.test(ev.title) ? 'earnings' : 'manual',
                                        label: ev.title,
                                        isoDate: ev.date,
                                        displayDate: formatEventDateCH(ev.date),
                                        source: 'Manuell',
                                        eventId: ev.id,
                                        note: ev.note
                                    });
                                }

                                items.push({
                                    key: 'next-ex-date',
                                    kind: 'ex',
                                    label: 'Nächster Ex-Tag',
                                    isoDate: upcomingDividendDates.exDateIso,
                                    displayDate: upcomingDividendDates.exDate
                                });

                                items.push({
                                    key: 'next-pay-date',
                                    kind: 'pay',
                                    label: 'Nächster Zahltag',
                                    isoDate: upcomingDividendDates.payDateIso,
                                    displayDate: upcomingDividendDates.payDate
                                });

                                const kindPriority: Record<ScheduleItem['kind'], number> = {
                                    earnings: 0,
                                    manual: 1,
                                    ex: 2,
                                    pay: 3
                                };

                                items.sort((a, b) => {
                                    if (a.isoDate && b.isoDate) {
                                        const cmp = a.isoDate.localeCompare(b.isoDate);
                                        if (cmp !== 0) return cmp;
                                        return kindPriority[a.kind] - kindPriority[b.kind];
                                    }
                                    if (a.isoDate) return -1;
                                    if (b.isoDate) return 1;
                                    return kindPriority[a.kind] - kindPriority[b.kind];
                                });

                                return items.map((item, idx) => {
                                    const isEventRow = item.kind === 'earnings' || item.kind === 'manual';
                                    const days = isEventRow && item.isoDate ? getDaysUntilEvent(item.isoDate) : null;
                                    const isUrgent = days !== null && days >= 0 && days <= 3;
                                    const isPast = days !== null && days < 0;
                                    const isLast = idx === items.length - 1;

                                    if (isEventRow) {
                                        const isNoteOpen = Boolean(item.eventId && activeNoteEventId === item.eventId);
                                        return (
                                            <div
                                                key={item.key}
                                                onClick={(e) => e.stopPropagation()}
                                                className={cn(
                                                    "py-1 md:py-1.5 landscape:py-0.5 text-xs sm:text-sm cursor-default",
                                                    !isLast && "border-b border-border/50",
                                                    isUrgent && "bg-red-500/10 -mx-1.5 px-1.5 rounded-md"
                                                )}
                                            >
                                                <div className="flex justify-between items-center gap-2">
                                                    <div className="flex items-center gap-1.5 min-w-0">
                                                        <span className={cn(
                                                            "truncate",
                                                            isUrgent ? "font-semibold text-red-500 dark:text-red-400" : "text-muted-foreground"
                                                        )}>
                                                            {item.label}
                                                        </span>
                                                        {item.source && (
                                                            <span className={cn(
                                                                "h-5 px-1.5 py-0 inline-flex items-center justify-center leading-none rounded text-xs font-medium shrink-0 border",
                                                                item.source === 'Yahoo'
                                                                    ? "bg-blue-500/10 border-blue-500/30 text-blue-600 dark:text-blue-400"
                                                                    : "bg-muted/50 border-border/70 text-muted-foreground"
                                                            )}>
                                                                {item.source}
                                                            </span>
                                                        )}
                                                        {item.eventId && (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    if (isNoteOpen) {
                                                                        setActiveNoteEventId(null);
                                                                    } else {
                                                                        setActiveNoteEventId(item.eventId!);
                                                                        setEditingEventNote(item.note || '');
                                                                    }
                                                                }}
                                                                className={cn(
                                                                    "h-5 w-5 inline-flex items-center justify-center rounded transition-colors cursor-pointer shrink-0",
                                                                    item.note || isNoteOpen
                                                                        ? "text-purple-500 dark:text-purple-400 bg-purple-500/15 hover:bg-purple-500/25"
                                                                        : "text-muted-foreground hover:text-purple-500 hover:bg-purple-500/10"
                                                                )}
                                                                title={item.note ? `Notiz: ${item.note}` : 'Notiz hinzufügen oder zu Persönlichen Notizen springen'}
                                                                aria-label="Termin-Notiz"
                                                            >
                                                                <FileText className="size-3" />
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                if (item.source === 'Yahoo' && item.isoDate) {
                                                                    updateStock(stock.id, { earningsDateDismissed: item.isoDate });
                                                                } else if (item.eventId) {
                                                                    handleDeleteImportantEvent(item.eventId);
                                                                }
                                                            }}
                                                            className="h-5 w-5 inline-flex items-center justify-center rounded text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer shrink-0"
                                                            title={item.source === 'Yahoo' ? 'Yahoo-Termin ausblenden' : 'Termin entfernen'}
                                                            aria-label={item.source === 'Yahoo' ? 'Yahoo-Termin ausblenden' : 'Termin entfernen'}
                                                        >
                                                            <X className="size-3" />
                                                        </button>
                                                    </div>
                                                    <div className="flex items-center gap-2 shrink-0">
                                                        {days !== null && (
                                                            <span className={cn(
                                                                "text-xs font-bold tabular-nums",
                                                                (isUrgent || isPast) ? "text-red-500 dark:text-red-400" : "text-muted-foreground"
                                                            )}>
                                                                {formatEventCountdown(days)}
                                                            </span>
                                                        )}
                                                        <span className={cn(
                                                            "font-medium tabular-nums",
                                                            isPast ? "text-red-500 dark:text-red-400" : "text-foreground dark:text-white"
                                                        )}>
                                                            {item.displayDate}
                                                        </span>
                                                    </div>
                                                </div>

                                                {isNoteOpen && item.eventId && (
                                                    <div className="mt-1.5 p-2 rounded-lg border border-purple-500/30 bg-purple-500/5 space-y-1.5">
                                                        <textarea
                                                            rows={3}
                                                            value={editingEventNote}
                                                            onChange={(e) => setEditingEventNote(e.target.value)}
                                                            placeholder="Notiz zu diesem Termin..."
                                                            className="w-full px-2 py-1.5 rounded-md border border-input bg-background text-foreground text-xs leading-relaxed resize-y"
                                                            aria-label="Notiz zum Termin"
                                                        />
                                                        <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                                            <button
                                                                type="button"
                                                                onClick={handleJumpToNotes}
                                                                className="h-7 px-2 py-0 inline-flex items-center justify-center gap-1 leading-none rounded-md border border-purple-500/40 bg-purple-500/15 hover:bg-purple-500/25 text-purple-600 dark:text-purple-400 text-xs font-medium transition-colors cursor-pointer"
                                                            >
                                                                <FileText className="size-3 shrink-0" />
                                                                <span>Zu Persönliche Notizen</span>
                                                            </button>
                                                            <div className="flex items-center gap-1.5">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleSaveImportantEventNote(item.eventId!)}
                                                                    className="h-7 px-2.5 py-0 inline-flex items-center justify-center leading-none rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold transition-colors cursor-pointer"
                                                                >
                                                                    Speichern
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setActiveNoteEventId(null)}
                                                                    className="h-7 px-2 py-0 inline-flex items-center justify-center leading-none rounded-md border border-border bg-background hover:bg-muted text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                                                                >
                                                                    Schliessen
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    }

                                    return (
                                        <div
                                            key={item.key}
                                            className={cn(
                                                "flex justify-between items-center py-1 md:py-1.5 landscape:py-0.5 text-xs sm:text-sm",
                                                !isLast && "border-b border-border/50"
                                            )}
                                        >
                                            <span className="text-muted-foreground">{item.label}</span>
                                            <span className="font-medium text-foreground dark:text-white tabular-nums">{item.displayDate}</span>
                                        </div>
                                    );
                                });
                            })()}

                            {/* Neuen Termin eintragen (Quartalszahlen, HV etc. — löst 1 Tag vorher den roten Warnmelder links aus) */}
                            <div
                                className="border-t border-border/50 pt-1.5 mt-1 space-y-1.5 cursor-default"
                                onClick={(e) => e.stopPropagation()}
                            >
                                <div className="flex justify-end items-center">
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setIsAddingEvent(prev => !prev);
                                        }}
                                        className="h-6 px-2 py-0 inline-flex items-center justify-center gap-1 leading-none text-xs font-semibold rounded-md border border-border bg-muted/40 hover:bg-muted text-foreground transition-colors cursor-pointer"
                                        title="Neuen Termin wie Quartalszahlen eintragen"
                                    >
                                        <Plus className="size-3 shrink-0" />
                                        <span>Termin</span>
                                    </button>
                                </div>

                                {isAddingEvent && (
                                    <div className="p-2 rounded-lg border border-border bg-muted/30 space-y-2">
                                        <div className="flex items-center gap-1 flex-wrap">
                                            {EVENT_TITLE_PRESETS.map(preset => (
                                                <button
                                                    key={preset}
                                                    type="button"
                                                    onClick={() => setNewEventTitle(preset)}
                                                    className={cn(
                                                        "h-6 px-2 py-0 inline-flex items-center justify-center leading-none rounded border text-xs font-medium transition-colors cursor-pointer",
                                                        newEventTitle === preset
                                                            ? "bg-primary/15 border-primary/50 text-primary"
                                                            : "bg-background/80 border-border text-muted-foreground hover:text-foreground"
                                                    )}
                                                >
                                                    {preset}
                                                </button>
                                            ))}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <input
                                                type="date"
                                                value={newEventDate}
                                                onChange={(e) => setNewEventDate(e.target.value)}
                                                className="h-7 px-2 py-0 rounded-md border border-input bg-background text-foreground text-xs font-mono"
                                                aria-label="Termin-Datum"
                                            />
                                            <input
                                                type="text"
                                                value={newEventTitle}
                                                onChange={(e) => setNewEventTitle(e.target.value)}
                                                placeholder="z. B. Quartalszahlen"
                                                className="flex-1 min-w-[120px] h-7 px-2 py-0 rounded-md border border-input bg-background text-foreground text-xs"
                                                aria-label="Termin-Bezeichnung"
                                            />
                                            <button
                                                type="button"
                                                onClick={handleAddImportantEvent}
                                                disabled={!newEventDate}
                                                className="h-7 px-2.5 py-0 inline-flex items-center justify-center leading-none rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-45 disabled:cursor-not-allowed text-xs font-semibold transition-colors cursor-pointer"
                                            >
                                                Speichern
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setIsAddingEvent(false)}
                                                className="h-7 px-2 py-0 inline-flex items-center justify-center leading-none rounded-md border border-border bg-background hover:bg-muted text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                                            >
                                                Abbrechen
                                            </button>
                                        </div>
                                        <input
                                            type="text"
                                            value={newEventNote}
                                            onChange={(e) => setNewEventNote(e.target.value)}
                                            placeholder="Optionale Notiz zum Termin (z. B. Details, Sonderdividende...)"
                                            className="w-full h-7 px-2 py-0 rounded-md border border-input bg-background text-foreground text-xs"
                                            aria-label="Optionale Notiz zum Termin"
                                        />
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Zeile 2 Rechts: Persönliche Notizen & Analyse (einklappbar, wächst automatisch mit Inhalt & passt sich Quick Links an) */}
            <div ref={notesCardRef} className={cn("order-4", !isQuickLinksCollapsed && !isNotesCollapsed ? "h-full" : "self-start")}>
                <div className={cn(
                    "bg-card border rounded-xl p-4 md:p-6 shadow-sm flex flex-col justify-start overflow-hidden transition-all duration-300",
                    notesHighlight ? "border-purple-500 ring-2 ring-purple-500/40" : "border-border",
                    !isQuickLinksCollapsed && !isNotesCollapsed && "h-full"
                )}>
                    <div
                        onClick={toggleNotesCollapsed}
                        className={cn(
                            "flex items-center justify-between gap-2 cursor-pointer select-none",
                            !isNotesCollapsed && "mb-3 md:mb-4"
                        )}
                    >
                        <h3 className="font-bold text-base md:text-lg flex items-center gap-1.5 md:gap-2 min-w-0">
                            <Save className="size-4 md:size-5 text-purple-500 shrink-0" />
                            <span className="truncate">Persönliche Notizen &amp; Analyse</span>
                        </h3>
                        <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                            {!isNotesCollapsed && (
                                <button
                                    type="button"
                                    onClick={handleSaveNotes}
                                    className={cn(
                                        'h-7 inline-flex items-center justify-center px-3 py-0 rounded-lg font-bold text-xs leading-none transition-all cursor-pointer whitespace-nowrap',
                                        isSaving
                                            ? 'bg-green-500 text-white'
                                            : 'bg-primary text-primary-foreground hover:bg-primary/90'
                                    )}
                                >
                                    {isSaving ? 'Gespeichert!' : 'Speichern'}
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={toggleNotesCollapsed}
                                className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-border/70 bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
                                title={isNotesCollapsed ? "Notizen aufklappen" : "Notizen einklappen"}
                                aria-label={isNotesCollapsed ? "Notizen aufklappen" : "Notizen einklappen"}
                            >
                                {isNotesCollapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
                            </button>
                        </div>
                    </div>
                    {!isNotesCollapsed && (
                        <>
                            <textarea
                                ref={notesTextareaRef}
                                value={notes}
                                onChange={(e) => setNotes(e.target.value)}
                                placeholder="Schreiben Sie hier Ihre Gedanken zur Aktie (z.B. Kaufgrund, Burggraben, Risiken)..."
                                className="min-h-[180px] grow shrink-0 basis-auto w-full p-3 md:p-4 text-xs sm:text-sm leading-relaxed rounded-lg border border-border bg-background/50 resize-none overflow-y-auto focus:outline-none focus:ring-2 focus:ring-primary/20"
                            />
                            <p className="text-xs text-muted-foreground mt-2">
                                * Notizen werden nur lokal gespeichert.
                            </p>
                        </>
                    )}
                </div>
            </div>
    </div>

            {/* NEW: ETF Allocation & Top-10 Holdings Breakdown */}
            {stock.type === 'etf' && !/=F$/i.test(stock.symbol) && stock.sector !== 'Edelmetalle' && stock.sector !== 'Rohstoffe' && (() => {
                // FALLBACK LOGIC (View-Time)
                const fallback = getFallbackAllocation(stock) || FALLBACK_ALLOCATIONS[stock.symbol];
                const effectiveSectorWeights = stock.sectorWeights || fallback?.sectorWeights;
                const effectiveCountryWeights = stock.countryWeights || fallback?.countryWeights;
                const effectiveTopHoldings = etfHoldingsResult?.holdings || fallback?.topHoldings || null;
                const top10Sum = effectiveTopHoldings
                    ? effectiveTopHoldings.reduce((acc, h) => acc + (h.weight || 0), 0)
                    : 0;
                const maxHoldingWeight = effectiveTopHoldings && effectiveTopHoldings.length > 0
                    ? Math.max(...effectiveTopHoldings.map(h => h.weight || 0), 1)
                    : 1;
                const totalHoldingsApprox = etfHoldingsResult?.totalHoldingsApprox || fallback?.totalHoldingsApprox;

                // Normalize Helper
                const normalizeCountry = (country: string) => {
                    if (!country) return 'Unbekannt';
                    const c = country.toLowerCase().trim();
                    if (c === 'united states' || c === 'usa' || c === 'us') return 'USA';
                    if (c === 'united kingdom' || c === 'uk') return 'Grossbritannien';
                    if (c === 'switzerland' || c === 'ch') return 'Schweiz';
                    if (c === 'germany' || c === 'de') return 'Deutschland';
                    // Add simple capitalization fallback
                    return country.charAt(0).toUpperCase() + country.slice(1).toLowerCase();
                };

                return (
                    <div className="space-y-6">
                        {/* Top-10-Positionen im ETF */}
                        {(etfHoldingsLoading && !effectiveTopHoldings) && (
                            <div className="bg-card border border-border rounded-xl p-4 text-xs text-muted-foreground flex items-center gap-2">
                                <Layers className="size-4 text-emerald-500 animate-pulse shrink-0" />
                                <span>Lade Top-10-Positionen im ETF…</span>
                            </div>
                        )}

                        {effectiveTopHoldings && effectiveTopHoldings.length > 0 && (
                            <div className="bg-card border border-border rounded-xl p-4 md:p-6 shadow-sm space-y-4 iphone-landscape-section">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h3 className="font-bold text-base md:text-lg flex items-center gap-2">
                                            <Layers className="size-4 md:size-5 text-emerald-500 shrink-0" />
                                            <span>Top-10-Positionen im ETF</span>
                                        </h3>
                                        <span className={cn(
                                            "h-7 px-2.5 py-0 inline-flex items-center leading-none rounded-lg border text-xs font-semibold whitespace-nowrap",
                                            etfHoldingsResult?.source === 'yahoo_live'
                                                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/35"
                                                : etfHoldingsResult?.source === 'yahoo_twin'
                                                    ? "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/35"
                                                    : "bg-muted/50 text-muted-foreground border-border"
                                        )}>
                                            {etfHoldingsResult?.source === 'yahoo_live'
                                                ? 'Live Yahoo'
                                                : etfHoldingsResult?.source === 'yahoo_twin'
                                                    ? `Live Index · ${etfHoldingsResult.sourceSymbol}`
                                                    : 'Factsheet Richtwerte'}
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        {totalHoldingsApprox && (
                                            <span className="h-7 px-2.5 py-0 inline-flex items-center leading-none rounded-lg bg-muted/40 border border-border/70 text-xs text-muted-foreground font-mono tabular-nums whitespace-nowrap">
                                                ca. {new Intl.NumberFormat('de-CH').format(totalHoldingsApprox)} Titel
                                            </span>
                                        )}
                                        <span className="h-7 px-2.5 py-0 inline-flex items-center leading-none rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                                            Top {effectiveTopHoldings.length}: {top10Sum.toFixed(1)} %
                                        </span>
                                        {stock.isin && (
                                            <a
                                                href={`https://www.justetf.com/ch/etf-profile.html?isin=${encodeURIComponent(stock.isin)}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1 leading-none rounded-lg border border-border bg-muted/40 hover:bg-muted text-foreground text-xs font-semibold transition-colors whitespace-nowrap"
                                                title="Aktuelle Tages-Holdings & offizielles Factsheet auf justETF prüfen"
                                            >
                                                <span>justETF</span>
                                                <ArrowRight className="size-3 -rotate-45 shrink-0" />
                                            </a>
                                        )}
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-1.5">
                                    {effectiveTopHoldings.map((holding, idx) => {
                                        const barWidthPct = Math.max(8, Math.min(100, (holding.weight / maxHoldingWeight) * 100));
                                        const canNavigate = Boolean(holding.symbol && holding.symbol.length >= 1 && holding.symbol !== 'N/A');
                                        return (
                                            <div
                                                key={`${holding.symbol || holding.name}-${idx}`}
                                                className="flex items-center justify-between gap-3 py-1.5 border-b border-border/40 text-xs sm:text-sm"
                                            >
                                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                                    <span className="font-mono text-xs text-muted-foreground w-5 shrink-0 tabular-nums">
                                                        {idx + 1}.
                                                    </span>
                                                    {canNavigate ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => navigate(`/stock/${encodeURIComponent(holding.symbol)}?name=${encodeURIComponent(holding.name)}`)}
                                                            className="flex items-center gap-2 min-w-0 text-left group cursor-pointer"
                                                            title={`${holding.name} (${holding.symbol}) – Aktie & Chart öffnen`}
                                                        >
                                                            <span className="font-medium text-foreground group-hover:text-blue-500 group-hover:underline truncate">
                                                                {holding.name}
                                                            </span>
                                                            <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-muted/70 text-muted-foreground group-hover:text-blue-400 shrink-0">
                                                                {holding.symbol}
                                                            </span>
                                                        </button>
                                                    ) : (
                                                        <span className="font-medium text-foreground truncate">
                                                            {holding.name}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-2.5 shrink-0">
                                                    <div className="w-16 sm:w-20 h-1.5 bg-muted rounded-full overflow-hidden">
                                                        <div
                                                            className="h-full bg-emerald-500 rounded-full"
                                                            style={{ width: `${barWidthPct}%` }}
                                                        />
                                                    </div>
                                                    <span className="font-mono font-semibold text-foreground tabular-nums w-12 text-right">
                                                        {holding.weight.toFixed(1)} %
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {(!effectiveSectorWeights && !effectiveCountryWeights && !effectiveTopHoldings) && (
                            <div className="bg-muted/40 border border-border/60 rounded-xl p-4 text-xs text-muted-foreground flex items-center gap-2.5">
                                <span className="text-amber-500 text-sm font-bold">ℹ</span>
                                <span>Für diesen ETF stellt Yahoo Finance keine automatischen Allokationsdaten bereit – Top-Positionen, Branchen- und Länderaufteilung.</span>
                            </div>
                        )}

                        {(effectiveSectorWeights || effectiveCountryWeights) && (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6 landscape:gap-3 items-stretch iphone-landscape-section">
                                {/* Sector Allocation */}
                                {effectiveSectorWeights && Object.keys(effectiveSectorWeights).length > 0 && (
                                    <div className="bg-card border border-border rounded-xl p-4 md:p-6 landscape:p-3 landscape:py-2.5 shadow-sm flex flex-col justify-between h-full overflow-hidden">
                                        <h3 className="font-bold text-base md:text-lg landscape:text-xs mb-2 md:mb-4 landscape:mb-1 flex items-center gap-1.5 md:gap-2">
                                            <TrendingUp className="size-4 md:size-5 text-purple-500" />
                                            Branchen Allokation
                                        </h3>
                                        <div className="space-y-1.5 md:space-y-3 landscape:space-y-0 flex-1 flex flex-col justify-between">
                                            {(Object.entries(effectiveSectorWeights || {}) as [string, number][])
                                                .sort(([, a]: [string, number], [, b]: [string, number]) => b - a)
                                                .slice(0, 8)
                                                .map(([sector, weight]: [string, number]) => {
                                                    const displayNames: Record<string, string> = {
                                                        'realestate': 'Immobilien',
                                                        'healthcare': 'Gesundheitswesen',
                                                        'basic_materials': 'Rohstoffe',
                                                        'consumer_cyclical': 'Zykl. Konsumgüter',
                                                        'financial_services': 'Finanzdienstl.',
                                                        'consumer_defensive': 'Nicht-zykl. Konsum',
                                                        'technology': 'Technologie',
                                                        'utilities': 'Versorger',
                                                        'financial': 'Finanzen',
                                                        'communication_services': 'Kommunikation',
                                                        'energy': 'Energie',
                                                        'industrials': 'Industrie'
                                                    };
                                                    const name = sector.toLowerCase().replace(/\s/g, '_');
                                                    const displayName = displayNames[name] || sector.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());

                                                    return (
                                                        <div key={sector} className="flex items-center justify-between text-xs sm:text-sm py-0.5 border-b border-border/40">
                                                            <span className="text-muted-foreground">{displayName}</span>
                                                            <div className="flex items-center gap-2">
                                                                <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden">
                                                                    <div className="h-full bg-purple-500 rounded-full" style={{ width: `${weight}%` }} />
                                                                </div>
                                                                <span className="font-mono font-medium">{weight.toFixed(1)}%</span>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                        </div>
                                    </div>
                                )}

                                {/* Country Allocation */}
                                {effectiveCountryWeights && Object.keys(effectiveCountryWeights).length > 0 && (
                                    <div className="bg-card border border-border rounded-xl p-4 md:p-6 landscape:p-3 landscape:py-2.5 shadow-sm flex flex-col justify-between h-full overflow-hidden">
                                        <h3 className="font-bold text-base md:text-lg landscape:text-xs mb-2 md:mb-4 landscape:mb-1 flex items-center gap-1.5 md:gap-2">
                                            <MapIcon className="size-4 md:size-5 text-blue-500" />
                                            Länder Allokation
                                        </h3>
                                        <div className="space-y-1.5 md:space-y-3 landscape:space-y-0 flex-1 flex flex-col justify-between">
                                            {(Object.entries(effectiveCountryWeights || {}) as [string, number][])
                                                .sort(([, a]: [string, number], [, b]: [string, number]) => b - a)
                                                .slice(0, 8)
                                                .map(([country, weight]: [string, number]) => {
                                                    const displayNames: Record<string, string> = {
                                                        'us': 'USA',
                                                        'uk': 'Grossbritannien',
                                                        'united_kingdom': 'Grossbritannien',
                                                        'japan': 'Japan',
                                                        'china': 'China',
                                                        'taiwan': 'Taiwan',
                                                        'korea': 'Südkorea',
                                                        'canada': 'Kanada',
                                                        'france': 'Frankreich',
                                                        'germany': 'Deutschland',
                                                        'switzerland': 'Schweiz',
                                                        'australia': 'Australien',
                                                        'italy': 'Italien',
                                                        'spain': 'Spanien',
                                                        'finland': 'Finnland',
                                                        'netherlands': 'Niederlande',
                                                        'belgium': 'Belgien',
                                                        'austria': 'Österreich',
                                                        'portugal': 'Portugal',
                                                        'other': 'Andere'
                                                    };
                                                    const name = country.toLowerCase().replace(/\s/g, '_');
                                                    const displayName = normalizeCountry(displayNames[name] || country);

                                                    return (
                                                        <div key={country} className="flex items-center justify-between text-xs sm:text-sm py-0.5 border-b border-border/40">
                                                            <span className="text-muted-foreground">{displayName}</span>
                                                            <div className="flex items-center gap-2">
                                                                <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden">
                                                                    <div className="h-full bg-blue-500 rounded-full" style={{ width: `${weight}%` }} />
                                                                </div>
                                                                <span className="font-mono font-medium">{weight.toFixed(1)}%</span>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                );
            })()}


            {
                stock && (
                    <AddToWatchlistModal
                        isOpen={isWatchlistModalOpen}
                        onClose={() => setIsWatchlistModalOpen(false)}
                        stockId={stock.id}
                    />
                )
            }
            {position && (
                <EditPositionModal
                    isOpen={isEditPositionModalOpen}
                    onClose={() => setIsEditPositionModalOpen(false)}
                    position={{
                        ...position,
                        stock: stockFromContext || stock
                    }}
                    onUpdate={handleUpdatePosition}
                    onDelete={(posId) => {
                        deletePosition(posId);
                        setIsEditPositionModalOpen(false);
                    }}
                />
            )}
            {stock && (() => {
                const symLower = (stock.symbol || '').trim().toLowerCase();
                const matchingIds = new Set<string>([String(stock.id)]);
                if (symLower) {
                    for (const s of stocks) {
                        if ((s.symbol || '').trim().toLowerCase() === symLower) {
                            matchingIds.add(String(s.id));
                        }
                    }
                }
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
                let initialSearchTerm = stock.symbol || stock.name;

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
                            setRadarReturnOverride(null);
                            if (searchParams.get('radar') === 'true') {
                                const nextParams = new URLSearchParams(searchParams);
                                nextParams.delete('radar');
                                nextParams.delete('radarMode');
                                nextParams.delete('radarSource');
                                nextParams.delete('radarCategory');
                                nextParams.delete('radarHighlight');
                                const qs = nextParams.toString();
                                navigate(qs ? `${location.pathname}?${qs}` : location.pathname, { replace: true });
                            }
                        }}
                        radar={tradeRadar}
                        initialTradeMode={radarReturnOverride?.mode || 'buy'}
                        initialCategory={radarReturnOverride?.category || 'all_assets'}
                        initialSourceFilter={radarReturnOverride?.sourceFilter || initialSourceFilter}
                        initialSearchTerm={radarReturnOverride ? '' : initialSearchTerm}
                        highlightStockId={radarReturnOverride ? undefined : String(stock.id)}
                        highlightSymbol={radarReturnOverride?.highlightSymbol || stock.symbol}
                        watchlists={watchlists}
                        isRefreshing={isGlobalRefreshing}
                        onRefreshPrices={() => refreshAllPrices(true)}
                        onSelectForTrade={(targetStockId, tradeMode, suggestedPrice) => {
                            setIsTradeRadarOpen(false);
                            setRadarReturnOverride(null);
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
            <StockPriceAlertModal
                isOpen={isPriceAlertModalOpen}
                onClose={() => setIsPriceAlertModalOpen(false)}
                stock={stock}
                isVirtual={!stockFromContext}
                zone2MidPrice={(() => {
                    const z2 = valuationData.supportZones?.find((z: any) => z.id === 'zone2');
                    if (!z2) return undefined;
                    if (z2.minPrice && z2.maxPrice) return (z2.minPrice + z2.maxPrice) / 2;
                    return z2.targetPrice;
                })()}
                stabilizationPrice={bottomingAnalysis && bottomingAnalysis.lowPrice > 0 ? bottomingAnalysis.lowPrice * 1.05 : undefined}
                sma50Price={bottomingAnalysis?.sma50 && bottomingAnalysis.sma50 > 0 ? bottomingAnalysis.sma50 : undefined}
                currentPhase={bottomingAnalysis ? {
                    phase: bottomingAnalysis.phase,
                    label: bottomingAnalysis.phaseShortLabel,
                    regime: bottomingAnalysis.regime
                } : undefined}
            />
            <PerformanceDetailsModal
                isOpen={showPerformanceDetails}
                onClose={() => setShowPerformanceDetails(false)}
                positions={dataPositions}
            />
            <OrderBookModal
                isOpen={isOrderBookModalOpen}
                onClose={() => setIsOrderBookModalOpen(false)}
                onLoadIntoSimulator={(entry) => {
                    setIsOrderBookModalOpen(false);
                    setIsChartFullscreen(false);
                    const returnTo = `${location.pathname}${location.search}`;
                    navigate(`/calculator?stock=${encodeURIComponent(entry.stockSymbol || entry.stockId || '')}&mode=${entry.mode}&from=stock&returnTo=${encodeURIComponent(returnTo)}`);
                }}
            />
        </div >
    );
}
