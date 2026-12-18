import { StockName } from './StockName';
import { useNavigate } from 'react-router-dom';
import { usePortfolio } from '../context/PortfolioContext';
import { cn } from '../utils';
import { useCurrencyFormatter } from '../utils/currency';
import { Logo } from './Logo';
import { estimateMarketState, hasMarketOpenedToday, isAnyStockMarketActiveToday, getMarketOpeningTimeHint } from '../utils/market';
import { getPreviousTradingDate } from '../utils/dailyPerformanceSnapshot';
import { translateSector } from '../utils/sectorTranslation';
import { Edit, Trash2, ArrowUpRight, ArrowDownRight, ChevronLeft, ChevronRight, Star } from 'lucide-react';
import { ConfirmModal } from './ConfirmModal';
import { AddToWatchlistModal } from './AddToWatchlistModal';
import { useState, useRef, useMemo } from 'react';
import { useEuropeanQuotes, getEuropeanTicker } from '../utils/europeanMarket';
import { InfoHelp } from './InfoHelp';

interface PositionTableProps {
    title: string;
    icon: React.ElementType;
    data: any[];
    emptyMessage: string;
    setSelectedPosition: (pos: any) => void;
    setIsEditModalOpen: (open: boolean) => void;
    headerAction?: React.ReactNode;
    hideHeader?: boolean;
    sortConfig?: { key: string; direction: 'asc' | 'desc' };
    onSort?: (key: string) => void;
}

