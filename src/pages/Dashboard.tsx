import { StockName } from '../components/StockName';
import { LandscapeBackButton } from '../components/LandscapeBackButton';

import { useNavigate, useSearchParams } from 'react-router-dom';

import { useState, useEffect, useRef } from 'react';
import { usePortfolioData } from '../hooks/usePortfolioData';
import { usePortfolio } from '../context/PortfolioContext';
import { ArrowUpRight, ArrowDownRight, TrendingUp, DollarSign, BarChart3, Calendar, Info, Plus, Trash2, Edit, Bell, RefreshCw, X, LayoutDashboard } from 'lucide-react';
import { cn } from '../utils';
import { useCurrencyFormatter } from '../utils/currency';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { HistoryChart } from '../components/HistoryChart';
import { AddHistoryEntryModal } from '../components/AddHistoryEntryModal';
// import { CurrencyChart } from '../components/CurrencyChart'; // Removed from dashboard
import { DividendCalendarChart } from '../components/DividendCalendarChart';
import { AssetAllocationChart } from '../components/AssetAllocationChart';
import { RiskAnalysisCard } from '../components/RiskAnalysisCard';
import { TopPerformersCard } from '../components/TopPerformersCard';
import { WeekendRadarBanner } from '../components/WeekendRadarBanner';
import { PerformanceDetailsModal } from '../components/PerformanceDetailsModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { Logo } from '../components/Logo';
import { PieChart as PieChartIcon } from 'lucide-react';
import { fetchHistoricalClose, fetchMultipleHistoricalCloses } from '../services/yahoo-finance';
import { estimateMarketState, isAnyStockMarketActiveToday, isSpotCryptoSymbol } from '../utils/market';
import { isLikelyEtf } from '../utils/stockMetadata';
import { getWithholdingTaxRate } from '../utils/tax';

// Helper to translate frequency to German
const translateFrequency = (freq?: string) => {
    switch (freq?.toLowerCase()) {
        case 'quarterly':
        case 'quartalsweise':
        case 'im quartal':
            return 'im Quartal';
        case 'semi-annually':
        case 'halbjährlich':
            return 'Halbjährlich';
        case 'annually':
        case 'jährlich':
            return 'Jährlich';
        case 'monthly':
        case 'monatlich':
            return 'Monatlich';
        default: return 'Jährlich';
    }
};

