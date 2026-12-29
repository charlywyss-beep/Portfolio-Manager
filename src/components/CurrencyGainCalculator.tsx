
import { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calculator, X, RotateCcw, ArrowRight, ArrowLeft, Coins, BookOpen, Check, ChevronDown, Pencil, Layers, Link2, Unlink2 } from 'lucide-react';
import { cn } from '../utils';
import { usePortfolio } from '../context/PortfolioContext';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { fetchStockQuote } from '../services/yahoo-finance';
import { convertToCHF } from '../utils/currency';
import { getWithholdingTaxRate } from '../utils/tax';
import { calculateOrderFeesCHF } from '../utils/brokerFees';
import { isSpotCryptoSymbol } from '../utils/market';
import {
    TARGET_SELL_TRANSFER_KEY,
    getStampDutyPercentForAsset,
    resolveTargetFeesForAsset,
    formatFeeSummaryShort,
    solveTargetSellPrice,
    evaluateTargetSellAtPrice,
    type TargetSellFees,
    type TargetSellTransferPayload
} from '../utils/targetSellCalculator';
import { StockPickerSelect, buildStockPickerItems } from './StockPickerSelect';
import { EditPositionModal } from './EditPositionModal';
import { getStockLimits } from '../pages/DividendCalculator';
import type { Purchase } from '../types';
import type { LinkedSelectionEvent, CalcPairSyncEvent, CalcTradeAction, HorizonSyncEvent, SharedDividendHorizon, LinkedFxContext } from '../pages/ExchangeRates';

interface CurrencyGainCalculatorProps {
    className?: string;
    transferredTargetBuy?: {
        payload: TargetSellTransferPayload;
        key: number;
    } | null;
    syncFromShare?: CalcPairSyncEvent | null;
    onSyncToShare?: (evt: Omit<CalcPairSyncEvent, 'key'>) => void;
    isLinked?: boolean;
    onToggleLinked?: () => void;
    linkedSelection?: LinkedSelectionEvent | null;
    onEmitLinkedSelection?: (evt: Omit<LinkedSelectionEvent, 'key'>) => void;
    horizonSync?: HorizonSyncEvent | null;
    onEmitHorizonSync?: (evt: Omit<HorizonSyncEvent, 'key'>) => void;
    onEmitLinkedFxContext?: (ctx: LinkedFxContext | null) => void;
}

type CalculatorMode = 'rate' | 'value' | 'target';
type DividendHorizon = 'sinceBuy' | '1' | '2' | '3' | '4' | '5' | '10';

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
    targetPlanAction?: 'sell' | 'buyMore';
    targetReturnPct?: string;
    selectedPurchaseId?: string | null;
    customTargetSellPrice?: string;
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

