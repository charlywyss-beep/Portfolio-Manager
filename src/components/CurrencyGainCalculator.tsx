
import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calculator, X, RotateCcw, ArrowRight, ArrowLeft, Coins, BookOpen, Check } from 'lucide-react';
import { cn } from '../utils';
import { usePortfolio } from '../context/PortfolioContext';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { convertToCHF } from '../utils/currency';
import { getWithholdingTaxRate } from '../utils/tax';
import {
    TARGET_SELL_TRANSFER_KEY,
    getStampDutyPercentForAsset,
    solveTargetSellPrice,
    type TargetSellFees,
    type TargetSellTransferPayload
} from '../utils/targetSellCalculator';
import { StockPickerSelect, buildStockPickerItems } from './StockPickerSelect';

interface CurrencyGainCalculatorProps {
    className?: string;
    transferredTargetBuy?: {
        payload: TargetSellTransferPayload;
        key: number;
    } | null;
    syncFromShare?: {
        stockId: string;
        shares?: number;
        price?: number;
        currency?: string;
        key: number;
    } | null;
    onSyncToShare?: (evt: { stockId: string; shares?: number; price?: number; currency?: string }) => void;
}

type CalculatorMode = 'rate' | 'value' | 'target';
type DividendHorizon = 'sinceBuy' | '1' | '2' | '3' | '5' | '10';

const GAIN_CALC_STORAGE_KEY = 'finanz_rechner_gain_calc';

interface CustomTransferMeta {
    name: string;
    symbol: string;
    isin: string;
    rawCurrency: string;
    type: 'stock' | 'etf' | 'metal' | 'crypto';
    distributionPolicy: 'distributing' | 'accumulating';
    frequency?: 'annually' | 'semi-annually' | 'quarterly' | 'monthly';
}

interface SavedGainState {
    mode: CalculatorMode;
    selectedPositionId: string;
    selectedWatchStockId?: string;
    oldRate: string;
    newRate: string;
    amount: string;
    percentage: string;
    includeDividend: boolean;
    dividendHorizon: DividendHorizon;
    targetShares?: string;
    targetBuyPrice?: string;
    targetReturnPct?: string;
    targetCurrency?: string;
    targetDividendPerShare?: number;
    targetTaxRate?: number;
    targetBroker?: string;
    targetFees?: TargetSellFees | null;
    targetCustomMeta?: CustomTransferMeta | null;
}

const formatDateOffset = (days: number): string => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

const VALID_HORIZONS: DividendHorizon[] = ['sinceBuy', '1', '2', '3', '5', '10'];
const TARGET_HORIZONS: { id: DividendHorizon; label: string; title: string }[] = [
    { id: '1', label: '1J', title: '1 Jahr Netto-Dividende einrechnen' },
    { id: '2', label: '2J', title: '2 Jahre Netto-Dividende einrechnen' },
    { id: '3', label: '3J', title: '3 Jahre Netto-Dividende einrechnen' },
    { id: '5', label: '5J', title: '5 Jahre Netto-Dividende einrechnen' }
];
const TARGET_RETURN_PRESETS = ['15', '20', '25', '30'];

const loadSavedGainState = (): Partial<SavedGainState> => {
    let saved: Partial<SavedGainState> = {};
    try {
        const raw = localStorage.getItem(GAIN_CALC_STORAGE_KEY);
        if (raw) saved = JSON.parse(raw) || {};
    } catch {}

    try {
        const transferRaw = localStorage.getItem(TARGET_SELL_TRANSFER_KEY);
        if (transferRaw) {
            localStorage.removeItem(TARGET_SELL_TRANSFER_KEY);
            const transfer = JSON.parse(transferRaw) as TargetSellTransferPayload;
            if (transfer && transfer.shares > 0 && transfer.buyPrice > 0) {
                if (transfer.onlyIfTargetMode && saved.mode !== 'target') {
                    return saved;
                }
                const hasDiv = Number.isFinite(transfer.dividendPerShare) && transfer.dividendPerShare > 0 && transfer.distributionPolicy !== 'accumulating';
                return {
                    ...saved,
                    mode: 'target',
                    selectedPositionId: transfer.positionId || '',
                    selectedWatchStockId: transfer.positionId ? '' : (transfer.stockId || ''),
                    targetShares: String(Number(transfer.shares.toFixed(4))),
                    targetBuyPrice: String(Number(transfer.buyPrice.toFixed(4))),
                    targetReturnPct: saved.targetReturnPct && saved.targetReturnPct !== '' ? saved.targetReturnPct : '25',
                    targetCurrency: transfer.currency || 'CHF',
                    targetDividendPerShare: hasDiv ? transfer.dividendPerShare : 0,
                    targetTaxRate: Number.isFinite(transfer.taxRate) ? transfer.taxRate : 0,
                    targetBroker: transfer.broker || '',
                    targetFees: transfer.fees || null,
                    targetCustomMeta: !transfer.positionId && !transfer.stockId && (transfer.name || transfer.symbol)
                        ? {
                            name: transfer.name,
                            symbol: transfer.symbol,
                            isin: transfer.isin,
                            rawCurrency: transfer.rawCurrency || transfer.currency || 'CHF',
                            type: transfer.type || 'stock',
                            distributionPolicy: transfer.distributionPolicy || 'distributing',
                            frequency: transfer.frequency
                        }
                        : null,
                    includeDividend: hasDiv,
                    dividendHorizon: saved.dividendHorizon && ['1', '2', '3', '5'].includes(saved.dividendHorizon)
                        ? saved.dividendHorizon
                        : '1'
                };
            }
        }
    } catch {}

    return saved;
};

const preventArrowStep = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
    }
};

const normalizeStockPrice = (val: number, cur?: string) => (cur === 'GBp' ? val / 100 : val);

