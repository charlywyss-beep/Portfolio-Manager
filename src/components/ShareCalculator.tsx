
import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PieChart, X, RotateCcw, ArrowRight, ArrowLeft, BookOpen, Check } from 'lucide-react';
import { cn } from '../utils';
import { usePortfolio } from '../context/PortfolioContext';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { StockPickerSelect, buildStockPickerItems, type StockPickerItem } from './StockPickerSelect';
import { getStockLimits } from '../pages/DividendCalculator';
import { getWithholdingTaxRate } from '../utils/tax';
import { getStampDutyPercentForAsset, type TargetSellTransferPayload } from '../utils/targetSellCalculator';
import { calculateOrderFeesCHF } from '../utils/brokerFees';
import { isSpotCryptoSymbol } from '../utils/market';
import { fetchStockQuotes } from '../services/yahoo-finance';
import type { Stock } from '../types';
import type { LinkedSelectionEvent } from '../pages/ExchangeRates';

type Currency = 'CHF' | 'USD' | 'GBP' | 'EUR';

interface QuickMarketAsset {
    id: string;
    name: string;
    symbol: string;
    quoteSymbol: string;
    currency: Currency;
    convertUsdToChf?: boolean;
    subtitle: string;
    sector: string;
}

const QUICK_MARKET_ASSETS: QuickMarketAsset[] = [
    {
        id: 'market:BTC-CHF',
        name: 'Bitcoin',
        symbol: 'BTC-CHF',
        quoteSymbol: 'BTC-USD',
        currency: 'CHF',
        convertUsdToChf: true,
        subtitle: 'Krypto · Spot CHF',
        sector: 'Krypto'
    },
    {
        id: 'market:ETH-CHF',
        name: 'Ethereum',
        symbol: 'ETH-CHF',
        quoteSymbol: 'ETH-USD',
        currency: 'CHF',
        convertUsdToChf: true,
        subtitle: 'Krypto · Spot CHF',
        sector: 'Krypto'
    },
    {
        id: 'market:GC=F',
        name: 'Gold',
        symbol: 'GC=F',
        quoteSymbol: 'GC=F',
        currency: 'USD',
        subtitle: 'Edelmetall · Spot USD',
        sector: 'Edelmetalle'
    },
    {
        id: 'market:SI=F',
        name: 'Silber',
        symbol: 'SI=F',
        quoteSymbol: 'SI=F',
        currency: 'USD',
        subtitle: 'Edelmetall · Spot USD',
        sector: 'Edelmetalle'
    }
];

const formatDateOffset = (days: number): string => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

const SHARE_CALC_STORAGE_KEY = 'finanz_rechner_share_calc';