const VALID_HORIZONS: DividendHorizon[] = ['sinceBuy', '1', '2', '3', '4', '5', '10'];
const TARGET_HORIZONS: { id: DividendHorizon; label: string; title: string }[] = [
    { id: '1', label: '1J', title: '1 Jahr Netto-Dividende einrechnen' },
    { id: '2', label: '2J', title: '2 Jahre Netto-Dividende einrechnen' },
    { id: '3', label: '3J', title: '3 Jahre Netto-Dividende einrechnen' },
    { id: '4', label: '4J', title: '4 Jahre Netto-Dividende einrechnen' },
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
                const initCustomSell = transfer.sellPrice && Number.isFinite(transfer.sellPrice) && transfer.sellPrice > 0
                    ? (transfer.sellPrice >= 10 ? transfer.sellPrice.toFixed(2) : String(Number(transfer.sellPrice.toFixed(4))))
                    : '';
                return {
                    ...saved,
                    mode: 'target',
                    selectedPositionId: transfer.positionId || '',
                    selectedWatchStockId: transfer.positionId ? '' : (transfer.stockId || ''),
                    targetPlanAction: transfer.action === 'buyMore' ? 'buyMore' : 'sell',
                    targetShares: String(Number(transfer.shares.toFixed(6))),
                    targetBuyPrice: String(Number(transfer.buyPrice.toFixed(4))),
                    selectedPurchaseId: transfer.purchaseId || null,
                    customTargetSellPrice: initCustomSell,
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
                    dividendHorizon: transfer.purchaseId || transfer.useLatestPurchase
                        ? 'sinceBuy'
                        : saved.dividendHorizon && ['sinceBuy', '1', '2', '3', '4', '5'].includes(saved.dividendHorizon)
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

const formatUltimoDate = (): string => {
    const now = new Date();
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const target = end.getDate() === now.getDate()
        ? new Date(now.getFullYear(), now.getMonth() + 2, 0)
        : end;
    return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
};

export function CurrencyGainCalculator({ className, transferredTargetBuy, syncFromShare, onSyncToShare, isLinked = true, onToggleLinked, linkedSelection, onEmitLinkedSelection, horizonSync, onEmitHorizonSync, onEmitLinkedFxContext }: CurrencyGainCalculatorProps) {
    const navigate = useNavigate();
    const { positions, stocks, watchlists, simulatorState, updateSimulatorState, addOrderBookEntry, updatePosition, deletePosition, updateStock } = usePortfolio();
    const { rates, refreshRates } = useExchangeRates();
    const [isRefreshing, setIsRefreshing] = useState(false);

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
    const [targetPlanAction, setTargetPlanAction] = useState<'sell' | 'buyMore'>(
        initial.targetPlanAction === 'buyMore' ? 'buyMore' : 'sell'
    );
    const [targetShares, setTargetShares] = useState<string>(initial.targetShares || '');
    const [targetBuyPrice, setTargetBuyPrice] = useState<string>(initial.targetBuyPrice || '');
    const [targetReturnPct, setTargetReturnPct] = useState<string>(initial.targetReturnPct || '25');
    const [selectedPurchaseId, setSelectedPurchaseId] = useState<string | null>(initial.selectedPurchaseId || null);
    const [isPurchasesMenuOpen, setIsPurchasesMenuOpen] = useState<boolean>(false);
    const [isEditPositionOpen, setIsEditPositionOpen] = useState<boolean>(false);
    const targetSharesInputRef = useRef<HTMLInputElement | null>(null);
    const purchasesMenuRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!isPurchasesMenuOpen) return;
        const onPointerDown = (e: MouseEvent) => {
            if (purchasesMenuRef.current && !purchasesMenuRef.current.contains(e.target as Node)) {
                setIsPurchasesMenuOpen(false);
            }
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setIsPurchasesMenuOpen(false);
        };
        document.addEventListener('mousedown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('mousedown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [isPurchasesMenuOpen]);
    // Direkt editierbarer Ziel-Verkaufskurs im Zielkurs-Modus (leer = automatisch aus Zielrendite berechnet)
    const [customTargetSellPrice, setCustomTargetSellPrice] = useState<string>(initial.customTargetSellPrice || '');
    // Frei wählbare Stückzahl im Kurs-Modus für Teilverkäufe (z. B. 50 von 100 Stk.)
    const [rateShares, setRateShares] = useState<string>('');
    const [targetCurrency, setTargetCurrency] = useState<string>(initial.targetCurrency || '');
    const [targetDividendPerShare, setTargetDividendPerShare] = useState<number>(initial.targetDividendPerShare || 0);
    const [targetTaxRate, setTargetTaxRate] = useState<number>(initial.targetTaxRate || 0);
    const [targetBroker, setTargetBroker] = useState<string>(initial.targetBroker || '');
    const [targetFees, setTargetFees] = useState<TargetSellFees | null>(initial.targetFees || null);
    const [targetCustomMeta, setTargetCustomMeta] = useState<CustomTransferMeta | null>(initial.targetCustomMeta || null);

    // Inline Orderbook panel state (Zielkurs: Buy & Sell; Kurs/Steigerung: Sell)
    const [showOrderBookForm, setShowOrderBookForm] = useState(false);
    const [orderBookChoice, setOrderBookChoice] = useState<'both' | 'buy' | 'sell'>('both');
    const [orderBookValidUntil, setOrderBookValidUntil] = useState<string>(() => formatDateOffset(30));
    const [orderBookTranche, setOrderBookTranche] = useState<'' | 1 | 2 | 3>('');
    const [orderBookSavedLabel, setOrderBookSavedLabel] = useState<string | null>(null);
    const orderFormRef = useRef<HTMLDivElement | null>(null);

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
        const isSellTransfer = t.action === 'sell' || t.action === 'partialSell';
        setTargetPlanAction(isSellTransfer ? 'sell' : (t.positionId ? 'buyMore' : 'sell'));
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
        if (isSellTransfer && t.sellPrice && t.sellPrice > 0) {
            setCustomTargetSellPrice(formatPriceInput(t.sellPrice));
            const evalRes = evaluateTargetSellAtPrice({
                shares: t.shares,
                buyPrice: t.buyPrice,
                sellPrice: t.sellPrice,
                currency: t.currency || 'CHF',
                rates,
                fees: t.fees || effectiveTargetFees,
                annualDividendCHFNet: 0,
                annualDividendCHFGross: 0,
                includeDividend: false,
                dividendYears: 1
            });
            if (evalRes) {
                setTargetReturnPct(evalRes.actualReturnPct.toFixed(2));
            }
        } else {
            if (!targetReturnPct) {
                setTargetReturnPct('25');
            }
            setCustomTargetSellPrice('');
        }
        setShowOrderBookForm(false);
    }, [transferredTargetBuy]);

    // Live 2-way sync from Aktien Rechner when coupled (action, shares & price on same stock)
    useEffect(() => {
        if (!syncFromShare || !isLinked) return;
        const currentStockId = selectedEntry?.stock.id || selectedWatchStock?.id || '';
        if (!currentStockId || currentStockId !== syncFromShare.stockId) return;

        const act = syncFromShare.action;
        if (act === 'buyMore') {
            setTargetPlanAction('buyMore');
            setSelectedPurchaseId(null);
            setCustomTargetSellPrice('');
            if (syncFromShare.price !== undefined && Number.isFinite(syncFromShare.price) && syncFromShare.price > 0) {
                setTargetBuyPrice(formatPriceInput(syncFromShare.price));
            }
            if (syncFromShare.shares === 0) {
                setTargetShares('');
            } else if (syncFromShare.shares !== undefined && Number.isFinite(syncFromShare.shares) && syncFromShare.shares > 0) {
                setTargetShares(String(Number(syncFromShare.shares.toFixed(5))));
            }
        } else if (act === 'sell' || act === 'partialSell') {
            setTargetPlanAction('sell');
            const activeBuyPrice = selectedPurchaseId && targetBuyPriceNum > 0
                ? targetBuyPriceNum
                : selectedEntry
                    ? normalizeStockPrice(selectedEntry.position.buyPriceAvg, selectedEntry.stock.currency)
                    : targetBuyPriceNum;
            if (selectedEntry && !selectedPurchaseId && activeBuyPrice > 0) {
                setTargetBuyPrice(formatPriceInput(activeBuyPrice));
            }
            const nextSharesNum = syncFromShare.shares !== undefined && Number.isFinite(syncFromShare.shares) && syncFromShare.shares > 0
                ? syncFromShare.shares
                : targetSharesNum;
            if (syncFromShare.shares !== undefined && Number.isFinite(syncFromShare.shares) && syncFromShare.shares > 0) {
                const shStr = String(Number(syncFromShare.shares.toFixed(5)));
                setTargetShares(shStr);
                setRateShares(shStr);
            }
            if (syncFromShare.sellPrice !== undefined && Number.isFinite(syncFromShare.sellPrice) && syncFromShare.sellPrice > 0) {
                const sellStr = formatPriceInput(syncFromShare.sellPrice);
                setNewRate(sellStr);
                setCustomTargetSellPrice(sellStr);
                if (nextSharesNum > 0 && activeBuyPrice > 0) {
                    const divNet = effectiveTargetDivPerShare > 0
                        ? (activeTargetCurrency === 'CHF'
                            ? nextSharesNum * effectiveTargetDivPerShare
                            : convertToCHF(nextSharesNum * effectiveTargetDivPerShare, activeTargetCurrency, rates)) * (1 - Math.max(0, effectiveTargetTaxRate) / 100)
                        : 0;
                    const divGross = effectiveTargetDivPerShare > 0
                        ? (activeTargetCurrency === 'CHF'
                            ? nextSharesNum * effectiveTargetDivPerShare
                            : convertToCHF(nextSharesNum * effectiveTargetDivPerShare, activeTargetCurrency, rates))
                        : 0;
                    const evalRes = evaluateTargetSellAtPrice({
                        shares: nextSharesNum,
                        buyPrice: activeBuyPrice,
                        sellPrice: syncFromShare.sellPrice,
                        currency: activeTargetCurrency,
                        rates,
                        fees: effectiveTargetFees,
                        annualDividendCHFNet: divNet,
                        annualDividendCHFGross: divGross,
                        includeDividend: activeDividendMode,
                        dividendYears: effectiveDividendYears,
                        buyFxRate: effectiveBuyFxRate
                    });
                    if (evalRes) {
                        setTargetReturnPct(evalRes.actualReturnPct.toFixed(2));
                    }
                }
            } else {
                setCustomTargetSellPrice('');
            }
        } else {
            if (selectedEntry) {
                setTargetPlanAction('buyMore');
            } else {
                setTargetPlanAction('sell');
            }
            if (syncFromShare.price !== undefined && Number.isFinite(syncFromShare.price) && syncFromShare.price > 0) {
                setTargetBuyPrice(formatPriceInput(syncFromShare.price));
            }
            if (syncFromShare.shares !== undefined && Number.isFinite(syncFromShare.shares) && syncFromShare.shares > 0) {
                setTargetShares(String(Number(syncFromShare.shares.toFixed(5))));
            }
        }
    }, [syncFromShare?.key]);

    // Synchronisierter Dividenden-Horizont (Seit Kauf / 1J–5J) vom Zinssatz Rechner
    useEffect(() => {
        if (!horizonSync || !isLinked || horizonSync.source === 'gain') return;
        setDividendHorizon(horizonSync.horizon);
    }, [horizonSync?.key]);

    const handleSelectHorizon = (next: DividendHorizon) => {
        setDividendHorizon(next);
        if (isLinked && onEmitHorizonSync && next !== '10') {
            onEmitHorizonSync({
                source: 'gain',
                stockId: selectedEntry?.stock.id || selectedWatchStock?.id,
                horizon: next as SharedDividendHorizon,
                purchaseDate: activePurchase?.date || null
            });
        }
    };

    // Gemeinsamer Titel-Sync von den anderen gekoppelten Rechnern
    useEffect(() => {
        if (!linkedSelection || !isLinked || linkedSelection.source === 'gain') return;
        if (linkedSelection.kind !== 'stock' || !linkedSelection.stockId) return;
        const currentStockId = selectedEntry?.stock.id || selectedWatchStock?.id || '';
        if (currentStockId === linkedSelection.stockId) return;
        const owned = ownedOptions.find(o => o.stock.id === linkedSelection.stockId);
        if (owned) {
            handleSelectPosition(owned.position.id, true);
        } else {
            const watchStock = stocks.find(s => s.id === linkedSelection.stockId);
            if (watchStock) {
                handleSelectEntry(`stock:${watchStock.id}`, true);
                if (linkedSelection.price !== undefined && Number.isFinite(linkedSelection.price) && linkedSelection.price > 0) {
                    setTargetBuyPrice(formatPriceInput(linkedSelection.price));
                }
                if (linkedSelection.shares !== undefined && Number.isFinite(linkedSelection.shares) && linkedSelection.shares > 0) {
                    setTargetShares(String(Number(linkedSelection.shares.toFixed(5))));
                }
            }
        }
    }, [linkedSelection?.key]);

    const emitSyncToShare = (
        nextSharesRaw: string,
        nextPriceRaw: string,
        overrideAction?: CalcTradeAction,
        overrideSellPrice?: number
    ) => {
        if (!isLinked || !onSyncToShare) return;
        const currentStockId = selectedEntry?.stock.id || selectedWatchStock?.id || '';
        if (!currentStockId) return;
        const sh = parseFloat(nextSharesRaw);
        const pr = parseFloat(nextPriceRaw);
        const resolvedAction: CalcTradeAction = overrideAction
            ?? (selectedEntry
                ? (targetPlanAction === 'buyMore'
                    ? 'buyMore'
                    : (Number.isFinite(sh) && sh > 0 && sh < selectedEntry.position.shares - 0.0001
                        ? 'partialSell'
                        : 'sell'))
                : 'buy');
        const isSellSync = resolvedAction === 'sell' || resolvedAction === 'partialSell';
        onSyncToShare({
            stockId: currentStockId,
            action: resolvedAction,
            shares: nextSharesRaw === '' ? 0 : (Number.isFinite(sh) && sh > 0 ? sh : undefined),
            price: !isSellSync && Number.isFinite(pr) && pr > 0 ? pr : undefined,
            sellPrice: isSellSync && overrideSellPrice && overrideSellPrice > 0 ? overrideSellPrice : undefined,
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
                targetPlanAction,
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
        targetPlanAction,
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

    const formatPurchaseDateDE = (isoDate?: string, shortYear = false): string => {
        if (!isoDate) return '—';
        const d = new Date(isoDate.includes('T') ? isoDate : `${isoDate}T12:00:00`);
        if (isNaN(d.getTime())) return isoDate;
        const dd = String(d.getDate()).padStart(2, '0');
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const yyyy = String(d.getFullYear());
        return shortYear ? `${dd}.${mm}.${yyyy.slice(-2)}` : `${dd}.${mm}.${yyyy}`;
    };

    const positionPurchases = useMemo(() => {
        if (!selectedEntry) return [] as (Purchase & { normPrice: number; dateLabel: string; shortDateLabel: string })[];
        const rawList = selectedEntry.position.purchases && selectedEntry.position.purchases.length > 0
            ? selectedEntry.position.purchases
            : [];
        return rawList
            .filter(p => p && p.shares > 0 && p.price > 0)
            .map(p => ({
                ...p,
                normPrice: normalizeStockPrice(p.price, selectedEntry.stock.currency),
                dateLabel: formatPurchaseDateDE(p.date, false),
                shortDateLabel: formatPurchaseDateDE(p.date, true)
            }))
            .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    }, [selectedEntry]);

    const activePurchase = useMemo(
        () => (selectedPurchaseId ? positionPurchases.find(p => p.id === selectedPurchaseId) || null : null),
        [positionPurchases, selectedPurchaseId]
    );

    const effectiveBuyFxRate = useMemo(() => {
        if (activeTargetCurrency === 'CHF') return undefined;
        if (activePurchase && Number.isFinite(activePurchase.fxRate) && activePurchase.fxRate > 0) {
            return activePurchase.fxRate;
        }
        if (selectedEntry && !(mode === 'target' && targetPlanAction === 'buyMore')) {
            const avgFx = selectedEntry.position.averageEntryFxRate;
            if (typeof avgFx === 'number' && Number.isFinite(avgFx) && avgFx > 0) {
                return avgFx;
            }
        }
        return undefined;
    }, [activePurchase, activeTargetCurrency, selectedEntry, mode, targetPlanAction]);

    // Bei Positionen mit genau 1 Kauf diesen beim Laden automatisch aktivieren, damit Kaufdatum & Kauf-FX sofort greifen
    useEffect(() => {
        if (!selectedEntry) return;
        if (positionPurchases.length === 1 && !selectedPurchaseId && targetPlanAction !== 'buyMore') {
            setSelectedPurchaseId(positionPurchases[0].id);
        }
    }, [selectedEntry?.position.id, positionPurchases.length]);

    const targetStockLimitTones = useMemo(() => {
        const stock = selectedEntry?.stock || selectedWatchStock;
        if (!stock) return [] as { value: number; tone: 'emerald' | 'blue' | 'purple' | 'amber' | 'sky' | 'pink' }[];
        const limits: any = getStockLimits(stock, rates);
        const norm = (v: number | null | undefined) =>
            v && v > 0 ? normalizeStockPrice(v, stock.currency) : 0;
        const fwMode = stock.fairValueParams?.valuationMode || 'conservative';
        const fwVal = limits.activeType === 'fairValue' && stock.targetPrice && stock.targetPrice > 0
            ? norm(stock.targetPrice)
            : norm(
                fwMode === 'quality'
                    ? (limits.fvB || limits.fvA)
                    : fwMode === 'risk'
                        ? (limits.fvC || limits.fvA)
                        : limits.fvA
            );
        return [
            { value: selectedCurrentPrice, tone: 'emerald' as const },
            { value: norm(limits.limitA), tone: 'blue' as const },
            { value: norm(limits.limitB), tone: 'purple' as const },
            { value: norm(limits.limitC), tone: 'amber' as const },
            { value: fwVal, tone: 'sky' as const },
            { value: norm(limits.savedManualLimit), tone: 'pink' as const }
        ].filter(item => item.value > 0);
    }, [selectedEntry, selectedWatchStock, rates, selectedCurrentPrice]);

    const matchLimitToneCls = (val: number, fallbackCls: string): string => {
        if (!Number.isFinite(val) || !(val > 0)) return fallbackCls;
        const hit = targetStockLimitTones.find(item => Math.abs(val - item.value) < 0.01);
        if (!hit) return fallbackCls;
        switch (hit.tone) {
            case 'blue': return "border-blue-500/60 dark:border-blue-400/60 text-blue-600 dark:text-blue-400";
            case 'purple': return "border-purple-500/60 dark:border-purple-400/60 text-purple-600 dark:text-purple-400";
            case 'amber': return "border-amber-500/60 dark:border-amber-400/60 text-amber-600 dark:text-amber-400";
            case 'sky': return "border-sky-500/60 dark:border-sky-400/60 text-sky-600 dark:text-sky-400";
            case 'pink': return "border-pink-500/60 dark:border-pink-400/60 text-pink-600 dark:text-pink-400";
            default: return "border-emerald-500/60 dark:border-emerald-400/60 text-emerald-600 dark:text-emerald-400";
        }
    };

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

    // Effective share count for Kurs / Steigerung modes (allows partial sells e.g. 50 of 100 shares)
    const effectiveRateShares = useMemo(() => {
        if (!selectedEntry) return 0;
        const parsed = parseFloat(rateShares.replace(',', '.'));
        if (rateShares.trim() !== '' && Number.isFinite(parsed) && parsed > 0) {
            return parsed;
        }
        return selectedEntry.position.shares;
    }, [selectedEntry, rateShares]);

    // Annual gross dividend of selected position:
    // - in Kurs → % mode: scaled to chosen partial sell shares
    // - in Wert + % mode: scaled proportionally to entered Einstandswert (so partial sells in Kurs → % never distort Wert + %)
    const annualDividendTotal = useMemo(() => {
        if (!selectedEntry) return 0;
        const { stock, position } = selectedEntry;
        const divPerShare = getAnnualDivPerShareForStock(stock);
        if (mode === 'value') {
            const fullAnnual = divPerShare * position.shares;
            const buyPriceNorm = normalizeStockPrice(position.buyPriceAvg, stock.currency);
            const fullCostBasis = position.shares * buyPriceNorm;
            const enteredAmount = parseFloat(amount.replace(',', '.'));
            if (Number.isFinite(enteredAmount) && enteredAmount > 0 && fullCostBasis > 0) {
                return fullAnnual * (enteredAmount / fullCostBasis);
            }
            return fullAnnual;
        }
        return divPerShare * effectiveRateShares;
    }, [selectedEntry, mode, amount, effectiveRateShares, rates]);

    // Weighted holding duration in years (exact tranche date if a single Kauf is selected, otherwise weighted position average)
    const holdingYears = useMemo(() => {
        if (!selectedEntry) return null;
        const nowMs = Date.now();
        const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

        if (activePurchase?.date) {
            const ts = new Date(activePurchase.date).getTime();
            if (Number.isFinite(ts)) {
                return Math.max(0, (nowMs - ts) / MS_PER_YEAR);
            }
        }

        const { position } = selectedEntry;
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
    }, [selectedEntry, activePurchase]);

    // Effective fees for Zielkurs mode: transferred Kauf / Verkauf fees or automatic broker tariff of loaded position
    const resolvedTargetFeeInfo = useMemo(() => {
        const resolvedBroker = (selectedEntry?.position.broker || targetBroker || simulatorState.simBroker || '').trim();
        if (targetFees) {
            return { fees: targetFees, brokerLabel: resolvedBroker };
        }
        const activeAsset = selectedEntry?.stock || selectedWatchStock || targetCustomMeta;
        return resolveTargetFeesForAsset({
            broker: resolvedBroker,
            asset: activeAsset
                ? {
                    currency: 'rawCurrency' in activeAsset ? activeAsset.rawCurrency : activeAsset.currency,
                    symbol: activeAsset.symbol,
                    isin: activeAsset.isin,
                    name: activeAsset.name,
                    type: activeAsset.type
                }
                : null,
            fallbackFees: simulatorState.fees
        });
    }, [targetFees, selectedEntry, selectedWatchStock, targetCustomMeta, targetBroker, simulatorState.simBroker, simulatorState.fees]);
    const effectiveTargetFees: TargetSellFees = resolvedTargetFeeInfo.fees;
    const effectiveTargetBrokerLabel: string = resolvedTargetFeeInfo.brokerLabel;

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

    // Währung & Kauf-Wechselkurs live an das Wechselkurs-Feld unten übergeben
    useEffect(() => {
        if (!onEmitLinkedFxContext) return;
        if (!isLinked || !selectedEntry || targetPlanAction === 'buyMore') {
            onEmitLinkedFxContext(null);
            return;
        }
        if (activeTargetCurrency !== 'USD' && activeTargetCurrency !== 'EUR' && activeTargetCurrency !== 'GBP') {
            onEmitLinkedFxContext(null);
            return;
        }
        if (!effectiveBuyFxRate || !(effectiveBuyFxRate > 0)) {
            onEmitLinkedFxContext(null);
            return;
        }
        const sh = Number.isFinite(targetSharesNum) && targetSharesNum > 0
            ? targetSharesNum
            : selectedEntry.position.shares;
        const buyPr = Number.isFinite(targetBuyPriceNum) && targetBuyPriceNum > 0
            ? targetBuyPriceNum
            : normalizeStockPrice(selectedEntry.position.buyPriceAvg, selectedEntry.stock.currency);
        const investNative = sh > 0 && buyPr > 0 ? sh * buyPr : 0;
        const dateLabel = activePurchase?.shortDateLabel
            || (selectedEntry.position.buyDate ? formatPurchaseDateDE(selectedEntry.position.buyDate, true) : undefined);

        onEmitLinkedFxContext({
            stockId: selectedEntry.stock.id,
            stockName: selectedEntry.stock.name,
            stockSymbol: selectedEntry.stock.symbol,
            currency: activeTargetCurrency,
            buyFxRate: effectiveBuyFxRate,
            buyDateLabel: dateLabel,
            investNative,
            shares: sh
        });
    }, [
        onEmitLinkedFxContext,
        isLinked,
        selectedEntry?.position.id,
        selectedEntry?.stock.id,
        selectedEntry?.stock.name,
        selectedEntry?.stock.symbol,
        activeTargetCurrency,
        effectiveBuyFxRate,
        activePurchase?.id,
        activePurchase?.shortDateLabel,
        targetSharesNum,
        targetBuyPriceNum,
        targetPlanAction
    ]);

    const targetAnnualDivCHFGross = useMemo(() => {
        if (!(targetSharesNum > 0) || !(effectiveTargetDivPerShare > 0)) return 0;
        const divNative = targetSharesNum * effectiveTargetDivPerShare;
        return activeTargetCurrency === 'CHF' ? divNative : convertToCHF(divNative, activeTargetCurrency, rates);
    }, [targetSharesNum, effectiveTargetDivPerShare, activeTargetCurrency, rates]);

    const targetAnnualDivCHFNet = useMemo(
        () => targetAnnualDivCHFGross * (1 - Math.max(0, effectiveTargetTaxRate) / 100),
        [targetAnnualDivCHFGross, effectiveTargetTaxRate]
    );

    const hasHoldingYears = holdingYears !== null && holdingYears >= (1 / 365.25);
    const canUseSinceBuy = hasHoldingYears && !(mode === 'target' && selectedEntry && targetPlanAction === 'buyMore');
    const hasDividend = mode === 'target'
        ? effectiveTargetDivPerShare > 0
        : (selectedEntry !== null && annualDividendTotal > 0);
    const activeDividendMode = includeDividend && hasDividend;

    const holdingDurationShort = useMemo(() => {
        const yrs = holdingYears ?? 0;
        const days = Math.max(1, Math.round(yrs * 365.25));
        if (days < 90) return `${days} T.`;
        if (yrs < 1) return `${(yrs * 12).toFixed(1)} Mt.`;
        return `${yrs.toFixed(1)} J`;
    }, [holdingYears]);

    const effectiveHorizon: DividendHorizon = mode === 'target'
        ? (dividendHorizon === 'sinceBuy' && canUseSinceBuy
            ? 'sinceBuy'
            : (['1', '2', '3', '4', '5'].includes(dividendHorizon) ? dividendHorizon : '1'))
        : (dividendHorizon === 'sinceBuy' && !hasHoldingYears ? '1' : dividendHorizon);

    const effectiveDividendYears = useMemo(() => {
        if (effectiveHorizon === 'sinceBuy') {
            return holdingYears ?? 1;
        }
        return Number(effectiveHorizon) || 1;
    }, [effectiveHorizon, holdingYears]);

    const horizonShortLabel = useMemo(() => {
        if (effectiveHorizon === 'sinceBuy') {
            return `Seit Kauf · ${holdingDurationShort}`;
        }
        return `${effectiveHorizon} J`;
    }, [effectiveHorizon, holdingDurationShort]);

    const horizonOptions = useMemo(() => {
        if (mode === 'target') {
            if (canUseSinceBuy && holdingYears !== null) {
                return [
                    {
                        id: 'sinceBuy' as const,
                        label: 'Seit Kauf',
                        title: `Anteilige Netto-Dividende seit Kauf${activePurchase ? ` am ${activePurchase.dateLabel}` : ''} · ca. ${holdingDurationShort}`
                    },
                    ...TARGET_HORIZONS
                ];
            }
            return TARGET_HORIZONS;
        }
        const items: { id: DividendHorizon; label: string; title: string }[] = [];
        if (hasHoldingYears && holdingYears !== null) {
            items.push({
                id: 'sinceBuy',
                label: 'Kauf',
                title: `Seit Kauf · ca. ${holdingDurationShort}`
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
    }, [mode, canUseSinceBuy, hasHoldingYears, holdingYears, holdingDurationShort, activePurchase]);

    const projectedDividend = activeDividendMode
        ? annualDividendTotal * effectiveDividendYears
        : 0;

    const customTargetSellPriceNum = parseFloat(customTargetSellPrice.replace(',', '.'));
    const hasCustomTargetSellPrice = customTargetSellPrice.trim() !== '' && Number.isFinite(customTargetSellPriceNum) && customTargetSellPriceNum > 0;

    const targetSolution = useMemo(() => {
        if (mode !== 'target') return null;
        if (hasCustomTargetSellPrice) {
            return evaluateTargetSellAtPrice({
                shares: targetSharesNum,
                buyPrice: targetBuyPriceNum,
                sellPrice: customTargetSellPriceNum,
                currency: activeTargetCurrency,
                rates,
                fees: effectiveTargetFees,
                annualDividendCHFNet: targetAnnualDivCHFNet,
                annualDividendCHFGross: targetAnnualDivCHFGross,
                includeDividend: activeDividendMode,
                dividendYears: effectiveDividendYears,
                buyFxRate: effectiveBuyFxRate
            });
        }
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
            dividendYears: effectiveDividendYears,
            buyFxRate: effectiveBuyFxRate
        });
    }, [
        mode,
        hasCustomTargetSellPrice,
        customTargetSellPriceNum,
        targetSharesNum,
        targetBuyPriceNum,
        activeTargetCurrency,
        rates,
        effectiveTargetFees,
        targetReturnPctNum,
        targetAnnualDivCHFNet,
        targetAnnualDivCHFGross,
        activeDividendMode,
        effectiveDividendYears,
        effectiveBuyFxRate
    ]);

    const matchedTargetPreset = !hasCustomTargetSellPrice && targetReturnPct.trim() !== '' && Number.isFinite(targetReturnPctNum)
        ? TARGET_RETURN_PRESETS.find(p => Math.abs(targetReturnPctNum - Number(p)) < 0.005) ?? null
        : null;

    const effectiveTargetSellPrice = targetSolution
        ? (targetSolution.coveredByDividendOnly
            ? 0
            : hasCustomTargetSellPrice
                ? targetSolution.targetSellPrice
                : Number(targetSolution.targetSellPrice.toFixed(2)))
        : null;

    const targetSellVolumeNative = effectiveTargetSellPrice !== null && targetSharesNum > 0
        ? targetSharesNum * effectiveTargetSellPrice
        : null;

    const formatSharesLabel = (val: number): string => {
        if (!Number.isFinite(val)) return '0';
        return Number.isInteger(val)
            ? val.toLocaleString('de-CH')
            : Number(val.toFixed(4)).toLocaleString('de-CH', { maximumFractionDigits: 4 });
    };

    const ownedSharesCount = selectedEntry ? selectedEntry.position.shares : 0;
    const isTargetBuyMore = Boolean(selectedEntry && targetPlanAction === 'buyMore');
    const isTargetPartialSell = Boolean(
        selectedEntry &&
        !isTargetBuyMore &&
        Number.isFinite(targetSharesNum) &&
        targetSharesNum > 0 &&
        targetSharesNum < ownedSharesCount - 0.0001
    );
    const isTargetFullSell = Boolean(
        selectedEntry &&
        !isTargetBuyMore &&
        Number.isFinite(targetSharesNum) &&
        Math.abs(targetSharesNum - ownedSharesCount) < 0.0001
    );
    const isTargetOverOwned = Boolean(
        selectedEntry &&
        !isTargetBuyMore &&
        Number.isFinite(targetSharesNum) &&
        targetSharesNum > ownedSharesCount + 0.0001
    );
    const remainingTargetShares = isTargetPartialSell
        ? Math.max(0, ownedSharesCount - targetSharesNum)
        : 0;
    const blendedAfterBuyMore = useMemo(() => {
        if (!isTargetBuyMore || !selectedEntry || !(targetSharesNum > 0) || !(targetBuyPriceNum > 0)) return null;
        const oldShares = selectedEntry.position.shares;
        const oldAvg = normalizeStockPrice(selectedEntry.position.buyPriceAvg, selectedEntry.stock.currency);
        const totalShares = oldShares + targetSharesNum;
        if (!(totalShares > 0)) return null;
        const newAvg = ((oldShares * oldAvg) + (targetSharesNum * targetBuyPriceNum)) / totalShares;
        return { totalShares, newAvg };
    }, [isTargetBuyMore, selectedEntry, targetSharesNum, targetBuyPriceNum]);

    const isRatePartialSell = Boolean(
        selectedEntry &&
        effectiveRateShares > 0 &&
        effectiveRateShares < ownedSharesCount - 0.0001
    );
    const isRateFullSell = Boolean(
        selectedEntry &&
        Math.abs(effectiveRateShares - ownedSharesCount) < 0.0001
    );
    const isRateOverOwned = Boolean(
        selectedEntry &&
        effectiveRateShares > ownedSharesCount + 0.0001
    );
    const remainingRateShares = isRatePartialSell
        ? Math.max(0, ownedSharesCount - effectiveRateShares)
        : 0;

    const handleSelectPosition = (posId: string, skipSync = false) => {
        setSelectedPositionId(posId);
        setSelectedWatchStockId('');
        setTargetPlanAction('sell');
        setSelectedPurchaseId(null);
        setIsPurchasesMenuOpen(false);
        setTargetCustomMeta(null);
        setTargetFees(null);
        if (!posId) {
            setTargetDividendPerShare(0);
            setTargetTaxRate(0);
            setTargetCurrency('');
            setIncludeDividend(false);
            setDividendHorizon('1');
            setOldRate('');
            setNewRate('');
            setRateShares('');
            setAmount('');
            setPercentage('');
            setTargetShares('');
            setTargetBuyPrice('');
            setTargetReturnPct('25');
            setCustomTargetSellPrice('');
            return;
        }
        const entry = ownedOptions.find(o => o.position.id === posId);
        if (!entry) return;
        const validPurchases = (entry.position.purchases || []).filter(p => p && p.shares > 0 && p.price > 0);
        if (validPurchases.length === 1) {
            setSelectedPurchaseId(validPurchases[0].id);
        }
        const buyPrice = normalizeStockPrice(entry.position.buyPriceAvg, entry.stock.currency);
        const curPrice = normalizeStockPrice(entry.stock.currentPrice, entry.stock.currency);
        const costBasis = entry.position.shares * buyPrice;
        const pctSinceBuy = buyPrice > 0 ? ((curPrice - buyPrice) / buyPrice) * 100 : 0;
        const divPerShare = getAnnualDivPerShareForStock(entry.stock);
        const normCur = entry.stock.currency === 'GBp' ? 'GBP' : entry.stock.currency;
        setOldRate(formatPriceInput(buyPrice));
        setNewRate(formatPriceInput(curPrice));
        setRateShares(String(entry.position.shares));
        setAmount(costBasis.toFixed(2));
        setPercentage(pctSinceBuy.toFixed(2));
        setTargetShares(String(entry.position.shares));
        setTargetBuyPrice(formatPriceInput(buyPrice));
        setCustomTargetSellPrice('');
        setTargetCurrency(normCur);
        setTargetDividendPerShare(divPerShare);
        setTargetTaxRate(getWithholdingTaxRate(entry.stock));
        if (mode === 'target') {
            setIncludeDividend(divPerShare > 0);
        }
        if (!skipSync && isLinked && onEmitLinkedSelection) {
            onEmitLinkedSelection({
                source: 'gain',
                kind: 'stock',
                stockId: entry.stock.id,
                price: curPrice > 0 ? curPrice : undefined,
                currency: normCur
            });
        }
    };

    const handleSelectEntry = (value: string, skipSync = false) => {
        if (value.startsWith('stock:')) {
            const stock = stocks.find(s => s.id === value.slice(6));
            setSelectedPositionId('');
            setSelectedWatchStockId(stock ? stock.id : '');
            setTargetPlanAction('sell');
            setSelectedPurchaseId(null);
            setIsPurchasesMenuOpen(false);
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
            setRateShares('');
            setAmount('');
            setPercentage('');
            setTargetBuyPrice(formatPriceInput(curPrice));
            setTargetShares('1');
            setCustomTargetSellPrice('');
            setTargetCurrency(normCur);
            setTargetDividendPerShare(divPerShare);
            setTargetTaxRate(getWithholdingTaxRate(stock));
            if (mode === 'target') {
                setIncludeDividend(divPerShare > 0);
            }
            if (!skipSync && isLinked && onEmitLinkedSelection) {
                onEmitLinkedSelection({
                    source: 'gain',
                    kind: 'stock',
                    stockId: stock.id,
                    price: curPrice > 0 ? curPrice : undefined,
                    currency: normCur
                });
            }
            return;
        }
        handleSelectPosition(value, skipSync);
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

    const applyCustomTargetSellPrice = (raw: string) => {
        setCustomTargetSellPrice(raw);
        const p = parseFloat(raw.replace(',', '.'));
        if (Number.isFinite(p) && p > 0 && targetSharesNum > 0 && targetBuyPriceNum > 0) {
            const evalRes = evaluateTargetSellAtPrice({
                shares: targetSharesNum,
                buyPrice: targetBuyPriceNum,
                sellPrice: p,
                currency: activeTargetCurrency,
                rates,
                fees: effectiveTargetFees,
                annualDividendCHFNet: targetAnnualDivCHFNet,
                annualDividendCHFGross: targetAnnualDivCHFGross,
                includeDividend: activeDividendMode,
                dividendYears: effectiveDividendYears,
                buyFxRate: effectiveBuyFxRate
            });
            if (evalRes) {
                setTargetReturnPct(evalRes.actualReturnPct.toFixed(2));
            }
            if (selectedEntry && !isTargetBuyMore) {
                emitSyncToShare(
                    targetShares,
                    targetBuyPrice,
                    isTargetPartialSell ? 'partialSell' : 'sell',
                    p
                );
            }
        }
    };

    const applyTargetReturnPct = (nextPctRaw: string) => {
        setCustomTargetSellPrice('');
        setTargetReturnPct(nextPctRaw);
        const pctNum = parseFloat(nextPctRaw.replace(',', '.'));
        if (selectedEntry && !isTargetBuyMore && Number.isFinite(pctNum) && targetSharesNum > 0 && targetBuyPriceNum > 0) {
            const solved = solveTargetSellPrice({
                shares: targetSharesNum,
                buyPrice: targetBuyPriceNum,
                currency: activeTargetCurrency,
                rates,
                fees: effectiveTargetFees,
                targetReturnPct: pctNum,
                annualDividendCHFNet: targetAnnualDivCHFNet,
                annualDividendCHFGross: targetAnnualDivCHFGross,
                includeDividend: activeDividendMode,
                dividendYears: effectiveDividendYears,
                buyFxRate: effectiveBuyFxRate
            });
            if (solved && solved.targetSellPrice > 0) {
                emitSyncToShare(
                    targetShares,
                    targetBuyPrice,
                    isTargetPartialSell ? 'partialSell' : 'sell',
                    Number(solved.targetSellPrice.toFixed(2))
                );
            }
        }
    };

    const handleSelectPurchaseLot = (lot: Purchase & { normPrice: number; dateLabel: string; shortDateLabel: string }) => {
        if (!selectedEntry) return;
        const shStr = String(Number(lot.shares.toFixed(5)));
        const priceStr = formatPriceInput(lot.normPrice);
        setSelectedPurchaseId(lot.id);
        setIsPurchasesMenuOpen(false);
        setTargetPlanAction('sell');
        setTargetShares(shStr);
        setTargetBuyPrice(priceStr);
        setRateShares(shStr);
        setOldRate(priceStr);

        // Falls ein eigener Ziel-Verkaufskurs gesetzt ist, Netto-Rendite direkt neu bewerten; sonst mit aktuellem Marktkurs/Zielrendite rechnen
        const sellPriceForEval = hasCustomTargetSellPrice
            ? customTargetSellPriceNum
            : (selectedCurrentPrice > 0 ? selectedCurrentPrice : 0);
        const lotFx = activeTargetCurrency !== 'CHF' && Number.isFinite(lot.fxRate) && lot.fxRate > 0
            ? lot.fxRate
            : undefined;
        const lotTs = lot.date ? new Date(lot.date).getTime() : NaN;
        const lotYears = Number.isFinite(lotTs)
            ? Math.max(0, (Date.now() - lotTs) / (365.25 * 24 * 60 * 60 * 1000))
            : 0;
        const nextDivYears = lotYears >= (1 / 365.25) ? lotYears : effectiveDividendYears;
        if (lotYears >= (1 / 365.25)) {
            setDividendHorizon('sinceBuy');
            if (isLinked && onEmitHorizonSync) {
                onEmitHorizonSync({
                    source: 'gain',
                    stockId: selectedEntry.stock.id,
                    horizon: 'sinceBuy',
                    purchaseDate: lot.date || null
                });
            }
        }
        if (sellPriceForEval > 0) {
            setCustomTargetSellPrice(formatPriceInput(sellPriceForEval));
            const divNative = effectiveTargetDivPerShare > 0 ? lot.shares * effectiveTargetDivPerShare : 0;
            const divGross = activeTargetCurrency === 'CHF' ? divNative : convertToCHF(divNative, activeTargetCurrency, rates);
            const divNet = divGross * (1 - Math.max(0, effectiveTargetTaxRate) / 100);
            const evalRes = evaluateTargetSellAtPrice({
                shares: lot.shares,
                buyPrice: lot.normPrice,
                sellPrice: sellPriceForEval,
                currency: activeTargetCurrency,
                rates,
                fees: effectiveTargetFees,
                annualDividendCHFNet: divNet,
                annualDividendCHFGross: divGross,
                includeDividend: activeDividendMode,
                dividendYears: nextDivYears,
                buyFxRate: lotFx
            });
            if (evalRes) {
                setTargetReturnPct(evalRes.actualReturnPct.toFixed(2));
            }
        } else {
            setCustomTargetSellPrice('');
        }

        const isPartialLot = lot.shares < selectedEntry.position.shares - 0.0001;
        emitSyncToShare(
            shStr,
            priceStr,
            isPartialLot ? 'partialSell' : 'sell',
            sellPriceForEval > 0 ? sellPriceForEval : undefined
        );
    };

    const handleResetToAveragePosition = () => {
        if (!selectedEntry) return;
        const allStr = String(selectedEntry.position.shares);
        const avgStr = formatPriceInput(normalizeStockPrice(selectedEntry.position.buyPriceAvg, selectedEntry.stock.currency));
        setSelectedPurchaseId(null);
        setIsPurchasesMenuOpen(false);
        setTargetPlanAction('sell');
        setTargetShares(allStr);
        setTargetBuyPrice(avgStr);
        setRateShares(allStr);
        setOldRate(avgStr);
        setCustomTargetSellPrice('');
        emitSyncToShare(allStr, avgStr, 'sell');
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

    const handleClear = async () => {
        const activeStock = selectedEntry?.stock || selectedWatchStock;
        if (activeStock) {
            if (isRefreshing) return;
            setIsRefreshing(true);
            try {
                const [quoteRes] = await Promise.all([
                    activeStock.symbol ? fetchStockQuote(activeStock.symbol).catch(() => null) : Promise.resolve(null),
                    refreshRates().catch(() => undefined)
                ]);
                let latestRawPrice = activeStock.currentPrice;
                if (quoteRes && !quoteRes.error && typeof quoteRes.price === 'number' && quoteRes.price > 0) {
                    latestRawPrice = quoteRes.price;
                    updateStock(activeStock.id, { currentPrice: quoteRes.price });
                }
                const latestCurPrice = normalizeStockPrice(latestRawPrice, activeStock.currency);
                const latestCurPriceStr = latestCurPrice > 0 ? formatPriceInput(latestCurPrice) : '';

                // Geladene Aktie / ETF bleibt erhalten – alle Werte auf den neuesten Stand bringen
                setTargetFees(null);
                if (selectedEntry) {
                    const avgBuy = normalizeStockPrice(selectedEntry.position.buyPriceAvg, selectedEntry.stock.currency);
                    const divPerShare = getAnnualDivPerShareForStock({ ...selectedEntry.stock, currentPrice: latestRawPrice });
                    const buyPriceForCalc = activePurchase ? activePurchase.normPrice : avgBuy;
                    const sharesForCalc = activePurchase ? activePurchase.shares : selectedEntry.position.shares;

                    setTargetDividendPerShare(divPerShare);
                    setTargetTaxRate(getWithholdingTaxRate(selectedEntry.stock));
                    setOldRate(formatPriceInput(buyPriceForCalc));
                    if (latestCurPriceStr) setNewRate(latestCurPriceStr);
                    setRateShares(String(sharesForCalc));
                    setAmount((selectedEntry.position.shares * avgBuy).toFixed(2));
                    if (avgBuy > 0 && latestCurPrice > 0) {
                        setPercentage((((latestCurPrice - avgBuy) / avgBuy) * 100).toFixed(2));
                    }

                    if (isTargetBuyMore) {
                        if (latestCurPriceStr) setTargetBuyPrice(latestCurPriceStr);
                        setCustomTargetSellPrice('');
                        emitSyncToShare(targetShares, latestCurPriceStr || targetBuyPrice, 'buyMore');
                    } else {
                        setTargetBuyPrice(formatPriceInput(buyPriceForCalc));
                        if (!activePurchase && !(targetSharesNum > 0)) {
                            setTargetShares(String(sharesForCalc));
                        }
                        if (hasCustomTargetSellPrice && latestCurPriceStr) {
                            applyCustomTargetSellPrice(latestCurPriceStr);
                        } else if (latestCurPrice > 0) {
                            emitSyncToShare(
                                targetShares || String(sharesForCalc),
                                formatPriceInput(buyPriceForCalc),
                                isTargetPartialSell ? 'partialSell' : 'sell',
                                latestCurPrice
                            );
                        }
                    }
                } else if (selectedWatchStock) {
                    const divPerShare = getAnnualDivPerShareForStock({ ...selectedWatchStock, currentPrice: latestRawPrice });
                    setTargetDividendPerShare(divPerShare);
                    setTargetTaxRate(getWithholdingTaxRate(selectedWatchStock));
                    if (latestCurPriceStr) {
                        setNewRate(latestCurPriceStr);
                        setTargetBuyPrice(latestCurPriceStr);
                    }
                    setCustomTargetSellPrice('');
                    emitSyncToShare(targetShares, latestCurPriceStr || targetBuyPrice, 'buy');
                }
            } finally {
                setIsRefreshing(false);
            }
            return;
        }

        // Kein Titel geladen: freie Eingaben leeren
        setSelectedPositionId('');
        setSelectedWatchStockId('');
        setTargetPlanAction('sell');
        setSelectedPurchaseId(null);
        setIsPurchasesMenuOpen(false);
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
            setCustomTargetSellPrice('');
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
                ? (newRateNum - oldRateNum) * effectiveRateShares
                : null;

            if (activeDividendMode && selectedEntry && positionGain !== null) {
                const costBase = oldRateNum * effectiveRateShares;
                const divPct = costBase > 0 ? (projectedDividend / costBase) * 100 : 0;
                const totalPct = percentageChange + divPct;
                const totalGain = positionGain + projectedDividend;
                const isTotalPositive = totalPct >= 0;

                result = (
                    <div className="text-center w-full">
                        <div>
                            <span className="text-xs font-medium text-foreground/90 mb-0.5 block">
                                Gesamtrendite · {horizonShortLabel}
                            </span>
                            <span className={cn(
                                "text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block",
                                isTotalPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                            )}>
                                {isTotalPositive ? '+' : ''}{totalPct.toFixed(2)} %
                            </span>
                            <div className="mt-1.5 mx-auto w-fit grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-[13px] leading-snug">
                                <span className="text-left text-foreground/90">Kurs</span>
                                <span className={cn(
                                    "text-right font-mono tabular-nums font-semibold",
                                    percentageChange >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                )}>
                                    {percentageChange >= 0 ? '+' : ''}{percentageChange.toFixed(2)} %
                                </span>
                                <span className="text-left text-foreground/90">Dividende</span>
                                <span className="text-right font-mono tabular-nums font-semibold text-green-600 dark:text-green-400">
                                    +{divPct.toFixed(2)} %
                                </span>
                            </div>
                        </div>
                        <div className="pt-1.5 mt-1.5 border-t border-slate-300/70 dark:border-slate-700/70">
                            <span className="text-xs font-medium text-foreground/90 mb-0.5 block">
                                {totalGain >= 0 ? 'Gesamtgewinn' : 'Gesamtverlust'} · {formatSharesLabel(effectiveRateShares)} Stk.
                            </span>
                            <span className={cn(
                                "text-base font-bold font-mono tabular-nums leading-tight block",
                                totalGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                            )}>
                                {totalGain >= 0 ? '+' : ''}{formatNumber(totalGain)} <span className="text-xs font-sans font-normal text-foreground/90">{selectedCurrency}</span>
                            </span>
                            {isRatePartialSell && (
                                <span className="mt-1 block text-xs font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                                    Restbestand · {formatSharesLabel(remainingRateShares)} Stk.
                                </span>
                            )}
                        </div>
                    </div>
                );
            } else {
                const isPositive = percentageChange >= 0;
                result = (
                    <div className={cn("text-center w-full", positionGain !== null && "space-y-3")}>
                        <div>
                            <span className="text-xs font-medium text-foreground/90 mb-1 block">Veränderung</span>
                            <span className={cn(
                                "text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block",
                                isPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                            )}>
                                {isPositive ? '+' : ''}{percentageChange.toFixed(2)} %
                            </span>
                        </div>
                        {positionGain !== null && (
                            <div className="pt-2 border-t border-slate-300/70 dark:border-slate-700/70">
                                <span className="text-xs font-medium text-foreground/90 mb-1 block">
                                    {positionGain >= 0 ? 'Gewinn' : 'Verlust'} · {formatSharesLabel(effectiveRateShares)} Stk.
                                </span>
                                <span className={cn(
                                    "text-base font-bold font-mono tabular-nums leading-tight block",
                                    positionGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                )}>
                                    {positionGain >= 0 ? '+' : ''}{formatNumber(positionGain)} <span className="text-xs font-sans font-normal text-foreground/90">{selectedCurrency}</span>
                                </span>
                                {isRatePartialSell && (
                                    <span className="mt-1 block text-xs font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                                        Restbestand · {formatSharesLabel(remainingRateShares)} Stk.
                                    </span>
                                )}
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
                            <span className="text-xs font-medium text-foreground/90 mb-0.5 block">
                                {isPositive ? 'Gesamtgewinn' : 'Gesamtverlust'} · {horizonShortLabel}
                            </span>
                            <span className={cn(
                                "text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block",
                                isPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                            )}>
                                {isPositive ? '+' : ''}{formatNumber(totalGain)}
                                {selectedCurrency && (
                                    <span className="text-xs font-sans font-normal text-foreground/90 ml-1">{selectedCurrency}</span>
                                )}
                            </span>
                            <div className="mt-1.5 mx-auto w-fit grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-[13px] leading-snug">
                                <span className="text-left text-foreground/90">Kurs</span>
                                <span className={cn(
                                    "text-right font-mono tabular-nums font-semibold",
                                    gain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                                )}>
                                    {gain >= 0 ? '+' : ''}{formatNumber(gain)}
                                </span>
                                <span className="text-left text-foreground/90">Dividende</span>
                                <span className="text-right font-mono tabular-nums font-semibold text-green-600 dark:text-green-400">
                                    +{formatNumber(projectedDividend)}
                                </span>
                            </div>
                        </div>
                        <div className="pt-1.5 mt-1.5 border-t border-slate-300/70 dark:border-slate-700/70">
                            <span className="text-xs font-medium text-foreground/90 mb-0.5 block">
                                Gesamtwert · {totalReturnPct >= 0 ? '+' : ''}{totalReturnPct.toFixed(2)} %
                            </span>
                            <span className="text-base font-bold font-mono tabular-nums leading-tight text-foreground block">
                                {formatNumber(totalValue)}
                                {selectedCurrency && (
                                    <span className="text-xs font-sans font-normal text-foreground/90 ml-1">{selectedCurrency}</span>
                                )}
                            </span>
                        </div>
                    </div>
                );
            } else {
                result = (
                    <div className="text-center space-y-3 w-full">
                        <div>
                            <span className="text-xs font-medium text-foreground/90 mb-1 block">
                                {isPositive ? 'Gewinn' : 'Verlust'}
                            </span>
                            <span className={cn(
                                "text-2xl font-bold tracking-tight font-mono tabular-nums leading-tight block",
                                isPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
                            )}>
                                {isPositive ? '+' : ''}{formatNumber(gain)}
                                {selectedCurrency && (
                                    <span className="text-xs font-sans font-normal text-foreground/90 ml-1">{selectedCurrency}</span>
                                )}
                            </span>
                        </div>
                        <div className="pt-2 border-t border-slate-300/70 dark:border-slate-700/70">
                            <span className="text-xs font-medium text-foreground/90 mb-1 block">Neuer Wert</span>
                            <span className="text-base font-bold font-mono tabular-nums leading-tight text-foreground block">
                                {formatNumber(totalValue)}
                                {selectedCurrency && (
                                    <span className="text-xs font-sans font-normal text-foreground/90 ml-1">{selectedCurrency}</span>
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
            const displayedTargetSellNum = hasCustomTargetSellPrice
                ? customTargetSellPriceNum
                : targetSolution.targetSellPrice;
            const isTargetAtCurrentPrice = selectedCurrentPrice > 0 && Math.abs(displayedTargetSellNum - selectedCurrentPrice) < 0.01;
            const isTargetAtSellLimit = selectedSellLimit !== null && Math.abs(displayedTargetSellNum - selectedSellLimit) < 0.01;
            result = (
                <div className="w-full text-center">
                    <div>
                        <div className="flex items-center justify-between gap-1.5 mb-1">
                            <span className="text-xs font-medium text-foreground/90 whitespace-nowrap">
                                Ziel-Verkaufskurs
                            </span>
                            {(selectedCurrentPrice > 0 || selectedSellLimit !== null) && (
                                <div className="inline-flex items-center gap-1 shrink-0">
                                    {selectedCurrentPrice > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => applyCustomTargetSellPrice(formatPriceInput(selectedCurrentPrice))}
                                            title={`Aktuellen Marktkurs ${formatPriceInput(selectedCurrentPrice)} ${activeTargetCurrency} als Verkaufskurs laden`}
                                            className={cn(
                                                "h-5 px-1.5 py-0 rounded border text-xs font-semibold inline-flex items-center justify-center leading-normal whitespace-nowrap transition-colors cursor-pointer",
                                                isTargetAtCurrentPrice
                                                    ? "bg-emerald-100 dark:bg-emerald-500/20 border-emerald-600/60 dark:border-emerald-400/70 text-emerald-900 dark:text-emerald-300"
                                                    : "bg-background/70 hover:bg-muted border-slate-300 dark:border-slate-700/80 text-foreground/90 hover:text-foreground"
                                            )}
                                        >
                                            Aktuell
                                        </button>
                                    )}
                                    {selectedSellLimit !== null && (
                                        <button
                                            type="button"
                                            onClick={() => applyCustomTargetSellPrice(formatPriceInput(selectedSellLimit))}
                                            title={`Verkaufslimit ${formatPriceInput(selectedSellLimit)} ${activeTargetCurrency} als Verkaufskurs laden`}
                                            className={cn(
                                                "h-5 px-1.5 py-0 rounded border text-xs font-semibold inline-flex items-center justify-center leading-normal whitespace-nowrap transition-colors cursor-pointer",
                                                isTargetAtSellLimit
                                                    ? "bg-amber-100 dark:bg-amber-500/20 border-amber-600/60 dark:border-amber-400/70 text-amber-900 dark:text-amber-300"
                                                    : "bg-background/70 hover:bg-muted border-slate-300 dark:border-slate-700/80 text-foreground/90 hover:text-foreground"
                                            )}
                                        >
                                            Limit
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                        <div className="relative w-full">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-foreground/90 pointer-events-none select-none whitespace-nowrap">
                                {formatSharesLabel(targetSharesNum)} Stk. ×
                            </span>
                            <input
                                type="number"
                                inputMode="decimal"
                                step="any"
                                value={hasCustomTargetSellPrice
                                    ? customTargetSellPrice
                                    : (targetSolution.coveredByDividendOnly ? '0.00' : targetSolution.targetSellPrice.toFixed(2))}
                                onChange={(e) => applyCustomTargetSellPrice(e.target.value)}
                                onFocus={(e) => e.target.select()}
                                onKeyDown={preventArrowStep}
                                title="Eigenen Ziel-Verkaufskurs eintippen – rechnet sofort Netto-Rendite, Gebühren und Reingewinn aus"
                                className={cn(
                                    "w-full h-10 pl-[76px] pr-10 py-0 text-base font-bold tracking-tight font-mono tabular-nums text-right rounded-lg bg-background/90 border focus:outline-none focus:ring-2 focus:ring-primary/30 no-spinner transition-colors",
                                    isTargetAtSellLimit
                                        ? "border-amber-500/60 dark:border-amber-400/60 text-amber-600 dark:text-amber-400"
                                        : matchLimitToneCls(
                                            displayedTargetSellNum,
                                            isProfitPos
                                                ? "border-slate-300 dark:border-slate-700/80 text-emerald-600 dark:text-emerald-400"
                                                : "border-slate-300 dark:border-slate-700/80 text-rose-600 dark:text-rose-400"
                                        )
                                )}
                            />
                            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-sans font-semibold text-foreground/90 pointer-events-none">
                                {activeTargetCurrency}
                            </span>
                        </div>
                        {targetSolution.coveredByDividendOnly ? (
                            <span className="text-xs font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 block mt-1">
                                Ziel über Dividende erreicht
                            </span>
                        ) : (
                            <div className="mt-1 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-xs tabular-nums">
                                <span className={cn(
                                    "whitespace-nowrap font-semibold",
                                    isGainPos ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                )}>
                                    <span className="font-sans font-medium text-foreground/90">Kurs </span>
                                    <span className="font-mono">{isGainPos ? '+' : ''}{targetSolution.priceGainPct.toFixed(2)} %</span>
                                </span>
                                <span className="text-muted-foreground/60">·</span>
                                <span className={cn(
                                    "whitespace-nowrap font-semibold",
                                    isProfitPos ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                )}>
                                    <span className="font-sans font-medium text-foreground/90">Netto </span>
                                    <span className="font-mono">{targetSolution.actualReturnPct >= 0 ? '+' : ''}{targetSolution.actualReturnPct.toFixed(2)} %</span>
                                </span>
                            </div>
                        )}
                    </div>

                    <div className="mt-2 pt-2 border-t border-slate-300 dark:border-slate-700/80 space-y-1 text-xs tabular-nums">
                        <div
                            className="flex items-center justify-between gap-2"
                            title={isTargetPartialSell
                                ? `Anteiliger Kaufwert ${formatNumber(targetSolution.buyVolumeCHF)} CHF + anteilige Kaufgebühren ${formatNumber(targetSolution.buyFeesCHF)} CHF für ${formatSharesLabel(targetSharesNum)} von ${formatSharesLabel(ownedSharesCount)} Stk.`
                                : `Kaufvolumen ${formatNumber(targetSolution.buyVolumeCHF)} CHF + Kaufgebühren ${formatNumber(targetSolution.buyFeesCHF)} CHF`}
                        >
                            <span className="text-foreground/90 whitespace-nowrap">
                                {activePurchase
                                    ? `Einstand · ${activePurchase.shortDateLabel}`
                                    : isTargetPartialSell
                                        ? 'Anteil Einstand'
                                        : isTargetFullSell
                                            ? 'Einstand Total'
                                            : 'Investition Total'}
                            </span>
                            <span className="font-mono font-semibold text-foreground whitespace-nowrap">
                                {formatNumber(targetSolution.investTotalCHF)} CHF
                            </span>
                        </div>
                        {activeTargetCurrency !== 'CHF' && Math.abs(targetSolution.fxImpactCHF) >= 0.5 && (
                            <div
                                className="flex items-center justify-between gap-2"
                                title={`Kauf-Wechselkurs ${targetSolution.buyEffectiveRateToCHF.toFixed(4)} → Verkaufs-Wechselkurs inkl. FX-Marge ${targetSolution.sellEffectiveRateToCHF.toFixed(4)} CHF / ${activeTargetCurrency}`}
                            >
                                <span className="text-foreground/90 whitespace-nowrap">
                                    FX {targetSolution.buyEffectiveRateToCHF.toFixed(3)} → {targetSolution.sellEffectiveRateToCHF.toFixed(3)}
                                </span>
                                <span className={cn(
                                    "font-mono font-semibold whitespace-nowrap",
                                    targetSolution.fxImpactCHF >= 0
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-rose-600 dark:text-rose-400"
                                )}>
                                    {targetSolution.fxImpactCHF >= 0 ? '+' : ''}{formatNumber(targetSolution.fxImpactCHF)} CHF
                                </span>
                            </div>
                        )}
                        {showDivSplit && (
                            <div
                                className="flex items-center justify-between gap-2"
                                title={`Verkaufsvolumen ${formatNumber(targetSolution.sellVolumeCHF)} CHF minus Verkaufsgebühren ${formatNumber(targetSolution.sellFeesCHF)} CHF`}
                            >
                                <span className="text-foreground/90 whitespace-nowrap">Verkauf nach Geb.</span>
                                <span className="font-mono text-foreground whitespace-nowrap">
                                    {formatNumber(targetSolution.netProceedsCHF)} CHF
                                </span>
                            </div>
                        )}
                        {showDivSplit && (
                            <div
                                className="flex items-center justify-between gap-2"
                                title={effectiveHorizon === 'sinceBuy'
                                    ? `Anteilige Netto-Dividende seit Kauf${activePurchase ? ` am ${activePurchase.dateLabel}` : ''} · ca. ${holdingDurationShort}${effectiveTargetTaxRate > 0 ? ` · nach ${effectiveTargetTaxRate} % QSt` : ''} · Brutto ${formatNumber(targetSolution.dividendsGrossCHF)} CHF`
                                    : effectiveTargetTaxRate > 0
                                        ? `Netto nach ${effectiveTargetTaxRate} % QSt · Brutto ${formatNumber(targetSolution.dividendsGrossCHF)} CHF`
                                        : `Dividende über ${effectiveDividendYears} Jahre`}
                            >
                                <span className="text-foreground/90 whitespace-nowrap">
                                    {effectiveHorizon === 'sinceBuy'
                                        ? `Div. seit Kauf · ${holdingDurationShort}`
                                        : effectiveTargetTaxRate > 0
                                            ? `Div. Netto · ${effectiveDividendYears} J`
                                            : `Dividende · ${effectiveDividendYears} J`}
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
                            <span className="text-foreground/90 whitespace-nowrap">Gebühren Total</span>
                            <span className="font-mono font-semibold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                                -{formatNumber(targetSolution.totalFeesCHF)} CHF
                            </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1.5 mt-1 border-t border-slate-300 dark:border-slate-700/80">
                            <span className="font-semibold text-foreground whitespace-nowrap">
                                {showDivSplit ? 'Netto inkl. Div.' : 'Netto Erlös'}
                            </span>
                            <span className="font-mono font-bold text-foreground whitespace-nowrap">
                                {formatNumber(targetSolution.totalEndValueCHF)} CHF
                            </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground whitespace-nowrap">
                                {isProfitPos ? 'Reingewinn' : 'Verlust'}
                            </span>
                            <span className={cn(
                                "font-mono font-bold whitespace-nowrap",
                                isProfitPos ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                            )}>
                                {isProfitPos ? '+' : ''}{formatNumber(targetSolution.netProfitCHF)} CHF
                            </span>
                        </div>
                        {targetSolution.breakEvenPrice > 0 && (() => {
                            const bePrice = targetSolution.breakEvenPrice;
                            const missingAbs = bePrice - displayedTargetSellNum;
                            const missingPct = displayedTargetSellNum > 0 ? (missingAbs / displayedTargetSellNum) * 100 : 0;
                            const bePctFromBuy = targetBuyPriceNum > 0 ? ((bePrice - targetBuyPriceNum) / targetBuyPriceNum) * 100 : 0;
                            return (
                                <div className="pt-1 mt-1 border-t border-slate-300/60 dark:border-slate-700/60 space-y-0.5">
                                    <div
                                        className="flex items-center justify-between gap-2"
                                        title={`Ab ${formatNumber(bePrice)} ${activeTargetCurrency} · ${bePctFromBuy >= 0 ? '+' : ''}${bePctFromBuy.toFixed(2)} % zum Kaufkurs · sind Gebühren und Wechselkurs gedeckt · Klick lädt diesen Kurs`}
                                    >
                                        <span className="text-foreground/90 whitespace-nowrap">Im Gewinn ab</span>
                                        <button
                                            type="button"
                                            onClick={() => applyCustomTargetSellPrice(formatPriceInput(bePrice))}
                                            className="font-mono font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer whitespace-nowrap"
                                        >
                                            {formatNumber(bePrice)} {activeTargetCurrency}
                                        </button>
                                    </div>
                                    {missingAbs > 0.005 && (
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-foreground/85 whitespace-nowrap">Noch bis Plus</span>
                                            <span className="font-mono font-semibold text-amber-600 dark:text-amber-300 whitespace-nowrap">
                                                +{formatNumber(missingAbs)} {activeTargetCurrency} · +{missingPct.toFixed(1)} %
                                            </span>
                                        </div>
                                    )}
                                </div>
                            );
                        })()}
                        {isTargetPartialSell && (
                            <div
                                className="flex items-center justify-between gap-2 pt-1 mt-1 border-t border-slate-300/60 dark:border-slate-700/60"
                                title={`Nach Verkauf von ${formatSharesLabel(targetSharesNum)} Stk. verbleiben ${formatSharesLabel(remainingTargetShares)} Stk. im Bestand`}
                            >
                                <span className="text-foreground/90 whitespace-nowrap">Restbestand</span>
                                <span className="font-mono font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                                    {formatSharesLabel(remainingTargetShares)} Stk.
                                </span>
                            </div>
                        )}
                        {blendedAfterBuyMore && (
                            <div
                                className="flex items-center justify-between gap-2 pt-1 mt-1 border-t border-slate-300/60 dark:border-slate-700/60"
                                title={`Nach Zukauf von ${formatSharesLabel(targetSharesNum)} Stk. zu ${formatNumber(targetBuyPriceNum)} ${activeTargetCurrency} ergibt sich ein neuer Bestand von ${formatSharesLabel(blendedAfterBuyMore.totalShares)} Stk. mit Ø ${formatNumber(blendedAfterBuyMore.newAvg)} ${activeTargetCurrency}`}
                            >
                                <span className="text-foreground/90 whitespace-nowrap">Neuer Bestand</span>
                                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                                    {formatSharesLabel(blendedAfterBuyMore.totalShares)} Stk. · Ø {formatNumber(blendedAfterBuyMore.newAvg)} {activeTargetCurrency}
                                </span>
                            </div>
                        )}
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
    const canOpenOrderBook = mode === 'target'
        ? (canSimulateSell || canSimulateBuyTarget)
        : canSimulateSell;

    const handleToggleOrderBookForm = () => {
        if (!canOpenOrderBook) return;
        setShowOrderBookForm(prev => {
            const next = !prev;
            if (next) {
                if (mode === 'target') {
                    if (!targetSolution) {
                        setOrderBookChoice('buy');
                    } else if (selectedEntry && !isTargetBuyMore) {
                        setOrderBookChoice('sell');
                    } else {
                        setOrderBookChoice('both');
                    }
                }
                window.setTimeout(() => {
                    orderFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }, 40);
            }
            return next;
        });
    };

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
        if (mode !== 'target') {
            if (!selectedEntry || !simulatedSellPrice || simulatedSellPrice <= 0) return;
            const { stock, position } = selectedEntry;
            const sellShares = mode === 'rate' && effectiveRateShares > 0 ? effectiveRateShares : position.shares;
            const sellLimit = Number(simulatedSellPrice.toFixed(2));
            const sellVolNative = sellShares * sellLimit;
            const sellVolCHF = selectedCurrency === 'CHF' ? sellVolNative : convertToCHF(sellVolNative, selectedCurrency, rates);
            const resolvedBroker = (position.broker || simulatorState.simBroker || '').trim();
            const isCryptoAsset = isSpotCryptoSymbol(stock.symbol || '');
            const feeCalc = resolvedBroker
                ? calculateOrderFeesCHF(sellVolCHF, {
                    broker: resolvedBroker,
                    isCrypto: isCryptoAsset,
                    defaultStampDuty: isCryptoAsset ? 0 : getStampDutyPercentForAsset(stock),
                    forceBrokerPreset: true
                })
                : null;
            const sellFeesCHF = feeCalc ? feeCalc.totalFeesCHF : 0;
            const netProceedsCHF = Number(Math.max(0, sellVolCHF - sellFeesCHF).toFixed(2));
            const isAcc = stock.distributionPolicy === 'accumulating';
            const stockFreq = stock.dividendFrequency && stock.dividendFrequency !== 'none' ? stock.dividendFrequency : 'annually';
            const divPerShare = isAcc ? 0 : getAnnualDivPerShareForStock(stock);
            addOrderBookEntry({
                validUntil: orderBookValidUntil,
                mode: 'sell',
                stockId: stock.id,
                stockName: stock.name,
                stockSymbol: stock.symbol,
                stockIsin: stock.isin || '',
                shares: sellShares,
                limitPrice: sellLimit,
                currency: selectedCurrency || 'CHF',
                volumeNative: Number(sellVolNative.toFixed(2)),
                volumeCHF: Number(sellVolCHF.toFixed(2)),
                totalFeesCHF: sellFeesCHF,
                totalInvestOrProceedsCHF: netProceedsCHF,
                broker: resolvedBroker || undefined,
                tranche: orderBookTranche || undefined,
                dividendPerShare: divPerShare,
                dividendFrequency: isAcc ? undefined : stockFreq,
                distributionPolicy: isAcc ? 'accumulating' : 'distributing',
                grossYield: 0,
                netYield: 0,
                taxRate: getWithholdingTaxRate(stock),
                annualDividendCHF: 0,
                annualDividendNative: 0,
                feesConfig: feeCalc?.feesConfig
            });
            setShowOrderBookForm(false);
            setOrderBookSavedLabel('Verkauf gespeichert');
            window.setTimeout(() => setOrderBookSavedLabel(null), 2600);
            return;
        }

        if (!targetAssetForSim || !(targetSharesNum > 0) || !(targetBuyPriceNum > 0)) return;
        const effectiveChoice = targetSolution ? orderBookChoice : 'buy';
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
        const sellValidUntil = effectiveChoice === 'both'
            ? ''
            : orderBookValidUntil;

        const buyLimit = Number(targetBuyPriceNum.toFixed(2));
        const sellLimit = targetSolution ? Number(targetSolution.targetSellPrice.toFixed(2)) : 0;
        const buyVolNative = targetSharesNum * buyLimit;
        const buyVolCHF = targetSolution
            ? targetSolution.buyVolumeCHF
            : (activeTargetCurrency === 'CHF' ? buyVolNative : convertToCHF(buyVolNative, activeTargetCurrency, rates));
        const buyFeesCHF = targetSolution
            ? targetSolution.buyFeesCHF
            : (calculateOrderFeesCHF(buyVolCHF, {
                broker: resolvedBroker || undefined,
                feesConfig: effectiveTargetFees,
                isCrypto: isSpotCryptoSymbol(stockSymbol),
                defaultStampDuty: effectiveTargetFees.stampDutyPercent
            })?.totalFeesCHF ?? 0);
        const buyTotalCHF = targetSolution
            ? targetSolution.investTotalCHF
            : Number((buyVolCHF + buyFeesCHF).toFixed(2));
        const sellVolNative = targetSharesNum * sellLimit;
        const annualDivNative = isAcc ? 0 : targetSharesNum * effectiveTargetDivPerShare;
        const grossYield = buyLimit > 0 && !isAcc ? (effectiveTargetDivPerShare / buyLimit) * 100 : 0;
        const netYield = buyTotalCHF > 0 && !isAcc
            ? (targetAnnualDivCHFNet / buyTotalCHF) * 100
            : 0;

        // Add Sell first so Buy appears right on top followed by its paired Sell order
        if (targetSolution && (effectiveChoice === 'both' || effectiveChoice === 'sell') && sellLimit > 0) {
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
                tranche: orderBookTranche || undefined,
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

        if (effectiveChoice === 'both' || effectiveChoice === 'buy') {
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
                volumeCHF: buyVolCHF,
                totalFeesCHF: buyFeesCHF,
                totalInvestOrProceedsCHF: buyTotalCHF,
                broker: resolvedBroker || undefined,
                tranche: orderBookTranche || undefined,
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
        const savedText = effectiveChoice === 'both'
            ? 'Kauf & Verkauf gespeichert'
            : effectiveChoice === 'buy'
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
            shares: mode === 'rate' && effectiveRateShares > 0 ? effectiveRateShares : position.shares,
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

    const hasLoadedTargetStock = Boolean(selectedEntry || selectedWatchStock || targetCustomMeta);

    return (
        <div className={cn("bg-card rounded-xl border border-slate-300 dark:border-slate-700/80 p-5 min-[1840px]:max-[1919px]:px-4 shadow-sm flex flex-col", className)}>
            <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-2 min-h-[42px] mb-3 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                    <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
                        <Calculator className="size-4" />
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-base font-semibold leading-tight whitespace-nowrap">Gewinn Rechner</h3>
                        <p className="text-xs text-foreground/90 truncate">
                            {mode === 'rate'
                                ? 'Kurs & Rendite'
                                : mode === 'value'
                                    ? 'Betrag & Prozent'
                                    : isTargetBuyMore
                                        ? 'Zukauf & Zielkurs'
                                        : selectedEntry
                                            ? 'Verkauf & Teilverkauf'
                                            : hasLoadedTargetStock
                                                ? 'Neukauf & Zielkurs'
                                                : 'Zielkurs & Rendite'}
                        </p>
                    </div>
                </div>

                {/* Mode Switcher & Clear */}
                <div className="flex items-center gap-1 shrink-0">
                    <div className="inline-flex bg-muted/50 rounded-lg p-0.5 gap-0.5">
                        <button
                            type="button"
                            onClick={() => handleSwitchMode('rate')}
                            title="Rendite in % und Gewinn zwischen Kauf- und Verkaufskurs berechnen"
                            className={cn(
                                "h-7 inline-flex items-center justify-center leading-normal px-1.5 py-0 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                                mode === 'rate'
                                    ? "bg-background text-foreground shadow-sm border border-border/70"
                                    : "text-foreground/90 hover:text-foreground border border-transparent"
                            )}
                        >
                            Kurs → %
                        </button>
                        <button
                            type="button"
                            onClick={() => handleSwitchMode('value')}
                            title="Neuen Gesamtwert aus Betrag und Prozentsteigerung berechnen"
                            className={cn(
                                "h-7 inline-flex items-center justify-center leading-normal px-1.5 py-0 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                                mode === 'value'
                                    ? "bg-background text-foreground shadow-sm border border-border/70"
                                    : "text-foreground/90 hover:text-foreground border border-transparent"
                            )}
                        >
                            Wert + %
                        </button>
                        <button
                            type="button"
                            onClick={() => handleSwitchMode('target')}
                            title="Zielkurs, Gebühren und Netto-Rendite planen"
                            className={cn(
                                "h-7 inline-flex items-center justify-center leading-normal px-1.5 py-0 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                                mode === 'target'
                                    ? "bg-background text-foreground shadow-sm border border-border/70"
                                    : "text-foreground/90 hover:text-foreground border border-transparent"
                            )}
                        >
                            Verkaufsziel
                        </button>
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
                            title={isLinked ? 'Gekoppelt · Titel, Aktionen & Zeitraum synchron · Klick zum Trennen' : 'Getrennt · Klick zum Koppeln aller Rechner'}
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
                                ? "border-slate-300 dark:border-slate-700/80 bg-card hover:bg-muted text-foreground/90 hover:text-foreground cursor-pointer"
                                : "border-slate-300/50 dark:border-slate-700/40 bg-muted/20 text-muted-foreground/40 cursor-not-allowed"
                        )}
                        title={selectedEntry || selectedWatchStock
                            ? 'Aktuellen Kurs, Wechselkurs und Werte aktualisieren · geladener Titel bleibt erhalten'
                            : 'Eingaben leeren'}
                        aria-label={selectedEntry || selectedWatchStock ? 'Werte aktualisieren' : 'Eingaben leeren'}
                    >
                        <RotateCcw className={cn("size-3.5", isRefreshing && "animate-spin")} />
                    </button>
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
                                : "bg-muted/40 hover:bg-muted border-slate-300 dark:border-slate-700/80 text-foreground/90 hover:text-foreground"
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
                            "h-8 inline-flex items-center justify-center leading-normal px-2.5 py-0 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0",
                            isAtSellLimit
                                ? "bg-amber-500/15 border-amber-500/50 text-amber-600 dark:text-amber-400"
                                : "bg-muted/40 hover:bg-muted border-slate-300 dark:border-slate-700/80 text-foreground/90 hover:text-foreground"
                        )}
                    >
                        Ziel
                    </button>
                )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-stretch min-w-0">

                {/* Inputs Container */}
                <div className="flex flex-col gap-3 min-w-0">
                    {mode === 'rate' ? (
                        <>
                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80 flex-1 flex flex-col justify-center">
                                {selectedEntry ? (() => {
                                    const halfRateShares = Math.max(1, Math.round(selectedEntry.position.shares / 2));
                                    const isRateHalfActive = selectedEntry.position.shares > 1 && Math.abs(effectiveRateShares - halfRateShares) < 0.0001;
                                    const isRateAllActive = Math.abs(effectiveRateShares - selectedEntry.position.shares) < 0.0001;
                                    return (
                                        <div>
                                            <div className="h-5 mb-1.5 flex items-center justify-between gap-2">
                                                <span className="text-xs leading-5 font-semibold text-foreground whitespace-nowrap tabular-nums">
                                                    Bestand · {formatSharesLabel(selectedEntry.position.shares)} Stk.
                                                </span>
                                                {selectedEntry.position.shares > 1 && (
                                                    <div className="inline-flex items-center gap-1 shrink-0">
                                                        <button
                                                            type="button"
                                                            aria-pressed={isRateHalfActive}
                                                            onClick={() => setRateShares(String(halfRateShares))}
                                                            title="50 % vom Bestand für Teilverkauf"
                                                            className={cn(
                                                                "h-5 px-1.5 py-0 rounded border text-xs font-mono tabular-nums inline-flex items-center justify-center leading-normal whitespace-nowrap transition-colors cursor-pointer",
                                                                isRateHalfActive
                                                                    ? "bg-amber-100 dark:bg-amber-500/20 border-amber-600/60 dark:border-amber-400/70 text-amber-900 dark:text-amber-300 font-semibold"
                                                                    : "bg-background/70 hover:bg-muted border-slate-300 dark:border-slate-700/80 text-foreground/90 hover:text-foreground font-medium"
                                                            )}
                                                        >
                                                            50 %
                                                        </button>
                                                        <button
                                                            type="button"
                                                            aria-pressed={isRateAllActive}
                                                            onClick={() => setRateShares(String(selectedEntry.position.shares))}
                                                            title="Gesamter Bestand"
                                                            className={cn(
                                                                "h-5 px-1.5 py-0 rounded border text-xs inline-flex items-center justify-center leading-normal whitespace-nowrap transition-colors cursor-pointer",
                                                                isRateAllActive
                                                                    ? "bg-rose-100 dark:bg-rose-500/20 border-rose-600/60 dark:border-rose-400/70 text-rose-900 dark:text-rose-300 font-semibold"
                                                                    : "bg-background/70 hover:bg-muted border-slate-300 dark:border-slate-700/80 text-foreground/90 hover:text-foreground font-medium"
                                                            )}
                                                        >
                                                            Alle
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                            <div className="h-4 mb-1 flex items-center justify-between gap-2">
                                                <label className="text-xs leading-4 font-medium text-foreground/90 whitespace-nowrap">
                                                    Verkauf · Stk.
                                                </label>
                                                <label className="text-xs leading-4 font-medium text-foreground/90 whitespace-nowrap">
                                                    {selectedCurrency ? `Ø Kaufkurs · ${selectedCurrency}` : 'Ø Kaufkurs'}
                                                </label>
                                            </div>
                                            <div className="grid grid-cols-2 gap-2">
                                                <input
                                                    type="number"
                                                    inputMode="decimal"
                                                    value={rateShares}
                                                    onChange={(e) => setRateShares(e.target.value)}
                                                    onKeyDown={preventArrowStep}
                                                    placeholder={String(selectedEntry.position.shares)}
                                                    className={cn(
                                                        "w-full h-10 px-2.5 py-0 text-base font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner transition-colors",
                                                        isRatePartialSell
                                                            ? "border-amber-500/60 dark:border-amber-400/60 text-amber-800 dark:text-amber-300"
                                                            : "border-slate-300 dark:border-slate-700/80"
                                                    )}
                                                />
                                                <div className="relative">
                                                    <input
                                                        type="number"
                                                        inputMode="decimal"
                                                        value={oldRate}
                                                        onChange={(e) => setOldRate(e.target.value)}
                                                        onKeyDown={preventArrowStep}
                                                        placeholder="0.00"
                                                        className="w-full h-10 pl-2.5 pr-7 py-0 text-base font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                                    />
                                                    {oldRate !== '' && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setOldRate('')}
                                                            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-foreground/90 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                                            title="Feld leeren"
                                                            aria-label="Kaufkurs leeren"
                                                        >
                                                            <X className="size-3.5" />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })() : (
                                    <>
                                        <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                            <label className="text-xs leading-5 font-medium text-foreground/90 truncate">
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
                                                className="w-full h-10 pl-3 pr-8 py-0 text-base font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                            />
                                            {oldRate !== '' && (
                                                <button
                                                    type="button"
                                                    onClick={() => setOldRate('')}
                                                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-foreground/90 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                                    title="Feld leeren"
                                                    aria-label="Kaufkurs leeren"
                                                >
                                                    <X className="size-3.5" />
                                                </button>
                                            )}
                                        </div>
                                    </>
                                )}
                            </div>

                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80 flex-1 flex flex-col justify-center">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-foreground/90 truncate">
                                        {selectedCurrency ? `Ziel- / Verkaufskurs · ${selectedCurrency}` : 'Ziel- / Verkaufskurs'}
                                    </label>
                                    {selectedCurrentPrice > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setNewRate(formatPriceInput(selectedCurrentPrice))}
                                            title={`Aktuellen Marktkurs ${formatPriceInput(selectedCurrentPrice)} ${selectedCurrency} laden`}
                                            className="h-5 px-1.5 py-0 rounded border border-slate-300 dark:border-slate-700/80 bg-background/70 hover:bg-muted text-xs font-medium text-foreground/90 hover:text-foreground inline-flex items-center justify-center leading-normal cursor-pointer shrink-0 whitespace-nowrap"
                                        >
                                            Aktuell
                                        </button>
                                    )}
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={newRate}
                                        onChange={(e) => setNewRate(e.target.value)}
                                        onKeyDown={preventArrowStep}
                                        placeholder="0.00"
                                        className="w-full h-10 pl-3 pr-8 py-0 text-base font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {newRate !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setNewRate('')}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-foreground/90 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Ziel- / Verkaufskurs leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </>
                    ) : mode === 'value' ? (
                        <>
                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80 flex-1 flex flex-col justify-center">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-foreground/90 truncate">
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
                                        className="w-full h-10 pl-3 pr-8 py-0 text-base font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    {amount !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setAmount('')}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-foreground/90 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                            title="Feld leeren"
                                            aria-label="Betrag leeren"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80 flex-1 flex flex-col justify-center">
                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1">
                                    <label className="text-xs leading-5 font-medium text-foreground/90 truncate">Wertsteigerung</label>
                                </div>
                                <div className="relative">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        value={percentage}
                                        onChange={(e) => setPercentage(e.target.value)}
                                        onFocus={(e) => e.target.select()}
                                        onKeyDown={preventArrowStep}
                                        placeholder="z.B. 25"
                                        className="w-full h-10 pl-3 pr-8 py-0 text-base font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner"
                                    />
                                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-sans font-semibold text-foreground/90 pointer-events-none select-none">
                                        %
                                    </span>
                                </div>
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80">
                                {(() => {
                                    const halfTargetShares = selectedEntry ? Math.max(1, Math.round(selectedEntry.position.shares / 2)) : 0;
                                    const ownedBuyAvgStr = selectedEntry
                                        ? formatPriceInput(normalizeStockPrice(selectedEntry.position.buyPriceAvg, selectedEntry.stock.currency))
                                        : '';
                                    const isTargetHalfActive = Boolean(
                                        selectedEntry &&
                                        !isTargetBuyMore &&
                                        selectedEntry.position.shares > 1 &&
                                        Number.isFinite(targetSharesNum) &&
                                        Math.abs(targetSharesNum - halfTargetShares) < 0.0001
                                    );
                                    const isTargetAllActive = Boolean(
                                        selectedEntry &&
                                        !isTargetBuyMore &&
                                        Number.isFinite(targetSharesNum) &&
                                        Math.abs(targetSharesNum - selectedEntry.position.shares) < 0.0001
                                    );
                                    return (
                                        <>
                                            {selectedEntry ? (
                                                <div className="mb-2 space-y-1.5">
                                                    <div className="h-5 flex items-center justify-between gap-1.5 relative" ref={purchasesMenuRef}>
                                                        <span className="text-xs leading-5 font-semibold text-foreground whitespace-nowrap tabular-nums">
                                                            Bestand · {formatSharesLabel(selectedEntry.position.shares)} Stk.
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => setIsPurchasesMenuOpen(v => !v)}
                                                            aria-expanded={isPurchasesMenuOpen}
                                                            title={positionPurchases.length > 0
                                                                ? 'Einzelnen Kauf als Grundlage laden oder Käufe bearbeiten'
                                                                : 'Position & Käufe bearbeiten'}
                                                            className={cn(
                                                                "h-5 px-1.5 py-0 rounded border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-normal whitespace-nowrap transition-colors cursor-pointer shrink-0",
                                                                activePurchase
                                                                    ? "bg-blue-100 dark:bg-blue-500/20 border-blue-500/60 dark:border-blue-400/70 text-blue-900 dark:text-blue-300"
                                                                    : "bg-background/80 hover:bg-muted border-slate-300 dark:border-slate-600/80 text-foreground/90 hover:text-foreground"
                                                            )}
                                                        >
                                                            <Layers className="size-3 shrink-0" />
                                                            <span>
                                                                {activePurchase
                                                                    ? activePurchase.shortDateLabel
                                                                    : positionPurchases.length > 0
                                                                        ? `Käufe · ${positionPurchases.length}`
                                                                        : 'Käufe'}
                                                            </span>
                                                            <ChevronDown className={cn("size-3 shrink-0 transition-transform", isPurchasesMenuOpen && "rotate-180")} />
                                                        </button>

                                                        {isPurchasesMenuOpen && (
                                                            <div className="absolute left-0 top-6 z-50 w-[290px] max-w-[calc(100vw-3rem)] rounded-xl border border-slate-300 dark:border-slate-600 bg-card shadow-xl p-1.5 space-y-1 text-xs">
                                                                <div className="px-2 py-1 flex items-center justify-between border-b border-slate-300/70 dark:border-slate-700/80">
                                                                    <span className="font-semibold text-foreground">Einzelne Käufe laden</span>
                                                                    <span className="text-foreground/80 tabular-nums">{positionPurchases.length} {positionPurchases.length === 1 ? 'Kauf' : 'Käufe'}</span>
                                                                </div>
                                                                {positionPurchases.length > 0 ? (
                                                                    <div className="max-h-52 overflow-y-auto space-y-1 py-0.5">
                                                                        {positionPurchases.map((lot, idx) => {
                                                                            const isLotSelected = activePurchase?.id === lot.id;
                                                                            return (
                                                                                <button
                                                                                    key={lot.id}
                                                                                    type="button"
                                                                                    onClick={() => handleSelectPurchaseLot(lot)}
                                                                                    className={cn(
                                                                                        "w-full text-left px-2 py-1.5 rounded-lg border transition-colors cursor-pointer space-y-0.5",
                                                                                        isLotSelected
                                                                                            ? "bg-blue-500/15 border-blue-500/60 text-foreground"
                                                                                            : "bg-background/50 hover:bg-muted border-slate-300/60 dark:border-slate-700/70 text-foreground"
                                                                                    )}
                                                                                >
                                                                                    <div className="flex items-center justify-between gap-2">
                                                                                        <div className="flex items-center gap-1.5 min-w-0">
                                                                                            <span className="font-mono font-semibold tabular-nums whitespace-nowrap">{lot.dateLabel}</span>
                                                                                            {idx === 0 && (
                                                                                                <span className="h-5 px-1.5 rounded bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 text-xs font-semibold inline-flex items-center leading-normal whitespace-nowrap">
                                                                                                    Letzter Kauf
                                                                                                </span>
                                                                                            )}
                                                                                        </div>
                                                                                        <span className="font-mono font-bold tabular-nums whitespace-nowrap">
                                                                                            {formatSharesLabel(lot.shares)} Stk.
                                                                                        </span>
                                                                                    </div>
                                                                                    <div className="flex items-center justify-between gap-2 text-foreground/85 font-mono tabular-nums">
                                                                                        <span>Kaufkurs {formatPriceInput(lot.normPrice)} {activeTargetCurrency}</span>
                                                                                        {activeTargetCurrency !== 'CHF' && lot.fxRate > 0 && (
                                                                                            <span>FX {lot.fxRate.toFixed(4)}</span>
                                                                                        )}
                                                                                    </div>
                                                                                </button>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                ) : (
                                                                    <div className="px-2 py-2 text-foreground/80">
                                                                        Keine einzelnen Käufe hinterlegt.
                                                                    </div>
                                                                )}
                                                                {activePurchase && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={handleResetToAveragePosition}
                                                                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300/70 dark:border-slate-700/70 bg-muted/40 hover:bg-muted text-foreground font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors"
                                                                    >
                                                                        <span>Ø Gesamtbestand</span>
                                                                        <span className="font-mono tabular-nums whitespace-nowrap">
                                                                            {formatSharesLabel(selectedEntry.position.shares)} Stk. · {ownedBuyAvgStr} {activeTargetCurrency}
                                                                        </span>
                                                                    </button>
                                                                )}
                                                                <div className="pt-1 border-t border-slate-300/70 dark:border-slate-700/80">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setIsPurchasesMenuOpen(false);
                                                                            setIsEditPositionOpen(true);
                                                                        }}
                                                                        className="w-full h-7 px-2 rounded-lg border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-300 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                                                                    >
                                                                        <Pencil className="size-3.5 shrink-0" />
                                                                        <span>Position & Käufe bearbeiten</span>
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-200/75 dark:bg-background/60 border border-slate-300 dark:border-slate-700/80">
                                                        <button
                                                            type="button"
                                                            disabled={selectedEntry.position.shares <= 1}
                                                            aria-pressed={isTargetHalfActive && !activePurchase}
                                                            onClick={() => {
                                                                if (selectedEntry.position.shares <= 1) return;
                                                                const half = String(halfTargetShares);
                                                                setSelectedPurchaseId(null);
                                                                setTargetPlanAction('sell');
                                                                setTargetShares(half);
                                                                if (ownedBuyAvgStr) setTargetBuyPrice(ownedBuyAvgStr);
                                                                setCustomTargetSellPrice('');
                                                                emitSyncToShare(half, ownedBuyAvgStr || targetBuyPrice, 'partialSell');
                                                            }}
                                                            title="50 % vom Bestand für Teilverkauf"
                                                            className={cn(
                                                                "h-6 px-1.5 py-0 rounded-md border text-xs font-mono tabular-nums inline-flex items-center justify-center leading-normal whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                                                                selectedEntry.position.shares <= 1
                                                                    ? "border-transparent text-muted-foreground/35 cursor-not-allowed"
                                                                    : isTargetHalfActive && !activePurchase
                                                                        ? "bg-amber-100 dark:bg-amber-500/20 border-amber-600/60 dark:border-amber-400/70 text-amber-900 dark:text-amber-300 font-semibold cursor-pointer"
                                                                        : "border-transparent text-foreground/90 hover:text-foreground hover:bg-background/60 font-medium cursor-pointer"
                                                            )}
                                                        >
                                                            50 %
                                                        </button>
                                                        <button
                                                            type="button"
                                                            aria-pressed={isTargetAllActive && !activePurchase}
                                                            onClick={() => {
                                                                const all = String(selectedEntry.position.shares);
                                                                setSelectedPurchaseId(null);
                                                                setTargetPlanAction('sell');
                                                                setTargetShares(all);
                                                                if (ownedBuyAvgStr) setTargetBuyPrice(ownedBuyAvgStr);
                                                                setCustomTargetSellPrice('');
                                                                emitSyncToShare(all, ownedBuyAvgStr || targetBuyPrice, 'sell');
                                                            }}
                                                            title="Gesamter Bestand"
                                                            className={cn(
                                                                "h-6 px-1.5 py-0 rounded-md border text-xs inline-flex items-center justify-center leading-normal whitespace-nowrap transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                                                                isTargetAllActive && !activePurchase
                                                                    ? "bg-rose-100 dark:bg-rose-500/20 border-rose-600/60 dark:border-rose-400/70 text-rose-900 dark:text-rose-300 font-semibold"
                                                                    : "border-transparent text-foreground/90 hover:text-foreground hover:bg-background/60 font-medium"
                                                            )}
                                                        >
                                                            Alle
                                                        </button>
                                                        <button
                                                            type="button"
                                                            aria-pressed={isTargetBuyMore}
                                                            onClick={() => {
                                                                setSelectedPurchaseId(null);
                                                                setTargetPlanAction('buyMore');
                                                                setTargetShares('');
                                                                const buyPriceStr = selectedCurrentPrice > 0 ? formatPriceInput(selectedCurrentPrice) : targetBuyPrice;
                                                                if (selectedCurrentPrice > 0) {
                                                                    setTargetBuyPrice(buyPriceStr);
                                                                }
                                                                setCustomTargetSellPrice('');
                                                                emitSyncToShare('', buyPriceStr, 'buyMore');
                                                                window.setTimeout(() => targetSharesInputRef.current?.focus(), 0);
                                                            }}
                                                            title="Zusätzliche Anteile zum Bestand zukaufen und Zielverkauf planen"
                                                            className={cn(
                                                                "h-6 px-1.5 py-0 rounded-md border text-xs inline-flex items-center justify-center leading-normal whitespace-nowrap transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                                                                isTargetBuyMore
                                                                    ? "bg-emerald-100 dark:bg-emerald-500/20 border-emerald-600/60 dark:border-emerald-400/70 text-emerald-900 dark:text-emerald-300 font-semibold"
                                                                    : "border-transparent text-foreground/90 hover:text-foreground hover:bg-background/60 font-medium"
                                                            )}
                                                        >
                                                            Zukauf
                                                        </button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="h-5 mb-1.5 flex items-center justify-between gap-1.5">
                                                    {hasLoadedTargetStock ? (
                                                        <span className="text-xs leading-5 font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                                            Neukauf planen
                                                        </span>
                                                    ) : (
                                                        <span className="text-xs leading-5 font-semibold text-foreground whitespace-nowrap">
                                                            Freie Berechnung
                                                        </span>
                                                    )}
                                                </div>
                                            )}
                                            <div className="h-4 mb-1 flex items-center justify-between gap-2">
                                                <label className={cn(
                                                    "text-xs leading-4 whitespace-nowrap",
                                                    isTargetBuyMore
                                                        ? "font-semibold text-emerald-700 dark:text-emerald-400"
                                                        : "font-medium text-foreground/90"
                                                )}>
                                                    {isTargetBuyMore
                                                        ? 'Zukauf · Stk.'
                                                        : selectedEntry
                                                            ? 'Verkauf · Stk.'
                                                            : hasLoadedTargetStock
                                                                ? 'Kauf · Stk.'
                                                                : 'Stückzahl'}
                                                </label>
                                                <label className={cn(
                                                    "text-xs leading-4 whitespace-nowrap",
                                                    activePurchase
                                                        ? "font-semibold text-blue-600 dark:text-blue-400"
                                                        : "font-medium text-foreground/90"
                                                )}>
                                                    {isTargetBuyMore
                                                        ? `Kaufkurs · ${activeTargetCurrency}`
                                                        : activePurchase
                                                            ? `Kauf ${activePurchase.shortDateLabel} · ${activeTargetCurrency}`
                                                            : selectedEntry
                                                                ? `Ø Kaufkurs · ${activeTargetCurrency}`
                                                                : hasLoadedTargetStock
                                                                    ? `Kaufkurs · ${activeTargetCurrency}`
                                                                    : `Einstandskurs · ${activeTargetCurrency}`}
                                                </label>
                                            </div>
                                            <div className="grid grid-cols-2 gap-2">
                                                <input
                                                    ref={targetSharesInputRef}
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
                                                    className={cn(
                                                        "w-full h-9 px-2.5 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg bg-background text-foreground border focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner transition-colors",
                                                        isTargetBuyMore
                                                            ? "border-emerald-500/60 dark:border-emerald-400/60 text-emerald-700 dark:text-emerald-300"
                                                            : isTargetPartialSell
                                                                ? "border-amber-500/60 dark:border-amber-400/60 text-amber-800 dark:text-amber-300"
                                                                : "border-slate-300 dark:border-slate-700/80"
                                                    )}
                                                />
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
                                                    className={cn(
                                                        "w-full h-9 px-2.5 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg bg-background border focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner transition-colors",
                                                        (!selectedEntry || isTargetBuyMore)
                                                            ? matchLimitToneCls(targetBuyPriceNum, "border-slate-300 dark:border-slate-700/80 text-foreground")
                                                            : "border-slate-300 dark:border-slate-700/80 text-foreground"
                                                    )}
                                                />
                                            </div>
                                        </>
                                    );
                                })()}
                                <div
                                    className="mt-2 pt-2 border-t border-slate-300/70 dark:border-slate-700/70 flex items-center justify-between gap-2 text-xs tabular-nums"
                                    title={targetSharesNum > 0 && targetBuyPriceNum > 0
                                        ? (blendedAfterBuyMore
                                            ? `Zukauf ${formatSharesLabel(targetSharesNum)} Stk. × ${formatNumber(targetBuyPriceNum)} ${activeTargetCurrency} · Neuer Bestand ${formatSharesLabel(blendedAfterBuyMore.totalShares)} Stk. · Ø ${formatNumber(blendedAfterBuyMore.newAvg)} ${activeTargetCurrency}`
                                            : isTargetPartialSell
                                                ? `Anteiliger Einstand für ${formatSharesLabel(targetSharesNum)} von ${formatSharesLabel(ownedSharesCount)} Stk. · Gesamtbestand ${formatNumber(ownedSharesCount * targetBuyPriceNum)} ${activeTargetCurrency}`
                                                : `${formatSharesLabel(targetSharesNum)} Stk. × ${formatNumber(targetBuyPriceNum)} ${activeTargetCurrency}`)
                                        : undefined}
                                >
                                    <span className="text-foreground/90 whitespace-nowrap">
                                        {isTargetBuyMore
                                            ? 'Zukaufvolumen'
                                            : activePurchase
                                                ? `Einstand · ${activePurchase.shortDateLabel}`
                                                : isTargetPartialSell
                                                    ? 'Anteil Einstand'
                                                    : isTargetFullSell
                                                        ? 'Einstand Bestand'
                                                        : isTargetOverOwned
                                                            ? 'Gesamt-Einstand'
                                                            : hasLoadedTargetStock
                                                                ? 'Kaufvolumen'
                                                                : 'Einstand'}
                                    </span>
                                    <span className="font-mono font-semibold text-foreground whitespace-nowrap">
                                        {targetSharesNum > 0 && targetBuyPriceNum > 0
                                            ? `${formatNumber(targetSharesNum * targetBuyPriceNum)} ${activeTargetCurrency}`
                                            : '—'}
                                    </span>
                                </div>
                            </div>

                            <div className="bg-muted/30 rounded-xl p-3 border border-slate-300 dark:border-slate-700/80 flex-1 flex flex-col justify-between">
                                <div>
                                    <div className="h-5 mb-1.5 flex items-center justify-between gap-2">
                                        <label className="text-xs font-medium text-foreground/90 whitespace-nowrap">
                                            Zielrendite · Netto
                                        </label>
                                    </div>
                                    <div
                                        role="group"
                                        aria-label="Zielrendite Vorauswahl"
                                        className="grid grid-cols-4 gap-0.5 p-0.5 mb-2 rounded-lg bg-slate-200/75 dark:bg-background/60 border border-slate-300 dark:border-slate-700/80"
                                    >
                                        {TARGET_RETURN_PRESETS.map(preset => {
                                            const isSelected = matchedTargetPreset === preset;
                                            return (
                                                <button
                                                    key={preset}
                                                    type="button"
                                                    aria-pressed={isSelected}
                                                    onClick={() => applyTargetReturnPct(preset)}
                                                    className={cn(
                                                        "h-7 px-1 py-0 rounded-md border text-xs font-mono tabular-nums inline-flex items-center justify-center leading-normal whitespace-nowrap transition-all cursor-pointer",
                                                        isSelected
                                                            ? "bg-emerald-100 dark:bg-emerald-500/25 border-emerald-600/60 dark:border-emerald-400/80 text-emerald-900 dark:text-emerald-300 font-bold shadow-xs"
                                                            : "border-transparent text-foreground/90 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white/70 dark:hover:bg-muted/60 font-medium"
                                                    )}
                                                >
                                                    {preset} %
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <div className="relative">
                                        <span className={cn(
                                            "absolute left-2.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-xs font-medium pointer-events-none select-none whitespace-nowrap",
                                            matchedTargetPreset
                                                ? "text-emerald-700 dark:text-emerald-400"
                                                : hasCustomTargetSellPrice
                                                    ? "text-blue-600 dark:text-blue-400"
                                                    : "text-foreground/90"
                                        )}>
                                            {matchedTargetPreset ? (
                                                <>
                                                    <Check className="size-3.5 shrink-0" />
                                                    <span>Gewählt</span>
                                                </>
                                            ) : hasCustomTargetSellPrice ? (
                                                <span>Aus Kurs</span>
                                            ) : (
                                                <span>Eigene</span>
                                            )}
                                        </span>
                                        <input
                                            type="number"
                                            inputMode="decimal"
                                            value={hasCustomTargetSellPrice && targetSolution
                                                ? targetSolution.actualReturnPct.toFixed(2)
                                                : targetReturnPct}
                                            onChange={(e) => applyTargetReturnPct(e.target.value)}
                                            onFocus={(e) => e.target.select()}
                                            onKeyDown={preventArrowStep}
                                            placeholder="z.B. 25"
                                            aria-label="Zielrendite in Prozent"
                                            className={cn(
                                                "w-full h-9 pl-[82px] pr-7 py-0 text-sm font-bold font-mono tabular-nums text-right rounded-lg border focus:outline-none focus:ring-2 focus:ring-primary/20 no-spinner transition-colors",
                                                matchedTargetPreset
                                                    ? "bg-emerald-50/70 dark:bg-emerald-500/[0.08] border-emerald-500/60 dark:border-emerald-400/50 text-emerald-800 dark:text-emerald-300"
                                                    : hasCustomTargetSellPrice
                                                        ? "bg-blue-50/60 dark:bg-blue-500/[0.08] border-blue-500/50 dark:border-blue-400/50 text-foreground"
                                                        : "bg-background border-slate-300 dark:border-slate-700/80 text-foreground",
                                                (hasCustomTargetSellPrice && targetSolution
                                                    ? targetSolution.actualReturnPct < 0
                                                    : targetReturnPct.trim() !== '' && Number.isFinite(targetReturnPctNum) && targetReturnPctNum < 0) && "text-rose-600 dark:text-rose-400"
                                            )}
                                        />
                                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-sans font-semibold text-foreground/90 pointer-events-none select-none">
                                            %
                                        </span>
                                    </div>
                                </div>
                                <div className="mt-2.5 pt-2 border-t border-slate-300/70 dark:border-slate-700/70 space-y-1 text-xs tabular-nums">
                                    <div
                                        className="flex items-center justify-between gap-2"
                                        title={targetSellVolumeNative !== null && effectiveTargetSellPrice !== null
                                            ? `${targetSharesNum} Stk. × ${formatNumber(effectiveTargetSellPrice)} ${activeTargetCurrency}`
                                            : undefined}
                                    >
                                        <span className="text-foreground/90 whitespace-nowrap">Verkaufsvolumen</span>
                                        <span className="font-mono font-semibold text-foreground whitespace-nowrap">
                                            {targetSellVolumeNative !== null
                                                ? `${formatNumber(targetSellVolumeNative)} ${activeTargetCurrency}`
                                                : '—'}
                                        </span>
                                    </div>
                                    <div
                                        className="flex items-center justify-between gap-1.5 min-w-0"
                                        title={`${effectiveTargetBrokerLabel ? `${effectiveTargetBrokerLabel} · ` : ''}Courtage ${effectiveTargetFees.courtagePercent} % · Min. ${effectiveTargetFees.courtageMin} ${effectiveTargetFees.feeCurrency === 'NATIVE' ? activeTargetCurrency : 'CHF'} · Stempel ${effectiveTargetFees.stampDutyPercent} % · Börse ${effectiveTargetFees.exchangeFee} · FX-Marge ${effectiveTargetFees.fxMarkupPercent || 0} %`}
                                    >
                                        <span className="text-foreground/90 whitespace-nowrap shrink-0">Gebühren</span>
                                        <span className="font-sans tabular-nums text-foreground/90 truncate min-w-0 text-right">
                                            {formatFeeSummaryShort(effectiveTargetFees, effectiveTargetBrokerLabel, activeTargetCurrency)}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </>
                    )}
                </div>

                {/* Result Display */}
                <div className={cn(
                    "flex flex-col items-center justify-center bg-muted/10 rounded-xl h-full border border-slate-300 dark:border-slate-700/80 min-w-0 overflow-hidden",
                    activeDividendMode || mode === 'target' ? "p-3" : "p-4"
                )}>
                    {mode === 'target' && hasLoadedTargetStock && Number.isFinite(targetSharesNum) && targetSharesNum > 0 && (
                        <div className={cn(
                            "h-6 px-2.5 py-0 mb-2 rounded-md border text-xs font-semibold inline-flex items-center justify-center leading-normal whitespace-nowrap tabular-nums",
                            isTargetBuyMore
                                ? "bg-emerald-100 dark:bg-emerald-500/15 border-emerald-500/50 text-emerald-900 dark:text-emerald-300"
                                : activePurchase
                                    ? "bg-blue-100 dark:bg-blue-500/15 border-blue-500/50 text-blue-900 dark:text-blue-300"
                                    : isTargetPartialSell
                                        ? "bg-amber-100 dark:bg-amber-500/15 border-amber-500/50 text-amber-900 dark:text-amber-300"
                                        : isTargetFullSell
                                            ? "bg-rose-100 dark:bg-rose-500/15 border-rose-500/50 text-rose-900 dark:text-rose-300"
                                            : isTargetOverOwned
                                                ? "bg-blue-100 dark:bg-blue-500/15 border-blue-500/50 text-blue-900 dark:text-blue-300"
                                                : "bg-emerald-100 dark:bg-emerald-500/15 border-emerald-500/50 text-emerald-900 dark:text-emerald-300"
                        )}>
                            {isTargetBuyMore
                                ? `Zukauf · +${formatSharesLabel(targetSharesNum)} Stk.`
                                : activePurchase
                                    ? `Kauf ${activePurchase.dateLabel} · ${formatSharesLabel(targetSharesNum)} Stk.`
                                    : isTargetPartialSell
                                        ? `Teilverkauf · ${formatSharesLabel(targetSharesNum)} von ${formatSharesLabel(ownedSharesCount)} Stk.`
                                        : isTargetFullSell
                                            ? `Vollverkauf · ${formatSharesLabel(targetSharesNum)} Stk.`
                                            : isTargetOverOwned
                                                ? `Bestand + Nachkauf · ${formatSharesLabel(targetSharesNum)} Stk.`
                                                : `Neukauf & Verkauf · ${formatSharesLabel(targetSharesNum)} Stk.`}
                        </div>
                    )}
                    {mode === 'rate' && selectedEntry && effectiveRateShares > 0 && (
                        <div className={cn(
                            "h-6 px-2.5 py-0 mb-2 rounded-md border text-xs font-semibold inline-flex items-center justify-center leading-normal whitespace-nowrap tabular-nums",
                            isRatePartialSell
                                ? "bg-amber-100 dark:bg-amber-500/15 border-amber-500/50 text-amber-900 dark:text-amber-300"
                                : isRateFullSell
                                    ? "bg-rose-100 dark:bg-rose-500/15 border-rose-500/50 text-rose-900 dark:text-rose-300"
                                    : isRateOverOwned
                                        ? "bg-blue-100 dark:bg-blue-500/15 border-blue-500/50 text-blue-900 dark:text-blue-300"
                                        : "bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-foreground"
                        )}>
                            {isRatePartialSell
                                ? `Teilverkauf · ${formatSharesLabel(effectiveRateShares)} von ${formatSharesLabel(ownedSharesCount)} Stk.`
                                : isRateFullSell
                                    ? `Vollverkauf · ${formatSharesLabel(effectiveRateShares)} Stk.`
                                    : `Bestand + Nachkauf · ${formatSharesLabel(effectiveRateShares)} Stk.`}
                        </div>
                    )}
                    {activeDividendMode && (
                        <div className="inline-flex flex-nowrap items-center justify-center bg-muted/60 rounded-lg p-0.5 gap-px mb-1.5 max-w-full">
                            {horizonOptions.map(opt => (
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
                    {result ? result : (
                        <>
                            <span className="text-xs font-medium text-foreground/90 mb-2">Ergebnis</span>
                            <span className="text-2xl font-bold text-foreground/90">-</span>
                        </>
                    )}
                </div>
            </div>

            {/* Footer Action: Sell Simulation & Direct Orderbook */}
            <div className="mt-auto pt-4 space-y-2">
                {showOrderBookForm && canOpenOrderBook && (
                    <div ref={orderFormRef} className="rounded-xl border border-blue-500/40 bg-blue-500/5 p-3 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-foreground whitespace-nowrap">
                                {mode === 'target' ? 'Ins Auftragsbuch' : `Verkauf speichern · ${selectedEntry?.stock.name || ''}`}
                            </span>
                            {mode === 'target' && (
                                <div className="inline-flex bg-muted/70 rounded-lg p-0.5 gap-0.5 border border-slate-300 dark:border-slate-700/80">
                                    {([
                                        { id: 'both', label: 'Kauf & Verkauf', disabled: !targetSolution },
                                        { id: 'buy', label: 'Nur Kauf', disabled: false },
                                        { id: 'sell', label: 'Nur Verkauf', disabled: !targetSolution }
                                    ] as const).map(opt => {
                                        const activeChoice = targetSolution ? orderBookChoice : 'buy';
                                        return (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                disabled={opt.disabled}
                                                onClick={() => setOrderBookChoice(opt.id)}
                                                className={cn(
                                                    "h-6 px-2 py-0 inline-flex items-center justify-center leading-normal text-xs font-semibold rounded-md transition-colors whitespace-nowrap",
                                                    opt.disabled
                                                        ? "text-muted-foreground/40 border border-transparent cursor-not-allowed"
                                                        : activeChoice === opt.id
                                                            ? "bg-background text-blue-600 dark:text-blue-400 shadow-xs border border-blue-500/40 cursor-pointer"
                                                            : "text-foreground/90 hover:text-foreground border border-transparent cursor-pointer"
                                                )}
                                            >
                                                {opt.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        <div className="space-y-1 rounded-lg bg-background/60 border border-slate-300/70 dark:border-slate-700/70 px-2.5 py-2 tabular-nums">
                            {mode === 'target' ? (
                                <>
                                    {(orderBookChoice === 'both' || orderBookChoice === 'buy' || !targetSolution) && (
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold whitespace-nowrap">
                                                Kauf · {targetSharesNum} Stk. zu {formatNumber(targetBuyPriceNum)} {activeTargetCurrency}
                                            </span>
                                            <span className="font-mono font-semibold text-foreground whitespace-nowrap">
                                                {targetSolution
                                                    ? `${formatNumber(targetSolution.investTotalCHF)} CHF`
                                                    : `${formatNumber(targetSharesNum * targetBuyPriceNum)} ${activeTargetCurrency}`}
                                            </span>
                                        </div>
                                    )}
                                    {targetSolution && (orderBookChoice === 'both' || orderBookChoice === 'sell') && (
                                        <div className="flex items-center justify-between gap-2">
                                            <span className={cn(
                                                "font-semibold whitespace-nowrap",
                                                isTargetPartialSell ? "text-amber-600 dark:text-amber-400" : "text-rose-600 dark:text-rose-400"
                                            )}>
                                                {isTargetPartialSell
                                                    ? `Teilverkauf · ${formatSharesLabel(targetSharesNum)} von ${formatSharesLabel(ownedSharesCount)} Stk. zu ${formatNumber(targetSolution.targetSellPrice)} ${activeTargetCurrency}`
                                                    : `Verkauf · ${formatSharesLabel(targetSharesNum)} Stk. zu ${formatNumber(targetSolution.targetSellPrice)} ${activeTargetCurrency}`}
                                            </span>
                                            <span className="font-mono font-semibold text-foreground whitespace-nowrap">
                                                {formatNumber(targetSolution.netProceedsCHF)} CHF
                                            </span>
                                        </div>
                                    )}
                                </>
                            ) : (
                                selectedEntry && simulatedSellPrice && (
                                    <div className="flex items-center justify-between gap-2">
                                        <span className={cn(
                                            "font-semibold whitespace-nowrap",
                                            mode === 'rate' && isRatePartialSell ? "text-amber-600 dark:text-amber-400" : "text-rose-600 dark:text-rose-400"
                                        )}>
                                            {mode === 'rate' && isRatePartialSell
                                                ? `Teilverkauf · ${formatSharesLabel(effectiveRateShares)} von ${formatSharesLabel(ownedSharesCount)} Stk. zu ${formatNumber(simulatedSellPrice)} ${selectedCurrency}`
                                                : `Verkauf · ${formatSharesLabel(mode === 'rate' ? effectiveRateShares : selectedEntry.position.shares)} Stk. zu ${formatNumber(simulatedSellPrice)} ${selectedCurrency}`}
                                        </span>
                                        <span className="font-mono font-semibold text-foreground whitespace-nowrap">
                                            {formatNumber((mode === 'rate' ? effectiveRateShares : selectedEntry.position.shares) * simulatedSellPrice)} {selectedCurrency}
                                        </span>
                                    </div>
                                )
                            )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                            <label className="text-xs text-foreground/90 shrink-0">
                                {orderBookValidUntil === ''
                                    ? 'Unbefristet · bis Limite'
                                    : (mode === 'target' && targetSolution && orderBookChoice === 'both' ? 'Kauf gültig bis' : 'Gültig bis')}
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
                                    { label: '+30 T.', val: formatDateOffset(30) },
                                    { label: 'Ultimo', val: formatUltimoDate() },
                                    { label: 'Unbefristet', val: '' }
                                ].map(preset => {
                                    const isActive = orderBookValidUntil === preset.val;
                                    return (
                                        <button
                                            key={preset.label}
                                            type="button"
                                            onClick={() => setOrderBookValidUntil(preset.val)}
                                            className={cn(
                                                "h-7 px-2 py-0 inline-flex items-center justify-center leading-normal text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap",
                                                isActive
                                                    ? "border-blue-500/60 bg-blue-500/15 text-blue-600 dark:text-blue-400 font-semibold"
                                                    : "border-slate-300 dark:border-slate-700/80 bg-background hover:bg-muted text-foreground/90 hover:text-foreground"
                                            )}
                                        >
                                            {preset.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-xs text-foreground/90 shrink-0">Tranche</span>
                            <div className="flex items-center gap-1 flex-wrap">
                                {([
                                    { val: '' as const, label: 'Keine' },
                                    { val: 1 as const, label: '1. Tranche' },
                                    { val: 2 as const, label: '2. Tranche' },
                                    { val: 3 as const, label: '3. Tranche' }
                                ]).map(opt => {
                                    const isSelected = orderBookTranche === opt.val;
                                    return (
                                        <button
                                            key={opt.label}
                                            type="button"
                                            onClick={() => setOrderBookTranche(opt.val)}
                                            className={cn(
                                                "h-7 px-2 py-0 inline-flex items-center justify-center leading-normal text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap",
                                                isSelected
                                                    ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-semibold"
                                                    : "border-slate-300 dark:border-slate-700/80 bg-background hover:bg-muted text-foreground/90 hover:text-foreground"
                                            )}
                                        >
                                            {opt.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {mode === 'target' && targetSolution && orderBookChoice === 'both' && (
                            <div className="text-xs text-foreground/90">
                                Verkauf läuft automatisch <strong className="text-foreground">unbefristet bis Limite</strong> · im Auftragsbuch jederzeit änderbar.
                            </div>
                        )}

                        <div className="flex items-center justify-end gap-1.5 pt-0.5">
                            <button
                                type="button"
                                onClick={() => setShowOrderBookForm(false)}
                                className="h-7 px-2.5 py-0 inline-flex items-center justify-center leading-normal text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700/80 bg-background hover:bg-muted text-foreground/90 hover:text-foreground transition-colors cursor-pointer whitespace-nowrap"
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
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            disabled={!canSimulateBuyTarget}
                            onClick={() => pushTargetAssetToSimulator('buy', targetBuyPriceNum)}
                            title={canSimulateBuyTarget && targetAssetForSim
                                ? `${selectedEntry ? 'Nachkauf' : 'Kauf'} von ${formatSharesLabel(targetSharesNum)} Stk. ${targetAssetForSim.symbol} zu ${formatNumber(targetBuyPriceNum)} ${activeTargetCurrency} in Kauf / Verkauf prüfen`
                                : 'Titel, Stückzahl und Kaufkurs eingeben'}
                            className={cn(
                                "h-9 px-2.5 py-0 flex-1 min-w-[96px] inline-flex items-center justify-center leading-normal gap-1 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                                canSimulateBuyTarget
                                    ? "border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 cursor-pointer active:scale-[0.99]"
                                    : "border-slate-300/60 dark:border-slate-700/60 bg-muted/20 text-muted-foreground/50 cursor-not-allowed"
                            )}
                        >
                            <ArrowLeft className="size-3.5 shrink-0" />
                            <span>{selectedEntry ? 'Nachkauf' : 'Kauf-Sim.'}</span>
                        </button>

                        <button
                            type="button"
                            disabled={!canSimulateSell}
                            onClick={handleSimulateSell}
                            title={canSimulateSell && simulatedSellPrice && targetAssetForSim
                                ? `${isTargetPartialSell ? `Teilverkauf von ${formatSharesLabel(targetSharesNum)} von ${formatSharesLabel(ownedSharesCount)}` : `Verkauf von ${formatSharesLabel(targetSharesNum)}`} Stk. ${targetAssetForSim.symbol} zu ${formatNumber(simulatedSellPrice)} ${activeTargetCurrency} in Kauf / Verkauf prüfen`
                                : 'Titel, Stückzahl, Kaufkurs und Zielrendite eingeben'}
                            className={cn(
                                "h-9 px-2.5 py-0 flex-1 min-w-[116px] inline-flex items-center justify-center leading-normal gap-1 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                                canSimulateSell
                                    ? (isTargetPartialSell
                                        ? "border-amber-500/45 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 cursor-pointer active:scale-[0.99]"
                                        : "border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 cursor-pointer active:scale-[0.99]")
                                    : "border-slate-300/60 dark:border-slate-700/60 bg-muted/20 text-muted-foreground/50 cursor-not-allowed"
                            )}
                        >
                            <span>{isTargetPartialSell ? 'Teilverkauf-Sim.' : 'Verkauf-Sim.'}</span>
                            <ArrowRight className="size-3.5 shrink-0" />
                        </button>

                        <button
                            type="button"
                            disabled={!canOpenOrderBook}
                            onClick={handleToggleOrderBookForm}
                            title={canOpenOrderBook
                                ? 'Kauf- und Verkaufsauftrag gleichzeitig oder einzeln direkt ins Auftragsbuch eintragen'
                                : 'Titel, Stückzahl und Kaufkurs eingeben'}
                            className={cn(
                                "h-9 px-3 py-0 flex-[1.35] min-w-[136px] inline-flex items-center justify-center leading-normal gap-1.5 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                                orderBookSavedLabel
                                    ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                                    : canOpenOrderBook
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
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                            type="button"
                            disabled={!canSimulateSell}
                            onClick={handleSimulateSell}
                            title={canSimulateSell && simulatedSellPrice && selectedEntry
                                ? `${mode === 'rate' && isRatePartialSell ? `Teilverkauf von ${formatSharesLabel(effectiveRateShares)} von ${formatSharesLabel(ownedSharesCount)}` : `Verkauf von ${formatSharesLabel(mode === 'rate' ? effectiveRateShares : selectedEntry.position.shares)}`} Stk. ${selectedEntry.stock.symbol} zu ${formatPriceInput(simulatedSellPrice)} ${selectedCurrency} in Kauf / Verkauf prüfen`
                                : 'Bestands-Position und Zielkurs oder Prozentwert eingeben'}
                            className={cn(
                                "w-full h-9 inline-flex items-center justify-center leading-normal gap-1.5 px-3 py-0 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                                canSimulateSell
                                    ? (mode === 'rate' && isRatePartialSell
                                        ? "border-amber-500/45 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 cursor-pointer active:scale-[0.99]"
                                        : "border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 cursor-pointer active:scale-[0.99]")
                                    : "border-slate-300/60 dark:border-slate-700/60 bg-muted/20 text-muted-foreground/50 cursor-not-allowed"
                            )}
                        >
                            <span>{mode === 'rate' && isRatePartialSell ? 'Teilverkauf-Sim.' : 'Verkauf-Sim.'}</span>
                            <ArrowRight className="size-3.5 shrink-0" />
                        </button>
                        <button
                            type="button"
                            disabled={!canSimulateSell}
                            onClick={handleToggleOrderBookForm}
                            title={canSimulateSell
                                ? 'Berechneten Verkaufskurs direkt als Auftrag ins Auftragsbuch speichern'
                                : 'Bestands-Position und Zielkurs oder Prozentwert eingeben'}
                            className={cn(
                                "w-full h-9 inline-flex items-center justify-center leading-normal gap-1.5 px-3 py-0 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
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
                )}
            </div>

            {selectedEntry && isEditPositionOpen && (
                <EditPositionModal
                    isOpen={isEditPositionOpen}
                    onClose={() => setIsEditPositionOpen(false)}
                    position={{
                        id: selectedEntry.position.id,
                        stock: selectedEntry.stock,
                        shares: selectedEntry.position.shares,
                        buyPriceAvg: selectedEntry.position.buyPriceAvg,
                        buyDate: selectedEntry.position.buyDate,
                        averageEntryFxRate: selectedEntry.position.averageEntryFxRate,
                        purchases: selectedEntry.position.purchases,
                        broker: selectedEntry.position.broker
                    }}
                    onUpdate={(id, newShares, newAvgPrice, newBuyDate, newFxRate, newPurchases, newBroker) => {
                        updatePosition(id, {
                            shares: newShares,
                            ...(newAvgPrice !== undefined ? { buyPriceAvg: newAvgPrice } : {}),
                            ...(newBuyDate !== undefined ? { buyDate: newBuyDate } : {}),
                            ...(newFxRate !== undefined ? { averageEntryFxRate: newFxRate } : {}),
                            ...(newPurchases !== undefined ? { purchases: newPurchases } : {}),
                            ...(newBroker !== undefined ? { broker: newBroker } : {})
                        });
                        setIsEditPositionOpen(false);
                    }}
                    onDelete={(id) => {
                        deletePosition(id);
                        setSelectedPositionId('');
                        setSelectedPurchaseId(null);
                        setIsEditPositionOpen(false);
                    }}
                />
            )}
        </div>
    );
}