export function Dashboard() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { totals, upcomingDividends, positions, upcomingWatchlistDividends, bankRisks } = usePortfolioData();
    const { history, deleteHistoryEntry, stocks, fixedDeposits, refreshAllPrices, isGlobalRefreshing, lastGlobalRefresh, refreshTick } = usePortfolio(); // Added refreshTick
    const { formatCurrency, convertToCHF } = useCurrencyFormatter();
    const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
    const [editingHistoryEntry, setEditingHistoryEntry] = useState<any>(null);
    const [hasMounted, setHasMounted] = useState(false);
    const [showPerformanceDetails, setShowPerformanceDetails] = useState(false); // NEW
    const [confirmDeleteHistory, setConfirmDeleteHistory] = useState<{ isOpen: boolean, entryId: string | null }>({ isOpen: false, entryId: null });
    const hasRefreshedPrices = useRef(false);
    const hasRefreshedMetadata = useRef(false); // Prevent loop

    // Bank Risk Banner auto-dismiss & responsive handling
    const [isBankRiskDismissed, setIsBankRiskDismissed] = useState(() => {
        return sessionStorage.getItem('dismissed_bank_risks') === 'true';
    });

    useEffect(() => {
        if (!isBankRiskDismissed && bankRisks.length > 0) {
            const timer = setTimeout(() => {
                setIsBankRiskDismissed(true);
                sessionStorage.setItem('dismissed_bank_risks', 'true');
            }, 6000); // Automatically disappears after 6 seconds
            return () => clearTimeout(timer);
        }
    }, [isBankRiskDismissed, bankRisks.length]);

    const handleDismissBankRisk = () => {
        setIsBankRiskDismissed(true);
        sessionStorage.setItem('dismissed_bank_risks', 'true');
    };

    // Unified Timer Tracking (v3.12.70): Replaced local interval with global refreshTick
    useEffect(() => {
        // console.log('[Dashboard] Refreshing labels based on tick:', refreshTick);
    }, [refreshTick]);

    useEffect(() => {
        setHasMounted(true);

        // Auto-open Performance Modal if openPerformance parameter is present
        if (searchParams.get('openPerformance') === 'true') {
            setShowPerformanceDetails(true);
            // Remove the parameter from URL
            searchParams.delete('openPerformance');
            setSearchParams(searchParams, { replace: true });
        }
    }, []);

    // Auto-Refresh Prices and Metadata on Mount (Once)
    useEffect(() => {
        const refreshData = async () => {
            if (positions.length === 0) return;

            // 1. Refresh Prices (Standard)
            // FIX: Use centralized refreshAllPrices instead of fetching individual histories.
            if (!hasRefreshedPrices.current) {
                hasRefreshedPrices.current = true;
                console.log("Starting Dashboard Auto-Refresh (Centralized)...");
                refreshAllPrices();
            }

            // 2. Refresh Metadata (Self-Healing for missing MarketState or Country)
            if (!hasRefreshedMetadata.current) {
                // Check if any stock with a symbol is missing 'marketState' or 'country'
                const missingMetadata = stocks.some(s => !!s.symbol && (!s.marketState || !s.country));

                if (missingMetadata) {
                    hasRefreshedMetadata.current = true;
                    console.log("Missing metadata detected (Market State/Country). Forcing Global Refresh...");

                    // Force a global refresh (true = ignore throttle) to get market states immediately
                    // NEW (v3.12.68): Use skipThrottleUpdate (2nd arg) so this background fix doesn't block manual "Refresh All" button.
                    await refreshAllPrices(true, true);
                }
            }
        };

        refreshData();
    }, [positions.length]); // Only respond to number of positions, not price updates
    const [watchlistTimeframe, setWatchlistTimeframe] = useState<number>(90); // Default 90 days
    const [upcomingTimeframe, setUpcomingTimeframe] = useState<number>(90); // Default 90 days
    const [performancePeriod, setPerformancePeriod] = useState<string>('1D'); // Performance Period selection
    const [includePeriodDividends, setIncludePeriodDividends] = useState<boolean>(() => {
        try {
            const stored = localStorage.getItem('pm_dashboard_perf_incl_div');
            return stored === null ? true : stored === 'true';
        } catch {
            return true;
        }
    });
    const toggleIncludePeriodDividends = () => {
        setIncludePeriodDividends(prev => {
            const next = !prev;
            try { localStorage.setItem('pm_dashboard_perf_incl_div', String(next)); } catch { /* ignore */ }
            return next;
        });
    };
    const [periodPerformance, setPeriodPerformance] = useState<Record<string, {
        gainCHF: number;
        gainPercent: number;
        totalPastCHF: number;
        totalDivCHF: number;
        startDate: string;
        stockGainCHF: number;
        stockGainPercent: number;
        stockPastCHF: number;
        stockDivCHF: number;
        etfGainCHF: number;
        etfGainPercent: number;
        etfPastCHF: number;
        etfDivCHF: number;
        cryptoGainCHF: number;
        cryptoGainPercent: number;
    }>>({});
    const [isPeriodLoading, setIsPeriodLoading] = useState(false);
    const periodRequestIdRef = useRef(0);
    const periodCacheRef = useRef(periodPerformance);
    periodCacheRef.current = periodPerformance;
    const positionsRef = useRef(positions);
    positionsRef.current = positions;
    const convertToCHFRef = useRef(convertToCHF);
    convertToCHFRef.current = convertToCHF;

    // Background pre-warm of 1Y historical baselines (populates 1W / 1M / 6M / 1Y in 1 single pass)
    const hasPrewarmedHistoricalRef = useRef(false);
    useEffect(() => {
        if (hasPrewarmedHistoricalRef.current || positions.length === 0) return;
        const symbols = positions.map(p => p.stock?.symbol).filter((s): s is string => Boolean(s));
        if (symbols.length === 0) return;
        const timer = setTimeout(() => {
            if (hasPrewarmedHistoricalRef.current) return;
            hasPrewarmedHistoricalRef.current = true;
            fetchMultipleHistoricalCloses(symbols, '1Y').catch(() => { /* silent background pre-warm */ });
        }, 700);
        return () => clearTimeout(timer);
    }, [positions.length]);

    // Reset cached period performance when portfolio is refreshed
    useEffect(() => {
        if (lastGlobalRefresh) {
            periodCacheRef.current = {};
            setPeriodPerformance({});
        }
    }, [lastGlobalRefresh]);

    useEffect(() => {
        if (performancePeriod === '1D' || positionsRef.current.length === 0) {
            setIsPeriodLoading(false);
            return;
        }

        // If already cached in state, show immediately without refetch
        if (periodCacheRef.current[performancePeriod]) {
            setIsPeriodLoading(false);
            return;
        }

        const requestId = ++periodRequestIdRef.current;
        const activePeriod = performancePeriod;
        const snapshotPositions = positionsRef.current;

        async function computePeriodPerformance() {
            setIsPeriodLoading(true);

            try {
                const rangeKey = activePeriod as '1W' | '1M' | '6M' | '1Y';
                const results = await Promise.all(
                    snapshotPositions.map(async (pos) => {
                        const symbol = pos.stock?.symbol;
                        if (!symbol) {
                            return {
                                pos,
                                baselinePrice: pos.buyPriceAvg,
                                startDate: null
                            };
                        }

                        const hist = await fetchHistoricalClose(symbol, rangeKey);
                        let baselinePrice = pos.buyPriceAvg;
                        let startDate = hist?.startDate || null;

                        if (hist && hist.close > 0) {
                            if (pos.buyDate && hist.startDate && new Date(pos.buyDate) > new Date(hist.startDate)) {
                                baselinePrice = pos.buyPriceAvg;
                            } else {
                                baselinePrice = hist.close;
                            }
                        }

                        return {
                            pos,
                            baselinePrice,
                            startDate
                        };
                    })
                );

                if (periodRequestIdRef.current !== requestId) return;

                let totalPastCHF = 0;
                let totalCurrentCHF = 0;
                let stockPastCHF = 0;
                let stockCurrentCHF = 0;
                let etfPastCHF = 0;
                let etfCurrentCHF = 0;
                let cryptoPastCHF = 0;
                let cryptoCurrentCHF = 0;
                let stockDivCHF = 0;
                let etfDivCHF = 0;
                let earliestDate: string | null = null;
                const toCHF = convertToCHFRef.current;
                const nowMs = Date.now();
                const daysMap: Record<string, number> = { '1W': 7, '1M': 30, '6M': 180, '1Y': 365 };
                const fallbackPeriodStartMs = nowMs - (daysMap[activePeriod] || 7) * 86_400_000;
                const getDivFreqFactor = (freq?: string) => {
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

                for (const r of results) {
                    const currentPrice = r.pos.stock.currentPrice || r.baselinePrice;
                    const pastValNative = r.pos.shares * r.baselinePrice;
                    const currValNative = r.pos.shares * currentPrice;

                    const pastValCHF = toCHF(pastValNative, r.pos.stock.currency);
                    const currValCHF = toCHF(currValNative, r.pos.stock.currency);

                    totalPastCHF += pastValCHF;
                    totalCurrentCHF += currValCHF;

                    const isCrypto = r.pos.stock.type?.toLowerCase() === 'crypto' || isSpotCryptoSymbol(r.pos.stock.symbol || '');
                    const isEtf = !isCrypto && (r.pos.stock.type?.toLowerCase() === 'etf' || isLikelyEtf(r.pos.stock));
                    if (isCrypto) {
                        cryptoPastCHF += pastValCHF;
                        cryptoCurrentCHF += currValCHF;
                    } else if (isEtf) {
                        etfPastCHF += pastValCHF;
                        etfCurrentCHF += currValCHF;
                    } else {
                        stockPastCHF += pastValCHF;
                        stockCurrentCHF += currValCHF;
                    }

                    // Anteilige Netto-Dividende im Zeitraum (nur ausschüttende Aktien / ETFs, ab effektivem Kaufdatum)
                    if (!isCrypto && r.pos.stock.distributionPolicy !== 'accumulating') {
                        let divNativeAnnual = 0;
                        if (r.pos.stock.dividendAmount) {
                            divNativeAnnual = r.pos.stock.dividendAmount * r.pos.shares * getDivFreqFactor(r.pos.stock.dividendFrequency);
                        } else if (r.pos.stock.dividendYield) {
                            divNativeAnnual = currValNative * (r.pos.stock.dividendYield / 100);
                        }
                        if (divNativeAnnual > 0) {
                            const divCurr = r.pos.stock.dividendCurrency || r.pos.stock.currency;
                            const grossAnnualCHF = toCHF(divNativeAnnual, divCurr);
                            const taxRate = getWithholdingTaxRate(r.pos.stock);
                            const netAnnualCHF = grossAnnualCHF * (1 - taxRate / 100);

                            const periodStartMs = r.startDate ? new Date(r.startDate).getTime() : fallbackPeriodStartMs;
                            const buyMs = r.pos.buyDate ? new Date(r.pos.buyDate).getTime() : NaN;
                            const effectiveStartMs = Number.isFinite(buyMs) && buyMs > periodStartMs ? buyMs : periodStartMs;
                            const heldDays = Math.max(0, (nowMs - effectiveStartMs) / 86_400_000);
                            const periodNetDivCHF = netAnnualCHF * (heldDays / 365.25);

                            if (isEtf) {
                                etfDivCHF += periodNetDivCHF;
                            } else {
                                stockDivCHF += periodNetDivCHF;
                            }
                        }
                    }

                    if (r.startDate) {
                        if (!earliestDate || new Date(r.startDate) < new Date(earliestDate)) {
                            earliestDate = r.startDate;
                        }
                    }
                }

                const totalDivCHF = stockDivCHF + etfDivCHF;
                const gainCHF = totalCurrentCHF - totalPastCHF;
                const gainPercent = totalPastCHF > 0 ? (gainCHF / totalPastCHF) * 100 : 0;
                const stockGainCHF = stockCurrentCHF - stockPastCHF;
                const stockGainPercent = stockPastCHF > 0 ? (stockGainCHF / stockPastCHF) * 100 : 0;
                const etfGainCHF = etfCurrentCHF - etfPastCHF;
                const etfGainPercent = etfPastCHF > 0 ? (etfGainCHF / etfPastCHF) * 100 : 0;
                const cryptoGainCHF = cryptoCurrentCHF - cryptoPastCHF;
                const cryptoGainPercent = cryptoPastCHF > 0 ? (cryptoGainCHF / cryptoPastCHF) * 100 : 0;

                let formattedStartDate = '';
                if (earliestDate) {
                    formattedStartDate = `seit ${new Date(earliestDate).toLocaleDateString('de-CH')}`;
                } else {
                    const days = daysMap[activePeriod] || 7;
                    const d = new Date();
                    d.setDate(d.getDate() - days);
                    formattedStartDate = `seit ${d.toLocaleDateString('de-CH')}`;
                }

                setPeriodPerformance(prev => ({
                    ...prev,
                    [activePeriod]: {
                        gainCHF,
                        gainPercent,
                        totalPastCHF,
                        totalDivCHF,
                        startDate: formattedStartDate,
                        stockGainCHF,
                        stockGainPercent,
                        stockPastCHF,
                        stockDivCHF,
                        etfGainCHF,
                        etfGainPercent,
                        etfPastCHF,
                        etfDivCHF,
                        cryptoGainCHF,
                        cryptoGainPercent
                    }
                }));
            } catch (err) {
                console.error('[Dashboard] Error computing period performance:', err);
            } finally {
                if (periodRequestIdRef.current === requestId) {
                    setIsPeriodLoading(false);
                }
            }
        }

        computePeriodPerformance();
    }, [performancePeriod, positions.length, lastGlobalRefresh]);



    // Prepare chart data: Top 5 Performers
    const chartData = positions
        .sort((a, b) => b.gainLossPercent - a.gainLossPercent)
        .slice(0, 5)
        .map(p => ({
            name: p.stock.symbol,
            gain: p.gainLossPercent,
            fullName: p.stock.name,
            valueCHF: convertToCHF(p.gainLoss, p.stock.currency)
        }));

    const CustomTooltip = ({ active, payload }: any) => {
        if (active && payload && payload.length) {
            return (
                <div className="bg-popover border border-border p-3 rounded-lg shadow-lg">
                    <p className="font-bold text-lg text-popover-foreground mb-1">{payload[0].payload.fullName}</p>
                    <p className={cn("text-base font-bold", payload[0].value >= 0 ? "text-green-500" : "text-red-500")}>
                        {payload[0].value >= 0 ? '+' : ''}{payload[0].value.toFixed(2)}%
                    </p>
                    <p className="text-sm text-muted-foreground">
                        {payload[0].payload.valueCHF.toLocaleString('de-CH', { style: 'currency', currency: 'CHF' })}
                    </p>
                </div>
            );
        }
        return null;
    };

    // NEW: Filter by selected timeframe (check if ANY date fits)
    const filteredWatchlistDividends = upcomingWatchlistDividends.filter(item => {
        return item.exDates.some(date => {
            const diffTime = new Date(date).getTime() - new Date().getTime();
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
            return diffDays <= watchlistTimeframe;
        });
    });

    return (
        <div className="min-h-screen bg-gradient-to-br from-background via-background to-muted/20">
            <div className="p-4 md:p-6 space-y-6 animate-in fade-in duration-500 iphone-landscape-page-root">
                {/* Sticky Header */}
                <div className="sticky top-0 z-50 bg-background pb-4 -mt-4 -mx-4 px-4 md:-mt-6 md:-mx-6 md:px-6 iphone-landscape-portfolio-header-wrap">
                    <div className="border-b bg-card rounded-t-xl -mx-4 md:-mx-6">
                        <div className="w-full pl-14 pr-4 py-4 md:px-6 md:pl-14 xl:pl-6 iphone-landscape-portfolio-header-content">
                            <div className="flex items-center justify-between gap-3 iphone-landscape-portfolio-header-row">
                                <div className="flex items-center gap-3 iphone-landscape-portfolio-title-group">
                                    <LandscapeBackButton />
                                    <div className="p-3 rounded-xl bg-gradient-to-br from-blue-500/20 to-indigo-500/20 text-blue-600 dark:text-blue-400 iphone-landscape-portfolio-icon">
                                        <LayoutDashboard className="size-6" />
                                    </div>
                                    <div>
                                        <h1 className="text-3xl font-bold tracking-tight iphone-landscape-portfolio-title">Übersicht</h1>
                                        <p className="text-muted-foreground hidden md:block iphone-landscape-portfolio-subtitle">Gesamtvermögen, Performance und Kennzahlen im Überblick</p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                {/* Risk Warnings */}
                {bankRisks.length > 0 && !isBankRiskDismissed && (
                    <div className="bg-amber-500/10 dark:bg-amber-500/15 border border-amber-500/30 rounded-xl p-2.5 sm:p-3.5 flex items-center justify-between gap-3 text-amber-900 dark:text-amber-200 shadow-sm transition-all animate-in fade-in duration-300">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <Info className="size-4 text-amber-600 dark:text-amber-400 shrink-0" />
                            <div className="min-w-0 flex-1 text-xs">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <span className="font-bold text-amber-900 dark:text-amber-200">
                                        Einlagensicherung Limit überschritten:
                                    </span>
                                    {bankRisks.map(risk => (
                                        <span key={risk.bankName} className="text-amber-800 dark:text-amber-300">
                                            <strong>{risk.bankName}</strong>: {formatCurrency(risk.total, 'CHF')}{' '}
                                            <span className="opacity-75 text-[11px]">(Limit: 100k CHF)</span>
                                        </span>
                                    ))}
                                </div>
                                <p className="text-[10px] text-amber-700/80 dark:text-amber-400/80 pt-0.5 hidden sm:block">
                                    Guthaben über 100'000 CHF pro Bank sind möglicherweise nicht durch die Einlagensicherung geschützt.
                                </p>
                            </div>
                        </div>

                        <button
                            onClick={handleDismissBankRisk}
                            className="p-1 hover:bg-amber-500/20 rounded-md text-amber-700 dark:text-amber-400 hover:text-amber-950 dark:hover:text-amber-100 transition-colors shrink-0"
                            title="Hinweis ausblenden"
                            aria-label="Hinweis ausblenden"
                        >
                            <X className="size-4" />
                        </button>
                    </div>
                )}

                {/* Wochenstart- & Nacht-Radar */}
                <WeekendRadarBanner />

                {/* Top Stats Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 min-[1680px]:grid-cols-4 gap-4 md:gap-5 2xl:gap-6">
                    {/* Total Value */}
                    <div className="p-4 sm:p-5 2xl:p-6 rounded-xl bg-card border border-border shadow-sm order-1">
                        <div className="flex justify-between items-center h-10 mb-4">
                            <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
                                <DollarSign className="size-6" />
                            </div>
                            <span className={cn(
                                "flex items-center text-sm font-medium px-2 py-1 rounded-full shrink-0",
                                totals.gainLoss >= 0 ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" : "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                            )}>
                                {totals.gainLoss >= 0 ? <ArrowUpRight className="size-4 mr-1" /> : <ArrowDownRight className="size-4 mr-1" />}
                                {totals.gainLossPercent.toFixed(2)}%
                            </span>
                        </div>
                        <div>
                            <p className="text-sm text-muted-foreground font-medium leading-none">Gesamtwert</p>
                            <h3 className={cn("text-xl 2xl:text-2xl font-bold mt-2 tracking-tight whitespace-nowrap", totals.gainLoss >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400")}>
                                {totals.totalValue.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                            </h3>
                            <p className={cn("text-sm mt-2 font-medium flex items-center gap-2.5 sm:gap-3 flex-wrap",
                                totals.gainLoss >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                            )}>
                                <span className="tabular-nums">
                                    {totals.gainLoss >= 0 ? '+' : ''}{totals.gainLoss.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                </span>
                                <span>
                                    {totals.gainLoss >= 0 ? 'Depot Gewinn' : 'Depot Verlust'}
                                </span>
                            </p>

                            <div className="mt-4 pt-4 border-t border-border flex flex-col gap-1.5">
                                <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                    <span className="text-muted-foreground truncate">Aktien:</span>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                        <span
                                            className={cn(
                                                "text-[10px] sm:text-xs font-semibold tabular-nums px-1.5 py-0.5 rounded-md",
                                                (totals.stockGain ?? 0) >= 0 ? "text-green-600 dark:text-green-400 bg-green-500/10" : "text-red-600 dark:text-red-400 bg-red-500/10"
                                            )}
                                            title={`Gewinn seit Kauf: ${(totals.stockGain ?? 0) >= 0 ? '+' : ''}${(totals.stockGain ?? 0).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF`}
                                        >
                                            {(totals.stockGainPercent ?? 0) >= 0 ? '+' : ''}{(totals.stockGainPercent ?? 0).toFixed(1)}%
                                        </span>
                                        <span className="font-medium text-foreground whitespace-nowrap">
                                            {totals.stockValue.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                        </span>
                                    </div>
                                </div>
                                <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                    <span className="text-muted-foreground truncate">ETFs:</span>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                        <span
                                            className={cn(
                                                "text-[10px] sm:text-xs font-semibold tabular-nums px-1.5 py-0.5 rounded-md",
                                                (totals.etfGain ?? 0) >= 0 ? "text-green-600 dark:text-green-400 bg-green-500/10" : "text-red-600 dark:text-red-400 bg-red-500/10"
                                            )}
                                            title={`Gewinn seit Kauf: ${(totals.etfGain ?? 0) >= 0 ? '+' : ''}${(totals.etfGain ?? 0).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF`}
                                        >
                                            {(totals.etfGainPercent ?? 0) >= 0 ? '+' : ''}{(totals.etfGainPercent ?? 0).toFixed(1)}%
                                        </span>
                                        <span className="font-medium text-foreground whitespace-nowrap">
                                            {totals.etfValue.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                        </span>
                                    </div>
                                </div>
                                {(totals.cryptoValue ?? 0) > 0 && (
                                    <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                        <span className="text-muted-foreground truncate">Krypto:</span>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <span
                                                className={cn(
                                                    "text-xs font-semibold tabular-nums px-1.5 py-0.5 rounded-md",
                                                    (totals.cryptoGain ?? 0) >= 0 ? "text-green-600 dark:text-green-400 bg-green-500/10" : "text-red-600 dark:text-red-400 bg-red-500/10"
                                                )}
                                                title={`Gewinn seit Kauf: ${(totals.cryptoGain ?? 0) >= 0 ? '+' : ''}${(totals.cryptoGain ?? 0).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF`}
                                            >
                                                {(totals.cryptoGainPercent ?? 0) >= 0 ? '+' : ''}{(totals.cryptoGainPercent ?? 0).toFixed(1)} %
                                            </span>
                                            <span className="font-medium text-foreground whitespace-nowrap">
                                                {(totals.cryptoValue ?? 0).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                            </span>
                                        </div>
                                    </div>
                                )}
                                <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                    <span className="text-muted-foreground truncate">Bankguthaben:</span>
                                    <span className="font-medium text-foreground whitespace-nowrap shrink-0">
                                        {totals.totalValueBank.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                    </span>
                                </div>
                                <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                    <span className="text-muted-foreground truncate">Vorsorgekapital:</span>
                                    <span className="font-medium text-foreground whitespace-nowrap shrink-0">
                                        {totals.totalValueVorsorge.toLocaleString('de-CH', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} CHF
                                    </span>
                                </div>
                                <div className="h-px bg-border my-0.5 opacity-50" />
                                <div className="flex items-center justify-between gap-2 text-xs sm:text-sm opacity-85">
                                    <span className="text-muted-foreground truncate font-medium">Total:</span>
                                    <span className="font-semibold text-foreground whitespace-nowrap shrink-0">
                                        {(totals.totalValueStock + totals.totalValueBank + totals.totalValueVorsorge).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Projected Dividends */}
                    {(() => {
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

                        let divPositionsValueCHF = 0;
                        let divPositionsCostCHF = 0;
                        const projectedYearlyDividendsNet = positions.reduce((sum, p) => {
                            let divVal = 0;
                            if (p.stock.dividendAmount) {
                                divVal = p.stock.dividendAmount * p.shares * getFreqFactor(p.stock.dividendFrequency);
                            } else if (p.stock.dividendYield) {
                                divVal = p.currentValue * (p.stock.dividendYield / 100);
                            }
                            const divCurr = p.stock.dividendCurrency || p.stock.currency;
                            const grossCHF = convertToCHF(divVal, divCurr);
                            if (grossCHF > 0) {
                                divPositionsValueCHF += convertToCHF(p.currentValue, p.stock.currency);
                                const entryFxRate = p.averageEntryFxRate || (p.stock.currency !== 'CHF' ? convertToCHF(1, p.stock.currency) : 1);
                                divPositionsCostCHF += p.costBasis * entryFxRate;
                            }
                            const taxRate = getWithholdingTaxRate(p.stock);
                            return sum + grossCHF * (1 - taxRate / 100);
                        }, 0);

                        const annualBankNet = (fixedDeposits || []).reduce((sum, deposit) => {
                            const interest = deposit.amount * (deposit.interestRate / 100);
                            let fee = 0;
                            if (deposit.monthlyFee && deposit.monthlyFee > 0) {
                                if (deposit.feeFrequency === 'annually') fee = deposit.monthlyFee;
                                else if (deposit.feeFrequency === 'quarterly') fee = deposit.monthlyFee * 4;
                                else fee = deposit.monthlyFee * 12;
                            }
                            return sum + convertToCHF(interest - fee, deposit.currency || 'CHF');
                        }, 0);

                        const totalNetAnnualIncome = projectedYearlyDividendsNet + annualBankNet;
                        const currentYieldPercent = divPositionsValueCHF > 0
                            ? (totals.projectedYearlyDividends / divPositionsValueCHF) * 100
                            : 0;
                        const yieldOnCostPercent = divPositionsCostCHF > 0
                            ? (totals.projectedYearlyDividends / divPositionsCostCHF) * 100
                            : 0;

                        return (
                            <div
                                onClick={() => navigate('/dividends')}
                                className="p-4 sm:p-5 2xl:p-6 rounded-xl bg-card border border-border shadow-sm order-4 md:order-3 cursor-pointer hover:border-primary/40 transition-colors"
                            >
                                <div className="flex justify-between items-center h-10 mb-4">
                                    <div className="p-2 rounded-lg bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400 shrink-0">
                                        <TrendingUp className="size-6" />
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                        <span className="flex items-center text-sm font-medium px-2 py-1 rounded-full bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 shrink-0">
                                            <ArrowUpRight className="size-4 mr-1" />
                                            {currentYieldPercent.toFixed(2)}%
                                        </span>
                                    </div>
                                </div>
                                <div>
                                    <p className="text-sm text-muted-foreground font-medium leading-none">Erwartete Dividende im Jahr</p>
                                    <h3 className="text-xl 2xl:text-2xl font-bold mt-2 tracking-tight text-green-600 dark:text-green-400 whitespace-nowrap">
                                        +{totals.projectedYearlyDividends.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                    </h3>
                                    <div className="flex items-center justify-between gap-2 mt-2">
                                        <p className="text-sm font-medium text-green-600 dark:text-green-400 truncate">
                                            Ø +{(totals.projectedYearlyDividends / 12).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF / Monat
                                        </p>
                                        {yieldOnCostPercent > 0 && (
                                            <span className="text-xs text-muted-foreground font-medium shrink-0">
                                                Kaufrendite {yieldOnCostPercent.toFixed(2)}%
                                            </span>
                                        )}
                                    </div>

                                    <div className="mt-4 pt-4 border-t border-border flex flex-col gap-1.5">
                                        <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                            <span className="text-muted-foreground truncate">Dividende Netto:</span>
                                            <span className="font-medium text-green-600 dark:text-green-400 whitespace-nowrap shrink-0">
                                                +{projectedYearlyDividendsNet.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                            <span className="text-muted-foreground truncate">Ø Dividende Netto / Monat:</span>
                                            <span className="font-medium text-green-600 dark:text-green-400 whitespace-nowrap shrink-0">
                                                +{(projectedYearlyDividendsNet / 12).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                            <span className="text-muted-foreground truncate">Bank- & Vorsorgezinsen:</span>
                                            <span className={cn(
                                                "font-medium whitespace-nowrap shrink-0",
                                                annualBankNet >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                            )}>
                                                {annualBankNet >= 0 ? '+' : ''}{annualBankNet.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                            </span>
                                        </div>
                                        <div className="h-px bg-border my-0.5 opacity-50" />
                                        <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                            <span className="text-muted-foreground truncate font-medium">Total Netto Jahr:</span>
                                            <span className={cn(
                                                "font-semibold whitespace-nowrap shrink-0",
                                                totalNetAnnualIncome >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                            )}>
                                                {totalNetAnnualIncome >= 0 ? '+' : ''}{totalNetAnnualIncome.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        );
                    })()}

                    {/* Performance Card with Timeframe Selection */}
                    <div
                        onClick={(e) => { e.stopPropagation(); setShowPerformanceDetails(true); }}
                        className="p-4 sm:p-5 2xl:p-6 rounded-xl bg-card border border-border shadow-sm order-2 md:order-2 cursor-pointer hover:border-primary/40 transition-colors min-w-0"
                    >
                        <div className="flex justify-between items-center gap-1.5 min-h-10 mb-4 flex-wrap">
                            <div className="p-2 rounded-lg bg-orange-100 text-orange-600 dark:bg-orange-900/30 dark:text-orange-400 shrink-0">
                                <TrendingUp className="size-6" />
                            </div>

                            <div className="flex items-center gap-1 min-w-0 flex-wrap justify-end">
                                {/* Refresh Button (Only for 1D) */}
                                {performancePeriod === '1D' && (() => {
                                    const elapsedMins = lastGlobalRefresh
                                        ? Math.max(0, Math.floor((new Date().getTime() - lastGlobalRefresh.getTime()) / 60000))
                                        : null;
                                    const refreshLabel = isGlobalRefreshing
                                        ? 'Lädt...'
                                        : elapsedMins === null
                                            ? 'Update'
                                            : elapsedMins >= 1440
                                                ? `${Math.floor(elapsedMins / 1440)} T`
                                                : elapsedMins >= 60
                                                    ? `${Math.floor(elapsedMins / 60)} Std.`
                                                    : `${elapsedMins} Min`;
                                    const refreshTitle = elapsedMins !== null
                                        ? `Zuletzt aktualisiert vor ${elapsedMins >= 60 ? `${Math.floor(elapsedMins / 60)} Std. ${elapsedMins % 60} Min` : `${elapsedMins} Min`} – Preise jetzt aktualisieren`
                                        : 'Preise jetzt aktualisieren';

                                    return (
                                        <button
                                            onClick={(e) => { e.stopPropagation(); refreshAllPrices(true); }}
                                            disabled={isGlobalRefreshing}
                                            className={cn(
                                                "h-7 px-2 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1 leading-none py-0 transition-all shadow-sm whitespace-nowrap shrink-0",
                                                "bg-blue-600 text-white border-blue-700 hover:bg-blue-700 hover:border-blue-800",
                                                "active:scale-95",
                                                isGlobalRefreshing && "opacity-50 cursor-not-allowed"
                                            )}
                                            title={refreshTitle}
                                        >
                                            <RefreshCw className={cn("size-3.5 shrink-0", isGlobalRefreshing && "animate-spin")} />
                                            <span className="hidden sm:inline">{refreshLabel}</span>
                                        </button>
                                    );
                                })()}

                                {/* Details Button (Only for 1D) */}
                                {performancePeriod === '1D' && (
                                    <button
                                        onClick={(e) => { e.stopPropagation(); setShowPerformanceDetails(true); }}
                                        className="h-7 px-2 rounded-lg border border-border/80 dark:border-slate-600 bg-background hover:bg-accent text-foreground text-xs font-medium inline-flex items-center justify-center leading-normal py-0 transition-colors shadow-2xs hover:border-border dark:hover:border-slate-500 whitespace-nowrap shrink-0"
                                        title="Performance Details öffnen"
                                    >
                                        Details
                                    </button>
                                )}

                                {/* inkl. Dividenden Toggle (for 1W / 1M / 6M / 1Y) */}
                                {performancePeriod !== '1D' && (
                                    <button
                                        type="button"
                                        aria-pressed={includePeriodDividends}
                                        onClick={(e) => { e.stopPropagation(); toggleIncludePeriodDividends(); }}
                                        className={cn(
                                            "h-7 px-2 rounded-lg border text-xs font-medium inline-flex items-center justify-center leading-normal py-0 transition-colors whitespace-nowrap shrink-0 cursor-pointer",
                                            includePeriodDividends
                                                ? "bg-emerald-100 dark:bg-emerald-500/20 border-emerald-500/60 dark:border-emerald-400/70 text-emerald-900 dark:text-emerald-300"
                                                : "border-border/80 dark:border-slate-600 bg-background hover:bg-accent text-foreground/85 hover:text-foreground"
                                        )}
                                        title={includePeriodDividends
                                            ? 'Anteilige Netto-Dividenden im Zeitraum sind eingerechnet · Klick für reinen Kursverlauf'
                                            : 'Reiner Kursverlauf ohne Dividenden · Klick zum Einrechnen der anteiligen Netto-Dividenden'}
                                    >
                                        inkl. Div.
                                    </button>
                                )}

                                {/* Timeframe Selector */}
                                <div className="relative shrink-0">
                                    <select
                                        className="h-7 appearance-none bg-background border border-border/80 dark:border-slate-600 rounded-lg text-xs font-medium pl-2 pr-5 cursor-pointer hover:bg-accent transition-colors focus:outline-none focus:ring-2 focus:ring-primary/20 leading-none py-0 inline-flex items-center"
                                        value={performancePeriod}
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={(e) => setPerformancePeriod(e.target.value)}
                                        title="Zeitraum auswählen"
                                    >
                                        <option value="1D">Tag</option>
                                        <option value="1W">Woche</option>
                                        <option value="1M">Monat</option>
                                        <option value="6M">6 Monate</option>
                                        <option value="1Y">Jahr</option>
                                    </select>
                                    <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-1 text-muted-foreground">
                                        <svg className="size-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" /></svg>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Calculation Logic */}
                        {(() => {
                            let displayValue = 0;
                            let displayPercent = 0;
                            let displayLabel = 'seit gestern';
                            let isLoading = false;

                            const stockItems = positions.map(p => ({ symbol: p.stock.symbol, currency: p.stock.currency }));
                            const isAnyActiveToday = isAnyStockMarketActiveToday(stockItems);
                            const isAnyMarketOpen = positions.some(p => estimateMarketState(p.stock.symbol, p.stock.currency) === 'REGULAR');
                            const validTimestamps = positions
                                .map(p => p.stock?.lastQuoteDate ? new Date(p.stock.lastQuoteDate).getTime() : 0)
                                .filter(t => t > 0);
                            const latestTimestamp = validTimestamps.length > 0 ? Math.max(...validTimestamps) : 0;
                            const effectiveDate = (!isAnyActiveToday && latestTimestamp > 0)
                                ? new Date(latestTimestamp)
                                : new Date();
                            const shortDateLabel = effectiveDate.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' });

                            const isCryptoPos = (p: any) => p.stock.type?.toLowerCase() === 'crypto' || isSpotCryptoSymbol(p.stock.symbol || '');
                            const isEtfPos = (p: any) => !isCryptoPos(p) && (p.stock.type?.toLowerCase() === 'etf' || isLikelyEtf(p.stock));
                            const cryptoPositions = positions.filter(isCryptoPos);
                            const stockPositions = positions.filter(p => !isCryptoPos(p) && !isEtfPos(p));
                            const etfPositions = positions.filter(isEtfPos);

                            const stockDailyGainCHF = stockPositions.reduce((sum, p) => sum + convertToCHF(p.dailyGain || 0, p.stock.currency), 0);
                            const stockCurrentValCHF = stockPositions.reduce((sum, p) => sum + convertToCHF(p.shares * p.stock.currentPrice, p.stock.currency), 0);
                            const stockPrevValCHF = stockCurrentValCHF - stockDailyGainCHF;
                            const stockDailyGainPct = stockPrevValCHF > 0 ? (stockDailyGainCHF / stockPrevValCHF) * 100 : 0;

                            const etfDailyGainCHF = etfPositions.reduce((sum, p) => sum + convertToCHF(p.dailyGain || 0, p.stock.currency), 0);
                            const etfCurrentValCHF = etfPositions.reduce((sum, p) => sum + convertToCHF(p.shares * p.stock.currentPrice, p.stock.currency), 0);
                            const etfPrevValCHF = etfCurrentValCHF - etfDailyGainCHF;
                            const etfDailyGainPct = etfPrevValCHF > 0 ? (etfDailyGainCHF / etfPrevValCHF) * 100 : 0;

                            const cryptoDailyGainCHF = cryptoPositions.reduce((sum, p) => sum + convertToCHF(p.dailyGain || 0, p.stock.currency), 0);
                            const cryptoCurrentValCHF = cryptoPositions.reduce((sum, p) => sum + convertToCHF(p.shares * p.stock.currentPrice, p.stock.currency), 0);
                            const cryptoPrevValCHF = cryptoCurrentValCHF - cryptoDailyGainCHF;
                            const cryptoDailyGainPct = cryptoPrevValCHF > 0 ? (cryptoDailyGainCHF / cryptoPrevValCHF) * 100 : 0;

                            let stockBreakCHF = stockDailyGainCHF;
                            let stockBreakPct = stockDailyGainPct;
                            let etfBreakCHF = etfDailyGainCHF;
                            let etfBreakPct = etfDailyGainPct;
                            let cryptoBreakCHF = cryptoDailyGainCHF;
                            let cryptoBreakPct = cryptoDailyGainPct;
                            let periodDivBreakCHF: number | null = null;
                            let periodLookbackDate: string | null = null;

                            if (performancePeriod === '1D') {
                                displayValue = totals.dailyGain;
                                displayPercent = totals.dailyGainPercent;
                                displayLabel = isAnyActiveToday
                                    ? (isAnyMarketOpen ? `Live · ${shortDateLabel}` : `Schlusskurse vom ${shortDateLabel}`)
                                    : `Schlusskurse vom ${shortDateLabel}`;
                            } else {
                                const perf = periodPerformance[performancePeriod];
                                if (perf) {
                                    periodLookbackDate = perf.startDate;
                                    if (includePeriodDividends) {
                                        displayValue = perf.gainCHF + perf.totalDivCHF;
                                        displayPercent = perf.totalPastCHF > 0 ? (displayValue / perf.totalPastCHF) * 100 : perf.gainPercent;
                                        displayLabel = 'inkl. Dividenden';
                                        stockBreakCHF = perf.stockGainCHF + perf.stockDivCHF;
                                        stockBreakPct = perf.stockPastCHF > 0 ? (stockBreakCHF / perf.stockPastCHF) * 100 : perf.stockGainPercent;
                                        etfBreakCHF = perf.etfGainCHF + perf.etfDivCHF;
                                        etfBreakPct = perf.etfPastCHF > 0 ? (etfBreakCHF / perf.etfPastCHF) * 100 : perf.etfGainPercent;
                                        periodDivBreakCHF = perf.totalDivCHF;
                                    } else {
                                        displayValue = perf.gainCHF;
                                        displayPercent = perf.gainPercent;
                                        displayLabel = 'reiner Kurs';
                                        stockBreakCHF = perf.stockGainCHF;
                                        stockBreakPct = perf.stockGainPercent;
                                        etfBreakCHF = perf.etfGainCHF;
                                        etfBreakPct = perf.etfGainPercent;
                                    }
                                    cryptoBreakCHF = perf.cryptoGainCHF;
                                    cryptoBreakPct = perf.cryptoGainPercent;
                                } else {
                                    isLoading = isPeriodLoading;
                                }
                            }

                            if (isLoading) {
                                return (
                                    <div>
                                        <p className="text-sm text-muted-foreground font-medium leading-none">Performance</p>
                                        <div className="animate-pulse space-y-2 mt-2">
                                            <div className="h-7 bg-muted rounded w-36"></div>
                                            <div className="h-4 bg-muted rounded w-24"></div>
                                        </div>
                                    </div>
                                );
                            }

                            return (
                                <div>
                                    <p className="text-sm text-muted-foreground font-medium leading-none">Performance</p>
                                    <h3 className={cn("text-xl 2xl:text-2xl font-bold mt-2 tracking-tight whitespace-nowrap", displayValue >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400")}>
                                        {displayValue >= 0 ? '+' : ''}{displayValue.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                    </h3>
                                    <div className="flex items-center gap-2 mt-2">
                                        <span className={cn(
                                            "flex items-center text-xs font-medium px-1.5 py-0.5 rounded-full",
                                            displayValue >= 0 ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" : "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                                        )}>
                                            {displayValue >= 0 ? <ArrowUpRight className="size-3 mr-1" /> : <ArrowDownRight className="size-3 mr-1" />}
                                            {Math.abs(displayPercent).toFixed(2)} %
                                        </span>
                                        <span className="text-xs text-muted-foreground">
                                            {displayLabel}
                                        </span>
                                    </div>

                                    <div className="mt-4 pt-4 border-t border-border flex flex-col gap-1.5">
                                        <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                            <span className="text-muted-foreground truncate">Aktien:</span>
                                            <span className={cn(
                                                "font-medium whitespace-nowrap shrink-0 tabular-nums",
                                                stockBreakCHF >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                            )}>
                                                {stockBreakCHF >= 0 ? '+' : ''}{stockBreakCHF.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF · {stockBreakPct >= 0 ? '+' : ''}{stockBreakPct.toFixed(2)} %
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                            <span className="text-muted-foreground truncate">ETFs:</span>
                                            <span className={cn(
                                                "font-medium whitespace-nowrap shrink-0 tabular-nums",
                                                etfBreakCHF >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                            )}>
                                                {etfBreakCHF >= 0 ? '+' : ''}{etfBreakCHF.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF · {etfBreakPct >= 0 ? '+' : ''}{etfBreakPct.toFixed(2)} %
                                            </span>
                                        </div>
                                        {cryptoPositions.length > 0 && (
                                            <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                                <span className="text-muted-foreground truncate">Krypto:</span>
                                                <span className={cn(
                                                    "font-medium whitespace-nowrap shrink-0 tabular-nums",
                                                    cryptoBreakCHF >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                                )}>
                                                    {cryptoBreakCHF >= 0 ? '+' : ''}{cryptoBreakCHF.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF · {cryptoBreakPct >= 0 ? '+' : ''}{cryptoBreakPct.toFixed(2)} %
                                                </span>
                                            </div>
                                        )}
                                        {periodDivBreakCHF !== null && periodDivBreakCHF > 0 && (
                                            <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                                                <span className="text-muted-foreground truncate">davon Div. Netto:</span>
                                                <span className="font-medium whitespace-nowrap shrink-0 tabular-nums text-emerald-600 dark:text-emerald-400">
                                                    +{periodDivBreakCHF.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                                </span>
                                            </div>
                                        )}
                                        {periodLookbackDate && (
                                            <>
                                                <div className="h-px bg-border my-0.5 opacity-50" />
                                                <div className="flex items-center justify-between gap-2 text-xs text-foreground/80">
                                                    <span className="truncate font-medium">Rückblick {periodLookbackDate}</span>
                                                    {includePeriodDividends && (
                                                        <span className="whitespace-nowrap shrink-0 text-foreground/75">anteilig ab Kauf</span>
                                                    )}
                                                </div>
                                            </>
                                        )}
                                    </div>
                                </div>
                            );
                        })()
                        }
                    </div >

                    {/* Top Performer ETF */}
                    {/* Top Performers (ETF & Stock) */}
                    {/* Top TopPerformers Card (Replaces Legacy Hardcoded Card) */}
                    <TopPerformersCard className="order-3" />
                </div >

                {/* Reordered: Dividends & Watchlist */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 w-full max-w-full overflow-hidden">
                    {/* Upcoming Dividends List */}
                    <div className="col-span-1 p-3.5 sm:p-4 lg:p-5 rounded-xl bg-card border border-border shadow-sm min-w-0 overflow-hidden flex flex-col">
                        <div className="flex items-center justify-between mb-4 md:mb-6 gap-2">
                            <div className="flex items-center gap-2 md:gap-3 min-w-0">
                                <h3 className="text-base md:text-lg font-bold shrink-0">Nächste Dividenden</h3>
                                <Calendar className="size-4 md:size-5 text-muted-foreground flex-shrink-0" />
                            </div>
                            <select
                                value={upcomingTimeframe}
                                onChange={(e) => setUpcomingTimeframe(Number(e.target.value))}
                                className="text-xs px-2 py-1 rounded border border-border bg-background flex-shrink-0 cursor-pointer"
                                title="Zeitraum auswählen"
                                aria-label="Zeitraum auswählen"
                            >
                                <option value={90}>3 Monate</option>
                                <option value={180}>6 Monate</option>
                                <option value={270}>9 Monate</option>
                                <option value={365}>1 Jahr</option>
                            </select>
                        </div>
                        <div className="space-y-3 flex-1 max-h-[420px] md:max-h-[500px] overflow-y-auto pr-1 md:pr-2 overscroll-contain touch-pan-y">
                            {upcomingDividends
                                .filter(div => {
                                    const diffTime = new Date(div.payDate).getTime() - new Date().getTime();
                                    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                                    return diffDays <= upcomingTimeframe;
                                })
                                .map((div, idx) => {
                                    const daysToEx = div.exDate ? Math.ceil((new Date(div.exDate).getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24)) : null;
                                    const showExWarning = daysToEx !== null && daysToEx >= 0;

                                    return (
                                        <div
                                            key={idx}
                                            onClick={() => navigate('/dividends')}
                                            className="p-2.5 sm:p-3 rounded-lg border border-border/40 bg-card/40 hover:bg-muted/50 transition-colors cursor-pointer min-w-0 flex gap-2.5 sm:gap-3"
                                        >
                                            {/* Links: Logo */}
                                            <Logo
                                                url={div.stock?.logoUrl}
                                                alt={div.stock.name}
                                                fallback={div.stock.symbol?.slice(0, 2) || '••'}
                                                size="size-9 sm:size-10"
                                                className="cursor-pointer hover:opacity-80 transition-opacity shrink-0 mt-0.5"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    navigate(`/stock/${div.stock.symbol}`);
                                                }}
                                            />

                                            {/* Rechts: Content */}
                                            <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                                                {/* Zeile 1: Name links, Betrag rechts */}
                                                <div className="flex items-start justify-between gap-2 min-w-0">
                                                    <div className="min-w-0 flex-1">
                                                        <p
                                                            className="font-bold text-sm sm:text-base leading-tight cursor-pointer hover:text-primary transition-colors truncate text-foreground"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                navigate(`/stock/${div.stock.symbol}`);
                                                            }}
                                                            title={div.stock.name}
                                                        >
                                                            <StockName name={div.stock.name} />
                                                        </p>
                                                        <span className="text-[11px] font-mono text-muted-foreground truncate block">
                                                            {div.stock.symbol}
                                                        </span>
                                                    </div>

                                                    {/* Betrag (USD & CHF exakt gleich gross) */}
                                                    <div className="text-right shrink-0">
                                                        <div className="font-bold text-xs text-green-600 dark:text-green-400 whitespace-nowrap leading-tight">
                                                            {formatCurrency(div.amount, div.currency, false)}
                                                        </div>
                                                        {div.currency !== 'CHF' && (
                                                            <div className="font-bold text-xs text-green-600 dark:text-green-400 whitespace-nowrap leading-tight">
                                                                {formatCurrency(convertToCHF(div.amount, div.currency), 'CHF', false)}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Zeile 2: Termine UNTEREINANDER */}
                                                <div className="flex items-end justify-between gap-2 pt-1 border-t border-border/30">
                                                    <div className="flex flex-col gap-1 min-w-0">
                                                        {showExWarning && (
                                                            <div className="flex items-center gap-1.5">
                                                                <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-400 font-bold shadow-sm whitespace-nowrap text-[10px]" title={`Ex-Datum am ${new Date(div.exDate!).toLocaleDateString('de-DE')}`}>
                                                                    <Bell className="size-2.5 shrink-0" />
                                                                    <span>Ex in {daysToEx} T.</span>
                                                                </div>
                                                                <span className="font-mono text-muted-foreground whitespace-nowrap text-[10px] sm:text-[11px] font-medium">
                                                                    {new Date(div.exDate!).toLocaleDateString('de-DE')}
                                                                </span>
                                                            </div>
                                                        )}

                                                        <div className="flex items-center gap-1.5">
                                                            <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-muted/70 text-muted-foreground font-medium whitespace-nowrap text-[10px]">
                                                                <Calendar className="size-2.5 shrink-0 opacity-70" />
                                                                <span>Zahltag</span>
                                                            </div>
                                                            <span className="font-mono text-muted-foreground whitespace-nowrap text-[10px] sm:text-[11px] font-medium">
                                                                {new Date(div.payDate).toLocaleDateString('de-DE')}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    <p className="text-[10px] sm:text-xs font-medium text-muted-foreground whitespace-nowrap shrink-0 pl-2 text-right">
                                                        {translateFrequency(div.stock.dividendFrequency)}
                                                    </p>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            {upcomingDividends.length === 0 && <p className="text-sm text-muted-foreground">Keine anstehenden Dividenden.</p>}
                        </div>
                    </div>

                    {/* Watchlist Opportunities (Blue Info Cards) */}
                    {
                        upcomingWatchlistDividends.length > 0 && (
                            <div className="col-span-1 p-3.5 sm:p-4 lg:p-5 rounded-xl bg-card border border-border shadow-sm min-w-0 overflow-hidden flex flex-col">
                                <div className="flex items-center justify-between mb-4 md:mb-6 gap-2">
                                    <div className="flex items-center gap-2 md:gap-3 min-w-0">
                                        <h3 className="text-base md:text-lg font-bold shrink-0">Watchlist Chancen</h3>
                                        <Info className="size-4 md:size-5 text-blue-500 flex-shrink-0" />
                                        <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 font-medium">
                                            {filteredWatchlistDividends.length}
                                        </span>
                                    </div>
                                    <select
                                        value={watchlistTimeframe}
                                        onChange={(e) => setWatchlistTimeframe(Number(e.target.value))}
                                        className="text-xs px-2 py-1 rounded border border-border bg-background flex-shrink-0 cursor-pointer"
                                        title="Zeitraum auswählen"
                                        aria-label="Zeitraum auswählen"
                                    >
                                        <option value={90}>3 Monate</option>
                                        <option value={180}>6 Monate</option>
                                        <option value={270}>9 Monate</option>
                                        <option value={365}>1 Jahr</option>
                                    </select>
                                </div>
                                <div className="space-y-3 flex-1 overflow-y-auto max-h-[420px] md:max-h-[500px] pr-1 md:pr-2 overscroll-contain touch-pan-y">
                                    {filteredWatchlistDividends.length > 0 ? (
                                        filteredWatchlistDividends.map((item, idx) => {
                                            // Filter dates again for display based on selection
                                            const visibleDates = item.exDates.filter(date => {
                                                const diffTime = new Date(date).getTime() - new Date().getTime();
                                                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                                                return diffDays <= watchlistTimeframe;
                                            });

                                            const nextExDate = visibleDates[0];
                                            if (!nextExDate) return null;
                                            const daysToEx = Math.ceil((new Date(nextExDate).getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24));
                                            const dateObj = item.stock.dividendDates?.find(d => d.exDate === nextExDate);
                                            const payDate = dateObj?.payDate || (item.stock.dividendExDate === nextExDate ? item.stock.dividendPayDate : null);

                                            return (
                                                <div
                                                    key={idx}
                                                    className="p-2.5 sm:p-3 rounded-lg border border-border/40 bg-card/40 hover:bg-muted/50 transition-colors min-w-0 flex gap-2.5 sm:gap-3"
                                                >
                                                    {/* Links: Logo */}
                                                    <Logo
                                                        url={item.stock?.logoUrl}
                                                        alt={item.stock.name}
                                                        fallback={item.stock.symbol?.slice(0, 2) || '••'}
                                                        size="size-9 sm:size-10"
                                                        className="cursor-pointer hover:opacity-80 transition-opacity shrink-0 mt-0.5"
                                                        onClick={() => navigate(`/stock/${item.stock.symbol}`)}
                                                    />

                                                    {/* Rechts: Content */}
                                                    <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                                                        {/* Zeile 1: Name links, Rendite rechts */}
                                                        <div className="flex items-start justify-between gap-2 min-w-0">
                                                            <div className="min-w-0 flex-1">
                                                                <p
                                                                    className="font-bold text-sm sm:text-base leading-tight cursor-pointer hover:text-primary transition-colors truncate text-foreground"
                                                                    onClick={() => navigate(`/stock/${item.stock.symbol}`)}
                                                                    title={item.stock.name}
                                                                >
                                                                    {item.stock.name}
                                                                </p>
                                                                <span className="text-[11px] font-mono text-muted-foreground truncate block">
                                                                    {item.stock.symbol}
                                                                </span>
                                                            </div>

                                                            {/* Rendite */}
                                                            <div className="text-right shrink-0">
                                                                <div className="font-bold text-xs sm:text-sm text-green-600 dark:text-green-400 whitespace-nowrap leading-tight">
                                                                    {item.stock.dividendYield ? `${item.stock.dividendYield.toFixed(2)}%` : '-'}
                                                                </div>
                                                                <p className="text-[9px] sm:text-[10px] text-muted-foreground uppercase tracking-wider font-semibold leading-none mt-0.5">
                                                                    Rendite
                                                                </p>
                                                            </div>
                                                        </div>

                                                        {/* Zeile 2: Termine UNTEREINANDER */}
                                                        <div className="flex items-end justify-between gap-2 pt-1 border-t border-border/30">
                                                            <div className="flex flex-col gap-1 min-w-0">
                                                                {nextExDate && (
                                                                    <div className="flex items-center gap-1.5">
                                                                        <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-400 font-bold shadow-sm whitespace-nowrap text-[10px]" title={`Ex-Datum am ${new Date(nextExDate).toLocaleDateString('de-DE')}`}>
                                                                            <Bell className="size-2.5 shrink-0" />
                                                                            <span>Ex in {daysToEx} T.</span>
                                                                        </div>
                                                                        <span className="font-mono text-muted-foreground whitespace-nowrap text-[10px] sm:text-[11px] font-medium">
                                                                            {new Date(nextExDate).toLocaleDateString('de-DE')}
                                                                        </span>
                                                                    </div>
                                                                )}

                                                                {payDate && (
                                                                    <div className="flex items-center gap-1.5">
                                                                        <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-muted/70 text-muted-foreground font-medium whitespace-nowrap text-[10px]">
                                                                            <Calendar className="size-2.5 shrink-0 opacity-70" />
                                                                            <span>Zahltag</span>
                                                                        </div>
                                                                        <span className="font-mono text-muted-foreground whitespace-nowrap text-[10px] sm:text-[11px] font-medium">
                                                                            {new Date(payDate).toLocaleDateString('de-DE')}
                                                                        </span>
                                                                    </div>
                                                                )}
                                                            </div>

                                                            {item.stock.dividendFrequency && (
                                                                <p className="text-[10px] sm:text-xs font-medium text-muted-foreground whitespace-nowrap shrink-0 pl-2 text-right">
                                                                    {translateFrequency(item.stock.dividendFrequency)}
                                                                </p>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })
                                    ) : (
                                        <p className="text-sm text-muted-foreground text-center py-4">
                                            Keine Chancen im gewählten Zeitraum.
                                        </p>
                                    )}
                                </div>
                                <div className="mt-3 pt-2 border-t border-border/50 flex items-center justify-between text-xs text-muted-foreground flex-shrink-0">
                                    <span>{filteredWatchlistDividends.length} {filteredWatchlistDividends.length === 1 ? 'Aktie' : 'Aktien'}</span>
                                    <button
                                        onClick={() => navigate('/watchlist')}
                                        className="text-blue-600 dark:text-blue-400 hover:underline font-medium"

                                    >
                                        Zur Watchlist →
                                    </button>
                                </div>
                            </div>
                        )
                    }
                </div>

                {/* NEW: Advanced Charts Section */}
                < div className="grid grid-cols-1 lg:grid-cols-2 gap-6" >
                    {/* Dividend Calendar */}
                    {/* Dividend Calendar */}
                    <div className="p-3 md:p-6 rounded-xl bg-card border border-border shadow-sm overflow-visible relative">
                        <div className="flex items-center justify-between mb-4 md:mb-6">
                            <div className="flex items-center gap-2">
                                <Calendar className="size-5 text-blue-500" />
                                <h3 className="text-lg font-bold">Dividenden Kalender</h3>
                            </div>
                        </div>
                        <DividendCalendarChart />
                    </div>

                    {/* Asset Allocation */}
                    <div className="p-3 md:p-6 rounded-xl bg-card border border-border shadow-sm overflow-visible relative">
                        <div className="flex items-center justify-between mb-6">
                            <div className="flex items-center gap-2">
                                <PieChartIcon className="size-5 text-purple-500" />
                                <h3 className="text-lg font-bold">Portfolio Allokation</h3>
                            </div>
                        </div>
                        <AssetAllocationChart />
                    </div>

                    {/* Risk Analysis Card */}
                    <div className="lg:col-span-2 p-0 overflow-hidden">
                        <RiskAnalysisCard />
                    </div>

                    {/* Removed duplicate TopPerformersCard */}

                </div >


                {/* Bottom Section: Dividends & Chart */}
                < div className="grid grid-cols-1 lg:grid-cols-7 gap-6" >

                    <div className="col-span-1 lg:col-span-7 p-6 rounded-xl bg-card border border-border shadow-sm">
                        <div className="flex items-center justify-between mb-6">
                            <div className="flex items-center gap-2 mt-1">
                                <span className="text-xs text-muted-foreground">Investiert (Aktien/ETF):</span>
                                <span className="text-xs font-medium text-foreground">
                                    {formatCurrency(totals.totalCostStock, 'CHF')}
                                </span>
                            </div>
                            <button
                                onClick={() => setIsHistoryModalOpen(true)}
                                className="flex items-center gap-1 text-xs bg-primary/10 hover:bg-primary/20 text-primary px-3 py-1.5 rounded-md transition-colors font-medium"
                            >
                                <Plus className="size-3" />
                                <span>Eintrag hinzufügen</span>
                            </button>
                        </div>

                        <div className="flex flex-col gap-8">
                            {/* Chart */}
                            <div className="w-full">
                                <HistoryChart />
                            </div>

                            {/* History Table */}
                            <div className="overflow-hidden border border-border rounded-lg bg-background/50 overflow-x-auto md:overflow-x-hidden xl:overflow-x-auto overscroll-x-none">
                                <table className="w-full text-sm text-left min-w-[500px]">
                                    <thead className="bg-muted/50 text-muted-foreground font-medium border-b border-border">
                                        <tr>
                                            <th className="px-3 py-2 text-left text-xs w-[140px]">Datum</th>
                                            <th className="px-2 py-2 text-right text-xs text-blue-500 font-bold w-[20%]">Aktien</th>
                                            <th className="px-2 py-2 text-right text-xs text-violet-500 font-bold w-[20%]">ETFs</th>
                                            <th className="px-2 py-2 text-right text-xs text-green-500 font-bold w-[20%]">Bank</th>
                                            <th className="px-2 py-2 text-right text-xs font-bold w-[20%]">Gesamt</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-border">
                                        {history.map((entry) => (
                                            <tr key={entry.id} className="hover:bg-muted/30 transition-colors group">
                                                <td className="px-3 py-2 font-medium text-xs whitespace-nowrap">
                                                    <div className="flex items-center gap-3 iphone-landscape-portfolio-title-group">
                                                        <div className="flex items-center gap-0.5">
                                                            <button
                                                                onClick={() => {
                                                                    setEditingHistoryEntry(entry);
                                                                    setIsHistoryModalOpen(true);
                                                                }}
                                                                className="p-1 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded transition-colors"
                                                                title="Eintrag bearbeiten"
                                                            >
                                                                <Edit className="size-3" />
                                                            </button>
                                                            <button
                                                                onClick={() => {
                                                                    setConfirmDeleteHistory({ isOpen: true, entryId: entry.id });
                                                                }}
                                                                className="p-1 text-muted-foreground hover:text-red-500 hover:bg-red-500/10 rounded transition-colors"
                                                                title="Eintrag löschen"
                                                            >
                                                                <Trash2 className="size-3" />
                                                            </button>
                                                        </div>
                                                        <span>{new Date(entry.date).toLocaleDateString('de-DE')}</span>
                                                    </div>
                                                </td>
                                                <td className="px-2 py-2 text-right text-xs text-blue-500 font-medium">
                                                    {entry.stockValue ? formatCurrency(entry.stockValue, 'CHF').replace('CHF', '') : '-'}
                                                </td>
                                                <td className="px-2 py-2 text-right text-xs text-violet-500 font-medium">
                                                    {entry.etfValue ? formatCurrency(entry.etfValue, 'CHF').replace('CHF', '') : '-'}
                                                </td>
                                                <td className="px-2 py-2 text-right text-xs text-green-500 font-medium">
                                                    {entry.cashValue ? formatCurrency(entry.cashValue, 'CHF').replace('CHF', '') : '-'}
                                                </td>
                                                <td className="px-2 py-2 text-right font-bold text-xs text-foreground whitespace-nowrap">
                                                    {formatCurrency(entry.totalValue, 'CHF').replace('CHF', '')}
                                                </td>
                                            </tr>
                                        ))}
                                        {history.length === 0 && (
                                            <tr>
                                                <td colSpan={3} className="px-3 py-8 text-center text-muted-foreground text-xs">
                                                    Keine Daten vorhanden.
                                                </td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>




                    {/* Top 5 Performance Chart */}
                    <div className="col-span-1 lg:col-span-7 p-6 rounded-xl bg-card border border-border shadow-sm flex flex-col min-h-[400px]">
                        <div className="flex items-center justify-between mb-6">
                            <h3 className="text-lg font-bold">Top 5 Performance</h3>
                            <BarChart3 className="size-5 text-muted-foreground" />
                        </div>
                        <div className="w-full h-[300px] min-h-[300px] min-w-0">
                            {hasMounted && chartData.length > 0 ? (
                                <ResponsiveContainer width="100%" height="100%" debounce={100} minWidth={1} minHeight={1}>
                                    <BarChart data={chartData} margin={{ top: 5, right: 20, left: -20, bottom: 40 }}>
                                        <XAxis
                                            dataKey="fullName"
                                            tick={({ x, y, payload }) => {
                                                const words = payload.value.split(' ');
                                                const lines = [];
                                                let currentLine = words[0];

                                                for (let i = 1; i < words.length; i++) {
                                                    if ((currentLine + ' ' + words[i]).length < 15) {
                                                        currentLine += ' ' + words[i];
                                                    } else {
                                                        lines.push(currentLine);
                                                        currentLine = words[i];
                                                    }
                                                }
                                                lines.push(currentLine);
                                                // Limit to 2 lines
                                                if (lines.length > 2) {
                                                    lines[1] = lines[1] + '...';
                                                    lines.length = 2;
                                                }

                                                return (
                                                    <g transform={`translate(${x},${y})`}>
                                                        {lines.map((line, index) => (
                                                            <text
                                                                key={index}
                                                                x={0}
                                                                y={0}
                                                                dy={16 + (index * 12)}
                                                                textAnchor="middle"
                                                                fill="currentColor"
                                                                fontSize={11}
                                                                opacity={0.7}
                                                            >
                                                                {line}
                                                            </text>
                                                        ))}
                                                    </g>
                                                );
                                            }}
                                            tickLine={false}
                                            axisLine={false}
                                            interval={0}
                                        />
                                        <YAxis
                                            tick={{ fill: 'currentColor', fontSize: 13, opacity: 0.7 }}
                                            tickLine={false}
                                            axisLine={false}
                                            tickFormatter={(value) => `${value}%`}
                                        />
                                        <Tooltip content={<CustomTooltip />} cursor={{ fill: 'transparent', opacity: 0.1 }} />
                                        <Bar dataKey="gain" radius={[4, 4, 0, 0]}>
                                            {chartData.map((entry, index) => (
                                                <Cell key={`cell-${index}`} fill={entry.gain >= 0 ? '#22c55e' : '#ef4444'} />
                                            ))}
                                        </Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            ) : (
                                <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
                                    Keine Performance-Daten verfügbar
                                </div>
                            )}
                        </div>
                    </div>


                </div >

                {/* Modals */}
                {
                    editingHistoryEntry && (
                        <AddHistoryEntryModal
                            isOpen={!!editingHistoryEntry}
                            onClose={() => setEditingHistoryEntry(null)}
                            editingEntry={editingHistoryEntry}
                            mode="edit"
                        />
                    )
                }

                <ConfirmModal
                    isOpen={confirmDeleteHistory.isOpen}
                    onClose={() => setConfirmDeleteHistory({ isOpen: false, entryId: null })}
                    onConfirm={() => {
                        if (confirmDeleteHistory.entryId) {
                            deleteHistoryEntry(confirmDeleteHistory.entryId);
                        }
                    }}
                    title="Eintrag löschen"
                    message="Möchten Sie diesen historischen Eintrag wirklich unwiderruflich löschen?"
                />
                <AddHistoryEntryModal
                    isOpen={isHistoryModalOpen}
                    onClose={() => {
                        setIsHistoryModalOpen(false);
                        setEditingHistoryEntry(null);
                    }}
                    editingEntry={editingHistoryEntry}
                    currentTotals={{
                        totalValue: totals.totalValue,
                        stockValue: totals.stockValue,
                        etfValue: totals.etfValue,
                        cashValue: totals.cashValue
                    }}
                />
                {/* NEW: Performance Details Modal */}
                <PerformanceDetailsModal
                    isOpen={showPerformanceDetails}
                    onClose={() => setShowPerformanceDetails(false)}
                    positions={positions}
                />
            </div >
        </div >
    );
}
