
import { useState, useMemo, useEffect } from 'react';
import { Percent, X, RotateCcw, Link2, Unlink2 } from 'lucide-react';
import { cn } from '../utils';
import { usePortfolio } from '../context/PortfolioContext';
import { usePortfolioData } from '../hooks/usePortfolioData';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { fetchStockQuote } from '../services/yahoo-finance';
import { convertToCHF } from '../utils/currency';
import { CalculatorPresetSelect, type PresetSelectOption } from './CalculatorPresetSelect';
import type { LinkedSelectionEvent, HorizonSyncEvent, SharedDividendHorizon } from '../pages/ExchangeRates';

interface InterestRateCalculatorProps {
    className?: string;
    isLinked?: boolean;
    onToggleLinked?: () => void;
    linkedSelection?: LinkedSelectionEvent | null;
    onEmitLinkedSelection?: (evt: Omit<LinkedSelectionEvent, 'key'>) => void;
    horizonSync?: HorizonSyncEvent | null;
    onEmitHorizonSync?: (evt: Omit<HorizonSyncEvent, 'key'>) => void;
}

type InterestMode = 'rate' | 'capital' | 'income';
type DisplayCurrency = 'CHF' | 'USD' | 'EUR' | 'GBP';

const DISPLAY_CURRENCIES: DisplayCurrency[] = ['CHF', 'USD', 'EUR', 'GBP'];
const VALID_INTEREST_HORIZONS: SharedDividendHorizon[] = ['sinceBuy', '1', '2', '3', '4', '5'];

const INTEREST_CALC_STORAGE_KEY = 'finanz_rechner_interest_calc';

interface SavedInterestState {
    mode: InterestMode;
    selectedPreset: string;
    syncedAggregate?: { label: string; yieldPct: number } | null;
    capital: string;
    interestIncome: string;
    interestRate: string;
    currency?: DisplayCurrency;
    horizon?: SharedDividendHorizon;
}

const loadSavedInterestState = (): Partial<SavedInterestState> => {
    try {
        const raw = localStorage.getItem(INTEREST_CALC_STORAGE_KEY);
        if (!raw) return {};
        return JSON.parse(raw) || {};
    } catch {
        return {};
    }
};

const preventArrowStep = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
    }
};

const getFrequencyFactor = (freq?: string) => {
    switch (freq) {
        case 'monthly': return 12;
        case 'quarterly': return 4;
        case 'semi-annually': return 2;
        case 'annually': return 1;
        default: return 1;
    }
};