const formatPriceInput = (val: number) => {
    if (!Number.isFinite(val)) return '';
    return val >= 10 ? val.toFixed(2) : Number(val.toFixed(4)).toString();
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

const convertBetweenCurrencies = (
    val: number,
    fromCur: string,
    toCur: string,
    rates: Record<string, number>
) => {
    const normFrom = fromCur === 'GBp' ? 'GBP' : (fromCur || 'CHF');
    const normTo = toCur === 'GBp' ? 'GBP' : (toCur || 'CHF');
    if (normFrom === normTo) return val;
    const inChf = convertToCHF(val, normFrom, rates);
    if (normTo === 'CHF') return inChf;
    const targetRate = rates[normTo];
    return targetRate && targetRate > 0 ? inChf * targetRate : inChf;
};

export function CurrencyGainCalculator({ className, transferredTargetBuy, syncFromShare, onSyncToShare }: CurrencyGainCalculatorProps) {
    const navigate = useNavigate();
    const { positions, stocks, watchlists, simulatorState, updateSimulatorState, addOrderBookEntry } = usePortfolio();
    const { rates } = useExchangeRates();

    const [initial] = useState<Partial<SavedGainState>>(() => loadSavedGainState());
    const [mode, setMode] = useState<CalculatorMode>(
        initial.mode === 'value' || initial.mode === 'target' ? initial.mode : 'rate'
    );
    const [selectedPositionId, setSelectedPositionId] = useState<string>(initial.selectedPositionId || '');
    const [selectedWatchStockId, setSelectedWatchStockId] = useState<string>(initial.selectedWatchStockId || '');

    // State for Rate Mode
    const [oldRate, setOldRate] = useState<string>(initial.oldRate || '');
    const [newRate, setNewRate] = useState<string>(initial.newRate || '');

    // State for Value Mode
    const [amount, setAmount] = useState<string>(initial.amount || '');
    const [percentage, setPercentage] = useState<string>(initial.percentage || '');

    // State for Target Sell Price Mode (Zielkurs)
    const [targetShares, setTargetShares] = useState<string>(initial.targetShares || '');
    const [targetBuyPrice, setTargetBuyPrice] = useState<string>(initial.targetBuyPrice || '');
    const [targetReturnPct, setTargetReturnPct] = useState<string>(initial.targetReturnPct || '25');
    const [targetCurrency, setTargetCurrency] = useState<string>(initial.targetCurrency || '');
    const [targetDividendPerShare, setTargetDividendPerShare] = useState<number>(initial.targetDividendPerShare || 0);
    const [targetTaxRate, setTargetTaxRate] = useState<number>(initial.targetTaxRate || 0);
    const [targetBroker, setTargetBroker] = useState<string>(initial.targetBroker || '');
    const [targetFees, setTargetFees] = useState<TargetSellFees | null>(initial.targetFees || null);
    const [targetCustomMeta, setTargetCustomMeta] = useState<CustomTransferMeta | null>(initial.targetCustomMeta || null);

    // Inline Orderbook panel state for Zielkurs mode (Buy & Sell simultaneously)
    const [showOrderBookForm, setShowOrderBookForm] = useState(false);
    const [orderBookChoice, setOrderBookChoice] = useState<'both' | 'buy' | 'sell'>('both');
    const [orderBookValidUntil, setOrderBookValidUntil] = useState<string>(() => formatDateOffset(29));
    const [orderBookSavedLabel, setOrderBookSavedLabel] = useState<string | null>(null);

    // Dividend projection toggle & horizon
    const [includeDividend, setIncludeDividend] = useState<boolean>(Boolean(initial.includeDividend));
    const [dividendHorizon, setDividendHorizon] = useState<DividendHorizon>(
        initial.dividendHorizon && VALID_HORIZONS.includes(initial.dividendHorizon)
            ? initial.dividendHorizon
            : '1'
    );

    // Live transfer directly from Aktien-Kauf Rechner next door
    useEffect(() => {
        if (!transferredTargetBuy) return;
        const t = transferredTargetBuy.payload;
        if (!t || !(t.shares > 0) || !(t.buyPrice > 0)) return;
        const hasDiv = Number.isFinite(t.dividendPerShare) && t.dividendPerShare > 0 && t.distributionPolicy !== 'accumulating';
        setMode('target');
        setSelectedPositionId(t.positionId || '');
        setSelectedWatchStockId(t.positionId ? '' : (t.stockId || ''));
        setTargetShares(String(Number(t.shares.toFixed(4))));
        setTargetBuyPrice(String(Number(t.buyPrice.toFixed(4))));
        setTargetCurrency(t.currency || 'CHF');
        setTargetDividendPerShare(hasDiv ? t.dividendPerShare : 0);
        setTargetTaxRate(Number.isFinite(t.taxRate) ? t.taxRate : 0);
        setTargetBroker(t.broker || '');
        setTargetFees(t.fees || null);
        setTargetCustomMeta(!t.positionId && !t.stockId && (t.name || t.symbol)
            ? {
                name: t.name,
                symbol: t.symbol,
                isin: t.isin,
                rawCurrency: t.rawCurrency || t.currency || 'CHF',
                type: t.type || 'stock',
                distributionPolicy: t.distributionPolicy || 'distributing',
                frequency: t.frequency
            }
            : null);
        setIncludeDividend(hasDiv);
        if (!['1', '2', '3', '5'].includes(dividendHorizon)) {
            setDividendHorizon('1');
        }
        if (!targetReturnPct) {
            setTargetReturnPct('25');
        }
        setShowOrderBookForm(false);
    }, [transferredTargetBuy]);

    // Live 2-way sync from Aktien-Kauf Rechner when both cards show the same stock in Zielkurs mode
    useEffect(() => {
        if (!syncFromShare || mode !== 'target') return;
        const currentStockId = selectedEntry?.stock.id || selectedWatchStock?.id || '';
        if (!currentStockId || currentStockId !== syncFromShare.stockId) return;
        if (syncFromShare.price !== undefined && Number.isFinite(syncFromShare.price) && syncFromShare.price > 0) {
            setTargetBuyPrice(formatPriceInput(syncFromShare.price));
        }
        if (syncFromShare.shares !== undefined && Number.isFinite(syncFromShare.shares) && syncFromShare.shares > 0) {
            setTargetShares(String(Number(syncFromShare.shares.toFixed(5))));
        }
    }, [syncFromShare?.key]);

    const emitSyncToShare = (nextSharesRaw: string, nextPriceRaw: string) => {
        if (!onSyncToShare) return;
        const currentStockId = selectedEntry?.stock.id || selectedWatchStock?.id || '';
        if (!currentStockId) return;
        const sh = parseFloat(nextSharesRaw);
        const pr = parseFloat(nextPriceRaw);
        onSyncToShare({
            stockId: currentStockId,
            shares: Number.isFinite(sh) && sh > 0 ? sh : undefined,
            price: Number.isFinite(pr) && pr > 0 ? pr : undefined,
            currency: activeTargetCurrency
        });
    };

    useEffect(() => {
        try {
            const payload: SavedGainState = {
                mode,
                selectedPositionId,
                selectedWatchStockId,
                oldRate,
                newRate,
                amount,
                percentage,
                includeDividend,
                dividendHorizon,
                targetShares,
                targetBuyPrice,
                targetReturnPct,
                targetCurrency,
                targetDividendPerShare,
                targetTaxRate,
                targetBroker,
                targetFees,
                targetCustomMeta
            };
            localStorage.setItem(GAIN_CALC_STORAGE_KEY, JSON.stringify(payload));
        } catch {}
    }, [
        mode,
        selectedPositionId,
        selectedWatchStockId,
        oldRate,
        newRate,
        amount,
        percentage,
        includeDividend,
        dividendHorizon,
        targetShares,
        targetBuyPrice,
        targetReturnPct,
        targetCurrency,
        targetDividendPerShare,
        targetTaxRate,
        targetBroker,
        targetFees,
        targetCustomMeta
    ]);

    const ownedOptions = useMemo(() => {
        return positions
            .filter(p => p.shares > 0)
            .map(position => {
                const stock = stocks.find(s => s.id === position.stockId);
                return stock ? { position, stock } : null;
            })
            .filter((item): item is NonNullable<typeof item> => item !== null)
            .sort((a, b) => a.stock.name.localeCompare(b.stock.name, 'de'));
    }, [positions, stocks]);

    const selectedEntry = useMemo(
        () => ownedOptions.find(o => o.position.id === selectedPositionId) || null,
        [ownedOptions, selectedPositionId]
    );

    const selectedWatchStock = useMemo(
        () => (selectedWatchStockId ? stocks.find(s => s.id === selectedWatchStockId) || null : null),
        [stocks, selectedWatchStockId]
    );

    const selectedCurrency = selectedEntry
        ? (selectedEntry.stock.currency === 'GBp' ? 'GBP' : selectedEntry.stock.currency)
        : selectedWatchStock
            ? (selectedWatchStock.currency === 'GBp' ? 'GBP' : selectedWatchStock.currency)
            : targetCurrency || '';
    const activeTargetCurrency = selectedCurrency || 'CHF';
    const selectedCurrentPrice = selectedEntry
        ? normalizeStockPrice(selectedEntry.stock.currentPrice, selectedEntry.stock.currency)
        : selectedWatchStock
            ? normalizeStockPrice(selectedWatchStock.currentPrice, selectedWatchStock.currency)
            : 0;
    const selectedSellLimit = selectedEntry?.stock.sellLimit && selectedEntry.stock.sellLimit > 0
        ? normalizeStockPrice(selectedEntry.stock.sellLimit, selectedEntry.stock.currency)
        : null;

    const getAnnualDivPerShareForStock = (stock: {
        currency: string;
        currentPrice: number;
        distributionPolicy?: string;
        dividendAmount?: number;
        dividendFrequency?: string;
        dividendCurrency?: string;
        dividendYield?: number;
    }): number => {
        if (stock.distributionPolicy === 'accumulating') return 0;
        const curPrice = normalizeStockPrice(stock.currentPrice, stock.currency);
        if (stock.dividendAmount && stock.dividendAmount > 0) {
            const factor = getFrequencyFactor(stock.dividendFrequency);
            const annualPerShare = stock.dividendAmount * factor;
            const normalizedPerShare = (stock.currency === 'GBp' && !stock.dividendCurrency)
                ? annualPerShare / 100
                : annualPerShare;
            return convertBetweenCurrencies(
                normalizedPerShare,
                stock.dividendCurrency || stock.currency,
                stock.currency,
                rates
            );
        }
        if (stock.dividendYield && stock.dividendYield > 0 && curPrice > 0) {
            return curPrice * (stock.dividendYield / 100);
        }
        return 0;
    };

    // Annual gross dividend of selected position in selectedCurrency
    const annualDividendTotal = useMemo(() => {
        if (!selectedEntry) return 0;
        const { position, stock } = selectedEntry;
        return getAnnualDivPerShareForStock(stock) * position.shares;
    }, [selectedEntry, rates]);

    // Weighted holding duration in years (if purchase date(s) exist)
    const holdingYears = useMemo(() => {
        if (!selectedEntry) return null;
        const { position } = selectedEntry;
        const nowMs = Date.now();
        const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

        if (position.purchases && position.purchases.length > 0) {
            let weightedSum = 0;
            let totalShares = 0;
            position.purchases.forEach(p => {
                if (!p.date || !(p.shares > 0)) return;
                const ts = new Date(p.date).getTime();
                if (!Number.isFinite(ts)) return;
                const yrs = Math.max(0, (nowMs - ts) / MS_PER_YEAR);
                weightedSum += yrs * p.shares;
                totalShares += p.shares;
            });
            if (totalShares > 0) {
                return weightedSum / totalShares;
            }
        }

        if (position.buyDate) {
            const ts = new Date(position.buyDate).getTime();
            if (Number.isFinite(ts)) {
                return Math.max(0, (nowMs - ts) / MS_PER_YEAR);
            }
        }

        return null;
    }, [selectedEntry]);

    // Effective fees for Zielkurs mode: transferred Kauf / Verkauf fees or current simulator fees
    const effectiveTargetFees: TargetSellFees = useMemo(() => {
        if (targetFees) return targetFees;
        const activeAsset = selectedEntry?.stock || selectedWatchStock || targetCustomMeta;
        const baseFees = simulatorState.fees;
        return {
            courtagePercent: baseFees.courtagePercent,
            courtageMin: baseFees.courtageMin,
            stampDutyPercent: activeAsset ? getStampDutyPercentForAsset(activeAsset) : baseFees.stampDutyPercent,
            exchangeFee: baseFees.exchangeFee,
            fxMarkupPercent: baseFees.fxMarkupPercent || 0,
            feeCurrency: baseFees.feeCurrency || 'CHF'
        };
    }, [targetFees, selectedEntry, selectedWatchStock, targetCustomMeta, simulatorState.fees]);

    const effectiveTargetDivPerShare = useMemo(() => {
        if (targetDividendPerShare > 0) return targetDividendPerShare;
        const stock = selectedEntry?.stock || selectedWatchStock;
        return stock ? getAnnualDivPerShareForStock(stock) : 0;
    }, [targetDividendPerShare, selectedEntry, selectedWatchStock, rates]);

    const effectiveTargetTaxRate = useMemo(() => {
        if (targetFees && targetTaxRate > 0) return targetTaxRate;
        const stock = selectedEntry?.stock || selectedWatchStock;
        if (stock) return getWithholdingTaxRate(stock);
        return targetTaxRate || 0;
    }, [targetFees, targetTaxRate, selectedEntry, selectedWatchStock]);

    const targetSharesNum = parseFloat(targetShares);
    const targetBuyPriceNum = parseFloat(targetBuyPrice);
    const targetReturnPctNum = parseFloat(targetReturnPct);

    const targetAnnualDivCHFGross = useMemo(() => {
        if (!(targetSharesNum > 0) || !(effectiveTargetDivPerShare > 0)) return 0;
        const divNative = targetSharesNum * effectiveTargetDivPerShare;
        return activeTargetCurrency === 'CHF' ? divNative : convertToCHF(divNative, activeTargetCurrency, rates);
    }, [targetSharesNum, effectiveTargetDivPerShare, activeTargetCurrency, rates]);

    const targetAnnualDivCHFNet = useMemo(
        () => targetAnnualDivCHFGross * (1 - Math.max(0, effectiveTargetTaxRate) / 100),
        [targetAnnualDivCHFGross, effectiveTargetTaxRate]
    );

    const hasHoldingYears = holdingYears !== null && holdingYears >= 0.05;
    const hasDividend = mode === 'target'
        ? effectiveTargetDivPerShare > 0
        : (selectedEntry !== null && annualDividendTotal > 0);
    const activeDividendMode = includeDividend && hasDividend;

    const effectiveHorizon: DividendHorizon = mode === 'target'
        ? (['1', '2', '3', '5'].includes(dividendHorizon) ? dividendHorizon : '1')
        : (dividendHorizon === 'sinceBuy' && !hasHoldingYears ? '1' : dividendHorizon);

    const effectiveDividendYears = useMemo(() => {
        if (effectiveHorizon === 'sinceBuy') {
            return holdingYears ?? 1;
        }
        return Number(effectiveHorizon) || 1;
    }, [effectiveHorizon, holdingYears]);

    const horizonShortLabel = useMemo(() => {
        if (effectiveHorizon === 'sinceBuy') {
            return `Seit Kauf · ${(holdingYears ?? 0).toFixed(1)} J`;
        }
        return `${effectiveHorizon} J`;
    }, [effectiveHorizon, holdingYears]);

    const horizonOptions = useMemo(() => {
        if (mode === 'target') return TARGET_HORIZONS;
        const items: { id: DividendHorizon; label: string; title: string }[] = [];
        if (hasHoldingYears && holdingYears !== null) {
            items.push({
                id: 'sinceBuy',
                label: 'Kauf',
                title: `Seit Kauf · ca. ${holdingYears.toFixed(1)} Jahre`
            });
        }
        items.push({ id: '1', label: '1J', title: '1 Jahr Dividende' });
        if (!hasHoldingYears) {
            items.push({ id: '2', label: '2J', title: '2 Jahre Dividenden hochrechnen' });
        }
        items.push({ id: '3', label: '3J', title: '3 Jahre Dividenden hochrechnen' });
        items.push({ id: '5', label: '5J', title: '5 Jahre Dividenden hochrechnen' });
        items.push({ id: '10', label: '10J', title: '10 Jahre Dividenden hochrechnen' });
        return items;
    }, [mode, hasHoldingYears, holdingYears]);

    const projectedDividend = activeDividendMode
        ? annualDividendTotal * effectiveDividendYears
        : 0;

    const targetSolution = useMemo(() => {
        if (mode !== 'target') return null;
        return solveTargetSellPrice({
            shares: targetSharesNum,
            buyPrice: targetBuyPriceNum,
            currency: activeTargetCurrency,
            rates,
            fees: effectiveTargetFees,
            targetReturnPct: targetReturnPctNum,
            annualDividendCHFNet: targetAnnualDivCHFNet,
            annualDividendCHFGross: targetAnnualDivCHFGross,
            includeDividend: activeDividendMode,
            dividendYears: effectiveDividendYears
        });
    }, [
        mode,
        targetSharesNum,
        targetBuyPriceNum,
        activeTargetCurrency,
        rates,
        effectiveTargetFees,
        targetReturnPctNum,
        targetAnnualDivCHFNet,
        targetAnnualDivCHFGross,
        activeDividendMode,
        effectiveDividendYears
    ]);

    const handleSelectPosition = (posId: string) => {
        setSelectedPositionId(posId);
        setSelectedWatchStockId('');
        setTargetCustomMeta(null);
        setTargetFees(null);
        if (!posId) {
            setTargetDividendPerShare(0);
            setTargetTaxRate(0);
            setTargetCurrency('');
            return;
        }
        const entry = ownedOptions.find(o => o.position.id === posId);
        if (!entry) return;
        const buyPrice = normalizeStockPrice(entry.position.buyPriceAvg, entry.stock.currency);
        const curPrice = normalizeStockPrice(entry.stock.currentPrice, entry.stock.currency);
        const costBasis = entry.position.shares * buyPrice;
        const pctSinceBuy = buyPrice > 0 ? ((curPrice - buyPrice) / buyPrice) * 100 : 0;
        const divPerShare = getAnnualDivPerShareForStock(entry.stock);
        const normCur = entry.stock.currency === 'GBp' ? 'GBP' : entry.stock.currency;
        setOldRate(formatPriceInput(buyPrice));
        setNewRate(formatPriceInput(curPrice));
        setAmount(costBasis.toFixed(2));
        setPercentage(pctSinceBuy.toFixed(2));
        setTargetShares(String(entry.position.shares));
        setTargetBuyPrice(formatPriceInput(buyPrice));
        setTargetCurrency(normCur);
        setTargetDividendPerShare(divPerShare);
        setTargetTaxRate(getWithholdingTaxRate(entry.stock));
        if (mode === 'target') {
            setIncludeDividend(divPerShare > 0);
        }
    };

    const handleSelectEntry = (value: string) => {
        if (value.startsWith('stock:')) {
            const stock = stocks.find(s => s.id === value.slice(6));
            setSelectedPositionId('');
            setSelectedWatchStockId(stock ? stock.id : '');
            setTargetCustomMeta(null);
            setTargetFees(null);
            if (!stock) {
                setTargetDividendPerShare(0);
                setTargetTaxRate(0);
                setTargetCurrency('');
                return;
            }
            const curPrice = normalizeStockPrice(stock.currentPrice, stock.currency);
            const divPerShare = getAnnualDivPerShareForStock(stock);
            const normCur = stock.currency === 'GBp' ? 'GBP' : stock.currency;
            setOldRate('');
            setNewRate(formatPriceInput(curPrice));
            setAmount('');
            setPercentage('');
            setTargetBuyPrice(formatPriceInput(curPrice));
            setTargetShares('1');
            setTargetCurrency(normCur);
            setTargetDividendPerShare(divPerShare);
            setTargetTaxRate(getWithholdingTaxRate(stock));
            if (mode === 'target') {
                setIncludeDividend(divPerShare > 0);
            }
            return;
        }
        handleSelectPosition(value);
    };

    const handleSwitchMode = (nextMode: CalculatorMode) => {
        setMode(nextMode);
        if (nextMode === 'target') {
            const stock = selectedEntry?.stock || selectedWatchStock;
            if (stock) {
                const divPerShare = getAnnualDivPerShareForStock(stock);
                if (!targetShares) {
                    setTargetShares(selectedEntry ? String(selectedEntry.position.shares) : '1');
                }
                if (!targetBuyPrice) {
                    const fallbackPrice = selectedEntry
                        ? normalizeStockPrice(selectedEntry.position.buyPriceAvg, selectedEntry.stock.currency)
                        : normalizeStockPrice(stock.currentPrice, stock.currency);
                    if (fallbackPrice > 0) setTargetBuyPrice(formatPriceInput(fallbackPrice));
                }
                if (divPerShare > 0 && targetDividendPerShare === 0) {
                    setTargetDividendPerShare(divPerShare);
                    setTargetTaxRate(getWithholdingTaxRate(stock));
                    setIncludeDividend(true);
                }
            }
            if (!targetReturnPct) setTargetReturnPct('25');
        }
    };

    const isAtSellLimit = selectedSellLimit !== null && Math.abs(parseFloat(newRate) - selectedSellLimit) < 0.0001;

    const handleToggleSellLimit = () => {
        if (!selectedEntry || selectedSellLimit === null) return;
        if (isAtSellLimit) {
            setNewRate(formatPriceInput(selectedCurrentPrice));
        } else {
            setNewRate(formatPriceInput(selectedSellLimit));
        }
    };

    const hasAnyValue =
        selectedPositionId !== '' ||
        selectedWatchStockId !== '' ||
        targetCustomMeta !== null ||
        (mode === 'rate' && (oldRate !== '' || newRate !== '')) ||
        (mode === 'value' && (amount !== '' || percentage !== '')) ||
        (mode === 'target' && (targetShares !== '' || targetBuyPrice !== '' || targetReturnPct !== ''));

    const handleClear = () => {
        setSelectedPositionId('');
        setSelectedWatchStockId('');
        setTargetCustomMeta(null);
        setTargetFees(null);
        setTargetDividendPerShare(0);
        setTargetTaxRate(0);
        setTargetCurrency('');
        setIncludeDividend(false);
        setDividendHorizon('1');
        if (mode === 'rate') {
            setOldRate('');
            setNewRate('');
        } else if (mode === 'value') {
            setAmount('');
            setPercentage('');
        } else {
            setTargetShares('');
            setTargetBuyPrice('');
            setTargetReturnPct('25');
        }
    };

    // Calculations
    let result: React.ReactNode = null;

    const formatNumber = (val: number) =>
        val.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const oldRateNum = parseFloat(oldRate);
    const newRateNum = parseFloat(newRate);
    const amountNum = parseFloat(amount);
    const percentageNum = parseFloat(percentage);

    if (mode === 'rate') {
        if (!isNaN(oldRateNum) && !isNaN(newRateNum) && oldRateNum !== 0) {
            const percentageChange = ((newRateNum - oldRateNum) / oldRateNum) * 100;
            const positionGain = selectedEntry
                ? (newRateNum - oldRateNum) * selectedEntry.position.shares
                : null;

            if (activeDividendMode && selectedEntry && positionGain !== null) {
                const costBase = oldRateNum * selectedEntry.position.shares;
                const divPct = costBase > 0 ? (projectedDividend / costBase) * 100 : 0;
                const totalPct = percentageChange + divPct;
                const totalGain = positionGain + projectedDividend;
                const isTotalPositive = totalPct >= 0;

                result = (
                    <div className="text-center w-full">
                        <div>
                            <span className="text-xs font-medium text-muted-foreground mb-0.5 block">
                                Gesamtrendite · {horizonShortLabel}
                            </span>
                            <span className={cn(
                                "text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block",
                                isTotalPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                            )}>
                                {isTotalPositive ? '+' : ''}{totalPct.toFixed(2)}%
                            </span>
                            <div className="mt-1.5 mx-auto w-fit grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-[13px] leading-snug">
                                <span className="text-left text-muted-foreground">Kurs</span>
                                <span className={cn(
                                    "text-right font-mono tabular-nums font-semibold",
                                    percentageChange >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                )}>
                                    {percentageChange >= 0 ? '+' : ''}{percentageChange.toFixed(2)}%
                                </span>
                                <span className="text-left text-muted-foreground">Dividende</span>
                                <span className="text-right font-mono tabular-nums font-semibold text-green-600 dark:text-green-400">
                                    +{divPct.toFixed(2)}%
                                </span>
                            </div>
                        </div>
                        <div className="pt-1.5 mt-1.5 border-t border-border/50">
                            <span className="text-xs font-medium text-muted-foreground mb-0.5 block">
                                {totalGain >= 0 ? 'Gesamtgewinn' : 'Gesamtverlust'} · {selectedEntry.position.shares} Stk.
                            </span>
                            <span className={cn(
                                "text-base font-bold font-mono tabular-nums leading-tight block",
                                totalGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                            )}>
                                {totalGain >= 0 ? '+' : ''}{formatNumber(totalGain)} <span className="text-xs font-sans font-normal text-muted-foreground">{selectedCurrency}</span>
                            </span>
                        </div>
                    </div>
                );
            } else {
                const isPositive = percentageChange >= 0;
                result = (
                    <div className={cn("text-center w-full", positionGain !== null && "space-y-3")}>
                        <div>
                            <span className="text-xs font-medium text-muted-foreground mb-1 block">Veränderung</span>
                            <span className={cn(
                                "text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block",
                                isPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                            )}>
                                {isPositive ? '+' : ''}{percentageChange.toFixed(2)}%
                            </span>
                        </div>
                        {positionGain !== null && (
                            <div className="pt-2 border-t border-border/50">
                                <span className="text-xs font-medium text-muted-foreground mb-1 block">
                                    {positionGain >= 0 ? 'Gewinn' : 'Verlust'} · {selectedEntry?.position.shares} Stk.
                                </span>
                                <span className={cn(
                                    "text-base font-bold font-mono tabular-nums leading-tight block",
                                    positionGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                )}>
                                    {positionGain >= 0 ? '+' : ''}{formatNumber(positionGain)} <span className="text-xs font-sans font-normal text-muted-foreground">{selectedCurrency}</span>
                                </span>
                            </div>
                        )}
                    </div>
                );
            }
        }
    } else if (mode === 'value') {
        if (!isNaN(amountNum) && !isNaN(percentageNum)) {
            const gain = amountNum * (percentageNum / 100);
            const totalGain = gain + projectedDividend;
            const totalValue = amountNum + totalGain;
            const isPositive = totalGain >= 0;

            if (activeDividendMode) {
                const totalReturnPct = amountNum > 0 ? (totalGain / amountNum) * 100 : percentageNum;
                result = (
                    <div className="text-center w-full">
                        <div>
                            <span className="text-xs font-medium text-muted-foreground mb-0.5 block">
                                {isPositive ? 'Gesamtgewinn' : 'Gesamtverlust'} · {horizonShortLabel}
                            </span>
                            <span className={cn(
                                "text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block",
                                isPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                            )}>
                                {isPositive ? '+' : ''}{formatNumber(totalGain)}
                                {selectedCurrency && (
                                    <span className="text-xs font-sans font-normal text-muted-foreground ml-1">{selectedCurrency}</span>
                                )}
                            </span>
                            <div className="mt-1.5 mx-auto w-fit grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-[13px] leading-snug">
                                <span className="text-left text-muted-foreground">Kurs</span>
                                <span className={cn(
                                    "text-right font-mono tabular-nums font-semibold",
                                    gain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                )}>
                                    {gain >= 0 ? '+' : ''}{formatNumber(gain)}
                                </span>
                                <span className="text-left text-muted-foreground">Dividende</span>
                                <span className="text-right font-mono tabular-nums font-semibold text-green-600 dark:text-green-400">
                                    +{formatNumber(projectedDividend)}
                                </span>
                            </div>
                        </div>
                        <div className="pt-1.5 mt-1.5 border-t border-border/50">
                            <span className="text-xs font-medium text-muted-foreground mb-0.5 block">
                                Gesamtwert · {totalReturnPct >= 0 ? '+' : ''}{totalReturnPct.toFixed(2)}%
                            </span>
                            <span className="text-base font-bold font-mono tabular-nums leading-tight text-foreground block">
                                {formatNumber(totalValue)}
                                {selectedCurrency && (
                                    <span className="text-xs font-sans font-normal text-muted-foreground ml-1">{selectedCurrency}</span>
                                )}
                            </span>
                        </div>
                    </div>
                );
            } else {
                result = (
                    <div className="text-center space-y-3 w-full">
                        <div>
                            <span className="text-xs font-medium text-muted-foreground mb-1 block">
                                {isPositive ? 'Gewinn' : 'Verlust'}
                            </span>
                            <span className={cn(
                                "text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block",
                                isPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                            )}>
                                {isPositive ? '+' : ''}{formatNumber(gain)}
                                {selectedCurrency && (
                                    <span className="text-xs font-sans font-normal text-muted-foreground ml-1">{selectedCurrency}</span>
                                )}
                            </span>
                        </div>
                        <div className="pt-2 border-t border-border/50">
                            <span className="text-xs font-medium text-muted-foreground mb-1 block">Neuer Wert</span>
                            <span className="text-base font-bold font-mono tabular-nums leading-tight text-foreground block">
                                {formatNumber(totalValue)}
                                {selectedCurrency && (
                                    <span className="text-xs font-sans font-normal text-muted-foreground ml-1">{selectedCurrency}</span>
                                )}
                            </span>
                        </div>
                    </div>
                );
            }
        }
    } else if (mode === 'target') {
        if (targetSolution) {
            const isGainPos = targetSolution.priceGainPct >= 0;
            const isProfitPos = targetSolution.netProfitCHF >= 0;
            const showDivSplit = activeDividendMode && targetSolution.dividendsReceivedCHF > 0;
            result = (
                <div className="w-full text-center">
                    <div>
                        <span className="text-xs font-medium text-muted-foreground mb-0.5 block">
                            Ziel-Verkaufskurs
                        </span>
                        <span className={cn(
                            "text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block whitespace-nowrap",
                            isProfitPos ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                        )}>
                            {targetSolution.coveredByDividendOnly
                                ? '0.00'
                                : formatNumber(targetSolution.targetSellPrice)}
                            <span className="text-xs font-sans font-normal text-muted-foreground ml-1">{activeTargetCurrency}</span>
                        </span>
                        <span className={cn(
                            "text-xs font-mono font-semibold tabular-nums whitespace-nowrap block mt-0.5",
                            targetSolution.coveredByDividendOnly
                                ? "text-emerald-600 dark:text-emerald-400"
                                : isGainPos
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-rose-600 dark:text-rose-400"
                        )}>
                            {targetSolution.coveredByDividendOnly
                                ? 'Ziel über Dividende erreicht'
                                : `${isGainPos ? '+' : ''}${targetSolution.priceGainPct.toFixed(2)} % zum Kaufkurs`}
                        </span>
                    </div>

                    <div className="mt-2 pt-2 border-t border-slate-300 dark:border-slate-700/80 space-y-1 text-xs tabular-nums">
                        <div
                            className="flex items-center justify-between gap-2"
                            title={`Kaufvolumen ${formatNumber(targetSolution.buyVolumeCHF)} CHF + Kaufgebühren ${formatNumber(targetSolution.buyFeesCHF)} CHF`}
                        >
                            <span className="text-muted-foreground whitespace-nowrap">Investition Total</span>
                            <span className="font-mono font-semibold text-foreground whitespace-nowrap">
                                {formatNumber(targetSolution.investTotalCHF)} CHF
                            </span>
                        </div>
                        {showDivSplit && (
                            <div
                                className="flex items-center justify-between gap-2"
                                title={`Verkaufsvolumen ${formatNumber(targetSolution.sellVolumeCHF)} CHF minus Verkaufsgebühren ${formatNumber(targetSolution.sellFeesCHF)} CHF`}
                            >
                                <span className="text-muted-foreground whitespace-nowrap">Verkauf nach Geb.</span>
                                <span className="font-mono text-foreground whitespace-nowrap">
                                    {formatNumber(targetSolution.netProceedsCHF)} CHF
                                </span>
                            </div>
                        )}
                        {showDivSplit && (
                            <div
                                className="flex items-center justify-between gap-2"
                                title={effectiveTargetTaxRate > 0
                                    ? `Netto nach ${effectiveTargetTaxRate} % QSt · Brutto ${formatNumber(targetSolution.dividendsGrossCHF)} CHF`
                                    : `Dividende über ${effectiveDividendYears} Jahre`}
                            >
                                <span className="text-muted-foreground whitespace-nowrap">
                                    {effectiveTargetTaxRate > 0 ? `Div. Netto · ${effectiveDividendYears}J` : `Dividende · ${effectiveDividendYears}J`}
                                </span>
                                <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                    +{formatNumber(targetSolution.dividendsReceivedCHF)} CHF
                                </span>
                            </div>
                        )}
                        <div
                            className="flex items-center justify-between gap-2"
                            title={`Kauf ${formatNumber(targetSolution.buyFeesCHF)} CHF + Verkauf ${formatNumber(targetSolution.sellFeesCHF)} CHF`}
                        >
                            <span className="text-muted-foreground whitespace-nowrap">Gebühren Total</span>
                            <span className="font-mono font-semibold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                                -{formatNumber(targetSolution.totalFeesCHF)} CHF
                            </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1.5 mt-1 border-t border-slate-300 dark:border-slate-700/80">
                            <span className="font-semibold text-foreground whitespace-nowrap">Netto Erlös</span>
                            <span className="font-mono font-bold text-foreground whitespace-nowrap">
                                {formatNumber(targetSolution.totalEndValueCHF)} CHF
                            </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground whitespace-nowrap">Reingewinn</span>
                            <span className={cn(
                                "font-mono font-bold whitespace-nowrap",
                                isProfitPos ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                            )}>
                                {isProfitPos ? '+' : ''}{formatNumber(targetSolution.netProfitCHF)} CHF
                            </span>
                        </div>
                    </div>
                </div>
            );
        }
    }

    const simulatedSellPrice = useMemo(() => {
        if (mode === 'target') {
            return targetSolution && targetSolution.targetSellPrice > 0 ? targetSolution.targetSellPrice : null;
        }
        if (!selectedEntry) return null;
        if (mode === 'rate') {
            return !isNaN(newRateNum) && newRateNum > 0 ? newRateNum : null;
        }
        if (!isNaN(amountNum) && amountNum > 0 && !isNaN(percentageNum) && selectedEntry.position.shares > 0) {
            const targetTotal = amountNum * (1 + percentageNum / 100);
            const targetPerShare = targetTotal / selectedEntry.position.shares;
            return targetPerShare > 0 ? targetPerShare : null;
        }
        return null;
    }, [selectedEntry, mode, newRateNum, amountNum, percentageNum, targetSolution]);

    const targetAssetForSim = selectedEntry?.stock || selectedWatchStock || targetCustomMeta;
    const canSimulateSell = mode === 'target'
        ? (targetAssetForSim !== null && simulatedSellPrice !== null && simulatedSellPrice > 0 && targetSharesNum > 0)
        : (selectedEntry !== null && simulatedSellPrice !== null && simulatedSellPrice > 0);
    const canSimulateBuyTarget = mode === 'target'
        && targetAssetForSim !== null
        && targetSharesNum > 0
        && targetBuyPriceNum > 0;

    const pushTargetAssetToSimulator = (simMode: 'buy' | 'sell', targetPrice: number) => {
        if (!targetAssetForSim || !(targetSharesNum > 0) || !(targetPrice > 0)) return;
        const cleanPrice = Number(targetPrice.toFixed(2));
        const cleanBuy = targetBuyPriceNum > 0 ? Number(targetBuyPriceNum.toFixed(2)) : cleanPrice;
        const cleanSell = simulatedSellPrice && simulatedSellPrice > 0 ? Number(simulatedSellPrice.toFixed(2)) : cleanPrice;
        const stockObj = selectedEntry?.stock || selectedWatchStock;
        if (stockObj) {
            const normalizedCurrency = stockObj.currency === 'GBp' ? 'GBP' : stockObj.currency;
            const isAcc = stockObj.distributionPolicy === 'accumulating';
            const stockFreq = stockObj.dividendFrequency && stockObj.dividendFrequency !== 'none' ? stockObj.dividendFrequency : 'annually';
            const divPerShare = effectiveTargetDivPerShare > 0 ? effectiveTargetDivPerShare : getAnnualDivPerShareForStock(stockObj);
            updateSimulatorState({
                mode: simMode,
                selectedStockId: stockObj.id,
                simName: stockObj.name,
                simSymbol: stockObj.symbol,
                simIsin: stockObj.isin || '',
                simCurrency: normalizedCurrency,
                simType: stockObj.type === 'etf' ? 'etf' : 'stock',
                simDistributionPolicy: stockObj.distributionPolicy || (isAcc ? 'accumulating' : 'distributing'),
                simFrequency: isAcc ? undefined : stockFreq,
                simBroker: targetBroker || selectedEntry?.position.broker || simulatorState.simBroker || '',
                shares: targetSharesNum,
                price: cleanPrice,
                buyPrice: cleanBuy,
                sellPrice: cleanSell,
                dividend: isAcc ? 0 : divPerShare,
                fees: {
                    ...simulatorState.fees,
                    ...effectiveTargetFees
                }
            });
        } else if (targetCustomMeta) {
            const isAcc = targetCustomMeta.distributionPolicy === 'accumulating';
            updateSimulatorState({
                mode: simMode,
                selectedStockId: 'new',
                simName: targetCustomMeta.name,
                simSymbol: targetCustomMeta.symbol,
                simIsin: targetCustomMeta.isin,
                simCurrency: activeTargetCurrency,
                simType: targetCustomMeta.type,
                simDistributionPolicy: targetCustomMeta.distributionPolicy,
                simFrequency: isAcc ? undefined : targetCustomMeta.frequency,
                simBroker: targetBroker || simulatorState.simBroker || '',
                shares: targetSharesNum,
                price: cleanPrice,
                buyPrice: cleanBuy,
                sellPrice: cleanSell,
                dividend: isAcc ? 0 : effectiveTargetDivPerShare,
                fees: {
                    ...simulatorState.fees,
                    ...effectiveTargetFees
                }
            });
        }
        navigate(`/calculator?from=exchange-rates&price=${encodeURIComponent(cleanPrice.toString())}`);
    };

    const handleSaveTargetOrdersToOrderBook = () => {
        if (!targetAssetForSim || !targetSolution || !(targetSharesNum > 0) || !(targetBuyPriceNum > 0)) return;
        const stockObj = selectedEntry?.stock || selectedWatchStock;
        const stockId = stockObj ? stockObj.id : 'new';
        const stockName = stockObj ? stockObj.name : targetCustomMeta?.name || 'Auftrag';
        const stockSymbol = stockObj ? stockObj.symbol : targetCustomMeta?.symbol || 'MANUELL';
        const stockIsin = stockObj ? (stockObj.isin || '') : (targetCustomMeta?.isin || '');
        const isAcc = stockObj
            ? stockObj.distributionPolicy === 'accumulating'
            : targetCustomMeta?.distributionPolicy === 'accumulating';
        const stockFreq = stockObj
            ? (stockObj.dividendFrequency && stockObj.dividendFrequency !== 'none' ? stockObj.dividendFrequency : 'annually')
            : (targetCustomMeta?.frequency || 'annually');
        const resolvedBroker = targetBroker || selectedEntry?.position.broker || simulatorState.simBroker || '';
        const buyValidUntil = orderBookValidUntil;
        const sellValidUntil = orderBookChoice === 'both'
            ? ''
            : orderBookValidUntil;

        const buyLimit = Number(targetBuyPriceNum.toFixed(2));
        const sellLimit = Number(targetSolution.targetSellPrice.toFixed(2));
        const buyVolNative = targetSharesNum * buyLimit;
        const sellVolNative = targetSharesNum * sellLimit;
        const annualDivNative = isAcc ? 0 : targetSharesNum * effectiveTargetDivPerShare;
        const grossYield = buyLimit > 0 && !isAcc ? (effectiveTargetDivPerShare / buyLimit) * 100 : 0;
        const netYield = targetSolution.investTotalCHF > 0 && !isAcc
            ? (targetAnnualDivCHFNet / targetSolution.investTotalCHF) * 100
            : 0;

        // Add Sell first so Buy appears right on top followed by its paired Sell order
        if ((orderBookChoice === 'both' || orderBookChoice === 'sell') && sellLimit > 0) {
            addOrderBookEntry({
                validUntil: sellValidUntil,
                mode: 'sell',
                stockId,
                stockName,
                stockSymbol,
                stockIsin,
                shares: targetSharesNum,
                limitPrice: sellLimit,
                currency: activeTargetCurrency,
                volumeNative: sellVolNative,
                volumeCHF: targetSolution.sellVolumeCHF,
                totalFeesCHF: targetSolution.sellFeesCHF,
                totalInvestOrProceedsCHF: targetSolution.netProceedsCHF,
                broker: resolvedBroker || undefined,
                dividendPerShare: isAcc ? 0 : effectiveTargetDivPerShare,
                dividendFrequency: isAcc ? undefined : stockFreq,
                distributionPolicy: isAcc ? 'accumulating' : 'distributing',
                grossYield,
                netYield,
                taxRate: effectiveTargetTaxRate,
                annualDividendCHF: targetAnnualDivCHFGross,
                annualDividendNative: annualDivNative,
                feesConfig: effectiveTargetFees
            });
        }

        if (orderBookChoice === 'both' || orderBookChoice === 'buy') {
            addOrderBookEntry({
                validUntil: buyValidUntil,
                mode: 'buy',
                stockId,
                stockName,
                stockSymbol,
                stockIsin,
                shares: targetSharesNum,
                limitPrice: buyLimit,
                currency: activeTargetCurrency,
                volumeNative: buyVolNative,
                volumeCHF: targetSolution.buyVolumeCHF,
                totalFeesCHF: targetSolution.buyFeesCHF,
                totalInvestOrProceedsCHF: targetSolution.investTotalCHF,
                broker: resolvedBroker || undefined,
                dividendPerShare: isAcc ? 0 : effectiveTargetDivPerShare,
                dividendFrequency: isAcc ? undefined : stockFreq,
                distributionPolicy: isAcc ? 'accumulating' : 'distributing',
                grossYield,
                netYield,
                taxRate: effectiveTargetTaxRate,
                annualDividendCHF: targetAnnualDivCHFGross,
                annualDividendNative: annualDivNative,
                feesConfig: effectiveTargetFees
            });
        }

        setShowOrderBookForm(false);
        const savedText = orderBookChoice === 'both'
            ? 'Kauf & Verkauf gespeichert'
            : orderBookChoice === 'buy'
                ? 'Kauf gespeichert'
                : 'Verkauf gespeichert';
        setOrderBookSavedLabel(savedText);
        window.setTimeout(() => setOrderBookSavedLabel(null), 2600);
    };

    const handleSimulateSell = () => {
        if (!simulatedSellPrice || simulatedSellPrice <= 0) return;

        if (mode === 'target') {
            pushTargetAssetToSimulator('sell', simulatedSellPrice);
            return;
        }

        if (!selectedEntry) return;
        const { position, stock } = selectedEntry;
        const sellPrice = Number(simulatedSellPrice.toFixed(4));
        const normalizedCurrency = stock.currency === 'GBp' ? 'GBP' : stock.currency;
        const isAcc = stock.distributionPolicy === 'accumulating';
        let annualDiv = stock.dividendAmount || 0;
        const stockFreq = stock.dividendFrequency && stock.dividendFrequency !== 'none' ? stock.dividendFrequency : 'annually';
        if (stockFreq === 'quarterly') annualDiv *= 4;
        else if (stockFreq === 'monthly') annualDiv *= 12;
        else if (stockFreq === 'semi-annually') annualDiv *= 2;
        const normalizedDiv = stock.currency === 'GBp' ? annualDiv / 100 : annualDiv;

        updateSimulatorState({
            mode: 'sell',
            selectedStockId: stock.id,
            simName: stock.name,
            simSymbol: stock.symbol,
            simIsin: stock.isin || '',
            simCurrency: normalizedCurrency,
            simType: stock.type === 'etf' ? 'etf' : 'stock',
            simDistributionPolicy: stock.distributionPolicy || (isAcc ? 'accumulating' : 'distributing'),
            simFrequency: isAcc ? undefined : stockFreq,
            shares: position.shares,
            price: sellPrice,
            dividend: isAcc ? 0 : normalizedDiv
        });
        navigate(`/calculator?from=exchange-rates&price=${encodeURIComponent(sellPrice.toString())}`);
    };

    const pickerItems = useMemo(
        () => buildStockPickerItems({
            stocks,
            positions,
            watchlists,
            ownedValue: (_stock, position) => position.id,
            watchValue: (stock) => `stock:${stock.id}`
        }),
        [stocks, positions, watchlists]
    );

    return (
        <div className={cn("bg-card rounded-xl border border-border p-5 shadow-sm flex flex-col", className)}>
            <div className="flex flex-wrap items-center justify-between gap-2 min-h-[42px] mb-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
                        <Calculator className="size-4" />
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-base font-semibold leading-tight truncate">Gewinn Rechner</h3>
                        <p className="text-xs text-muted-foreground truncate">Währungs- & Wertentwicklung</p>
                    </div>
                </div>

                {/* Mode Switcher & Clear */}
                <div className="flex items-center gap-1.5 shrink-0">
                    <div className="inline-flex bg-muted/50 rounded-lg p-0.5 gap-0.5">
                        <button
                            type="button"
                            onClick={() => handleSwitchMode('rate')}
                            className={cn(
                                "h-7 inline-flex items-center justify-center leading-normal px-2 py-0 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer",
                                mode === 'rate'
                                    ? "bg-background text-foreground shadow-sm border border-border/70"
                                    : "text-muted-foreground hover:text-foreground border border-transparent"
                            )}
                        >
                            Kurs
                        </button>
                        <button
                            type="button"
                            onClick={() => handleSwitchMode('value')}
                            className={cn(
                                "h-7 inline-flex items-center justify-center leading-normal px-2 py-0 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer",
                                mode === 'value'
                                    ? "bg-background text-foreground shadow-sm border border-border/70"
                                    : "text-muted-foreground hover:text-foreground border border-transparent"
                            )}
                        >
                            Steigerung
                        </button>
                        <button
                            type="button"
                            onClick={() => handleSwitchMode('target')}
                            title="Nötigen Verkaufskurs für gewünschte Gesamtrendite inkl. Dividende und aller Kauf- und Verkaufsgebühren berechnen"
                            className={cn(
                                "h-7 inline-flex items-center justify-center leading-normal px-2 py-0 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer",
                                mode === 'target'
                                    ? "bg-background text-foreground shadow-sm border border-border/70"
                                    : "text-muted-foreground hover:text-foreground border border-transparent"
                            )}
                        >
                            Zielkurs
                        </button>
                    </div>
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

            {/* Optional Owned Position Quick-Select + Dividend & Target Chips */}
            <div className="flex items-center gap-1.5 h-8 mb-3 shrink-0">
                <StockPickerSelect
                    value={selectedPositionId || (selectedWatchStockId ? `stock:${selectedWatchStockId}` : '')}
                    onChange={handleSelectEntry}
                    items={pickerItems}
                    placeholder={targetCustomMeta ? `${targetCustomMeta.name} · ${targetCustomMeta.symbol}` : 'Titel laden · optional'}
                    ariaLabel="Titel laden"
                />
                {hasDividend && (
                    <button
                        type="button"
                        onClick={() => setIncludeDividend(prev => !prev)}
                        title={mode === 'target'
                            ? includeDividend
                                ? `Netto-Dividende ${formatNumber(targetAnnualDivCHFNet)} CHF pro Jahr ausblenden`
                                : `Netto-Dividende ${formatNumber(targetAnnualDivCHFNet)} CHF pro Jahr in Zielkurs einrechnen`
                            : includeDividend
                                ? `Dividenden ${formatNumber(annualDividendTotal)} ${selectedCurrency} pro Jahr Brutto wieder ausblenden`
                                : `Dividenden ${formatNumber(annualDividendTotal)} ${selectedCurrency} pro Jahr Brutto einbeziehen und hochrechnen`}
                        className={cn(
                            "h-8 inline-flex items-center justify-center leading-normal gap-1 px-2 py-0 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0",
                            includeDividend
                                ? "bg-emerald-500/15 border-emerald-500/50 text-emerald-600 dark:text-emerald-400"
                                : "bg-muted/40 hover:bg-muted border-border/70 text-muted-foreground hover:text-foreground"
                        )}
                    >
                        <Coins className="size-3.5 shrink-0" />
                        <span>Dividende</span>
                    </button>
                )}
                {selectedSellLimit !== null && mode === 'rate' && (
                    <button
                        type="button"
                        onClick={handleToggleSellLimit}
                        title={isAtSellLimit
                            ? `Aktuellen Kurs ${formatPriceInput(selectedCurrentPrice)} ${selectedCurrency} laden`
                            : `Verkaufslimit ${formatPriceInput(selectedSellLimit)} ${selectedCurrency} laden`}
                        className={cn(
                            "h-8 inline-flex items-center justify-center leading-none px-2 py-0 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0",
                            isAtSellLimit
                                ? "bg-amber-500/15 border-amber-500/50 text-amber-600 dark:text-amber-400"
                                : "bg-muted/40 hover:bg-muted border-border/70 text-muted-foreground hover:text-foreground"
                        )}
                    >
                        Ziel
                    </button>
                )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-stretch">

                {/* Inputs Container */}
                <div className="space-y-3">
                    {mode === 'rate' ? (
                        <>
                            <div className="bg-muted/30 rounded-xl p-3 border border-border/50">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-muted-foreground truncate">
                                        {selectedCurrency ? `Kaufkurs · ${selectedCurrency}` : 'Kaufkurs'}
                                    </label>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={oldRate}
                                        onChange={(e) => setOldRate(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="0.00"
                                        className="w-full h-10 pl-3 pr-8 py-0 text-base font-bold font-mono tabular-nums rounded-lg bg-background text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {oldRate !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setOldRate('')}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Kaufkurs leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="bg-muted/30 rounded-xl p-3 border border-border/50">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-muted-foreground truncate">
                                        {selectedCurrency ? `Aktueller Kurs · ${selectedCurrency}` : 'Aktueller Kurs'}
                                    </label>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={newRate}
                                        onChange={(e) => setNewRate(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="0.00"
                                        className="w-full h-10 pl-3 pr-8 py-0 text-base font-bold font-mono tabular-nums rounded-lg bg-background text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {newRate !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setNewRate('')}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Aktueller Kurs leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </>
                    ) : mode === 'value' ? (
                        <>
                            <div className="bg-muted/30 rounded-xl p-3 border border-border/50">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-muted-foreground truncate">
                                        {selectedEntry ? `Einstandswert · ${selectedCurrency}` : 'Betrag'}
                                    </label>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={amount}
                                        onChange={(e) => setAmount(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="z.B. 100"
                                        className="w-full h-10 pl-3 pr-8 py-0 text-base font-bold font-mono tabular-nums rounded-lg bg-background text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {amount !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setAmount('')}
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
                                    <label className="text-xs leading-5 font-medium text-muted-foreground truncate">Wertsteigerung %</label>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={percentage}
                                        onChange={(e) => setPercentage(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="z.B. 25"
                                        className="w-full h-10 pl-3 pr-8 py-0 text-base font-bold font-mono tabular-nums rounded-lg bg-background text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {percentage !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setPercentage('')}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Wertsteigerung leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80">
                                <div className="grid grid-cols-2 gap-2">
                                    <div>
                                        <div className="h-5 mb-1 flex items-center">
                                            <label className="text-xs leading-5 font-medium text-muted-foreground whitespace-nowrap">
                                                Stück
                                            </label>
                                        </div>
                                        <input
                                            type="number"
                                            inputMode="decimal"
                                            value={targetShares}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                setTargetShares(val);
                                                emitSyncToShare(val, targetBuyPrice);
                                            }}
                                            onKeyDown={preventArrowStep}
                                            placeholder="100"
                                            className="w-full h-9 px-2.5 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                        />
                                    </div>
                                    <div>
                                        <div className="h-5 mb-1 flex items-center">
                                            <label className="text-xs leading-5 font-medium text-muted-foreground whitespace-nowrap">
                                                Kaufkurs · {activeTargetCurrency}
                                            </label>
                                        </div>
                                        <input
                                            type="number"
                                            inputMode="decimal"
                                            value={targetBuyPrice}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                setTargetBuyPrice(val);
                                                emitSyncToShare(targetShares, val);
                                            }}
                                            onKeyDown={preventArrowStep}
                                            placeholder="0.00"
                                            className="w-full h-9 px-2.5 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                        />
                                    </div>
                                </div>
                                <div className="mt-2 pt-2 border-t border-slate-300/70 dark:border-slate-700/70 flex items-center justify-between gap-2 text-xs tabular-nums">
                                    <span className="text-muted-foreground whitespace-nowrap">Kauf-Volumen</span>
                                    <span className="font-mono font-semibold text-foreground whitespace-nowrap">
                                        {targetSharesNum > 0 && targetBuyPriceNum > 0
                                            ? `${formatNumber(targetSharesNum * targetBuyPriceNum)} ${activeTargetCurrency}`
                                            : '—'}
                                    </span>
                                </div>
                            </div>

                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80">
                                <div className="h-6 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs font-medium text-muted-foreground whitespace-nowrap">
                                        Zielrendite %
                                    </label>
                                    <div className="inline-flex items-center gap-1 shrink-0">
                                        {TARGET_RETURN_PRESETS.map(preset => {
                                            const isSelected = targetReturnPct === preset;
                                            return (
                                                <button
                                                    key={preset}
                                                    type="button"
                                                    onClick={() => setTargetReturnPct(preset)}
                                                    className={cn(
                                                        "h-6 px-1.5 py-0 rounded border text-xs font-mono font-semibold inline-flex items-center justify-center leading-normal whitespace-nowrap transition-colors cursor-pointer",
                                                        isSelected
                                                            ? "bg-primary/15 border-primary/50 text-primary"
                                                            : "bg-background/70 hover:bg-muted border-slate-300 dark:border-slate-700/80 text-muted-foreground hover:text-foreground"
                                                    )}
                                                >
                                                    {preset}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={targetReturnPct}
                                        onChange={(e) => setTargetReturnPct(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="z.B. 25"
                                        className="w-full h-9 pl-3 pr-8 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {targetReturnPct !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setTargetReturnPct('')}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Zielrendite leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                                <div
                                    className="mt-2 pt-2 border-t border-slate-300/70 dark:border-slate-700/70 flex items-center justify-between gap-2 text-xs tabular-nums"
                                    title={`Courtage ${effectiveTargetFees.courtagePercent} % · Min. ${effectiveTargetFees.courtageMin} ${effectiveTargetFees.feeCurrency === 'NATIVE' ? activeTargetCurrency : 'CHF'} · Stempel ${effectiveTargetFees.stampDutyPercent} % · Börse ${effectiveTargetFees.exchangeFee} · FX-Marge ${effectiveTargetFees.fxMarkupPercent || 0} %`}
                                >
                                    <span className="text-muted-foreground whitespace-nowrap">Gebühren</span>
                                    <span className="font-mono text-muted-foreground whitespace-nowrap">
                                        {effectiveTargetFees.courtagePercent > 0
                                            ? `Min. ${effectiveTargetFees.courtageMin} ${effectiveTargetFees.feeCurrency === 'NATIVE' ? activeTargetCurrency : 'CHF'} · ${effectiveTargetFees.stampDutyPercent} %`
                                            : `Fix ${effectiveTargetFees.courtageMin} ${effectiveTargetFees.feeCurrency === 'NATIVE' ? activeTargetCurrency : 'CHF'} · ${effectiveTargetFees.stampDutyPercent} %`}
                                    </span>
                                </div>
                            </div>
                        </>
                    )}
                </div>

                {/* Result Display */}
                <div className={cn(
                    "flex flex-col items-center justify-center bg-muted/10 rounded-xl h-full border border-slate-300 dark:border-slate-700/80",
                    activeDividendMode || mode === 'target' ? "p-3" : "p-4"
                )}>
                    {activeDividendMode && (
                        <div className="inline-flex items-center bg-muted/60 rounded-lg p-0.5 gap-0.5 mb-1.5">
                            {horizonOptions.map(opt => (
                                <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => setDividendHorizon(opt.id)}
                                    title={opt.title}
                                    className={cn(
                                        "h-6 inline-flex items-center justify-center leading-normal px-2 py-0 text-xs font-semibold rounded-md transition-all whitespace-nowrap cursor-pointer",
                                        effectiveHorizon === opt.id
                                            ? "bg-background text-emerald-600 dark:text-emerald-400 shadow-xs border border-emerald-500/40"
                                            : "text-muted-foreground hover:text-foreground border border-transparent"
                                    )}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    )}
                    {result ? result : (
                        <>
                            <span className="text-xs font-medium text-muted-foreground mb-2">Ergebnis</span>
                            <span className="text-2xl font-bold text-muted-foreground">-</span>
                        </>
                    )}
                </div>
            </div>

            {/* Footer Action: Sell Simulation & Direct Dual Orderbook */}
            <div className="mt-auto pt-4 space-y-2">
                {mode === 'target' && showOrderBookForm && targetSolution && targetAssetForSim && (
                    <div className="rounded-xl border border-blue-500/40 bg-blue-500/5 p-3 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-foreground whitespace-nowrap">Ins Auftragsbuch</span>
                            <div className="inline-flex bg-muted/70 rounded-lg p-0.5 gap-0.5 border border-slate-300 dark:border-slate-700/80">
                                {([
                                    { id: 'both', label: 'Kauf & Verkauf' },
                                    { id: 'buy', label: 'Nur Kauf' },
                                    { id: 'sell', label: 'Nur Verkauf' }
                                ] as const).map(opt => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        onClick={() => setOrderBookChoice(opt.id)}
                                        className={cn(
                                            "h-6 px-2 py-0 inline-flex items-center justify-center leading-normal text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap",
                                            orderBookChoice === opt.id
                                                ? "bg-background text-blue-600 dark:text-blue-400 shadow-xs border border-blue-500/40"
                                                : "text-muted-foreground hover:text-foreground border border-transparent"
                                        )}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="space-y-1 rounded-lg bg-background/60 border border-slate-300/70 dark:border-slate-700/70 px-2.5 py-2 tabular-nums">
                            {(orderBookChoice === 'both' || orderBookChoice === 'buy') && (
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold whitespace-nowrap">
                                        Kauf · {targetSharesNum} Stk. zu {formatNumber(targetBuyPriceNum)} {activeTargetCurrency}
                                    </span>
                                    <span className="font-mono font-semibold text-foreground whitespace-nowrap">
                                        {formatNumber(targetSolution.investTotalCHF)} CHF
                                    </span>
                                </div>
                            )}
                            {(orderBookChoice === 'both' || orderBookChoice === 'sell') && (
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-rose-600 dark:text-rose-400 font-semibold whitespace-nowrap">
                                        Verkauf · {targetSharesNum} Stk. zu {formatNumber(targetSolution.targetSellPrice)} {activeTargetCurrency}
                                    </span>
                                    <span className="font-mono font-semibold text-foreground whitespace-nowrap">
                                        {formatNumber(targetSolution.netProceedsCHF)} CHF
                                    </span>
                                </div>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                            <label className="text-xs text-muted-foreground shrink-0">
                                {orderBookChoice === 'both' ? 'Kauf gültig bis' : 'Gültig bis'}
                            </label>
                            <input
                                type="date"
                                value={orderBookValidUntil}
                                onChange={(e) => setOrderBookValidUntil(e.target.value)}
                                className="h-7 px-2 text-xs font-mono tabular-nums rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20"
                            />
                            <div className="flex items-center gap-1 flex-wrap">
                                {[
                                    { label: '+7 T.', val: formatDateOffset(7) },
                                    { label: '+14 T.', val: formatDateOffset(14) },
                                    { label: '+29 T.', val: formatDateOffset(29) },
                                    { label: 'Unbefristet', val: '' }
                                ].map(preset => {
                                    const isActive = preset.val === '' && orderBookValidUntil === '';
                                    return (
                                        <button
                                            key={preset.label}
                                            type="button"
                                            onClick={() => setOrderBookValidUntil(preset.val)}
                                            className={cn(
                                                "h-7 px-2 py-0 inline-flex items-center justify-center leading-normal text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap",
                                                isActive
                                                    ? "border-blue-500/60 bg-blue-500/15 text-blue-600 dark:text-blue-400 font-semibold"
                                                    : "border-slate-300 dark:border-slate-700/80 bg-background hover:bg-muted text-muted-foreground hover:text-foreground"
                                            )}
                                        >
                                            {preset.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                        {orderBookChoice === 'both' && (
                            <div className="text-xs text-muted-foreground">
                                Verkauf läuft automatisch <strong className="text-foreground">unbefristet bis Limite</strong> · im Auftragsbuch jederzeit änderbar.
                            </div>
                        )}

                        <div className="flex items-center justify-end gap-1.5 pt-0.5">
                            <button
                                type="button"
                                onClick={() => setShowOrderBookForm(false)}
                                className="h-7 px-2.5 py-0 inline-flex items-center justify-center leading-normal text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700/80 bg-background hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer whitespace-nowrap"
                            >
                                Abbrechen
                            </button>
                            <button
                                type="button"
                                onClick={handleSaveTargetOrdersToOrderBook}
                                className="h-7 px-3 py-0 inline-flex items-center justify-center leading-normal gap-1 text-xs font-semibold rounded-lg border border-blue-500/60 bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer whitespace-nowrap"
                            >
                                <Check className="size-3.5 shrink-0" />
                                <span>Speichern</span>
                            </button>
                        </div>
                    </div>
                )}

                {mode === 'target' ? (
                    <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
                        <button
                            type="button"
                            disabled={!canSimulateBuyTarget}
                            onClick={() => pushTargetAssetToSimulator('buy', targetBuyPriceNum)}
                            title={canSimulateBuyTarget && targetAssetForSim
                                ? `Zurück zu Kauf / Verkauf im Kauf-Modus mit ${targetSharesNum} Stk. ${targetAssetForSim.symbol} zu ${formatNumber(targetBuyPriceNum)} ${activeTargetCurrency}`
                                : 'Titel, Stückzahl und Kaufkurs eingeben'}
                            className={cn(
                                "h-9 px-2.5 py-0 sm:flex-1 inline-flex items-center justify-center leading-normal gap-1 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                                canSimulateBuyTarget
                                    ? "border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 cursor-pointer active:scale-[0.99]"
                                    : "border-slate-300/60 dark:border-slate-700/60 bg-muted/20 text-muted-foreground/50 cursor-not-allowed"
                            )}
                        >
                            <ArrowLeft className="size-3.5 shrink-0" />
                            <span>Kauf-Sim.</span>
                        </button>

                        <button
                            type="button"
                            disabled={!canSimulateSell}
                            onClick={handleSimulateSell}
                            title={canSimulateSell && simulatedSellPrice && targetAssetForSim
                                ? `Verkauf von ${targetSharesNum} Stk. ${targetAssetForSim.symbol} zu ${formatNumber(simulatedSellPrice)} ${activeTargetCurrency} in Kauf / Verkauf prüfen`
                                : 'Titel, Stückzahl, Kaufkurs und Zielrendite eingeben'}
                            className={cn(
                                "h-9 px-2.5 py-0 sm:flex-1 inline-flex items-center justify-center leading-normal gap-1 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                                canSimulateSell
                                    ? "border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 cursor-pointer active:scale-[0.99]"
                                    : "border-slate-300/60 dark:border-slate-700/60 bg-muted/20 text-muted-foreground/50 cursor-not-allowed"
                            )}
                        >
                            <span>Verkauf-Sim.</span>
                            <ArrowRight className="size-3.5 shrink-0" />
                        </button>

                        <button
                            type="button"
                            disabled={!canSimulateSell}
                            onClick={() => setShowOrderBookForm(prev => !prev)}
                            title={canSimulateSell
                                ? 'Kauf- und Verkaufsauftrag gleichzeitig oder einzeln direkt ins Auftragsbuch eintragen'
                                : 'Titel, Stückzahl, Kaufkurs und Zielrendite eingeben'}
                            className={cn(
                                "h-9 px-3 py-0 col-span-2 sm:col-span-1 sm:flex-[1.35] inline-flex items-center justify-center leading-normal gap-1.5 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                                orderBookSavedLabel
                                    ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                                    : canSimulateSell
                                        ? "border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 cursor-pointer active:scale-[0.99]"
                                        : "border-slate-300/60 dark:border-slate-700/60 bg-muted/20 text-muted-foreground/50 cursor-not-allowed"
                            )}
                        >
                            {orderBookSavedLabel ? (
                                <>
                                    <Check className="size-3.5 shrink-0" />
                                    <span>{orderBookSavedLabel}</span>
                                </>
                            ) : (
                                <>
                                    <BookOpen className="size-3.5 shrink-0" />
                                    <span>Ins Auftragsbuch</span>
                                </>
                            )}
                        </button>
                    </div>
                ) : (
                    <button
                        type="button"
                        disabled={!canSimulateSell}
                        onClick={handleSimulateSell}
                        title={canSimulateSell && simulatedSellPrice && selectedEntry
                            ? `Verkauf von ${selectedEntry.position.shares} Stk. ${selectedEntry.stock.symbol} zu ${formatPriceInput(simulatedSellPrice)} ${selectedCurrency} in Kauf / Verkauf prüfen`
                            : 'Bestands-Position und Zielkurs oder Prozentwert eingeben'}
                        className={cn(
                            "w-full h-9 inline-flex items-center justify-center leading-normal gap-1.5 px-3 py-0 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                            canSimulateSell
                                ? "border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 cursor-pointer active:scale-[0.99]"
                                : "border-slate-300/60 dark:border-slate-700/60 bg-muted/20 text-muted-foreground/50 cursor-not-allowed"
                        )}
                    >
                        <span>Als Verkauf in Kauf / Verkauf</span>
                        <ArrowRight className="size-3.5 shrink-0" />
                    </button>
                )}
            </div>
        </div>
    );
}
