
import { useState, useMemo, useEffect } from 'react';
import { Percent, X, RotateCcw } from 'lucide-react';
import { cn } from '../utils';
import { usePortfolio } from '../context/PortfolioContext';
import { usePortfolioData } from '../hooks/usePortfolioData';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { fetchStockQuote } from '../services/yahoo-finance';
import { convertToCHF } from '../utils/currency';
import { CalculatorPresetSelect, type PresetSelectOption } from './CalculatorPresetSelect';
import type { LinkedSelectionEvent } from '../pages/ExchangeRates';

interface InterestRateCalculatorProps {
    className?: string;
    isLinked?: boolean;
    linkedSelection?: LinkedSelectionEvent | null;
    onEmitLinkedSelection?: (evt: Omit<LinkedSelectionEvent, 'key'>) => void;
}

type InterestMode = 'rate' | 'capital' | 'income';
type DisplayCurrency = 'CHF' | 'USD' | 'EUR' | 'GBP';

const DISPLAY_CURRENCIES: DisplayCurrency[] = ['CHF', 'USD', 'EUR', 'GBP'];

const INTEREST_CALC_STORAGE_KEY = 'finanz_rechner_interest_calc';

interface SavedInterestState {
    mode: InterestMode;
    selectedPreset: string;
    syncedAggregate?: { label: string; yieldPct: number } | null;
    capital: string;
    interestIncome: string;
    interestRate: string;
    currency?: DisplayCurrency;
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
    linkedSelection,
    onEmitLinkedSelection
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

    useEffect(() => {
        try {
            const payload: SavedInterestState = {
                mode,
                selectedPreset,
                syncedAggregate,
                capital,
                interestIncome,
                interestRate,
                currency
            };
            localStorage.setItem(INTEREST_CALC_STORAGE_KEY, JSON.stringify(payload));
        } catch {}
    }, [mode, selectedPreset, syncedAggregate, capital, interestIncome, interestRate, currency]);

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
                let divNative = 0;
                if (p.stock.dividendAmount) {
                    divNative = p.stock.dividendAmount * p.shares * getFrequencyFactor(p.stock.dividendFrequency);
                } else if (p.stock.dividendYield) {
                    divNative = p.currentValue * (p.stock.dividendYield / 100);
                }
                const divCurrency = p.stock.dividendCurrency || p.stock.currency;
                const annualDivCHF = convertToCHF(divNative, divCurrency, rates);
                return {
                    id: p.id,
                    stockId: p.stock.id,
                    name: p.stock.name,
                    symbol: p.stock.symbol,
                    isEtf: p.stock.type === 'etf',
                    capitalCHF: currentValCHF,
                    annualDivCHF,
                    yieldPct: currentValCHF > 0 ? (annualDivCHF / currentValCHF) * 100 : 0
                };
            })
            .filter(item => item.capitalCHF > 0 && item.annualDivCHF > 0)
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

    // Synchronisation mit den anderen Rechnern bei gekoppeltem Titel- / Gruppenwechsel
    useEffect(() => {
        if (!linkedSelection || !isLinked || linkedSelection.source === 'interest') return;
        if (linkedSelection.kind === 'stock' && linkedSelection.stockId) {
            const item = dividendPositions.find(p => p.stockId === linkedSelection.stockId);
            if (!item) return;
            setSyncedAggregate(null);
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
        resultLabel = 'Berechneter Zins-Ertrag';
        infoFormula = 'Formel: Kapital × Zinssatz / 100 – berechnet den jährlichen Ertrag bei gegebenem Kapital und Zinssatz.';
        if (!isNaN(kNum) && !isNaN(pNum)) {
            const earned = (kNum * pNum) / 100;
            const isPositive = earned >= 0;
            result = (
                <span className={cn(
                    "text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block",
                    isPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                )}>
                    {isPositive ? '+' : ''}{formatNumber(earned)} <span className="text-xs font-sans font-normal text-foreground/90">{currency}</span>
                </span>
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
                    meta: `${item.yieldPct.toFixed(2)}%`,
                    group: item.isEtf ? 'Bestand · ETFs' : 'Bestand · Aktien',
                    category: item.isEtf ? 'etf' : 'stock'
                });
            });
        activeDeposits.forEach(fd => {
            list.push({
                value: `fd:${fd.id}`,
                label: fd.bankName,
                sublabel: fd.currency,
                meta: `${fd.interestRate.toFixed(2)}%`,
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
        <div className={cn("bg-card rounded-xl border border-slate-300 dark:border-slate-700/80 p-5 shadow-sm flex flex-col", className)}>
            <div className="flex items-center justify-between gap-2 h-[42px] mb-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
                        <Percent className="size-4" />
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-base font-semibold leading-tight truncate">Zinssatz Rechner</h3>
                        <p className="text-xs text-foreground/85 truncate">Zinssatz, Kapital & Ertrag</p>
                    </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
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
                                    "h-7 inline-flex items-center justify-center leading-normal px-2 py-0 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                                    mode === m.id
                                        ? "bg-background text-foreground shadow-sm border border-border/70"
                                        : "text-foreground/85 hover:text-foreground border border-transparent"
                                )}
                            >
                                {m.label}
                            </button>
                        ))}
                    </div>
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

            {/* Optional Portfolio / Fixed Deposit Quick-Select */}
            <div className="flex items-center gap-1.5 h-8 mb-3 shrink-0">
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-stretch">
                {/* Inputs */}
                <div className="flex flex-col gap-3">
                    {mode === 'rate' && (
                        <>
                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80">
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

                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80">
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
                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80">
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

                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80">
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
                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80">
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

                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80">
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
                <div className="flex flex-col items-center justify-center p-4 bg-muted/15 rounded-xl h-full border border-slate-300 dark:border-slate-700/80">
                    <span className="text-xs font-medium text-foreground/90 mb-1">{resultLabel}</span>
                    {result ? result : (
                        <span className="text-2xl font-bold text-foreground/60 leading-tight">-</span>
                    )}
                </div>
            </div>

            {/* Hint */}
            <div className="mt-auto pt-4">
                <div className="min-h-[36px] flex items-center gap-2 px-3 py-1.5 bg-muted/20 rounded-lg border border-slate-300/60 dark:border-slate-700/60 text-xs text-foreground/90 leading-snug">
                    <span className="font-bold text-primary shrink-0">INFO:</span>
                    <p>{infoFormula}</p>
                </div>
            </div>
        </div>
    );
}
