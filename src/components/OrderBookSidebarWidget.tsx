import { useState, useMemo } from 'react';
import { ClipboardList } from 'lucide-react';
import { usePortfolio } from '../context/PortfolioContext';
import { OrderBookModal } from './OrderBookModal';
import { cn } from '../utils';

interface OrderBookSidebarWidgetProps {
    onNavigate?: () => void;
}

export function OrderBookSidebarWidget({ onNavigate }: OrderBookSidebarWidgetProps) {
    const { orderBook, stocks } = usePortfolio();
    const [isOpen, setIsOpen] = useState(false);
    const [initialFilter, setInitialFilter] = useState<'all' | 'open' | 'executed' | 'expired'>('all');

    // Exakt gleiche Live-Status-Logik wie in OrderBookModal.tsx
    const counts = useMemo(() => {
        const now = new Date();
        let open = 0;
        let expired = 0;
        let executed = 0;
        const reachedList: { name: string; mode: 'buy' | 'sell'; limitPrice: number; currency: string }[] = [];

        for (const order of orderBook || []) {
            const stock = stocks.find(
                s => s.id === order.stockId || s.symbol.toLowerCase() === order.stockSymbol.toLowerCase()
            );
            const currentPrice = stock?.currentPrice || 0;
            const dayLow = (stock as any)?.dayLow;
            const dayHigh = (stock as any)?.dayHigh;

            const expiryDate = order.validUntil ? new Date(`${order.validUntil}T23:59:59`) : null;
            const isDatePast = expiryDate ? expiryDate.getTime() < now.getTime() : false;

            let isLimitReached = false;
            if (currentPrice > 0 && order.limitPrice > 0) {
                if (order.mode === 'buy') {
                    isLimitReached = currentPrice <= order.limitPrice || (dayLow !== undefined && dayLow <= order.limitPrice);
                } else {
                    isLimitReached = currentPrice >= order.limitPrice || (dayHigh !== undefined && dayHigh >= order.limitPrice);
                }
            }

            let effectiveStatus: 'open' | 'executed' | 'expired' = order.status;
            if (order.status === 'open') {
                if (isLimitReached) {
                    effectiveStatus = 'executed';
                    reachedList.push({
                        name: order.stockName || order.stockSymbol,
                        mode: order.mode,
                        limitPrice: order.limitPrice,
                        currency: order.currency
                    });
                } else if (isDatePast) {
                    effectiveStatus = 'expired';
                }
            }

            if (effectiveStatus === 'open') open++;
            else if (effectiveStatus === 'expired') expired++;
            else if (effectiveStatus === 'executed') executed++;
        }

        return { open, expired, executed, reachedList, total: open + expired + executed };
    }, [orderBook, stocks]);

    const openWithFilter = (f: 'all' | 'open' | 'executed' | 'expired') => {
        setInitialFilter(f);
        setIsOpen(true);
    };

    return (
        <>
            <div
                onClick={() => openWithFilter('all')}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openWithFilter('all');
                    }
                }}
                className={cn(
                    "w-full text-left px-3 py-1.5 xl:px-3.5 xl:py-3 rounded-xl border transition-colors cursor-pointer",
                    counts.reachedList.length > 0
                        ? "border-emerald-500/55 bg-emerald-500/10 hover:bg-emerald-500/16"
                        : counts.expired > 0
                            ? "border-rose-500/45 bg-rose-500/8 hover:bg-rose-500/14"
                            : counts.open > 0
                                ? "border-amber-500/40 bg-amber-500/8 hover:bg-amber-500/14"
                                : "border-border/80 bg-muted/40 hover:bg-muted/70"
                )}
                title="Auftragsbuch öffnen · Orange läuft · Rot abgelaufen · Grün Limite erreicht"
            >
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <ClipboardList
                            className={cn(
                                "size-4 xl:size-5 shrink-0",
                                counts.reachedList.length > 0
                                    ? "text-emerald-500 dark:text-emerald-400"
                                    : counts.expired > 0
                                        ? "text-rose-500 dark:text-rose-400"
                                        : counts.open > 0
                                            ? "text-amber-500 dark:text-amber-400"
                                            : "text-blue-500 dark:text-blue-400"
                            )}
                        />
                        <span className="text-sm xl:text-base font-bold text-foreground dark:text-white truncate">
                            Auftragsbuch
                        </span>
                    </div>
                    {counts.total > 0 && (
                        <span className="h-6 min-w-[24px] px-1.5 inline-flex items-center justify-center rounded-full bg-muted text-foreground/85 text-xs xl:text-sm font-bold leading-none tabular-nums">
                            {counts.total}
                        </span>
                    )}
                </div>

                {counts.total === 0 ? (
                    <div className="mt-1.5 text-xs xl:text-sm font-medium text-muted-foreground">
                        Keine Aufträge
                    </div>
                ) : (
                    <div className="mt-1.5 xl:mt-2 flex items-center gap-1.5 flex-wrap">
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                openWithFilter('open');
                            }}
                            className={cn(
                                "h-6 px-2 py-0 inline-flex items-center justify-center gap-1 leading-none rounded-md border text-xs font-bold tabular-nums transition-colors cursor-pointer",
                                counts.open > 0
                                    ? "bg-amber-500/20 border-amber-500/45 text-amber-600 dark:text-amber-400 hover:bg-amber-500/30"
                                    : "bg-muted/40 border-border/60 text-muted-foreground/60"
                            )}
                            title="Laufende Aufträge anzeigen"
                        >
                            <span className="size-2 rounded-full bg-amber-500 shrink-0" />
                            <span>{counts.open}</span>
                        </button>
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                openWithFilter('expired');
                            }}
                            className={cn(
                                "h-6 px-2 py-0 inline-flex items-center justify-center gap-1 leading-none rounded-md border text-xs font-bold tabular-nums transition-colors cursor-pointer",
                                counts.expired > 0
                                    ? "bg-rose-500/20 border-rose-500/45 text-rose-600 dark:text-rose-400 hover:bg-rose-500/30"
                                    : "bg-muted/40 border-border/60 text-muted-foreground/60"
                            )}
                            title="Abgelaufene Aufträge anzeigen"
                        >
                            <span className="size-2 rounded-full bg-rose-500 shrink-0" />
                            <span>{counts.expired}</span>
                        </button>
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                openWithFilter('executed');
                            }}
                            className={cn(
                                "h-6 px-2 py-0 inline-flex items-center justify-center gap-1 leading-none rounded-md border text-xs font-bold tabular-nums transition-colors cursor-pointer",
                                counts.executed > 0
                                    ? "bg-emerald-500/20 border-emerald-500/45 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/30"
                                    : "bg-muted/40 border-border/60 text-muted-foreground/60"
                            )}
                            title="Aufträge mit erreichter Limite anzeigen"
                        >
                            <span className="size-2 rounded-full bg-emerald-500 shrink-0" />
                            <span>{counts.executed}</span>
                        </button>
                    </div>
                )}

                {counts.reachedList.length > 0 && (
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            openWithFilter('executed');
                        }}
                        className="mt-2 w-full text-left px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-700 dark:text-emerald-300 truncate transition-colors cursor-pointer"
                        title={`Limite erreicht · ${counts.reachedList.map(r => `${r.mode === 'buy' ? 'Kauf' : 'Verkauf'} ${r.name}`).join(', ')}`}
                    >
                        Limite erreicht · {counts.reachedList[0].name}
                        {counts.reachedList.length > 1 ? ` +${counts.reachedList.length - 1}` : ''}
                    </button>
                )}
            </div>

            <OrderBookModal
                isOpen={isOpen}
                onClose={() => {
                    setIsOpen(false);
                    onNavigate?.();
                }}
                initialFilter={initialFilter}
            />
        </>
    );
}