interface SavedShareState {
    selectedStockId: string;
    amount: string;
    price: string;
    currency: Currency;
    budgetInChf: boolean;
    fractionalMode?: boolean;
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
    onTransferToTargetCalc?: (payload: TargetSellTransferPayload) => void;
    syncFromGain?: {
        stockId: string;
        selectStock?: boolean;
        shares?: number;
        price?: number;
        currency?: string;
        key: number;
    } | null;
    onSyncToGain?: (evt: { stockId: string; selectStock?: boolean; shares?: number; price?: number; currency?: string }) => void;
    isLinked?: boolean;
    linkedSelection?: LinkedSelectionEvent | null;
    onEmitLinkedSelection?: (evt: Omit<LinkedSelectionEvent, 'key'>) => void;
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

const formatUltimoDate = (): string => {
    const now = new Date();
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const target = end.getDate() === now.getDate()
        ? new Date(now.getFullYear(), now.getMonth() + 2, 0)
        : end;
    return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
};

export function ShareCalculator({ className, transferredBudget, onTransferToTargetCalc, syncFromGain, onSyncToGain, isLinked = true, linkedSelection, onEmitLinkedSelection }: ShareCalculatorProps) {
    const navigate = useNavigate();
    const { stocks, positions, watchlists, simulatorState, updateSimulatorState, addOrderBookEntry } = usePortfolio();
    const { rates } = useExchangeRates();

    const [initial] = useState<Partial<SavedShareState>>(() => loadSavedShareState());
    const [selectedStockId, setSelectedStockId] = useState<string>(initial.selectedStockId || '');
    const [amount, setAmount] = useState<string>(initial.amount || '');
    const [price, setPrice] = useState<string>(initial.price || '');
    const [currency, setCurrency] = useState<Currency>(normalizeCurrency(initial.currency));
    const [budgetInChf, setBudgetInChf] = useState<boolean>(Boolean(initial.budgetInChf) && normalizeCurrency(initial.currency) !== 'CHF');
    const [fractionalMode, setFractionalMode] = useState<boolean>(Boolean(initial.fractionalMode));
    const [isTransferredFlash, setIsTransferredFlash] = useState<boolean>(false);
    // Eigene Stückzahl-Eingabe (null = Anzahl wird aus Betrag und Kurs berechnet)
    const [sharesEdit, setSharesEdit] = useState<string | null>(null);
    // Live-Kurse für Krypto & Edelmetalle (BTC, ETH, Gold, Silber)
    const [marketQuotes, setMarketQuotes] = useState<Record<string, number>>({});
    // Inline-Panel für direkte Übernahme ins Auftragsbuch
    const [showOrderBookForm, setShowOrderBookForm] = useState<boolean>(false);
    const [orderBookMode, setOrderBookMode] = useState<'buy' | 'sell'>('buy');
    const [orderBookValidUntil, setOrderBookValidUntil] = useState<string>(() => formatDateOffset(30));
    const [orderBookTranche, setOrderBookTranche] = useState<'' | 1 | 2 | 3>('');
    const [orderBookCustomName, setOrderBookCustomName] = useState<string>('');
    const [orderBookSavedFlash, setOrderBookSavedFlash] = useState<boolean>(false);

    useEffect(() => {
        let cancelled = false;
        const symbols = Array.from(new Set(QUICK_MARKET_ASSETS.map(a => a.quoteSymbol)));
        fetchStockQuotes(symbols)
            .then((res) => {
                if (cancelled || !res) return;
                const next: Record<string, number> = {};
                Object.entries(res).forEach(([sym, q]) => {
                    if (q && typeof q.price === 'number' && q.price > 0) {
                        next[sym] = q.price;
                    }
                });
                if (Object.keys(next).length > 0) {
                    setMarketQuotes(next);
                }
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        try {
            const payload: SavedShareState = {
                selectedStockId,
                amount,
                price,
                currency,
                budgetInChf,
                fractionalMode
            };
            localStorage.setItem(SHARE_CALC_STORAGE_KEY, JSON.stringify(payload));
        } catch {}
    }, [selectedStockId, amount, price, currency, budgetInChf, fractionalMode]);

    const getQuickAssetPrice = (asset: QuickMarketAsset): number => {
        const rawUsd = marketQuotes[asset.quoteSymbol] || 0;
        if (!(rawUsd > 0)) return 0;
        if (asset.convertUsdToChf) {
            const usdPerChf = rates.USD || 1;
            return usdPerChf > 0 ? rawUsd / usdPerChf : rawUsd;
        }
        return rawUsd;
    };

    const quickMarketItems = useMemo<StockPickerItem[]>(() => {
        return QUICK_MARKET_ASSETS.map((asset) => {
            const livePrice = getQuickAssetPrice(asset);
            const virtualStock: Stock = {
                id: asset.id,
                name: asset.name,
                symbol: asset.symbol,
                isin: '',
                sector: asset.sector,
                currentPrice: livePrice,
                previousClose: livePrice,
                currency: asset.currency,
                dividendYield: 0,
                dividendAmount: 0,
                dividendFrequency: 'annually',
                distributionPolicy: 'accumulating',
                type: 'stock'
            };
            return {
                value: asset.id,
                stock: virtualStock,
                subtitle: asset.subtitle,
                group: 'Krypto & Edelmetalle',
                category: 'crypto_metal'
            };
        });
    }, [marketQuotes, rates.USD]);

    const pickerItems = useMemo(
        () => [
            ...buildStockPickerItems({ stocks, positions, watchlists }),
            ...quickMarketItems
        ],
        [stocks, positions, watchlists, quickMarketItems]
    );

    const selectedStock = useMemo(
        () => stocks.find(s => s.id === selectedStockId) || null,
        [stocks, selectedStockId]
    );

    const selectedQuickAsset = useMemo(
        () => QUICK_MARKET_ASSETS.find(a => a.id === selectedStockId) || null,
        [selectedStockId]
    );

    const hasSelectedTitle = Boolean(selectedStock || selectedQuickAsset);

    // Live-Kurs nachfüllen, falls ein Krypto-/Edelmetall-Titel gewählt wurde bevor die Quotes geladen waren
    useEffect(() => {
        if (!selectedQuickAsset || price !== '') return;
        const livePrice = getQuickAssetPrice(selectedQuickAsset);
        if (livePrice > 0) {
            setPrice(formatPriceInput(livePrice));
        }
    }, [selectedQuickAsset, marketQuotes, rates.USD]);

    const selectedCurrentPrice = selectedStock
        ? normalizeStockPrice(selectedStock.currentPrice, selectedStock.currency)
        : 0;

    // Kaufpreis-Auswahl: aktueller Kurs sowie die Kauflimits A / B / C / FW / M der gewählten Aktie
    const priceChips = useMemo(() => {
        if (!selectedStock) return [] as { key: string; label: string; value: number; title: string; tone: string }[];
        const limits: any = getStockLimits(selectedStock, rates);
        const norm = (v: number | null | undefined) =>
            v && v > 0 ? normalizeStockPrice(v, selectedStock.currency) : 0;
        const fwMode = selectedStock.fairValueParams?.valuationMode || 'conservative';
        const fwVal = limits.activeType === 'fairValue' && selectedStock.targetPrice && selectedStock.targetPrice > 0
            ? norm(selectedStock.targetPrice)
            : norm(
                fwMode === 'quality'
                    ? (limits.fvB || limits.fvA)
                    : fwMode === 'risk'
                        ? (limits.fvC || limits.fvA)
                        : limits.fvA
            );
        const defs = [
            { key: 'now', label: 'Kurs', value: selectedCurrentPrice, title: 'Aktueller Kurs', tone: 'emerald' },
            { key: 'A', label: 'A', value: norm(limits.limitA), title: 'Kauflimit A · Sicherheit', tone: 'blue' },
            { key: 'B', label: 'B', value: norm(limits.limitB), title: 'Kauflimit B · Qualität', tone: 'purple' },
            { key: 'C', label: 'C', value: norm(limits.limitC), title: 'Kauflimit C · Risiko', tone: 'amber' },
            { key: 'FW', label: 'FW', value: fwVal, title: 'Fairer Wert · FW', tone: 'sky' },
            { key: 'M', label: 'M', value: norm(limits.savedManualLimit), title: 'Kauflimit M · Manuell', tone: 'pink' }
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

        const quickAsset = QUICK_MARKET_ASSETS.find(a => a.id === stockId);
        if (quickAsset) {
            setCurrency(quickAsset.currency);
            if (quickAsset.currency === 'CHF') setBudgetInChf(false);
            setFractionalMode(true);
            setSharesEdit(null);
            const livePrice = getQuickAssetPrice(quickAsset);
            setPrice(livePrice > 0 ? formatPriceInput(livePrice) : '');
            return;
        }

        const stock = stocks.find(s => s.id === stockId);
        if (!stock) return;
        const nextCur = normalizeCurrency(stock.currency);
        const curPrice = normalizeStockPrice(stock.currentPrice, stock.currency);
        const isCrypto = isSpotCryptoSymbol(stock.symbol);
        setCurrency(nextCur);
        if (nextCur === 'CHF') setBudgetInChf(false);
        setFractionalMode(isCrypto);
        setSharesEdit(null);
        setPrice(formatPriceInput(curPrice));
        if (isLinked && onEmitLinkedSelection) {
            const amtNum = parseFloat(amount);
            const nextInChf = nextCur !== 'CHF' && budgetInChf;
            const nextFx = nextCur === 'CHF' ? 1 : (rates[nextCur] || 1);
            let nextShares: number | undefined = undefined;
            if (Number.isFinite(amtNum) && amtNum > 0 && curPrice > 0) {
                const effAmt = nextInChf ? amtNum * nextFx : amtNum;
                const sh = isCrypto
                    ? Math.floor((effAmt / curPrice) * 100000 + 1e-9) / 100000
                    : Math.floor(effAmt / curPrice + 1e-9);
                if (sh > 0) nextShares = sh;
            }
            onEmitLinkedSelection({
                source: 'share',
                kind: 'stock',
                stockId: stock.id,
                shares: nextShares,
                price: curPrice > 0 ? curPrice : undefined,
                currency: nextCur
            });
        }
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
        if (fractionalMode) {
            const normalized = raw.replace(',', '.').replace(/[^0-9.]/g, '');
            const dotIdx = normalized.indexOf('.');
            const cleaned = dotIdx === -1
                ? normalized
                : `${normalized.slice(0, dotIdx)}.${normalized.slice(dotIdx + 1).replace(/\./g, '').slice(0, 5)}`;
            setSharesEdit(cleaned);
            if (cleaned === '' || cleaned === '.') {
                setAmount('');
                return;
            }
            const parsed = parseFloat(cleaned);
            if (Number.isFinite(parsed) && parsed > 0) {
                syncAmountFromShares(parsed, priceNum, isChfConverted, fxRateChfToCur);
                if (isLinked && onSyncToGain && selectedStock) {
                    onSyncToGain({ stockId: selectedStock.id, shares: parsed, price: priceNum > 0 ? priceNum : undefined, currency });
                }
            }
            return;
        }
        const digits = raw.replace(/\D/g, '');
        setSharesEdit(digits);
        if (digits === '') {
            setAmount('');
            return;
        }
        const parsedWhole = parseInt(digits, 10);
        syncAmountFromShares(parsedWhole, priceNum, isChfConverted, fxRateChfToCur);
        if (isLinked && onSyncToGain && selectedStock && parsedWhole > 0) {
            onSyncToGain({ stockId: selectedStock.id, shares: parsedWhole, price: priceNum > 0 ? priceNum : undefined, currency });
        }
    };

    const handleToggleFractionalMode = (nextFractional: boolean) => {
        if (nextFractional === fractionalMode) return;
        setFractionalMode(nextFractional);
        setSharesEdit(null);
    };

    const computeSharesForValues = (amtStr: string, priceVal: number): number | undefined => {
        const amtNum = parseFloat(amtStr);
        if (!Number.isFinite(amtNum) || amtNum <= 0 || !Number.isFinite(priceVal) || priceVal <= 0) return undefined;
        const effAmt = isChfConverted ? amtNum * fxRateChfToCur : amtNum;
        const sh = fractionalMode
            ? Math.floor((effAmt / priceVal) * 100000 + 1e-9) / 100000
            : Math.floor(effAmt / priceVal + 1e-9);
        return sh > 0 ? sh : undefined;
    };

    const handleAmountChange = (val: string) => {
        setSharesEdit(null);
        setAmount(val);
        if (isLinked && onSyncToGain && selectedStock) {
            const nextShares = computeSharesForValues(val, priceNum);
            if (nextShares !== undefined) {
                onSyncToGain({ stockId: selectedStock.id, shares: nextShares, price: priceNum > 0 ? priceNum : undefined, currency });
            }
        }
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
        if (isLinked && onSyncToGain && selectedStock) {
            const nextPrice = parseFloat(val);
            if (Number.isFinite(nextPrice) && nextPrice > 0) {
                const fixedShares = sharesEdit !== null && sharesEdit !== '' && sharesEdit !== '.'
                    ? (fractionalMode ? parseFloat(sharesEdit) : parseInt(sharesEdit, 10))
                    : undefined;
                const nextShares = fixedShares && Number.isFinite(fixedShares) && fixedShares > 0
                    ? fixedShares
                    : computeSharesForValues(amount, nextPrice);
                onSyncToGain({ stockId: selectedStock.id, shares: nextShares, price: nextPrice, currency });
            }
        }
    };

    // Live 2-way sync from Gewinn Rechner when coupled (shares & price on same stock)
    useEffect(() => {
        if (!syncFromGain || !isLinked || !selectedStock || selectedStock.id !== syncFromGain.stockId) return;
        const nextPrice = syncFromGain.price && syncFromGain.price > 0 ? syncFromGain.price : priceNum;
        if (syncFromGain.price && syncFromGain.price > 0) {
            setPrice(formatPriceInput(syncFromGain.price));
        }
        if (syncFromGain.shares && syncFromGain.shares > 0) {
            const cleanStr = fractionalMode
                ? String(Number(syncFromGain.shares.toFixed(5)))
                : String(Math.round(syncFromGain.shares));
            setSharesEdit(cleanStr);
            if (nextPrice > 0) {
                syncAmountFromShares(
                    fractionalMode ? syncFromGain.shares : Math.round(syncFromGain.shares),
                    nextPrice,
                    isChfConverted,
                    fxRateChfToCur
                );
            }
        }
    }, [syncFromGain?.key]);

    // Gemeinsamer Titel-Sync von den anderen gekoppelten Rechnern
    useEffect(() => {
        if (!linkedSelection || !isLinked || linkedSelection.source === 'share') return;
        if (linkedSelection.kind !== 'stock' || !linkedSelection.stockId) return;
        if (linkedSelection.stockId === selectedStockId) return;
        const stock = stocks.find(s => s.id === linkedSelection.stockId);
        if (!stock) return;
        const nextCur = normalizeCurrency(stock.currency);
        const curPrice = normalizeStockPrice(stock.currentPrice, stock.currency);
        const nextPrice = linkedSelection.price && linkedSelection.price > 0 ? linkedSelection.price : curPrice;
        const isCrypto = isSpotCryptoSymbol(stock.symbol);
        setSelectedStockId(stock.id);
        setCurrency(nextCur);
        if (nextCur === 'CHF') setBudgetInChf(false);
        setFractionalMode(isCrypto);
        setSharesEdit(null);
        setPrice(nextPrice > 0 ? formatPriceInput(nextPrice) : '');
    }, [linkedSelection?.key]);

    // Bei eigener Stückzahl: Betrag folgt automatisch Kurs-, Währungs- und Umrechnungsänderungen
    useEffect(() => {
        if (sharesEdit !== null && sharesEdit !== '' && sharesEdit !== '.') {
            const parsed = fractionalMode ? parseFloat(sharesEdit) : parseInt(sharesEdit, 10);
            if (Number.isFinite(parsed) && parsed > 0) {
                syncAmountFromShares(parsed, parseFloat(price), isChfConverted, fxRateChfToCur);
            }
        }
    }, [price, currency, budgetInChf, fxRateChfToCur, fractionalMode]);

    let shares: number | null = null;
    let remaining: number | null = null;

    if (!isNaN(effectiveAmountInStockCurrency) && effectiveAmountInStockCurrency >= 0 && !isNaN(priceNum) && priceNum > 0) {
        if (fractionalMode) {
            shares = Math.floor((effectiveAmountInStockCurrency / priceNum) * 100000 + 1e-9) / 100000;
        } else {
            shares = Math.floor(effectiveAmountInStockCurrency / priceNum + 1e-9);
        }
        remaining = Math.max(0, effectiveAmountInStockCurrency - (shares * priceNum));
    }

    const displaySharesValue = sharesEdit !== null
        ? sharesEdit
        : (shares !== null
            ? (fractionalMode ? Number(shares.toFixed(5)).toString() : String(shares))
            : '');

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
        } else if (selectedQuickAsset) {
            updateSimulatorState({
                mode: 'buy',
                selectedStockId: 'new',
                simName: selectedQuickAsset.name,
                simSymbol: selectedQuickAsset.symbol,
                simIsin: '',
                simCurrency: selectedQuickAsset.currency,
                simType: 'stock',
                simDistributionPolicy: 'accumulating',
                shares,
                price: roundedPrice,
                dividend: 0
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

    const handleTransferToTargetCalc = () => {
        if (!onTransferToTargetCalc || !canTransferToBuySim || shares === null || !(shares > 0) || !(priceNum > 0)) return;
        const ownedPos = selectedStock
            ? positions.find(p => String(p.stockId) === String(selectedStock.id) && p.shares > 0)
            : undefined;
        const isAcc = selectedStock
            ? selectedStock.distributionPolicy === 'accumulating'
            : true;
        const stockFreq = selectedStock?.dividendFrequency && selectedStock.dividendFrequency !== 'none'
            ? selectedStock.dividendFrequency
            : 'annually';
        let divPerShare = 0;
        if (selectedStock && !isAcc) {
            if (selectedStock.dividendAmount && selectedStock.dividendAmount > 0) {
                const factor = stockFreq === 'quarterly' ? 4 : stockFreq === 'monthly' ? 12 : stockFreq === 'semi-annually' ? 2 : 1;
                const annualRaw = selectedStock.dividendAmount * factor;
                divPerShare = selectedStock.currency === 'GBp' && !selectedStock.dividendCurrency ? annualRaw / 100 : annualRaw;
            } else if (selectedStock.dividendYield && selectedStock.dividendYield > 0) {
                const curP = normalizeStockPrice(selectedStock.currentPrice, selectedStock.currency);
                divPerShare = curP * (selectedStock.dividendYield / 100);
            }
        }
        const activeAsset = selectedStock || selectedQuickAsset || null;
        const isCrypto = activeAsset ? isSpotCryptoSymbol(activeAsset.symbol) : fractionalMode;
        const stampDuty = isCrypto
            ? 0
            : getStampDutyPercentForAsset({
                currency,
                symbol: activeAsset?.symbol,
                isin: selectedStock?.isin
            });
        const baseFees = simulatorState.fees;
        const payload: TargetSellTransferPayload = {
            ts: Date.now(),
            stockId: selectedStock?.id || '',
            positionId: ownedPos?.id || '',
            name: selectedStock?.name || selectedQuickAsset?.name || '',
            symbol: selectedStock?.symbol || selectedQuickAsset?.symbol || '',
            isin: selectedStock?.isin || '',
            currency,
            rawCurrency: selectedStock?.currency || currency,
            type: (selectedStock?.type || (isCrypto ? 'crypto' : 'stock')) as TargetSellTransferPayload['type'],
            distributionPolicy: isAcc ? 'accumulating' : 'distributing',
            frequency: isAcc ? undefined : stockFreq,
            shares,
            buyPrice: Number(priceNum.toFixed(4)),
            dividendPerShare: divPerShare,
            taxRate: selectedStock ? getWithholdingTaxRate(selectedStock) : 0,
            broker: ownedPos?.broker || simulatorState.simBroker || '',
            fees: isCrypto
                ? { courtagePercent: 0.25, courtageMin: 0, stampDutyPercent: 0, exchangeFee: 0, fxMarkupPercent: 0, feeCurrency: 'CHF' }
                : {
                    courtagePercent: baseFees.courtagePercent,
                    courtageMin: baseFees.courtageMin,
                    stampDutyPercent: stampDuty,
                    exchangeFee: baseFees.exchangeFee,
                    fxMarkupPercent: baseFees.fxMarkupPercent || 0,
                    feeCurrency: baseFees.feeCurrency || 'CHF'
                }
        };
        onTransferToTargetCalc(payload);
    };

    const handleSaveToOrderBook = () => {
        if (!canTransferToBuySim || shares === null) return;
        const roundedPrice = Number(priceNum.toFixed(4));
        const volumeNative = shares * roundedPrice;
        const volumeCHF = currency === 'CHF'
            ? volumeNative
            : (fxRateChfToCur > 0 ? volumeNative / fxRateChfToCur : volumeNative);

        const stockName = selectedStock
            ? selectedStock.name
            : selectedQuickAsset
                ? selectedQuickAsset.name
                : (orderBookCustomName.trim() || (fractionalMode ? 'Krypto / Asset' : 'Manueller Auftrag'));
        const stockSymbol = selectedStock
            ? selectedStock.symbol
            : selectedQuickAsset
                ? selectedQuickAsset.symbol
                : (orderBookCustomName.trim().toUpperCase().slice(0, 12) || 'MANUELL');

        const ownedPos = selectedStock
            ? positions.find(p => String(p.stockId) === String(selectedStock.id) && p.shares > 0)
            : undefined;
        const resolvedBroker = (ownedPos?.broker || simulatorState.simBroker || '').trim();
        const isCryptoAsset = Boolean(isSpotCryptoSymbol(stockSymbol) || fractionalMode);
        const defaultStamp = isCryptoAsset
            ? 0
            : selectedStock
                ? getStampDutyPercentForAsset(selectedStock)
                : (currency === 'CHF' ? 0.075 : currency === 'GBP' ? 0.65 : 0.15);
        const feeCalc = resolvedBroker
            ? calculateOrderFeesCHF(volumeCHF, {
                broker: resolvedBroker,
                isCrypto: isCryptoAsset,
                defaultStampDuty: defaultStamp,
                forceBrokerPreset: true
            })
            : null;
        const totalFeesCHF = feeCalc ? feeCalc.totalFeesCHF : 0;
        const totalInvestOrProceedsCHF = orderBookMode === 'buy'
            ? Number((volumeCHF + totalFeesCHF).toFixed(2))
            : Number(Math.max(0, volumeCHF - totalFeesCHF).toFixed(2));

        addOrderBookEntry({
            validUntil: orderBookValidUntil,
            mode: orderBookMode,
            stockId: selectedStock ? selectedStock.id : 'new',
            stockName,
            stockSymbol,
            stockIsin: selectedStock?.isin || '',
            shares,
            limitPrice: roundedPrice,
            currency,
            volumeNative,
            volumeCHF,
            totalFeesCHF,
            totalInvestOrProceedsCHF,
            broker: resolvedBroker || undefined,
            tranche: orderBookTranche || undefined,
            feesConfig: feeCalc?.feesConfig,
            dividendPerShare: 0,
            distributionPolicy: selectedStock?.distributionPolicy || 'accumulating',
            grossYield: 0,
            netYield: 0,
            taxRate: 0,
            annualDividendCHF: 0,
            annualDividendNative: 0
        });

        setShowOrderBookForm(false);
        setOrderBookCustomName('');
        setOrderBookSavedFlash(true);
        window.setTimeout(() => setOrderBookSavedFlash(false), 2400);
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
                    {!hasSelectedTitle && (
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
                            className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700/80 bg-card hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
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
                                : chip.tone === 'sky' ? 'bg-sky-500/20 text-sky-400 border-sky-500/50'
                                : chip.tone === 'pink' ? 'bg-pink-500/20 text-pink-400 border-pink-500/50'
                                : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/50';
                            const idleCls =
                                chip.tone === 'blue' ? 'text-blue-400/80'
                                : chip.tone === 'purple' ? 'text-purple-400/80'
                                : chip.tone === 'amber' ? 'text-amber-400/80'
                                : chip.tone === 'sky' ? 'text-sky-400/80'
                                : chip.tone === 'pink' ? 'text-pink-400/80'
                                : 'text-emerald-400/80';
                            return (
                                <button
                                    key={chip.key}
                                    type="button"
                                    onClick={() => handlePriceChange(formatPriceInput(chip.value))}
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
                                Kaufkurs · {currency}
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
                                {fractionalMode ? 'Menge' : 'Stückzahl'}
                            </label>
                            <div
                                className="h-5 inline-flex items-center rounded border border-border bg-background/80 p-px shrink-0"
                                title="Ganze Stücke für Aktien/ETFs oder Bruchteile mit 5 Nachkommastellen für Krypto"
                            >
                                {[
                                    { key: 'whole', label: 'Ganz', fractional: false },
                                    { key: 'crypto', label: 'Krypto', fractional: true }
                                ].map((opt) => {
                                    const isActive = opt.fractional === fractionalMode;
                                    return (
                                        <button
                                            key={opt.key}
                                            type="button"
                                            onClick={() => handleToggleFractionalMode(opt.fractional)}
                                            className={cn(
                                                "h-full px-1.5 py-0 inline-flex items-center justify-center leading-none text-xs font-bold rounded-sm transition-colors cursor-pointer whitespace-nowrap",
                                                isActive
                                                    ? (opt.fractional ? "bg-amber-500/20 text-amber-400" : "bg-emerald-500/20 text-emerald-400")
                                                    : "text-muted-foreground hover:text-foreground"
                                            )}
                                            aria-pressed={isActive}
                                        >
                                            {opt.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                        <div className="relative">
                            <input
                                type="text"
                                inputMode={fractionalMode ? "decimal" : "numeric"}
                                value={displaySharesValue}
                                onChange={(e) => handleSharesChange(e.target.value)}
                                onKeyDown={preventArrowStep}
                                onFocus={(e) => e.target.select()}
                                placeholder={fractionalMode ? "z.B. 0.04" : "z.B. 50"}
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
                            {onTransferToTargetCalc && canTransferToBuySim && (
                                <button
                                    type="button"
                                    onClick={handleTransferToTargetCalc}
                                    title="Stückzahl und gewählten Kurs direkt links in den Verkaufsziel-Rechner übernehmen"
                                    className="h-5 px-1.5 py-0 inline-flex items-center justify-center gap-0.5 leading-normal text-xs font-semibold rounded border border-primary/40 bg-primary/10 hover:bg-primary/20 text-primary transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                >
                                    <ArrowLeft className="size-3 shrink-0" />
                                    <span>Verkaufsziel</span>
                                </button>
                            )}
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

            {/* Footer Actions: Kauf / Verkauf & Auftragsbuch */}
            <div className="mt-auto pt-4 space-y-2.5">
                {showOrderBookForm && canTransferToBuySim && (
                    <div className="rounded-xl border border-blue-500/35 bg-blue-500/5 p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-foreground truncate">
                                Auftrag speichern{selectedStock ? ` · ${selectedStock.name}` : selectedQuickAsset ? ` · ${selectedQuickAsset.name}` : ''}
                            </span>
                            <div className="h-7 inline-flex items-center rounded-lg border border-border bg-background/80 p-0.5 shrink-0">
                                {([
                                    { id: 'buy' as const, label: 'Kauf' },
                                    { id: 'sell' as const, label: 'Verkauf' }
                                ]).map(m => (
                                    <button
                                        key={m.id}
                                        type="button"
                                        onClick={() => setOrderBookMode(m.id)}
                                        className={cn(
                                            "h-full px-2 py-0 inline-flex items-center justify-center leading-none text-xs font-bold rounded-md transition-colors cursor-pointer whitespace-nowrap",
                                            orderBookMode === m.id
                                                ? (m.id === 'buy' ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400")
                                                : "text-muted-foreground hover:text-foreground"
                                        )}
                                    >
                                        {m.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {!hasSelectedTitle && (
                            <input
                                type="text"
                                value={orderBookCustomName}
                                onChange={(e) => setOrderBookCustomName(e.target.value)}
                                placeholder="Name oder Symbol, z. B. Bitcoin"
                                className="w-full h-8 px-2.5 text-xs rounded-lg bg-background text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-primary/20"
                            />
                        )}

                        <div className="flex flex-wrap items-center gap-1.5">
                            <label className="text-xs text-muted-foreground shrink-0">
                                {orderBookValidUntil ? 'Gültig bis' : 'Unbefristet · bis Limite'}
                            </label>
                            <input
                                type="date"
                                value={orderBookValidUntil}
                                onChange={(e) => setOrderBookValidUntil(e.target.value)}
                                className="h-7 px-2 text-xs font-mono tabular-nums rounded-lg bg-background text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-primary/20"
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
                                                    : "border-border bg-background hover:bg-muted text-muted-foreground hover:text-foreground"
                                            )}
                                        >
                                            {preset.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                            <span className="text-xs text-muted-foreground shrink-0">Tranche</span>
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
                                                    : "border-border bg-background hover:bg-muted text-muted-foreground hover:text-foreground"
                                            )}
                                        >
                                            {opt.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="flex items-center justify-end gap-1.5 pt-0.5">
                            <button
                                type="button"
                                onClick={() => setShowOrderBookForm(false)}
                                className="h-7 px-2.5 py-0 inline-flex items-center justify-center leading-none text-xs font-medium rounded-lg border border-border bg-background hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer whitespace-nowrap"
                            >
                                Abbrechen
                            </button>
                            <button
                                type="button"
                                onClick={handleSaveToOrderBook}
                                className="h-7 px-3 py-0 inline-flex items-center justify-center leading-none gap-1 text-xs font-semibold rounded-lg border border-blue-500/60 bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer whitespace-nowrap"
                            >
                                <Check className="size-3.5 shrink-0" />
                                <span>Speichern</span>
                            </button>
                        </div>
                    </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                        type="button"
                        disabled={!canTransferToBuySim}
                        onClick={handleTransferToBuySim}
                        title={canTransferToBuySim && shares !== null
                            ? `${shares.toLocaleString('de-CH', { maximumFractionDigits: fractionalMode ? 5 : 0 })} Stk.${selectedStock ? ` ${selectedStock.symbol}` : selectedQuickAsset ? ` ${selectedQuickAsset.symbol}` : ''} zu ${formatPriceInput(priceNum)} ${currency} in Kauf / Verkauf übernehmen`
                            : 'Betrag und Kurs eingeben'}
                        className={cn(
                            "w-full h-9 inline-flex items-center justify-center leading-none gap-1.5 px-3 py-0 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                            canTransferToBuySim
                                ? "border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 cursor-pointer active:scale-[0.99]"
                                : "border-border/50 bg-muted/20 text-muted-foreground/50 cursor-not-allowed"
                        )}
                    >
                        <span>In Kauf / Verkauf</span>
                        <ArrowRight className="size-3.5 shrink-0" />
                    </button>

                    <button
                        type="button"
                        disabled={!canTransferToBuySim}
                        onClick={() => setShowOrderBookForm(prev => !prev)}
                        title={canTransferToBuySim ? 'Direkt als Limit-Order ins Auftragsbuch speichern' : 'Betrag und Kurs eingeben'}
                        className={cn(
                            "w-full h-9 inline-flex items-center justify-center leading-none gap-1.5 px-3 py-0 rounded-lg border text-xs font-semibold transition-all whitespace-nowrap",
                            orderBookSavedFlash
                                ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-500 dark:text-emerald-400"
                                : canTransferToBuySim
                                    ? "border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 cursor-pointer active:scale-[0.99]"
                                    : "border-border/50 bg-muted/20 text-muted-foreground/50 cursor-not-allowed"
                        )}
                    >
                        {orderBookSavedFlash ? (
                            <>
                                <Check className="size-3.5 shrink-0" />
                                <span>Gespeichert</span>
                            </>
                        ) : (
                            <>
                                <BookOpen className="size-3.5 shrink-0" />
                                <span>Ins Auftragsbuch</span>
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}
