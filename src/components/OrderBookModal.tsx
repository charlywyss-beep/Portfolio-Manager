import { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { X, Search, Trash2, ClipboardList, CheckCircle2, Clock, AlertCircle, Calendar, ArrowDownToLine, Rocket, Check, RotateCcw, Building2, Pencil } from 'lucide-react';
import { usePortfolio } from '../context/PortfolioContext';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { convertToCHF } from '../utils/currency';
import { calculateOrderFeesCHF } from '../utils/brokerFees';
import { isSpotCryptoSymbol } from '../utils/market';
import { Logo } from './Logo';
import { ExecuteOrderModal } from './ExecuteOrderModal';
import { cn } from '../utils';
import type { OrderBookEntry, ExecuteOrderParams } from '../types';

function toLocalIsoDate(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function getQuickValidUntil(preset: 'weekend' | '7d' | '14d' | '30d' | 'ultimo' | 'unlimited'): string {
    if (preset === 'unlimited') return '';
    const now = new Date();
    if (preset === 'weekend') {
        const day = now.getDay(); // 0=So..6=Sa
        let diff = (5 - day + 7) % 7;
        if (diff === 0) diff = 7;
        const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
        return toLocalIsoDate(target);
    }
    if (preset === '7d') return toLocalIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));
    if (preset === '14d') return toLocalIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 14));
    if (preset === '30d') return toLocalIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 30));
    // ultimo: letzter Tag des aktuellen Monats (oder Folgemonat falls heute letzter Tag)
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    if (endOfMonth.getDate() === now.getDate()) {
        return toLocalIsoDate(new Date(now.getFullYear(), now.getMonth() + 2, 0));
    }
    return toLocalIsoDate(endOfMonth);
}

interface OrderBookModalProps {
    isOpen: boolean;
    onClose: () => void;
    onLoadIntoSimulator?: (entry: OrderBookEntry) => void;
    initialFilter?: 'all' | 'open' | 'executed' | 'expired';
}

