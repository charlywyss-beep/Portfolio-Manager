
import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PieChart, X, RotateCcw, ArrowRight } from 'lucide-react';
import { cn } from '../utils';
import { usePortfolio } from '../context/PortfolioContext';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { StockPickerSelect, buildStockPickerItems } from './StockPickerSelect';
import { getStockLimits } from '../pages/DividendCalculator';

type Currency = 'CHF' | 'USD' | 'GBP' | 'EUR';

const SHARE_CALC_STORAGE_KEY = 'finanz_rechner_share_calc';

interface SavedShareState {
    selectedStockId: string;
    amount: string;
    price: string;
    currency: Currency;
    budgetInChf: boolean;
}

const loadSavedShareState = (): Partial<SavedShareState> => {
    try {
        const raw = localStorage.getItem(SHARE_CALC_STORAGE_KEY);
        if (!raw) return {};
        return JSON.parse(raw) || {};
    } catch {
        return {};
    }
};

interface ShareCalculatorProps {
    className?: string;
    transferredBudget?: {
        amount: string;
        currency: Currency;
        key: number;
    } | null;
}

const preventArrowStep = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
    }
};

const normalizeCurrency = (cur?: string): Currency => {
    if (cur === 'CHF' || cur === 'USD' || cur === 'EUR' || cur === 'GBP') return cur;
    if (cur === 'GBp') return 'GBP';
    return 'USD';
};

const normalizeStockPrice = (val: number, cur?: string) => (cur === 'GBp' ? val / 100 : val);

const formatPriceInput = (val: number) => {
    if (!Number.isFinite(val)) return '';
    return val >= 10 ? val.toFixed(2) : Number(val.toFixed(4)).toString();
};

