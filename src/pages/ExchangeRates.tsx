import { useState, useRef, useLayoutEffect, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LandscapeBackButton } from '../components/LandscapeBackButton';
import { CurrencyChart, type CurrencyCode } from '../components/CurrencyChart';
import { CurrencyGainCalculator } from '../components/CurrencyGainCalculator';
import { ShareCalculator } from '../components/ShareCalculator';
import { InterestRateCalculator } from '../components/InterestRateCalculator';
import { CompoundInterestProjection } from '../components/CompoundInterestProjection';
import { FinanceCalculatorGuide } from '../components/FinanceCalculatorGuide';
import { TARGET_SELL_TRANSFER_KEY, type TargetSellTransferPayload } from '../utils/targetSellCalculator';
import { ArrowLeftRight, Link2, Unlink2 } from 'lucide-react';

export type CalcTradeAction = 'buy' | 'buyMore' | 'sell' | 'partialSell';
export type SharedDividendHorizon = 'sinceBuy' | '1' | '2' | '3' | '4' | '5';

export interface HorizonSyncEvent {
    source: 'gain' | 'interest';
    stockId?: string;
    horizon: SharedDividendHorizon;
    purchaseDate?: string | null;
    key: number;
}

export interface LinkedFxContext {
    stockId: string;
    stockName: string;
    stockSymbol: string;
    currency: CurrencyCode;
    buyFxRate: number;
    buyDateLabel?: string;
    investNative: number;
    shares: number;
}

export interface CalcPairSyncEvent {
    stockId: string;
    selectStock?: boolean;
    action?: CalcTradeAction;
    shares?: number;
    price?: number;
    sellPrice?: number;
    currency?: string;
    key: number;
}

export interface LinkedSelectionEvent {
    source: 'compound' | 'gain' | 'share' | 'interest';
    kind: 'stock' | 'aggregate';
    stockId?: string;
    price?: number;
    shares?: number;
    currency?: string;
    aggregatePresetId?: string;
    aggregateLabel?: string;
    capitalCHF?: number;
    annualIncomeCHF?: number;
    yieldPct?: number;
    key: number;
}

const SCROLL_STORAGE_KEY = 'finanz_rechner_scroll_top';
const PAIR_LINKED_STORAGE_KEY = 'finanz_rechner_pair_linked';

