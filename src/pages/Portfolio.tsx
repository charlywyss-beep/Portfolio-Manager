import { LandscapeBackButton } from '../components/LandscapeBackButton';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { usePortfolio } from '../context/PortfolioContext';
import { usePortfolioData } from '../hooks/usePortfolioData';
import { Plus, PieChart, BarChart3, Landmark, RefreshCw, ShieldCheck, ArrowLeft, ArrowRight, ChevronRight, Bitcoin, ArrowUpDown, Check } from 'lucide-react';
import { useCurrencyFormatter } from '../utils/currency';
import { estimateMarketState, isSpotCryptoSymbol } from '../utils/market';
import { cn } from '../utils'; // Import cn
import { EditPositionModal } from '../components/EditPositionModal';
import { AddFixedDepositModal } from '../components/AddFixedDepositModal';
import { PositionTable } from '../components/PositionTable';
import { VorsorgeSection } from '../components/VorsorgeSection';
import { FixedDepositTable } from '../components/FixedDepositTable';
import { PerformanceDetailsModal } from '../components/PerformanceDetailsModal';

export function Portfolio() {
    const { positions: rawPositions, stocks, deletePosition, updatePosition, refreshAllPrices, isGlobalRefreshing, lastGlobalRefresh, updateSimulatorState } = usePortfolio();
    const { positions: dataPositions } = usePortfolioData();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const [showPerformanceDetails, setShowPerformanceDetails] = useState(false);
    const [isAddChoiceModalOpen, setIsAddChoiceModalOpen] = useState(false);
    const [isAddFixedDepositModalOpen, setIsAddFixedDepositModalOpen] = useState(false);
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);
    const [selectedPosition, setSelectedPosition] = useState<any>(null);
    const [editingFixedDeposit, setEditingFixedDeposit] = useState<any>(null);
    const [sortMenuOpen, setSortMenuOpen] = useState(false);
    const sortDropdownRef = useRef<HTMLDivElement | null>(null);
    const { convertToCHF } = useCurrencyFormatter();

    const portfolioSortOptions = [
        { value: 'market', label: 'Börsen geöffnet zuerst · A → Z', shortLabel: 'Sortierung', isMarket: true },
        { value: 'name', label: 'Name · A → Z · alle Börsen', shortLabel: 'Name · A → Z' },
        { value: 'value', label: 'Wert · Hoch – Tief', shortLabel: 'Wert' },
        { value: 'performance', label: 'Performance · Beste %', shortLabel: 'Perf. %' },
        { value: 'dailyChange', label: 'Tagesveränderung · %', shortLabel: 'Tag %' },
        { value: 'gainLoss', label: 'Brutto + / - · Gewinn / Verlust', shortLabel: 'Brutto + / -' },
        { value: 'invest', label: 'Investiertes Kapital', shortLabel: 'Invest' },
        { value: 'price', label: 'Aktueller Kurs', shortLabel: 'Kurs' },
        { value: 'buyPrice', label: 'Ø Kaufkurs', shortLabel: 'Ø Kauf' },
        { value: 'shares', label: 'Anzahl Anteile', shortLabel: 'Anteile' },
        { value: 'currency', label: 'Währung', shortLabel: 'Währung' },
        { value: 'broker', label: 'Depot / Broker', shortLabel: 'Broker' },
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

    // Persistent Tab State
    const [activeTab, setActiveTab] = useState<'stocks' | 'etfs' | 'crypto' | 'vorsorge' | 'bank'>(() => {
        const saved = localStorage.getItem('portfolio_active_tab');
        if (saved === 'stocks' || saved === 'etfs' || saved === 'crypto' || saved === 'vorsorge' || saved === 'bank') {
            return saved;
        }
        return 'stocks';
    });

    useEffect(() => {
        localStorage.setItem('portfolio_active_tab', activeTab);
    }, [activeTab]);

    useEffect(() => {
        const requestedTab = searchParams.get('tab');
        if (requestedTab === 'stocks' || requestedTab === 'etfs' || requestedTab === 'crypto' || requestedTab === 'vorsorge' || requestedTab === 'bank') {
            setActiveTab(requestedTab);
            const next = new URLSearchParams(searchParams);
            next.delete('tab');
            setSearchParams(next, { replace: true });
        }
    }, [searchParams, setSearchParams]);

    useEffect(() => {
        if (searchParams.get('openPerformance') === 'true') {
            setShowPerformanceDetails(true);
            const next = new URLSearchParams(searchParams);
            next.delete('openPerformance');
            setSearchParams(next, { replace: true });
        }
    }, [searchParams, setSearchParams]);

    const dailyMetricsByPositionId = useMemo(() => {
        const map = new Map<string, { dailyGain: number; dailyGainPercent: number; hasMarketOpenedToday: boolean; isAwaitingTodayQuote: boolean }>();
        for (const p of dataPositions) {
            map.set(p.id, {
                dailyGain: p.dailyGain || 0,
                dailyGainPercent: p.dailyGainPercent || 0,
                hasMarketOpenedToday: Boolean(p.hasMarketOpenedToday),
                isAwaitingTodayQuote: Boolean(p.isAwaitingTodayQuote)
            });
        }
        return map;
    }, [dataPositions]);

    // Force re-render every minute to update the "Updated X min ago" text
    // Also trigger auto-refresh after 5 minutes
    const [, setTick] = useState(0);
    useEffect(() => {
        const timer = setInterval(() => {
            setTick(t => t + 1);

            // Auto-refresh if last refresh was more than 5 minutes ago
            if (lastGlobalRefresh) {
                const minutesSinceRefresh = Math.floor((new Date().getTime() - lastGlobalRefresh.getTime()) / 60000);
                if (minutesSinceRefresh >= 5 && !isGlobalRefreshing) {
                    refreshAllPrices();
                }
            }
        }, 60000); // 60000ms = 1 minute

        // iOS Safari: Check on visibility change (when tab becomes visible again)
        const handleVisibilityChange = () => {
            if (!document.hidden && lastGlobalRefresh) {
                const minutesSinceRefresh = Math.floor((new Date().getTime() - lastGlobalRefresh.getTime()) / 60000);
                if (minutesSinceRefresh >= 5 && !isGlobalRefreshing) {
                    refreshAllPrices();
                }
                setTick(t => t + 1); // Force re-render to update displayed time
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [lastGlobalRefresh, isGlobalRefreshing, refreshAllPrices]);

    // Enrich positions with stock data and calculations
    const positions = (rawPositions || []).map((pos) => {
        const stock = stocks.find((s) => s.id === pos.stockId);
        if (!stock) return null;

        // Current values
        const currentPrice = stock.currentPrice ?? 0;
        const previousClose = stock.previousClose ?? currentPrice;
        const currentValue = pos.shares * currentPrice;
        const buyValue = pos.shares * pos.buyPriceAvg;

        // Total gain/loss (since purchase)
        const gainLossTotal = currentValue - buyValue;
        const gainLossTotalPercent = buyValue !== 0 ? (gainLossTotal / buyValue) * 100 : 0;

        // Daily performance (exakt identisch zu Performance Details via usePortfolioData)
        const dailyMetrics = dailyMetricsByPositionId.get(pos.id);
        const dailyChange = currentPrice - previousClose;
        const dailyChangePercent = dailyMetrics ? dailyMetrics.dailyGainPercent : (previousClose !== 0 ? (dailyChange / previousClose) * 100 : 0);
        const dailyValueChange = dailyMetrics ? dailyMetrics.dailyGain : (pos.shares * dailyChange);
        const dailyGainCHF = convertToCHF(dailyValueChange, stock.currency);

        // Forex Calculations
        const currentFxRate = stock.currency === 'CHF' ? 1 : convertToCHF(1, stock.currency);
        // entryFxRate is usually "CHF per User-Unit" (e.g. per Pound).
        const entryFxRate = pos.averageEntryFxRate ?? (stock.currency === 'CHF' ? 1 : 1);

        const currentValueCHF = currentValue * currentFxRate;

        // Fix for GBp: buyValue is Pence, but entryFxRate is per Pound.
        // We must normalize buyValue to Pounds for the CHF Cost calculation.
        const normalizedBuyValue = stock.currency === 'GBp' ? buyValue / 100 : buyValue;

        // Auto-Correct for Legacy GBP Rates (if stored as 0.93 instead of 1.07)
        // GBP is stronger than CHF, so rate should be > 1.0.
        let effectiveEntryRate = entryFxRate;
        if (stock.currency === 'GBp' && entryFxRate < 1.0 && entryFxRate > 0) {
            effectiveEntryRate = 1 / entryFxRate;
        }

        const buyValueCHF = normalizedBuyValue * effectiveEntryRate;

        const gainLossTotalCHF = currentValueCHF - buyValueCHF;
        // forexImpactCHF calculated below using normalized values

        const normalizedCurrentValue = stock.currency === 'GBp' ? currentValue / 100 : currentValue;
        const currentValAtEntryFx = normalizedCurrentValue * effectiveEntryRate; // What value would be if FX never changed.

        // FX Impact calculation
        const forexImpactCHF = currentValueCHF - currentValAtEntryFx;

        return {
            ...pos,
            stock,
            currentValue,
            buyValue,
            gainLossTotal,
            gainLossTotalPercent,
            dailyChange,
            dailyChangePercent,
            dailyValueChange,
            dailyGainCHF,
            hasMarketOpenedToday: dailyMetrics ? dailyMetrics.hasMarketOpenedToday : true,
            isAwaitingTodayQuote: dailyMetrics ? dailyMetrics.isAwaitingTodayQuote : false,
            buyValueCHF,
            gainLossTotalCHF,
            forexImpactCHF
        };
    }).filter(Boolean) as any[];

    // Sorting with Column Header clicks + Market Open Support
    const [sortConfig, setSortConfig] = useState<{ key: string, direction: 'asc' | 'desc' }>(() => {
        const saved = localStorage.getItem('portfolio_positions_sort');
        if (saved) {
            try { return JSON.parse(saved); } catch {}
        }
        return { key: 'market', direction: 'asc' };
    });

    useEffect(() => {
        localStorage.setItem('portfolio_positions_sort', JSON.stringify(sortConfig));
    }, [sortConfig]);

    const handleSort = (key: string) => {
        setSortConfig(prev => {
            if (key === 'aktie_toggle') {
                if (prev.key === 'market' && prev.direction === 'asc') return { key: 'market', direction: 'desc' };
                if (prev.key === 'market' && prev.direction === 'desc') return { key: 'name', direction: 'asc' };
                if (prev.key === 'name' && prev.direction === 'asc') return { key: 'name', direction: 'desc' };
                return { key: 'market', direction: 'asc' };
            }
            if (prev.key === key) {
                return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
            }
            const defaultDir = (key === 'name' || key === 'currency' || key === 'broker' || key === 'market') ? 'asc' : 'desc';
            return { key, direction: defaultDir };
        });
    };

    const getSortedPositions = (posList: any[]) => {
        return [...posList].sort((a, b) => {
            // Bei Geöffnet zuerst, Tageskurs (price) und Performance % Tag (dailyChange): geöffnete Börsen immer zuerst oben
            const openMarketsFirst =
                sortConfig.key === 'market' ||
                sortConfig.key === 'dailyChange' ||
                sortConfig.key === 'price';
            if (openMarketsFirst) {
                const isOpenA = estimateMarketState(a.stock.symbol, a.stock.currency) === 'REGULAR';
                const isOpenB = estimateMarketState(b.stock.symbol, b.stock.currency) === 'REGULAR';
                if (isOpenA !== isOpenB) {
                    return isOpenA ? -1 : 1;
                }
            }

            if (sortConfig.key === 'market' || sortConfig.key === 'name') {
                const cmp = a.stock.name.localeCompare(b.stock.name);
                return sortConfig.direction === 'asc' ? cmp : -cmp;
            }
            if (sortConfig.key === 'shares') {
                const diff = (a.shares || 0) - (b.shares || 0);
                if (diff !== 0) return sortConfig.direction === 'asc' ? diff : -diff;
                return a.stock.name.localeCompare(b.stock.name);
            }
            if (sortConfig.key === 'buyPrice') {
                const diff = (a.buyPriceAvg || 0) - (b.buyPriceAvg || 0);
                if (diff !== 0) return sortConfig.direction === 'asc' ? diff : -diff;
                return a.stock.name.localeCompare(b.stock.name);
            }
            if (sortConfig.key === 'invest') {
                const diff = (a.buyValueCHF || 0) - (b.buyValueCHF || 0);
                if (diff !== 0) return sortConfig.direction === 'asc' ? diff : -diff;
                return a.stock.name.localeCompare(b.stock.name);
            }
            if (sortConfig.key === 'price') {
                const diff = (a.stock.currentPrice || 0) - (b.stock.currentPrice || 0);
                if (diff !== 0) return sortConfig.direction === 'asc' ? diff : -diff;
                return a.stock.name.localeCompare(b.stock.name);
            }
            if (sortConfig.key === 'dailyChange') {
                const diff = (a.dailyChangePercent || 0) - (b.dailyChangePercent || 0);
                if (diff !== 0) return sortConfig.direction === 'asc' ? diff : -diff;
                return a.stock.name.localeCompare(b.stock.name);
            }
            if (sortConfig.key === 'value') {
                const diff = (a.currentValueCHF || 0) - (b.currentValueCHF || 0);
                if (diff !== 0) return sortConfig.direction === 'asc' ? diff : -diff;
                return a.stock.name.localeCompare(b.stock.name);
            }
            if (sortConfig.key === 'performance') {
                const diff = (a.gainLossTotalPercent || 0) - (b.gainLossTotalPercent || 0);
                if (diff !== 0) return sortConfig.direction === 'asc' ? diff : -diff;
                return a.stock.name.localeCompare(b.stock.name);
            }
            if (sortConfig.key === 'gainLoss') {
                const diff = (a.gainLossTotalCHF || 0) - (b.gainLossTotalCHF || 0);
                if (diff !== 0) return sortConfig.direction === 'asc' ? diff : -diff;
                return a.stock.name.localeCompare(b.stock.name);
            }
            if (sortConfig.key === 'currency') {
                const currComp = a.stock.currency.localeCompare(b.stock.currency);
                if (currComp !== 0) return sortConfig.direction === 'asc' ? currComp : -currComp;
                return a.stock.name.localeCompare(b.stock.name);
            }
            if (sortConfig.key === 'broker') {
                const comp = (a.broker || 'ZZZ').localeCompare(b.broker || 'ZZZ');
                if (comp !== 0) return sortConfig.direction === 'asc' ? comp : -comp;
                return a.stock.name.localeCompare(b.stock.name);
            }
            return a.stock.name.localeCompare(b.stock.name);
        });
    };

    const sortedPositions = getSortedPositions(positions);

    const isCryptoPosition = (p: any) => p.stock?.type === 'crypto' || isSpotCryptoSymbol(p.stock?.symbol || '');
    const cryptoPositions = sortedPositions.filter(isCryptoPosition);
    const stockPositions = sortedPositions.filter(p => !isCryptoPosition(p) && (!p.stock.type || p.stock.type === 'stock'));
    const etfPositions = sortedPositions.filter(p => !isCryptoPosition(p) && p.stock.type === 'etf');

    const handleUpdate = (id: string, newShares: number, newAvgPrice?: number, newBuyDate?: string, newFxRate?: number, newPurchases?: any[], newBroker?: string) => {
        const updates: any = { shares: newShares };
        if (newAvgPrice !== undefined) {
            updates.buyPriceAvg = newAvgPrice;
        }
        if (newBuyDate !== undefined) {
            updates.buyDate = newBuyDate;
        }
        if (newFxRate !== undefined) {
            updates.averageEntryFxRate = newFxRate;
        }
        if (newPurchases !== undefined) {
            updates.purchases = newPurchases;
        }
        if (newBroker !== undefined) {
            updates.broker = newBroker;
        }
        updatePosition(id, updates);
    };

    return (
        <div className="h-full flex flex-col p-4 md:p-6 space-y-3 bg-gradient-to-br from-background via-background to-muted/20 overflow-hidden iphone-landscape-portfolio-page">
            {/* Header - Fixed Height */}
            <div className="shrink-0 relative z-50 bg-background pb-4 -mt-4 -mx-4 px-4 md:-mt-6 md:-mx-6 md:px-6 iphone-landscape-portfolio-header-wrap">
                <div className="border-b bg-card rounded-t-xl -mx-4 md:-mx-6">
                    <div className="w-full pl-14 pr-4 py-4 md:px-6 md:pl-14 xl:pl-6 iphone-landscape-portfolio-header-content">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 iphone-landscape-portfolio-header-row">
                            <div className="flex items-center gap-3 min-h-[48px] sm:min-h-[56px] min-w-0 iphone-landscape-portfolio-title-group">
                                <LandscapeBackButton />
                                <div className="p-3 rounded-xl bg-gradient-to-br from-emerald-500/20 to-green-500/20 text-emerald-600 dark:text-emerald-400 shrink-0 iphone-landscape-portfolio-icon">
                                    <BarChart3 className="size-6" />
                                </div>
                                <div className="min-w-0">
                                    <h1 className="text-3xl font-bold tracking-tight whitespace-nowrap iphone-landscape-portfolio-title">Positionen</h1>
                                    <p className="text-muted-foreground hidden lg:block truncate iphone-landscape-portfolio-subtitle">Aktien, ETFs, Krypto und Bankguthaben verwalten</p>
                                </div>
                            </div>

                            <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-1.5 lg:gap-2 w-full sm:w-auto sm:ml-auto min-w-0 shrink-0 iphone-landscape-portfolio-actions">
                                <button
                                    type="button"
                                    onClick={() => setShowPerformanceDetails(true)}
                                    className="group h-9 sm:h-10 inline-flex items-center justify-center gap-1.5 px-2.5 lg:px-3 py-0 leading-normal rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-card text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 text-xs sm:text-sm font-medium transition-all shadow-sm shrink-0 whitespace-nowrap active:scale-95 cursor-pointer iphone-landscape-btn"
                                    title="Performance Details aller Positionen öffnen"
                                >
                                    <ArrowRight className="hidden xl:inline-block size-4 transition-transform group-hover:translate-x-0.5 shrink-0" />
                                    <span className="hidden xl:inline">Performance Details</span>
                                    <span className="xl:hidden">Details</span>
                                </button>
                                <button
                                    onClick={() => refreshAllPrices(true)}
                                    disabled={isGlobalRefreshing}
                                    className={cn(
                                        "h-9 sm:h-10 inline-flex items-center justify-center gap-1.5 px-2.5 lg:px-3 py-0 leading-normal rounded-lg border text-xs sm:text-sm font-medium transition-all shadow-sm shrink-0 whitespace-nowrap iphone-landscape-btn iphone-action-refresh-btn cursor-pointer",
                                        "bg-blue-600 text-white border-blue-700 hover:bg-blue-700 hover:border-blue-800",
                                        "active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                                    )}
                                    title="Alle Aktienpreise aktualisieren"
                                >
                                    <RefreshCw className={cn("size-4 shrink-0", isGlobalRefreshing && "animate-spin")} />
                                    <span className="hidden lg:inline tabular-nums">
                                        {isGlobalRefreshing
                                            ? 'Lädt...'
                                            : lastGlobalRefresh
                                                ? `${Math.floor((new Date().getTime() - lastGlobalRefresh.getTime()) / 60000)} Min`
                                                : 'Update'}
                                    </span>
                                </button>
                                <div className="relative flex-1 sm:flex-none min-w-0" ref={sortDropdownRef}>
                                    <button
                                        type="button"
                                        onClick={() => setSortMenuOpen(prev => !prev)}
                                        aria-haspopup="listbox"
                                        aria-expanded={sortMenuOpen}
                                        className="w-full sm:w-auto h-9 sm:h-10 inline-flex items-center justify-center gap-1.5 px-2.5 lg:px-3 py-0 leading-normal rounded-lg text-xs sm:text-sm font-bold bg-blue-600/40 hover:bg-blue-600/60 text-white border border-blue-400/50 transition-colors shadow-sm cursor-pointer focus:outline-none whitespace-nowrap"
                                        title="Positionen sortieren"
                                    >
                                        <ArrowUpDown className="hidden lg:inline-block size-3.5 shrink-0 text-white" />
                                        <span className="truncate text-center">
                                            {portfolioSortOptions.find(opt => opt.value === sortConfig.key)?.shortLabel || 'Sortierung'}
                                        </span>
                                    </button>
                                    {sortMenuOpen && (
                                        <div
                                            role="listbox"
                                            className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 z-[80] min-w-[245px] py-1 rounded-xl border border-slate-300 dark:border-slate-600 bg-card dark:bg-slate-900 shadow-xl"
                                        >
                                            {portfolioSortOptions.map(opt => {
                                                const isActive = sortConfig.key === opt.value;
                                                return (
                                                    <div
                                                        key={opt.value}
                                                        role="option"
                                                        aria-selected={isActive}
                                                        tabIndex={0}
                                                        onClick={() => {
                                                            handleSort(opt.value);
                                                            setSortMenuOpen(false);
                                                        }}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter' || e.key === ' ') {
                                                                e.preventDefault();
                                                                handleSort(opt.value);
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
                                                        <span className="inline-flex items-center gap-2">
                                                            {opt.isMarket && <span className="size-2 rounded-full bg-emerald-500 shrink-0" />}
                                                            <span>{opt.label}</span>
                                                        </span>
                                                        {isActive && <Check className="size-3.5 shrink-0 text-blue-600 dark:text-white" />}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                                <button
                                    onClick={() => setIsAddChoiceModalOpen(true)}
                                    className="h-9 sm:h-10 inline-flex items-center justify-center gap-1 bg-primary text-primary-foreground px-2 sm:px-2.5 lg:px-3.5 py-0 leading-normal rounded-lg hover:bg-primary/90 transition-colors text-xs sm:text-sm font-medium shadow-sm shrink-0 whitespace-nowrap iphone-landscape-btn iphone-action-add-btn cursor-pointer"
                                >
                                    <Plus className="size-4 shrink-0" />
                                    <span>Neu</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Sub-Tabs: Aktien | ETFs | Vorsorge | Bank */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 shrink-0 iphone-landscape-portfolio-subtabs">
                <button
                    onClick={() => setActiveTab('stocks')}
                    className={cn(
                        "flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs md:text-sm font-semibold transition-all border shadow-sm shrink-0",
                        activeTab === 'stocks'
                            ? "bg-primary text-primary-foreground border-primary iphone-subtab-aktien"
                            : "bg-card text-muted-foreground border-border hover:bg-accent hover:text-foreground"
                    )}
                >
                    <BarChart3 className="size-4" />
                    <span>Aktien</span>
                </button>

                <button
                    onClick={() => setActiveTab('etfs')}
                    className={cn(
                        "flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs md:text-sm font-semibold transition-all border shadow-sm shrink-0",
                        activeTab === 'etfs'
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-card text-muted-foreground border-border hover:bg-accent hover:text-foreground"
                    )}
                >
                    <PieChart className="size-4" />
                    <span>ETFs</span>
                </button>

                <button
                    onClick={() => setActiveTab('crypto')}
                    className={cn(
                        "flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs md:text-sm font-semibold transition-all border shadow-sm shrink-0",
                        activeTab === 'crypto'
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-card text-muted-foreground border-border hover:bg-accent hover:text-foreground"
                    )}
                >
                    <Bitcoin className="size-4" />
                    <span>Krypto</span>
                </button>

                <button
                    onClick={() => setActiveTab('vorsorge')}
                    className={cn(
                        "flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs md:text-sm font-semibold transition-all border shadow-sm shrink-0",
                        activeTab === 'vorsorge'
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-card text-muted-foreground border-border hover:bg-accent hover:text-foreground"
                    )}
                >
                    <ShieldCheck className="size-4" />
                    <span>Vorsorge</span>
                </button>

                <button
                    onClick={() => setActiveTab('bank')}
                    className={cn(
                        "flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs md:text-sm font-semibold transition-all border shadow-sm shrink-0",
                        activeTab === 'bank'
                            ? "bg-primary text-primary-foreground border-primary iphone-subtab-bank"
                            : "bg-card text-muted-foreground border-border hover:bg-accent hover:text-foreground"
                    )}
                >
                    <Landmark className="size-4" />
                    <span>Bankguthaben</span>
                </button>
            </div>

            {/* Active Section fills flex-1 min-h-0 */}
            {activeTab === 'stocks' && (
                <PositionTable
                    title="Aktien"
                    icon={BarChart3}
                    data={stockPositions}
                    emptyMessage="Noch keine Aktien im Depot."
                    setSelectedPosition={setSelectedPosition}
                    setIsEditModalOpen={setIsEditModalOpen}
                    hideHeader={true}
                    sortConfig={sortConfig}
                    onSort={handleSort}
                />
            )}

            {activeTab === 'etfs' && (
                <PositionTable
                    title="ETFs"
                    icon={PieChart}
                    data={etfPositions}
                    emptyMessage="Noch keine ETFs im Depot."
                    setSelectedPosition={setSelectedPosition}
                    setIsEditModalOpen={setIsEditModalOpen}
                    hideHeader={true}
                    sortConfig={sortConfig}
                    onSort={handleSort}
                />
            )}

            {activeTab === 'crypto' && (
                <PositionTable
                    title="Krypto"
                    icon={Bitcoin}
                    data={cryptoPositions}
                    emptyMessage="Noch keine Krypto-Positionen im Depot. Du kannst ausgeführte Aufträge direkt im Auftragsbuch über «Jetzt ausführen» einbuchen."
                    setSelectedPosition={setSelectedPosition}
                    setIsEditModalOpen={setIsEditModalOpen}
                    hideHeader={true}
                    sortConfig={sortConfig}
                    onSort={handleSort}
                />
            )}

            {activeTab === 'vorsorge' && (
                <VorsorgeSection
                    searchTerm=""
                    setIsAddFixedDepositModalOpen={setIsAddFixedDepositModalOpen}
                    setEditingFixedDeposit={setEditingFixedDeposit}
                />
            )}

            {activeTab === 'bank' && (
                <FixedDepositTable
                    searchTerm=""
                    setIsAddFixedDepositModalOpen={setIsAddFixedDepositModalOpen}
                    setEditingFixedDeposit={setEditingFixedDeposit}
                />
            )}

            {isAddChoiceModalOpen && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[2000] p-4 iphone-modal-overlay">
                    <div className="bg-card border border-border rounded-xl shadow-xl w-full max-w-md animate-in fade-in zoom-in-95 duration-200 overflow-hidden iphone-modal-shell iphone-choice-modal-shell">
                        <div className="flex items-center justify-between p-4 border-b border-border bg-card z-10 iphone-modal-header-card">
                            <div className="flex items-center gap-2.5 min-w-0">
                                <button
                                    type="button"
                                    onClick={() => setIsAddChoiceModalOpen(false)}
                                    title="Zurück"
                                    aria-label="Zurück"
                                    className="iphone-landscape-back-btn inline-flex items-center justify-center size-8 rounded-lg bg-secondary/90 hover:bg-secondary text-foreground border border-foreground/40 hover:border-foreground/75 shadow-sm shrink-0 transition-all active:scale-95 cursor-pointer"
                                >
                                    <ArrowLeft className="size-4" />
                                </button>
                                <div className="p-2 rounded-xl bg-gradient-to-br from-blue-500/20 to-indigo-500/20 text-blue-600 dark:text-blue-400 shrink-0 iphone-landscape-portfolio-icon">
                                    <Plus className="size-5" />
                                </div>
                                <h2 className="text-xl font-bold truncate iphone-landscape-portfolio-title">
                                    Auswahl Hinzufügen
                                </h2>
                            </div>
                        </div>

                        <div className="p-4 space-y-2.5 iphone-modal-body-card iphone-choice-modal-body">
                            <button
                                type="button"
                                onClick={() => {
                                    setIsAddChoiceModalOpen(false);
                                    setEditingFixedDeposit(null);
                                    setIsAddFixedDepositModalOpen(true);
                                }}
                                className="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl border border-border bg-secondary/40 hover:bg-secondary/80 transition-all text-left group active:scale-[0.99]"
                            >
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
                                        <Landmark className="size-5" />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="font-bold text-sm sm:text-base text-foreground">Bankkonto / Vorsorgekonto</div>
                                        <div className="text-xs text-muted-foreground truncate">Sparkonto, Privatkonto oder Vorsorge 3a</div>
                                    </div>
                                </div>
                                <ChevronRight className="size-5 text-muted-foreground group-hover:text-foreground shrink-0 transition-transform group-hover:translate-x-0.5" />
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    setIsAddChoiceModalOpen(false);
                                    updateSimulatorState({ mode: 'buy', simType: 'stock' });
                                    navigate('/calculator?mode=buy&type=stock&from=portfolio');
                                }}
                                className="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl border border-border bg-secondary/40 hover:bg-secondary/80 transition-all text-left group active:scale-[0.99]"
                            >
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="p-2.5 rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400 shrink-0">
                                        <BarChart3 className="size-5" />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="font-bold text-sm sm:text-base text-foreground">Aktie</div>
                                        <div className="text-xs text-muted-foreground truncate">Einzelaktie kaufen oder im Depot erfassen</div>
                                    </div>
                                </div>
                                <ChevronRight className="size-5 text-muted-foreground group-hover:text-foreground shrink-0 transition-transform group-hover:translate-x-0.5" />
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    setIsAddChoiceModalOpen(false);
                                    updateSimulatorState({ mode: 'buy', simType: 'etf' });
                                    navigate('/calculator?mode=buy&type=etf&from=portfolio');
                                }}
                                className="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl border border-border bg-secondary/40 hover:bg-secondary/80 transition-all text-left group active:scale-[0.99]"
                            >
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="p-2.5 rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-400 shrink-0">
                                        <PieChart className="size-5" />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="font-bold text-sm sm:text-base text-foreground">ETF</div>
                                        <div className="text-xs text-muted-foreground truncate">ETF kaufen oder im Depot erfassen</div>
                                    </div>
                                </div>
                                <ChevronRight className="size-5 text-muted-foreground group-hover:text-foreground shrink-0 transition-transform group-hover:translate-x-0.5" />
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    setIsAddChoiceModalOpen(false);
                                    updateSimulatorState({ mode: 'buy', simType: 'crypto' });
                                    navigate('/calculator?mode=buy&type=crypto&from=portfolio');
                                }}
                                className="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl border border-border bg-secondary/40 hover:bg-secondary/80 transition-all text-left group active:scale-[0.99]"
                            >
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                                        <Bitcoin className="size-5" />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="font-bold text-sm sm:text-base text-foreground">Krypto</div>
                                        <div className="text-xs text-muted-foreground truncate">Bitcoin, Ethereum & weitere Kryptos erfassen</div>
                                    </div>
                                </div>
                                <ChevronRight className="size-5 text-muted-foreground group-hover:text-foreground shrink-0 transition-transform group-hover:translate-x-0.5" />
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <AddFixedDepositModal
                isOpen={isAddFixedDepositModalOpen}
                onClose={() => {
                    setIsAddFixedDepositModalOpen(false);
                    setEditingFixedDeposit(null);
                }}
                editingDeposit={editingFixedDeposit}
            />

            {
                selectedPosition && (
                    <EditPositionModal
                        isOpen={isEditModalOpen}
                        onClose={() => {
                            setIsEditModalOpen(false);
                            setSelectedPosition(null);
                        }}
                        position={positions.find(p => p.id === selectedPosition.id) || selectedPosition}
                        onUpdate={handleUpdate}
                        onDelete={deletePosition}
                    />
                )
            }

            <PerformanceDetailsModal
                isOpen={showPerformanceDetails}
                onClose={() => setShowPerformanceDetails(false)}
                positions={dataPositions}
            />
        </div >
    );
}
