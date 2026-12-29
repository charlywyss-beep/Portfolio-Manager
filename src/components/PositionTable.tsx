import { StockName } from './StockName';
import { useNavigate } from 'react-router-dom';
import { usePortfolio } from '../context/PortfolioContext';
import { cn } from '../utils';
import { useCurrencyFormatter } from '../utils/currency';
import { Logo } from './Logo';
import { estimateMarketState, hasMarketOpenedToday, isAnyStockMarketActiveToday, getMarketOpeningTimeHint, isSpotCryptoSymbol } from '../utils/market';
import { getPreviousTradingDate } from '../utils/dailyPerformanceSnapshot';
import { translateSector } from '../utils/sectorTranslation';
import { Edit, Trash2, ArrowUpRight, ArrowDownRight, ChevronLeft, ChevronRight, Star, Calculator } from 'lucide-react';
import { getWithholdingTaxRate } from '../utils/tax';
import { TARGET_SELL_TRANSFER_KEY, resolveTargetFeesForAsset, type TargetSellTransferPayload } from '../utils/targetSellCalculator';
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
    const { deletePosition, watchlists, simulatorState } = usePortfolio();
    const navigate = useNavigate();
    const { formatCurrency, convertToCHF, rates } = useCurrencyFormatter();
    const [showTradegate, setShowTradegate] = useState(true);
    const { quotes: euQuotes } = useEuropeanQuotes(data, rates);
    const hasAnyEuQuote = useMemo(() => {
        return data.some(p => Boolean(getEuropeanTicker(p.stock?.symbol, p.stock?.europeanSymbol)));
    }, [data]);
    const [confirmDelete, setConfirmDelete] = useState<{ isOpen: boolean, posId: string | null, name: string }>({ isOpen: false, posId: null, name: '' });
    const [watchlistStockId, setWatchlistStockId] = useState<string | null>(null);

    const handleOpenInCalculator = (pos: any) => {
        if (!pos?.stock) return;
        const stock = pos.stock;
        const rawPurchases = Array.isArray(pos.purchases)
            ? pos.purchases.filter((p: any) => p && Number(p.shares) > 0 && Number(p.price) > 0)
            : [];
        const sortedPurchases = rawPurchases.slice().sort((a: any, b: any) => {
            const ta = a.date ? new Date(a.date).getTime() : 0;
            const tb = b.date ? new Date(b.date).getTime() : 0;
            return tb - ta;
        });
        const latestLot = sortedPurchases[0] || null;

        const lotShares = latestLot ? Number(latestLot.shares) : Number(pos.shares || 0);
        const rawCur = String(stock.currency || 'CHF');
        const isGBp = rawCur === 'GBp';
        const normCur = isGBp ? 'GBP' : (['CHF', 'USD', 'EUR', 'GBP'].includes(rawCur) ? rawCur : 'USD');
        const rawLotBuyPrice = latestLot ? Number(latestLot.price) : Number(pos.buyPriceAvg || 0);
        const normLotBuyPrice = isGBp ? rawLotBuyPrice / 100 : rawLotBuyPrice;
        const rawCurrentPrice = Number(stock.currentPrice || 0);
        const normCurrentPrice = isGBp ? rawCurrentPrice / 100 : rawCurrentPrice;
        const isCrypto = stock.type?.toLowerCase() === 'crypto' || isSpotCryptoSymbol(stock.symbol || '');
        const isAccumulating = stock.distributionPolicy === 'accumulating';
        const isPartial = lotShares > 0 && lotShares < Number(pos.shares || 0) - 0.00001;
        const tradeAction: 'sell' | 'partialSell' = isPartial ? 'partialSell' : 'sell';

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
            broker: pos.broker || '',
            asset: {
                symbol: stock.symbol,
                isin: stock.isin,
                currency: rawCur,
                type: stock.type
            },
            fallbackFees: simulatorState.fees,
            isCrypto
        });

        const evalPrice = normCurrentPrice > 0 ? normCurrentPrice : normLotBuyPrice;

        try {
            const targetPayload: TargetSellTransferPayload = {
                ts: Date.now(),
                stockId: stock.id,
                positionId: pos.id,
                name: stock.name || '',
                symbol: stock.symbol || '',
                isin: stock.isin || '',
                currency: normCur,
                rawCurrency: rawCur,
                type: (isCrypto ? 'crypto' : (stock.type || 'stock')) as TargetSellTransferPayload['type'],
                distributionPolicy: isAccumulating ? 'accumulating' : 'distributing',
                frequency: isAccumulating ? undefined : stock.dividendFrequency,
                shares: lotShares,
                buyPrice: normLotBuyPrice,
                sellPrice: normCurrentPrice > 0 ? normCurrentPrice : undefined,
                action: tradeAction,
                dividendPerShare: Number.isFinite(divPerShare) && divPerShare > 0 ? divPerShare : 0,
                taxRate: getWithholdingTaxRate(stock),
                broker: pos.broker || '',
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

            const currentValCHF = convertToCHF(Number(pos.currentValue || (Number(pos.shares || 0) * rawCurrentPrice)), rawCur);
            const annualDivNative = divPerShare * Number(pos.shares || 0);
            const divCurrency = stock.dividendCurrency || normCur;
            const annualDivCHF = isAccumulating || isCrypto ? 0 : convertToCHF(annualDivNative, divCurrency === 'GBp' ? 'GBP' : divCurrency);
            const yieldPct = currentValCHF > 0 ? (annualDivCHF / currentValCHF) * 100 : 0;
            localStorage.setItem('finanz_rechner_interest_calc', JSON.stringify({
                mode: 'income',
                selectedPreset: `pos:${pos.id}`,
                syncedAggregate: null,
                capital: currentValCHF > 0 ? currentValCHF.toFixed(2) : '',
                interestIncome: annualDivCHF.toFixed(2),
                interestRate: yieldPct.toFixed(2),
                currency: 'CHF',
                horizon: 'sinceBuy'
            }));
        } catch {
            // Ignore storage errors
        }

        navigate('/exchange-rates?from=portfolio&focus=gain-calc');
    };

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
            const maxIdx = window.innerWidth >= 640 ? 7 : 8;
            if (dx < 0) {
                // Swiped left -> next column
                setMobileColIndex((i) => Math.min(maxIdx, i + 1));
            } else {
                // Swiped right -> prev column
                setMobileColIndex((i) => Math.max(0, Math.min(maxIdx, i) - 1));
            }
        }
        touchStartRef.current = null;
    };

    // iPad Hochformat (sm..md, 640..1023px): immer 2 Datenspalten gleichzeitig sichtbar (sliding window 0..7)
    const ipadLeftIdx = Math.min(7, mobileColIndex);
    const ipadRightIdx = ipadLeftIdx + 1;
    const stepIpadLeft = (e: React.MouseEvent) => {
        e.stopPropagation();
        setMobileColIndex((i) => Math.max(0, Math.min(7, i) - 1));
    };
    const stepIpadRight = (e: React.MouseEvent) => {
        e.stopPropagation();
        setMobileColIndex((i) => Math.min(7, Math.min(7, i) + 1));
    };
    const getPosColVis = (colIdx: number, desktopBreak: 'lg' | 'xl', showOnIphoneLandscape = false) => cn(
        mobileColIndex === colIdx ? "table-cell" : "hidden",
        (colIdx === ipadLeftIdx || colIdx === ipadRightIdx) ? "sm:table-cell" : "sm:hidden",
        desktopBreak === 'lg' ? "lg:table-cell" : "lg:hidden xl:table-cell",
        showOnIphoneLandscape && "[@media(orientation:landscape)_and_(max-height:500px)]:table-cell"
    );
    const getPosRightThPad = (colIdx: number) => colIdx === ipadRightIdx ? "sm:pr-4 lg:pr-1.5 xl:pr-1.5 2xl:pr-3.5" : "sm:pr-2 lg:pr-1.5 xl:pr-1.5 2xl:pr-3.5";
    const getPosRightTdPad = (colIdx: number) => colIdx === ipadRightIdx ? "sm:pr-5 lg:pr-1.5 xl:pr-1.5 2xl:pr-3.5" : "sm:pr-2 lg:pr-1.5 xl:pr-1.5 2xl:pr-3.5";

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
                    className="overflow-y-auto overflow-x-hidden lg:overflow-x-auto overscroll-x-none touch-pan-y flex-1 min-h-0 p-0 w-full snap-y snap-mandatory scroll-pt-[48px] sm:snap-none sm:scroll-pt-0 iphone-landscape-table-scroll"
                >
                    <table className="w-full max-w-full text-xs md:text-[13px] 2xl:text-sm border-collapse table-fixed lg:table-auto iphone-landscape-table">
                        <thead>
                            <tr className="border-b border-border bg-muted/20 iphone-landscape-table-header-row">
                                {/* 0. Aktie */}
                                <th
                                    onClick={() => onSort?.('aktie_toggle')}
                                    className="text-left px-3 sm:px-3.5 lg:px-2 xl:px-2.5 2xl:px-4 py-0 sm:py-2 h-12 sm:h-auto font-semibold text-foreground sm:text-muted-foreground text-[15px] sm:text-xs uppercase tracking-wider sticky top-0 left-0 z-40 bg-card shadow-[5px_0_5px_-5px_rgba(0,0,0,0.1)] w-[58%] sm:w-auto lg:w-[205px] lg:min-w-[205px] lg:max-w-[205px] xl:w-[192px] xl:min-w-[192px] xl:max-w-[192px] 2xl:w-[270px] 2xl:min-w-[270px] 2xl:max-w-[270px] touch-pan-y align-middle iphone-landscape-col-stock cursor-pointer select-none transition-colors overflow-hidden"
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
                                                "h-6 md:h-7 px-2 2xl:px-2.5 py-0 rounded-md text-xs font-semibold transition-all border shrink-0 inline-flex items-center justify-center gap-1 2xl:gap-1.5 leading-normal cursor-pointer normal-case tracking-normal whitespace-nowrap",
                                                (sortConfig?.key === 'market' || sortConfig?.key === 'dailyChange' || sortConfig?.key === 'price')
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
                                        "pl-1 pr-3.5 sm:pl-2 py-0 sm:py-2 h-12 sm:h-auto font-semibold text-foreground sm:text-muted-foreground text-[13px] sm:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle sm:w-[130px] lg:w-[54px] xl:w-[52px] 2xl:w-24 whitespace-nowrap",
                                        getPosRightThPad(0),
                                        getPosColVis(0, 'lg')
                                    )}
                                >
                                    <div className="flex sm:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }} disabled={mobileColIndex === 0} className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronLeft className="size-4" /></button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">Anzahl</span>
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }} disabled={mobileColIndex === 8} className="pl-1 pr-0 py-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronRight className="size-4" /></button>
                                    </div>
                                    <div className="hidden sm:flex lg:hidden [@media(orientation:landscape)_and_(max-height:500px)]:hidden items-center justify-end gap-1 w-full">
                                        <button type="button" onClick={stepIpadLeft} disabled={ipadLeftIdx === 0} className="pl-0 pr-1 py-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0 cursor-pointer" aria-label="Vorherige Spalte"><ChevronLeft className="size-4" /></button>
                                        <span onClick={() => onSort?.('shares')} className="whitespace-nowrap font-semibold cursor-pointer hover:text-foreground">Anzahl{sortConfig?.key === 'shares' ? (sortConfig.direction === 'asc' ? ' ↑' : ' ↓') : ''}</span>
                                    </div>
                                    <span onClick={() => onSort?.('shares')} className="hidden lg:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors" title="Nach Anzahl sortieren">
                                        <span className="2xl:hidden">Stk.</span>
                                        <span className="hidden 2xl:inline">Anzahl</span>
                                        {sortConfig?.key === 'shares' && <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>}
                                    </span>
                                </th>

                                {/* 2. Ø Kauf */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 sm:pl-2 py-0 sm:py-2 h-12 sm:h-auto font-semibold text-foreground sm:text-muted-foreground text-[13px] sm:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle sm:w-[155px] lg:w-auto whitespace-nowrap",
                                        getPosRightThPad(1),
                                        getPosColVis(1, 'xl')
                                    )}
                                >
                                    <div className="flex sm:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }} disabled={mobileColIndex === 0} className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronLeft className="size-4" /></button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">Ø Kauf</span>
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }} disabled={mobileColIndex === 8} className="pl-1 pr-0 py-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronRight className="size-4" /></button>
                                    </div>
                                    <div className="hidden sm:flex lg:hidden [@media(orientation:landscape)_and_(max-height:500px)]:hidden items-center justify-end gap-1 w-full">
                                        {ipadLeftIdx === 1 && <button type="button" onClick={stepIpadLeft} className="pl-0 pr-1 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Vorherige Spalte"><ChevronLeft className="size-4" /></button>}
                                        <span onClick={() => onSort?.('buyPrice')} className="whitespace-nowrap font-semibold cursor-pointer hover:text-foreground">Ø Kauf{sortConfig?.key === 'buyPrice' ? (sortConfig.direction === 'asc' ? ' ↑' : ' ↓') : ''}</span>
                                        {ipadRightIdx === 1 && <button type="button" onClick={stepIpadRight} className="pl-1 pr-0 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Nächste Spalte"><ChevronRight className="size-4" /></button>}
                                    </div>
                                    <span onClick={() => onSort?.('buyPrice')} className="hidden lg:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors" title="Nach Kaufkurs sortieren">
                                        <span>Ø Kauf</span>
                                        {sortConfig?.key === 'buyPrice' && <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>}
                                    </span>
                                </th>

                                {/* 3. Invest */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 sm:pl-2 py-0 sm:py-2 h-12 sm:h-auto font-semibold text-foreground sm:text-muted-foreground text-[13px] sm:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle sm:w-[160px] lg:w-auto whitespace-nowrap",
                                        getPosRightThPad(2),
                                        getPosColVis(2, 'xl')
                                    )}
                                >
                                    <div className="flex sm:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }} disabled={mobileColIndex === 0} className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronLeft className="size-4" /></button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">Invest</span>
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }} disabled={mobileColIndex === 8} className="pl-1 pr-0 py-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronRight className="size-4" /></button>
                                    </div>
                                    <div className="hidden sm:flex lg:hidden [@media(orientation:landscape)_and_(max-height:500px)]:hidden items-center justify-end gap-1 w-full">
                                        {ipadLeftIdx === 2 && <button type="button" onClick={stepIpadLeft} className="pl-0 pr-1 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Vorherige Spalte"><ChevronLeft className="size-4" /></button>}
                                        <span onClick={() => onSort?.('invest')} className="whitespace-nowrap font-semibold cursor-pointer hover:text-foreground">Invest{sortConfig?.key === 'invest' ? (sortConfig.direction === 'asc' ? ' ↑' : ' ↓') : ''}</span>
                                        {ipadRightIdx === 2 && <button type="button" onClick={stepIpadRight} className="pl-1 pr-0 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Nächste Spalte"><ChevronRight className="size-4" /></button>}
                                    </div>
                                    <span onClick={() => onSort?.('invest')} className="hidden lg:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors" title="Nach Investitionssumme sortieren">
                                        <span>Invest</span>
                                        {sortConfig?.key === 'invest' && <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>}
                                    </span>
                                </th>

                                {/* 4. Kurs */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 sm:pl-2 py-0 sm:py-2 h-12 sm:h-auto font-semibold text-foreground sm:text-muted-foreground text-[13px] sm:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle sm:w-[155px] lg:w-auto whitespace-nowrap",
                                        getPosRightThPad(3),
                                        getPosColVis(3, 'lg', true)
                                    )}
                                >
                                    <div className="flex sm:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }} disabled={mobileColIndex === 0} className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronLeft className="size-4" /></button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">Kurs</span>
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }} disabled={mobileColIndex === 8} className="pl-1 pr-0 py-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronRight className="size-4" /></button>
                                    </div>
                                    <div className="hidden sm:flex lg:hidden [@media(orientation:landscape)_and_(max-height:500px)]:hidden items-center justify-end gap-1 w-full">
                                        {ipadLeftIdx === 3 && <button type="button" onClick={stepIpadLeft} className="pl-0 pr-1 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Vorherige Spalte"><ChevronLeft className="size-4" /></button>}
                                        <span onClick={() => onSort?.('price')} className="whitespace-nowrap font-semibold cursor-pointer hover:text-foreground">Kurs{sortConfig?.key === 'price' ? (sortConfig.direction === 'asc' ? ' ↑' : ' ↓') : ''}</span>
                                        {ipadRightIdx === 3 && <button type="button" onClick={stepIpadRight} className="pl-1 pr-0 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Nächste Spalte"><ChevronRight className="size-4" /></button>}
                                    </div>
                                    <span onClick={() => onSort?.('price')} className="hidden lg:inline-flex [@media(orientation:landscape)_and_(max-height:500px)]:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors" title="Nach aktuellem Kurs sortieren">
                                        <span>Kurs</span>
                                        {sortConfig?.key === 'price' && <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>}
                                    </span>
                                </th>

                                {/* 4b. Tagesveränderung % (ohne "am") */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 sm:pl-2 py-0 sm:py-2 h-12 sm:h-auto font-semibold text-foreground sm:text-muted-foreground text-[13px] sm:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle sm:w-[155px] lg:w-auto whitespace-nowrap",
                                        getPosRightThPad(4),
                                        getPosColVis(4, 'lg', true)
                                    )}
                                >
                                    <div className="flex sm:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }} disabled={mobileColIndex === 0} className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronLeft className="size-4" /></button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">% {activeDateLabel}</span>
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }} disabled={mobileColIndex === 8} className="pl-1 pr-0 py-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronRight className="size-4" /></button>
                                    </div>
                                    <div className="hidden sm:flex lg:hidden [@media(orientation:landscape)_and_(max-height:500px)]:hidden items-center justify-end gap-1 w-full">
                                        {ipadLeftIdx === 4 && <button type="button" onClick={stepIpadLeft} className="pl-0 pr-1 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Vorherige Spalte"><ChevronLeft className="size-4" /></button>}
                                        <span onClick={() => onSort?.('dailyChange')} className="whitespace-nowrap font-semibold cursor-pointer hover:text-foreground">% {activeDateLabel}{sortConfig?.key === 'dailyChange' ? (sortConfig.direction === 'asc' ? ' ↑' : ' ↓') : ''}</span>
                                        {ipadRightIdx === 4 && <button type="button" onClick={stepIpadRight} className="pl-1 pr-0 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Nächste Spalte"><ChevronRight className="size-4" /></button>}
                                    </div>
                                    <span onClick={() => onSort?.('dailyChange')} className="hidden lg:inline-flex [@media(orientation:landscape)_and_(max-height:500px)]:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors whitespace-nowrap" title={`Nach Tagesveränderung ${activeDateLabel} sortieren`}>
                                        <span>% {activeDateLabel}</span>
                                        {sortConfig?.key === 'dailyChange' && <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>}
                                    </span>
                                </th>

                                {/* 5. Wert */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 sm:pl-2 py-0 sm:py-2 h-12 sm:h-auto font-semibold text-foreground sm:text-muted-foreground text-[13px] sm:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle sm:w-[160px] lg:w-auto whitespace-nowrap iphone-landscape-col-desktop-only",
                                        getPosRightThPad(5),
                                        getPosColVis(5, 'lg')
                                    )}
                                >
                                    <div className="flex sm:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }} disabled={mobileColIndex === 0} className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronLeft className="size-4" /></button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">Wert</span>
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }} disabled={mobileColIndex === 8} className="pl-1 pr-0 py-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronRight className="size-4" /></button>
                                    </div>
                                    <div className="hidden sm:flex lg:hidden items-center justify-end gap-1 w-full">
                                        {ipadLeftIdx === 5 && <button type="button" onClick={stepIpadLeft} className="pl-0 pr-1 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Vorherige Spalte"><ChevronLeft className="size-4" /></button>}
                                        <span onClick={() => onSort?.('value')} className="whitespace-nowrap font-semibold cursor-pointer hover:text-foreground">Wert{sortConfig?.key === 'value' ? (sortConfig.direction === 'asc' ? ' ↑' : ' ↓') : ''}</span>
                                        {ipadRightIdx === 5 && <button type="button" onClick={stepIpadRight} className="pl-1 pr-0 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Nächste Spalte"><ChevronRight className="size-4" /></button>}
                                    </div>
                                    <span onClick={() => onSort?.('value')} className="hidden lg:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors" title="Nach Wert sortieren">
                                        <span>Wert</span>
                                        {sortConfig?.key === 'value' && <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>}
                                    </span>
                                </th>

                                {/* 6. Performance % */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 sm:pl-2 py-0 sm:py-2 h-12 sm:h-auto font-semibold text-foreground sm:text-muted-foreground text-[13px] sm:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle sm:w-[145px] lg:w-auto whitespace-nowrap iphone-landscape-col-desktop-only",
                                        getPosRightThPad(6),
                                        getPosColVis(6, 'lg')
                                    )}
                                >
                                    <div className="flex sm:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }} disabled={mobileColIndex === 0} className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronLeft className="size-4" /></button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">Perf. %</span>
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }} disabled={mobileColIndex === 8} className="pl-1 pr-0 py-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronRight className="size-4" /></button>
                                    </div>
                                    <div className="hidden sm:flex lg:hidden items-center justify-end gap-1 w-full">
                                        {ipadLeftIdx === 6 && <button type="button" onClick={stepIpadLeft} className="pl-0 pr-1 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Vorherige Spalte"><ChevronLeft className="size-4" /></button>}
                                        <span onClick={() => onSort?.('performance')} className="whitespace-nowrap font-semibold cursor-pointer hover:text-foreground">Perf. %{sortConfig?.key === 'performance' ? (sortConfig.direction === 'asc' ? ' ↑' : ' ↓') : ''}</span>
                                        {ipadRightIdx === 6 && <button type="button" onClick={stepIpadRight} className="pl-1 pr-0 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Nächste Spalte"><ChevronRight className="size-4" /></button>}
                                    </div>
                                    <span onClick={() => onSort?.('performance')} className="hidden lg:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors whitespace-nowrap" title="Nach Performance % sortieren">
                                        <span className="2xl:hidden">Perf. %</span>
                                        <span className="hidden 2xl:inline">Performance %</span>
                                        {sortConfig?.key === 'performance' && <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>}
                                    </span>
                                </th>

                                {/* 7. +/- */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 sm:pl-2 py-0 sm:py-2 h-12 sm:h-auto font-semibold text-foreground sm:text-muted-foreground text-[13px] sm:text-xs uppercase tracking-wider text-right sticky top-0 z-30 bg-card align-middle sm:w-[175px] lg:w-auto whitespace-nowrap iphone-landscape-col-desktop-only",
                                        getPosRightThPad(7),
                                        getPosColVis(7, 'lg')
                                    )}
                                >
                                    <div className="flex sm:hidden items-center justify-between w-[132px] ml-auto h-12">
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }} disabled={mobileColIndex === 0} className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronLeft className="size-4" /></button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">Brutto + / -</span>
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }} disabled={mobileColIndex === 8} className="pl-1 pr-0 py-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronRight className="size-4" /></button>
                                    </div>
                                    <div className="hidden sm:flex lg:hidden items-center justify-end gap-1 w-full">
                                        {ipadLeftIdx === 7 && <button type="button" onClick={stepIpadLeft} className="pl-0 pr-1 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Vorherige Spalte"><ChevronLeft className="size-4" /></button>}
                                        <span onClick={() => onSort?.('gainLoss')} className="whitespace-nowrap font-semibold cursor-pointer hover:text-foreground">Brutto + / -{sortConfig?.key === 'gainLoss' ? (sortConfig.direction === 'asc' ? ' ↑' : ' ↓') : ''}</span>
                                        {ipadRightIdx === 7 && <button type="button" onClick={stepIpadRight} className="pl-1 pr-0 py-1 rounded hover:bg-muted shrink-0 cursor-pointer" aria-label="Nächste Spalte"><ChevronRight className="size-4" /></button>}
                                    </div>
                                    <span onClick={() => onSort?.('gainLoss')} className="hidden lg:inline-flex items-center justify-end gap-1 w-full cursor-pointer hover:text-foreground select-none transition-colors whitespace-nowrap" title="Buchgewinn / Buchverlust Brutto · Kurs & Währung ohne Gebühren und Dividenden · Klick zum Sortieren">
                                        <span>Brutto + / -</span>
                                        {sortConfig?.key === 'gainLoss' && <span className="text-primary font-bold">{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>}
                                    </span>
                                </th>

                                {/* 8. Aktion */}
                                <th
                                    className={cn(
                                        "pl-1 pr-3.5 sm:pl-2 sm:pr-4 lg:px-1 2xl:px-2 py-0 sm:py-2 h-12 sm:h-auto font-semibold text-foreground sm:text-muted-foreground text-[13px] sm:text-xs uppercase tracking-wider text-center sticky top-0 lg:sticky lg:top-0 lg:-right-px bg-card z-30 lg:z-40 sm:w-[155px] lg:w-[146px] 2xl:w-[186px] lg:shadow-[-5px_0_5px_-5px_rgba(0,0,0,0.1)] align-middle",
                                        getPosColVis(8, 'lg', true)
                                    )}
                                >
                                    <div className="flex sm:hidden items-center justify-between w-[110px] ml-auto h-12">
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.max(0, i - 1)); }} disabled={mobileColIndex === 0} className="p-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronLeft className="size-4" /></button>
                                        <span className="whitespace-nowrap font-semibold text-center flex-1 px-0.5">Aktion</span>
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setMobileColIndex((i) => Math.min(8, i + 1)); }} disabled={mobileColIndex === 8} className="pl-1 pr-0 py-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0"><ChevronRight className="size-4" /></button>
                                    </div>
                                    <div className="hidden sm:flex lg:hidden [@media(orientation:landscape)_and_(max-height:500px)]:hidden items-center justify-end gap-1 w-full">
                                        <span className="whitespace-nowrap font-semibold">Aktion</span>
                                        <button type="button" onClick={stepIpadRight} disabled={ipadLeftIdx >= 7} className="pl-1 pr-0 py-1 rounded hover:bg-muted disabled:opacity-20 transition-opacity shrink-0 cursor-pointer" aria-label="Nächste Spalte"><ChevronRight className="size-4" /></button>
                                    </div>
                                    <span className="hidden lg:inline [@media(orientation:landscape)_and_(max-height:500px)]:inline">Aktion</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                            {data.map((pos) => {
                                return (
                                    <tr key={pos.id} className="border-b border-border/50 hover:bg-muted/30 transition-colors group snap-start snap-always iphone-landscape-table-row">
                                        {/* 0. Aktie */}
                                        <td className="px-3 sm:px-3.5 lg:px-2 xl:px-2.5 2xl:px-4 py-2 min-h-[58px] sticky left-0 z-20 group-hover:bg-muted/30 transition-colors shadow-[5px_0_5px_-5px_rgba(0,0,0,0.1)] w-[58%] sm:w-auto lg:w-[205px] lg:min-w-[205px] lg:max-w-[205px] xl:w-[192px] xl:min-w-[192px] xl:max-w-[192px] 2xl:w-[270px] 2xl:min-w-[270px] 2xl:max-w-[270px] touch-pan-y align-middle iphone-landscape-col-stock overflow-hidden">
                                            <div className="absolute inset-0 bg-card -z-10" />
                                            <div className="relative flex items-center gap-2.5 sm:gap-3">
                                                <Logo
                                                    url={pos.stock.logoUrl}
                                                    alt={pos.stock.name}
                                                    fallback={pos.stock.symbol.slice(0, 2)}
                                                    size="size-8 sm:size-10 [@media(max-height:520px)]:size-8"
                                                />
                                                <div className="min-w-0 flex-1 flex flex-col items-start gap-0.5">
                                                    <div
                                                        className="font-semibold text-foreground cursor-pointer hover:text-primary transition-colors text-xs sm:text-sm max-w-full whitespace-normal break-words leading-snug iphone-landscape-stock-name"
                                                        onClick={() => navigate(`/stock/${pos.stock.id}?from=portfolio`)}
                                                    >
                                                        <StockName name={pos.stock.name} />
                                                    </div>
                                                    <div className="flex items-center gap-1.5 mt-0.5 whitespace-nowrap overflow-hidden max-w-full">
                                                        <div className="text-xs font-mono font-semibold text-foreground/80 whitespace-nowrap shrink-0">{pos.stock.symbol}</div>
                                                        {pos.stock.sector && pos.stock.sector !== 'Simuliert' && (
                                                            <>
                                                                <span className="text-muted-foreground/40 text-xs shrink-0">•</span>
                                                                <span className="text-xs text-muted-foreground truncate min-w-0">{translateSector(pos.stock.sector)}</span>
                                                            </>
                                                        )}
                                                        {(() => {
                                                            const calculatedState = estimateMarketState(pos.stock.symbol, pos.stock.currency);
                                                            const isMarketOpen = calculatedState === 'REGULAR';

                                                            return isMarketOpen ? (
                                                                <div className="size-2 rounded-full bg-green-500 animate-pulse shadow-[0_0_8px_rgba(34,197,94,0.5)] border border-background shrink-0" title={`Markt geöffnet · ${calculatedState}`} />
                                                            ) : (
                                                                <div className="size-2 rounded-full bg-red-500 border border-background shrink-0" title={`Markt geschlossen · ${calculatedState}`} />
                                                            );
                                                        })()}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>

                                        {/* 1. Anzahl */}
                                        <td className={cn("pl-1 pr-4 sm:pl-2 py-2 text-right font-medium align-middle sm:w-[130px] lg:w-[54px] xl:w-[52px] 2xl:w-24 tabular-nums", getPosRightTdPad(0), getPosColVis(0, 'lg'))}>
                                            {pos.shares}
                                        </td>

                                        {/* 2. Kauf Kurs */}
                                        <td className={cn("pl-1 pr-4 sm:pl-2 py-2 text-right align-middle sm:w-[155px] lg:w-auto tabular-nums", getPosRightTdPad(1), getPosColVis(1, 'xl'))}>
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
                                        <td className={cn("pl-1 pr-4 sm:pl-2 py-2 text-right font-medium align-middle sm:w-[160px] lg:w-auto tabular-nums", getPosRightTdPad(2), getPosColVis(2, 'xl'))}>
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
                                        <td className={cn("pl-1 pr-4 sm:pl-2 py-2 text-right align-middle sm:w-[155px] lg:w-auto tabular-nums", getPosRightTdPad(3), getPosColVis(3, 'lg', true))}>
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
                                                "pl-1 pr-4 sm:pl-2 py-2 text-right align-middle sm:w-[155px] lg:w-auto whitespace-nowrap",
                                                getPosRightTdPad(4),
                                                getPosColVis(4, 'lg', true)
                                            )}
                                        >
                                            {(() => {
                                                const hasOpened = pos.hasMarketOpenedToday !== undefined
                                                    ? Boolean(pos.hasMarketOpenedToday)
                                                    : hasMarketOpenedToday(pos.stock.symbol, pos.stock.currency);
                                                const isWaitingForOpen = isAnyActiveToday && !hasOpened;
                                                const isAwaitingQuote = isAnyActiveToday && hasOpened && Boolean(pos.isAwaitingTodayQuote);
                                                const isPendingDaily = isWaitingForOpen || isAwaitingQuote;
                                                const openingHint = isAwaitingQuote
                                                    ? 'Wartet auf ersten heutigen Kurs von Yahoo'
                                                    : getMarketOpeningTimeHint(pos.stock.symbol, pos.stock.currency);
                                                const dailyPct = Number.isFinite(pos.dailyChangePercent) ? pos.dailyChangePercent : 0;
                                                const dailyChf = Number.isFinite(pos.dailyGainCHF)
                                                    ? pos.dailyGainCHF
                                                    : convertToCHF(pos.dailyValueChange || 0, pos.stock.currency);
                                                const isDailyZero = Math.abs(dailyChf) < 0.005 && Math.abs(dailyPct) < 0.005;
                                                const isDailyPositive = dailyPct >= 0;

                                                const toneClass = isPendingDaily
                                                    ? "text-muted-foreground/60 dark:text-slate-500"
                                                    : isDailyZero
                                                        ? "text-muted-foreground"
                                                        : isDailyPositive
                                                            ? "text-green-600 dark:text-green-400"
                                                            : "text-red-600 dark:text-[#ff3b30]";

                                                return (
                                                    <div
                                                        className={cn("flex flex-col items-end tabular-nums", toneClass)}
                                                        title={isPendingDaily ? openingHint : `Tagesveränderung am ${activeDateLabel}`}
                                                    >
                                                        <span className="font-semibold whitespace-nowrap">
                                                            {isPendingDaily || isDailyZero
                                                                ? '0.00 %'
                                                                : `${isDailyPositive ? '+' : ''}${dailyPct.toFixed(2)} %`}
                                                        </span>
                                                        <span className="text-xs font-medium whitespace-nowrap opacity-80">
                                                            {isPendingDaily || isDailyZero
                                                                ? '0.00 CHF'
                                                                : `${dailyChf >= 0 ? '+' : ''}${formatCurrency(dailyChf, 'CHF', false)}`}
                                                        </span>
                                                    </div>
                                                );
                                            })()}
                                        </td>

                                        {/* 5. Aktueller Wert */}
                                        <td className={cn("pl-1 pr-4 sm:pl-2 py-2 text-right font-bold align-middle sm:w-[160px] lg:w-auto tabular-nums iphone-landscape-col-desktop-only", getPosRightTdPad(5), getPosColVis(5, 'lg'))}>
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
                                        <td className={cn("pl-1 pr-4 sm:pl-2 py-2 text-right align-middle sm:w-[145px] lg:w-auto whitespace-nowrap tabular-nums iphone-landscape-col-desktop-only", getPosRightTdPad(6), getPosColVis(6, 'lg'))}>
                                            <div className={cn(
                                                "flex items-center justify-end gap-1 font-medium",
                                                pos.gainLossTotal >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                            )}>
                                                {pos.gainLossTotal >= 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                                                {pos.gainLossTotal >= 0 ? '+' : ''}{pos.gainLossTotalPercent.toFixed(2)} %
                                            </div>
                                        </td>

                                        {/* 7. Gesamt +/- */}
                                        <td className={cn("pl-1 pr-4 sm:pl-2 py-2 text-right align-middle sm:w-[175px] lg:w-auto whitespace-nowrap iphone-landscape-col-desktop-only", getPosRightTdPad(7), getPosColVis(7, 'lg'))}>
                                            <div className="flex flex-col items-end gap-0.5">
                                                {(() => {
                                                    const nativeGain = pos.gainLossTotal;
                                                    const chfGain = pos.gainLossTotalCHF;
                                                    const isNativeCHF = pos.stock.currency === 'CHF';

                                                    return (
                                                        <>
                                                            <div className={cn(
                                                                "flex items-center justify-end gap-1 font-medium tabular-nums whitespace-nowrap",
                                                                nativeGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                                            )} title="Gewinn/Verlust (Native)">
                                                                <span>
                                                                    {nativeGain >= 0 ? '+' : ''}{nativeGain.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                </span>
                                                                <span className="w-7 text-left text-xs uppercase text-current/80 2xl:text-sm 2xl:w-8 translate-y-[0.5px]">
                                                                    {pos.stock.currency === 'GBp' ? 'GBP' : pos.stock.currency}
                                                                </span>
                                                            </div>

                                                            {!isNativeCHF && (
                                                                <div className={cn(
                                                                    "flex items-center justify-end gap-1 font-medium tabular-nums whitespace-nowrap",
                                                                    chfGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                                                )} title="Gewinn/Verlust in CHF">
                                                                    <span>
                                                                        {chfGain >= 0 ? '+' : ''}{chfGain.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                    </span>
                                                                    <span className="w-7 text-left text-xs uppercase text-current/80 2xl:text-sm 2xl:w-8 translate-y-[0.5px]">
                                                                        CHF
                                                                    </span>
                                                                </div>
                                                            )}

                                                            {!isNativeCHF && (
                                                                <div className={cn(
                                                                    "flex items-center justify-end gap-1 font-medium tabular-nums text-xs mt-0.5 whitespace-nowrap",
                                                                    pos.forexImpactCHF >= 0
                                                                        ? "text-emerald-600 dark:text-emerald-400"
                                                                        : "text-red-500"
                                                                )} title="Anteil Währungsgewinn/-verlust">
                                                                    <span>
                                                                        Währ. {pos.forexImpactCHF >= 0 ? '+' : ''}{pos.forexImpactCHF.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                    </span>
                                                                    <span className="w-7 text-left text-xs uppercase text-current/80 2xl:w-8 translate-y-[0.5px]">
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
                                            "text-center py-2 pl-1 pr-4 sm:pl-2 sm:pr-4 lg:px-1 2xl:px-2 sm:w-[155px] lg:w-[146px] lg:min-w-[146px] lg:max-w-[146px] 2xl:w-[186px] 2xl:min-w-[186px] 2xl:max-w-[186px] lg:sticky lg:-right-px z-10 lg:z-20 group-hover:bg-muted transition-colors lg:shadow-[-5px_0_5px_-5px_rgba(0,0,0,0.1)] align-middle",
                                            getPosColVis(8, 'lg', true)
                                        )}>
                                            <div className="absolute inset-0 bg-card -z-10" />
                                            <div className="relative flex items-center justify-center gap-0.5 2xl:gap-1">
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleOpenInCalculator(pos);
                                                    }}
                                                    className="h-7 px-1.5 2xl:px-2 py-0 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs font-semibold inline-flex items-center justify-center gap-1 leading-normal transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                                                    title="Im Finanz Rechner öffnen · letzten Kauf direkt laden"
                                                >
                                                    <Calculator className="size-3.5 shrink-0" />
                                                    <span className="hidden 2xl:inline">Rechner</span>
                                                </button>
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
                                                                "h-7 w-7 inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer shrink-0",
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
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setSelectedPosition(pos);
                                                        setIsEditModalOpen(true);
                                                    }}
                                                    className="h-7 w-7 inline-flex items-center justify-center hover:bg-muted rounded-lg text-primary transition-colors cursor-pointer shrink-0"
                                                    title="Position bearbeiten · Kauf / Verkauf / Korrektur"
                                                >
                                                    <Edit className="size-3.5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setConfirmDelete({ isOpen: true, posId: pos.id, name: pos.stock.name });
                                                    }}
                                                    className="h-7 w-7 inline-flex items-center justify-center hover:bg-red-500/10 text-red-600 dark:text-red-400 rounded-lg transition-colors cursor-pointer shrink-0"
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
