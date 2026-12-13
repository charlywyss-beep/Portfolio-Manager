import { useState, useRef, useLayoutEffect, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LandscapeBackButton } from '../components/LandscapeBackButton';
import { CurrencyChart, type CurrencyCode } from '../components/CurrencyChart';
import { CurrencyGainCalculator } from '../components/CurrencyGainCalculator';
import { ShareCalculator } from '../components/ShareCalculator';
import { InterestRateCalculator } from '../components/InterestRateCalculator';
import { CompoundInterestProjection } from '../components/CompoundInterestProjection';
import type { TargetSellTransferPayload } from '../utils/targetSellCalculator';
import { ArrowLeftRight } from 'lucide-react';

export interface CalcPairSyncEvent {
    stockId: string;
    shares?: number;
    price?: number;
    currency?: string;
    key: number;
}

const SCROLL_STORAGE_KEY = 'finanz_rechner_scroll_top';

export function ExchangeRates() {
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
    const shareCalcRef = useRef<HTMLDivElement>(null);
    const gainCalcRef = useRef<HTMLDivElement>(null);
    const isRestoringScrollRef = useRef(false);
    const [searchParams] = useSearchParams();
    const focusShareCalcRef = useRef<boolean>(searchParams.get('focus') === 'share-calc');
    const focusGainCalcRef = useRef<boolean>(searchParams.get('focus') === 'gain-calc');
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

    const handleSyncFromGain = (evt: Omit<CalcPairSyncEvent, 'key'>) => {
        setSyncGainToShare({ ...evt, key: Date.now() + Math.random() });
    };

    const handleSyncFromShare = (evt: Omit<CalcPairSyncEvent, 'key'>) => {
        setSyncShareToGain({ ...evt, key: Date.now() + Math.random() });
    };

    return (
        <div className="p-4 md:p-6 space-y-6 bg-gradient-to-br from-background via-background to-muted/20 animate-in fade-in duration-500 overflow-x-hidden iphone-landscape-page-root">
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
                        </div>
                    </div>
                </div>
            </div>

            <div className="space-y-6">
                {/* Full Width for Interest Projection */}
                <CompoundInterestProjection />

                {/* Single Full-Width Free-Choice Exchange Rate Card */}
                <CurrencyChart onTransferToShareCalc={handleTransferToShareCalc} />

                {/* 3 Compact Calculators cleanly side-by-side */}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 items-stretch">
                    <div
                        ref={gainCalcRef}
                        className={`flex flex-col h-full rounded-xl transition-shadow duration-500 ${highlightGainCalc ? 'ring-2 ring-primary/70 shadow-lg shadow-primary/20' : ''}`}
                    >
                        <CurrencyGainCalculator
                            transferredTargetBuy={transferredTargetBuy}
                            syncFromShare={syncShareToGain}
                            onSyncToShare={handleSyncFromGain}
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
                            className="h-full"
                        />
                    </div>
                    <InterestRateCalculator className="h-full" />
                </div>
            </div>
        </div>
    );
}