export function InterestRateCalculator({
    className,
    isLinked = true,
    onToggleLinked,
    linkedSelection,
    onEmitLinkedSelection,
    horizonSync,
    onEmitHorizonSync
}: InterestRateCalculatorProps) {
    const { fixedDeposits, stocks, updateStock } = usePortfolio();
    const { positions, totals } = usePortfolioData();
    const { rates, refreshRates } = useExchangeRates();
    const [isRefreshing, setIsRefreshing] = useState(false);

    const [initial] = useState<Partial<SavedInterestState>>(() => loadSavedInterestState());
    const [mode, setMode] = useState<InterestMode>(
        initial.mode === 'capital' || initial.mode === 'income' ? initial.mode : 'rate'
    );
    const [selectedPreset, setSelectedPreset] = useState<string>(initial.selectedPreset || '');
    const [syncedAggregate, setSyncedAggregate] = useState<{ label: string; yieldPct: number } | null>(
        initial.selectedPreset === 'sync:aggregate' && initial.syncedAggregate ? initial.syncedAggregate : null
    );
    const [capital, setCapital] = useState<string>(initial.capital || '');
    const [interestIncome, setInterestIncome] = useState<string>(initial.interestIncome || '');
    const [interestRate, setInterestRate] = useState<string>(initial.interestRate || '');
    const [currency, setCurrency] = useState<DisplayCurrency>(
        initial.currency && DISPLAY_CURRENCIES.includes(initial.currency) ? initial.currency : 'CHF'
    );
    const [horizon, setHorizon] = useState<SharedDividendHorizon>(
        initial.horizon && VALID_INTEREST_HORIZONS.includes(initial.horizon) ? initial.horizon : '1'
    );
    const [syncedPurchaseDate, setSyncedPurchaseDate] = useState<string | null>(null);

    useEffect(() => {
        try {
            const payload: SavedInterestState = {
                mode,
                selectedPreset,
                syncedAggregate,
                capital,
                interestIncome,
                interestRate,
                currency,
                horizon
            };
            localStorage.setItem(INTEREST_CALC_STORAGE_KEY, JSON.stringify(payload));
        } catch {}
    }, [mode, selectedPreset, syncedAggregate, capital, interestIncome, interestRate, currency, horizon]);

    // Einheiten der Zielwährung pro 1 CHF (Kurse sind "Fremdwährung pro CHF")
    const unitsPerChf = (cur: DisplayCurrency) => (cur === 'CHF' ? 1 : (rates[cur] || 1));
    const chfToDisplay = (valChf: number) => valChf * unitsPerChf(currency);
    const convertBetween = (val: number, from: DisplayCurrency, to: DisplayCurrency) =>
        (val / unitsPerChf(from)) * unitsPerChf(to);

    const handleSelectCurrency = (next: DisplayCurrency) => {
        if (next === currency) return;
        const k = parseFloat(capital);
        const z = parseFloat(interestIncome);
        if (!isNaN(k)) setCapital(convertBetween(k, currency, next).toFixed(2));
        if (!isNaN(z)) setInterestIncome(convertBetween(z, currency, next).toFixed(2));
        setCurrency(next);
    };

    const dividendPositions = useMemo(() => {
        return positions
            .map(p => {
                const currentValCHF = convertToCHF(p.currentValue, p.stock.currency, rates);
                const isAccumulating = p.stock.distributionPolicy === 'accumulating';
                let divNative = 0;
                if (!isAccumulating) {
                    if (p.stock.dividendAmount) {
                        divNative = p.stock.dividendAmount * p.shares * getFrequencyFactor(p.stock.dividendFrequency);
                    } else if (p.stock.dividendYield) {
                        divNative = p.currentValue * (p.stock.dividendYield / 100);
                    }
                }
                const divCurrency = p.stock.dividendCurrency || p.stock.currency;
                const annualDivCHF = isAccumulating ? 0 : convertToCHF(divNative, divCurrency, rates);
                return {
                    id: p.id,
                    stockId: p.stock.id,
                    name: p.stock.name,
                    symbol: p.stock.symbol,
                    isEtf: p.stock.type === 'etf',
                    isAccumulating,
                    capitalCHF: currentValCHF,
                    annualDivCHF,
                    yieldPct: currentValCHF > 0 ? (annualDivCHF / currentValCHF) * 100 : 0
                };
            })
            .filter(item => item.capitalCHF > 0)
            .sort((a, b) => a.name.localeCompare(b.name, 'de'));
    }, [positions, rates]);

    const activeDeposits = useMemo(() => {
        return (fixedDeposits || [])
            .filter(fd => fd.amount > 0)
            .sort((a, b) => a.bankName.localeCompare(b.bankName, 'de'));
    }, [fixedDeposits]);

    const handleSelectPreset = (val: string, skipSync = false) => {
        if (val !== 'sync:aggregate') {
            setSyncedAggregate(null);
        }
        setSelectedPreset(val);
        setSyncedPurchaseDate(null);
        if (!val) {
            setSyncedAggregate(null);
            setCapital('');
            setInterestIncome('');
            setInterestRate('');
            return;
        }
        if (val === 'sync:aggregate') return;

        if (val === 'portfolio:all') {
            const cap = chfToDisplay(totals.totalValueStock);
            const inc = chfToDisplay(totals.projectedYearlyDividends);
            const pct = totals.totalValueStock > 0 ? (totals.projectedYearlyDividends / totals.totalValueStock) * 100 : 0;
            setCapital(cap.toFixed(2));
            setInterestIncome(inc.toFixed(2));
            setInterestRate(pct.toFixed(2));
            return;
        }

        if (val.startsWith('pos:')) {
            const posId = val.slice(4);
            const item = dividendPositions.find(p => p.id === posId);
            if (!item) return;
            setCapital(chfToDisplay(item.capitalCHF).toFixed(2));
            setInterestIncome(chfToDisplay(item.annualDivCHF).toFixed(2));
            setInterestRate(item.yieldPct.toFixed(2));
            if (!skipSync && isLinked && onEmitLinkedSelection) {
                onEmitLinkedSelection({
                    source: 'interest',
                    kind: 'stock',
                    stockId: item.stockId
                });
            }
            return;
        }

        if (val.startsWith('fd:')) {
            const fdId = val.slice(3);
            const fd = activeDeposits.find(d => d.id === fdId);
            if (!fd) return;
            const annualInterest = (fd.amount * fd.interestRate) / 100;
            setCapital(chfToDisplay(convertToCHF(fd.amount, fd.currency, rates)).toFixed(2));
            setInterestRate(fd.interestRate.toFixed(2));
            setInterestIncome(chfToDisplay(convertToCHF(annualInterest, fd.currency, rates)).toFixed(2));
        }
    };

    const selectedOwnedPosition = useMemo(() => {
        if (!selectedPreset.startsWith('pos:')) return null;
        const posId = selectedPreset.slice(4);
        return positions.find(p => p.id === posId && p.shares > 0) || null;
    }, [selectedPreset, positions]);

    const isSelectedAccumulating = Boolean(selectedOwnedPosition?.stock.distributionPolicy === 'accumulating');

    // Synchronisation des Dividenden-Horizonts (Seit Kauf / 1J–5J) vom Gewinn Rechner
    useEffect(() => {
        if (!horizonSync || !isLinked || horizonSync.source === 'interest') return;
        setHorizon(horizonSync.horizon);
        if (!horizonSync.stockId || (selectedOwnedPosition && selectedOwnedPosition.stockId === horizonSync.stockId)) {
            setSyncedPurchaseDate(horizonSync.purchaseDate || null);
        }
    }, [horizonSync?.key]);

    const positionHoldingYears = useMemo(() => {
        if (!selectedOwnedPosition) return null;
        const nowMs = Date.now();
        const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;
        if (syncedPurchaseDate) {
            const ts = new Date(syncedPurchaseDate).getTime();
            if (Number.isFinite(ts)) {
                return Math.max(0, (nowMs - ts) / MS_PER_YEAR);
            }
        }
        if (selectedOwnedPosition.purchases && selectedOwnedPosition.purchases.length > 0) {
            let weightedSum = 0;
            let totalShares = 0;
            selectedOwnedPosition.purchases.forEach(p => {
                if (!p.date || !(p.shares > 0)) return;
                const ts = new Date(p.date).getTime();
                if (!Number.isFinite(ts)) return;
                const yrs = Math.max(0, (nowMs - ts) / MS_PER_YEAR);
                weightedSum += yrs * p.shares;
                totalShares += p.shares;
            });
            if (totalShares > 0) return weightedSum / totalShares;
        }
        if (selectedOwnedPosition.buyDate) {
            const ts = new Date(selectedOwnedPosition.buyDate).getTime();
            if (Number.isFinite(ts)) {
                return Math.max(0, (nowMs - ts) / MS_PER_YEAR);
            }
        }
        return null;
    }, [selectedOwnedPosition, syncedPurchaseDate]);

    const hasOwnedHoldingYears = positionHoldingYears !== null && positionHoldingYears >= (1 / 365.25);

    const holdingDurationShort = useMemo(() => {
        const yrs = positionHoldingYears ?? 0;
        const days = Math.max(1, Math.round(yrs * 365.25));
        if (days < 90) return `${days} T.`;
        if (yrs < 1) return `${(yrs * 12).toFixed(1)} Mt.`;
        return `${yrs.toFixed(1)} J`;
    }, [positionHoldingYears]);

    const effectiveHorizon: SharedDividendHorizon = !selectedOwnedPosition
        ? '1'
        : (horizon === 'sinceBuy' && !hasOwnedHoldingYears ? '1' : horizon);

    const effectiveHorizonYears = useMemo(() => {
        if (!selectedOwnedPosition) return 1;
        if (effectiveHorizon === 'sinceBuy') return positionHoldingYears ?? 1;
        return Number(effectiveHorizon) || 1;
    }, [selectedOwnedPosition, effectiveHorizon, positionHoldingYears]);

    const interestHorizonOptions = useMemo(() => {
        if (!selectedOwnedPosition) return [] as { id: SharedDividendHorizon; label: string; title: string }[];
        const list: { id: SharedDividendHorizon; label: string; title: string }[] = [];
        if (hasOwnedHoldingYears) {
            list.push({
                id: 'sinceBuy',
                label: 'Seit Kauf',
                title: `Anteiliger Ertrag seit Kauf · ca. ${holdingDurationShort}`
            });
        }
        (['1', '2', '3', '4', '5'] as const).forEach(yr => {
            list.push({
                id: yr,
                label: `${yr}J`,
                title: `${yr} ${yr === '1' ? 'Jahr' : 'Jahre'} Ertrag berechnen`
            });
        });
        return list;
    }, [selectedOwnedPosition, hasOwnedHoldingYears, holdingDurationShort]);

    const handleSelectHorizon = (next: SharedDividendHorizon) => {
        setHorizon(next);
        if (mode !== 'income') setMode('income');
        if (isLinked && onEmitHorizonSync) {
            onEmitHorizonSync({
                source: 'interest',
                stockId: selectedOwnedPosition?.stockId,
                horizon: next,
                purchaseDate: syncedPurchaseDate
            });
        }
    };

    // Synchronisation mit den anderen Rechnern bei gekoppeltem Titel- / Gruppenwechsel
    useEffect(() => {
        if (!linkedSelection || !isLinked || linkedSelection.source === 'interest') return;
        if (linkedSelection.kind === 'stock' && linkedSelection.stockId) {
            const item = dividendPositions.find(p => p.stockId === linkedSelection.stockId);
            if (!item) return;
            setSyncedAggregate(null);
            setSyncedPurchaseDate(null);
            setSelectedPreset(`pos:${item.id}`);
            setCapital(chfToDisplay(item.capitalCHF).toFixed(2));
            setInterestIncome(chfToDisplay(item.annualDivCHF).toFixed(2));
            setInterestRate(item.yieldPct.toFixed(2));
            return;
        }
        if (linkedSelection.kind === 'aggregate') {
            if (linkedSelection.aggregatePresetId === 'group:all' && totals.totalValueStock > 0) {
                handleSelectPreset('portfolio:all', true);
                return;
            }
            if (linkedSelection.capitalCHF && linkedSelection.capitalCHF > 0) {
                const cap = chfToDisplay(linkedSelection.capitalCHF);
                const inc = chfToDisplay(linkedSelection.annualIncomeCHF || 0);
                const pct = linkedSelection.yieldPct !== undefined && Number.isFinite(linkedSelection.yieldPct)
                    ? linkedSelection.yieldPct
                    : (cap > 0 ? (inc / cap) * 100 : 0);
                setSyncedAggregate({ label: linkedSelection.aggregateLabel || 'Auswahl', yieldPct: pct });
                setSelectedPreset('sync:aggregate');
                setCapital(cap.toFixed(2));
                setInterestIncome(inc.toFixed(2));
                setInterestRate(pct.toFixed(2));
            }
        }
    }, [linkedSelection?.key]);

    const kNum = parseFloat(capital);
    const zNum = parseFloat(interestIncome);
    const pNum = parseFloat(interestRate);

    const hasAnyValue =
        selectedPreset !== '' ||
        (mode === 'rate' && (capital !== '' || interestIncome !== '')) ||
        (mode === 'capital' && (interestIncome !== '' || interestRate !== '')) ||
        (mode === 'income' && (capital !== '' || interestRate !== ''));

    const handleClear = async () => {
        if (selectedPreset) {
            if (isRefreshing) return;
            setIsRefreshing(true);
            try {
                if (selectedPreset.startsWith('pos:')) {
                    const posId = selectedPreset.slice(4);
                    const pos = positions.find(p => p.id === posId);
                    const stock = pos ? stocks.find(s => s.id === pos.stockId) : null;
                    const [quoteRes] = await Promise.all([
                        stock?.symbol ? fetchStockQuote(stock.symbol).catch(() => null) : Promise.resolve(null),
                        refreshRates().catch(() => undefined)
                    ]);
                    if (stock && quoteRes && !quoteRes.error && typeof quoteRes.price === 'number' && quoteRes.price > 0) {
                        updateStock(stock.id, { currentPrice: quoteRes.price });
                        const isGBp = stock.currency === 'GBp';
                        const normPrice = isGBp ? quoteRes.price / 100 : quoteRes.price;
                        const normCur = isGBp ? 'GBP' : stock.currency;
                        const freshCapCHF = convertToCHF((pos?.shares || 0) * normPrice, normCur, rates);
                        const item = dividendPositions.find(p => p.id === posId);
                        const annualDivCHF = item ? item.annualDivCHF : 0;
                        const freshYield = freshCapCHF > 0 ? (annualDivCHF / freshCapCHF) * 100 : 0;
                        setCapital(chfToDisplay(freshCapCHF).toFixed(2));
                        setInterestIncome(chfToDisplay(annualDivCHF).toFixed(2));
                        setInterestRate(freshYield.toFixed(2));
                    } else {
                        handleSelectPreset(selectedPreset, true);
                    }
                } else {
                    await refreshRates().catch(() => undefined);
                    handleSelectPreset(selectedPreset, true);
                }
            } finally {
                setIsRefreshing(false);
            }
            return;
        }
        setSyncedAggregate(null);
        setSelectedPreset('');
        setCapital('');
        setInterestIncome('');
        setInterestRate('');
    };

    const formatNumber = (val: number) =>
        val.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    let resultLabel = 'Berechneter Zinssatz';
    let result: React.ReactNode = null;
    let infoFormula = 'Formel: Zins-Ertrag × 100 / Kapital – berechnet den Prozentsatz aus Ertrag und Kapital.';

    if (mode === 'rate') {
        resultLabel = 'Berechneter Zinssatz';
        infoFormula = 'Formel: Zins-Ertrag × 100 / Kapital – berechnet den Prozentsatz aus Ertrag und Kapital.';
        if (!isNaN(zNum) && !isNaN(kNum) && kNum !== 0) {
            const p = (zNum * 100) / kNum;
            result = (
                <span className="text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block text-foreground">
                    {p.toFixed(2)} %
                </span>
            );
        }
    } else if (mode === 'capital') {
        resultLabel = 'Benötigtes Kapital';
        infoFormula = 'Formel: Zins-Ertrag × 100 / Zinssatz – berechnet, wie viel Kapital für den gewünschten Ertrag nötig ist.';
        if (!isNaN(zNum) && !isNaN(pNum) && pNum !== 0) {
            const neededCapital = (zNum * 100) / pNum;
            result = (
                <span className="text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block text-foreground">
                    {formatNumber(neededCapital)} <span className="text-xs font-sans font-normal text-foreground/90">{currency}</span>
                </span>
            );
        }
    } else {
        const showPeriod = Boolean(selectedOwnedPosition);
        resultLabel = !showPeriod
            ? 'Berechneter Zins-Ertrag'
            : effectiveHorizon === 'sinceBuy'
                ? `Ertrag seit Kauf · ${holdingDurationShort}`
                : effectiveHorizon === '1'
                    ? 'Berechneter Zins-Ertrag · 1 J'
                    : `Ertrag · ${effectiveHorizon} J`;
        infoFormula = showPeriod && effectiveHorizon !== '1'
            ? 'Formel: Kapital × Zinssatz / 100 × Haltedauer – berechnet den Ertrag über den gewählten Zeitraum.'
            : 'Formel: Kapital × Zinssatz / 100 – berechnet den jährlichen Ertrag bei gegebenem Kapital und Zinssatz.';
        if (!isNaN(kNum) && !isNaN(pNum)) {
            const annualEarned = (kNum * pNum) / 100;
            const totalEarned = showPeriod ? annualEarned * effectiveHorizonYears : annualEarned;
            const isPositive = totalEarned >= 0;
            result = (
                <div className="text-center min-[1380px]:max-[1839px]:text-right space-y-1 min-[1380px]:max-[1839px]:space-y-0.5">
                    <span className={cn(
                        "text-2xl min-[1380px]:max-[1839px]:text-xl font-bold tracking-tight font-mono tabular-nums leading-tight block whitespace-nowrap",
                        isPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                    )}>
                        {isPositive ? '+' : ''}{formatNumber(totalEarned)} <span className="text-xs font-sans font-normal text-foreground/90">{currency}</span>
                    </span>
                    {showPeriod && effectiveHorizon !== '1' && (
                        <span className="text-xs font-mono tabular-nums text-foreground/80 block whitespace-nowrap">
                            {formatNumber(annualEarned)} {currency} / Jahr
                        </span>
                    )}
                </div>
            );
        }
    }

    const presetOptions = useMemo<PresetSelectOption[]>(() => {
        const list: PresetSelectOption[] = [];
        if (syncedAggregate) {
            list.push({
                value: 'sync:aggregate',
                label: syncedAggregate.label,
                sublabel: 'Zinseszins',
                meta: `${syncedAggregate.yieldPct.toFixed(2)} %`,
                group: 'Übernommen'
            });
        }
        if (totals.totalValueStock > 0) {
            const totalYield = (totals.projectedYearlyDividends / totals.totalValueStock) * 100;
            list.push({
                value: 'portfolio:all',
                label: 'Gesamtes Depot',
                sublabel: 'CHF',
                meta: `${totalYield.toFixed(2)} %`,
                group: 'Übersicht'
            });
        }
        dividendPositions
            .slice()
            .sort((a, b) => Number(a.isEtf) - Number(b.isEtf) || a.name.localeCompare(b.name, 'de'))
            .forEach(item => {
                list.push({
                    value: `pos:${item.id}`,
                    label: item.name,
                    sublabel: item.symbol,
                    meta: item.isAccumulating ? 'Thesaur.' : `${item.yieldPct.toFixed(2)} %`,
                    group: item.isEtf ? 'Bestand · ETFs' : 'Bestand · Aktien',
                    category: item.isEtf ? 'etf' : 'stock'
                });
            });
        activeDeposits.forEach(fd => {
            list.push({
                value: `fd:${fd.id}`,
                label: fd.bankName,
                sublabel: fd.currency,
                meta: `${fd.interestRate.toFixed(2)} %`,
                group: 'Festgeld & Konten',
                category: 'deposit'
            });
        });
        return list;
    }, [syncedAggregate, totals.totalValueStock, totals.projectedYearlyDividends, dividendPositions, activeDeposits]);

    const categoryFilters = [
        { id: 'stock', label: 'Aktien' },
        { id: 'etf', label: 'ETFs' },
        { id: 'deposit', label: 'Festgeld' }
    ];

    return (
        <div className={cn("bg-card rounded-xl border border-slate-300 dark:border-slate-700/80 p-5 min-[1840px]:max-[1919px]:px-4 min-[1380px]:max-[1839px]:px-4 min-[1380px]:max-[1839px]:py-3 shadow-sm flex flex-col", className)}>
            <div className="flex flex-col min-[1380px]:max-[1839px]:flex-row min-[1380px]:max-[1839px]:items-center min-[1380px]:max-[1839px]:justify-between min-[1380px]:max-[1839px]:gap-3 min-[1380px]:max-[1839px]:mb-2.5 shrink-0">
                <div className="flex items-center justify-between gap-1.5 h-[42px] mb-3 min-[1380px]:max-[1839px]:h-8 min-[1380px]:max-[1839px]:mb-0 shrink-0 min-[1380px]:max-[1839px]:contents">
                    <div className="flex items-center gap-2 min-w-0 min-[1380px]:max-[1839px]:flex-none min-[1380px]:max-[1839px]:order-1">
                        <div className="p-2 min-[1380px]:max-[1839px]:p-1.5 rounded-lg bg-primary/10 text-primary shrink-0">
                            <Percent className="size-4" />
                        </div>
                        <div className="min-w-0">
                            <h3 className="text-base font-semibold leading-tight whitespace-nowrap">Zinssatz Rechner</h3>
                            <p className="text-xs text-foreground/85 truncate min-[1380px]:max-[1839px]:hidden">Zinssatz, Kapital & Ertrag</p>
                        </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 min-[1380px]:max-[1839px]:order-3">
                        <div className="inline-flex bg-muted/50 rounded-lg p-0.5 gap-0.5">
                            {([
                                { id: 'rate', label: 'Zinssatz' },
                                { id: 'capital', label: 'Kapital' },
                                { id: 'income', label: 'Ertrag' }
                            ] as { id: InterestMode; label: string }[]).map((m) => (
                                <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => setMode(m.id)}
                                    className={cn(
                                        "h-7 inline-flex items-center justify-center leading-normal px-1.5 py-0 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                                        mode === m.id
                                            ? "bg-background text-foreground shadow-sm border border-border/70"
                                            : "text-foreground/85 hover:text-foreground border border-transparent"
                                    )}
                                >
                                    {m.label}
                                </button>
                            ))}
                        </div>
                        {onToggleLinked && (
                            <button
                                type="button"
                                aria-pressed={isLinked}
                                onClick={onToggleLinked}
                                className={cn(
                                    "h-7 w-7 inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer shrink-0",
                                    isLinked
                                        ? "bg-blue-100 dark:bg-blue-500/20 border-blue-500/60 dark:border-blue-400/70 text-blue-800 dark:text-blue-300"
                                        : "border-slate-300 dark:border-slate-700/80 bg-card hover:bg-muted text-foreground/75 hover:text-foreground"
                                )}
                                title={isLinked ? 'Gekoppelt · Titel & Zeitraum synchron · Klick zum Trennen' : 'Getrennt · Klick zum Koppeln aller Rechner'}
                                aria-label={isLinked ? 'Rechner gekoppelt' : 'Rechner getrennt'}
                            >
                                {isLinked ? <Link2 className="size-3.5" /> : <Unlink2 className="size-3.5" />}
                            </button>
                        )}
                        <button
                            type="button"
                            disabled={!hasAnyValue || isRefreshing}
                            onClick={handleClear}
                            className={cn(
                                "h-7 w-7 inline-flex items-center justify-center rounded-lg border transition-colors shrink-0",
                                hasAnyValue
                                    ? "border-slate-300 dark:border-slate-700/80 bg-card hover:bg-muted text-foreground/85 hover:text-foreground cursor-pointer"
                                    : "border-slate-300/50 dark:border-slate-700/40 bg-muted/20 text-muted-foreground/40 cursor-not-allowed"
                            )}
                            title={selectedPreset
                                ? 'Aktuellen Kurs, Wechselkurs und Werte aktualisieren · geladener Titel bleibt erhalten'
                                : 'Eingaben leeren'}
                            aria-label={selectedPreset ? 'Werte aktualisieren' : 'Eingaben leeren'}
                        >
                            <RotateCcw className={cn("size-3.5", isRefreshing && "animate-spin")} />
                        </button>
                    </div>
                </div>

                {/* Optional Portfolio / Fixed Deposit Quick-Select (in wide strip inline in header) */}
                <div className="flex items-center gap-1.5 h-8 mb-3 min-[1380px]:max-[1839px]:mb-0 min-[1380px]:max-[1839px]:flex-1 min-[1380px]:max-[1839px]:min-w-0 min-[1380px]:max-[1839px]:max-w-[460px] min-[1380px]:max-[1839px]:order-2 shrink-0">
                    <CalculatorPresetSelect
                        value={selectedPreset}
                        onChange={handleSelectPreset}
                        options={presetOptions}
                        placeholder="Depot / Festgeld laden · optional"
                        ariaLabel="Depot oder Festgeld laden"
                        categoryFilters={categoryFilters}
                    />
                    <div className="inline-flex bg-muted/50 rounded-lg p-0.5 gap-0.5 shrink-0" title="Währung der Beträge, Umrechnung mit aktuellen Kursen">
                        {DISPLAY_CURRENCIES.map(c => (
                            <button
                                key={c}
                                type="button"
                                onClick={() => handleSelectCurrency(c)}
                                className={cn(
                                    "h-7 inline-flex items-center justify-center leading-normal px-2 py-0 text-xs font-bold rounded-md transition-all whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                                    currency === c
                                        ? "bg-background text-foreground shadow-sm border border-border/70"
                                        : "text-foreground/85 hover:text-foreground border border-transparent"
                                )}
                            >
                                {c}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 min-[1380px]:max-[1839px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.45fr)] gap-3 items-stretch">
                {/* Inputs (im 2-Spalten-Breitmodus als 2 Nebeneinander-Spalten links vom Ergebnis) */}
                <div className="flex flex-col gap-3 min-[1380px]:max-[1839px]:contents">
                    {mode === 'rate' && (
                        <>
                            <div className="bg-muted/30 rounded-xl p-3 min-[1380px]:max-[1839px]:py-2 border border-slate-300 dark:border-slate-700/80">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-foreground/90 truncate tracking-tight">Kapital · {currency}</label>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={capital}
                                        onChange={(e) => setCapital(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="z. B. 10000"
                                        className="w-full h-9 pl-2.5 pr-8 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {capital !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setCapital('')}
                                            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-foreground/80 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Kapital leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="bg-muted/30 rounded-xl p-3 min-[1380px]:max-[1839px]:py-2 border border-slate-300 dark:border-slate-700/80">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-foreground/90 truncate tracking-tight">Zins-Ertrag · {currency}</label>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={interestIncome}
                                        onChange={(e) => setInterestIncome(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="z. B. 400"
                                        className="w-full h-9 pl-2.5 pr-8 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {interestIncome !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setInterestIncome('')}
                                            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-foreground/80 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Zins-Ertrag leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </>
                    )}

                    {mode === 'capital' && (
                        <>
                            <div className="bg-muted/30 rounded-xl p-3 min-[1380px]:max-[1839px]:py-2 border border-slate-300 dark:border-slate-700/80">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-foreground/90 truncate tracking-tight">Gewünschter Zins-Ertrag · {currency}</label>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={interestIncome}
                                        onChange={(e) => setInterestIncome(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="z. B. 1000"
                                        className="w-full h-9 pl-2.5 pr-8 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {interestIncome !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setInterestIncome('')}
                                            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-foreground/80 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Zins-Ertrag leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="bg-muted/30 rounded-xl p-3 min-[1380px]:max-[1839px]:py-2 border border-slate-300 dark:border-slate-700/80">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-foreground/90 truncate tracking-tight">Zinssatz %</label>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={interestRate}
                                        onChange={(e) => setInterestRate(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="z. B. 4.0"
                                        className="w-full h-9 pl-2.5 pr-8 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {interestRate !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setInterestRate('')}
                                            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-foreground/80 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Zinssatz leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </>
                    )}

                    {mode === 'income' && (
                        <>
                            <div className="bg-muted/30 rounded-xl p-3 min-[1380px]:max-[1839px]:py-2 border border-slate-300 dark:border-slate-700/80">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-foreground/90 truncate tracking-tight">Kapital · {currency}</label>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={capital}
                                        onChange={(e) => setCapital(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="z. B. 25000"
                                        className="w-full h-9 pl-2.5 pr-8 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {capital !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setCapital('')}
                                            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-foreground/80 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Kapital leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="bg-muted/30 rounded-xl p-3 min-[1380px]:max-[1839px]:py-2 border border-slate-300 dark:border-slate-700/80">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-foreground/90 truncate tracking-tight">Zinssatz %</label>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={interestRate}
                                        onChange={(e) => setInterestRate(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="z. B. 4.0"
                                        className="w-full h-9 pl-2.5 pr-8 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {interestRate !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setInterestRate('')}
                                            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-foreground/80 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Zinssatz leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </>
                    )}
                </div>

                {/* Result Display */}
                <div className="flex flex-col items-center justify-center p-3 min-[1380px]:max-[1839px]:py-2 min-[1380px]:max-[1839px]:px-3.5 min-[1380px]:max-[1839px]:flex-row min-[1380px]:max-[1839px]:justify-between min-[1380px]:max-[1839px]:gap-3 bg-muted/15 rounded-xl h-full border border-slate-300 dark:border-slate-700/80 min-w-0 overflow-hidden">
                    <div className="flex flex-col items-center min-[1380px]:max-[1839px]:items-start max-w-full">
                        {isSelectedAccumulating && (
                            <div
                                className="h-6 px-2.5 py-0 mb-2 min-[1380px]:max-[1839px]:mb-1 rounded-md border border-indigo-500/50 bg-indigo-100 dark:bg-indigo-500/15 text-indigo-900 dark:text-indigo-300 text-xs font-semibold inline-flex items-center justify-center leading-normal whitespace-nowrap"
                                title="Thesaurierender ETF – Erträge werden intern im Kurs wiederangelegt statt ausgeschüttet · du kannst links aber jederzeit einen eigenen Wachstums-Zinssatz eintippen"
                            >
                                Thesaurierend · 0 % Ausschüttung
                            </div>
                        )}
                        {interestHorizonOptions.length > 0 && (
                            <div className="inline-flex flex-nowrap items-center justify-center min-[1380px]:max-[1839px]:justify-start bg-muted/60 rounded-lg p-0.5 gap-px mb-2 min-[1380px]:max-[1839px]:mb-1 max-w-full">
                                {interestHorizonOptions.map(opt => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        onClick={() => handleSelectHorizon(opt.id)}
                                        title={opt.title}
                                        className={cn(
                                            "h-6 inline-flex items-center justify-center leading-normal py-0 text-xs font-semibold rounded-md transition-all whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                                            opt.id === 'sinceBuy' ? "px-1.5" : "px-1",
                                            effectiveHorizon === opt.id
                                                ? "bg-background text-emerald-600 dark:text-emerald-400 shadow-xs border border-emerald-500/40"
                                                : "text-foreground/90 hover:text-foreground border border-transparent"
                                        )}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        )}
                        <span className="text-xs font-medium text-foreground/90 mb-1 min-[1380px]:max-[1839px]:mb-0">{resultLabel}</span>
                    </div>
                    <div className="min-[1380px]:max-[1839px]:text-right shrink-0">
                        {result ? result : (
                            <span className="text-2xl font-bold text-foreground/60 leading-tight">-</span>
                        )}
                    </div>
                </div>
            </div>

            {/* Hint (im kompakten Breitmodus ausgeblendet, damit alle 3 Kacheln auf einen Blick passen) */}
            <div className="mt-auto pt-4 min-[1380px]:max-[1839px]:hidden">
                <div className="min-h-[36px] flex items-center gap-2 px-3 py-1.5 bg-muted/20 rounded-lg border border-slate-300/60 dark:border-slate-700/60 text-xs text-foreground/90 leading-snug">
                    <span className="font-bold text-primary shrink-0">INFO:</span>
                    <p>{infoFormula}</p>
                </div>
            </div>
        </div>
    );
}