export function OrderBookModal({ isOpen, onClose, onLoadIntoSimulator, initialFilter }: OrderBookModalProps) {
    const navigate = useNavigate();
    const { orderBook, updateOrderBookEntry, deleteOrderBookEntry, clearOrderBook, executeOrderBookEntry, stocks } = usePortfolio();
    const { rates } = useExchangeRates();
    const [filter, setFilter] = useState<'all' | 'open' | 'executed' | 'expired'>(initialFilter || 'all');
    const [searchTerm, setSearchTerm] = useState('');
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [executedSuccessId, setExecutedSuccessId] = useState<string | null>(null);
    const [executingOrder, setExecutingOrder] = useState<any | null>(null);
    const [reactivatingOrderId, setReactivatingOrderId] = useState<string | null>(null);
    const [reactivateShares, setReactivateShares] = useState('');
    const [reactivateLimit, setReactivateLimit] = useState('');
    const [reactivateValidUntil, setReactivateValidUntil] = useState('');

    useEffect(() => {
        if (isOpen) {
            setFilter(initialFilter || 'all');
            setReactivatingOrderId(null);
        }
    }, [isOpen, initialFilter]);

    const openReactivateForm = (order: OrderBookEntry, keepCurrentDate = false) => {
        setReactivatingOrderId(order.id);
        setReactivateShares(order.shares ? String(Number(order.shares.toFixed(4))) : '');
        const cleanLimit = Number.isFinite(order.limitPrice) && order.limitPrice > 0
            ? (order.limitPrice >= 1 ? order.limitPrice.toFixed(2) : Number(order.limitPrice.toFixed(4)).toString())
            : '';
        setReactivateLimit(cleanLimit);
        setReactivateValidUntil(keepCurrentDate ? (order.validUntil || '') : getQuickValidUntil('weekend'));
    };

    const handleSaveReactivate = (order: OrderBookEntry) => {
        const parsedShares = Number(reactivateShares.replace(',', '.'));
        const parsedLimitRaw = Number(reactivateLimit.replace(',', '.'));
        if (!Number.isFinite(parsedShares) || parsedShares <= 0) return;
        if (!Number.isFinite(parsedLimitRaw) || parsedLimitRaw <= 0) return;
        const parsedLimit = parsedLimitRaw >= 1 ? Number(parsedLimitRaw.toFixed(2)) : Number(parsedLimitRaw.toFixed(4));

        const newVolumeNative = parsedShares * parsedLimit;
        let fxRate = 1;
        if (order.currency && order.currency !== 'CHF') {
            if (order.volumeNative > 0 && order.volumeCHF > 0) {
                fxRate = order.volumeCHF / order.volumeNative;
            } else {
                const converted = convertToCHF(1, order.currency, rates);
                if (converted > 0) fxRate = converted;
            }
        }
        const newVolumeCHF = order.currency === 'CHF' ? newVolumeNative : newVolumeNative * fxRate;
        const orderIsCrypto = isSpotCryptoSymbol(order.stockSymbol || '');
        const defaultStamp = orderIsCrypto
            ? 0
            : (order.currency === 'GBP' || (order.stockSymbol || '').toUpperCase().endsWith('.L') || (order.stockIsin || '').toUpperCase().startsWith('GB'))
                ? 0.65
                : (order.currency && order.currency !== 'CHF')
                    ? 0.15
                    : 0.075;
        const recomputedFees = calculateOrderFeesCHF(newVolumeCHF, {
            broker: order.executedBroker || order.broker,
            feesConfig: order.feesConfig,
            isCrypto: orderIsCrypto,
            defaultStampDuty: defaultStamp
        });
        const feesCHF = recomputedFees
            ? recomputedFees.totalFeesCHF
            : (Number.isFinite(order.totalFeesCHF) ? order.totalFeesCHF : 0);
        const newTotalCHF = order.mode === 'buy'
            ? newVolumeCHF + feesCHF
            : Math.max(0, newVolumeCHF - feesCHF);

        updateOrderBookEntry(order.id, {
            status: 'open',
            shares: parsedShares,
            limitPrice: parsedLimit,
            validUntil: reactivateValidUntil,
            volumeNative: Number(newVolumeNative.toFixed(2)),
            volumeCHF: Number(newVolumeCHF.toFixed(2)),
            totalFeesCHF: Number(feesCHF.toFixed(2)),
            ...(recomputedFees?.feesConfig ? {
                feesConfig: {
                    ...order.feesConfig,
                    ...recomputedFees.feesConfig
                }
            } : {}),
            totalInvestOrProceedsCHF: Number(newTotalCHF.toFixed(2)),
            executedAt: undefined,
            executedPrice: undefined,
            executedShares: undefined,
            executedTotalCHF: undefined
        });
        setReactivatingOrderId(null);
    };

    const handleStockClick = (order: OrderBookEntry) => {
        const target = order.stockSymbol || order.stockId;
        if (!target) return;
        onClose();
        navigate(`/stock/${encodeURIComponent(target)}?from=orderbook`);
    };

    // Compute live status and distances for every order
    const enrichedOrders = useMemo(() => {
        const now = new Date();
        return (orderBook || []).map(order => {
            const stock = stocks.find(s => s.id === order.stockId || s.symbol.toLowerCase() === order.stockSymbol.toLowerCase());
            const currentPrice = stock?.currentPrice || 0;
            const dayLow = (stock as any)?.dayLow;
            const dayHigh = (stock as any)?.dayHigh;

            // Check expiration (end of day of validUntil)
            const expiryDate = order.validUntil ? new Date(`${order.validUntil}T23:59:59`) : null;
            const isDatePast = expiryDate ? expiryDate.getTime() < now.getTime() : false;

            // Check if limit reached
            let isLimitReached = false;
            let percentDistance = 0;

            if (currentPrice > 0 && order.limitPrice > 0) {
                if (order.mode === 'buy') {
                    // Executed if currentPrice <= limitPrice OR dayLow <= limitPrice
                    isLimitReached = currentPrice <= order.limitPrice || (dayLow !== undefined && dayLow <= order.limitPrice);
                    percentDistance = ((currentPrice - order.limitPrice) / order.limitPrice) * 100;
                } else {
                    // Sell: executed if currentPrice >= limitPrice OR dayHigh >= limitPrice
                    isLimitReached = currentPrice >= order.limitPrice || (dayHigh !== undefined && dayHigh >= order.limitPrice);
                    percentDistance = ((order.limitPrice - currentPrice) / order.limitPrice) * 100;
                }
            }

            // Effective status
            let effectiveStatus: 'open' | 'executed' | 'expired' = order.status;
            if (order.status === 'open') {
                if (isLimitReached) {
                    // Ready to execute or already filled
                    effectiveStatus = 'executed';
                } else if (isDatePast) {
                    effectiveStatus = 'expired';
                }
            }

            return {
                ...order,
                stock,
                currentPrice,
                dayLow,
                dayHigh,
                isLimitReached,
                percentDistance,
                effectiveStatus,
                isDatePast
            };
        });
    }, [orderBook, stocks]);

    const counts = useMemo(() => {
        const total = enrichedOrders.length;
        const open = enrichedOrders.filter(o => o.effectiveStatus === 'open').length;
        const executed = enrichedOrders.filter(o => o.effectiveStatus === 'executed').length;
        const expired = enrichedOrders.filter(o => o.effectiveStatus === 'expired').length;
        return { total, open, executed, expired };
    }, [enrichedOrders]);

    const filteredOrders = useMemo(() => {
        return enrichedOrders.filter(order => {
            if (filter !== 'all' && order.effectiveStatus !== filter) return false;
            if (!searchTerm.trim()) return true;
            const term = searchTerm.toLowerCase();
            return (
                (order.stockName && order.stockName.toLowerCase().includes(term)) ||
                (order.stockSymbol && order.stockSymbol.toLowerCase().includes(term)) ||
                (order.stockIsin && order.stockIsin.toLowerCase().includes(term))
            );
        });
    }, [enrichedOrders, filter, searchTerm]);

    if (!isOpen) return null;

    const fmtMoney = (val: number | undefined, curr: string) => {
        if (val === undefined || isNaN(val)) return '—';
        const formattedNum = new Intl.NumberFormat('de-CH', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        }).format(val);
        return `${formattedNum} ${curr}`;
    };

    const formatDate = (dateStr: string) => {
        try {
            return new Date(dateStr).toLocaleDateString('de-CH', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric'
            });
        } catch {
            return dateStr;
        }
    };

    const handleExecuteClick = (order: any) => {
        setExecutingOrder(order);
    };

    const handleExecuteWithParams = (orderId: string, params: ExecuteOrderParams) => {
        const success = executeOrderBookEntry(orderId, params);
        if (success) {
            setExecutedSuccessId(orderId);
            setTimeout(() => setExecutedSuccessId(null), 2500);
        }
    };

    if (!isOpen) return null;

    return createPortal(
        <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs z-[2000] flex items-center justify-center pt-[max(env(safe-area-inset-top,0px),3.5rem)] pb-[max(env(safe-area-inset-bottom,0px),0.75rem)] pl-[max(env(safe-area-inset-left,0px),0.375rem)] pr-[max(env(safe-area-inset-right,0px),0.375rem)] max-lg:landscape:pt-2 max-lg:landscape:pb-[max(env(safe-area-inset-bottom,0px),0.5rem)] max-lg:landscape:pl-[max(calc(env(safe-area-inset-left,0px)+0.5rem),3.75rem)] max-lg:landscape:pr-[max(calc(env(safe-area-inset-right,0px)+0.5rem),3.75rem)] lg:p-6 overflow-hidden overscroll-none animate-in fade-in duration-150"
            onClick={onClose}
        >
            <div
                className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-6xl h-full lg:h-[88vh] lg:max-h-[92dvh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200 text-foreground my-auto"
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div className="flex items-center justify-between gap-2 px-3 sm:px-5 py-2 sm:py-4 max-lg:landscape:px-3 max-lg:landscape:py-1.5 border-b border-border bg-muted/30 shrink-0">
                    <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                        <div className="p-1.5 sm:p-2.5 max-lg:landscape:p-1 rounded-xl max-lg:landscape:rounded-lg bg-blue-500/10 text-blue-400 shrink-0">
                            <ClipboardList className="size-4 sm:size-5 max-lg:landscape:size-4" />
                        </div>
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                                <h2 className="text-base sm:text-lg max-lg:landscape:text-sm font-bold leading-tight">Auftragsbuch</h2>
                                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/30 whitespace-nowrap">
                                    Offene Aufträge & Limite
                                </span>
                            </div>
                            <p className="hidden sm:block max-lg:landscape:hidden text-xs text-muted-foreground">
                                Automatische Überwachung von Limiten & Gültigkeitsdaten über Cloud-Sync
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1.5 max-lg:landscape:p-1 hover:bg-muted rounded-lg text-muted-foreground hover:text-foreground transition-colors shrink-0 cursor-pointer"
                    >
                        <X className="size-5 max-lg:landscape:size-4" />
                    </button>
                </div>

                {/* Filter and Search Bar */}
                <div className="px-3 sm:px-5 py-2 sm:py-3 max-lg:landscape:px-3 max-lg:landscape:py-1.5 border-b border-border bg-card space-y-1.5 sm:space-y-3 max-lg:landscape:space-y-0 shrink-0">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3">
                        {/* Status Filter Tabs: 2x2 Grid auf iPhone Portrait, einzeilig ab sm */}
                        <div className="grid grid-cols-2 sm:flex sm:items-center gap-1 sm:gap-2 text-xs font-medium w-full sm:w-fit shrink-0">
                            <button
                                onClick={() => setFilter('all')}
                                className={`h-8 sm:h-[34px] max-lg:landscape:h-7 px-2 sm:px-3 max-lg:landscape:px-2.5 rounded-lg transition-colors whitespace-nowrap text-xs font-bold inline-flex items-center justify-center gap-1.5 w-full sm:w-auto shrink-0 border cursor-pointer ${filter === 'all'
                                    ? 'bg-blue-600 text-white border-blue-400/60 shadow-xs'
                                    : 'bg-muted/60 text-muted-foreground border-border/70 hover:text-foreground hover:bg-muted'
                                    }`}
                            >
                                <span>Alle</span>
                                <span className="tabular-nums opacity-85">{counts.total}</span>
                            </button>
                            <button
                                onClick={() => setFilter('open')}
                                className={`h-8 sm:h-[34px] max-lg:landscape:h-7 px-2 sm:px-3.5 max-lg:landscape:px-2.5 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap text-xs font-bold w-full sm:w-auto shrink-0 border cursor-pointer ${filter === 'open'
                                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 shadow-xs'
                                    : 'bg-muted/60 text-muted-foreground border-border/70 hover:text-foreground hover:bg-muted'
                                    }`}
                            >
                                <Clock className="size-3 text-amber-400 shrink-0" />
                                <span>Läuft</span>
                                <span className="tabular-nums opacity-85">{counts.open}</span>
                            </button>
                            <button
                                onClick={() => setFilter('executed')}
                                className={`h-8 sm:h-[34px] max-lg:landscape:h-7 px-2 sm:px-3.5 max-lg:landscape:px-2.5 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap text-xs font-bold w-full sm:w-auto shrink-0 border cursor-pointer ${filter === 'executed'
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-xs'
                                    : 'bg-muted/60 text-muted-foreground border-border/70 hover:text-foreground hover:bg-muted'
                                    }`}
                            >
                                <CheckCircle2 className="size-3 text-emerald-400 shrink-0" />
                                <span>Limite erreicht</span>
                                <span className="tabular-nums opacity-85">{counts.executed}</span>
                            </button>
                            <button
                                onClick={() => setFilter('expired')}
                                className={`h-8 sm:h-[34px] max-lg:landscape:h-7 px-2 sm:px-3.5 max-lg:landscape:px-2.5 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap text-xs font-bold w-full sm:w-auto shrink-0 border cursor-pointer ${filter === 'expired'
                                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40 shadow-xs'
                                    : 'bg-muted/60 text-muted-foreground border-border/70 hover:text-foreground hover:bg-muted'
                                    }`}
                            >
                                <AlertCircle className="size-3 text-rose-400 shrink-0" />
                                <span>Abgelaufen</span>
                                <span className="tabular-nums opacity-85">{counts.expired}</span>
                            </button>
                        </div>

                        {/* Search Input */}
                        <div className="relative w-full sm:flex-1 sm:max-w-xs">
                            <Search className="absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 size-3.5 sm:size-4 text-muted-foreground" />
                            <input
                                type="text"
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                                placeholder="Nach Aktie, Symbol oder ISIN..."
                                className="w-full h-8 sm:h-auto max-lg:landscape:h-7 pl-8 sm:pl-9 pr-3 py-1 sm:py-1.5 max-lg:landscape:py-0 bg-muted/30 border border-border rounded-lg text-xs focus:outline-hidden focus:border-primary text-foreground placeholder:text-muted-foreground"
                            />
                        </div>
                    </div>
                </div>

                {/* Orders List: strikt vertikal mit Snap pro Kachel auf iPhone (Hoch- & Querformat) */}
                <div className="overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y snap-y snap-mandatory scroll-pt-2.5 lg:snap-none p-2.5 sm:p-5 max-lg:landscape:p-2 space-y-2.5 sm:space-y-3.5 max-lg:landscape:space-y-2 flex-1 min-h-0 flex flex-col bg-slate-100/70 dark:bg-slate-950/60">
                    {filteredOrders.length === 0 ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-muted-foreground space-y-3">
                            <ClipboardList className="size-12 mx-auto stroke-1 opacity-40 text-blue-400" />
                            <p className="text-sm font-medium">
                                {enrichedOrders.length === 0
                                    ? 'Noch keine Aufträge im Auftragsbuch angelegt.'
                                    : 'Keine Aufträge für den gewählten Filter gefunden.'}
                            </p>
                            <p className="text-xs max-w-md mx-auto text-muted-foreground/80">
                                Erstelle einen Kauf- oder Verkaufsauftrag mit gewünschtem Kauflimit und Gültigkeitsdatum im Simulator unter <strong>Kauf / Verkauf</strong>.
                            </p>
                        </div>
                    ) : (
                        filteredOrders.map(order => {
                            const isBuy = order.mode === 'buy';
                            const isBookedExecuted = order.status === 'executed';
                            const isLimitHitOpen = order.status === 'open' && order.isLimitReached;
                            const isExecuted = order.effectiveStatus === 'executed';
                            const isExpired = order.effectiveStatus === 'expired';
                            const isOpen = order.effectiveStatus === 'open';

                            return (
                                <div
                                    key={order.id}
                                    className={`w-full min-w-0 overflow-hidden shrink-0 snap-start snap-always rounded-xl border border-l-4 p-2.5 sm:px-5 sm:py-4 max-lg:landscape:p-2.5 shadow-sm transition-all space-y-2 sm:space-y-3 max-lg:landscape:space-y-1.5 ${isExecuted
                                        ? 'bg-emerald-50/40 dark:bg-slate-900/90 border-emerald-500/40 border-l-emerald-500'
                                        : isExpired
                                            ? 'bg-rose-50/30 dark:bg-slate-900/80 border-rose-500/35 border-l-rose-500 opacity-85'
                                            : isBuy
                                                ? 'bg-card dark:bg-slate-900/90 border-slate-300/90 dark:border-slate-700/80 border-l-emerald-500/80 hover:border-slate-400 dark:hover:border-slate-600'
                                                : 'bg-card dark:bg-slate-900/90 border-slate-300/90 dark:border-slate-700/80 border-l-rose-500/80 hover:border-slate-400 dark:hover:border-slate-600'
                                        }`}
                                >
                                    {/* Top Status Header: auf Mobil sauber zweizeilig, ab sm einzeilig */}
                                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-3 border-b border-border/50 pb-2 sm:pb-3 max-lg:landscape:pb-1.5 min-w-0">
                                        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-wrap">
                                            <span
                                                className={`w-[64px] sm:w-[72px] h-7 sm:h-[34px] text-xs font-bold rounded-lg uppercase tracking-wider inline-flex items-center justify-center shrink-0 ${isBuy
                                                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                                    : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                                                    }`}
                                            >
                                                {isBuy ? 'Kauf' : 'Verkauf'}
                                            </span>
                                            <Logo
                                                url={order.stock?.logoUrl}
                                                alt={order.stockName || order.stockSymbol}
                                                fallback={order.stockSymbol?.slice(0, 2) || '••'}
                                                size="size-7 sm:size-[34px]"
                                                className="shrink-0 cursor-pointer hover:opacity-80 transition-opacity rounded-lg"
                                                onClick={() => handleStockClick(order)}
                                            />
                                            <div className="flex items-center gap-2 min-w-0">
                                                <button
                                                    type="button"
                                                    onClick={() => handleStockClick(order)}
                                                    className="font-bold text-base sm:text-lg text-foreground hover:text-blue-500 hover:underline transition-colors cursor-pointer text-left truncate leading-tight"
                                                    title={`${order.stockName || 'Aktie'} – Zur Aktie & Chart wechseln`}
                                                >
                                                    <span>{order.stockName || 'Aktie'}</span>
                                                </button>
                                                {order.stockSymbol && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleStockClick(order)}
                                                        className="font-mono text-xs sm:text-sm font-semibold text-muted-foreground bg-muted/80 hover:bg-blue-500/15 hover:text-blue-400 px-2 py-0.5 rounded-md transition-colors cursor-pointer shrink-0"
                                                        title={`${order.stockSymbol} – Zur Aktie & Chart wechseln`}
                                                    >
                                                        {order.stockSymbol}
                                                    </button>
                                                )}
                                            </div>
                                            {order.stockIsin && (
                                                <span className="text-[11px] text-muted-foreground hidden lg:inline shrink-0">
                                                    ISIN: {order.stockIsin}
                                                </span>
                                            )}
                                            {(order.executedBroker || order.broker) && (
                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 shrink-0">
                                                    <Building2 className="size-3 shrink-0" />
                                                    {order.executedBroker || order.broker}
                                                </span>
                                            )}
                                        </div>

                                        {/* Status Badge */}
                                        <div className="flex items-center gap-1.5 flex-wrap sm:justify-end min-w-0 sm:shrink-0">
                                            {isExecuted && (
                                                <span className={cn(
                                                    "h-7 sm:h-[34px] px-2.5 sm:px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 leading-normal bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 whitespace-nowrap",
                                                    isLimitHitOpen && "animate-pulse"
                                                )}>
                                                    <CheckCircle2 className="size-3.5 shrink-0" />
                                                    {isBookedExecuted ? 'Ausgeführt' : 'Limite erreicht'}
                                                </span>
                                            )}
                                            {isExpired && (
                                                <div className="flex items-center gap-1.5 flex-wrap sm:justify-end">
                                                    {order.currentPrice > 0 && (
                                                        <span className="h-7 sm:h-[34px] px-2 sm:px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 font-mono bg-muted/60 text-foreground border border-border/70 leading-normal tabular-nums whitespace-nowrap">
                                                            <span className="text-muted-foreground font-sans font-medium">Kurs:</span>
                                                            {fmtMoney(order.currentPrice, order.currency)}
                                                        </span>
                                                    )}
                                                    {order.currentPrice > 0 && order.limitPrice > 0 && (
                                                        <span className={cn(
                                                            "h-7 sm:h-[34px] px-2 sm:px-2.5 rounded-lg text-xs font-bold inline-flex items-center font-mono border shadow-2xs leading-normal tabular-nums whitespace-nowrap",
                                                            order.isLimitReached
                                                                ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40"
                                                                : "bg-red-500/15 text-red-500 dark:text-red-400 border-red-500/30"
                                                        )}>
                                                            Gap: {order.percentDistance > 0 ? '+' : ''}{order.percentDistance.toFixed(1)}%
                                                        </span>
                                                    )}
                                                    <span className="h-7 sm:h-[34px] px-2 sm:px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 leading-normal bg-rose-500/20 text-rose-400 border border-rose-500/40 whitespace-nowrap">
                                                        <AlertCircle className="size-3.5 shrink-0" />
                                                        Abgelaufen
                                                    </span>
                                                </div>
                                            )}
                                            {isOpen && (
                                                <div className="flex items-center gap-1.5 flex-wrap sm:justify-end">
                                                    {order.currentPrice > 0 && order.limitPrice > 0 && (
                                                        <span className={cn(
                                                            "h-7 sm:h-[34px] px-2 sm:px-2.5 rounded-lg text-xs font-bold inline-flex items-center font-mono border shadow-2xs leading-normal tabular-nums whitespace-nowrap",
                                                            order.isLimitReached
                                                                ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40 animate-pulse"
                                                                : "bg-red-500/15 text-red-500 dark:text-red-400 border-red-500/30"
                                                        )}>
                                                            Gap: {order.percentDistance > 0 ? '+' : ''}{order.percentDistance.toFixed(1)}%
                                                        </span>
                                                    )}
                                                    <span className="h-7 sm:h-[34px] px-2 sm:px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 leading-normal bg-amber-500/20 text-amber-300 border border-amber-500/40 whitespace-nowrap">
                                                        <Clock className="size-3.5 text-amber-400 shrink-0" />
                                                        Wartet auf Limite
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Live Monitoring Banner */}
                                    {isExecuted && (
                                        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200">
                                            <div className="flex items-center gap-2">
                                                <CheckCircle2 className="size-4 text-emerald-400 shrink-0" />
                                                <span>
                                                    {isBookedExecuted ? (
                                                        <>
                                                            <strong>Auftrag ausgeführt</strong> · Verbucht zu <strong>{fmtMoney(order.executedPrice || order.limitPrice, order.currency)}</strong>
                                                            {order.executedAt && <span className="ml-1 text-emerald-300">· Am {formatDate(order.executedAt)}</span>}
                                                        </>
                                                    ) : (
                                                        <>
                                                            <strong>Meldung:</strong> Limite von <strong>{fmtMoney(order.limitPrice, order.currency)}</strong> erreicht
                                                            {order.currentPrice > 0 && (
                                                                <span className="ml-1.5 text-emerald-300">
                                                                    · Aktuell {fmtMoney(order.currentPrice, order.currency)}
                                                                    {isBuy && order.dayLow !== undefined && order.dayLow < order.currentPrice ? ` · Tagestief ${fmtMoney(order.dayLow, order.currency)}` : ''}
                                                                    {!isBuy && order.dayHigh !== undefined && order.dayHigh > order.currentPrice ? ` · Tageshoch ${fmtMoney(order.dayHigh, order.currency)}` : ''}
                                                                </span>
                                                            )}
                                                        </>
                                                    )}
                                                </span>
                                            </div>

                                            {!isBookedExecuted ? (
                                                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                                    <button
                                                        type="button"
                                                        onClick={() => reactivatingOrderId === order.id ? setReactivatingOrderId(null) : openReactivateForm(order, true)}
                                                        className="h-8 px-3 py-0 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 font-semibold inline-flex items-center gap-1.5 leading-normal transition-colors cursor-pointer whitespace-nowrap"
                                                        title="Limite neu beurteilen und anpassen, z. B. bei weiter laufendem Trend nachziehen"
                                                    >
                                                        <Pencil className="size-3.5 shrink-0" />
                                                        <span>Limite anpassen</span>
                                                    </button>
                                                    <button
                                                        onClick={() => handleExecuteClick(order)}
                                                        className="h-8 px-3 py-0 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold inline-flex items-center gap-1.5 leading-normal shadow-xs transition-all active:scale-95 cursor-pointer whitespace-nowrap"
                                                    >
                                                        {executedSuccessId === order.id ? (
                                                            <>
                                                                <Check className="size-3.5 shrink-0" />
                                                                <span>Ins Depot gebucht</span>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <Rocket className="size-3.5 shrink-0" />
                                                                <span>Ins Depot übernehmen</span>
                                                            </>
                                                        )}
                                                    </button>
                                                </div>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => handleExecuteClick(order)}
                                                    className="text-xs text-emerald-300 font-semibold flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 transition-colors cursor-pointer"
                                                    title="Buchungsdaten & Broker ansehen oder anpassen"
                                                >
                                                    <Check className="size-3 text-emerald-400" />
                                                    <span>Bereits im Depot verbucht{order.executedBroker ? ` · ${order.executedBroker}` : ''}</span>
                                                </button>
                                            )}
                                        </div>
                                    )}

                                    {isExpired && (
                                        <div className="flex flex-wrap items-center justify-between gap-2 p-2 sm:p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                                            <div className="flex items-center gap-2 min-w-0">
                                                <AlertCircle className="size-4 text-rose-400 shrink-0" />
                                                <span className="leading-snug">
                                                    <strong>Abgelaufen am {formatDate(order.validUntil)}</strong> · Limite {fmtMoney(order.limitPrice, order.currency)} nicht erreicht.
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => reactivatingOrderId === order.id ? setReactivatingOrderId(null) : openReactivateForm(order)}
                                                className="h-7 px-3 py-0 inline-flex items-center justify-center gap-1.5 leading-none rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 font-semibold text-xs transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                                                title="Auftrag mit neuer Stückzahl, neuem Limit und neuem Gültigkeitsdatum reaktivieren"
                                            >
                                                <RotateCcw className="size-3.5 shrink-0" />
                                                <span>Reaktivieren</span>
                                            </button>
                                        </div>
                                    )}

                                    {/* Inline Reaktivieren-Formular */}
                                    {reactivatingOrderId === order.id && (() => {
                                        const liveLimit = Number(reactivateLimit.replace(',', '.'));
                                        const liveGap = order.currentPrice > 0 && Number.isFinite(liveLimit) && liveLimit > 0
                                            ? (order.mode === 'buy'
                                                ? ((order.currentPrice - liveLimit) / liveLimit) * 100
                                                : ((liveLimit - order.currentPrice) / liveLimit) * 100)
                                            : null;
                                        return (
                                        <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/8 space-y-3">
                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                                <div className="flex items-center gap-2.5 flex-wrap">
                                                    <span className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
                                                        {isExpired ? (
                                                            <>
                                                                <RotateCcw className="size-3.5 shrink-0" />
                                                                Auftrag reaktivieren · Neue Zahlen &amp; Gültigkeitsdatum
                                                            </>
                                                        ) : (
                                                            <>
                                                                <Pencil className="size-3.5 shrink-0" />
                                                                Auftrag bearbeiten · Menge, Limit &amp; Gültigkeitsdatum
                                                            </>
                                                        )}
                                                    </span>
                                                    {order.currentPrice > 0 && (
                                                        <span className="h-6 px-2 py-0 inline-flex items-center gap-1.5 leading-none rounded-md bg-background/80 border border-border text-xs font-mono tabular-nums text-foreground">
                                                            <span className="text-muted-foreground font-sans">Aktuell:</span>
                                                            <strong>{fmtMoney(order.currentPrice, order.currency)}</strong>
                                                            {liveGap !== null && (
                                                                <span className={cn(
                                                                    "font-bold",
                                                                    liveGap <= 0 ? "text-emerald-400" : "text-red-400"
                                                                )}>
                                                                    · Gap {liveGap > 0 ? '+' : ''}{liveGap.toFixed(1)}%
                                                                </span>
                                                            )}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-1 flex-wrap">
                                                    {([
                                                        { id: 'weekend', label: 'Wochenende' },
                                                        { id: '7d', label: '+7 T.' },
                                                        { id: '14d', label: '+14 T.' },
                                                        { id: '30d', label: '+30 T.' },
                                                        { id: 'ultimo', label: 'Monatsende' },
                                                        { id: 'unlimited', label: 'Unbefristet' }
                                                    ] as const).map(p => {
                                                        const isUnlimitedActive = p.id === 'unlimited' && reactivateValidUntil === '';
                                                        return (
                                                            <button
                                                                key={p.id}
                                                                type="button"
                                                                onClick={() => setReactivateValidUntil(getQuickValidUntil(p.id))}
                                                                className={cn(
                                                                    "h-6 px-2 py-0 inline-flex items-center justify-center leading-normal rounded border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                                                                    isUnlimitedActive
                                                                        ? "border-amber-500/60 bg-amber-500/20 text-amber-300 font-semibold"
                                                                        : "border-border bg-background/80 hover:bg-muted text-muted-foreground hover:text-foreground"
                                                                )}
                                                            >
                                                                {p.label}
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                                                <div className="sm:col-span-3 space-y-1">
                                                    <label className="text-xs font-medium text-muted-foreground block">Stückzahl</label>
                                                    <input
                                                        type="number"
                                                        min="0.0001"
                                                        step="any"
                                                        value={reactivateShares}
                                                        onChange={(e) => setReactivateShares(e.target.value)}
                                                        className="w-full h-8 px-2.5 py-0 rounded-lg border border-input bg-background text-foreground text-xs font-mono tabular-nums"
                                                    />
                                                </div>
                                                <div className="sm:col-span-3 space-y-1">
                                                    <label className="text-xs font-medium text-muted-foreground block">Limit {order.currency}</label>
                                                    <input
                                                        type="number"
                                                        min="0.0001"
                                                        step="any"
                                                        value={reactivateLimit}
                                                        onChange={(e) => setReactivateLimit(e.target.value)}
                                                        className="w-full h-8 px-2.5 py-0 rounded-lg border border-input bg-background text-foreground text-xs font-mono tabular-nums"
                                                    />
                                                </div>
                                                <div className="sm:col-span-3 space-y-1">
                                                    <label className="text-xs font-medium text-muted-foreground block">
                                                        {reactivateValidUntil ? 'Gültig bis' : 'Gültigkeit · Unbefristet'}
                                                    </label>
                                                    <input
                                                        type="date"
                                                        value={reactivateValidUntil}
                                                        onChange={(e) => setReactivateValidUntil(e.target.value)}
                                                        className="w-full h-8 px-2.5 py-0 rounded-lg border border-input bg-background text-foreground text-xs font-mono"
                                                    />
                                                </div>
                                                <div className="sm:col-span-3 flex items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleSaveReactivate(order)}
                                                        disabled={!reactivateShares || !reactivateLimit}
                                                        className="flex-1 h-8 px-3 py-0 inline-flex items-center justify-center gap-1 leading-normal rounded-lg bg-amber-500 hover:bg-amber-600 disabled:opacity-45 text-slate-950 font-bold text-xs transition-colors cursor-pointer whitespace-nowrap"
                                                    >
                                                        {isExpired ? <RotateCcw className="size-3.5 shrink-0" /> : <Check className="size-3.5 shrink-0" />}
                                                        <span>{isExpired ? 'Aktivieren' : 'Speichern'}</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setReactivatingOrderId(null)}
                                                        className="h-8 px-2.5 py-0 inline-flex items-center justify-center leading-none rounded-lg border border-border bg-background hover:bg-muted text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                                                    >
                                                        Abbrechen
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                        );
                                    })()}

                                    {isOpen && (
                                        <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-border/30 text-xs">
                                            <div className="flex items-center gap-2 text-foreground flex-wrap">
                                                <Clock className="size-3.5 text-amber-400 shrink-0" />
                                                <span>
                                                    <strong>Limit:</strong> {fmtMoney(order.limitPrice, order.currency)}
                                                    {order.currentPrice > 0 ? (
                                                        <>
                                                            <span className="text-muted-foreground mx-1.5">•</span>
                                                            <span className="text-muted-foreground">Aktuell:</span> <strong>{fmtMoney(order.currentPrice, order.currency)}</strong>
                                                        </>
                                                    ) : (
                                                        <span className="text-muted-foreground ml-1.5">(Wartet auf Kurssignal)</span>
                                                    )}
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => reactivatingOrderId === order.id ? setReactivatingOrderId(null) : openReactivateForm(order, true)}
                                                title="Gültigkeitsdatum, Limit oder Stückzahl bearbeiten"
                                                className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground font-medium shrink-0 transition-colors cursor-pointer"
                                            >
                                                <Calendar className="size-3.5" />
                                                <span>
                                                    {order.validUntil ? (
                                                        <>Gültig bis: <strong className="text-foreground underline decoration-dotted underline-offset-2">{formatDate(order.validUntil)}</strong></>
                                                    ) : (
                                                        <strong className="text-foreground underline decoration-dotted underline-offset-2">Unbefristet · bis Limite</strong>
                                                    )}
                                                </span>
                                                <Pencil className="size-3 opacity-70" />
                                            </button>
                                        </div>
                                    )}

                                    {/* Metrics Grid */}
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-3 max-lg:landscape:gap-2 text-xs">
                                        <div className="min-w-0 p-2 sm:p-2.5 max-lg:landscape:p-1.5 rounded-lg bg-muted/40 border border-border/70 flex flex-col justify-between">
                                            <div className="text-xs uppercase font-semibold text-muted-foreground tracking-wide mb-0.5 sm:mb-1 max-lg:landscape:mb-0.5">
                                                {order.status === 'executed' ? 'Ausführung' : 'Menge & Limite'}
                                            </div>
                                            <div className="font-mono font-bold text-xs sm:text-sm max-lg:landscape:text-xs text-foreground break-words tabular-nums">
                                                {order.executedShares || order.shares} Stk. à {fmtMoney(order.executedPrice || order.limitPrice, order.currency)}
                                            </div>
                                            {order.status === 'executed' && order.executedPrice && order.executedPrice !== order.limitPrice && (
                                                <div className="text-xs text-muted-foreground mt-0.5">
                                                    Limit war {fmtMoney(order.limitPrice, order.currency)}
                                                </div>
                                            )}
                                        </div>
                                        <div className="min-w-0 p-2 sm:p-2.5 max-lg:landscape:p-1.5 rounded-lg bg-muted/40 border border-border/70 flex flex-col justify-between">
                                            <div className="text-xs uppercase font-semibold text-muted-foreground tracking-wide mb-0.5 sm:mb-1 max-lg:landscape:mb-0.5">Auftragsvolumen</div>
                                            <div className="font-mono font-bold text-xs sm:text-sm max-lg:landscape:text-xs text-foreground break-words tabular-nums">
                                                {fmtMoney(order.status === 'executed' && order.executedPrice ? ((order.executedShares || order.shares) * order.executedPrice) : order.volumeNative, order.currency)}
                                            </div>
                                            {order.currency !== 'CHF' && (
                                                <div className="text-xs text-muted-foreground mt-0.5 font-medium tabular-nums">
                                                    ≈ {fmtMoney(order.status === 'executed' && order.executedTotalCHF ? order.executedTotalCHF : order.volumeCHF, 'CHF')}
                                                </div>
                                            )}
                                        </div>
                                        <div className="min-w-0 p-2 sm:p-2.5 max-lg:landscape:p-1.5 rounded-lg bg-muted/40 border border-border/70 flex flex-col justify-between">
                                            <div className="text-xs uppercase font-semibold text-muted-foreground tracking-wide mb-0.5 sm:mb-1 max-lg:landscape:mb-0.5">Gebühren CHF</div>
                                            <div className="font-mono font-bold text-xs sm:text-sm max-lg:landscape:text-xs text-foreground tabular-nums">
                                                {fmtMoney(order.totalFeesCHF, 'CHF')}
                                            </div>
                                        </div>
                                        <div className="min-w-0 p-2 sm:p-2.5 max-lg:landscape:p-1.5 rounded-lg bg-primary/10 border border-primary/30 flex flex-col justify-between">
                                            <div className="text-xs uppercase font-semibold text-primary tracking-wide mb-0.5 sm:mb-1 max-lg:landscape:mb-0.5">
                                                {isBuy ? 'Investition Total' : 'Erlös Total'}
                                            </div>
                                            <div className="font-mono font-bold text-xs sm:text-base max-lg:landscape:text-sm text-foreground tabular-nums">
                                                {fmtMoney(order.status === 'executed' && order.executedTotalCHF ? order.executedTotalCHF : order.totalInvestOrProceedsCHF, 'CHF')}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Bottom Action Footer */}
                                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 sm:pt-2.5 max-lg:landscape:pt-1.5 border-t border-border/40 text-xs">
                                        <div className="flex items-center gap-3 text-muted-foreground text-[11px]">
                                            <span>Erstellt: {formatDate(order.createdAt)}</span>
                                            {order.status === 'executed' && order.executedAt && (
                                                <span className="text-emerald-400 font-semibold">
                                                    • Ausgeführt am: {formatDate(order.executedAt)}
                                                </span>
                                            )}
                                        </div>

                                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                            {/* Load into Simulator */}
                                            {onLoadIntoSimulator && (
                                                <button
                                                    onClick={() => {
                                                        onLoadIntoSimulator(order);
                                                        onClose();
                                                    }}
                                                    className="px-2.5 py-1.5 rounded-lg bg-muted hover:bg-muted/80 text-foreground font-medium flex items-center gap-1.5 transition-colors border border-border/60 text-xs whitespace-nowrap"
                                                    title="In den Simulator laden"
                                                >
                                                    <ArrowDownToLine className="size-3.5 text-blue-400 shrink-0" />
                                                    <span>In Simulator laden</span>
                                                </button>
                                            )}

                                            {/* Edit open order (Date, Limit, Shares) */}
                                            {order.status !== 'executed' && !isExpired && (
                                                <button
                                                    type="button"
                                                    onClick={() => reactivatingOrderId === order.id ? setReactivatingOrderId(null) : openReactivateForm(order, true)}
                                                    className="px-2.5 py-1.5 rounded-lg bg-muted hover:bg-muted/80 text-foreground border border-border/60 font-medium flex items-center gap-1.5 transition-colors text-xs whitespace-nowrap cursor-pointer"
                                                    title="Gültigkeitsdatum, Limit oder Stückzahl anpassen"
                                                >
                                                    <Pencil className="size-3.5 text-amber-400 shrink-0" />
                                                    <span>Bearbeiten</span>
                                                </button>
                                            )}

                                            {/* Manual Execute toggle if needed */}
                                            {order.status !== 'executed' && (
                                                <button
                                                    onClick={() => handleExecuteClick(order)}
                                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 border border-emerald-500/30 font-medium flex items-center gap-1.5 transition-colors text-xs whitespace-nowrap cursor-pointer"
                                                    title="Manuell als ausgeführt ins Depot buchen"
                                                >
                                                    <Check className="size-3.5 shrink-0" />
                                                    <span>Jetzt ausführen</span>
                                                </button>
                                            )}

                                            {/* Delete */}
                                            {confirmDeleteId === order.id ? (
                                                <div className="flex items-center gap-1.5">
                                                    <button
                                                        onClick={() => {
                                                            deleteOrderBookEntry(order.id);
                                                            setConfirmDeleteId(null);
                                                        }}
                                                        className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs transition-colors"
                                                    >
                                                        Ja, löschen
                                                    </button>
                                                    <button
                                                        onClick={() => setConfirmDeleteId(null)}
                                                        className="px-2 py-1.5 rounded-lg bg-muted hover:bg-muted/80 text-muted-foreground text-xs transition-colors"
                                                    >
                                                        Abbrechen
                                                    </button>
                                                </div>
                                            ) : (
                                                <button
                                                    onClick={() => setConfirmDeleteId(order.id)}
                                                    className="p-1.5 rounded-lg hover:bg-rose-500/10 text-muted-foreground hover:text-rose-400 transition-colors"
                                                    title="Auftrag entfernen"
                                                >
                                                    <Trash2 className="size-4" />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-between gap-2 px-3 sm:px-5 py-2 sm:py-3 max-lg:landscape:px-3 max-lg:landscape:py-1 border-t border-border bg-muted/20 text-xs shrink-0">
                    <span className="text-muted-foreground truncate">
                        {counts.total} Auftrag{counts.total === 1 ? '' : 'e'} · Cloud-Sync
                    </span>
                    {counts.total > 0 && (
                        <button
                            onClick={() => {
                                if (window.confirm('Möchtest du wirklich alle Aufträge aus dem Auftragsbuch löschen?')) {
                                    clearOrderBook();
                                }
                            }}
                            className="text-xs text-rose-400 hover:text-rose-300 hover:underline transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                            Auftragsbuch leeren
                        </button>
                    )}
                </div>
            </div>

            {/* Execute Order Modal */}
            <ExecuteOrderModal
                isOpen={!!executingOrder}
                onClose={() => setExecutingOrder(null)}
                order={executingOrder}
                onExecute={handleExecuteWithParams}
            />
        </div>,
        document.body
    );
}