export function ExchangeRates() {
    const [pairLinked, setPairLinked] = useState<boolean>(() => {
        try {
            const saved = localStorage.getItem(PAIR_LINKED_STORAGE_KEY);
            return saved === null ? true : saved === 'true';
        } catch {
            return true;
        }
    });
    const [transferredBudget, setTransferredBudget] = useState<{
        amount: string;
        currency: CurrencyCode;
        key: number;
    } | null>(null);
    const [transferredTargetBuy, setTransferredTargetBuy] = useState<{
        payload: TargetSellTransferPayload;
        key: number;
    } | null>(null);
    const [syncGainToShare, setSyncGainToShare] = useState<CalcPairSyncEvent | null>(null);
    const [syncShareToGain, setSyncShareToGain] = useState<CalcPairSyncEvent | null>(null);
    const [linkedSelection, setLinkedSelection] = useState<LinkedSelectionEvent | null>(null);
    const [horizonSync, setHorizonSync] = useState<HorizonSyncEvent | null>(null);
    const [linkedFxContext, setLinkedFxContext] = useState<LinkedFxContext | null>(null);
    const shareCalcRef = useRef<HTMLDivElement>(null);
    const gainCalcRef = useRef<HTMLDivElement>(null);
    const isRestoringScrollRef = useRef(false);
    const [searchParams] = useSearchParams();
    const focusShareCalcRef = useRef<boolean>(searchParams.get('focus') === 'share-calc');
    const focusGainCalcRef = useRef<boolean>(searchParams.get('focus') === 'gain-calc');
    const [initialCompoundTransfer] = useState<{ stockId?: string; positionId?: string; key: number } | null>(() => {
        try {
            const transferRaw = localStorage.getItem(TARGET_SELL_TRANSFER_KEY);
            if (transferRaw) {
                const transfer = JSON.parse(transferRaw) as TargetSellTransferPayload;
                if (transfer && (transfer.stockId || transfer.positionId)) {
                    return {
                        stockId: transfer.stockId,
                        positionId: transfer.positionId,
                        key: Date.now()
                    };
                }
            }
            if (focusShareCalcRef.current || focusGainCalcRef.current) {
                const shareRaw = localStorage.getItem('finanz_rechner_share_calc');
                if (shareRaw) {
                    const share = JSON.parse(shareRaw) as { selectedStockId?: string };
                    if (share && share.selectedStockId) {
                        return { stockId: share.selectedStockId, key: Date.now() };
                    }
                }
            }
        } catch {}
        return null;
    });
    const [highlightShareCalc, setHighlightShareCalc] = useState(false);
    const [highlightGainCalc, setHighlightGainCalc] = useState(false);

    // Direkt aus Kauf / Verkauf geöffnet: zum jeweiligen Rechner springen und kurz hervorheben
    useEffect(() => {
        if (!focusShareCalcRef.current && !focusGainCalcRef.current) return;
        const targetRef = focusGainCalcRef.current ? gainCalcRef : shareCalcRef;
        const setHighlight = focusGainCalcRef.current ? setHighlightGainCalc : setHighlightShareCalc;
        const t1 = window.setTimeout(() => {
            targetRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setHighlight(true);
        }, 200);
        const t2 = window.setTimeout(() => setHighlight(false), 2200);
        return () => {
            window.clearTimeout(t1);
            window.clearTimeout(t2);
        };
    }, []);

    // Restore exact <main> scroll position & continuously track scrollTop (cleanup runs synchronously before route swap)
    useLayoutEffect(() => {
        const mainEl = document.querySelector('main');
        if (!mainEl) return;

        let savedTop = 0;
        try {
            const raw = sessionStorage.getItem(SCROLL_STORAGE_KEY);
            const parsed = raw !== null ? Number(raw) : 0;
            if (Number.isFinite(parsed) && parsed > 0 && !focusShareCalcRef.current && !focusGainCalcRef.current) {
                savedTop = parsed;
            }
        } catch {}

        let cancelled = false;
        let rafId: number | null = null;
        let timerId: number | null = null;

        const cancelRestore = () => {
            cancelled = true;
            isRestoringScrollRef.current = false;
        };

        if (savedTop > 0) {
            isRestoringScrollRef.current = true;
            const applyScroll = () => {
                if (cancelled) return;
                mainEl.scrollTop = savedTop;
            };

            applyScroll();
            rafId = window.requestAnimationFrame(applyScroll);
            timerId = window.setTimeout(() => {
                applyScroll();
                isRestoringScrollRef.current = false;
            }, 120);

            mainEl.addEventListener('wheel', cancelRestore, { passive: true, once: true });
            mainEl.addEventListener('touchstart', cancelRestore, { passive: true, once: true });
            mainEl.addEventListener('pointerdown', cancelRestore, { passive: true, once: true });
        }

        const handleScroll = () => {
            if (isRestoringScrollRef.current) return;
            try {
                sessionStorage.setItem(SCROLL_STORAGE_KEY, String(Math.round(mainEl.scrollTop)));
            } catch {}
        };

        mainEl.addEventListener('scroll', handleScroll, { passive: true });

        return () => {
            cancelled = true;
            isRestoringScrollRef.current = false;
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            if (timerId !== null) window.clearTimeout(timerId);
            mainEl.removeEventListener('wheel', cancelRestore);
            mainEl.removeEventListener('touchstart', cancelRestore);
            mainEl.removeEventListener('pointerdown', cancelRestore);
            mainEl.removeEventListener('scroll', handleScroll);
        };
    }, []);

    const handleTransferToShareCalc = (amount: string, currency: CurrencyCode) => {
        setTransferredBudget({ amount, currency, key: Date.now() });
        shareCalcRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };

    const handleTransferToTargetCalc = (payload: TargetSellTransferPayload) => {
        setTransferredTargetBuy({ payload, key: Date.now() });
        gainCalcRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        setHighlightGainCalc(true);
        window.setTimeout(() => setHighlightGainCalc(false), 1800);
    };

    const handleTogglePairLinked = (next: boolean) => {
        setPairLinked(next);
        try {
            localStorage.setItem(PAIR_LINKED_STORAGE_KEY, String(next));
        } catch {}
    };

    const handleSyncFromGain = (evt: Omit<CalcPairSyncEvent, 'key'>) => {
        setSyncGainToShare({ ...evt, key: Date.now() + Math.random() });
    };

    const handleSyncFromShare = (evt: Omit<CalcPairSyncEvent, 'key'>) => {
        setSyncShareToGain({ ...evt, key: Date.now() + Math.random() });
    };

    const handleEmitLinkedSelection = (evt: Omit<LinkedSelectionEvent, 'key'>) => {
        setLinkedSelection({ ...evt, key: Date.now() + Math.random() });
    };

    const handleEmitHorizonSync = (evt: Omit<HorizonSyncEvent, 'key'>) => {
        setHorizonSync({ ...evt, key: Date.now() + Math.random() });
    };

    return (
        <div className="p-4 md:p-6 space-y-6 bg-gradient-to-br from-background via-background to-muted/20 animate-in fade-in duration-500 overflow-x-clip iphone-landscape-page-root">
            {/* Sticky Header - Consistent Design */}
            <div className="sticky top-0 z-50 bg-background pb-4 -mt-4 -mx-4 px-4 md:-mt-6 md:-mx-6 md:px-6 iphone-landscape-portfolio-header-wrap">
                <div className="border-b bg-card rounded-t-xl -mx-4 md:-mx-6">
                    <div className="w-full pl-14 pr-4 py-4 md:px-6 md:pl-14 xl:pl-6 iphone-landscape-portfolio-header-content">
                        <div className="flex items-center justify-between gap-3 iphone-landscape-portfolio-header-row">
                            <div className="flex items-center gap-3 iphone-landscape-portfolio-title-group">
                                <LandscapeBackButton />
                                <div className="p-3 rounded-xl bg-gradient-to-br from-violet-500/20 to-purple-500/20 text-violet-600 dark:text-violet-400 iphone-landscape-portfolio-icon">
                                    <ArrowLeftRight className="size-6" />
                                </div>
                                <div>
                                    <h1 className="text-3xl font-bold tracking-tight iphone-landscape-portfolio-title">Finanz Rechner</h1>
                                    <p className="text-muted-foreground hidden md:block iphone-landscape-portfolio-subtitle">Wechselkurse, Gewinn-Rechner und Zinseszins</p>
                                </div>
                            </div>
                            <div className="flex items-center gap-2 iphone-landscape-portfolio-actions shrink-0">
                                <FinanceCalculatorGuide />
                                <button
                                    type="button"
                                    aria-pressed={pairLinked}
                                    onClick={() => handleTogglePairLinked(!pairLinked)}
                                    title={pairLinked
                                        ? 'Alle 4 Rechner sind beim Titelwechsel gekoppelt · Multi-Auswahl und Gruppen im Zinseszins Rechner bleiben geschützt · Klicken zum Trennen'
                                        : 'Rechner arbeiten getrennt · Klicken um alle 4 Rechner beim Titelwechsel zu koppeln'}
                                    className={`h-8 px-3 py-0 inline-flex items-center justify-center leading-normal gap-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                        pairLinked
                                            ? 'bg-blue-100 dark:bg-blue-500/20 border-blue-500/60 dark:border-blue-400/70 text-blue-800 dark:text-blue-300'
                                            : 'bg-background hover:bg-muted border-slate-300 dark:border-slate-700/80 text-muted-foreground hover:text-foreground'
                                    }`}
                                >
                                    {pairLinked ? <Link2 className="size-3.5 shrink-0" /> : <Unlink2 className="size-3.5 shrink-0" />}
                                    <span>Titel gekoppelt</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div className="space-y-6">
                {/* Full Width for Interest Projection */}
                <CompoundInterestProjection
                    isLinked={pairLinked}
                    linkedSelection={linkedSelection}
                    initialTransfer={initialCompoundTransfer}
                    onEmitLinkedSelection={handleEmitLinkedSelection}
                />

                {/* 3 Compact Calculators cleanly side-by-side (always >= 528 px per card across 100 % – 200 % zoom) */}
                <div className="grid grid-cols-1 min-[1380px]:grid-cols-2 min-[1840px]:grid-cols-3 gap-5 items-stretch">
                    <div
                        ref={gainCalcRef}
                        className={`flex flex-col h-full rounded-xl transition-shadow duration-500 ${highlightGainCalc ? 'ring-2 ring-primary/70 shadow-lg shadow-primary/20' : ''}`}
                    >
                        <CurrencyGainCalculator
                            transferredTargetBuy={transferredTargetBuy}
                            syncFromShare={syncShareToGain}
                            onSyncToShare={handleSyncFromGain}
                            isLinked={pairLinked}
                            onToggleLinked={() => handleTogglePairLinked(!pairLinked)}
                            linkedSelection={linkedSelection}
                            onEmitLinkedSelection={handleEmitLinkedSelection}
                            horizonSync={horizonSync}
                            onEmitHorizonSync={handleEmitHorizonSync}
                            onEmitLinkedFxContext={setLinkedFxContext}
                            className="h-full"
                        />
                    </div>
                    <div
                        ref={shareCalcRef}
                        className={`flex flex-col h-full rounded-xl transition-shadow duration-500 ${highlightShareCalc ? 'ring-2 ring-emerald-500/70 shadow-lg shadow-emerald-500/20' : ''}`}
                    >
                        <ShareCalculator
                            transferredBudget={transferredBudget}
                            onTransferToTargetCalc={handleTransferToTargetCalc}
                            syncFromGain={syncGainToShare}
                            onSyncToGain={handleSyncFromShare}
                            isLinked={pairLinked}
                            onToggleLinked={() => handleTogglePairLinked(!pairLinked)}
                            linkedSelection={linkedSelection}
                            onEmitLinkedSelection={handleEmitLinkedSelection}
                            className="h-full"
                        />
                    </div>
                    <InterestRateCalculator
                        isLinked={pairLinked}
                        onToggleLinked={() => handleTogglePairLinked(!pairLinked)}
                        linkedSelection={linkedSelection}
                        onEmitLinkedSelection={handleEmitLinkedSelection}
                        horizonSync={horizonSync}
                        onEmitHorizonSync={handleEmitHorizonSync}
                        className="h-full min-[1380px]:col-span-2 min-[1840px]:col-span-1"
                    />
                </div>

                {/* Single Full-Width Free-Choice Exchange Rate Card (collapsible, at bottom) */}
                <CurrencyChart
                    onTransferToShareCalc={handleTransferToShareCalc}
                    linkedFxContext={pairLinked ? linkedFxContext : null}
                    isLinked={pairLinked}
                    onToggleLinked={() => handleTogglePairLinked(!pairLinked)}
                />
            </div>
        </div>
    );
}