export function PositionTable({
    title,
    icon: Icon,
    data,
    emptyMessage,
    setSelectedPosition,
    setIsEditModalOpen,
    headerAction,
    hideHeader,
    sortConfig,
    onSort
}: PositionTableProps) {
    const { deletePosition, watchlists } = usePortfolio();
    const navigate = useNavigate();
    const { formatCurrency, convertToCHF, rates } = useCurrencyFormatter();
    const [showTradegate, setShowTradegate] = useState(true);
    const { quotes: euQuotes } = useEuropeanQuotes(data, rates);
    const hasAnyEuQuote = useMemo(() => {
        return data.some(p => Boolean(getEuropeanTicker(p.stock?.symbol, p.stock?.europeanSymbol)));
    }, [data]);
    const [confirmDelete, setConfirmDelete] = useState<{ isOpen: boolean, posId: string | null, name: string }>({ isOpen: false, posId: null, name: '' });
    const [watchlistStockId, setWatchlistStockId] = useState<string | null>(null);

    // 0: Anzahl, 1: Ø Kauf, 2: Invest, 3: Kurs, 4: Tagesveränderung %, 5: Wert, 6: %, 7: + / -, 8: Aktion
    const [mobileColIndex, setMobileColIndex] = useState(5); // Default to Wert
    const touchStartRef = useRef<{ x: number; y: number; time: number; isStockCol: boolean } | null>(null);

    const isAnyActiveToday = useMemo(() => {
        const items = data
            .filter(p => p?.stock?.symbol)
            .map(p => ({ symbol: p.stock.symbol, currency: p.stock.currency }));
        return isAnyStockMarketActiveToday(items);
    }, [data]);

    const activeDateLabel = useMemo(() => {
        const d = isAnyActiveToday ? new Date() : getPreviousTradingDate(new Date());
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = String(d.getFullYear()).slice(-2);
        return `${day}.${month}.${year}`;
    }, [isAnyActiveToday]);

    const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
        if (typeof window !== 'undefined' && window.innerWidth >= 600 && window.innerHeight <= 500) return;
        const touch = e.touches[0];
        const isStockCol = !!(e.target as HTMLElement)?.closest('th:first-child, td:first-child');
        touchStartRef.current = {
            x: touch.clientX,
            y: touch.clientY,
            time: Date.now(),
            isStockCol
        };
    };

    const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
        if (typeof window !== 'undefined' && window.innerWidth >= 600 && window.innerHeight <= 500) {
            touchStartRef.current = null;
            return;
        }
        if (!touchStartRef.current || touchStartRef.current.isStockCol) {
            touchStartRef.current = null;
            return;
        }
        const touch = e.changedTouches[0];
        const dx = touch.clientX - touchStartRef.current.x;
        const dy = touch.clientY - touchStartRef.current.y;
        const dt = Date.now() - touchStartRef.current.time;

        // Horizontal swipe: only when touch started to the right of the "Aktie" column (> 140px)
        if (touchStartRef.current.x > 140 && Math.abs(dx) > 35 && Math.abs(dx) > Math.abs(dy) * 1.2 && dt < 700) {
            if (dx < 0) {
                // Swiped left -> next column
                setMobileColIndex((i) => Math.min(8, i + 1));
            } else {
                // Swiped right -> prev column
                setMobileColIndex((i) => Math.max(0, i - 1));
            }
        }
        touchStartRef.current = null;
    };

    return (
        <div className="flex-1 min-h-0 flex flex-col space-y-3 overflow-hidden iphone-landscape-table-wrapper">
            {!hideHeader && (
                <div className="flex items-center gap-2 shrink-0">
                    <Icon className="size-6 text-primary" />
                    <h2 className="text-xl font-bold tracking-tight">{title}</h2>
                    <span className="text-sm font-mono bg-muted px-2 py-0.5 rounded-full text-muted-foreground">{data.length} Positionen</span>
                    {hasAnyEuQuote && (
                        <div className="flex items-center gap-1.5 ml-1">
                            <button
                                type="button"
                                onClick={() => setShowTradegate(prev => !prev)}
                                className={cn(
                                    "h-7 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 leading-none py-0 transition-colors shadow-2xs select-none",
                                    showTradegate 
                                        ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30 hover:bg-blue-500/20"
                                        : "bg-muted/50 text-muted-foreground border-border hover:bg-muted"
                                )}
                                title="Tradegate / Europa-Frühindikation für US-Aktien ein-/ausblenden"
                            >
                                <span>🇪🇺 Tradegate</span>
                                <span className={cn("size-1.5 rounded-full", showTradegate ? "bg-blue-500 animate-pulse" : "bg-muted-foreground/50")} />
                            </button>
                            <InfoHelp
                                title="Europa / Tradegate Frühindikation"
                                items={[
                                    {
                                        term: "Warum Euro-Preise bei US-Aktien?",
                                        text: "Deutsche Handelsplätze wie Tradegate und Xetra handeln US-Aktien bereits ab 08:00 Uhr morgens in Euro. Du siehst hier den echten Euro-Handelskurs und direkt daneben die prozentuale Abweichung zum US-Schlusskurs."
                                    },
                                    {
                                        term: "Börsenkette: Was ist mit Asien?",
                                        text: "Asien (Tokio, Hongkong) öffnet nachts als Erstes. US-Aktien selbst werden dort aber kaum direkt gehandelt – dort bewegen sich vor allem die US-Futures. Die ersten echten Handelskursen für US-Aktien entstehen ab 08:00 Uhr in Europa."
                                    },
                                    {
                                        term: "Dein konkreter Vorteil (7,5 Stunden Vorsprung)",
                                        text: "Die Wall Street in New York öffnet erst um 15:30 Uhr MEZ. In diesen 7,5 Stunden kannst du schon morgens über Tradegate handeln oder deine US-Orders in Ruhe anpassen, bevor am Nachmittag das Hauptvolumen in Amerika startet."
                                    },
                                    {
                                        term: "Button 🇪🇺 Tradegate",
                                        text: "Mit diesem Button schaltest du zwischen der Tradegate-Euro-Indikation und der normalen Depotansicht hin und her."
                                    }
                                ]}
                            />
                        </div>
                    )}
                    {headerAction && <div className="ml-auto">{headerAction}</div>}
                </div>
            )}
            <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-border bg-card shadow-sm overflow-hidden iphone-landscape-table-card">
                <div
                    onTouchStart={handleTouchStart}
                    onTouchEnd={handleTouchEnd}
                    className="overflow-y-auto overflow-x-hidden xl:overflow-x-auto overscroll-x-none touch-pan-y flex-1 min-h-0 p-0 w-full snap-y snap-mandatory scroll-pt-[48px] md:snap-none md:scroll-pt-0 iphone-landscape-table-scroll"
                >
                    <table className="w-full max-w-full text-xs md:text-sm border-collapse table-fixed xl:table-auto iphone-landscape-table">
                        <thead>
                            <tr className="border-b border-border bg-muted/20 iphone-landscape-table-header-row">
                                {/* 0. Aktie */}
                                <th
                                    onClick={() => onSort?.('aktie_toggle')}
                                    className="text-left px-3 md:px-3 xl:px-4 py-0 md:py-2 h-12 md:h-auto font-semibold text-foreground md:text-muted-foreground text-[15px] md:text-xs uppercase tracking-wider sticky top-0 left-0 z-40 bg-card shadow-[5px_0_5px_-5px_rgba(0,0,0,0.1)] w-[58%] md:w-[215px] md:min-w-[215px] md:max-w-[215px] lg:w-[245px] lg:min-w-[245px] lg:max-w-[245px] xl:w-[325px] xl:min-w-[325px] xl:max-w-[325px] touch-pan-y align-middle iphone-landscape-col-stock cursor-pointer select-none transition-colors overflow-hidden"
                                    title="Klick: Wechselt zwischen Geöffnet zuerst und A - Z"
                                >
                                    <div className="flex items-center justify-between sm:justify-start gap-2 sm:gap-3 w-full pr-1">
                                        <div className="flex items-center gap-1.5 hover:text-foreground shrink-0">
                                            <span>Aktie</span>
                                            {sortConfig?.key === 'name' && (
                                                <span className="text-primary font-bold whitespace-nowrap">{sortConfig.direction === 'asc' ? 'A - Z ↑' : 'Z - A ↓'}</span>
                                            )}
                                        </div>
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                onSort?.('market');
                                            }}
                                            className={cn(
                                                "h-6 md:h-7 px-2.5 py-0 rounded-md text-xs font-semibold transition-all border shrink-0 inline-flex items-center justify-center gap-1.5 leading-normal cursor-pointer normal-case tracking-normal whitespace-nowrap",
                                                sortConfig?.key === 'market'
                                                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/40 shadow-xs"
                                                    : "bg-muted/60 text-muted-foreground border-slate-300 dark:border-slate-700/80 hover:bg-muted hover:text-foreground"
                                            )}
                                            title="Geöffnete Börsen zuerst · A - Z"
                                        >
                                            <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                                            <span className="sm:hidden">Offen</span>
                                            <span className="hidden sm:inline">Geöffnet zuerst</span>
                                            {sortConfig?.key === 'market' && (
                                                <span className="font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>
                                            )}
                                        </button>
                                    </div>
                                </th>

                                {/* 1. Anzahl */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 md:px-2 xl:px-4 py-0 md:py-2 h-12 md:h-auto font-semibold text-foreground md:text-muted-foreground text-[13px] md:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle lg:w-[72px] xl:w-28",
                                        mobileColIndex === 0 ? "table-cell md:hidden lg:table-cell" : "hidden lg:table-cell"
                                    )}
                                >
                                    <div className="flex md:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }}
                                            disabled={mobileColIndex === 0}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronLeft className="size-4" />
                                        </button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">
                                            Anzahl
                                        </span>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }}
                                            disabled={mobileColIndex === 8}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronRight className="size-4" />
                                        </button>
                                    </div>
                                    <span
                                        onClick={() => onSort?.('shares')}
                                        className="hidden md:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors"
                                        title="Nach Anzahl sortieren"
                                    >
                                        <span>Anzahl</span>
                                        {sortConfig?.key === 'shares' && (
                                            <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>
                                        )}
                                    </span>
                                </th>

                                {/* 2. Ø Kauf */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 md:px-4 py-0 md:py-2 h-12 md:h-auto font-semibold text-foreground md:text-muted-foreground text-[13px] md:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle",
                                        mobileColIndex === 1 ? "table-cell md:hidden xl:table-cell" : "hidden xl:table-cell"
                                    )}
                                >
                                    <div className="flex md:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }}
                                            disabled={mobileColIndex === 0}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronLeft className="size-4" />
                                        </button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">
                                            Ø Kauf
                                        </span>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }}
                                            disabled={mobileColIndex === 8}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronRight className="size-4" />
                                        </button>
                                    </div>
                                    <span
                                        onClick={() => onSort?.('buyPrice')}
                                        className="hidden md:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors"
                                        title="Nach Kaufkurs sortieren"
                                    >
                                        <span>Ø Kauf</span>
                                        {sortConfig?.key === 'buyPrice' && (
                                            <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>
                                        )}
                                    </span>
                                </th>

                                {/* 3. Invest */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 md:px-4 py-0 md:py-2 h-12 md:h-auto font-semibold text-foreground md:text-muted-foreground text-[13px] md:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle",
                                        mobileColIndex === 2 ? "table-cell md:hidden xl:table-cell" : "hidden xl:table-cell"
                                    )}
                                >
                                    <div className="flex md:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }}
                                            disabled={mobileColIndex === 0}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronLeft className="size-4" />
                                        </button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">
                                            Invest
                                        </span>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }}
                                            disabled={mobileColIndex === 8}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronRight className="size-4" />
                                        </button>
                                    </div>
                                    <span
                                        onClick={() => onSort?.('invest')}
                                        className="hidden md:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors"
                                        title="Nach Investitionssumme sortieren"
                                    >
                                        <span>Invest</span>
                                        {sortConfig?.key === 'invest' && (
                                            <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>
                                        )}
                                    </span>
                                </th>

                                {/* 4. Kurs */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 md:px-2 xl:px-4 py-0 md:py-2 h-12 md:h-auto font-semibold text-foreground md:text-muted-foreground text-[13px] md:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle",
                                        mobileColIndex === 3 ? "table-cell" : "hidden md:table-cell"
                                    )}
                                >
                                    <div className="flex md:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }}
                                            disabled={mobileColIndex === 0}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronLeft className="size-4" />
                                        </button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">
                                            Kurs
                                        </span>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }}
                                            disabled={mobileColIndex === 8}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronRight className="size-4" />
                                        </button>
                                    </div>
                                    <span
                                        onClick={() => onSort?.('price')}
                                        className="hidden md:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors"
                                        title="Nach aktuellem Kurs sortieren"
                                    >
                                        <span>Kurs</span>
                                        {sortConfig?.key === 'price' && (
                                            <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>
                                        )}
                                    </span>
                                </th>

                                {/* 4b. Tagesveränderung % */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 md:px-3 xl:px-4 py-0 md:py-2 h-12 md:h-auto font-semibold text-foreground md:text-muted-foreground text-[13px] md:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle whitespace-nowrap",
                                        mobileColIndex === 4 ? "table-cell" : "hidden md:table-cell"
                                    )}
                                >
                                    <div className="flex md:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }}
                                            disabled={mobileColIndex === 0}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronLeft className="size-4" />
                                        </button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">
                                            Heute %
                                        </span>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }}
                                            disabled={mobileColIndex === 8}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronRight className="size-4" />
                                        </button>
                                    </div>
                                    <span
                                        onClick={() => onSort?.('dailyChange')}
                                        className="hidden md:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors whitespace-nowrap"
                                        title={`Nach Tagesveränderung am ${activeDateLabel} sortieren`}
                                    >
                                        <span>% am {activeDateLabel}</span>
                                        {sortConfig?.key === 'dailyChange' && (
                                            <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>
                                        )}
                                    </span>
                                </th>

                                {/* 5. Wert */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 md:px-2 xl:px-4 py-0 md:py-2 h-12 md:h-auto font-semibold text-foreground md:text-muted-foreground text-[13px] md:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle iphone-landscape-col-desktop-only",
                                        mobileColIndex === 5 ? "table-cell" : "hidden md:table-cell"
                                    )}
                                >
                                    <div className="flex md:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }}
                                            disabled={mobileColIndex === 0}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronLeft className="size-4" />
                                        </button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">
                                            Wert
                                        </span>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }}
                                            disabled={mobileColIndex === 8}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronRight className="size-4" />
                                        </button>
                                    </div>
                                    <span
                                        onClick={() => onSort?.('value')}
                                        className="hidden md:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors"
                                        title="Nach Wert sortieren"
                                    >
                                        <span>Wert</span>
                                        {sortConfig?.key === 'value' && (
                                            <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>
                                        )}
                                    </span>
                                </th>

                                {/* 6. Performance % */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 md:px-2 xl:px-4 py-0 md:py-2 h-12 md:h-auto font-semibold text-foreground md:text-muted-foreground text-[13px] md:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle whitespace-nowrap iphone-landscape-col-desktop-only",
                                        mobileColIndex === 6 ? "table-cell md:hidden lg:table-cell" : "hidden lg:table-cell"
                                    )}
                                >
                                    <div className="flex md:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }}
                                            disabled={mobileColIndex === 0}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronLeft className="size-4" />
                                        </button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">
                                            Perf. %
                                        </span>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }}
                                            disabled={mobileColIndex === 8}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronRight className="size-4" />
                                        </button>
                                    </div>
                                    <span
                                        onClick={() => onSort?.('performance')}
                                        className="hidden md:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors whitespace-nowrap"
                                        title="Nach Performance % sortieren"
                                    >
                                        <span>Performance %</span>
                                        {sortConfig?.key === 'performance' && (
                                            <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>
                                        )}
                                    </span>
                                </th>

                                {/* 7. +/- */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 md:px-2 xl:px-4 py-0 md:py-2 h-12 md:h-auto font-semibold text-foreground md:text-muted-foreground text-[13px] md:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle iphone-landscape-col-desktop-only",
                                        mobileColIndex === 7 ? "table-cell" : "hidden md:table-cell"
                                    )}
                                >
                                    <div className="flex md:hidden items-center justify-between w-[132px] ml-auto h-12">
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }}
                                            disabled={mobileColIndex === 0}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronLeft className="size-4" />
                                        </button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">
                                            Brutto + / -
                                        </span>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }}
                                            disabled={mobileColIndex === 8}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronRight className="size-4" />
                                        </button>
                                    </div>
                                    <span
                                        onClick={() => onSort?.('gainLoss')}
                                        className="hidden md:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors whitespace-nowrap"
                                        title="Buchgewinn / Buchverlust Brutto · Kurs & Währung ohne Gebühren und Dividenden · Klick zum Sortieren"
                                    >
                                        <span>Brutto + / -</span>
                                        {sortConfig?.key === 'gainLoss' && (
                                            <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>
                                        )}
                                    </span>
                                </th>

                                {/* 8. Aktion */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 md:px-2 py-0 md:py-2 h-12 md:h-auto font-semibold text-foreground md:text-muted-foreground text-[13px] md:text-xs uppercase tracking-wider text-center sticky top-0 md:sticky md:top-0 md:-right-px bg-card z-30 md:z-40 md:w-[106px] md:shadow-[-5px_0_5px_-5px_rgba(0,0,0,0.1)] align-middle",
                                        mobileColIndex === 8 ? "table-cell" : "hidden md:table-cell"
                                    )}
                                >
                                    <div className="flex md:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }}
                                            disabled={mobileColIndex === 0}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronLeft className="size-4" />
                                        </button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">
                                            Aktion
                                        </span>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }}
                                            disabled={mobileColIndex === 8}
                                            className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"
                                        >
                                            <ChevronRight className="size-4" />
                                        </button>
                                    </div>
                                    <span className="hidden md:inline">Aktion</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                            {data.map((pos) => {
                                return (
                                    <tr key={pos.id} className="border-b border-border/50 hover:bg-muted/30 transition-colors group snap-start snap-always h-[60px] md:h-auto iphone-landscape-table-row">
                                        {/* 0. Aktie */}
                                        <td className="px-3 md:px-3 xl:px-4 py-1.5 md:py-2 h-[60px] md:h-auto sticky left-0 z-20 group-hover:bg-muted/30 transition-colors shadow-[5px_0_5px_-5px_rgba(0,0,0,0.1)] w-[58%] md:w-[215px] md:min-w-[215px] md:max-w-[215px] lg:w-[245px] lg:min-w-[245px] lg:max-w-[245px] xl:w-[325px] xl:min-w-[325px] xl:max-w-[325px] touch-pan-y align-middle iphone-landscape-col-stock overflow-hidden">
                                            <div className="absolute inset-0 bg-card -z-10" />
                                            <div className="relative flex items-center gap-2.5 sm:gap-3">
                                                <Logo
                                                    url={pos.stock.logoUrl}
                                                    alt={pos.stock.name}
                                                    fallback={pos.stock.symbol.slice(0, 2)}
                                                    size="size-8 md:size-10 [@media(max-height:520px)]:size-8"
                                                />
                                                <div className="min-w-0 flex-1 flex flex-col items-start gap-0.5">
                                                    <div
                                                        className="font-semibold text-foreground cursor-pointer hover:text-primary transition-colors text-xs sm:text-sm max-w-full iphone-landscape-stock-name"
                                                        onClick={() => navigate(`/stock/${pos.stock.id}?from=portfolio`)}
                                                    >
                                                        <StockName name={pos.stock.name} />
                                                    </div>
                                                    <div className="flex items-center gap-1.5 mt-0.5 whitespace-nowrap overflow-hidden max-w-full">
                                                        <div className="text-[10px] sm:text-xs font-mono font-semibold text-foreground/80 whitespace-nowrap shrink-0">{pos.stock.symbol}</div>
                                                        {pos.stock.sector && pos.stock.sector !== 'Simuliert' && (
                                                            <>
                                                                <span className="text-muted-foreground/40 text-[10px] shrink-0">•</span>
                                                                <span className="text-[10px] sm:text-xs text-muted-foreground truncate min-w-0">{translateSector(pos.stock.sector)}</span>
                                                            </>
                                                        )}
                                                        {(() => {
                                                            const calculatedState = estimateMarketState(pos.stock.symbol, pos.stock.currency);
                                                            const isMarketOpen = calculatedState === 'REGULAR';

                                                            return isMarketOpen ? (
                                                                <div className="size-2 rounded-full bg-green-500 animate-pulse shadow-[0_0_8px_rgba(34,197,94,0.5)] border border-background shrink-0" title={`Markt geöffnet (${calculatedState})`} />
                                                            ) : (
                                                                <div className="size-2 rounded-full bg-red-500 border border-background shrink-0" title={`Markt geschlossen (${calculatedState})`} />
                                                            );
                                                        })()}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>

                                        {/* 1. Anzahl */}
                                        <td className={cn("pl-1 pr-3.5 md:px-2 xl:px-4 py-1.5 md:py-2 h-[60px] md:h-auto text-right font-medium align-middle lg:w-[72px] xl:w-28", mobileColIndex === 0 ? "table-cell md:hidden lg:table-cell" : "hidden lg:table-cell")}>
                                            {pos.shares}
                                        </td>

                                        {/* 2. Kauf Kurs */}
                                        <td className={cn("pl-1 pr-3.5 md:px-4 py-1.5 md:py-2 h-[60px] md:h-auto text-right align-middle", mobileColIndex === 1 ? "table-cell md:hidden xl:table-cell" : "hidden xl:table-cell")}>
                                            <div className="flex flex-col items-end">
                                                <span className="font-medium whitespace-nowrap">{formatCurrency(pos.buyPriceAvg, pos.stock.currency, false)}</span>
                                                {pos.stock.currency !== 'CHF' && (
                                                    <span className="font-medium whitespace-nowrap text-xs text-muted-foreground">
                                                        {formatCurrency(pos.buyValueCHF / pos.shares, 'CHF', false)}
                                                    </span>
                                                )}
                                            </div>
                                        </td>

                                        {/* 3. Invest */}
                                        <td className={cn("pl-1 pr-3.5 md:px-4 py-1.5 md:py-2 h-[60px] md:h-auto text-right font-medium align-middle", mobileColIndex === 2 ? "table-cell md:hidden xl:table-cell" : "hidden xl:table-cell")}>
                                            <div className="flex flex-col items-end">
                                                <span className="font-medium whitespace-nowrap">{formatCurrency(pos.buyValue, pos.stock.currency, false)}</span>
                                                {pos.stock.currency !== 'CHF' && (
                                                    <span className="font-medium whitespace-nowrap text-xs text-muted-foreground">
                                                        {formatCurrency(pos.buyValueCHF, 'CHF', false)}
                                                    </span>
                                                )}
                                            </div>
                                        </td>

                                        {/* 4. Aktueller Kurs */}
                                        <td className={cn("pl-1 pr-3.5 md:px-2 xl:px-4 py-1.5 md:py-2 h-[60px] md:h-auto text-right align-middle", mobileColIndex === 3 ? "table-cell" : "hidden md:table-cell")}>
                                            {(() => {
                                                const euQuote = showTradegate && pos.stock?.symbol ? euQuotes[pos.stock.symbol] : null;
                                                return (
                                                    <div className="flex flex-col items-end">
                                                        <span className="font-medium whitespace-nowrap">{formatCurrency(pos.stock.currentPrice, pos.stock.currency, false)}</span>
                                                        {euQuote ? (
                                                            <span
                                                                className="font-medium whitespace-nowrap text-xs inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 cursor-help"
                                                                title={`Tradegate · ${euQuote.symbol}: ${euQuote.priceEUR.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR ≈ ${formatCurrency(euQuote.impliedTargetPrice ?? 0, pos.stock.currency, false)} · ${euQuote.impliedDeltaPercent !== undefined && euQuote.impliedDeltaPercent >= 0 ? '+' : ''}${euQuote.impliedDeltaPercent?.toFixed(2)} % ggü. US-Schluss`}
                                                            >
                                                                <span className="opacity-90">🇪🇺 {euQuote.priceEUR.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €</span>
                                                                {euQuote.impliedDeltaPercent !== undefined && (
                                                                    <span className={cn("font-bold text-xs", euQuote.impliedDeltaPercent >= 0 ? "text-emerald-500" : "text-rose-500")}>
                                                                        {euQuote.impliedDeltaPercent >= 0 ? '+' : ''}{euQuote.impliedDeltaPercent.toFixed(1)} %
                                                                    </span>
                                                                )}
                                                            </span>
                                                        ) : (
                                                            pos.stock.currency !== 'CHF' && (
                                                                <span className="font-medium whitespace-nowrap text-xs text-muted-foreground">
                                                                    {formatCurrency(convertToCHF(pos.stock.currentPrice, pos.stock.currency), 'CHF', false)}
                                                                </span>
                                                            )
                                                        )}
                                                    </div>
                                                );
                                            })()}
                                        </td>

                                        {/* 4b. Tagesveränderung % */}
                                        <td
                                            className={cn(
                                                "pl-1 pr-3.5 md:px-3 xl:px-4 py-1.5 md:py-2 h-[60px] md:h-auto text-right align-middle whitespace-nowrap",
                                                mobileColIndex === 4 ? "table-cell" : "hidden md:table-cell"
                                            )}
                                        >
                                            {(() => {
                                                const hasOpened = pos.hasMarketOpenedToday !== undefined
                                                    ? Boolean(pos.hasMarketOpenedToday)
                                                    : hasMarketOpenedToday(pos.stock.symbol, pos.stock.currency);
                                                const isWaitingForOpen = isAnyActiveToday && !hasOpened;
                                                const openingHint = getMarketOpeningTimeHint(pos.stock.symbol, pos.stock.currency);
                                                const dailyPct = Number.isFinite(pos.dailyChangePercent) ? pos.dailyChangePercent : 0;
                                                const dailyChf = Number.isFinite(pos.dailyGainCHF)
                                                    ? pos.dailyGainCHF
                                                    : convertToCHF(pos.dailyValueChange || 0, pos.stock.currency);
                                                const isDailyZero = Math.abs(dailyChf) < 0.005 && Math.abs(dailyPct) < 0.005;
                                                const isDailyPositive = dailyPct >= 0;

                                                const toneClass = isWaitingForOpen
                                                    ? "text-muted-foreground/60 dark:text-slate-500"
                                                    : isDailyZero
                                                        ? "text-muted-foreground"
                                                        : isDailyPositive
                                                            ? "text-green-600 dark:text-green-400"
                                                            : "text-red-600 dark:text-[#ff3b30]";

                                                return (
                                                    <div
                                                        className={cn("flex flex-col items-end tabular-nums", toneClass)}
                                                        title={isWaitingForOpen ? openingHint : `Tagesveränderung am ${activeDateLabel}`}
                                                    >
                                                        <span className="font-semibold whitespace-nowrap">
                                                            {isWaitingForOpen || isDailyZero
                                                                ? '0.00 %'
                                                                : `${isDailyPositive ? '+' : ''}${dailyPct.toFixed(2)} %`}
                                                        </span>
                                                        <span className="text-xs font-medium whitespace-nowrap opacity-80">
                                                            {isWaitingForOpen || isDailyZero
                                                                ? '0.00 CHF'
                                                                : `${dailyChf >= 0 ? '+' : ''}${formatCurrency(dailyChf, 'CHF', false)}`}
                                                        </span>
                                                    </div>
                                                );
                                            })()}
                                        </td>

                                        {/* 5. Aktueller Wert */}
                                        <td className={cn("pl-1 pr-3.5 md:px-2 xl:px-4 py-1.5 md:py-2 h-[60px] md:h-auto text-right font-bold align-middle iphone-landscape-col-desktop-only", mobileColIndex === 5 ? "table-cell" : "hidden md:table-cell")}>
                                            <div className="flex flex-col items-end">
                                                <span className="font-medium whitespace-nowrap">{formatCurrency(pos.currentValue, pos.stock.currency, false)}</span>
                                                {pos.stock.currency !== 'CHF' && (
                                                    <span className="font-medium whitespace-nowrap text-xs text-muted-foreground">
                                                        {formatCurrency(convertToCHF(pos.currentValue, pos.stock.currency), 'CHF', false)}
                                                    </span>
                                                )}
                                            </div>
                                        </td>

                                        {/* 6. % */}
                                        <td className={cn("pl-1 pr-3.5 md:px-2 xl:px-4 py-1.5 md:py-2 h-[60px] md:h-auto text-right align-middle iphone-landscape-col-desktop-only", mobileColIndex === 6 ? "table-cell md:hidden lg:table-cell" : "hidden lg:table-cell")}>
                                            <div className={cn(
                                                "flex items-center justify-end gap-1 font-medium",
                                                pos.gainLossTotal >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                            )}>
                                                {pos.gainLossTotal >= 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                                                {pos.gainLossTotal >= 0 ? '+' : ''}{pos.gainLossTotalPercent.toFixed(2)} %
                                            </div>
                                        </td>

                                        {/* 7. Gesamt +/- */}
                                        <td className={cn("pl-1 pr-3.5 md:px-2 xl:px-4 py-1.5 md:py-2 h-[60px] md:h-auto text-right align-middle iphone-landscape-col-desktop-only", mobileColIndex === 7 ? "table-cell" : "hidden md:table-cell")}>
                                            <div className="flex flex-col items-end gap-0.5">
                                                {(() => {
                                                    const nativeGain = pos.gainLossTotal;
                                                    const chfGain = pos.gainLossTotalCHF;
                                                    const isNativeCHF = pos.stock.currency === 'CHF';

                                                    return (
                                                        <>
                                                            <div className={cn(
                                                                "flex items-center justify-end gap-1.5 font-medium tabular-nums",
                                                                nativeGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                                            )} title="Gewinn/Verlust (Native)">
                                                                <span>
                                                                    {nativeGain >= 0 ? '+' : ''}{nativeGain.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                </span>
                                                                <span className="w-8 text-left text-[11px] uppercase text-current/80 sm:text-sm sm:w-8 translate-y-[0.5px]">
                                                                    {pos.stock.currency === 'GBp' ? 'GBP' : pos.stock.currency}
                                                                </span>
                                                            </div>

                                                            {!isNativeCHF && (
                                                                <div className={cn(
                                                                    "flex items-center justify-end gap-1.5 font-medium tabular-nums",
                                                                    chfGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                                                )} title="Gewinn/Verlust in CHF">
                                                                    <span>
                                                                        {chfGain >= 0 ? '+' : ''}{chfGain.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                    </span>
                                                                    <span className="w-8 text-left text-[11px] uppercase text-current/80 sm:text-sm sm:w-8 translate-y-[0.5px]">
                                                                        CHF
                                                                    </span>
                                                                </div>
                                                            )}

                                                            {!isNativeCHF && (
                                                                <div className={cn(
                                                                    "flex items-center justify-end gap-1.5 font-medium tabular-nums text-xs mt-0.5",
                                                                    pos.forexImpactCHF >= 0
                                                                        ? "text-emerald-600 dark:text-emerald-400"
                                                                        : "text-red-500"
                                                                )} title="Anteil Währungsgewinn/-verlust">
                                                                    <span>
                                                                        Währ. {pos.forexImpactCHF >= 0 ? '+' : ''}{pos.forexImpactCHF.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                    </span>
                                                                    <span className="w-8 text-left text-[11px] uppercase text-current/80 sm:text-sm sm:w-8 translate-y-[0.5px]">
                                                                        CHF
                                                                    </span>
                                                                </div>
                                                            )}
                                                        </>
                                                    );
                                                })()}
                                            </div>
                                        </td>

                                        {/* 8. Aktion */}
                                        <td className={cn(
                                            "text-center py-1.5 md:py-2 pl-1 pr-3.5 md:px-1 h-[60px] md:h-auto md:w-[106px] md:min-w-[106px] md:max-w-[106px] md:sticky md:-right-px z-10 md:z-20 group-hover:bg-muted transition-colors md:shadow-[-5px_0_5px_-5px_rgba(0,0,0,0.1)] align-middle",
                                            mobileColIndex === 8 ? "table-cell" : "hidden md:table-cell"
                                        )}>
                                            <div className="absolute inset-0 bg-card -z-10" />
                                            <div className="relative flex items-center justify-center gap-0.5">
                                                {(() => {
                                                    const memberLists = watchlists.filter(w => w.stockIds.includes(pos.stock.id));
                                                    const isInAnyList = memberLists.length > 0;
                                                    return (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setWatchlistStockId(pos.stock.id);
                                                            }}
                                                            className={cn(
                                                                "p-1.5 rounded-lg transition-colors cursor-pointer",
                                                                isInAnyList
                                                                    ? "text-amber-400 hover:bg-amber-500/15"
                                                                    : "text-muted-foreground hover:text-amber-400 hover:bg-muted"
                                                            )}
                                                            title={isInAnyList
                                                                ? `In Watchlists: ${memberLists.map(w => w.name).join(', ')} · Klick zum Bearbeiten`
                                                                : 'In Watchlist aufnehmen zum Vergleichen'}
                                                        >
                                                            <Star className={cn("size-3.5", isInAnyList && "fill-amber-400")} />
                                                        </button>
                                                    );
                                                })()}
                                                <button
                                                    onClick={() => {
                                                        setSelectedPosition(pos);
                                                        setIsEditModalOpen(true);
                                                    }}
                                                    className="p-1.5 hover:bg-muted rounded-lg text-primary transition-colors cursor-pointer"
                                                    title="Position bearbeiten (Kauf/Verkauf/Korrektur)"
                                                >
                                                    <Edit className="size-3.5" />
                                                </button>
                                                <button
                                                    onClick={() => {
                                                        setConfirmDelete({ isOpen: true, posId: pos.id, name: pos.stock.name });
                                                    }}
                                                    className="p-1.5 hover:bg-red-500/10 text-red-600 dark:text-red-400 rounded-lg transition-colors cursor-pointer"
                                                    title="Position löschen"
                                                >
                                                    <Trash2 className="size-4" />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                            {data.length === 0 && (
                                <tr>
                                    <td colSpan={9} className="px-4 py-12 text-center text-muted-foreground">
                                        {emptyMessage}
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
            <ConfirmModal
                isOpen={confirmDelete.isOpen}
                onClose={() => setConfirmDelete({ isOpen: false, posId: null, name: '' })}
                onConfirm={() => {
                    if (confirmDelete.posId) {
                        deletePosition(confirmDelete.posId);
                    }
                }}
                title="Position löschen"
                message={`Möchten Sie die Position "${confirmDelete.name}" wirklich aus Ihrem Portfolio löschen?`}
            />
            <AddToWatchlistModal
                isOpen={Boolean(watchlistStockId)}
                onClose={() => setWatchlistStockId(null)}
                stockId={watchlistStockId || ''}
            />
        </div>
    );
}
