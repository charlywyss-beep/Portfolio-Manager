import { useState, useEffect, useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from 'recharts';
import { RefreshCcw, ArrowLeftRight, X, ArrowUp, ChevronDown, ChevronUp, Link2, Unlink2 } from 'lucide-react';
import { cn } from '../utils';
import { fetchStockHistory } from '../services/yahoo-finance';
import { useExchangeRates } from '../context/ExchangeRateContext';
import type { LinkedFxContext } from '../pages/ExchangeRates';

interface RateHistory {
    date: string;
    rate: number;
}

export type CurrencyCode = 'CHF' | 'EUR' | 'USD' | 'GBP';
type ChartTimeRange = '1D' | '1W' | '1M' | '3M' | '6M' | '1Y' | '3Y' | '5Y';

const CURRENCIES: CurrencyCode[] = ['CHF', 'EUR', 'USD', 'GBP'];
const VALID_RANGES: ChartTimeRange[] = ['1D', '1W', '1M', '3M', '6M', '1Y', '3Y', '5Y'];

function isCurrencyCode(val: string | null): val is CurrencyCode {
    return val === 'CHF' || val === 'EUR' || val === 'USD' || val === 'GBP';
}

interface Props {
    inverse?: boolean;
    onTransferToShareCalc?: (amount: string, currency: CurrencyCode) => void;
    linkedFxContext?: LinkedFxContext | null;
    isLinked?: boolean;
    onToggleLinked?: () => void;
}

export function CurrencyChart({ inverse = false, onTransferToShareCalc, linkedFxContext, isLinked = true, onToggleLinked }: Props) {
    const storageKeyPrefix = inverse ? 'currency_chart_inverse' : 'currency_chart_direct';
    const { rates } = useExchangeRates();

    const [baseCurrency, setBaseCurrency] = useState<CurrencyCode>(() => {
        try {
            const savedBase = localStorage.getItem(`${storageKeyPrefix}_base`);
            if (isCurrencyCode(savedBase)) return savedBase;
            const legacyCur = localStorage.getItem(`${storageKeyPrefix}_currency`);
            if (inverse && isCurrencyCode(legacyCur) && legacyCur !== 'CHF') return legacyCur;
        } catch {}
        return inverse ? 'GBP' : 'CHF';
    });

    const [targetCurrency, setTargetCurrency] = useState<CurrencyCode>(() => {
        try {
            const savedTarget = localStorage.getItem(`${storageKeyPrefix}_target`);
            if (isCurrencyCode(savedTarget)) return savedTarget;
            const legacyCur = localStorage.getItem(`${storageKeyPrefix}_currency`);
            if (!inverse && isCurrencyCode(legacyCur) && legacyCur !== 'CHF') return legacyCur;
        } catch {}
        return inverse ? 'CHF' : 'USD';
    });

    const [isExpanded, setIsExpanded] = useState<boolean>(() => {
        try {
            const saved = localStorage.getItem(`${storageKeyPrefix}_expanded`);
            return saved === null ? true : saved === 'true';
        } catch {
            return true;
        }
    });

    const handleToggleExpanded = () => {
        setIsExpanded(prev => {
            const next = !prev;
            try {
                localStorage.setItem(`${storageKeyPrefix}_expanded`, String(next));
            } catch {}
            return next;
        });
    };

    const [historyData, setHistoryData] = useState<RateHistory[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [hasMounted, setHasMounted] = useState(false);

    useEffect(() => {
        setHasMounted(true);
    }, []);

    const [currRate, setCurrRate] = useState<number | null>(null);
    const [baseAmount, setBaseAmount] = useState<string>(() => {
        try {
            const saved = localStorage.getItem(`${storageKeyPrefix}_amount`);
            if (saved !== null) return saved;
        } catch {}
        return '1';
    });
    const [convertedAmount, setConvertedAmount] = useState<string>('');
    const [lastEdited, setLastEdited] = useState<'base' | 'target'>('base');

    useEffect(() => {
        try {
            localStorage.setItem(`${storageKeyPrefix}_amount`, baseAmount);
        } catch {}
    }, [storageKeyPrefix, baseAmount]);

    const [timeRange, setTimeRange] = useState<ChartTimeRange>(() => {
        try {
            const saved = localStorage.getItem(`${storageKeyPrefix}_range`);
            if (saved && VALID_RANGES.includes(saved as ChartTimeRange)) {
                return saved as ChartTimeRange;
            }
        } catch {}
        return '1Y';
    });

    // Cross-rate from ExchangeRateContext (used as instant fallback & for the other 2 currencies strip)
    const getCrossRate = (from: CurrencyCode, to: CurrencyCode): number | null => {
        if (from === to) return 1;
        const rFrom = rates[from];
        const rTo = rates[to];
        if (!rFrom || !rTo || rFrom <= 0) return null;
        return rTo / rFrom;
    };

    const persistPair = (nextBase: CurrencyCode, nextTarget: CurrencyCode) => {
        try {
            localStorage.setItem(`${storageKeyPrefix}_base`, nextBase);
            localStorage.setItem(`${storageKeyPrefix}_target`, nextTarget);
        } catch {}
    };

    const handleSelectBase = (cur: CurrencyCode) => {
        if (cur === baseCurrency) return;
        const nextTarget = cur === targetCurrency ? baseCurrency : targetCurrency;
        setBaseCurrency(cur);
        setTargetCurrency(nextTarget);
        setLastEdited('base');
        persistPair(cur, nextTarget);
    };

    const handleSelectTarget = (cur: CurrencyCode) => {
        if (cur === targetCurrency) return;
        const nextBase = cur === baseCurrency ? targetCurrency : baseCurrency;
        setBaseCurrency(nextBase);
        setTargetCurrency(cur);
        setLastEdited('base');
        persistPair(nextBase, cur);
    };

    const handleSwapCurrencies = () => {
        const nextBase = targetCurrency;
        const nextTarget = baseCurrency;
        setBaseCurrency(nextBase);
        setTargetCurrency(nextTarget);
        setLastEdited('base');
        persistPair(nextBase, nextTarget);
    };

    const handleSelectTimeRange = (range: ChartTimeRange) => {
        setTimeRange(range);
        try {
            localStorage.setItem(`${storageKeyPrefix}_range`, range);
        } catch {}
    };

    useEffect(() => {
        let isCancelled = false;

        const fetchHistory = async () => {
            setIsLoading(true);
            try {
                const symbol = `${baseCurrency}${targetCurrency}=X`;
                let { data } = await fetchStockHistory(symbol, timeRange as any);
                let inverted = false;

                // Automatic inverse fallback if direct Yahoo FX pair returns empty
                if (!data || data.length === 0) {
                    const invSymbol = `${targetCurrency}${baseCurrency}=X`;
                    const invRes = await fetchStockHistory(invSymbol, timeRange as any);
                    if (invRes.data && invRes.data.length > 0) {
                        data = invRes.data;
                        inverted = true;
                    }
                }

                if (isCancelled) return;

                if (data && data.length > 0) {
                    const mapByBucket = new Map<string, { date: string; rate: number }>();
                    data.forEach((p: any, idx: number) => {
                        const val = inverted ? (p.value > 0 ? 1 / p.value : 0) : p.value;
                        if (!(val > 0 && isFinite(val))) return;
                        const rawDate = String(p.date || '');
                        let bucketKey: string;
                        if (timeRange === '1D') {
                            // 5-Minuten-Intraday-Punkte vollständig behalten
                            bucketKey = rawDate;
                        } else if (timeRange === '1W') {
                            // Stündliche Auflösung für die Woche (+ letzten Live-Punkt immer exakt behalten)
                            const d = new Date(rawDate);
                            if (!isNaN(d.getTime()) && idx < data.length - 1) {
                                const yyyy = d.getFullYear();
                                const mm = String(d.getMonth() + 1).padStart(2, '0');
                                const dd = String(d.getDate()).padStart(2, '0');
                                const hh = String(d.getHours()).padStart(2, '0');
                                bucketKey = `${yyyy}-${mm}-${dd}T${hh}`;
                            } else {
                                bucketKey = rawDate;
                            }
                        } else {
                            bucketKey = rawDate.split('T')[0];
                        }
                        mapByBucket.set(bucketKey, { date: timeRange === '1D' || timeRange === '1W' ? rawDate : bucketKey, rate: val });
                    });
                    const filtered = Array.from(mapByBucket.values());
                    setHistoryData(filtered);
                    if (filtered.length > 0) {
                        setCurrRate(filtered[filtered.length - 1].rate);
                    }
                } else {
                    setHistoryData([]);
                    const fallbackRate = getCrossRate(baseCurrency, targetCurrency);
                    if (fallbackRate) setCurrRate(fallbackRate);
                }
            } catch (error) {
                console.error("Failed to fetch currency history from Yahoo Finance:", error);
                if (!isCancelled) {
                    const fallbackRate = getCrossRate(baseCurrency, targetCurrency);
                    if (fallbackRate) setCurrRate(fallbackRate);
                }
            } finally {
                if (!isCancelled) {
                    setIsLoading(false);
                }
            }
        };

        fetchHistory();

        return () => {
            isCancelled = true;
        };
    }, [baseCurrency, targetCurrency, timeRange]);

    const effectiveRate = currRate ?? getCrossRate(baseCurrency, targetCurrency);

    // Bei gekoppeltem Titel mit Fremdwährung direkt Währungspaar ({Währung} / CHF) & Einsatz übernehmen
    useEffect(() => {
        if (!isLinked || !linkedFxContext) return;
        const targetCur = linkedFxContext.currency;
        if (targetCur === 'CHF') return;
        if (baseCurrency !== targetCur || targetCurrency !== 'CHF') {
            setBaseCurrency(targetCur);
            setTargetCurrency('CHF');
            persistPair(targetCur, 'CHF');
        }
        if (linkedFxContext.investNative > 0) {
            setLastEdited('base');
            const nextBaseStr = linkedFxContext.investNative.toFixed(2);
            setBaseAmount(nextBaseStr);
            const rateNow = baseCurrency === targetCur && targetCurrency === 'CHF'
                ? effectiveRate
                : getCrossRate(targetCur, 'CHF');
            if (rateNow && rateNow > 0) {
                setConvertedAmount((linkedFxContext.investNative * rateNow).toFixed(2));
            }
        }
    }, [
        isLinked,
        linkedFxContext?.stockId,
        linkedFxContext?.currency,
        linkedFxContext?.buyFxRate,
        linkedFxContext?.investNative
    ]);

    const linkedFxEffect = useMemo(() => {
        if (!isLinked || !linkedFxContext || !effectiveRate || !(effectiveRate > 0)) return null;
        if (baseCurrency !== linkedFxContext.currency || targetCurrency !== 'CHF') return null;
        if (!(linkedFxContext.buyFxRate > 0)) return null;
        const diffPct = ((effectiveRate - linkedFxContext.buyFxRate) / linkedFxContext.buyFxRate) * 100;
        const baseNum = parseFloat(baseAmount);
        const amountForCalc = Number.isFinite(baseNum) && baseNum > 0 ? baseNum : linkedFxContext.investNative;
        const diffCHF = amountForCalc > 0 ? amountForCalc * (effectiveRate - linkedFxContext.buyFxRate) : 0;
        return {
            ...linkedFxContext,
            diffPct,
            diffCHF,
            amountForCalc
        };
    }, [isLinked, linkedFxContext, effectiveRate, baseCurrency, targetCurrency, baseAmount]);

    const showBuyFxReferenceLine = useMemo(() => {
        if (!linkedFxEffect || historyData.length === 0) return false;
        const rateVals = historyData.map(d => d.rate);
        const min = Math.min(...rateVals);
        const max = Math.max(...rateVals);
        return linkedFxEffect.buyFxRate >= min && linkedFxEffect.buyFxRate <= max;
    }, [linkedFxEffect, historyData]);

    // Calculate min/max for Y-Axis domain to make chart look dynamic (tight padding for 1D / 1W FX moves)
    const domain = useMemo(() => {
        if (historyData.length === 0) return [0, 1];
        const rateVals = historyData.map(d => d.rate);
        const min = Math.min(...rateVals);
        const max = Math.max(...rateVals);
        const span = max - min;
        const pad = span > 0 ? span * 0.15 : Math.max(max * 0.002, 0.0005);
        return [min - pad, max + pad];
    }, [historyData]);

    const percentageChange = useMemo(() => {
        if (historyData.length < 2) return 0;
        const first = historyData[0].rate;
        const last = historyData[historyData.length - 1].rate;
        return first > 0 ? ((last - first) / first) * 100 : 0;
    }, [historyData]);

    // Sync converted amount when rate changes (never wipe non-empty fields on currency/rate switch)
    useEffect(() => {
        if (!effectiveRate) return;
        if (lastEdited === 'base') {
            if (baseAmount !== '') {
                const base = parseFloat(baseAmount);
                if (Number.isFinite(base)) {
                    setConvertedAmount((base * effectiveRate).toFixed(2));
                }
            }
        } else if (convertedAmount !== '') {
            const conv = parseFloat(convertedAmount);
            if (Number.isFinite(conv)) {
                setBaseAmount((conv / effectiveRate).toFixed(2));
            }
        }
    }, [effectiveRate]);

    const handleBaseAmountChange = (value: string) => {
        setLastEdited('base');
        setBaseAmount(value);
        if (value === '') {
            setConvertedAmount('');
            return;
        }
        if (effectiveRate) {
            const base = parseFloat(value) || 0;
            setConvertedAmount((base * effectiveRate).toFixed(2));
        }
    };

    const handleConvertedAmountChange = (value: string) => {
        setLastEdited('target');
        setConvertedAmount(value);
        if (value === '') {
            setBaseAmount('');
            return;
        }
        if (effectiveRate) {
            const converted = parseFloat(value) || 0;
            setBaseAmount((converted / effectiveRate).toFixed(2));
        }
    };

    // Quick conversions for the remaining 2 currencies
    const otherCurrencies = useMemo(() => {
        const amount = parseFloat(baseAmount);
        const numericBase = isFinite(amount) ? amount : 0;
        return CURRENCIES.filter(c => c !== baseCurrency && c !== targetCurrency)
            .map(cur => {
                const cross = getCrossRate(baseCurrency, cur);
                return {
                    currency: cur,
                    rate: cross,
                    value: cross !== null ? numericBase * cross : null
                };
            });
    }, [baseAmount, baseCurrency, targetCurrency, rates]);

    const numericConverted = parseFloat(convertedAmount);
    const canTransferBudget = Boolean(onTransferToShareCalc) && Number.isFinite(numericConverted) && numericConverted > 0;

    const formatXAxisDate = (date: string) => {
        if (!date) return '';
        const d = new Date(date.includes('T') ? date : date + 'T12:00:00');
        if (isNaN(d.getTime())) return date;
        if (timeRange === '1D') {
            return d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
        }
        if (timeRange === '1W') {
            const days = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
            const w = days[d.getDay()];
            const dd = String(d.getDate()).padStart(2, '0');
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const hh = String(d.getHours()).padStart(2, '0');
            return `${w} ${dd}.${mm}. ${hh}:00`;
        }
        if (timeRange === '1M' || timeRange === '3M') {
            return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
        }
        return d.toLocaleDateString('de-DE', { month: 'short', year: '2-digit' });
    };

    const formatRangeLabel = (range: ChartTimeRange) =>
        range === '1D' ? '1T' : range.replace('Y', 'J');

    return (
        <div className={cn(
            "rounded-xl bg-card border border-slate-300 dark:border-slate-700/80 shadow-sm flex flex-col transition-all",
            isExpanded ? "p-4 sm:px-5 sm:py-4" : "px-5 py-3.5 sm:px-6"
        )}>
            {/* Header */}
            <div className={cn(
                "flex items-center justify-between gap-3 flex-wrap",
                isExpanded && "mb-3"
            )}>
                <button
                    type="button"
                    onClick={handleToggleExpanded}
                    aria-expanded={isExpanded}
                    className="flex items-center gap-3 min-w-0 text-left cursor-pointer group"
                >
                    <div className="p-2 rounded-lg bg-indigo-100 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400 shrink-0">
                        <RefreshCcw className="size-5" />
                    </div>
                    <div className="min-w-0 flex flex-wrap items-center gap-2">
                        <h3 className="text-base sm:text-lg font-bold leading-tight text-foreground group-hover:text-primary transition-colors mr-1">
                            Wechselkurs {baseCurrency} / {targetCurrency}
                        </h3>
                        <div className="h-6 px-2.5 py-0 inline-flex items-center justify-center leading-normal gap-1.5 rounded-md border border-blue-500/55 dark:border-blue-400/55 bg-blue-100/80 dark:bg-blue-500/15 text-blue-900 dark:text-blue-300 text-xs font-semibold whitespace-nowrap font-mono tabular-nums">
                            {effectiveRate ? (
                                <>
                                    <span className="font-sans">Aktuell</span>
                                    <span>· 1 {baseCurrency} = {effectiveRate.toFixed(4)} {targetCurrency}</span>
                                </>
                            ) : (
                                <span className="font-sans">Basis 1 {baseCurrency}</span>
                            )}
                        </div>
                        {linkedFxEffect && (
                            <>
                                <div
                                    title={`Hinterlegter Kauf-Wechselkurs für ${linkedFxEffect.stockName}${linkedFxEffect.buyDateLabel ? ` am ${linkedFxEffect.buyDateLabel}` : ''}`}
                                    className="h-6 px-2.5 py-0 inline-flex items-center justify-center leading-normal gap-1.5 rounded-md border border-amber-500/55 dark:border-amber-400/55 bg-amber-100/80 dark:bg-amber-500/15 text-amber-900 dark:text-amber-300 text-xs font-semibold whitespace-nowrap font-mono tabular-nums"
                                >
                                    <span className="font-sans">
                                        {linkedFxEffect.stockSymbol} · Kauf{linkedFxEffect.buyDateLabel ? ` ${linkedFxEffect.buyDateLabel}` : ''}
                                    </span>
                                    <span>· {linkedFxEffect.buyFxRate.toFixed(4)} CHF</span>
                                </div>
                                <div
                                    title={`Reiner Wechselkurs-Effekt für ${linkedFxEffect.stockName} seit Kauf${linkedFxEffect.buyDateLabel ? ` am ${linkedFxEffect.buyDateLabel}` : ''} · Kauf-FX ${linkedFxEffect.buyFxRate.toFixed(4)} → Aktuell ${effectiveRate?.toFixed(4)} CHF / ${linkedFxEffect.currency} auf ${linkedFxEffect.amountForCalc.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${linkedFxEffect.currency} · ohne Bank-FX-Marge`}
                                    className={cn(
                                        "h-6 px-2.5 py-0 inline-flex items-center justify-center leading-normal gap-1.5 rounded-md border text-xs font-semibold whitespace-nowrap font-mono tabular-nums",
                                        linkedFxEffect.diffPct >= 0
                                            ? "bg-emerald-100 dark:bg-emerald-500/15 border-emerald-500/55 dark:border-emerald-400/55 text-emerald-900 dark:text-emerald-300"
                                            : "bg-rose-100 dark:bg-rose-500/15 border-rose-500/55 dark:border-rose-400/55 text-rose-900 dark:text-rose-300"
                                    )}
                                >
                                    <span className="font-sans">Effekt</span>
                                    <span>· {linkedFxEffect.diffPct >= 0 ? '+' : ''}{linkedFxEffect.diffPct.toFixed(2)} %</span>
                                    {linkedFxEffect.amountForCalc > 0 && (
                                        <span>
                                            · {linkedFxEffect.diffCHF >= 0 ? '+' : ''}{linkedFxEffect.diffCHF.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                        </span>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                    {onToggleLinked && (
                        <button
                            type="button"
                            aria-pressed={isLinked}
                            onClick={onToggleLinked}
                            className={cn(
                                "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-normal transition-colors cursor-pointer shrink-0 whitespace-nowrap",
                                isLinked
                                    ? "bg-blue-100 dark:bg-blue-500/20 border-blue-500/60 dark:border-blue-400/70 text-blue-800 dark:text-blue-300"
                                    : "border-slate-300 dark:border-slate-600/75 bg-white hover:bg-slate-50 dark:bg-slate-900/80 dark:hover:bg-slate-800 text-foreground/85 hover:text-foreground"
                            )}
                            title={isLinked ? 'Mit geladenem Titel gekoppelt · Währung & Kauf-FX werden automatisch übernommen · Klick zum Trennen' : 'Getrennt · Klick zum Koppeln mit den Rechnern'}
                        >
                            {isLinked ? <Link2 className="size-3.5 shrink-0" /> : <Unlink2 className="size-3.5 shrink-0" />}
                            <span>{isLinked ? 'Gekoppelt' : 'Getrennt'}</span>
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={handleToggleExpanded}
                        aria-expanded={isExpanded}
                        className="h-7 px-2.5 py-0 rounded-lg border border-slate-300 dark:border-slate-600/75 bg-white hover:bg-slate-50 dark:bg-slate-900/80 dark:hover:bg-slate-800 text-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-normal transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                    >
                        <span>{isExpanded ? 'Einklappen' : 'Anzeigen'}</span>
                        {isExpanded ? <ChevronUp className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0" />}
                    </button>
                </div>
            </div>

            {isExpanded && (
                <>
            <div className="mb-2">
                {effectiveRate ? (
                    <>
                        {/* Bidirectional Free-Choice Currency Converter */}
                        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-2.5 sm:gap-3 items-center mb-2.5">
                            {/* Base (Von) */}
                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-semibold text-foreground/90 uppercase tracking-wider">Von</span>
                                    <div className="inline-flex items-center bg-muted/70 rounded-lg p-0.5 gap-0.5 border border-slate-300/70 dark:border-slate-700/70">
                                        {CURRENCIES.map((cur) => (
                                            <button
                                                key={cur}
                                                type="button"
                                                onClick={() => handleSelectBase(cur)}
                                                className={cn(
                                                    "h-7 inline-flex items-center justify-center leading-normal px-2 py-0 text-xs font-bold rounded-md transition-all cursor-pointer whitespace-nowrap",
                                                    baseCurrency === cur
                                                        ? "bg-background text-foreground shadow-sm border border-slate-300 dark:border-slate-600/80"
                                                        : "text-foreground/85 hover:text-foreground border border-transparent"
                                                )}
                                            >
                                                {cur}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={baseAmount}
                                        onChange={(e) => handleBaseAmountChange(e.target.value)}
                                        onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') e.preventDefault(); }}
                                        onFocus={(e) => e.target.select()}
                                        className="w-full h-10 pl-3.5 pr-20 py-1.5 text-lg sm:text-xl font-bold font-mono tabular-nums rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/25 no-spinner"
                                        placeholder="0.00"
                                    />
                                    <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                                        {baseAmount !== '' && (
                                            <button
                                                type="button"
                                                onClick={() => handleBaseAmountChange('')}
                                                className="p-1 rounded text-foreground/80 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                                title="Betrag leeren"
                                                aria-label="Betrag leeren"
                                            >
                                                <X className="size-3.5" />
                                            </button>
                                        )}
                                        <span className="text-xs font-bold text-foreground/85 pointer-events-none">
                                            {baseCurrency}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            {/* Swap Button */}
                            <div className="flex justify-center">
                                <button
                                    type="button"
                                    onClick={handleSwapCurrencies}
                                    className="size-9 inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700/80 bg-card hover:bg-primary/10 hover:text-primary hover:border-primary/40 text-foreground/85 shadow-xs transition-all active:scale-95 cursor-pointer"
                                    title={`${baseCurrency} und ${targetCurrency} tauschen`}
                                    aria-label="Währungen tauschen"
                                >
                                    <ArrowLeftRight className="size-4" />
                                </button>
                            </div>

                            {/* Target (Nach) */}
                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-semibold text-foreground/90 uppercase tracking-wider">Nach</span>
                                    <div className="inline-flex items-center bg-muted/70 rounded-lg p-0.5 gap-0.5 border border-slate-300/70 dark:border-slate-700/70">
                                        {CURRENCIES.map((cur) => (
                                            <button
                                                key={cur}
                                                type="button"
                                                onClick={() => handleSelectTarget(cur)}
                                                className={cn(
                                                    "h-7 inline-flex items-center justify-center leading-normal px-2 py-0 text-xs font-bold rounded-md transition-all cursor-pointer whitespace-nowrap",
                                                    targetCurrency === cur
                                                        ? "bg-background text-foreground shadow-sm border border-slate-300 dark:border-slate-600/80"
                                                        : "text-foreground/85 hover:text-foreground border border-transparent"
                                                )}
                                            >
                                                {cur}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={convertedAmount}
                                        onChange={(e) => handleConvertedAmountChange(e.target.value)}
                                        onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') e.preventDefault(); }}
                                        onFocus={(e) => e.target.select()}
                                        className="w-full h-10 pl-3.5 pr-20 py-1.5 text-lg sm:text-xl font-bold font-mono tabular-nums rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/25 no-spinner"
                                        placeholder="0.00"
                                    />
                                    <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                                        {convertedAmount !== '' && (
                                            <button
                                                type="button"
                                                onClick={() => handleConvertedAmountChange('')}
                                                className="p-1 rounded text-foreground/80 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                                title="Betrag leeren"
                                                aria-label="Betrag leeren"
                                            >
                                                <X className="size-3.5" />
                                            </button>
                                        )}
                                        <span className="text-xs font-bold text-foreground/85 pointer-events-none">
                                            {targetCurrency}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Quick All-4-Currencies Preview Strip + Transfer to ShareCalculator */}
                        {(otherCurrencies.some(o => o.value !== null) || Boolean(onTransferToShareCalc)) && (
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 px-1 text-xs">
                                <div className="flex flex-wrap items-center gap-2">
                                    {otherCurrencies.some(o => o.value !== null) && (
                                        <>
                                            <span className="text-foreground/85 font-medium">
                                                Entspricht auch:
                                            </span>
                                            {otherCurrencies.map(item => (
                                                item.value !== null && (
                                                    <button
                                                        key={item.currency}
                                                        type="button"
                                                        onClick={() => handleSelectTarget(item.currency)}
                                                        className="h-7 inline-flex items-center justify-center leading-normal gap-1.5 px-2.5 py-0 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-muted/35 hover:bg-primary/10 hover:border-primary/40 text-foreground font-mono tabular-nums font-semibold transition-colors cursor-pointer whitespace-nowrap"
                                                        title={`Klick wechselt Zielwährung auf ${item.currency}${item.rate ? ` · 1 ${baseCurrency} = ${item.rate.toFixed(4)} ${item.currency}` : ''}`}
                                                    >
                                                        <span>{item.value.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                                        <span className="text-foreground/80 font-sans font-bold">{item.currency}</span>
                                                    </button>
                                                )
                                            ))}
                                        </>
                                    )}
                                </div>
                                {onTransferToShareCalc && (
                                    <button
                                        type="button"
                                        disabled={!canTransferBudget}
                                        onClick={() => {
                                            if (!canTransferBudget) return;
                                            onTransferToShareCalc(numericConverted.toFixed(2), targetCurrency);
                                        }}
                                        title={canTransferBudget
                                            ? `${numericConverted.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${targetCurrency} als Budget in den Aktien-Kauf Rechner übernehmen`
                                            : 'Betrag eingeben, um ihn als Kaufbudget zu übernehmen'}
                                        className={cn(
                                            "h-7 inline-flex items-center justify-center leading-none gap-1.5 px-2.5 py-0 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                                            canTransferBudget
                                                ? "border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 cursor-pointer active:scale-95"
                                                : "border-border/50 bg-muted/20 text-muted-foreground/50 cursor-not-allowed"
                                        )}
                                    >
                                        <span>Als Kaufbudget</span>
                                        <ArrowUp className="size-3.5" />
                                    </button>
                                )}
                            </div>
                        )}

                        {/* Chart Header & Info */}
                        <div className="flex flex-col md:flex-row md:items-center justify-between mb-2 gap-2">
                            <div className="flex items-baseline gap-2.5 flex-wrap">
                                <h4 className="text-xl sm:text-2xl font-bold tracking-tight font-mono tabular-nums leading-none">
                                    {effectiveRate.toFixed(4)} <span className="text-sm text-foreground/85 font-sans font-medium">{targetCurrency}</span>
                                </h4>
                                <div className={cn(
                                    "inline-flex items-baseline gap-1.5 text-sm font-bold font-mono tabular-nums",
                                    percentageChange >= 0
                                        ? "text-green-600 dark:text-green-400"
                                        : "text-red-600 dark:text-red-400"
                                )}>
                                    <span>{percentageChange >= 0 ? '+' : ''}{percentageChange.toFixed(2)} %</span>
                                    <span className="text-foreground/80 font-sans font-medium text-xs">{formatRangeLabel(timeRange)}</span>
                                </div>
                            </div>

                            {/* Timeframe Selector */}
                            <div className="inline-flex items-center bg-muted/50 p-0.5 rounded-lg gap-0.5 self-start md:self-auto">
                                {VALID_RANGES.map((range) => (
                                    <button
                                        key={range}
                                        type="button"
                                        onClick={() => handleSelectTimeRange(range)}
                                        className={cn(
                                            "h-7 inline-flex items-center justify-center leading-normal px-2.5 py-0 text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                                            timeRange === range
                                                ? "bg-background shadow-sm text-foreground border border-border/70"
                                                : "text-foreground/85 hover:text-foreground hover:bg-background/50 border border-transparent"
                                        )}
                                    >
                                        {formatRangeLabel(range)}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </>
                ) : (
                    <div className="h-10 animate-pulse bg-muted rounded-md w-32" />
                )}
            </div>

            <div className="w-full h-[330px]">
                {isLoading ? (
                    <div className="w-full h-full flex items-center justify-center">
                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
                    </div>
                ) : (
                    hasMounted && (
                        <ResponsiveContainer width="100%" height="100%" debounce={100} minWidth={1} minHeight={1}>
                            <AreaChart data={historyData} margin={{ top: 10, right: 8, left: 4, bottom: 0 }}>
                                <defs>
                                    <linearGradient id={inverse ? "colorRateInverse" : "colorRateDirect"} x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.2} />
                                        <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                                    </linearGradient>
                                </defs>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" opacity={0.5} />
                                <XAxis
                                    dataKey="date"
                                    interval="preserveEnd"
                                    minTickGap={timeRange === '1W' ? 65 : timeRange === '1D' ? 45 : 35}
                                    tickLine={false}
                                    axisLine={false}
                                    tick={(props: any) => {
                                        const { x, y, payload, index } = props;
                                        const isFirst = index === 0;
                                        const isLast = index === (historyData.length - 1);
                                        const anchor = isLast ? 'end' : isFirst ? 'start' : 'middle';
                                        return (
                                            <text
                                                x={x}
                                                y={y + 12}
                                                textAnchor={anchor}
                                                fill="currentColor"
                                                opacity={0.75}
                                                fontSize={12}
                                            >
                                                {formatXAxisDate(payload.value)}
                                            </text>
                                        );
                                    }}
                                />
                                <YAxis
                                    domain={domain}
                                    width={56}
                                    tick={{ fontSize: 12, fill: 'currentColor', opacity: 0.7 }}
                                    tickFormatter={(val) => val.toFixed(timeRange === '1D' || timeRange === '1W' ? 4 : 3)}
                                    tickLine={false}
                                    axisLine={false}
                                />
                                <Tooltip
                                    contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                                    itemStyle={{ color: 'hsl(var(--foreground))' }}
                                    labelFormatter={(date) => {
                                        if (!date) return '';
                                        const d = new Date(date.includes('T') ? date : date + 'T12:00:00');
                                        if (isNaN(d.getTime())) return date;
                                        const days = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
                                        const w = days[d.getDay()];
                                        if (timeRange === '1D' || timeRange === '1W') {
                                            const timeStr = d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
                                            return `${w}, ${d.toLocaleDateString('de-DE')} · ${timeStr}`;
                                        }
                                        return `${w}, ${d.toLocaleDateString('de-DE')}`;
                                    }}
                                    formatter={(value: number) => [value.toFixed(4), targetCurrency]}
                                />
                                {showBuyFxReferenceLine && linkedFxEffect && (
                                    <ReferenceLine
                                        y={linkedFxEffect.buyFxRate}
                                        stroke="#f59e0b"
                                        strokeDasharray="4 4"
                                        strokeWidth={1.5}
                                        label={{
                                            value: `Kauf ${linkedFxEffect.buyFxRate.toFixed(4)}`,
                                            position: 'insideTopRight',
                                            fill: '#f59e0b',
                                            fontSize: 12,
                                            fontWeight: 600
                                        }}
                                    />
                                )}
                                <Area
                                    type="monotone"
                                    dataKey="rate"
                                    stroke="hsl(var(--primary))"
                                    strokeWidth={2}
                                    fillOpacity={1}
                                    fill={`url(#${inverse ? "colorRateInverse" : "colorRateDirect"})`}
                                    animationDuration={500}
                                    activeDot={{ r: 4, strokeWidth: 2, fill: 'hsl(var(--background))' }}
                                />
                            </AreaChart>
                        </ResponsiveContainer>
                    )
                )}
            </div>
                </>
            )}
        </div>
    );
}