export function ShareCalculator({ className, transferredBudget }: ShareCalculatorProps) {
    const navigate = useNavigate();
    const { stocks, positions, watchlists, updateSimulatorState } = usePortfolio();
    const { rates } = useExchangeRates();

    const [initial] = useState<Partial<SavedShareState>>(() => loadSavedShareState());
    const [selectedStockId, setSelectedStockId] = useState<string>(initial.selectedStockId || '');
    const [amount, setAmount] = useState<string>(initial.amount || '');
    const [price, setPrice] = useState<string>(initial.price || '');
    const [currency, setCurrency] = useState<Currency>(normalizeCurrency(initial.currency));
    const [budgetInChf, setBudgetInChf] = useState<boolean>(Boolean(initial.budgetInChf) && normalizeCurrency(initial.currency) !== 'CHF');
    const [isTransferredFlash, setIsTransferredFlash] = useState<boolean>(false);
    // Eigene Stückzahl-Eingabe (null = Anzahl wird aus Betrag und Kurs berechnet)
    const [sharesEdit, setSharesEdit] = useState<string | null>(null);

    useEffect(() => {
        try {
            const payload: SavedShareState = {
                selectedStockId,
                amount,
                price,
                currency,
                budgetInChf
            };
            localStorage.setItem(SHARE_CALC_STORAGE_KEY, JSON.stringify(payload));
        } catch {}
    }, [selectedStockId, amount, price, currency, budgetInChf]);

    const pickerItems = useMemo(
        () => buildStockPickerItems({ stocks, positions, watchlists }),
        [stocks, positions, watchlists]
    );

    const selectedStock = useMemo(
        () => stocks.find(s => s.id === selectedStockId) || null,
        [stocks, selectedStockId]
    );

    const selectedCurrentPrice = selectedStock
        ? normalizeStockPrice(selectedStock.currentPrice, selectedStock.currency)
        : 0;

    // Kaufpreis-Auswahl: aktueller Kurs sowie die Kauflimits A / B / C / M der gewählten Aktie
    const priceChips = useMemo(() => {
        if (!selectedStock) return [] as { key: string; label: string; value: number; title: string; tone: string }[];
        const limits: any = getStockLimits(selectedStock, rates);
        const norm = (v: number | null | undefined) =>
            v && v > 0 ? normalizeStockPrice(v, selectedStock.currency) : 0;
        const defs = [
            { key: 'now', label: 'Kurs', value: selectedCurrentPrice, title: 'Aktueller Kurs', tone: 'emerald' },
            { key: 'A', label: 'A', value: norm(limits.limitA), title: 'Kauflimit A (Sicherheit)', tone: 'blue' },
            { key: 'B', label: 'B', value: norm(limits.limitB), title: 'Kauflimit B (Qualität)', tone: 'purple' },
            { key: 'C', label: 'C', value: norm(limits.limitC), title: 'Kauflimit C (Risiko)', tone: 'amber' },
            { key: 'M', label: 'M', value: norm(limits.savedManualLimit), title: 'Kauflimit M (manuell)', tone: 'pink' }
        ];
        return defs.filter(d => d.value > 0);
    }, [selectedStock, rates, selectedCurrentPrice]);

    // Handle incoming budget transfer from Wechselkurs card
    useEffect(() => {
        if (!transferredBudget) return;
        setSharesEdit(null);
        setAmount(transferredBudget.amount);
        if (selectedStock && normalizeCurrency(selectedStock.currency) !== transferredBudget.currency) {
            if (transferredBudget.currency === 'CHF') {
                setBudgetInChf(true);
            } else {
                setSelectedStockId('');
                setCurrency(transferredBudget.currency);
                setBudgetInChf(false);
            }
        } else {
            setCurrency(transferredBudget.currency);
            setBudgetInChf(false);
        }
        setIsTransferredFlash(true);
        const timer = window.setTimeout(() => setIsTransferredFlash(false), 1400);
        return () => window.clearTimeout(timer);
    }, [transferredBudget?.key]);

    const handleSelectStock = (stockId: string) => {
        setSelectedStockId(stockId);
        if (!stockId) return;
        const stock = stocks.find(s => s.id === stockId);
        if (!stock) return;
        const nextCur = normalizeCurrency(stock.currency);
        const curPrice = normalizeStockPrice(stock.currentPrice, stock.currency);
        setCurrency(nextCur);
        if (nextCur === 'CHF') setBudgetInChf(false);
        setPrice(formatPriceInput(curPrice));
    };

    const handleSelectCurrency = (nextCur: Currency) => {
        setCurrency(nextCur);
        if (nextCur === 'CHF') setBudgetInChf(false);
    };

    const priceNumNow = parseFloat(price);

    const amountNum = parseFloat(amount);
    const priceNum = parseFloat(price);
    const isChfConverted = budgetInChf && currency !== 'CHF';
    const fxRateChfToCur = currency === 'CHF' ? 1 : (rates[currency] || 1);
    const effectiveAmountInStockCurrency = !isNaN(amountNum)
        ? (isChfConverted ? amountNum * fxRateChfToCur : amountNum)
        : NaN;

    const hasAnyValue = amount !== '' || price !== '' || selectedStockId !== '';

    const handleClear = () => {
        setSelectedStockId('');
        setAmount('');
        setPrice('');
        setBudgetInChf(false);
        setSharesEdit(null);
    };

    // Betrag aus Stückzahl × Kurs ableiten (aufgerundet auf Rappen, damit die Anzahl exakt aufgeht)
    const syncAmountFromShares = (sharesVal: number, priceVal: number, inChf: boolean, fxRate: number) => {
        if (!(sharesVal > 0) || !(priceVal > 0)) return;
        const cost = sharesVal * priceVal;
        const budget = inChf && fxRate > 0 ? cost / fxRate : cost;
        setAmount(String(Math.ceil(budget * 100 - 1e-6) / 100));
    };

    const handleSharesChange = (raw: string) => {
        const digits = raw.replace(/\D/g, '');
        setSharesEdit(digits);
        if (digits === '') {
            setAmount('');
            return;
        }
        syncAmountFromShares(parseInt(digits, 10), priceNum, isChfConverted, fxRateChfToCur);
    };

    const handleAmountChange = (val: string) => {
        setSharesEdit(null);
        setAmount(val);
    };

    // Umschalten USD/EUR/GBP ⇄ CHF: Betrag wird mitgerechnet, damit "5160 USD" nicht plötzlich "5160 CHF" heisst
    const handleToggleBudgetCurrency = () => {
        const nextInChf = !budgetInChf;
        const num = parseFloat(amount);
        if (sharesEdit === null && !isNaN(num) && num > 0 && fxRateChfToCur > 0) {
            // Nach CHF immer auf den nächsten Rappen aufrunden, damit die Rückrechnung nie unter dem Original liegt
            // (sonst werden aus 40 Stk. durch Rundung plötzlich 39 Stk.)
            const converted = nextInChf ? num / fxRateChfToCur : num * fxRateChfToCur;
            setAmount(String(nextInChf
                ? Math.ceil(converted * 100 - 1e-6) / 100
                : Math.round(converted * 100) / 100));
        }
        setBudgetInChf(nextInChf);
    };

    const handlePriceChange = (val: string) => {
        setPrice(val);
    };

    // Bei eigener Stückzahl: Betrag folgt automatisch Kurs-, Währungs- und Umrechnungsänderungen
    useEffect(() => {
        if (sharesEdit !== null && sharesEdit !== '') {
            syncAmountFromShares(parseInt(sharesEdit, 10), parseFloat(price), isChfConverted, fxRateChfToCur);
        }
    }, [price, currency, budgetInChf, fxRateChfToCur]);

    let shares: number | null = null;
    let remaining: number | null = null;

    if (!isNaN(effectiveAmountInStockCurrency) && effectiveAmountInStockCurrency >= 0 && !isNaN(priceNum) && priceNum > 0) {
        shares = Math.floor(effectiveAmountInStockCurrency / priceNum + 1e-9);
        remaining = Math.max(0, effectiveAmountInStockCurrency - (shares * priceNum));
    }

    const displaySharesValue = sharesEdit !== null ? sharesEdit : (shares !== null ? String(shares) : '');

    const canTransferToBuySim = shares !== null && shares > 0 && !isNaN(priceNum) && priceNum > 0;

    const handleTransferToBuySim = () => {
        if (!canTransferToBuySim || shares === null) return;
        const roundedPrice = Number(priceNum.toFixed(4));

        if (selectedStock) {
            const normalizedCur = normalizeCurrency(selectedStock.currency);
            const isAcc = selectedStock.distributionPolicy === 'accumulating';
            let annualDiv = selectedStock.dividendAmount || 0;
            const stockFreq = selectedStock.dividendFrequency && selectedStock.dividendFrequency !== 'none'
                ? selectedStock.dividendFrequency
                : 'annually';
            if (stockFreq === 'quarterly') annualDiv *= 4;
            else if (stockFreq === 'monthly') annualDiv *= 12;
            else if (stockFreq === 'semi-annually') annualDiv *= 2;
            const normalizedDiv = selectedStock.currency === 'GBp' ? annualDiv / 100 : annualDiv;

            updateSimulatorState({
                mode: 'buy',
                selectedStockId: selectedStock.id,
                simName: selectedStock.name,
                simSymbol: selectedStock.symbol,
                simIsin: selectedStock.isin || '',
                simCurrency: normalizedCur,
                simType: selectedStock.type === 'etf' ? 'etf' : 'stock',
                simDistributionPolicy: selectedStock.distributionPolicy || (isAcc ? 'accumulating' : 'distributing'),
                simFrequency: isAcc ? undefined : stockFreq,
                shares,
                price: roundedPrice,
                dividend: isAcc ? 0 : normalizedDiv
            });
            navigate(`/calculator?from=exchange-rates&price=${encodeURIComponent(roundedPrice.toString())}`);
        } else {
            updateSimulatorState({
                mode: 'buy',
                selectedStockId: 'new',
                simName: '',
                simSymbol: '',
                simIsin: '',
                simCurrency: currency,
                simType: 'stock',
                shares,
                price: roundedPrice,
                dividend: 0
            });
            navigate('/calculator?from=exchange-rates');
        }
    };

    return (
        <div className={cn("bg-card rounded-xl border border-border p-5 shadow-sm flex flex-col", className)}>
            <div className="flex items-center justify-between gap-2 h-[42px] mb-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shrink-0">
                        <PieChart className="size-4" />
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-base font-semibold leading-tight truncate">Aktien-Kauf Rechner</h3>
                        <p className="text-xs text-muted-foreground truncate">Anzahl Anteile berechnen</p>
                    </div>
                </div>

                {/* Währung kommt aus dem Titel; Auswahl nur ohne geladenen Titel */}
                <div className="flex items-center gap-1.5 shrink-0">
                    {!selectedStock && (
                        <div className="inline-flex bg-muted/50 rounded-lg p-0.5 gap-0.5">
                            {(['CHF', 'USD', 'EUR', 'GBP'] as Currency[]).map((c) => (
                                <button
                                    key={c}
                                    type="button"
                                    onClick={() => handleSelectCurrency(c)}
                                    className={cn(
                                        "h-7 inline-flex items-center justify-center leading-none px-2 py-0 text-xs font-bold rounded-md transition-all whitespace-nowrap cursor-pointer",
                                        currency === c
                                            ? "bg-background text-foreground shadow-sm border border-border/70"
                                            : "text-muted-foreground hover:text-foreground border border-transparent"
                                    )}
                                >
                                    {c}
                                </button>
                            ))}
                        </div>
                    )}
                    {hasAnyValue && (
                        <button
                            type="button"
                            onClick={handleClear}
                            className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
                            title="Eingaben leeren"
                            aria-label="Eingaben leeren"
                        >
                            <RotateCcw className="size-3.5" />
                        </button>
                    )}
                </div>
            </div>

            {/* Optional Stock / ETF Quick-Select + Buy Limit Chip */}
            <div className="flex items-center gap-1.5 h-8 mb-3 shrink-0">
                <StockPickerSelect
                    value={selectedStockId}
                    onChange={handleSelectStock}
                    items={pickerItems}
                    placeholder="Titel laden · optional"
                    ariaLabel="Titel laden"
                />
                {priceChips.length > 0 && (
                    <div
                        className="h-8 inline-flex items-center gap-0.5 rounded-lg border border-border/70 bg-muted/30 p-0.5 shrink-0"
                        title="Aktienkurs laden: aktueller Kurs oder Kauflimit A / B / C / M"
                    >
                        {priceChips.map(chip => {
                            const isActive = !isNaN(priceNumNow) && Math.abs(priceNumNow - chip.value) < 0.005;
                            const activeCls =
                                chip.tone === 'blue' ? 'bg-blue-500/20 text-blue-400 border-blue-500/50'
                                : chip.tone === 'purple' ? 'bg-purple-500/20 text-purple-400 border-purple-500/50'
                                : chip.tone === 'amber' ? 'bg-amber-500/20 text-amber-400 border-amber-500/50'
                                : chip.tone === 'pink' ? 'bg-pink-500/20 text-pink-400 border-pink-500/50'
                                : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/50';
                            const idleCls =
                                chip.tone === 'blue' ? 'text-blue-400/80'
                                : chip.tone === 'purple' ? 'text-purple-400/80'
                                : chip.tone === 'amber' ? 'text-amber-400/80'
                                : chip.tone === 'pink' ? 'text-pink-400/80'
                                : 'text-emerald-400/80';
                            return (
                                <button
                                    key={chip.key}
                                    type="button"
                                    onClick={() => setPrice(formatPriceInput(chip.value))}
                                    title={`${chip.title} ${formatPriceInput(chip.value)} ${currency} laden`}
                                    className={cn(
                                        "h-full min-w-[26px] px-1.5 py-0 inline-flex items-center justify-center leading-none text-xs font-bold rounded-md border transition-colors cursor-pointer whitespace-nowrap",
                                        isActive ? activeCls : cn("border-transparent hover:bg-muted", idleCls)
                                    )}
                                >
                                    {chip.label}
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-stretch">

                {/* Inputs Container */}
                <div className="space-y-3">
                    <div className={cn(
                        "bg-muted/30 rounded-xl p-3 border transition-colors",
                        isTransferredFlash ? "border-emerald-500/70 bg-emerald-500/5" : "border-border/50"
                    )}>
                        <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                            <label className="text-xs leading-5 font-medium text-muted-foreground truncate">
                                Verfügbarer Betrag{currency === 'CHF' ? ' · CHF' : ''}
                            </label>
                            {currency !== 'CHF' && (
                                <div
                                    className="h-5 inline-flex items-center rounded border border-border bg-background/80 p-px shrink-0"
                                    title="Betrag in der Währung der Aktie oder in CHF eingeben (der Betrag wird umgerechnet)"
                                >
                                    {[currency, 'CHF'].map((cur) => {
                                        const isActive = cur === 'CHF' ? budgetInChf : !budgetInChf;
                                        return (
                                            <button
                                                key={cur}
                                                type="button"
                                                onClick={() => { if (!isActive) handleToggleBudgetCurrency(); }}
                                                className={cn(
                                                    "h-full px-1.5 py-0 inline-flex items-center justify-center leading-none text-xs font-bold rounded-sm transition-colors cursor-pointer whitespace-nowrap",
                                                    isActive
                                                        ? (cur === 'CHF' ? "bg-primary/20 text-primary" : "bg-emerald-500/20 text-emerald-400")
                                                        : "text-muted-foreground hover:text-foreground"
                                                )}
                                                aria-pressed={isActive}
                                            >
                                                {cur}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                        <div className="relative">
                            <input
                                type="number"
                                inputMode="decimal"
                                value={amount}
                                onChange={(e) => handleAmountChange(e.target.value)}
                                onKeyDown={preventArrowStep}
                                placeholder={isChfConverted ? "z.B. 10000" : "z.B. 50000"}
                                className="w-full h-10 pl-3 pr-8 py-0 text-base font-bold font-mono tabular-nums rounded-lg bg-background text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                            />
                            {amount !== '' && (
                                <button
                                    type="button"
                                    onClick={() => handleAmountChange('')}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                    title="Feld leeren"
                                    aria-label="Betrag leeren"
                                >
                                    <X className="size-3.5" />
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="bg-muted/30 rounded-xl p-3 border border-border/50">
                        <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                            <label className="text-xs leading-5 font-medium text-muted-foreground truncate">
                                Aktienkurs · {currency}
                            </label>
                        </div>
                        <div className="relative">
                            <input
                                type="number"
                                inputMode="decimal"
                                value={price}
                                onChange={(e) => handlePriceChange(e.target.value)}
                                onKeyDown={preventArrowStep}
                                placeholder="z.B. 170"
                                className="w-full h-10 pl-3 pr-8 py-0 text-base font-bold font-mono tabular-nums rounded-lg bg-background text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                            />
                            {price !== '' && (
                                <button
                                    type="button"
                                    onClick={() => setPrice('')}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                    title="Feld leeren"
                                    aria-label="Aktienkurs leeren"
                                >
                                    <X className="size-3.5" />
                                </button>
                            )}
                        </div>
                    </div>
                </div>

                {/* Anzahl: berechnet aus Betrag und Kurs oder direkt eingeben */}
                <div className="space-y-3">
                    <div className="bg-muted/30 rounded-xl p-3 border border-border/50">
                        <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                            <label className="text-xs leading-5 font-medium text-muted-foreground truncate">
                                Stückzahl
                            </label>
                        </div>
                        <div className="relative">
                            <input
                                type="text"
                                inputMode="numeric"
                                value={displaySharesValue}
                                onChange={(e) => handleSharesChange(e.target.value)}
                                onKeyDown={preventArrowStep}
                                onFocus={(e) => e.target.select()}
                                placeholder="z.B. 50"
                                className="w-full h-10 pl-3 pr-8 py-0 text-base font-bold font-mono tabular-nums rounded-lg bg-background text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-primary/20 text-right"
                            />
                            {displaySharesValue !== '' && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSharesEdit(null);
                                        setAmount('');
                                    }}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                    title="Feld leeren"
                                    aria-label="Anzahl leeren"
                                >
                                    <X className="size-3.5" />
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Restbetrag: gleiche Kartenhöhe wie Aktienkurs links, damit die Zeilen exakt untereinander stehen */}
                    <div className="bg-muted/30 rounded-xl p-3 border border-border/50">
                        <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                            <label className="text-xs leading-5 font-medium text-muted-foreground truncate">
                                Restbetrag
                            </label>
                        </div>
                        <div className="h-10 px-3 flex items-center justify-end gap-1.5 text-base font-bold font-mono tabular-nums text-foreground">
                            {shares !== null
                                ? (remaining ?? 0).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                                : <span className="text-muted-foreground/50">–</span>}
                            <span className="text-xs font-sans font-normal text-muted-foreground">{currency}</span>
                        </div>
                    </div>
                </div>
            </div>

            {/* Footer Action: Transfer to Kauf / Verkauf */}
            <div className="mt-auto pt-4">
                <button
                    type="button"
                    disabled={!canTransferToBuySim}
                    onClick={handleTransferToBuySim}
                    title={canTransferToBuySim && shares !== null
                        ? `${shares.toLocaleString('de-CH')} Stk.${selectedStock ? ` ${selectedStock.symbol}` : ''} zu ${formatPriceInput(priceNum)} ${currency} in Kauf / Verkauf übernehmen`
                        : 'Betrag und Aktienkurs eingeben'}
                    className={cn(
                        "w-full h-9 inline-flex items-center justify-center leading-none gap-1.5 px-3 py-0 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                        canTransferToBuySim
                            ? "border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 cursor-pointer active:scale-[0.99]"
                            : "border-border/50 bg-muted/20 text-muted-foreground/50 cursor-not-allowed"
                    )}
                >
                    <span>In Kauf / Verkauf übernehmen</span>
                    <ArrowRight className="size-3.5 shrink-0" />
                </button>
            </div>
        </div>
    );
}
