import { useState, useMemo, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { LandscapeBackButton } from '../components/LandscapeBackButton';
import { SimulationArchiveModal } from '../components/SimulationArchiveModal';
import { OrderBookModal } from '../components/OrderBookModal';
import { TradeRadarModal } from '../components/TradeRadarModal';
import type { SavedSimulation, OrderBookEntry } from '../types';

import { Coins, Gem, Settings2, Plus, Check, Eye, Pencil, FileText, Search, PlusCircle, X, BarChart3, PieChart, RefreshCw, HelpCircle, BookOpen, AlertTriangle, Telescope, FolderArchive, BookmarkPlus, ClipboardList, Calendar, Radar, Calculator as CalculatorIcon, Building2, ArrowRight } from 'lucide-react';
import { StockTypeFilter, matchesStockType, sortStocksByTypeThenName, type StockTypeFilterValue } from '../components/StockTypeFilter';
import { fetchStockHistory, searchStocks, fetchStockQuote, fetchSmartDividendSchedule, resolveKnownIsin } from '../services/yahoo-finance';

import { jsPDF } from 'jspdf';
import { usePortfolio } from '../context/PortfolioContext';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { convertToCHF } from '../utils/currency';
import { cn } from '../utils';
import { computeSmartAutoParams, applyRiskModeParams, calculateDcfFairValue, isActiveParamsFreshForSymbol, loadCryptoFairValueAnchor, computeCryptoFairValueForMode } from '../utils/fairValue';
import { buildTradeRadar, parseRadarReturnParams, resolveRadarInitialSource, type RadarCategory, type RadarViewSnapshot } from '../utils/tradeRadar';
import { getWithholdingTaxRate } from '../utils/tax';
import { isLikelyEtf } from '../utils/stockMetadata';
import { isSpotCryptoSymbol, PRECIOUS_METAL_QUICK_PRESETS, CRYPTO_QUICK_PRESETS, type PreciousMetalPreset, type CryptoQuickPreset } from '../utils/market';
import {
    applyBrokerFeePreset,
    buildSortedBrokerList,
    findBrokerFeePreset,
    isCryptoBrokerName
} from '../utils/brokerFees';
import { BrokerCombobox } from '../components/BrokerCombobox';
import { TARGET_SELL_TRANSFER_KEY, type TargetSellTransferPayload } from '../utils/targetSellCalculator';

const BANK_FEES_STORAGE_KEY = 'portfolio_last_bank_fees';

const getCryptoCoinLabel = (sym: string): string => {
    const clean = (sym || '').trim().toUpperCase();
    const m = /^([A-Z0-9]+)-(CHF|USD|EUR|GBP)$/.exec(clean);
    return m ? m[1] : 'Coins';
};

const saveBankFeesIfNonCrypto = (fees: any) => {
    if (!fees) return;
    const looksLikeBank = (fees.courtageMin || 0) > 0 || (fees.exchangeFee || 0) > 0 || (fees.stampDutyPercent || 0) > 0;
    if (looksLikeBank) {
        try {
            localStorage.setItem(BANK_FEES_STORAGE_KEY, JSON.stringify({
                courtagePercent: fees.courtagePercent,
                courtageMin: fees.courtageMin,
                stampDutyPercent: fees.stampDutyPercent,
                exchangeFee: fees.exchangeFee,
                fxMarkupPercent: fees.fxMarkupPercent
            }));
        } catch {
            // ignore storage errors
        }
    }
};

const getRestoredBankFees = (currentFees: any, stampDutyOverride?: number) => {
    const looksLikeCrypto = (currentFees?.courtageMin || 0) === 0 && (currentFees?.exchangeFee || 0) === 0 && (currentFees?.stampDutyPercent || 0) === 0;
    if (!looksLikeCrypto) {
        return stampDutyOverride !== undefined
            ? { ...currentFees, stampDutyPercent: stampDutyOverride }
            : currentFees;
    }
    try {
        const raw = localStorage.getItem(BANK_FEES_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            return {
                ...currentFees,
                ...parsed,
                ...(stampDutyOverride !== undefined ? { stampDutyPercent: stampDutyOverride } : {})
            };
        }
    } catch {
        // ignore parse errors
    }
    return {
        ...currentFees,
        courtagePercent: 0.1,
        courtageMin: 35,
        exchangeFee: 5.75,
        fxMarkupPercent: 1.5,
        stampDutyPercent: stampDutyOverride !== undefined ? stampDutyOverride : 0.075
    };
};

const getStampDutyForStock = (stock: { currency?: string; symbol?: string; isin?: string; type?: string; name?: string } | null | undefined): number => {
    if (!stock) return 0.075;
    if (isSpotCryptoSymbol(stock.symbol || '')) return 0;
    const curr = (stock.currency || '').toUpperCase();
    const sym = (stock.symbol || '').toUpperCase();
    const isin = (stock.isin || '').toUpperCase();
    const isEtf = stock.type?.toLowerCase() === 'etf' || isLikelyEtf({
        symbol: stock.symbol || '',
        name: stock.name || '',
        type: (stock.type === 'etf' || stock.type === 'stock') ? stock.type : undefined,
        isin: stock.isin
    });
    // UK Stamp Duty (0.50 % UK + 0.15 % CH = 0.65 %) gilt nur für echte UK-Aktien (ISIN GB...),
    // NICHT für ETFs (z. B. irische UCITS-ETFs wie VWRA.L mit ISIN IE...)
    const hasNonUkIsin = isin.length >= 2 && !isin.startsWith('GB');
    const isUKShare = !isEtf && !hasNonUkIsin && (isin.startsWith('GB') || curr === 'GBP' || sym.endsWith('.L'));
    if (isUKShare) return 0.65;
    if (curr !== 'CHF' && curr !== '') return 0.15;
    return 0.075;
};

export const getStockLimits = (stock: any, fxRates?: Record<string, number> | null) => {
    if (!stock) {
        return {
            limitA: null,
            limitB: null,
            limitC: null,
            manualLimit: null,
            savedManualLimit: null,
            activeType: null,
            targetPrice: null,
            sellA: null,
            sellB: null,
            sellC: null,
            savedManualSellLimit: null,
            activeSellType: null as 'sellA' | 'sellB' | 'sellC' | 'manual' | null,
            sellLimit: null,
            paramsA: null as any,
            paramsB: null as any,
            paramsC: null as any,
            fvA: null as number | null,
            fvB: null as number | null,
            fvC: null as number | null
        };
    }

    const symKey = (stock.symbol || '').trim().toUpperCase();
    let localEntry: any = null;
    if (symKey) {
        try {
            const map = JSON.parse(localStorage.getItem('fair_value_params_map') || '{}');
            if (map[symKey]) localEntry = map[symKey];
        } catch {
            // ignore
        }
    }
    const activeParams = stock.fairValueParams || localEntry;

    const effectivePrice = stock.currentPrice || stock.price || 0;
    let limitA: number | null = null;
    let limitB: number | null = null;
    let limitC: number | null = null;
    let sellA: number | null = null;
    let sellB: number | null = null;
    let sellC: number | null = null;
    let paramsA: any = null;
    let paramsB: any = null;
    let paramsC: any = null;
    let fvA: number | null = null;
    let fvB: number | null = null;
    let fvC: number | null = null;

    if (effectivePrice > 0 && symKey) {
        const cryptoAnchor = isSpotCryptoSymbol(symKey) ? loadCryptoFairValueAnchor(symKey) : null;
        if (cryptoAnchor) {
            const cA = computeCryptoFairValueForMode('conservative', cryptoAnchor.sma200W, cryptoAnchor.sma200D);
            const cB = computeCryptoFairValueForMode('quality', cryptoAnchor.sma200W, cryptoAnchor.sma200D);
            const cC = computeCryptoFairValueForMode('risk', cryptoAnchor.sma200W, cryptoAnchor.sma200D);
            fvA = parseFloat(cA.fairValue.toFixed(2));
            limitA = parseFloat(cA.buyPrice.toFixed(2));
            sellA = parseFloat((cA.fairValue * 1.25).toFixed(2));
            fvB = parseFloat(cB.fairValue.toFixed(2));
            limitB = parseFloat(cB.buyPrice.toFixed(2));
            sellB = parseFloat((cB.fairValue * 1.30).toFixed(2));
            fvC = parseFloat(cC.fairValue.toFixed(2));
            limitC = parseFloat(cC.buyPrice.toFixed(2));
            sellC = parseFloat((cC.fairValue * 1.25).toFixed(2));
        } else {
        const qStub = {
            price: effectivePrice,
            dividendYield: stock.dividendYield,
            eps: stock.eps,
            forwardEps: stock.forwardEps,
            trailingPE: stock.trailingPE,
            forwardPE: stock.forwardPE,
            kcv: stock.kcv,
            sector: stock.sector,
            currency: stock.currency
        };
        try {
            const smartC = computeSmartAutoParams(qStub, null, stock, symKey, 'conservative', fxRates);
            const isEtfStock = Boolean(smartC.isEtf);
            const sellMultA = isEtfStock ? 1.20 : 1.25;
            const sellMultB = isEtfStock ? 1.25 : 1.30;
            const paramsFresh = isActiveParamsFreshForSymbol(symKey, activeParams);
            const resolvedParamsA =
                paramsFresh && activeParams?.valuationMode === 'conservative' && !activeParams?.isCustom && (activeParams?.eps ?? 0) > 0
                    ? activeParams
                    : smartC;
            paramsA = resolvedParamsA;
            const dcfC = calculateDcfFairValue(resolvedParamsA, effectivePrice);
            if (dcfC.buyPrice > 0) {
                limitA = parseFloat(dcfC.buyPrice.toFixed(2));
            }
            if (dcfC.fairValue > 0) {
                fvA = parseFloat(dcfC.fairValue.toFixed(2));
                sellA = parseFloat((dcfC.fairValue * sellMultA).toFixed(2));
            }
            const smartR = applyRiskModeParams(smartC);
            const resolvedParamsC =
                paramsFresh && activeParams?.valuationMode === 'risk' && !activeParams?.isCustom && (activeParams?.eps ?? 0) > 0
                    ? activeParams
                    : smartR;
            paramsC = resolvedParamsC;
            const dcfR = calculateDcfFairValue(resolvedParamsC, effectivePrice);
            if (dcfR.buyPrice > 0) {
                limitC = parseFloat(dcfR.buyPrice.toFixed(2));
            }
            if (dcfR.fairValue > 0) {
                fvC = parseFloat(dcfR.fairValue.toFixed(2));
                sellC = parseFloat((dcfR.fairValue * sellMultA).toFixed(2));
            }

            const smartQ = computeSmartAutoParams(qStub, null, stock, symKey, 'quality', fxRates);
            const resolvedParamsB =
                paramsFresh && activeParams?.valuationMode === 'quality' && !activeParams?.isCustom && (activeParams?.eps ?? 0) > 0
                    ? activeParams
                    : smartQ;
            paramsB = resolvedParamsB;
            const dcfQ = calculateDcfFairValue(resolvedParamsB, effectivePrice);
            if (dcfQ.buyPrice > 0) {
                limitB = parseFloat(dcfQ.buyPrice.toFixed(2));
            }
            if (dcfQ.fairValue > 0) {
                fvB = parseFloat(dcfQ.fairValue.toFixed(2));
                sellB = parseFloat((dcfQ.fairValue * sellMultB).toFixed(2));
            }
        } catch {
            // ignore
        }
        }
    }

    let manualLimit: number | null = null;
    let activeType: 'limitA' | 'limitB' | 'limitC' | 'fairValue' | 'manual' | null = null;

    if (stock.targetPrice && stock.targetPrice > 0) {
        const tp = parseFloat(stock.targetPrice.toFixed(2));
        if (stock.targetPriceType === 'fairValue') {
            activeType = 'fairValue';
        } else if (stock.targetPriceType === 'risk') {
            activeType = 'limitC';
        } else if (stock.targetPriceType === 'quality') {
            activeType = 'limitB';
        } else if (stock.targetPriceType === 'conservative') {
            activeType = 'limitA';
        } else if (stock.targetPriceType === 'manual') {
            activeType = 'manual';
            manualLimit = tp;
        } else if (activeParams?.isCustom) {
            activeType = 'manual';
            manualLimit = tp;
        } else if (limitA !== null && Math.abs(tp - limitA) < 0.05) {
            activeType = 'limitA';
        } else if (limitB !== null && Math.abs(tp - limitB) < 0.05) {
            activeType = 'limitB';
        } else if (limitC !== null && Math.abs(tp - limitC) < 0.05) {
            activeType = 'limitC';
        } else if (activeParams?.valuationMode === 'quality') {
            activeType = 'limitB';
        } else if (activeParams?.valuationMode === 'conservative') {
            activeType = 'limitA';
        } else if (activeParams?.valuationMode === 'risk') {
            activeType = 'limitC';
        } else {
            activeType = 'manual';
            manualLimit = tp;
        }
    }

    const rawStoredManual =
        Number(stock.fairValueParams?.manualTargetPrice) ||
        Number(localEntry?.manualTargetPrice) ||
        (manualLimit ?? 0);
    const savedManualLimit = rawStoredManual > 0 ? parseFloat(rawStoredManual.toFixed(2)) : null;

    // Active Sell Limit classification (A / B / C / Manual) — strictly independent from Buy Limit!
    let activeSellType: 'sellA' | 'sellB' | 'sellC' | 'manual' | null = null;
    let detectedManualSell: number | null = null;
    const savedSellType = (stock.sellLimitType || stock.fairValueParams?.sellLimitType || localEntry?.sellLimitType) as
        | 'conservative'
        | 'quality'
        | 'risk'
        | 'manual'
        | undefined;

    if (stock.sellLimit && stock.sellLimit > 0) {
        const sp = parseFloat(stock.sellLimit.toFixed(2));
        if (savedSellType === 'conservative') {
            activeSellType = 'sellA';
        } else if (savedSellType === 'quality') {
            activeSellType = 'sellB';
        } else if (savedSellType === 'risk') {
            activeSellType = 'sellC';
        } else if (savedSellType === 'manual') {
            activeSellType = 'manual';
            detectedManualSell = sp;
        } else if (sellA !== null && Math.abs(sp - sellA) < 0.05) {
            activeSellType = 'sellA';
        } else if (sellB !== null && Math.abs(sp - sellB) < 0.05) {
            activeSellType = 'sellB';
        } else if (sellC !== null && Math.abs(sp - sellC) < 0.05) {
            activeSellType = 'sellC';
        } else {
            activeSellType = 'manual';
            detectedManualSell = sp;
        }
    }

    const rawStoredManualSell =
        Number(stock.fairValueParams?.manualSellLimit) ||
        Number(localEntry?.manualSellLimit) ||
        (detectedManualSell ?? 0);
    const savedManualSellLimit = rawStoredManualSell > 0 ? parseFloat(rawStoredManualSell.toFixed(2)) : null;

    return {
        limitA,
        limitB,
        limitC,
        manualLimit,
        savedManualLimit,
        activeType,
        targetPrice: stock.targetPrice,
        sellA,
        sellB,
        sellC,
        savedManualSellLimit,
        activeSellType,
        sellLimit: stock.sellLimit,
        paramsA,
        paramsB,
        paramsC,
        fvA,
        fvB,
        fvC
    };
};

const getPriceClassification = (
    currentPrice: number,
    marketPrice: number | undefined,
    limits: ReturnType<typeof getStockLimits>,
    currency?: string
) => {
    if (!currentPrice || currentPrice <= 0) return null;

    const isGbp = currency === 'GBp' || currency === 'GBP';
    const matchesVal = (a: number, b: number) => {
        if (Math.abs(a - b) < 0.02) return true;
        if (isGbp && (Math.abs(a - b / 100) < 0.001 || Math.abs(a * 100 - b) < 0.1)) return true;
        return false;
    };

    // 1. Matches Limit A
    if (limits.limitA !== null && matchesVal(currentPrice, limits.limitA)) {
        return {
            type: 'limitA' as const,
            label: 'Limit A',
            detail: 'Sicherheit A',
            colorClass: 'text-blue-400 font-bold',
            badgeClass: 'text-blue-400 bg-blue-500/15 border-blue-500/30',
        };
    }

    // 2. Matches Limit B
    if (limits.limitB !== null && matchesVal(currentPrice, limits.limitB)) {
        return {
            type: 'limitB' as const,
            label: 'Limit B',
            detail: 'Qualität B',
            colorClass: 'text-purple-400 font-bold',
            badgeClass: 'text-purple-400 bg-purple-500/15 border-purple-500/30',
        };
    }

    // 3. Matches Limit C
    if (limits.limitC !== null && matchesVal(currentPrice, limits.limitC)) {
        return {
            type: 'limitC' as const,
            label: 'Limit C',
            detail: 'Risiko C',
            colorClass: 'text-amber-400 font-bold',
            badgeClass: 'text-amber-400 bg-amber-500/15 border-amber-500/30',
        };
    }

    // 4. Matches stock.targetPrice (could be A, B, C, Fairer Wert, or Manual)
    if (limits.targetPrice !== null && limits.targetPrice !== undefined && matchesVal(currentPrice, limits.targetPrice)) {
        if (limits.activeType === 'limitA') {
            return {
                type: 'limitA' as const,
                label: 'Limit A',
                detail: 'Sicherheit A',
                colorClass: 'text-blue-400 font-bold',
                badgeClass: 'text-blue-400 bg-blue-500/15 border-blue-500/30',
            };
        }
        if (limits.activeType === 'limitB') {
            return {
                type: 'limitB' as const,
                label: 'Limit B',
                detail: 'Qualität B',
                colorClass: 'text-purple-400 font-bold',
                badgeClass: 'text-purple-400 bg-purple-500/15 border-purple-500/30',
            };
        }
        if (limits.activeType === 'limitC') {
            return {
                type: 'limitC' as const,
                label: 'Limit C',
                detail: 'Risiko C',
                colorClass: 'text-amber-400 font-bold',
                badgeClass: 'text-amber-400 bg-amber-500/15 border-amber-500/30',
            };
        }
        if (limits.activeType === 'fairValue') {
            return {
                type: 'fairValue' as const,
                label: 'FW',
                detail: 'Fairer Wert',
                colorClass: 'text-blue-400 font-bold',
                badgeClass: 'text-blue-400 bg-blue-500/15 border-blue-500/30',
            };
        }
        return {
            type: 'manual' as const,
            label: 'Limit M',
            detail: 'Gespeichertes Kauflimit M',
            colorClass: 'text-pink-400 font-bold',
            badgeClass: 'text-pink-400 bg-pink-500/15 border-pink-500/30',
        };
    }

    // 5. Matches previously saved Manual Limit
    if (limits.savedManualLimit !== null && matchesVal(currentPrice, limits.savedManualLimit)) {
        return {
            type: 'manual' as const,
            label: 'Limit M',
            detail: 'Gespeichertes Kauflimit M',
            colorClass: 'text-pink-400 font-bold',
            badgeClass: 'text-pink-400 bg-pink-500/15 border-pink-500/30',
        };
    }

    // 6. Matches current market price
    if (marketPrice !== undefined && marketPrice > 0 && matchesVal(currentPrice, marketPrice)) {
        return {
            type: 'market' as const,
            label: 'Marktkurs',
            detail: 'Aktueller Kurs',
            colorClass: 'text-foreground',
            badgeClass: 'text-muted-foreground bg-muted/30 border-border/50',
        };
    }

    // 7. Otherwise: user entered a custom price manually!
    return {
        type: 'manual' as const,
        label: 'Manuell',
        detail: 'Eigener Kaufkurs',
        colorClass: 'text-pink-400 font-bold',
        badgeClass: 'text-pink-400 bg-pink-500/15 border-pink-500/30',
    };
};

// Helper component for comma-friendly number input
const LocalNumberInput = ({ value, onChange, className, step = "any", title, placeholder }: {
    value: number | undefined;
    onChange: (val: number) => void;
    className?: string;
    step?: string;
    title?: string;
    placeholder?: string;
}) => {
    const [localValue, setLocalValue] = useState(value?.toString() || '');
    const lastEmitted = useRef(value);

    useEffect(() => {
        // Only sync if the external value is different from what we last emitted
        // This prevents cursor jumping and overwriting valid intermediate states (like "1." or "")
        if (value !== undefined && value !== lastEmitted.current) {
            setLocalValue(value.toString());
            lastEmitted.current = value;
        } else if (value === undefined && lastEmitted.current !== undefined) {
            setLocalValue('');
            lastEmitted.current = undefined;
        }
    }, [value]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const newVal = e.target.value;
        setLocalValue(newVal);

        // Replace comma with dot for parsing
        const normalized = newVal.replace(',', '.');
        const parsed = parseFloat(normalized);

        if (!isNaN(parsed)) {
            lastEmitted.current = parsed;
            onChange(parsed);
        } else if (newVal === '') {
            lastEmitted.current = 0;
            onChange(0);
        }
    };

    return (
        <input
            type="text"
            inputMode="decimal"
            step={step}
            value={localValue}
            onChange={handleChange}
            className={className}
            title={title}
            placeholder={placeholder}
        />
    );
};

// Helper Component for Stock Management List Items (v3.12.123)
const StockListItem = ({ stock, onClick, subtitle }: { stock: any; onClick: () => void; subtitle?: string }) => (
    <button
        type="button"
        onClick={onClick}
        className="w-full p-3 hover:bg-muted transition-colors text-left flex items-center gap-3"
    >
        {stock.logoUrl ? (
            <div className="size-10 rounded-lg p-1 bg-white border border-border flex items-center justify-center overflow-hidden">
                <img
                    src={stock.logoUrl}
                    alt={stock.name}
                    className="w-full h-full object-contain"
                />
            </div>
        ) : (
            <div className="size-10 rounded-lg bg-primary/10 flex items-center justify-center text-primary font-bold border border-primary/20">
                {stock.symbol.slice(0, 2)}
            </div>
        )}
        <div className="flex-1 min-w-0">
            <div className="font-semibold flex items-center gap-2 truncate">
                <span className="truncate">{stock.name}</span>
                {stock.type === 'etf' && <span className="shrink-0 text-xs bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-1.5 py-0.5 rounded">ETF</span>}
            </div>
            <div className="text-xs text-muted-foreground flex items-center gap-2">
                <span className="font-mono">{stock.symbol}</span>
                {subtitle && (
                    <>
                        <span className="text-muted-foreground/30">•</span>
                        <span className="font-medium text-primary/70">{subtitle}</span>
                    </>
                )}
            </div>
        </div>
        <div className="text-right shrink-0">
            <div className="font-medium text-sm">
                {stock.currentPrice.toLocaleString('de-CH', { style: 'currency', currency: stock.currency === 'GBp' ? 'GBP' : stock.currency })}
            </div>
        </div>
    </button>
);

// Helper: Jahresdividende aus dividendAmount (mit Frequenz) oder Fallback aus dividendYield * currentPrice berechnen
function resolveAnnualDividendForStock(stock: {
    dividendAmount?: number;
    dividendYield?: number;
    dividendFrequency?: string;
    distributionPolicy?: string;
    currentPrice?: number;
    currency?: string;
}): number {
    if (stock.distributionPolicy === 'accumulating') return 0;
    const rawAmount = stock.dividendAmount || 0;
    if (rawAmount > 0) {
        const freq = stock.dividendFrequency && stock.dividendFrequency !== 'none' ? stock.dividendFrequency : 'annually';
        let annual = rawAmount;
        if (freq === 'quarterly') annual *= 4;
        else if (freq === 'monthly') annual *= 12;
        else if (freq === 'semi-annually') annual *= 2;
        return stock.currency === 'GBp' ? annual / 100 : annual;
    }
    if (stock.dividendYield && stock.dividendYield > 0 && stock.currentPrice && stock.currentPrice > 0) {
        const normPrice = stock.currency === 'GBp' ? stock.currentPrice / 100 : stock.currentPrice;
        return parseFloat((normPrice * (stock.dividendYield / 100)).toFixed(4));
    }
    return 0;
}

export function DividendCalculator() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { stocks, watchlists, addStock, addToWatchlist, removeFromWatchlist, updateStock, simulatorState, updateSimulatorState, positions, addPosition, updatePosition, deletePosition, simulations, addSimulation, addOrderBookEntry, orderBook, refreshAllPrices, isGlobalRefreshing } = usePortfolio();
    const { rates } = useExchangeRates();

    // Catch-all: Ensure GBp is always converted to GBP on mount/update
    useEffect(() => {
        if (simulatorState.simCurrency === 'GBp') {
            updateSimulatorState({
                simCurrency: 'GBP',
                price: simulatorState.price / 100,
                ...(simulatorState.buyPrice ? { buyPrice: simulatorState.buyPrice / 100 } : {}),
                ...(simulatorState.sellPrice ? { sellPrice: simulatorState.sellPrice / 100 } : {}),
                dividend: simulatorState.dividend / 100
            });
        }
    }, [simulatorState.simCurrency, simulatorState.price, simulatorState.buyPrice, simulatorState.sellPrice, simulatorState.dividend, updateSimulatorState]);

    // Load planned purchase from URL parameter
    const lastLoadedParamRef = useRef<string | null>(null);
    useEffect(() => {
        const stockId = searchParams.get('stock');
        const urlMode = searchParams.get('mode') === 'sell' ? 'sell' : 'buy';
        const urlPriceRaw = searchParams.get('price');
        const urlPriceParsed = urlPriceRaw ? parseFloat(urlPriceRaw) : NaN;
        const currentParamKey = `${stockId || ''}:${urlMode}:${urlPriceRaw || ''}`;

        if (stockId && stockId !== 'new' && currentParamKey !== lastLoadedParamRef.current) {
            const stock = stocks.find(s => String(s.id) === String(stockId) || s.symbol.toLowerCase() === stockId.toLowerCase());
            if (stock) {
                lastSyncedStockIdRef.current = stock.id;
                const ownedPos = positions.find(p => String(p.stockId) === String(stock.id) && p.shares > 0);
                // Start with the active saved buy/sell limit (falls back to live market price when no limit is set),
                // unless an explicit ?price= was passed (e.g. from Finanz Rechner). Keep Buy & Sell prices strictly independent!
                const livePrice = stock.currency === 'GBp' ? stock.currentPrice / 100 : stock.currentPrice;
                const effectivePrice = Number.isFinite(urlPriceParsed) && urlPriceParsed > 0
                    ? urlPriceParsed
                    : livePrice;
                const initBuyPrice = urlMode === 'buy' ? effectivePrice : livePrice;
                const initSellPrice = urlMode === 'sell' ? effectivePrice : livePrice;

                const stampDutyParam = getStampDutyForStock(stock);
                const stockIsCrypto = isSpotCryptoSymbol(stock.symbol);
                const stockIsAccumulating = stock.distributionPolicy === 'accumulating';

                const stockFreq = stock.dividendFrequency && stock.dividendFrequency !== 'none' ? stock.dividendFrequency : 'annually';
                const annualDiv = stockIsCrypto ? 0 : resolveAnnualDividendForStock(stock);

                if (stockIsCrypto) saveBankFeesIfNonCrypto(simulatorState.fees);
                const resolvedBroker = ownedPos?.broker
                    || (stockIsCrypto
                        ? (isCryptoBrokerName(simulatorState.simBroker) ? (simulatorState.simBroker || 'Kraken') : 'Kraken')
                        : (!isCryptoBrokerName(simulatorState.simBroker) ? (simulatorState.simBroker || '') : ''));
                const brokerPresetFees = applyBrokerFeePreset(resolvedBroker, simulatorState.fees, {
                    isCrypto: stockIsCrypto,
                    defaultStampDuty: stampDutyParam
                });
                const nextFees = brokerPresetFees
                    || (stockIsCrypto
                        ? { ...simulatorState.fees, courtagePercent: 0.25, courtageMin: 0, stampDutyPercent: 0, exchangeFee: 0, fxMarkupPercent: 0 }
                        : getRestoredBankFees(simulatorState.fees, stampDutyParam));
                const defaultCryptoShares = stockIsCrypto && urlMode === 'buy' && effectivePrice >= 1000
                    ? parseFloat((1000 / effectivePrice).toFixed(6))
                    : undefined;

                updateSimulatorState({
                    selectedStockId: stock.id,
                    mode: urlMode,
                    ...(urlMode === 'sell' && ownedPos
                        ? { shares: ownedPos.shares }
                        : defaultCryptoShares !== undefined
                            ? { shares: defaultCryptoShares }
                            : { shares: 1 }),
                    simName: stock.name,
                    simSymbol: stock.symbol,
                    simIsin: stock.isin || '',
                    simBroker: resolvedBroker,
                    simCurrency: stock.currency === 'GBp' ? 'GBP' : stock.currency,
                    simType: stockIsCrypto ? 'crypto' : stock.type,
                    simDistributionPolicy: stock.distributionPolicy || (stockIsAccumulating ? 'accumulating' : 'distributing'),
                    simFrequency: stockIsAccumulating || stockIsCrypto ? undefined : stockFreq,
                    price: parseFloat(effectivePrice.toFixed(4)),
                    buyPrice: parseFloat(initBuyPrice.toFixed(4)),
                    sellPrice: parseFloat(initSellPrice.toFixed(4)),
                    dividend: annualDiv,
                    fees: nextFees
                });
                lastLoadedParamRef.current = currentParamKey;
            }
        }
        // Reset when no stock parameter
        if (!stockId) {
            lastLoadedParamRef.current = null;
        }
    }, [searchParams, stocks, positions, updateSimulatorState]);




    // PDF Export Handler
    const handleExportPDF = (skipAutoArchive = false) => {
        const doc = new jsPDF();
        const { shares, price, dividend, selectedStockId, simName, simSymbol, fees, mode, simCurrency } = simulatorState;

        // Find Stock for ISIN/Details
        let stockIsin = '';
        if (selectedStockId && selectedStockId !== 'new') {
            const stock = stocks.find(s => s.id === selectedStockId);
            if (stock) {
                stockIsin = stock.isin || '';
            }
        }

        // Colors
        const primaryColor = '#0f172a'; // Slate 900
        const accentColor = mode === 'buy' ? '#16a34a' : '#dc2626'; // Green or Red

        // Header
        doc.setFontSize(22);
        doc.setTextColor(primaryColor);
        doc.text('Kauf / Verkauf Abrechnung', 20, 25);

        doc.setFontSize(10);
        doc.setTextColor('#1e293b'); // Dark Slate for Timestamp
        doc.text(`Erstellt am: ${new Date().toLocaleDateString('de-DE')} ${new Date().toLocaleTimeString('de-DE')}`, 20, 32);

        // Transaction Type Badge
        doc.setFillColor(accentColor);
        doc.roundedRect(150, 18, 40, 12, 2, 2, 'F');
        doc.setTextColor('#ffffff');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text(mode === 'buy' ? 'KAUF' : 'VERKAUF', 170, 26, { align: 'center' });

        // Stock Details (Dynamic multi-line positioning to prevent overlap)
        doc.setTextColor(primaryColor);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        let stockName = simName || 'Unbekannte Aktie';
        let stockSymbol = simSymbol || 'N/A';

        if (selectedStockId && selectedStockId !== 'new') {
            const stock = stocks.find(s => s.id === selectedStockId);
            if (stock) {
                stockName = stock.name;
                stockSymbol = stock.symbol;
            }
        }

        let headerY = 46;
        const titleText = `${stockName} (${stockSymbol})`;
        const titleLines = doc.splitTextToSize(titleText, 170);
        doc.text(titleLines, 20, headerY);
        headerY += (titleLines.length * 5.5) + 2;

        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor('#475569');
        const metaParts = [];
        if (stockIsin) metaParts.push(`ISIN: ${stockIsin}`);
        if (isAccumulating) {
            metaParts.push('Ausschüttung: Thesaurierend (Automatische Reinvestition)');
        } else {
            const freqTextHeader = (simFrequency || 'annually') === 'monthly' ? 'Monatlich' : (simFrequency || 'annually') === 'quarterly' ? 'Quartalsweise' : (simFrequency || 'annually') === 'semi-annually' ? 'Halbjährlich' : 'Jährlich';
            metaParts.push(`Ausschüttung: ${freqTextHeader}`);
        }
        const metaLines = doc.splitTextToSize(metaParts.join('  •  '), 170);
        doc.text(metaLines, 20, headerY);
        headerY += (metaLines.length * 4.5) + 6;



        // Helper for currency formatting (Currency suffix at the end for clean, calm right-alignment)
        const fmtMoney = (val: number, curr: string) => {
            const formattedNum = new Intl.NumberFormat('de-CH', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
            }).format(val);
            return `${formattedNum} ${curr}`;
        };

        // Derived Logic & Currency Conversion for TOTALS only
        // 1. Calculate Volume in Native Currency
        const volumeNative = shares * price;

        // 2. Convert to CHF for Fees & Total Display
        // Helper to get CHF value
        const getCHF = (val: number, currency: string) => {
            if (!currency || currency === 'CHF') return val;

            // Base conversion
            const baseCHF = convertToCHF(val, currency, rates);

            // Apply FX Markup (Bank Fee)
            // BUY: You pay MORE CHF => Rate increases (Multiply by 1 + markup)
            // SELL: You receive LESS CHF => Rate decreases (Multiply by 1 - markup)
            const markup = (fees.fxMarkupPercent || 0) / 100;

            if (mode === 'buy') {
                return baseCHF * (1 + markup);
            } else {
                return baseCHF * (1 - markup);
            }
        };

        const volumeCHF = getCHF(volumeNative, simCurrency || 'CHF');

        // Usually broker fees are defined in CHF/Base Currency or calculated on value.
        // Let's assume fees are calculated on the CHF value of the transaction.
        // Fees Calculation
        const feeCurrency = fees.feeCurrency || 'CHF';
        const isNativeFees = feeCurrency === 'NATIVE';
        // Special handling for GBp (Pence) -> treat Native Fees as GBP (Pounds)
        const isGBp = simCurrency === 'GBp';
        const displayFeeCurrency = (isNativeFees && isGBp) ? 'GBP' : (isNativeFees ? simCurrency : 'CHF');

        // Calculate Fees
        let calcCourtage = 0;
        let calcStamp = 0;
        let totalFeesInFeeCurrency = 0;

        if (isNativeFees) {
            // NATIVE CURRENCY LOGIC
            if (isGBp) {
                // Treat as GBP (Pounds)
                // Volume is in Pence.
                // Courtage % is of Volume => Result in Pence. Need directly in Pounds (/100).
                const volPence = volumeNative;
                const courtagePence = volPence * (fees.courtagePercent / 100);
                const courtagePoundsDerived = courtagePence / 100;

                // Min is in Pounds
                calcCourtage = Math.max(courtagePoundsDerived, fees.courtageMin);

                // Stamp % of Volume => Result in Pence. Need in Pounds (/100).
                const stampPence = volPence * (fees.stampDutyPercent / 100);
                calcStamp = stampPence / 100;

                // Exchange Fee is in Pounds (Input)
                // Total in Pounds
                totalFeesInFeeCurrency = calcCourtage + calcStamp + fees.exchangeFee;

            } else {
                // Standard Native (e.g. USD, EUR)
                const feeBaseVolume = volumeNative;
                calcCourtage = Math.max(feeBaseVolume * (fees.courtagePercent / 100), fees.courtageMin);
                calcStamp = feeBaseVolume * (fees.stampDutyPercent / 100);
                totalFeesInFeeCurrency = calcCourtage + calcStamp + fees.exchangeFee;
            }
        } else {
            // CHF BASE LOGIC (Default)
            // Everything calculated based on volumeCHF
            calcCourtage = Math.max(volumeCHF * (fees.courtagePercent / 100), fees.courtageMin);
            calcStamp = volumeCHF * (fees.stampDutyPercent / 100);
            totalFeesInFeeCurrency = calcCourtage + calcStamp + fees.exchangeFee;
        }

        // Convert Total Fees to CHF for final summation
        let totalFeesCHF = totalFeesInFeeCurrency;
        if (isNativeFees) {
            // If GBp, we effectively already converted to GBP (Pounds). So convert GBP -> CHF (inkl. FX-Marge).
            // If other, convert SimCurrency -> CHF (inkl. FX-Marge).
            const conversionSourceCurrency = isGBp ? 'GBP' : simCurrency;
            totalFeesCHF = getCHF(totalFeesInFeeCurrency, conversionSourceCurrency);
        }

        const totalFees = totalFeesCHF;

        // Totals in CHF
        const totalInvestCHF = mode === 'buy' ? volumeCHF + totalFees : 0;
        const totalProceedsCHF = mode === 'sell' ? volumeCHF - totalFees : 0;

        const selectedStock = stocks.find(s => s.id === selectedStockId);
        const curStockPrice = selectedStock ? (selectedStock.currency === 'GBp' ? selectedStock.currentPrice / 100 : selectedStock.currentPrice) : 0;
        const priceRatio = (curStockPrice > 0 && price > 0) ? (curStockPrice / price) : 1;
        const annualDivNative = (shares * dividend) * priceRatio;
        const annualDividendCHF = getCHF(annualDivNative, simCurrency || 'CHF');

        const grossYield = price > 0 ? (dividend / price) * 100 : 0;
        // const netYield = totalInvestCHF > 0 ? (annualDividendCHF / totalInvestCHF) * 100 : 0; // Not used in PDF

        // Table Data (Dynamically positioned below title and metadata)
        const startY = Math.max(headerY, 68);
        const col1 = 20;
        const rowHeight = 10;

        doc.setFontSize(11);

        // Rows
        const drawRow = (label: string, value: string, y: number, boldValue = false) => {
            doc.setTextColor('#1e293b');
            doc.setFont('helvetica', 'normal');
            doc.text(label, col1, y);

            doc.setTextColor(primaryColor);
            if (boldValue) doc.setFont('helvetica', 'bold');
            else doc.setFont('helvetica', 'normal');
            doc.text(value, 190, y, { align: 'right' });

            // Dotted line
            doc.setDrawColor('#94a3b8');
            doc.setLineWidth(0.1);
            doc.line(col1 + doc.getTextWidth(label) + 2, y - 1, 188 - doc.getTextWidth(value), y - 1);
        };

        const displayCurr = simCurrency === 'GBp' ? 'GBP' : (simCurrency || 'CHF');

        drawRow('Anzahl', `${shares} Stk.`, startY);
        drawRow('Kurs', fmtMoney(price, displayCurr), startY + rowHeight);
        drawRow('Volumen', fmtMoney(volumeNative, displayCurr), startY + rowHeight * 2);

        // Fees Block
        let currentY = startY + rowHeight * 3 + 5;
        doc.setFontSize(10);
        doc.setTextColor(primaryColor);
        doc.text('Gebührenaufstellung', col1, currentY);
        currentY += 8;

        drawRow('Courtage', fmtMoney(calcCourtage, displayFeeCurrency), currentY);
        drawRow('Stempelsteuer', fmtMoney(calcStamp, displayFeeCurrency), currentY + rowHeight);
        drawRow('Börsengebühr', fmtMoney(fees.exchangeFee, displayFeeCurrency), currentY + rowHeight * 2);
        drawRow('Total Gebühren', fmtMoney(totalFeesInFeeCurrency, displayFeeCurrency), currentY + rowHeight * 3, true);

        let feesBlockY = currentY + rowHeight * 3;

        // If Fee Currency is NOT CHF, show Total Fees in CHF on a new line below
        if (displayFeeCurrency !== 'CHF') {
            feesBlockY += rowHeight;
            drawRow('Total Gebühren (CHF)', fmtMoney(totalFeesCHF, 'CHF'), feesBlockY, true);
        }

        // Exchange Rate (Moved below Total Gebühren as per user request)
        if (simCurrency && simCurrency !== 'CHF') {
            const displayBaseCurr = simCurrency === 'GBp' ? 'GBP' : simCurrency;
            const baseRate = rates[displayBaseCurr]; // e.g. 0.93 for GBP

            if (baseRate) {
                const markup = (fees.fxMarkupPercent || 0) / 100;
                let effectiveRate = (1 / baseRate);
                if (mode === 'buy') effectiveRate *= (1 + markup);
                else effectiveRate *= (1 - markup);

                const exchangeRateY = feesBlockY + 8; // Bit of spacing below the last fee line

                doc.setFontSize(9);
                doc.setTextColor('#1e293b');
                doc.text(`Wechselkurs: 1 ${displayBaseCurr} = ${effectiveRate.toFixed(4)} CHF`, 20, exchangeRateY);

                // Push block down for Total Sum
                // We used `currentY` to track broad sections, but we drifted with `feesBlockY`.
                // Let's reset `currentY` to be consistent with where we ended.
                // We ended at `exchangeRateY`.
                // The next block (Total Block) starts at `currentY`.
                // The original code did `currentY += rowHeight * 4 + 10;` which was static.
                // We need to be dynamic now.
                currentY = exchangeRateY;
            } else {
                // No exchange rate printed, but maybe extra fee line was printed.
                currentY = feesBlockY;
            }
        } else {
            // No exchange rate, maybe extra fee line? (Unlikely if CHF, but logic holds)
            currentY = feesBlockY;
        }

        // Total Block (Always CHF as per logic)
        // Add some breathing room before the gray box
        currentY += 15;
        doc.setFillColor('#f1f5f9'); // Slate 100
        doc.rect(15, currentY - 8, 180, 20, 'F');

        doc.setFontSize(14);
        doc.setTextColor(primaryColor);
        doc.setFont('helvetica', 'bold');
        const totalLabel = mode === 'buy' ? 'INVESTITION TOTAL' : 'NETTO ERLÖS';
        const totalValue = mode === 'buy' ? totalInvestCHF : totalProceedsCHF;

        doc.text(totalLabel, 25, currentY + 5);
        // Always display Total in CHF
        doc.text(fmtMoney(totalValue, 'CHF'), 185, currentY + 5, { align: 'right' });

        // Precalculate Tax & Frequency for PDF and Simulation Archive
        const stockForTaxPdf = selectedStock || { isin: simIsin, symbol: simSymbol, currency: simCurrency as any };
        const taxRatePdf = getWithholdingTaxRate(stockForTaxPdf);
        const taxFactorPdf = 1 - (taxRatePdf / 100);
        const annualDivNativeNetPdf = annualDivNative * taxFactorPdf;
        const annualDividendCHFNetPdf = annualDividendCHF * taxFactorPdf;

        const pdfFreq = simFrequency || 'annually';
        const pdfFreqFactor = pdfFreq === 'monthly' ? 12 : pdfFreq === 'quarterly' ? 4 : pdfFreq === 'semi-annually' ? 2 : 1;
        const pdfFreqName = pdfFreq === 'monthly' ? 'Monats' : pdfFreq === 'quarterly' ? 'Quartals' : pdfFreq === 'semi-annually' ? 'Halbjahres' : 'Jahres';

        // Yield Info (Buy Only) - Omit if accumulating or zero dividend
        if (mode === 'buy' && !isAccumulating && annualDividendCHF > 0) {

            const hasForeignCurr = simCurrency && simCurrency !== 'CHF';
            const fmtNative = (amt: number) => fmtMoney(simCurrency === 'GBp' ? amt / 100 : amt, displayCurr);

            currentY += 20;
            doc.setFontSize(10);
            doc.setTextColor('#1e293b');
            doc.setFont('helvetica', 'normal');

            // Gross Annual Dividend
            doc.text(taxRatePdf > 0 ? 'Jährl. Ausschüttung (Brutto):' : 'Jährl. Ausschüttung:', 20, currentY);
            doc.setTextColor(primaryColor);
            const grossPdfStr = hasForeignCurr
                ? `${fmtMoney(annualDividendCHF, 'CHF')} (${fmtNative(annualDivNative)})`
                : fmtMoney(annualDividendCHF, 'CHF');
            doc.text(grossPdfStr, 190, currentY, { align: 'right' });

            // Withholding Tax Row (if applicable)
            if (taxRatePdf > 0) {
                currentY += 6;
                doc.setFontSize(9);
                doc.setTextColor('#dc2626');
                const taxCHFPdf = annualDividendCHF - annualDividendCHFNetPdf;
                const taxNativePdf = annualDivNative - annualDivNativeNetPdf;
                const taxStr = hasForeignCurr
                    ? `- ${fmtMoney(taxCHFPdf, 'CHF')} (- ${fmtNative(taxNativePdf)})`
                    : `- ${fmtMoney(taxCHFPdf, 'CHF')}`;
                doc.text(`Quellensteuer (${taxRatePdf}%):`, 20, currentY);
                doc.text(taxStr, 190, currentY, { align: 'right' });

                currentY += 6;
                doc.setFontSize(10);
                doc.setTextColor('#1e293b');
                doc.setFont('helvetica', 'bold');
                doc.text('Jährl. Ausschüttung (Netto):', 20, currentY);
                doc.setTextColor(primaryColor);
                const netPdfStr = hasForeignCurr
                    ? `${fmtMoney(annualDividendCHFNetPdf, 'CHF')} (${fmtNative(annualDivNativeNetPdf)})`
                    : fmtMoney(annualDividendCHFNetPdf, 'CHF');
                doc.text(netPdfStr, 190, currentY, { align: 'right' });
                doc.setFont('helvetica', 'normal');
            }

            // Periodic Payout (e.g. Monatlich)
            if (pdfFreq !== 'annually') {
                currentY += 6;
                doc.setFontSize(9);
                doc.setTextColor('#52525b');
                const periodicCHFPdf = (taxRatePdf > 0 ? annualDividendCHFNetPdf : annualDividendCHF) / pdfFreqFactor;
                const periodicNativePdf = (taxRatePdf > 0 ? annualDivNativeNetPdf : annualDivNative) / pdfFreqFactor;
                const periodicStr = hasForeignCurr
                    ? `${fmtMoney(periodicCHFPdf, 'CHF')} (${fmtNative(periodicNativePdf)})`
                    : fmtMoney(periodicCHFPdf, 'CHF');
                doc.text(`Ø ${pdfFreqName}-Ausschüttung${taxRatePdf > 0 ? ' (Netto)' : ''}:`, 20, currentY);
                doc.text(periodicStr, 190, currentY, { align: 'right' });
            }

            currentY += 4;
            currentY += 6;
            doc.setFontSize(10);
            doc.setTextColor('#1e293b');
            doc.text('Brutto-Rendite:', 20, currentY);
            doc.setTextColor(primaryColor);
            doc.text(`${grossYield.toFixed(2)}%`, 190, currentY, { align: 'right' });

            if (taxRatePdf > 0) {
                currentY += 6;
                doc.setFontSize(10);
                doc.setTextColor('#1e293b');
                doc.text(`Netto-Rendite (nach ${taxRatePdf}% QSt):`, 20, currentY);
                doc.setTextColor(primaryColor);
                doc.text(`${(grossYield * taxFactorPdf).toFixed(2)}%`, 190, currentY, { align: 'right' });
            }
        }

        // Footer
        doc.setFontSize(8);
        doc.setTextColor('#52525b');
        doc.text('Portfolio Manager - Simulation', 105, 290, { align: 'center' });

        // Automatically archive this simulation (skip if opened from archive modal or already identical recent simulation exists)
        if (!skipAutoArchive) {
            try {
                const isDuplicate = simulations && simulations.some(s =>
                    s.mode === mode &&
                    s.stockSymbol === stockSymbol &&
                    s.shares === shares &&
                    s.price === price &&
                    Math.abs(new Date(s.createdAt).getTime() - Date.now()) < 5 * 60 * 1000
                );

                if (!isDuplicate) {
                    addSimulation({
                        mode,
                        stockId: selectedStockId,
                        stockName,
                        stockSymbol,
                        stockIsin: stockIsin || '',
                        shares,
                        price,
                        currency: displayCurr,
                        volumeNative,
                        volumeCHF,
                        totalFeesCHF,
                        totalInvestOrProceedsCHF: mode === 'buy' ? totalInvestCHF : totalProceedsCHF,
                        dividendPerShare: dividend > 0 ? (dividend / pdfFreqFactor) : 0,
                        dividendFrequency: isAccumulating ? undefined : pdfFreq,
                        distributionPolicy: isAccumulating ? 'accumulating' : 'distributing',
                        grossYield,
                        netYield: taxRatePdf > 0 ? (grossYield * taxFactorPdf) : (totalInvestCHF > 0 ? (annualDividendCHFNetPdf / totalInvestCHF) * 100 : 0),
                        taxRate: taxRatePdf,
                        annualDividendCHF,
                        annualDividendNative: annualDivNative,
                        feesConfig: { ...fees },
                        broker: (simulatorState.simBroker || '').trim() || undefined
                    });
                }
            } catch (e) {
                console.error('Failed to auto-archive simulation', e);
            }
        }

        doc.save(`${mode === 'buy' ? 'Kauf' : 'Verkauf'}_${stockName.replace(/[^a-z0-9]/gi, '_')}_${new Date().toISOString().split('T')[0]}.pdf`);
    };

    // Destructure Simulator State
    const { shares, price, buyPrice, sellPrice, dividend, selectedStockId, simName, simSymbol, simIsin, simCurrency, simFrequency, simDistributionPolicy, simBroker, fees, mode } = simulatorState;
    const brokerSuggestions = useMemo(() => {
        const extras: Array<string | undefined> = [];
        (positions || []).forEach(p => { if (p.broker) extras.push(p.broker); });
        (orderBook || []).forEach(o => {
            if (o.broker) extras.push(o.broker);
            if (o.executedBroker) extras.push(o.executedBroker);
        });
        (simulations || []).forEach(s => { if (s.broker) extras.push(s.broker); });
        return buildSortedBrokerList(extras);
    }, [positions, orderBook, simulations]);
    const selectedStock = stocks.find(s => s.id === selectedStockId);
    const isManual = !selectedStockId || selectedStockId === 'new';
    const isCrypto = simulatorState.simType === 'crypto' || isSpotCryptoSymbol(selectedStock?.symbol || simSymbol || '');
    const activeBrokerPreset = useMemo(() => findBrokerFeePreset(simBroker), [simBroker]);
    const defaultStampForCurrent = useMemo(
        () => getStampDutyForStock(selectedStock || { currency: simCurrency, symbol: simSymbol, isin: simIsin }),
        [selectedStock, simCurrency, simSymbol, simIsin]
    );

    const handleBrokerChange = (nextBroker: string) => {
        const presetFees = applyBrokerFeePreset(nextBroker, fees, {
            isCrypto,
            defaultStampDuty: defaultStampForCurrent
        });
        if (presetFees) {
            if (!isCrypto) saveBankFeesIfNonCrypto(presetFees);
            updateSimulatorState({ simBroker: nextBroker, fees: presetFees });
        } else {
            updateSimulatorState({ simBroker: nextBroker });
        }
    };

    // Einmalige Korrektur beim Öffnen, falls ein bekannter Bank-Broker (z. B. Cash)
    // noch veraltete 0-Minimum-Gebühren aus einer früheren Krypto-Simulation gespeichert hat.
    const hasSyncedInitialBrokerFeesRef = useRef(false);
    useEffect(() => {
        if (hasSyncedInitialBrokerFeesRef.current) return;
        hasSyncedInitialBrokerFeesRef.current = true;
        if (!simBroker || isCrypto) return;
        const preset = findBrokerFeePreset(simBroker);
        if (!preset || preset.category === 'crypto') return;
        if (preset.courtageMin > 0 && (fees.courtageMin || 0) === 0) {
            const presetFees = applyBrokerFeePreset(simBroker, fees, {
                isCrypto: false,
                defaultStampDuty: defaultStampForCurrent
            });
            if (presetFees) {
                saveBankFeesIfNonCrypto(presetFees);
                updateSimulatorState({ fees: presetFees });
            }
        }
    }, [simBroker, isCrypto, fees, defaultStampForCurrent, updateSimulatorState]);
    const cryptoCoinLabel = getCryptoCoinLabel(selectedStock?.symbol || simSymbol || '');
    const isETF = !isCrypto && ((selectedStock?.type === 'etf') || (simulatorState.simType === 'etf'));
    const isAccumulating = isManual
        ? simDistributionPolicy === 'accumulating'
        : selectedStock?.distributionPolicy === 'accumulating';
    const frequency = simFrequency || 'annually';
    const freqFactor = frequency === 'quarterly' ? 4 : frequency === 'semi-annually' ? 2 : frequency === 'monthly' ? 12 : 1;

    // Independent Kaufen / Verkaufen mode switching (preserves Buy price and Sell price separately!)
    const handleSwitchMode = (nextMode: 'buy' | 'sell') => {
        if (nextMode === mode) return;
        const mktPrice = selectedStock
            ? (selectedStock.currency === 'GBp' ? selectedStock.currentPrice / 100 : selectedStock.currentPrice)
            : 0;
        if (nextMode === 'sell') {
            const fallbackSell = selectedStock?.sellLimit && selectedStock.sellLimit > 0
                ? (selectedStock.currency === 'GBp' ? selectedStock.sellLimit / 100 : selectedStock.sellLimit)
                : (mktPrice > 0 ? mktPrice : price);
            const targetSellPrice = sellPrice !== undefined && sellPrice > 0 ? sellPrice : fallbackSell;
            updateSimulatorState({
                mode: 'sell',
                buyPrice: price,
                sellPrice: targetSellPrice,
                price: targetSellPrice
            });
        } else {
            const fallbackBuy = selectedStock?.targetPrice && selectedStock.targetPrice > 0
                ? (selectedStock.currency === 'GBp' ? selectedStock.targetPrice / 100 : selectedStock.targetPrice)
                : (mktPrice > 0 ? mktPrice : price);
            const targetBuyPrice = buyPrice !== undefined && buyPrice > 0 ? buyPrice : fallbackBuy;
            updateSimulatorState({
                mode: 'buy',
                sellPrice: price,
                buyPrice: targetBuyPrice,
                price: targetBuyPrice
            });
        }
    };

    // Watchlist & Archive Feedback
    const [showSuccess, setShowSuccess] = useState(false);
    const [showGuide, setShowGuide] = useState(false);
    const [showArchive, setShowArchive] = useState(false);
    const [showOrderBook, setShowOrderBook] = useState(() => searchParams.get('orderbook') === 'true');
    const [showTradeRadar, setShowTradeRadar] = useState(() => searchParams.get('radar') === 'true');
    const [radarInitialCategory, setRadarInitialCategory] = useState<RadarCategory>('all_assets');
    const [radarReturnOverride, setRadarReturnOverride] = useState<RadarViewSnapshot | null>(() => parseRadarReturnParams(searchParams));
    const [showSavedFeedback, setShowSavedFeedback] = useState(false);
    const [showOrderBookSavedFeedback, setShowOrderBookSavedFeedback] = useState(false);

    const openTradeRadar = (category: RadarCategory = 'all_assets') => {
        setRadarReturnOverride(null);
        setRadarInitialCategory(category);
        setShowTradeRadar(true);
    };

    const tradeRadar = useMemo(
        () => buildTradeRadar({ stocks, positions, watchlists, orderBook, fxRates: rates }),
        [stocks, positions, watchlists, orderBook, rates]
    );

    const buyRadarSignalCount = useMemo(
        () => tradeRadar.items.filter(i => i.isBuyLimitReached || i.buyZone !== null || i.isBelowSma200).length,
        [tradeRadar.items]
    );
    const sellRadarSignalCount = useMemo(
        () => tradeRadar.items.filter(i => i.sellStatus !== null).length,
        [tradeRadar.items]
    );

    const selectedRadarItem = useMemo(() => {
        if (!selectedStock) return null;
        const symUpper = (selectedStock.symbol || '').trim().toUpperCase();
        const found = tradeRadar.items.find(
            item =>
                String(item.stock.id) === String(selectedStock.id) ||
                (symUpper !== '' && item.stock.symbol.trim().toUpperCase() === symUpper)
        );
        if (found) return found;
        if (!(selectedStock.currentPrice > 0)) return null;
        return buildTradeRadar({
            stocks: [selectedStock],
            positions,
            watchlists: [{ id: '__selected__', name: '', stockIds: [selectedStock.id] }],
            orderBook,
            fxRates: rates
        }).items[0] || null;
    }, [selectedStock, tradeRadar, positions, orderBook, rates]);

    useEffect(() => {
        if (searchParams.get('orderbook') === 'true') {
            setShowOrderBook(true);
        }
        if (searchParams.get('radar') === 'true') {
            const parsed = parseRadarReturnParams(searchParams);
            if (parsed) {
                setRadarReturnOverride(parsed);
            }
            setShowTradeRadar(true);
        }
    }, [searchParams]);
    const getEndOfWeekDate = () => {
        const d = new Date();
        const day = d.getDay();
        let diff = 5 - day;
        if (diff < 0) diff += 7;
        d.setDate(d.getDate() + diff);
        return d.toISOString().split('T')[0];
    };
    const toLocalDateStr = (d: Date) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const getOffsetDateStr = (days: number) => {
        const d = new Date();
        return toLocalDateStr(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days));
    };
    const getUltimoDateStr = () => {
        const d = new Date();
        const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
        if (end.getDate() === d.getDate()) {
            return toLocalDateStr(new Date(d.getFullYear(), d.getMonth() + 2, 0));
        }
        return toLocalDateStr(end);
    };
    const [orderValidUntil, setOrderValidUntil] = useState<string>(getEndOfWeekDate);
    const [orderTranche, setOrderTranche] = useState<'' | 1 | 2 | 3>('');
    const [dividendInputMode, setDividendInputMode] = useState<'annual' | 'periodic'>('annual');
    const [yieldInputMode, setYieldInputMode] = useState<'annual' | 'periodic'>('annual');
    const [cryptoAmountText, setCryptoAmountText] = useState<string>('');
    const isEditingCryptoAmountRef = useRef(false);

    useEffect(() => {
        if (isEditingCryptoAmountRef.current) return;
        if (price > 0 && shares > 0) {
            setCryptoAmountText(String(parseFloat((shares * price).toFixed(2))));
        } else {
            setCryptoAmountText('');
        }
    }, [shares, price, isCrypto]);


    const handleLoadSimulation = (sim: SavedSimulation) => {
        if (sim.stockId && sim.stockId !== 'new') {
            setActiveTab('search');
        } else {
            setActiveTab('manual');
        }
        const freqFactor = sim.dividendFrequency === 'quarterly' ? 4 : sim.dividendFrequency === 'monthly' ? 12 : sim.dividendFrequency === 'semi-annually' ? 2 : 1;
        let annualDiv = 0;
        if (sim.dividendPerShare) {
            annualDiv = sim.dividendPerShare * freqFactor;
        } else if (sim.grossYield && sim.price) {
            annualDiv = (sim.grossYield / 100) * sim.price;
        }

        const matchedStock = sim.stockId ? stocks.find(s => s.id === sim.stockId) : undefined;
        const mktPrice = matchedStock
            ? (matchedStock.currency === 'GBp' ? matchedStock.currentPrice / 100 : matchedStock.currentPrice)
            : sim.price;
        const otherBuy = matchedStock?.targetPrice && matchedStock.targetPrice > 0
            ? (matchedStock.currency === 'GBp' ? matchedStock.targetPrice / 100 : matchedStock.targetPrice)
            : mktPrice;
        const otherSell = matchedStock?.sellLimit && matchedStock.sellLimit > 0
            ? (matchedStock.currency === 'GBp' ? matchedStock.sellLimit / 100 : matchedStock.sellLimit)
            : mktPrice;

        updateSimulatorState({
            mode: sim.mode,
            selectedStockId: sim.stockId || '',
            simName: sim.stockName,
            simSymbol: sim.stockSymbol,
            simIsin: sim.stockIsin || '',
            simBroker: sim.broker || (matchedStock ? (positions.find(p => p.stockId === matchedStock.id && p.shares > 0)?.broker || '') : ''),
            shares: sim.shares,
            price: sim.price,
            buyPrice: sim.mode === 'buy' ? sim.price : otherBuy,
            sellPrice: sim.mode === 'sell' ? sim.price : otherSell,
            simCurrency: sim.currency as any,
            dividend: parseFloat(annualDiv.toFixed(4)),
            simFrequency: sim.dividendFrequency || 'annually',
            fees: sim.feesConfig ? { ...fees, ...sim.feesConfig } : fees
        });
    };

    const handleSaveCurrentSimulation = () => {
        let stockName = simName || 'Unbekannte Aktie';
        let stockSymbol = simSymbol || 'N/A';
        let stockIsin = simIsin || '';

        if (selectedStockId && selectedStockId !== 'new') {
            const stock = stocks.find(s => s.id === selectedStockId);
            if (stock) {
                stockName = stock.name;
                stockSymbol = stock.symbol;
                stockIsin = stock.isin || '';
            }
        }

        const isDuplicate = simulations && simulations.some(s =>
            s.mode === mode &&
            s.stockSymbol === stockSymbol &&
            s.shares === shares &&
            s.price === price &&
            Math.abs(new Date(s.createdAt).getTime() - Date.now()) < 5 * 60 * 1000
        );

        if (!isDuplicate) {
            addSimulation({
                mode,
                stockId: selectedStockId,
                stockName,
                stockSymbol,
                stockIsin,
                shares,
                price,
                currency: simCurrency === 'GBp' ? 'GBP' : (simCurrency || 'CHF'),
                volumeNative,
                volumeCHF,
                totalFeesCHF,
                totalInvestOrProceedsCHF: mode === 'buy' ? totalInvestCHF : totalProceedsCHF,
                dividendPerShare: dividend > 0 ? (dividend / freqFactor) : 0,
                dividendFrequency: isAccumulating ? undefined : frequency,
                distributionPolicy: isAccumulating ? 'accumulating' : 'distributing',
                grossYield,
                netYield: taxRate > 0 ? (grossYield * taxFactor) : netYield,
                taxRate,
                annualDividendCHF,
                annualDividendNative: annualDivNative,
                feesConfig: { ...fees },
                broker: (simBroker || '').trim() || undefined
            });
        }

        setShowSavedFeedback(true);
        setTimeout(() => setShowSavedFeedback(false), 2200);
    };

    const handleExportPdfFromSim = (sim: SavedSimulation) => {
        handleLoadSimulation(sim);
        setTimeout(() => {
            handleExportPDF(true); // skipAutoArchive = true because it's already in the archive!
        }, 100);
    };

    const handleLoadOrderIntoSimulator = (order: OrderBookEntry) => {
        if (order.stockId && order.stockId !== 'new') {
            setActiveTab('search');
        } else {
            setActiveTab('manual');
        }
        const fFactor = order.dividendFrequency === 'quarterly' ? 4 : order.dividendFrequency === 'monthly' ? 12 : order.dividendFrequency === 'semi-annually' ? 2 : 1;
        let annualDiv = 0;
        if (order.dividendPerShare) {
            annualDiv = order.dividendPerShare * fFactor;
        } else if (order.grossYield && order.limitPrice) {
            annualDiv = (order.grossYield / 100) * order.limitPrice;
        }

        const matchedStock = order.stockId ? stocks.find(s => s.id === order.stockId) : undefined;
        const mktPrice = matchedStock
            ? (matchedStock.currency === 'GBp' ? matchedStock.currentPrice / 100 : matchedStock.currentPrice)
            : order.limitPrice;
        const otherBuy = matchedStock?.targetPrice && matchedStock.targetPrice > 0
            ? (matchedStock.currency === 'GBp' ? matchedStock.targetPrice / 100 : matchedStock.targetPrice)
            : mktPrice;
        const otherSell = matchedStock?.sellLimit && matchedStock.sellLimit > 0
            ? (matchedStock.currency === 'GBp' ? matchedStock.sellLimit / 100 : matchedStock.sellLimit)
            : mktPrice;

        const loadedBroker = order.executedBroker || order.broker || (matchedStock ? (positions.find(p => p.stockId === matchedStock.id && p.shares > 0)?.broker || '') : '');
        const orderIsCrypto = isSpotCryptoSymbol(order.stockSymbol || matchedStock?.symbol || '');
        const baseLoadedFees = order.feesConfig ? { ...fees, ...order.feesConfig } : fees;
        const loadedBrokerPreset = findBrokerFeePreset(loadedBroker);
        const shouldUpgradeOrderFees = !orderIsCrypto
            && loadedBrokerPreset
            && loadedBrokerPreset.category !== 'crypto'
            && loadedBrokerPreset.courtageMin > 0
            && (baseLoadedFees.courtageMin || 0) === 0;
        const finalLoadedFees = shouldUpgradeOrderFees
            ? (applyBrokerFeePreset(loadedBroker, baseLoadedFees, {
                isCrypto: false,
                defaultStampDuty: getStampDutyForStock(matchedStock || { currency: order.currency, symbol: order.stockSymbol, isin: order.stockIsin })
            }) || baseLoadedFees)
            : baseLoadedFees;

        updateSimulatorState({
            mode: order.mode,
            selectedStockId: order.stockId || '',
            simName: order.stockName,
            simSymbol: order.stockSymbol,
            simIsin: order.stockIsin || '',
            simBroker: loadedBroker,
            shares: order.shares,
            price: order.limitPrice,
            buyPrice: order.mode === 'buy' ? order.limitPrice : otherBuy,
            sellPrice: order.mode === 'sell' ? order.limitPrice : otherSell,
            simCurrency: (order.currency as any) || 'CHF',
            dividend: parseFloat(annualDiv.toFixed(4)),
            simFrequency: order.dividendFrequency || 'annually',
            fees: finalLoadedFees
        });
        setOrderValidUntil(order.validUntil || '');
        setOrderTranche(order.tranche || '');
    };

    const handleSaveToOrderBook = () => {
        let stockName = simName || 'Unbekannte Aktie';
        let stockSymbol = simSymbol || 'N/A';
        let stockIsin = simIsin || '';

        if (selectedStockId && selectedStockId !== 'new') {
            const stock = stocks.find(s => s.id === selectedStockId);
            if (stock) {
                stockName = stock.name;
                stockSymbol = stock.symbol;
                stockIsin = stock.isin || '';
            }
        }

        addOrderBookEntry({
            validUntil: orderValidUntil,
            mode,
            stockId: selectedStockId,
            stockName,
            stockSymbol,
            stockIsin,
            shares,
            limitPrice: price,
            currency: simCurrency === 'GBp' ? 'GBP' : (simCurrency || 'CHF'),
            volumeNative,
            volumeCHF,
            totalFeesCHF,
            totalInvestOrProceedsCHF: mode === 'buy' ? totalInvestCHF : totalProceedsCHF,
            dividendPerShare: dividend > 0 ? (dividend / freqFactor) : 0,
            dividendFrequency: isAccumulating ? undefined : frequency,
            distributionPolicy: isAccumulating ? 'accumulating' : 'distributing',
            grossYield,
            netYield: taxRate > 0 ? (grossYield * taxFactor) : netYield,
            taxRate,
            annualDividendCHF,
            annualDividendNative: annualDivNative,
            feesConfig: { ...fees },
            broker: (simBroker || '').trim() || undefined,
            tranche: orderTranche || undefined
        });

        setShowOrderBookSavedFeedback(true);
        setTimeout(() => setShowOrderBookSavedFeedback(false), 2200);
    };

    // Price Editing State
    const [activeTab, setActiveTab] = useState<'search' | 'manual'>(selectedStockId === 'new' ? 'manual' : 'search');
    const [searchTerm, setSearchTerm] = useState('');
    const [showStockList, setShowStockList] = useState(false);
    const [watchlistFeedback, setWatchlistFeedback] = useState<{ type: 'added' | 'removed'; id: string } | null>(null);
    const watchlistFeedbackTimerRef = useRef<number | null>(null);
    const searchRef = useRef<HTMLDivElement>(null);
    const watchlistPopoverRef = useRef<HTMLDivElement>(null);

    const flashWatchlistFeedback = (type: 'added' | 'removed', id: string) => {
        if (watchlistFeedbackTimerRef.current) {
            window.clearTimeout(watchlistFeedbackTimerRef.current);
        }
        setWatchlistFeedback({ type, id });
        watchlistFeedbackTimerRef.current = window.setTimeout(() => {
            setWatchlistFeedback(null);
            watchlistFeedbackTimerRef.current = null;
        }, 2000);
    };

    const canSaveToWatchlist = Boolean(
        (selectedStockId && selectedStockId !== 'new') ||
        (simName.trim() && simSymbol.trim())
    );

    // Click-Outside Handler (v3.12.123)
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
                setShowStockList(false);
            }
            if (watchlistPopoverRef.current && !watchlistPopoverRef.current.contains(event.target as Node)) {
                setShowWatchlistPicker(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Categorized Stocks (v3.12.123) + Vorauswahl Aktien / ETFs
    const [typeFilter, setTypeFilter] = useState<StockTypeFilterValue>('all');

    const typeCounts = useMemo(() => {
        const term = searchTerm.toLowerCase().trim();
        const base = term
            ? stocks.filter(s =>
                s.name.toLowerCase().includes(term) ||
                s.symbol.toLowerCase().includes(term) ||
                (s.isin && s.isin.toLowerCase().includes(term))
            )
            : stocks;
        return {
            all: base.length,
            stock: base.filter(s => matchesStockType(s, 'stock')).length,
            etf: base.filter(s => matchesStockType(s, 'etf')).length,
            metal: base.filter(s => matchesStockType(s, 'metal')).length,
            crypto: base.filter(s => matchesStockType(s, 'crypto')).length
        };
    }, [stocks, searchTerm]);

    const categorizedSuggestions = useMemo(() => {
        if (searchTerm) return null; // Use normal search if typing

        const ownedIds = new Set(positions.map(p => p.stockId));
        const watchlistIds = new Set(watchlists.flatMap(w => w.stockIds));

        const pick = (list: typeof stocks) => list
            .filter(s => matchesStockType(s, typeFilter))
            .sort(sortStocksByTypeThenName);

        const owned = pick(stocks.filter(s => ownedIds.has(s.id)));
        const watch = pick(stocks.filter(s => watchlistIds.has(s.id) && !ownedIds.has(s.id)));
        const other = pick(stocks.filter(s => !watchlistIds.has(s.id) && !ownedIds.has(s.id)));

        return { owned, watch, other };
    }, [stocks, positions, watchlists, searchTerm, typeFilter]);

    // Autofill Prevention State
    const [isNameReadOnly, setIsNameReadOnly] = useState(true);


    const [isEditingPrice, setIsEditingPrice] = useState(false);
    const [editPriceVal, setEditPriceVal] = useState('');
    const [quickLimitSavedFeedback, setQuickLimitSavedFeedback] = useState(false);
    const [isLoadingDivDates, setIsLoadingDivDates] = useState(false);
    const [divDatesFeedback, setDivDatesFeedback] = useState<{ type: 'success' | 'warning'; text: string } | null>(null);

    // Reset edit modes when stock or buy/sell mode changes
    useEffect(() => {
        setIsEditingPrice(false);
    }, [selectedStockId, mode]);

    // Reset inline dividend schedule feedback when switching stock
    useEffect(() => {
        setDivDatesFeedback(null);
    }, [selectedStockId]);

    // Flag to prevent double-initialization or reset-loops from URL
    const isInitialized = useRef(false);

    // Initial URL-based logic (Reset only once)
    useEffect(() => {
        if (isInitialized.current) return;

        const queryMode = searchParams.get('mode');
        const queryType = searchParams.get('type') as 'stock' | 'etf' | 'metal' | 'crypto' | null;
        if (queryMode === 'new') {
            updateSimulatorState({
                selectedStockId: 'new',
                shares: 1,
                simName: '',
                simSymbol: '',
                simCurrency: 'CHF',
                simSector: queryType === 'metal' ? 'Edelmetalle' : queryType === 'crypto' ? 'Krypto' : '',
                price: 0,
                dividend: 0,
                mode: 'buy',
                ...(queryType === 'stock' || queryType === 'etf' || queryType === 'metal' || queryType === 'crypto' ? { simType: queryType } : {})
            });
        } else if (queryMode === 'buy' && (queryType === 'stock' || queryType === 'etf' || queryType === 'metal' || queryType === 'crypto')) {
            updateSimulatorState({
                mode: 'buy',
                simType: queryType
            });
        }
        isInitialized.current = true;
    }, [searchParams]);

    // Reactive synchronization when stock ID changes
    const lastSyncedStockIdRef = useRef<string | null>(null);
    const hasAppliedUrlPriceRef = useRef(false);
    useEffect(() => {
        if (!selectedStockId || selectedStockId === 'new') {
            lastSyncedStockIdRef.current = null;
            return;
        }

        // Only run when selectedStockId genuinely changes to a different stock
        // Prevents overwriting manual edits (dividend, yield, frequency) by the user
        if (selectedStockId === lastSyncedStockIdRef.current) return;
        lastSyncedStockIdRef.current = selectedStockId;

        const stock = stocks.find(s => s.id === selectedStockId);
        if (stock) {
            // Determine Stamp Duty (CH: 0.075%, UK+CH: 0.65%, Foreign: 0.15%)
            const newStamp = getStampDutyForStock(stock);
            const stockIsAccumulating = stock.distributionPolicy === 'accumulating';

            // Calculate Annual Dividend (inkl. Fallback über dividendYield * currentPrice)
            const stockFreq = stock.dividendFrequency && stock.dividendFrequency !== 'none' ? stock.dividendFrequency : 'annually';
            const annualDiv = resolveAnnualDividendForStock(stock);

            // Preserve custom limit / target price passed once from Finanz Rechner
            const urlPriceRaw = !hasAppliedUrlPriceRef.current && searchParams.get('from') === 'exchange-rates'
                ? searchParams.get('price')
                : null;
            const urlPrice = urlPriceRaw !== null ? parseFloat(urlPriceRaw) : NaN;
            const useUrlPrice = Number.isFinite(urlPrice) && urlPrice > 0;
            hasAppliedUrlPriceRef.current = true;

            const livePrice = stock.currency === 'GBp' ? stock.currentPrice / 100 : stock.currentPrice;
            const syncedPrice = useUrlPrice
                ? urlPrice
                : livePrice;

            updateSimulatorState({
                simName: stock.name,
                simSymbol: stock.symbol,
                simIsin: stock.isin || '',
                simCurrency: stock.currency === 'GBp' ? 'GBP' : stock.currency,
                simDistributionPolicy: stock.distributionPolicy || (stockIsAccumulating ? 'accumulating' : 'distributing'),
                simFrequency: stockIsAccumulating ? undefined : stockFreq,
                price: syncedPrice,
                buyPrice: mode === 'buy' ? syncedPrice : livePrice,
                sellPrice: mode === 'sell' ? syncedPrice : livePrice,
                dividend: annualDiv,
                fees: { ...fees, stampDutyPercent: newStamp },
            });
        }
    }, [selectedStockId, stocks, updateSimulatorState]);

    // Derived Logic & Currency Conversion for TOTALS only
    // 1. Calculate Volume in Native Currency
    const volumeNative = shares * price;

    // 2. Convert to CHF for Fees & Total Display
    // Helper to get CHF value
    const getCHF = (val: number, currency: string) => {
        if (!currency || currency === 'CHF') return val;

        // Base conversion
        const baseCHF = convertToCHF(val, currency, rates);

        // Apply FX Markup (Bank Fee)
        // BUY: You pay MORE CHF => Rate increases (Multiply by 1 + markup)
        // SELL: You receive LESS CHF => Rate decreases (Multiply by 1 - markup)
        const markup = (fees.fxMarkupPercent || 0) / 100;

        if (mode === 'buy') {
            return baseCHF * (1 + markup);
        } else {
            return baseCHF * (1 - markup);
        }
    };

    const volumeCHF = getCHF(volumeNative, simCurrency || 'CHF');

    // Usually broker fees are defined in CHF/Base Currency or calculated on value.
    // Let's assume fees are calculated on the CHF value of the transaction.
    // Fees Calculation
    const feeCurrency = fees.feeCurrency || 'CHF';
    const isNativeFees = feeCurrency === 'NATIVE';
    // Special handling for GBp (Pence) -> treat Native Fees as GBP (Pounds)
    const isGBp = simCurrency === 'GBp';
    const displayFeeCurrency = (isNativeFees && isGBp) ? 'GBP' : (isNativeFees ? simCurrency : 'CHF');

    // Calculate Fees
    let calcCourtage = 0;
    let calcStamp = 0;
    let totalFeesInFeeCurrency = 0;

    if (isNativeFees) {
        // NATIVE CURRENCY LOGIC
        if (isGBp) {
            // Treat as GBP (Pounds)
            // Volume is in Pence. 
            // Courtage % is of Volume => Result in Pence. Need directly in Pounds (/100).
            const volPence = volumeNative;
            const courtagePence = volPence * (fees.courtagePercent / 100);
            const courtagePoundsDerived = courtagePence / 100;

            // Min is in Pounds
            calcCourtage = Math.max(courtagePoundsDerived, fees.courtageMin);

            // Stamp % of Volume => Result in Pence. Need in Pounds (/100).
            const stampPence = volPence * (fees.stampDutyPercent / 100);
            calcStamp = stampPence / 100;

            // Exchange Fee is in Pounds (Input)
            // Total in Pounds
            totalFeesInFeeCurrency = calcCourtage + calcStamp + fees.exchangeFee;

        } else {
            // Standard Native (e.g. USD, EUR)
            const feeBaseVolume = volumeNative;
            calcCourtage = Math.max(feeBaseVolume * (fees.courtagePercent / 100), fees.courtageMin);
            calcStamp = feeBaseVolume * (fees.stampDutyPercent / 100);
            totalFeesInFeeCurrency = calcCourtage + calcStamp + fees.exchangeFee;
        }
    } else {
        // CHF BASE LOGIC (Default)
        // Everything calculated based on volumeCHF
        calcCourtage = Math.max(volumeCHF * (fees.courtagePercent / 100), fees.courtageMin);
        calcStamp = volumeCHF * (fees.stampDutyPercent / 100);
        totalFeesInFeeCurrency = calcCourtage + calcStamp + fees.exchangeFee;
    }

    // Convert Total Fees to CHF for final summation
    let totalFeesCHF = totalFeesInFeeCurrency;
    if (isNativeFees) {
        // If GBp, we effectively already converted to GBP (Pounds). So convert GBP -> CHF (inkl. FX-Marge).
        // If other, convert SimCurrency -> CHF (inkl. FX-Marge).
        const conversionSourceCurrency = isGBp ? 'GBP' : simCurrency;
        totalFeesCHF = getCHF(totalFeesInFeeCurrency, conversionSourceCurrency);
    }

    const totalFees = totalFeesCHF;

    // Totals in CHF
    const totalInvestCHF = mode === 'buy' ? volumeCHF + totalFees : 0;
    const totalProceedsCHF = mode === 'sell' ? volumeCHF - totalFees : 0;

    // Native Currency display code (e.g. EUR, USD, GBP)
    const displayNativeCurrency = isGBp ? 'GBP' : (simCurrency || 'CHF');

    // selectedStock declared above
    const curStockPrice = selectedStock ? (selectedStock.currency === 'GBp' ? selectedStock.currentPrice / 100 : selectedStock.currentPrice) : 0;
    const priceRatio = (curStockPrice > 0 && price > 0) ? (curStockPrice / price) : 1;
    const annualDivNative = (shares * dividend) * priceRatio;
    const annualDividendCHF = getCHF(annualDivNative, simCurrency || 'CHF');

    const stockForTax = selectedStock || { isin: simIsin, symbol: simSymbol, currency: simCurrency as any };
    const taxRate = getWithholdingTaxRate(stockForTax);
    const taxFactor = 1 - (taxRate / 100);
    const annualDivNativeNet = annualDivNative * taxFactor;
    const annualDividendCHFNet = annualDividendCHF * taxFactor;

    const grossYield = price > 0 ? (dividend / price) * 100 : 0;
    const netYield = totalInvestCHF > 0 ? (getCHF(shares * dividend, simCurrency || 'CHF') / totalInvestCHF) * 100 : 0;

    // Upcoming dividend dates (Ex-Date & Pay-Date) for the selected stock — shown in BOTH Kaufen & Verkaufen
    const upcomingDividendInfo = useMemo(() => {
        if (!selectedStock) return { slots: [] as { exDate?: string; payDate?: string; exFormatted: string; payFormatted: string; daysToEx: number | null; daysToPay: number | null }[], hasFuture: false };

        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const todayMs = today.getTime();

        const rawPairs: { exDate?: string; payDate?: string }[] = [];
        if (Array.isArray(selectedStock.dividendDates)) {
            selectedStock.dividendDates.forEach(d => {
                if (d?.exDate || d?.payDate) rawPairs.push({ exDate: d.exDate, payDate: d.payDate });
            });
        }
        if (selectedStock.dividendExDate || selectedStock.dividendPayDate) {
            const exists = rawPairs.some(
                p => p.exDate === selectedStock.dividendExDate && p.payDate === selectedStock.dividendPayDate
            );
            if (!exists) {
                rawPairs.push({ exDate: selectedStock.dividendExDate, payDate: selectedStock.dividendPayDate });
            }
        }

        const parseDayMs = (iso?: string): number | null => {
            if (!iso) return null;
            const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
            if (m) {
                return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
            }
            const t = new Date(iso).getTime();
            if (isNaN(t)) return null;
            const d = new Date(t);
            d.setHours(0, 0, 0, 0);
            return d.getTime();
        };

        const fmtDate = (iso?: string): string => {
            if (!iso) return '—';
            const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
            if (m) return `${m[3]}.${m[2]}.${m[1]}`;
            const t = new Date(iso);
            return !isNaN(t.getTime()) ? t.toLocaleDateString('de-CH') : iso;
        };

        const normalized = rawPairs
            .map(p => {
                const exMs = parseDayMs(p.exDate);
                const payMs = parseDayMs(p.payDate);
                const sortMs = exMs ?? payMs ?? Infinity;
                const daysToEx = exMs !== null ? Math.round((exMs - todayMs) / 86400000) : null;
                const daysToPay = payMs !== null ? Math.round((payMs - todayMs) / 86400000) : null;
                return {
                    exDate: p.exDate,
                    payDate: p.payDate,
                    exFormatted: fmtDate(p.exDate),
                    payFormatted: fmtDate(p.payDate),
                    daysToEx,
                    daysToPay,
                    sortMs
                };
            })
            .filter(s => s.exDate || s.payDate)
            .sort((a, b) => a.sortMs - b.sortMs);

        const futureSlots = normalized.filter(
            s => (s.daysToEx !== null && s.daysToEx >= 0) || (s.daysToPay !== null && s.daysToPay >= 0)
        );

        if (futureSlots.length > 0) {
            return { slots: futureSlots.slice(0, 2), hasFuture: true };
        }
        // Fallback: show most recent past slot if no future date is entered yet
        const lastKnown = normalized.length > 0 ? [normalized[normalized.length - 1]] : [];
        return { slots: lastKnown, hasFuture: false };
    }, [selectedStock]);

    // 1-Klick inline Laden & Speichern der Dividenden-Termine (DivvyDiary / Yahoo Finance)
    const handleFetchDividendDatesInline = async () => {
        if (!selectedStock || isLoadingDivDates) return;
        const targetStockId = selectedStock.id;
        const targetSym = (selectedStock.symbol || simSymbol || '').trim();
        const targetIsin = (selectedStock.isin || simIsin || '').trim();
        if (!targetSym && !targetIsin) return;

        setIsLoadingDivDates(true);
        setDivDatesFeedback(null);

        const getFreqFactor = (freq?: string) => {
            if (freq === 'monthly') return 12;
            if (freq === 'quarterly') return 4;
            if (freq === 'semi-annually') return 2;
            return 1;
        };

        try {
            const existingPairs: { exDate?: string; payDate?: string }[] = [];
            if (Array.isArray(selectedStock.dividendDates) && selectedStock.dividendDates.length > 0) {
                selectedStock.dividendDates.forEach(d => {
                    if (d?.exDate || d?.payDate) existingPairs.push({ exDate: d.exDate, payDate: d.payDate });
                });
            } else if (selectedStock.dividendExDate || selectedStock.dividendPayDate) {
                existingPairs.push({
                    exDate: selectedStock.dividendExDate,
                    payDate: selectedStock.dividendPayDate
                });
            }

            const currentFreq = (selectedStock.dividendFrequency && selectedStock.dividendFrequency !== 'none')
                ? selectedStock.dividendFrequency
                : frequency;

            const result = await fetchSmartDividendSchedule(targetSym, {
                isin: targetIsin || undefined,
                isEtf: selectedStock.type === 'etf',
                currentFrequency: currentFreq,
                existingDates: existingPairs
            });

            if (result.resolvedIsin && !selectedStock.isin) {
                updateStock(targetStockId, { isin: result.resolvedIsin });
                if (selectedStockId === targetStockId) {
                    updateSimulatorState({ simIsin: result.resolvedIsin });
                }
            }

            if (result.error || result.slots.length === 0) {
                const detail = result.divvyDiaryHint ? ` · ${result.divvyDiaryHint}` : '';
                setDivDatesFeedback({
                    type: 'warning',
                    text: `${result.error || 'Keine Dividenden-Termine gefunden'}${detail}`
                });
                return;
            }

            const newFreq = result.frequency;
            const updates: Partial<typeof selectedStock> = {
                dividendFrequency: newFreq
            };

            if (result.resolvedIsin && !selectedStock.isin) {
                updates.isin = result.resolvedIsin;
            }

            // Dividenden-Betrag pro Ausschüttung sauber umskalieren, falls sich der Rhythmus geändert hat
            if (newFreq !== currentFreq && selectedStock.dividendAmount && selectedStock.dividendAmount > 0) {
                const oldFactor = getFreqFactor(currentFreq);
                const newFactor = getFreqFactor(newFreq);
                const scaledAmount = (selectedStock.dividendAmount * oldFactor) / newFactor;
                if (isFinite(scaledAmount) && scaledAmount > 0) {
                    updates.dividendAmount = parseFloat(scaledAmount.toFixed(4));
                }
            }

            if (newFreq === 'quarterly' || newFreq === 'semi-annually') {
                const maxSlots = newFreq === 'quarterly' ? 4 : 2;
                const mapped = result.slots.slice(0, maxSlots).map(s => ({
                    exDate: s.exDate || '',
                    payDate: s.payDate || ''
                }));
                updates.dividendDates = mapped;
                const firstValid = mapped.find(d => d.exDate || d.payDate);
                updates.dividendExDate = firstValid?.exDate || undefined;
                updates.dividendPayDate = firstValid?.payDate || undefined;
            } else {
                const first = result.slots[0];
                updates.dividendExDate = first?.exDate || undefined;
                updates.dividendPayDate = first?.payDate || undefined;
                updates.dividendDates = result.slots.length > 1
                    ? result.slots.map(s => ({ exDate: s.exDate || '', payDate: s.payDate || '' }))
                    : undefined;
            }

            updateStock(targetStockId, updates);
            if (selectedStockId === targetStockId && newFreq !== frequency) {
                updateSimulatorState({ simFrequency: newFreq });
            }

            const providerLabel = result.provider === 'divvydiary' ? 'DivvyDiary' : 'Yahoo Finance';
            const freqLabel = newFreq === 'quarterly'
                ? 'Quartalsweise'
                : newFreq === 'semi-annually'
                    ? 'Halbjährlich'
                    : newFreq === 'monthly'
                        ? 'Monatlich'
                        : 'Jährlich';

            setDivDatesFeedback({
                type: 'success',
                text: `Geladen & gespeichert · ${result.slots.length} ${result.slots.length === 1 ? 'Termin' : 'Termine'} · ${freqLabel} · ${providerLabel}`
            });
        } catch (err) {
            console.error('[DividendCalculator] Inline schedule fetch failed:', err);
            setDivDatesFeedback({
                type: 'warning',
                text: 'Fehler beim Laden der Termine — bitte über «Bearbeiten» prüfen.'
            });
        } finally {
            setIsLoadingDivDates(false);
        }
    };

    // Handle Stock Selection
    const handleStockSelect = (stockId: string) => {
        setShowStockList(false);
        setSearchTerm('');

        if (stockId === 'new') {
            setActiveTab('manual');
            updateSimulatorState({
                selectedStockId: 'new',
                shares: 1,
                simName: '',
                simSymbol: '',
                simIsin: '',
                simCurrency: 'CHF',
                simType: 'stock',
                simSector: '',
                simValor: '',
                price: 0,
                buyPrice: 0,
                sellPrice: 0,
                dividend: 0,
                mode: 'buy'
            });
            return;
        }
        const stock = stocks.find(s => s.id === stockId);
        if (stock) {
            setActiveTab('search');
            const newStamp = getStampDutyForStock(stock);
            const stockIsCrypto = isSpotCryptoSymbol(stock.symbol);

            const stockIsAccumulating = stock.distributionPolicy === 'accumulating';
            // Calculate Annual Dividend (inkl. Fallback über dividendYield * currentPrice)
            const annualDiv = stockIsCrypto ? 0 : resolveAnnualDividendForStock(stock);

            const livePrice = stock.currency === 'GBp' ? stock.currentPrice / 100 : stock.currentPrice;
            const initialModePrice = livePrice;
            const ownedPos = positions.find(p => p.stockId === stock.id && p.shares > 0);

            if (stockIsCrypto) saveBankFeesIfNonCrypto(fees);
            const resolvedBroker = ownedPos?.broker
                || (stockIsCrypto
                    ? (isCryptoBrokerName(simBroker) ? (simBroker || 'Kraken') : 'Kraken')
                    : (!isCryptoBrokerName(simBroker) ? (simBroker || '') : ''));
            const brokerPresetFees = applyBrokerFeePreset(resolvedBroker, fees, {
                isCrypto: stockIsCrypto,
                defaultStampDuty: newStamp
            });
            const nextFees = brokerPresetFees
                || (stockIsCrypto
                    ? { ...fees, courtagePercent: 0.25, courtageMin: 0, stampDutyPercent: 0, exchangeFee: 0, fxMarkupPercent: 0 }
                    : getRestoredBankFees(fees, newStamp));
            const autoCryptoShares = stockIsCrypto && mode === 'buy' && initialModePrice >= 1000 && shares >= 1
                ? parseFloat((1000 / initialModePrice).toFixed(6))
                : undefined;

            updateSimulatorState({
                selectedStockId: stock.id,
                simName: stock.name,
                simSymbol: stock.symbol,
                simIsin: stock.isin || '',
                simCurrency: stock.currency === 'GBp' ? 'GBP' : stock.currency,
                simType: stockIsCrypto ? 'crypto' : (stock.type || 'stock'),
                simSector: stock.sector || '',
                simValor: stock.valor || '',
                simBroker: resolvedBroker,
                simDistributionPolicy: stock.distributionPolicy || (stockIsAccumulating ? 'accumulating' : 'distributing'),
                simFrequency: stockIsAccumulating || stockIsCrypto ? undefined : (stock.dividendFrequency && stock.dividendFrequency !== 'none' ? stock.dividendFrequency : 'annually'),
                dividend: annualDiv,
                price: initialModePrice,
                buyPrice: livePrice,
                sellPrice: livePrice,
                ...(mode === 'sell' && ownedPos
                    ? { shares: ownedPos.shares }
                    : autoCryptoShares !== undefined
                        ? { shares: autoCryptoShares }
                        : { shares: 1 }),
                fees: nextFees,
            });
        }
    };

    const handleSelectFromRadar = (stockId: string, tradeMode: 'buy' | 'sell', suggestedPrice?: number) => {
        const stock = stocks.find(s => s.id === stockId);
        if (!stock) return;

        lastSyncedStockIdRef.current = stock.id;
        setActiveTab('search');

        const newStamp = getStampDutyForStock(stock);
        const stockIsCrypto = isSpotCryptoSymbol(stock.symbol);
        const stockIsAccumulating = stock.distributionPolicy === 'accumulating';
        const stockFreq = stock.dividendFrequency && stock.dividendFrequency !== 'none' ? stock.dividendFrequency : 'annually';
        const annualDiv = stockIsCrypto ? 0 : resolveAnnualDividendForStock(stock);

        const basePrice = suggestedPrice && suggestedPrice > 0 ? suggestedPrice : stock.currentPrice;
        const normalizedPrice = parseFloat((stock.currency === 'GBp' ? basePrice / 100 : basePrice).toFixed(2));
        const livePrice = stock.currency === 'GBp' ? stock.currentPrice / 100 : stock.currentPrice;
        const savedTargetNorm = stock.targetPrice && stock.targetPrice > 0
            ? (stock.currency === 'GBp' ? stock.targetPrice / 100 : stock.targetPrice)
            : livePrice;
        const savedSellNorm = stock.sellLimit && stock.sellLimit > 0
            ? (stock.currency === 'GBp' ? stock.sellLimit / 100 : stock.sellLimit)
            : livePrice;
        const ownedPos = positions.find(p => p.stockId === stock.id && p.shares > 0);

        if (stockIsCrypto) saveBankFeesIfNonCrypto(fees);
        const resolvedBroker = ownedPos?.broker
            || (stockIsCrypto
                ? (isCryptoBrokerName(simBroker) ? (simBroker || 'Kraken') : 'Kraken')
                : (!isCryptoBrokerName(simBroker) ? (simBroker || '') : ''));
        const brokerPresetFees = applyBrokerFeePreset(resolvedBroker, fees, {
            isCrypto: stockIsCrypto,
            defaultStampDuty: newStamp
        });
        const nextFees = brokerPresetFees
            || (stockIsCrypto
                ? { ...fees, courtagePercent: 0.25, courtageMin: 0, stampDutyPercent: 0, exchangeFee: 0, fxMarkupPercent: 0 }
                : getRestoredBankFees(fees, newStamp));
        const autoCryptoShares = stockIsCrypto && tradeMode === 'buy' && normalizedPrice >= 1000 && shares >= 1
            ? parseFloat((1000 / normalizedPrice).toFixed(6))
            : undefined;

        updateSimulatorState({
            mode: tradeMode,
            selectedStockId: stock.id,
            simName: stock.name,
            simSymbol: stock.symbol,
            simIsin: stock.isin || '',
            simCurrency: stock.currency === 'GBp' ? 'GBP' : stock.currency,
            simType: stockIsCrypto ? 'crypto' : (stock.type || 'stock'),
            simSector: stock.sector || '',
            simValor: stock.valor || '',
            simBroker: resolvedBroker,
            simDistributionPolicy: stock.distributionPolicy || (stockIsAccumulating ? 'accumulating' : 'distributing'),
            simFrequency: stockIsAccumulating || stockIsCrypto ? undefined : stockFreq,
            dividend: annualDiv,
            price: normalizedPrice,
            buyPrice: tradeMode === 'buy' ? normalizedPrice : savedTargetNorm,
            sellPrice: tradeMode === 'sell' ? normalizedPrice : savedSellNorm,
            ...(tradeMode === 'sell' && ownedPos ? { shares: ownedPos.shares } : autoCryptoShares !== undefined ? { shares: autoCryptoShares } : { shares: 1 }),
            fees: nextFees
        });

        setShowTradeRadar(false);
    };

    // Refined Execute Handler
    const onExecute = () => {
        if (mode === 'buy') {
            let targetStockId = selectedStockId;

            if (selectedStockId === 'new') {
                if (!simName || !simSymbol) return;
                const isMetalEtfOrSpot = simulatorState.simType === 'metal' && (
                    /\b(etf|etc|spot|future|trust|physical|fund|minen)\b/i.test(simName) ||
                    /=F$/i.test(simSymbol) ||
                    /\.(SW|DE|L)$/i.test(simSymbol)
                );
                const resolvedSaveType: 'stock' | 'etf' | 'crypto' =
                    simulatorState.simType === 'crypto' || isSpotCryptoSymbol(simSymbol)
                        ? 'crypto'
                        : simulatorState.simType === 'etf' || isMetalEtfOrSpot
                            ? 'etf'
                            : 'stock';
                targetStockId = addStock({
                    symbol: simSymbol,
                    name: simName,
                    isin: simIsin,
                    valor: simulatorState.simValor,
                    type: resolvedSaveType,
                    currency: (simCurrency as any) || 'CHF',
                    currentPrice: price,
                    previousClose: price,
                    sector: simulatorState.simSector || (simulatorState.simType === 'metal' ? 'Edelmetalle' : simulatorState.simType === 'crypto' ? 'Krypto' : ''),
                    dividendAmount: dividend > 0 && !isAccumulating ? dividend / freqFactor : undefined,
                    dividendYield: dividend > 0 && !isAccumulating && price > 0 ? (dividend / price) * 100 : undefined,
                    dividendFrequency: dividend > 0 && !isAccumulating ? frequency : 'none'
                });
                addToWatchlist(targetStockId);
                updateSimulatorState({ selectedStockId: targetStockId });
            }

            // Calculate effective price in NATIVE currency
            // If we have fees in CHF, we need to approximate them in Native or just use Price.
            // For now, simpler to just use the Execution Price (Native) as the Average Price foundation.
            // If we want to include fees: effectivePrice = price + (totalFees / volumeCHF * price)
            let effectivePrice = price;
            if (volumeCHF > 0) {
                const feeRatio = totalFees / volumeCHF;
                effectivePrice = price * (1 + feeRatio);
            }

            let effectiveFxRate = 1;
            if (simCurrency && simCurrency !== 'CHF' && volumeNative > 0) {
                effectiveFxRate = volumeCHF / volumeNative;
            }

            const trimmedBroker = (simBroker || '').trim();
            addPosition({
                stockId: targetStockId,
                shares: shares,
                buyPriceAvg: effectivePrice,
                averageEntryFxRate: effectiveFxRate,
                ...(trimmedBroker ? { broker: trimmedBroker } : {})
            });
        }
        else if (mode === 'sell') {
            const position = positions.find(p => p.stockId === selectedStockId);
            if (!position) return; // Cannot sell what you don't have

            const remainingShares = position.shares - shares;
            if (remainingShares <= 0) {
                deletePosition(position.id);
            } else {
                updatePosition(position.id, { shares: remainingShares });
            }
        }
        setShowSuccess(true);
        setTimeout(() => {
            setShowSuccess(false);
            if (searchParams.get('from') === 'portfolio') {
                const isCryptoSaved = simulatorState.simType === 'crypto' || isSpotCryptoSymbol(simSymbol);
                navigate(isCryptoSaved ? '/portfolio?tab=crypto' : '/portfolio');
            }
        }, 1500);
    };


    const [isLoadingStockData, setIsLoadingStockData] = useState(false);

    // Watchlist Picker State
    const [showWatchlistPicker, setShowWatchlistPicker] = useState(false);

    // Fair Value preview (Sicherheit A) - loaded before the stock is saved to the watchlist
    const [isLoadingFv, setIsLoadingFv] = useState(false);
    const [fvPreview, setFvPreview] = useState<{ symbol: string; fairValue: number; buyPrice: number; mos: number; params: any } | null>(null);

    const computeFairValuePreview = async (s: string) => {
        try {
            const q: any = await fetchStockQuote(s);
            const priceNow = (q && q.price) || price;
            if (!priceNow || priceNow <= 0) return null;
            const smart = computeSmartAutoParams({ ...(q || {}), price: priceNow }, null, null, s, 'conservative', rates);
            const dcf = calculateDcfFairValue(smart, priceNow);
            const fv = parseFloat(dcf.fairValue.toFixed(2));
            if (!(fv > 0)) return null;
            return {
                symbol: s,
                fairValue: fv,
                buyPrice: parseFloat(dcf.buyPrice.toFixed(2)),
                mos: smart.mos,
                params: { ...smart, isCustom: false, valuationMode: 'conservative' }
            };
        } catch (err) {
            console.error('Fair value load failed', err);
            return null;
        }
    };

    const handleLoadFairValue = async () => {
        const s = (simSymbol || simName || '').trim().toUpperCase();
        if (!s) return;
        setIsLoadingFv(true);
        const res = await computeFairValuePreview(s);
        if (res) setFvPreview(res);
        setIsLoadingFv(false);
    };

    // Fair Value data to store together with the stock (uses the given/loaded preview for the same symbol)
    const getFvExtra = (preview: typeof fvPreview = fvPreview): { fairValue?: number; fairValueParams?: any } => {
        const s = (simSymbol || '').trim().toUpperCase();
        if (!preview || !s || preview.symbol !== s) return {};
        const fvPreview = preview;
        const entry = { ...fvPreview.params, updatedAt: new Date().toISOString() };
        try {
            const raw = localStorage.getItem('fair_value_params_map');
            const map = raw ? JSON.parse(raw) : {};
            map[s] = entry;
            localStorage.setItem('fair_value_params_map', JSON.stringify(map));
        } catch {
            // ignore
        }
        return { fairValue: fvPreview.fairValue, fairValueParams: entry };
    };

    const handleAddToWatchlist = async (watchlistId?: string) => {
        // Make sure a Fair Value (Sicherheit A) is stored, even if the button was not clicked before
        const symForFv = (simSymbol || '').trim().toUpperCase();
        let fvData = (fvPreview && fvPreview.symbol === symForFv) ? fvPreview : null;
        if (!fvData && symForFv) fvData = await computeFairValuePreview(symForFv);
        const fromWatchlist = searchParams.get('from') === 'watchlist';

        if (selectedStockId && selectedStockId !== 'new') {
            // Save complete planned purchase data
            const plannedPurchase: import('../types').PlannedPurchase = {
                shares,
                pricePerShare: price,
                previousClose: price,
                currency: simCurrency as import('../types').Currency,
                volumeNative,
                volumeCHF,
                fees: {
                    courtage: calcCourtage,
                    stampDuty: calcStamp,
                    exchangeFee: fees.exchangeFee,
                    fxMarkup: fees.fxMarkupPercent || 0,
                    total: totalFees,
                    currency: displayFeeCurrency
                },
                totalInvestmentCHF: totalInvestCHF,
                dividendPerShare: dividend,
                annualDividendCHF,
                netYield,
                savedAt: new Date().toISOString()
            };

            updateStock(selectedStockId, { plannedPurchase, ...getFvExtra(fvData) });
            addToWatchlist(selectedStockId, watchlistId);
            setShowWatchlistPicker(false);
            flashWatchlistFeedback('added', watchlistId || '__default__');
            setShowSuccess(true);
            setTimeout(() => {
                setShowSuccess(false);
                if (fromWatchlist) navigate('/watchlist');
            }, 1000);
        } else {
            // Create New Stock
            if (!simName || !simSymbol) return;

            const plannedPurchase: import('../types').PlannedPurchase = {
                shares,
                pricePerShare: price,
                previousClose: price,
                currency: simCurrency as import('../types').Currency,
                volumeNative,
                volumeCHF,
                fees: {
                    courtage: calcCourtage,
                    stampDuty: calcStamp,
                    exchangeFee: fees.exchangeFee,
                    fxMarkup: fees.fxMarkupPercent || 0,
                    total: totalFees,
                    currency: displayFeeCurrency
                },
                totalInvestmentCHF: totalInvestCHF,
                dividendPerShare: dividend,
                annualDividendCHF,
                netYield,
                savedAt: new Date().toISOString()
            };

            const isMetalEtfOrSpot = simulatorState.simType === 'metal' && (
                /\b(etf|etc|spot|future|trust|physical|fund|minen)\b/i.test(simName) ||
                /=F$/i.test(simSymbol) ||
                /\.(SW|DE|L)$/i.test(simSymbol)
            );
            const resolvedWlType: 'stock' | 'etf' =
                simulatorState.simType === 'etf' || isMetalEtfOrSpot ? 'etf' : 'stock';
            const newId = addStock({
                symbol: simSymbol,
                name: simName,
                isin: simIsin,
                valor: simulatorState.simValor,
                type: resolvedWlType,
                currency: simCurrency as any || 'CHF',
                currentPrice: price,
                previousClose: price,
                sector: simulatorState.simSector || (simulatorState.simType === 'metal' ? 'Edelmetalle' : simulatorState.simType === 'crypto' ? 'Krypto' : ''),
                dividendAmount: dividend > 0 && !isAccumulating ? dividend / freqFactor : undefined,
                dividendYield: dividend > 0 && !isAccumulating && price > 0 ? (dividend / price) * 100 : undefined,
                dividendFrequency: dividend > 0 && !isAccumulating ? frequency : 'none',
                ...getFvExtra(fvData),
                plannedPurchase
            });
            addToWatchlist(newId, watchlistId);
            setShowWatchlistPicker(false);
            flashWatchlistFeedback('added', watchlistId || '__default__');
            updateSimulatorState({ selectedStockId: newId });
            setShowSuccess(true);
            setTimeout(() => {
                setShowSuccess(false);
                if (fromWatchlist) navigate('/watchlist');
            }, 1000);
        }
    };

    const handleToggleWatchlist = async (watchlistId: string) => {
        const wl = watchlists.find(w => w.id === watchlistId);
        const isAlreadyInWl = Boolean(selectedStockId && selectedStockId !== 'new' && wl?.stockIds.includes(selectedStockId));
        if (isAlreadyInWl && selectedStockId && selectedStockId !== 'new') {
            removeFromWatchlist(selectedStockId, watchlistId);
            flashWatchlistFeedback('removed', watchlistId);
            return;
        }
        await handleAddToWatchlist(watchlistId);
    };

    const handleSelectMetalPreset = async (preset: PreciousMetalPreset) => {
        const nextBroker = isCryptoBrokerName(simBroker) ? '' : (simBroker || '');
        const nextStamp = preset.currency === 'CHF' ? 0.075 : 0.15;
        const presetFees = applyBrokerFeePreset(nextBroker, fees, {
            isCrypto: false,
            defaultStampDuty: nextStamp
        });
        updateSimulatorState({
            selectedStockId: 'new',
            shares: 1,
            simType: 'metal',
            simName: preset.name,
            simSymbol: preset.symbol,
            simIsin: preset.isin || '',
            simCurrency: preset.currency,
            simSector: 'Edelmetalle',
            dividend: 0,
            simFrequency: undefined,
            simDistributionPolicy: 'accumulating',
            simBroker: nextBroker,
            fees: presetFees || getRestoredBankFees(fees, nextStamp)
        });
        setIsLoadingStockData(true);
        try {
            const [res, quoteDetails] = await Promise.all([
                fetchStockHistory(preset.symbol, '1D'),
                fetchStockQuote(preset.symbol)
            ]);
            const histVal = res.data && res.data.length > 0 ? res.data[res.data.length - 1].value : 0;
            const quoteVal = quoteDetails && !quoteDetails.error && quoteDetails.price && quoteDetails.price > 0 ? quoteDetails.price : 0;
            const liveVal = histVal > 0 ? histVal : quoteVal;
            if (liveVal > 0) {
                updateSimulatorState({
                    price: parseFloat(liveVal.toFixed(2)),
                    buyPrice: parseFloat(liveVal.toFixed(2))
                });
            }
        } catch {
            // ignore live price fetch error
        } finally {
            setIsLoadingStockData(false);
        }
    };

    const handleSelectCryptoPreset = async (preset: CryptoQuickPreset) => {
        saveBankFeesIfNonCrypto(fees);
        const nextCryptoBroker = isCryptoBrokerName(simBroker) ? (simBroker || 'Kraken') : 'Kraken';
        const cryptoPresetFees = applyBrokerFeePreset(nextCryptoBroker, fees, {
            isCrypto: true,
            defaultStampDuty: 0
        });
        updateSimulatorState({
            selectedStockId: 'new',
            simType: 'crypto',
            simName: preset.name,
            simSymbol: preset.symbol,
            simIsin: '',
            simValor: '',
            simCurrency: preset.currency,
            simSector: 'Krypto',
            dividend: 0,
            simFrequency: undefined,
            simDistributionPolicy: 'accumulating',
            simBroker: nextCryptoBroker,
            fees: cryptoPresetFees || { ...fees, courtagePercent: 0.25, courtageMin: 0, stampDutyPercent: 0, exchangeFee: 0, fxMarkupPercent: 0 }
        });
        setIsLoadingStockData(true);
        try {
            const [res, quoteDetails] = await Promise.all([
                fetchStockHistory(preset.symbol, '1D'),
                fetchStockQuote(preset.symbol)
            ]);
            const histVal = res.data && res.data.length > 0 ? res.data[res.data.length - 1].value : 0;
            const quoteVal = quoteDetails && !quoteDetails.error && quoteDetails.price && quoteDetails.price > 0 ? quoteDetails.price : 0;
            const liveVal = histVal > 0 ? histVal : quoteVal;
            if (liveVal > 0) {
                const autoShares = liveVal >= 1000 ? parseFloat((1000 / liveVal).toFixed(6)) : parseFloat((1000 / liveVal).toFixed(4));
                updateSimulatorState({
                    price: parseFloat(liveVal.toFixed(2)),
                    buyPrice: parseFloat(liveVal.toFixed(2)),
                    shares: autoShares
                });
            }
        } catch {
            // ignore live price fetch error
        } finally {
            setIsLoadingStockData(false);
        }
    };

    const handleLoadStockData = async () => {
        const s = simSymbol || simName;
        if (!s) return;

        setIsLoadingStockData(true);
        try {
            // Run Price Fetch, Direct Quote & Search in Parallel
            const [res, quoteDetails, searchRes] = await Promise.all([
                fetchStockHistory(s, '1D'),
                fetchStockQuote(s),
                searchStocks(s)
            ]);

            // 1. Update Price & Currency (Primary Source: History Chart, Fallback: Quote regularMarketPrice for OTC / closed markets like SSNLF)
            const histVal = res.data && res.data.length > 0 ? res.data[res.data.length - 1].value : 0;
            const quotePriceVal = quoteDetails && !quoteDetails.error && quoteDetails.price && quoteDetails.price > 0 ? quoteDetails.price : 0;
            let val = histVal > 0 ? histVal : quotePriceVal;

            if (val > 0) {
                const fetchedCurrency = res.currency || (quoteDetails && !quoteDetails.error ? quoteDetails.currency : null);

                // Update Currency if available
                const nextCurrency = fetchedCurrency || simCurrency;

                // Legacy Safety: Ensure GBP/GBp logic is consistent
                if (nextCurrency === 'GBP' || nextCurrency === 'GBp') {
                    const isLSE = s.toUpperCase().endsWith('.L') || (simIsin && simIsin.startsWith('GB'));
                    if (isLSE && val > 500) val /= 100;
                }

                const autoStamp = getStampDutyForStock({
                    currency: nextCurrency,
                    symbol: s,
                    isin: simIsin,
                    type: selectedStock?.type,
                    name: simName || selectedStock?.name
                });

                let autoDiv: number | undefined = undefined;
                if (quoteDetails && !quoteDetails.error) {
                    if (quoteDetails.dividendRate && quoteDetails.dividendRate > 0) {
                        autoDiv = parseFloat(quoteDetails.dividendRate.toFixed(4));
                    } else if (quoteDetails.dividendYield && quoteDetails.dividendYield > 0 && val > 0) {
                        autoDiv = parseFloat((val * (quoteDetails.dividendYield / 100)).toFixed(4));
                    }
                }

                updateSimulatorState({
                    price: val,
                    simCurrency: nextCurrency === 'GBp' ? 'GBP' : (nextCurrency || 'CHF'),
                    dividend: autoDiv !== undefined && autoDiv > 0 ? autoDiv : 0,
                    fees: {
                        ...fees,
                        stampDutyPercent: autoStamp
                    }
                });
            }

            // 2. Update Metadata (Name, ISIN, Sektor)
            if (quoteDetails && !quoteDetails.error && (quoteDetails.name || quoteDetails.price)) {
                const newName = quoteDetails.name || (quoteDetails.country ? (simName || s) : s);
                let newIsin = '';
                if (searchRes && searchRes.length > 0) {
                    const match = searchRes.find((q: any) => q.symbol.toUpperCase() === s.toUpperCase()) || searchRes[0];
                    if (match && match.isin) newIsin = match.isin;
                }
                if (!newIsin) {
                    newIsin = quoteDetails.isin || resolveKnownIsin(s) || simIsin;
                }
                const resolvedSector = quoteDetails.sector && quoteDetails.sector !== 'Andere' && quoteDetails.sector !== 'Unbekannt'
                    ? quoteDetails.sector
                    : undefined;

                updateSimulatorState({
                    simName: newName,
                    simSymbol: s,
                    simIsin: newIsin,
                    ...(resolvedSector ? { simSector: resolvedSector } : {})
                });
            }
            else if (searchRes && searchRes.length > 0) {
                const searchUpper = s.toUpperCase();
                const isUsOtcPink = (sym: string) => /^[A-Z]{5}$/.test((sym || '').toUpperCase()) && /[FYQ]$/.test((sym || '').toUpperCase());
                const isPrimaryExchange = (sym: string) => {
                    const u = (sym || '').toUpperCase();
                    if (!u.includes('.')) return !isUsOtcPink(u); // Echte US NYSE/NASDAQ (z.B. TSM), keine illiquiden 5-Buchstaben-OTC-Pink-Sheets (z.B. SSNLF)
                    return /\.(SW|DE|L|IL|PA|AS|MI|MC|VI|TO|KS)$/.test(u);
                };
                // 1. Exakter Symbol-Treffer
                let match = searchRes.find((q: any) => q.symbol.toUpperCase() === searchUpper);
                // 2. StartsWith NUR auf Hauptbörsen (niemals brasilianische .SA-BDRs wie TSMC34.SA vor NYSE TSM ziehen!)
                if (!match) {
                    match = searchRes.find((q: any) => isPrimaryExchange(q.symbol) && q.symbol.toUpperCase().startsWith(searchUpper));
                }
                // 3. Erster Treffer auf einer Hauptbörse (z.B. "TSMC" -> "TSM", "Samsung" -> "SMSN.IL" / "SSU.DE" / "005930.KS")
                if (!match) {
                    match = searchRes.find((q: any) => isPrimaryExchange(q.symbol));
                }
                // 4. Fallback: erster Suchtreffer
                if (!match) {
                    match = searchRes[0];
                }

                if (match) {
                    const resolvedSym = match.symbol;
                    const newName = match.longname || match.shortname || resolvedSym;

                    // Direkt auch Kurs, Währung & Dividende für das aufgelöste Symbol laden
                    const [resolvedHist, resolvedQuote] = await Promise.all([
                        fetchStockHistory(resolvedSym, '1D'),
                        fetchStockQuote(resolvedSym)
                    ]);

                    const newIsin = match.isin || resolvedQuote?.isin || resolveKnownIsin(resolvedSym) || simIsin;
                    const resolvedSector = resolvedQuote?.sector && resolvedQuote.sector !== 'Andere' && resolvedQuote.sector !== 'Unbekannt'
                        ? resolvedQuote.sector
                        : undefined;

                    const patch: Partial<typeof simulatorState> = {
                        simName: resolvedQuote?.name || newName,
                        simSymbol: resolvedSym,
                        simIsin: newIsin,
                        ...(resolvedSector ? { simSector: resolvedSector } : {})
                    };

                    const resolvedHistVal = resolvedHist.data && resolvedHist.data.length > 0
                        ? resolvedHist.data[resolvedHist.data.length - 1].value
                        : 0;
                    const resolvedQuoteVal = resolvedQuote && !resolvedQuote.error && resolvedQuote.price && resolvedQuote.price > 0
                        ? resolvedQuote.price
                        : 0;
                    let val = resolvedHistVal > 0 ? resolvedHistVal : resolvedQuoteVal;

                    if (val > 0) {
                        const fetchedCurrency = resolvedHist.currency || resolvedQuote?.currency || simCurrency;
                        if (fetchedCurrency === 'GBP' || fetchedCurrency === 'GBp') {
                            const isLSE = resolvedSym.toUpperCase().endsWith('.L') || (newIsin && newIsin.startsWith('GB'));
                            if (isLSE && val > 500) val /= 100;
                        }
                        const normCurrency = fetchedCurrency === 'GBp' ? 'GBP' : (fetchedCurrency || 'USD');
                        const autoStamp = getStampDutyForStock({
                            currency: normCurrency,
                            symbol: resolvedSym,
                            isin: newIsin,
                            type: selectedStock?.type,
                            name: simName || selectedStock?.name
                        });

                        let autoDiv: number | undefined = undefined;
                        if (resolvedQuote && !resolvedQuote.error) {
                            if (resolvedQuote.dividendRate && resolvedQuote.dividendRate > 0) {
                                autoDiv = parseFloat(resolvedQuote.dividendRate.toFixed(4));
                            } else if (resolvedQuote.dividendYield && resolvedQuote.dividendYield > 0 && val > 0) {
                                autoDiv = parseFloat((val * (resolvedQuote.dividendYield / 100)).toFixed(4));
                            }
                        }

                        patch.price = val;
                        patch.simCurrency = normCurrency;
                        patch.dividend = autoDiv !== undefined && autoDiv > 0 ? autoDiv : 0;
                        patch.fees = {
                            ...fees,
                            stampDutyPercent: autoStamp
                        };
                    }

                    updateSimulatorState(patch);
                }
            }
        } catch (err) {
            console.error("Error loading stock/ETF data:", err);
        } finally {
            setIsLoadingStockData(false);
        }
    };

    // Calculation    // Projection logic moved to CompoundInterestProjection.tsx

    const handleBack = () => {
        const from = searchParams.get('from');
        if (from === 'stock') {
            const returnTo = searchParams.get('returnTo');
            if (returnTo && returnTo.startsWith('/stock/')) {
                navigate(returnTo);
                return;
            }
        }
        if (from === 'watchlist') {
            navigate('/watchlist');
        } else if (from === 'portfolio') {
            navigate('/portfolio');
        } else if (from === 'fair-value') {
            navigate('/fair-value');
        } else if (from === 'exchange-rates') {
            navigate('/exchange-rates');
        } else if (from === 'market-overview') {
            const tab = searchParams.get('tab') || sessionStorage.getItem('portfolio_market_overview_tab');
            navigate(tab && tab !== 'all' ? `/market-overview?tab=${encodeURIComponent(tab)}` : '/market-overview');
        } else if (window.history.length > 1) {
            navigate(-1);
        } else {
            navigate('/portfolio');
        }
    };

    return (
        <div className="p-3 sm:p-4 md:p-6 space-y-4 sm:space-y-6 bg-gradient-to-br from-background via-background to-muted/20 animate-in fade-in duration-500 overflow-x-clip iphone-landscape-page-root">
            {/* Sticky Header - Consistent Design */}
            <div className="sticky top-0 z-50 bg-background pb-4 -mt-3 -mx-3 px-3 sm:-mt-4 sm:-mx-4 sm:px-4 md:-mt-6 md:-mx-6 md:px-6 iphone-landscape-portfolio-header-wrap">
                <div className="border-b bg-card rounded-t-xl -mx-3 sm:-mx-4 md:-mx-6">
                    <div className="w-full pl-14 pr-4 py-4 md:px-6 md:pl-14 xl:pl-6 iphone-landscape-portfolio-header-content calculator-header-content">
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 lg:gap-3 iphone-landscape-portfolio-header-row">
                            <div className="flex items-center gap-2.5 sm:gap-3 w-full lg:w-auto min-w-0 md:min-h-[56px] iphone-landscape-portfolio-title-group">
                                <LandscapeBackButton onClick={handleBack} />
                                <div className="p-2.5 2xl:p-3 rounded-xl bg-gradient-to-br from-blue-500/20 to-indigo-500/20 text-blue-600 dark:text-blue-400 iphone-landscape-portfolio-icon shrink-0">
                                    <Coins className="size-6" />
                                </div>
                                <div className="min-w-0">
                                    <h1 className="text-2xl 2xl:text-3xl font-bold tracking-tight whitespace-nowrap iphone-landscape-portfolio-title">Kauf / Verkauf</h1>
                                    <p className="text-muted-foreground hidden md:block text-xs 2xl:text-sm iphone-landscape-portfolio-subtitle">Investment Simulator</p>
                                </div>

                                {/* Prominenter Haupt-Button: Kauf-Radar / Verkaufs-Radar direkt neben dem Titel */}
                                <button
                                    type="button"
                                    onClick={() => openTradeRadar('all_assets')}
                                    title={mode === 'buy'
                                        ? 'Kauf-Radar öffnen · Kauflimiten & Kaufzonen 1 bis 3 für Bestand & alle Watchlists'
                                        : 'Verkaufs-Radar öffnen · Verkaufslimiten & Verkaufszonen für Bestand'}
                                    className={cn(
                                        "calculator-radar-btn h-9 2xl:h-10 px-2.5 2xl:px-4 py-0 text-xs 2xl:text-sm inline-flex items-center justify-center gap-1.5 2xl:gap-2 leading-normal border rounded-xl transition-all font-bold shadow-md active:scale-95 cursor-pointer whitespace-nowrap shrink-0 ml-auto lg:ml-1 2xl:ml-2",
                                        mode === 'buy'
                                            ? "bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400/60 shadow-emerald-900/30"
                                            : "bg-orange-600 hover:bg-orange-500 text-white border-orange-400/60 shadow-orange-900/30"
                                    )}
                                >
                                    <Radar className="size-4 shrink-0" />
                                    <span className="radar-full-label">{mode === 'buy' ? 'Kauf-Radar' : 'Verkaufs-Radar'}</span>
                                    <span className="radar-short-label hidden">Radar</span>
                                    <span className="h-5 px-1.5 2xl:px-2 inline-flex items-center justify-center rounded-full bg-white/20 text-white text-xs font-extrabold leading-none tabular-nums">
                                        {mode === 'buy' ? buyRadarSignalCount : sellRadarSignalCount}<span className="radar-count-word hidden 2xl:inline">&nbsp;Signale</span>
                                    </span>
                                </button>
                            </div>

                            <div className="flex flex-wrap items-center gap-1 2xl:gap-2 lg:ml-auto w-full lg:w-auto justify-end min-w-0 iphone-landscape-portfolio-actions calculator-header-actions">
                                {/* Buy/Sell Switch */}
                                <div className="h-8 inline-flex items-center bg-muted rounded-lg p-0.5 border border-border/50 shrink-0 iphone-landscape-segmented">
                                    <button
                                        onClick={() => handleSwitchMode('buy')}
                                        className={`h-full px-2 2xl:px-3 py-0 inline-flex items-center justify-center leading-none text-xs font-medium rounded-md transition-all cursor-pointer ${mode === 'buy'
                                            ? 'bg-green-600 text-white shadow-sm'
                                            : 'text-muted-foreground hover:text-foreground'
                                            }`}
                                    >
                                        Kaufen
                                    </button>
                                    <button
                                        onClick={() => handleSwitchMode('sell')}
                                        className={`h-full px-2 2xl:px-3 py-0 inline-flex items-center justify-center leading-none text-xs font-medium rounded-md transition-all cursor-pointer ${mode === 'sell'
                                            ? 'bg-red-600 text-white shadow-sm'
                                            : 'text-muted-foreground hover:text-foreground'
                                            }`}
                                    >
                                        Verkaufen
                                    </button>
                                </div>
                                {mode === 'buy' && (
                                    <div className="relative" ref={watchlistPopoverRef}>
                                        <button
                                            type="button"
                                            onClick={() => setShowWatchlistPicker(prev => !prev)}
                                            disabled={!canSaveToWatchlist}
                                            title={canSaveToWatchlist ? "Direkt in eine Watchlist speichern" : "Zuerst Aktie / ETF wählen oder Name & Symbol laden"}
                                            className={cn(
                                                "calc-icon-action h-8 px-1.5 2xl:px-3 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 2xl:gap-1.5 leading-none transition-all shadow-xs active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                                                watchlistFeedback?.type === 'added'
                                                    ? "bg-emerald-600 text-white border-emerald-500"
                                                    : showWatchlistPicker
                                                        ? "bg-blue-600 text-white border-blue-500"
                                                        : "bg-blue-600/15 text-blue-600 dark:text-blue-400 border-blue-500/40 hover:bg-blue-600 hover:text-white hover:border-blue-500"
                                            )}
                                        >
                                            {watchlistFeedback?.type === 'added' ? <Check size={14} className="shrink-0" /> : <Eye size={14} className="shrink-0" />}
                                            <span className="hidden sm:inline calc-action-label">{watchlistFeedback?.type === 'added' ? 'Gespeichert' : 'Watchlist'}</span>
                                        </button>
                                        {showWatchlistPicker && (
                                            <div className="absolute right-0 top-full mt-1.5 w-72 sm:w-80 bg-card border border-border rounded-xl shadow-2xl z-50 p-3 space-y-2 animate-in fade-in slide-in-from-top-1 duration-150">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                                                        <Eye className="size-3.5 text-blue-500" />
                                                        Watchlist an-/abwählen · 1 Klick
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowWatchlistPicker(false)}
                                                        className="p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
                                                        aria-label="Schliessen"
                                                    >
                                                        <X className="size-3.5" />
                                                    </button>
                                                </div>
                                                <div className="flex flex-wrap gap-1.5">
                                                    {watchlists.map(wl => {
                                                        const isAlreadyInWl = Boolean(selectedStockId && selectedStockId !== 'new' && wl.stockIds.includes(selectedStockId));
                                                        return (
                                                            <button
                                                                key={wl.id}
                                                                type="button"
                                                                onClick={() => handleToggleWatchlist(wl.id)}
                                                                className={cn(
                                                                    "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-none transition-all cursor-pointer active:scale-95",
                                                                    isAlreadyInWl
                                                                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/40 hover:bg-rose-500/15 hover:text-rose-400 hover:border-rose-500/40"
                                                                        : "bg-muted/50 text-foreground border-border hover:bg-blue-600 hover:text-white hover:border-blue-500"
                                                                )}
                                                                title={isAlreadyInWl ? `Aus Watchlist ${wl.name} entfernen` : `In Watchlist ${wl.name} speichern`}
                                                            >
                                                                {isAlreadyInWl ? <Check className="size-3.5 shrink-0" /> : <Plus className="size-3.5 shrink-0 opacity-75" />}
                                                                <span>{wl.name}</span>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                                <button
                                    onClick={() => handleExportPDF()}
                                    title="Als PDF speichern"
                                    className="calc-icon-action h-8 px-1.5 2xl:px-3 py-0 text-xs inline-flex items-center justify-center gap-1 leading-none border border-border rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors font-medium bg-background cursor-pointer whitespace-nowrap shrink-0"
                                >
                                    <FileText size={14} />
                                    <span className="hidden sm:inline calc-action-label">PDF</span>
                                </button>
                                <button
                                    onClick={() => setShowArchive(true)}
                                    title="Simulations-Archiv öffnen"
                                    className="calc-icon-action h-8 px-1.5 2xl:px-3 py-0 text-xs inline-flex items-center justify-center gap-1 2xl:gap-1.5 leading-none border border-border rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors font-medium bg-background relative shadow-xs active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                    <FolderArchive size={14} className="text-amber-500" />
                                    <span className="hidden sm:inline calc-action-label">Archiv</span>
                                    {simulations && simulations.length > 0 && (
                                        <span className="inline-flex items-center justify-center px-1.5 h-4 text-xs font-bold rounded-full bg-amber-500/20 text-amber-400 leading-none">
                                            {simulations.length}
                                        </span>
                                    )}
                                </button>
                                <button
                                    onClick={() => setShowOrderBook(true)}
                                    title="Auftragsbuch öffnen"
                                    className="calc-icon-action h-8 px-1.5 2xl:px-3 py-0 text-xs inline-flex items-center justify-center gap-1 2xl:gap-1.5 leading-none border border-border rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors font-medium bg-background relative shadow-xs active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                    <ClipboardList size={14} className="text-blue-400" />
                                    <span className="hidden sm:inline 2xl:hidden calc-action-label">Aufträge</span>
                                    <span className="hidden 2xl:inline calc-action-label">Auftragsbuch</span>
                                </button>
                                <button
                                    onClick={() => updateSimulatorState({ fees: { ...fees, showAdvanced: !fees.showAdvanced } })}
                                    className={`calc-icon-action h-8 px-1.5 2xl:px-3 py-0 text-xs inline-flex items-center justify-center gap-1 leading-none border rounded-lg transition-colors font-medium cursor-pointer whitespace-nowrap shrink-0 ${fees.showAdvanced
                                        ? 'bg-primary/10 border-primary text-primary'
                                        : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground bg-background'
                                        }`}
                                >
                                    <Settings2 size={14} />
                                    <span className="hidden sm:inline calc-action-label">Gebühren</span>
                                </button>
                                <button
                                    onClick={() => setShowGuide(true)}
                                    title="Praxis-Anleitung & Steuerregeln"
                                    className="calc-icon-action h-8 px-1.5 2xl:px-3 py-0 text-xs inline-flex items-center justify-center gap-1 2xl:gap-1.5 leading-none border border-border rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors font-medium bg-background shadow-xs active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                    <HelpCircle size={14} className="text-blue-500" />
                                    <span className="hidden sm:inline calc-action-label">Anleitung</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Content */}
            <div className="flex flex-col gap-4">

                {/* Integrated Investment Simulator (Full Width) */}
                <div className="w-full space-y-4">
                    <div className="calc-sim-card p-2.5 sm:p-5 rounded-xl bg-card border border-border shadow-sm">

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-8">
                            <div className="calc-sim-col space-y-3 sm:space-y-4">
                                {/* Tabs Selection - Exact Match with AddPositionModal */}
                                <div className="flex border-b border-border">
                                    <button
                                        onClick={() => {
                                            setActiveTab('search');
                                            if (selectedStockId === 'new') updateSimulatorState({ selectedStockId: '' });
                                        }}
                                        className={cn(
                                            "calc-tab-btn flex-1 py-2 sm:py-3 text-sm font-medium border-b-2 transition-colors flex items-center justify-center gap-2",
                                            activeTab === 'search'
                                                ? "border-primary text-primary"
                                                : "border-muted-foreground/30 text-muted-foreground hover:text-foreground"
                                        )}
                                    >
                                        <Search className="size-4" /> Suchliste
                                    </button>
                                    <button
                                        onClick={() => {
                                            setActiveTab('manual');
                                            handleStockSelect('new');
                                        }}
                                        className={cn(
                                            "calc-tab-btn flex-1 py-2 sm:py-3 text-sm font-medium border-b-2 transition-colors flex items-center justify-center gap-2",
                                            activeTab === 'manual'
                                                ? "border-primary text-primary"
                                                : "border-muted-foreground/30 text-muted-foreground hover:text-foreground"
                                        )}
                                    >
                                        <PlusCircle className="size-4" /> Manuell hinzufügen
                                    </button>
                                </div>

                                {activeTab === 'search' ? (
                                    <div className="calc-search-wrap space-y-2.5 sm:space-y-4 pt-1 sm:pt-2">
                                        <div className="space-y-1.5 sm:space-y-2">
                                            <label className={cn(
                                                "text-sm font-medium block",
                                                selectedStockId && selectedStockId !== 'new' && "calc-select-label-selected"
                                            )}>
                                                Aktie / ETF auswählen
                                            </label>
                                            {!selectedStockId || selectedStockId === 'new' ? (
                                                <>
                                                    <div className="relative" ref={searchRef}>
                                                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                                                        <input
                                                            type="text"
                                                            placeholder="Name oder Symbol suchen..."
                                                            value={searchTerm}
                                                            onChange={(e) => {
                                                                setSearchTerm(e.target.value);
                                                                setShowStockList(true);
                                                            }}
                                                            onFocus={() => setShowStockList(true)}
                                                            className="w-full pl-9 pr-4 py-2 border border-border rounded-lg bg-background focus:ring-2 focus:ring-primary/20"
                                                        />

                                                        {showStockList && (
                                                            <div className="absolute left-0 right-0 top-full max-h-80 overflow-y-auto border border-border rounded-lg divide-y divide-border bg-card shadow-2xl z-50 mt-1 animate-in fade-in slide-in-from-top-2 duration-200">
                                                                <StockTypeFilter
                                                                    value={typeFilter}
                                                                    onChange={setTypeFilter}
                                                                    counts={typeCounts}
                                                                    className="sticky top-0 z-10"
                                                                />
                                                                {searchTerm ? (
                                                                    // SEARCH RESULTS
                                                                    stocks
                                                                        .filter(s =>
                                                                            s.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                                                                            s.symbol.toLowerCase().includes(searchTerm.toLowerCase()) ||
                                                                            (s.isin && s.isin.toLowerCase().includes(searchTerm.toLowerCase()))
                                                                        )
                                                                        .filter(s => matchesStockType(s, typeFilter))
                                                                        .map(stock => (
                                                                            <StockListItem key={stock.id} stock={stock} onClick={() => handleStockSelect(stock.id)} />
                                                                        ))
                                                                ) : (
                                                                    // CATEGORIZED SUGGESTIONS (v3.12.121)
                                                                    categorizedSuggestions && (
                                                                        <>
                                                                            {categorizedSuggestions.owned.length > 0 && (
                                                                                <div className="bg-muted/50">
                                                                                    <div className="px-3 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center justify-between">
                                                                                        <span>Deine Bestände</span>
                                                                                        <span className="bg-primary/10 text-primary px-1.5 py-0.5 rounded-full">{categorizedSuggestions.owned.length}</span>
                                                                                    </div>
                                                                                    {categorizedSuggestions.owned.map(stock => (
                                                                                        <StockListItem key={stock.id} stock={stock} onClick={() => handleStockSelect(stock.id)} subtitle="Im Portfolio" />
                                                                                    ))}
                                                                                </div>
                                                                            )}
                                                                            {categorizedSuggestions.watch.length > 0 && (
                                                                                <div className="bg-muted/30">
                                                                                    <div className="px-3 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center justify-between border-t border-border/50">
                                                                                        <span>Watchlist</span>
                                                                                        <span className="bg-blue-500/10 text-blue-600 px-1.5 py-0.5 rounded-full">{categorizedSuggestions.watch.length}</span>
                                                                                    </div>
                                                                                    {categorizedSuggestions.watch.map(stock => (
                                                                                        <StockListItem key={stock.id} stock={stock} onClick={() => handleStockSelect(stock.id)} subtitle="Beobachtet" />
                                                                                    ))}
                                                                                </div>
                                                                            )}
                                                                            {categorizedSuggestions.other.length > 0 && (
                                                                                <div className="opacity-75">
                                                                                    <div className="px-3 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center justify-between border-t border-border/50">
                                                                                        <span>Andere / Frühere</span>
                                                                                    </div>
                                                                                    {categorizedSuggestions.other.map(stock => (
                                                                                        <StockListItem key={stock.id} stock={stock} onClick={() => handleStockSelect(stock.id)} />
                                                                                    ))}
                                                                                </div>
                                                                            )}
                                                                        </>
                                                                    )
                                                                )}

                                                                {searchTerm && stocks.filter(s =>
                                                                    (s.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                                                                    s.symbol.toLowerCase().includes(searchTerm.toLowerCase())) &&
                                                                    matchesStockType(s, typeFilter)
                                                                ).length === 0 && (
                                                                        <div className="p-8 text-center text-muted-foreground">
                                                                            Keine lokalen Treffer. Nutze die Suche in der Sidebar für neue Titel.
                                                                        </div>
                                                                    )}
                                                            </div>
                                                        )}
                                                    </div>
                                                </>
                                            ) : (
                                                <div className="calc-stock-card relative p-2.5 sm:p-4 border border-border rounded-lg bg-muted/30 grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-3 animate-in fade-in zoom-in-95">
                                                    <div
                                                        className="flex items-center gap-2.5 sm:gap-3 min-w-0 pr-8 sm:pr-0 cursor-pointer hover:opacity-80 transition-opacity"
                                                        onClick={() => navigate(`/stock/${selectedStockId}`)}
                                                        title="Zu Aktien-Details"
                                                    >
                                                        {selectedStock?.logoUrl ? (
                                                            <div className="calc-stock-logo size-10 sm:size-12 rounded-lg p-1 bg-white border border-border flex items-center justify-center overflow-hidden shrink-0">
                                                                <img
                                                                    src={selectedStock.logoUrl}
                                                                    alt="Logo"
                                                                    className="w-full h-full object-contain"
                                                                />
                                                            </div>
                                                        ) : (
                                                            <div className="calc-stock-logo size-10 sm:size-12 rounded-lg bg-primary/10 flex items-center justify-center text-primary font-bold border border-primary/20 shrink-0">
                                                                {selectedStock?.symbol.slice(0, 2)}
                                                            </div>
                                                        )}
                                                         <div className="flex-1 min-w-0">
                                                             <div className="font-semibold truncate">{selectedStock?.name}</div>
                                                             <div className="text-xs sm:text-sm text-muted-foreground font-mono">
                                                                 {selectedStock?.symbol}
                                                             </div>
                                                         </div>
                                                     </div>

                                                     {/* Markanter Aktueller Kurs — immer sichtbar, exakt mittig über Ø Einstieg */}
                                                     {selectedStock && selectedStock.currentPrice > 0 && (() => {
                                                         const liveNorm = selectedStock.currency === 'GBp' ? selectedStock.currentPrice / 100 : selectedStock.currentPrice;
                                                         const prevNorm = selectedStock.previousClose
                                                             ? (selectedStock.currency === 'GBp' ? selectedStock.previousClose / 100 : selectedStock.previousClose)
                                                             : 0;
                                                         const dayPct = prevNorm > 0 ? ((liveNorm - prevNorm) / prevNorm) * 100 : null;
                                                         const liveCurr = selectedStock.currency === 'GBp' ? 'GBP' : (selectedStock.currency || simCurrency || 'CHF');
                                                         const heldPos = positions.find(p => p.stockId === selectedStock.id && p.shares > 0);
                                                         const heldAvgNorm = heldPos && heldPos.buyPriceAvg > 0
                                                             ? (selectedStock.currency === 'GBp' ? heldPos.buyPriceAvg / 100 : heldPos.buyPriceAvg)
                                                             : 0;
                                                         const depotPct = heldAvgNorm > 0 ? ((liveNorm - heldAvgNorm) / heldAvgNorm) * 100 : null;

                                                         return (
                                                             <button
                                                                 type="button"
                                                                 onClick={() => {
                                                                     const clean = parseFloat(liveNorm.toFixed(4));
                                                                     updateSimulatorState({
                                                                         price: clean,
                                                                         ...(mode === 'sell' ? { sellPrice: clean } : { buyPrice: clean })
                                                                     });
                                                                 }}
                                                                 title="Aktueller Marktkurs · Klick übernimmt diesen Kurs ins Eingabefeld"
                                                                 className="calc-live-price-box w-full sm:w-auto px-3 sm:px-4 py-1 sm:py-1.5 rounded-xl bg-background/85 border border-border/80 hover:border-primary/60 shadow-2xs flex flex-col items-center justify-center text-center transition-colors cursor-pointer shrink-0 justify-self-center"
                                                             >
                                                                 <span className="text-xs uppercase tracking-wider font-semibold text-muted-foreground leading-none">
                                                                     Aktueller Kurs
                                                                 </span>
                                                                 <span className="calc-live-price-val text-lg sm:text-2xl font-black font-mono tabular-nums text-foreground leading-tight mt-0.5 whitespace-nowrap">
                                                                     {liveNorm.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {liveCurr}
                                                                 </span>
                                                                 {(dayPct !== null || depotPct !== null) && (
                                                                     <div className="flex items-center justify-center gap-1.5 text-xs font-mono font-semibold tabular-nums leading-none mt-1 whitespace-nowrap">
                                                                         {dayPct !== null && (
                                                                             <span className={dayPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                                                                                 {dayPct >= 0 ? '+' : ''}{dayPct.toFixed(2)} %
                                                                             </span>
                                                                         )}
                                                                         {dayPct !== null && depotPct !== null && (
                                                                             <span className="text-muted-foreground/60">·</span>
                                                                         )}
                                                                         {depotPct !== null && (
                                                                             <span className={depotPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                                                                                 Depot {depotPct >= 0 ? '+' : ''}{depotPct.toFixed(1)} %
                                                                             </span>
                                                                         )}
                                                                     </div>
                                                                 )}
                                                             </button>
                                                         );
                                                     })()}

                                                     <div className="absolute top-2.5 right-2.5 sm:static flex items-center justify-end gap-2 min-w-0">
                                                         <button
                                                             onClick={() => updateSimulatorState({ selectedStockId: '' })}
                                                             className="text-muted-foreground hover:text-foreground p-1 shrink-0 cursor-pointer"
                                                             title="Auswahl entfernen"
                                                         >
                                                             <X className="size-5" />
                                                         </button>
                                                     </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                ) : (
                                    <div className="space-y-4 pt-2 animate-in fade-in slide-in-from-right-2">
                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="col-span-2">
                                                <label className="text-sm font-medium mb-2 block">Typ</label>
                                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                                    <label className={cn(
                                                        "flex items-center gap-2 p-3 rounded-lg border cursor-pointer transition-colors",
                                                        simulatorState.simType === 'stock' ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-slate-300 dark:border-slate-700/80 hover:bg-muted/50"
                                                    )}>
                                                        <input
                                                            type="radio"
                                                            name="type"
                                                            className="sr-only"
                                                            checked={simulatorState.simType === 'stock'}
                                                            onChange={() => {
                                                                const nextBroker = isCryptoBrokerName(simBroker) ? '' : (simBroker || '');
                                                                const presetFees = applyBrokerFeePreset(nextBroker, fees, {
                                                                    isCrypto: false,
                                                                    defaultStampDuty: defaultStampForCurrent
                                                                });
                                                                updateSimulatorState({
                                                                    simType: 'stock',
                                                                    simBroker: nextBroker,
                                                                    fees: presetFees || getRestoredBankFees(fees, defaultStampForCurrent)
                                                                });
                                                            }}
                                                        />
                                                        <BarChart3 className={cn("size-4 shrink-0", simulatorState.simType === 'stock' ? "text-primary" : "text-muted-foreground")} />
                                                        <span className="font-medium text-sm whitespace-nowrap">Aktie</span>
                                                    </label>
                                                    <label className={cn(
                                                        "flex items-center gap-2 p-3 rounded-lg border cursor-pointer transition-colors",
                                                        simulatorState.simType === 'etf' ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-slate-300 dark:border-slate-700/80 hover:bg-muted/50"
                                                    )}>
                                                        <input
                                                            type="radio"
                                                            name="type"
                                                            className="sr-only"
                                                            checked={simulatorState.simType === 'etf'}
                                                            onChange={() => {
                                                                const nextBroker = isCryptoBrokerName(simBroker) ? '' : (simBroker || '');
                                                                const presetFees = applyBrokerFeePreset(nextBroker, fees, {
                                                                    isCrypto: false,
                                                                    defaultStampDuty: defaultStampForCurrent
                                                                });
                                                                updateSimulatorState({
                                                                    simType: 'etf',
                                                                    simBroker: nextBroker,
                                                                    fees: presetFees || getRestoredBankFees(fees, defaultStampForCurrent)
                                                                });
                                                            }}
                                                        />
                                                        <PieChart className={cn("size-4 shrink-0", simulatorState.simType === 'etf' ? "text-primary" : "text-muted-foreground")} />
                                                        <span className="font-medium text-sm whitespace-nowrap">ETF</span>
                                                    </label>
                                                    <label className={cn(
                                                        "flex items-center gap-2 p-3 rounded-lg border cursor-pointer transition-colors",
                                                        simulatorState.simType === 'metal' ? "border-yellow-500 bg-yellow-500/10 ring-1 ring-yellow-500" : "border-slate-300 dark:border-slate-700/80 hover:bg-muted/50"
                                                    )}>
                                                        <input
                                                            type="radio"
                                                            name="type"
                                                            className="sr-only"
                                                            checked={simulatorState.simType === 'metal'}
                                                            onChange={() => {
                                                                const nextBroker = isCryptoBrokerName(simBroker) ? '' : (simBroker || '');
                                                                const presetFees = applyBrokerFeePreset(nextBroker, fees, {
                                                                    isCrypto: false,
                                                                    defaultStampDuty: defaultStampForCurrent
                                                                });
                                                                updateSimulatorState({
                                                                    simType: 'metal',
                                                                    simSector: simulatorState.simSector || 'Edelmetalle',
                                                                    dividend: 0,
                                                                    simFrequency: undefined,
                                                                    simDistributionPolicy: 'accumulating',
                                                                    simBroker: nextBroker,
                                                                    fees: presetFees || getRestoredBankFees(fees, defaultStampForCurrent)
                                                                });
                                                            }}
                                                        />
                                                        <Gem className={cn("size-4 shrink-0", simulatorState.simType === 'metal' ? "text-yellow-500" : "text-muted-foreground")} />
                                                        <span className="font-medium text-sm whitespace-nowrap">Gold / Silber</span>
                                                    </label>
                                                    <label className={cn(
                                                        "flex items-center gap-2 p-3 rounded-lg border cursor-pointer transition-colors",
                                                        simulatorState.simType === 'crypto' ? "border-amber-500 bg-amber-500/10 ring-1 ring-amber-500" : "border-slate-300 dark:border-slate-700/80 hover:bg-muted/50"
                                                    )}>
                                                        <input
                                                            type="radio"
                                                            name="type"
                                                            className="sr-only"
                                                            checked={simulatorState.simType === 'crypto'}
                                                            onChange={() => {
                                                                saveBankFeesIfNonCrypto(fees);
                                                                const adjustedShares = price >= 1000 && shares >= 1
                                                                    ? parseFloat((1000 / price).toFixed(6))
                                                                    : shares;
                                                                const nextCryptoBroker = isCryptoBrokerName(simBroker) ? (simBroker || 'Kraken') : 'Kraken';
                                                                const cryptoPresetFees = applyBrokerFeePreset(nextCryptoBroker, fees, {
                                                                    isCrypto: true,
                                                                    defaultStampDuty: 0
                                                                });
                                                                updateSimulatorState({
                                                                    simType: 'crypto',
                                                                    simSector: 'Krypto',
                                                                    dividend: 0,
                                                                    simFrequency: undefined,
                                                                    simBroker: nextCryptoBroker,
                                                                    shares: adjustedShares,
                                                                    fees: cryptoPresetFees || { ...fees, courtagePercent: 0.25, courtageMin: 0, stampDutyPercent: 0, exchangeFee: 0, fxMarkupPercent: 0 }
                                                                });
                                                            }}
                                                        />
                                                        <Coins className={cn("size-4 shrink-0", simulatorState.simType === 'crypto' ? "text-amber-500" : "text-muted-foreground")} />
                                                        <span className="font-medium text-sm whitespace-nowrap">Krypto</span>
                                                    </label>
                                                </div>
                                                {simulatorState.simType === 'metal' && (
                                                    <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
                                                        <span className="text-xs font-semibold text-muted-foreground mr-1">Schnellwahl:</span>
                                                        {PRECIOUS_METAL_QUICK_PRESETS.map((preset) => {
                                                            const isActive = (simSymbol || '').trim().toUpperCase() === preset.symbol.toUpperCase();
                                                            return (
                                                                <button
                                                                    key={preset.symbol}
                                                                    type="button"
                                                                    onClick={() => handleSelectMetalPreset(preset)}
                                                                    className={cn(
                                                                        "h-7 px-2.5 py-0 inline-flex items-center justify-center rounded-lg border text-xs font-semibold leading-normal transition-colors cursor-pointer whitespace-nowrap",
                                                                        isActive
                                                                            ? "bg-yellow-500/20 text-yellow-700 dark:text-yellow-300 border-yellow-500/60"
                                                                            : "bg-white hover:bg-slate-50 border-slate-300 dark:bg-slate-900/80 dark:hover:bg-slate-800 dark:border-slate-700/80 text-foreground"
                                                                    )}
                                                                >
                                                                    {preset.label}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                                {simulatorState.simType === 'crypto' && (
                                                    <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
                                                        <span className="text-xs font-semibold text-muted-foreground mr-1">Schnellwahl:</span>
                                                        {CRYPTO_QUICK_PRESETS.map((preset) => {
                                                            const isActive = (simSymbol || '').trim().toUpperCase() === preset.symbol.toUpperCase();
                                                            return (
                                                                <button
                                                                    key={preset.symbol}
                                                                    type="button"
                                                                    onClick={() => handleSelectCryptoPreset(preset)}
                                                                    className={cn(
                                                                        "h-7 px-2.5 py-0 inline-flex items-center justify-center rounded-lg border text-xs font-semibold leading-normal transition-colors cursor-pointer whitespace-nowrap",
                                                                        isActive
                                                                            ? "bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/60"
                                                                            : "bg-white hover:bg-slate-50 border-slate-300 dark:bg-slate-900/80 dark:hover:bg-slate-800 dark:border-slate-700/80 text-foreground"
                                                                    )}
                                                                >
                                                                    {preset.label}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </div>

                                            <div className="space-y-2">
                                                <label className="text-sm font-medium">
                                                    {simulatorState.simType === 'etf'
                                                        ? 'ETF Name'
                                                        : simulatorState.simType === 'metal'
                                                            ? 'Gold / Silber Name'
                                                            : simulatorState.simType === 'crypto'
                                                                ? 'Krypto Name'
                                                                : 'Aktien Name'}
                                                </label>
                                                <input required
                                                    type="text"
                                                    id="calc_stock_name_input_v2"
                                                    autoComplete="off"
                                                    readOnly={isNameReadOnly}
                                                    onFocus={() => setIsNameReadOnly(false)}
                                                    data-lpignore="true"
                                                    data-1p-ignore="true"
                                                    data-form-type="other"
                                                    name="calc_stock_name_field_v2"
                                                    placeholder={
                                                        simulatorState.simType === 'metal'
                                                            ? 'z.B. Swisscanto Gold ETF oder Silber Spot'
                                                            : simulatorState.simType === 'crypto'
                                                                ? 'z.B. Bitcoin CHF oder Ethereum CHF'
                                                                : 'z.B. Nestlé S.A.'
                                                    }
                                                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700/80 rounded-md bg-background text-foreground"
                                                    value={simName} onChange={e => updateSimulatorState({ simName: e.target.value })} />
                                            </div>
                                            <div className="space-y-2">
                                                <div className="flex justify-between items-center">
                                                    <label className="text-sm font-medium">Symbol</label>
                                                    {(simSymbol || simName) && (
                                                        <button
                                                            type="button"
                                                            onClick={handleLoadStockData}
                                                            disabled={isLoadingStockData}
                                                            className="text-xs flex items-center gap-1.5 text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400 dark:hover:bg-blue-900/50 px-2 py-0.5 rounded transition-all font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
                                                            title="Daten laden"
                                                        >
                                                            <RefreshCw className={cn("size-3", isLoadingStockData && "animate-spin")} />
                                                            <span>{isLoadingStockData ? 'Lade Daten...' : 'Kurs & Daten laden'}</span>
                                                        </button>
                                                    )}
                                                </div>
                                                <input
                                                    required
                                                    placeholder={
                                                        simulatorState.simType === 'metal'
                                                            ? 'z.B. ZGLD.SW, ZSIL.SW, GC=F, SI=F'
                                                            : simulatorState.simType === 'crypto'
                                                                ? 'z.B. BTC-CHF, ETH-CHF, SOL-CHF'
                                                                : 'z.B. NESN.SW oder VHYL.AS'
                                                    }
                                                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700/80 rounded-md uppercase bg-background text-foreground font-mono"
                                                    value={simSymbol}
                                                    onChange={e => updateSimulatorState({ simSymbol: e.target.value.toUpperCase() })}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') {
                                                            e.preventDefault();
                                                            handleLoadStockData();
                                                        }
                                                    }}
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <label className="text-sm font-medium">Sektor · optional</label>
                                                <input
                                                    placeholder={
                                                        simulatorState.simType === 'metal'
                                                            ? 'z.B. Edelmetalle'
                                                            : simulatorState.simType === 'crypto'
                                                                ? 'z.B. Krypto'
                                                                : 'z.B. Konsumgüter'
                                                    }
                                                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700/80 rounded-md bg-background text-foreground"
                                                    value={simulatorState.simSector} onChange={e => updateSimulatorState({ simSector: e.target.value })} aria-label="Sektor" />
                                            </div>
                                            <div className="space-y-2">
                                                <label className="text-sm font-medium">Währung</label>
                                                <select className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700/80 rounded-md bg-background text-foreground"
                                                    value={simCurrency} onChange={e => updateSimulatorState({ simCurrency: e.target.value })} aria-label="Währung">
                                                    <option value="USD">USD</option>
                                                    <option value="CHF">CHF</option>
                                                    <option value="EUR">EUR</option>
                                                    <option value="GBP">GBP · Pfund</option>
                                                    {simCurrency && !['USD', 'CHF', 'EUR', 'GBP'].includes(simCurrency) && (
                                                        <option value={simCurrency}>{simCurrency}</option>
                                                    )}
                                                </select>
                                            </div>
                                            <div className="space-y-2">
                                                <label className="text-sm font-medium">Valor · optional</label>
                                                <input placeholder="z.B. 3886335" className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700/80 rounded-md bg-background text-foreground"
                                                    value={simulatorState.simValor} onChange={e => updateSimulatorState({ simValor: e.target.value })} aria-label="Valor" />
                                            </div>
                                            <div className="space-y-2">
                                                <label className="text-sm font-medium">ISIN · optional</label>
                                                <input
                                                    placeholder="z.B. CH00..."
                                                    className="w-full px-3 py-2 border rounded-md bg-background text-foreground"
                                                    value={simIsin}
                                                    onChange={e => updateSimulatorState({ simIsin: e.target.value })}
                                                    onKeyDown={async (e) => {
                                                        if (e.key === 'Enter' && simIsin.length > 5) {
                                                            const results = await searchStocks(simIsin);
                                                            if (results && results.length > 0) {
                                                                const best = results[0];

                                                                // 1. Basic Info from Search
                                                                updateSimulatorState({
                                                                    simName: best.longname || best.shortname || best.symbol,
                                                                    simSymbol: best.symbol,
                                                                    simType: best.typeDisp === 'ETF' || best.quoteType === 'ETF' ? 'etf' : 'stock'
                                                                });

                                                                // 2. Fetch Details (Price & Currency)
                                                                // We reuse the exact logic from "Kurs laden" button
                                                                // The file has fetchStockHistory imported. 
                                                                // Let's use fetchStockHistory like the button does.

                                                                try {
                                                                    const res = await fetchStockHistory(best.symbol, '1D');
                                                                    if (res.data && res.data.length > 0) {
                                                                        let val = res.data[res.data.length - 1].value;
                                                                        const curr = res.currency || 'CHF'; // API often returns currency in meta

                                                                        // GBp check
                                                                        if (curr === 'GBp') {
                                                                            const isLSE = best.symbol.toUpperCase().endsWith('.L') || (simIsin && simIsin.startsWith('GB'));
                                                                            if (isLSE && val > 50) val /= 100;
                                                                            updateSimulatorState({ simCurrency: 'GBP', price: val });
                                                                        } else {
                                                                            updateSimulatorState({ simCurrency: curr, price: val });
                                                                        }
                                                                    }
                                                                } catch (err) {
                                                                    console.error("Auto-fetch price failed", err);
                                                                }
                                                            }
                                                        }
                                                    }}
                                                    aria-label="ISIN"
                                                />
                                            </div>
                                            <div className="space-y-2 col-start-2">
                                                <div className="flex justify-between items-center">
                                                    <label className="text-sm font-medium whitespace-nowrap overflow-hidden text-ellipsis">
                                                        Aktueller Kurs {simCurrency ? (simCurrency === 'GBp' ? 'GBP' : simCurrency) : ''}
                                                    </label>
                                                    {(simSymbol || simName) && (
                                                        <button
                                                            type="button"
                                                            onClick={handleLoadStockData}
                                                            disabled={isLoadingStockData}
                                                            className="text-xs flex items-center gap-1 text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/20 dark:text-blue-400 px-2 py-0.5 rounded transition-colors disabled:opacity-50 cursor-pointer"
                                                        >
                                                            <RefreshCw className={cn("size-3", isLoadingStockData && "animate-spin")} /> {isLoadingStockData ? 'Lade...' : 'Kurs laden'}
                                                        </button>
                                                    )}
                                                </div>
                                                <input required type="number" step="0.01" placeholder="z.B. 98.50" className="w-full px-3 py-2 border rounded-md bg-background text-foreground"
                                                    value={simCurrency === 'GBP' ? parseFloat(price.toFixed(4)) : parseFloat(price.toFixed(2))}
                                                    onChange={e => updateSimulatorState({ price: parseFloat(e.target.value) || 0 })} aria-label="Kaufpreis" />
                                                {(simSymbol || simName) && (
                                                    <div className="space-y-1.5 pt-1">
                                                        <button
                                                            type="button"
                                                            onClick={handleLoadFairValue}
                                                            disabled={isLoadingFv}
                                                            className="w-full text-xs flex items-center justify-center gap-1.5 text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/20 dark:text-blue-400 px-2 py-1.5 rounded-md transition-colors font-semibold disabled:opacity-50"
                                                            title="Fairen Wert (Sicherheit A) berechnen"
                                                        >
                                                            <BarChart3 className={cn("size-3.5", isLoadingFv && "animate-pulse")} />
                                                            {isLoadingFv ? 'Berechne...' : 'Fairer Wert (Sicherheit A)'}
                                                        </button>
                                                        {fvPreview && fvPreview.symbol === (simSymbol || '').trim().toUpperCase() && (
                                                            <div className="text-xs rounded-md border border-blue-500/30 bg-blue-500/10 px-2 py-1.5 space-y-0.5">
                                                                <div className="flex justify-between"><span className="text-muted-foreground">Fairer Wert</span><span className="font-mono font-semibold">{fvPreview.fairValue.toFixed(2)} {simCurrency === 'GBp' ? 'GBP' : simCurrency}</span></div>
                                                                <div className="flex justify-between"><span className="text-muted-foreground">Kaufpreis (MoS {fvPreview.mos} %)</span><span className="font-mono font-semibold text-blue-500">{fvPreview.buyPrice.toFixed(2)} {simCurrency === 'GBp' ? 'GBP' : simCurrency}</span></div>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {/* Position Info & Kauflimit */}
                                {(() => {
                                    const currentPos = positions.find(p => p.stockId === selectedStockId);
                                    const stock = stocks.find(s => s.id === selectedStockId);
                                    if (!currentPos && !stock) return null;

                                    // Fix GBp display: If stock is GBp, buyPriceAvg is key.
                                    let displayCurrency: string = stock?.currency || 'CHF';
                                    let displayAvgPrice = currentPos ? currentPos.buyPriceAvg : 0;

                                    if (displayCurrency === 'GBp') {
                                        displayCurrency = 'GBP';
                                        if (currentPos) displayAvgPrice = currentPos.buyPriceAvg / 100;
                                    }

                                    const fvCenterNorm = selectedRadarItem && selectedRadarItem.fairValue > 0
                                        ? (stock?.currency === 'GBp' ? selectedRadarItem.fairValue / 100 : selectedRadarItem.fairValue)
                                        : 0;
                                    const centerCurr = simCurrency === 'GBp' ? 'GBP' : (simCurrency || 'CHF');

                                    return (
                                        <div className="calc-stats-strip grid grid-cols-3 items-start p-2 sm:p-4 bg-muted/30 rounded-lg border border-border/50 mb-3 sm:mb-6 gap-1.5 sm:gap-2">
                                            {/* Shares */}
                                            <div className="flex flex-col items-center gap-0.5 sm:gap-1 text-center min-w-0">
                                                <span className="text-xs text-muted-foreground uppercase tracking-wide font-semibold">Bestand</span>
                                                <span className="calc-stats-val text-sm sm:text-xl font-bold sm:font-medium tabular-nums whitespace-nowrap">{currentPos ? `${currentPos.shares} Stk.` : '0 Stk.'}</span>
                                            </div>

                                            {/* Avg Entry Price (exact center aligned directly below Aktueller Kurs!) */}
                                            <div className="flex flex-col items-center gap-0.5 sm:gap-1 text-center border-x border-border/50 px-1.5 sm:px-2 min-w-0">
                                                <span className="text-xs text-muted-foreground uppercase tracking-wide font-semibold whitespace-nowrap">
                                                    {currentPos ? 'Ø Einstieg' : fvCenterNorm > 0 ? 'Fairer Wert' : 'Ø Einstieg'}
                                                </span>
                                                {currentPos ? (
                                                    <div className="flex items-center gap-1.5 group cursor-pointer"
                                                        onClick={() => {
                                                            setEditPriceVal(currentPos.buyPriceAvg.toString());
                                                            setIsEditingPrice(true);
                                                        }}
                                                    >
                                                        {isEditingPrice ? (
                                                            <div className="flex items-center gap-1 animate-in fade-in zoom-in-95 duration-200">
                                                                <input
                                                                    type="number"
                                                                    step="0.01"
                                                                    className="w-20 sm:w-24 px-2 py-0.5 text-center border rounded bg-background text-foreground text-sm sm:text-lg font-bold focus:ring-1 focus:ring-primary no-spinner"
                                                                    value={editPriceVal}
                                                                    onChange={(e) => setEditPriceVal(e.target.value)}
                                                                    onFocus={(e) => e.target.select()}
                                                                    autoFocus
                                                                    onKeyDown={(e) => {
                                                                        if (e.key === 'Enter') {
                                                                            if (editPriceVal && !isNaN(Number(editPriceVal))) {
                                                                                updatePosition(currentPos.id, { buyPriceAvg: Number(editPriceVal) });
                                                                                setIsEditingPrice(false);
                                                                            }
                                                                        } else if (e.key === 'Escape') {
                                                                            setIsEditingPrice(false);
                                                                        }
                                                                    }}
                                                                />
                                                                <button
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        if (editPriceVal && !isNaN(Number(editPriceVal))) {
                                                                            updatePosition(currentPos.id, { buyPriceAvg: Number(editPriceVal) });
                                                                            setIsEditingPrice(false);
                                                                        }
                                                                    }}
                                                                    className="p-1 hover:bg-green-500/20 text-green-600 rounded"
                                                                >
                                                                    <Check size={16} />
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <span className="calc-stats-val text-sm sm:text-xl font-bold tabular-nums whitespace-nowrap group-hover:text-primary transition-colors flex items-center gap-1.5">
                                                                {displayAvgPrice.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {centerCurr}
                                                                <Pencil size={12} className="hidden sm:inline opacity-0 group-hover:opacity-50 text-muted-foreground" />
                                                            </span>
                                                        )}
                                                    </div>
                                                ) : fvCenterNorm > 0 ? (
                                                    <span className="calc-stats-val text-sm sm:text-xl font-bold tabular-nums whitespace-nowrap">
                                                        {fvCenterNorm.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {centerCurr}
                                                    </span>
                                                ) : (
                                                    <span className="calc-stats-val text-sm sm:text-xl font-bold text-muted-foreground">—</span>
                                                )}
                                            </div>

                                            {/* Total Value or Status */}
                                            <div className="flex flex-col items-center gap-0.5 sm:gap-1 text-center min-w-0">
                                                <span className="text-xs text-muted-foreground uppercase tracking-wide font-semibold">{currentPos ? 'Gesamtwert' : 'Status'}</span>
                                                <span className="calc-stats-val text-xs sm:text-xl font-semibold sm:font-medium tabular-nums leading-tight">
                                                    {currentPos
                                                        ? `${(displayAvgPrice * currentPos.shares).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${centerCurr}`
                                                        : (stock?.targetPrice ? (
                                                            <>
                                                                <span className="sm:hidden calc-compact-only">Watchlist · Limit</span>
                                                                <span className="hidden sm:inline calc-wide-only">Auf Watchlist mit Limit</span>
                                                            </>
                                                        ) : 'Beobachtet')}
                                                </span>
                                            </div>
                                        </div>

                                    );
                                })()}
                                {/* Transaction details below selector always visible */}

                                {/* Kauf-/Verkaufslimit, M-Direktspeichern, Fairer Wert & Kursdaten (alle exakt h-8) */}
                                {(() => {
                                    const stock = stocks.find(s => s.id === selectedStockId);
                                    if (!stock?.symbol && !stock?.targetPrice && !stock?.sellLimit) return null;
                                    const limitCurr = (stock?.currency === 'GBp' || stock?.currency === 'GBP') ? 'GBP' : (stock?.currency || 'CHF');
                                    const limits = getStockLimits(stock, rates);
                                    const activeLimitVal = mode === 'sell' ? stock?.sellLimit : stock?.targetPrice;

                                    const isGbpLimit = stock?.currency === 'GBp' || stock?.currency === 'GBP';
                                    const matchesLimitVal = (a: number, b: number | null | undefined) => {
                                        if (!b || b <= 0) return false;
                                        if (Math.abs(a - b) < 0.02) return true;
                                        if (isGbpLimit && (Math.abs(a - b / 100) < 0.001 || Math.abs(a * 100 - b) < 0.1)) return true;
                                        return false;
                                    };
                                    const liveMarketVal = stock?.currentPrice || (stock as any)?.price || 0;
                                    const isUnsavedCustomPrice =
                                        price > 0 &&
                                        !matchesLimitVal(price, liveMarketVal) &&
                                        (mode === 'sell'
                                            ? !matchesLimitVal(price, limits.sellA) &&
                                              !matchesLimitVal(price, limits.sellB) &&
                                              !matchesLimitVal(price, limits.sellC) &&
                                              !matchesLimitVal(price, limits.savedManualSellLimit) &&
                                              !matchesLimitVal(price, limits.sellLimit)
                                            : !matchesLimitVal(price, limits.limitA) &&
                                              !matchesLimitVal(price, limits.limitB) &&
                                              !matchesLimitVal(price, limits.limitC) &&
                                              !matchesLimitVal(price, limits.savedManualLimit) &&
                                              !matchesLimitVal(price, limits.targetPrice));

                                    const handleApplyBuyLimitPreset = (
                                        val: number,
                                        type: 'conservative' | 'quality' | 'risk' | 'manual' | 'fairValue'
                                    ) => {
                                        if (!stock || !(val > 0)) return;
                                        const cleanVal = parseFloat(val.toFixed(2));
                                        updateSimulatorState({ price: cleanVal, buyPrice: cleanVal });

                                        const preserveManual = type === 'manual' ? cleanVal : limits.savedManualLimit;
                                        const existingParams = stock.fairValueParams || {};
                                        const matchedPresetParams =
                                            type === 'conservative'
                                                ? limits.paramsA
                                                : type === 'quality'
                                                    ? limits.paramsB
                                                    : type === 'risk'
                                                        ? limits.paramsC
                                                        : null;
                                        const matchedFv =
                                            type === 'conservative'
                                                ? limits.fvA
                                                : type === 'quality'
                                                    ? limits.fvB
                                                    : type === 'risk'
                                                        ? limits.fvC
                                                        : null;

                                        // Only sync DCF profile parameters when switching A/B/C auto presets (never overwrite Sell Limit fields!)
                                        const nextFairValueParams: any = {
                                            ...existingParams,
                                            ...(matchedPresetParams && !existingParams.isCustom
                                                ? {
                                                    eps: matchedPresetParams.eps,
                                                    growthRate: matchedPresetParams.growthRate,
                                                    pe: matchedPresetParams.pe,
                                                    dividendYield: matchedPresetParams.dividendYield,
                                                    discountRate: matchedPresetParams.discountRate,
                                                    mos: matchedPresetParams.mos,
                                                    isCustom: false,
                                                    valuationMode: type
                                                }
                                                : type === 'manual'
                                                    ? {}
                                                    : type !== 'fairValue'
                                                        ? { valuationMode: type }
                                                        : {}),
                                            ...(preserveManual ? { manualTargetPrice: preserveManual } : {})
                                        };

                                        updateStock(stock.id, {
                                            targetPrice: cleanVal,
                                            targetPriceType: type,
                                            ...(matchedFv && !existingParams.isCustom ? { fairValue: matchedFv } : {}),
                                            fairValueParams: nextFairValueParams
                                        });
                                        try {
                                            const symKey = (stock.symbol || '').toUpperCase();
                                            if (symKey) {
                                                const raw = localStorage.getItem('fair_value_params_map');
                                                const map = raw ? JSON.parse(raw) : {};
                                                map[symKey] = {
                                                    ...map[symKey],
                                                    ...nextFairValueParams,
                                                    targetPrice: cleanVal,
                                                    targetPriceType: type,
                                                    ...(matchedFv && !existingParams.isCustom ? { fairValue: matchedFv } : {})
                                                };
                                                localStorage.setItem('fair_value_params_map', JSON.stringify(map));
                                            }
                                        } catch {
                                            // ignore
                                        }
                                    };

                                    const handleApplySellLimitPreset = (
                                        val: number,
                                        type: 'conservative' | 'quality' | 'risk' | 'manual'
                                    ) => {
                                        if (!stock || !(val > 0)) return;
                                        const cleanVal = parseFloat(val.toFixed(2));
                                        updateSimulatorState({ price: cleanVal, sellPrice: cleanVal });

                                        const preserveManualSell = type === 'manual' ? cleanVal : limits.savedManualSellLimit;
                                        updateStock(stock.id, {
                                            sellLimit: cleanVal,
                                            sellLimitType: type,
                                            fairValueParams: {
                                                ...(stock.fairValueParams || {}),
                                                ...(preserveManualSell ? { manualSellLimit: preserveManualSell } : {}),
                                                sellLimitType: type
                                            }
                                        });
                                        try {
                                            const symKey = (stock.symbol || '').toUpperCase();
                                            if (symKey) {
                                                const raw = localStorage.getItem('fair_value_params_map');
                                                const map = raw ? JSON.parse(raw) : {};
                                                map[symKey] = {
                                                    ...map[symKey],
                                                    sellLimit: cleanVal,
                                                    sellLimitType: type,
                                                    ...(preserveManualSell ? { manualSellLimit: preserveManualSell } : {})
                                                };
                                                localStorage.setItem('fair_value_params_map', JSON.stringify(map));
                                            }
                                        } catch {
                                            // ignore
                                        }
                                    };

                                    const handleSaveManualFromPrice = () => {
                                        if (!stock || !(price > 0)) return;
                                        const nextVal = parseFloat(price.toFixed(2));
                                        if (mode === 'sell') {
                                            updateStock(stock.id, {
                                                sellLimit: nextVal,
                                                sellLimitType: 'manual',
                                                fairValueParams: {
                                                    ...(stock.fairValueParams || {}),
                                                    manualSellLimit: nextVal,
                                                    sellLimitType: 'manual'
                                                }
                                            });
                                            updateSimulatorState({ price: nextVal, sellPrice: nextVal });
                                        } else {
                                            updateStock(stock.id, {
                                                targetPrice: nextVal,
                                                targetPriceType: 'manual',
                                                fairValueParams: {
                                                    ...(stock.fairValueParams || {}),
                                                    manualTargetPrice: nextVal
                                                }
                                            });
                                            updateSimulatorState({ price: nextVal, buyPrice: nextVal });
                                        }
                                        try {
                                            const symKey = (stock.symbol || '').toUpperCase();
                                            if (symKey) {
                                                const raw = localStorage.getItem('fair_value_params_map');
                                                const map = raw ? JSON.parse(raw) : {};
                                                map[symKey] = {
                                                    ...map[symKey],
                                                    ...(mode === 'sell'
                                                        ? {
                                                            sellLimit: nextVal,
                                                            sellLimitType: 'manual',
                                                            manualSellLimit: nextVal
                                                        }
                                                        : {
                                                            targetPrice: nextVal,
                                                            targetPriceType: 'manual',
                                                            manualTargetPrice: nextVal
                                                        })
                                                };
                                                localStorage.setItem('fair_value_params_map', JSON.stringify(map));
                                            }
                                        } catch {
                                            // ignore
                                        }
                                        setQuickLimitSavedFeedback(true);
                                        setTimeout(() => setQuickLimitSavedFeedback(false), 2000);
                                    };

                                    return (
                                        <div className="calc-limits-bar flex items-center justify-center gap-2 -mt-1 sm:-mt-2 mb-2.5 sm:mb-3 flex-wrap">
                                            {mode === 'sell' ? (
                                                <>
                                                    {/* Direkte 1-Klick-Auswahl: Verkaufslimit A / B / C / zuvor manuell (M) */}
                                                    {limits.sellA !== null && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleApplySellLimitPreset(limits.sellA!, 'conservative')}
                                                            className={cn(
                                                                "h-8 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-all cursor-pointer active:scale-95 whitespace-nowrap",
                                                                limits.activeSellType === 'sellA'
                                                                    ? "bg-blue-600 text-white border-blue-500 shadow-xs"
                                                                    : "text-blue-400 bg-blue-500/10 hover:bg-blue-500/20 border-blue-500/35"
                                                            )}
                                                            title={`Verkaufslimit Sicherheit A übernehmen & aktivieren: ${limits.sellA.toFixed(2)} ${limitCurr}`}
                                                        >
                                                            <span className="font-bold">A</span>
                                                            <span className="font-mono tabular-nums">{limits.sellA.toFixed(2)}</span>
                                                        </button>
                                                    )}
                                                    {limits.sellB !== null && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleApplySellLimitPreset(limits.sellB!, 'quality')}
                                                            className={cn(
                                                                "h-8 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-all cursor-pointer active:scale-95 whitespace-nowrap",
                                                                limits.activeSellType === 'sellB'
                                                                    ? "bg-purple-600 text-white border-purple-500 shadow-xs"
                                                                    : "text-purple-400 bg-purple-500/10 hover:bg-purple-500/20 border-purple-500/35"
                                                            )}
                                                            title={`Verkaufslimit Qualität B übernehmen & aktivieren: ${limits.sellB.toFixed(2)} ${limitCurr}`}
                                                        >
                                                            <span className="font-bold">B</span>
                                                            <span className="font-mono tabular-nums">{limits.sellB.toFixed(2)}</span>
                                                        </button>
                                                    )}
                                                    {limits.sellC !== null && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleApplySellLimitPreset(limits.sellC!, 'risk')}
                                                            className={cn(
                                                                "h-8 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-all cursor-pointer active:scale-95 whitespace-nowrap",
                                                                limits.activeSellType === 'sellC'
                                                                    ? "bg-amber-600 text-white border-amber-500 shadow-xs"
                                                                    : "text-amber-400 bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/35"
                                                            )}
                                                            title={`Verkaufslimit Risiko C übernehmen & aktivieren: ${limits.sellC.toFixed(2)} ${limitCurr}`}
                                                        >
                                                            <span className="font-bold">C</span>
                                                            <span className="font-mono tabular-nums">{limits.sellC.toFixed(2)}</span>
                                                        </button>
                                                    )}
                                                    {limits.savedManualSellLimit !== null && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleApplySellLimitPreset(limits.savedManualSellLimit!, 'manual')}
                                                            className={cn(
                                                                "h-8 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-all cursor-pointer active:scale-95 whitespace-nowrap",
                                                                limits.activeSellType === 'manual'
                                                                    ? "bg-pink-600 text-white border-pink-500 shadow-xs"
                                                                    : "text-pink-400 bg-pink-500/10 hover:bg-pink-500/20 border-pink-500/35"
                                                            )}
                                                            title={`Zuvor manuell gesetztes Verkaufslimit übernehmen: ${limits.savedManualSellLimit.toFixed(2)} ${limitCurr}`}
                                                        >
                                                            <span className="font-bold">M</span>
                                                            <span className="font-mono tabular-nums">{limits.savedManualSellLimit.toFixed(2)}</span>
                                                        </button>
                                                    )}
                                                </>
                                            ) : (
                                                <>
                                                    {/* Direkte 1-Klick-Auswahl: Kauflimit A / B / C / zuvor manuell (M) / Fairer Wert (FW) */}
                                                    {limits.limitA !== null && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleApplyBuyLimitPreset(limits.limitA!, 'conservative')}
                                                            className={cn(
                                                                "h-8 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-all cursor-pointer active:scale-95 whitespace-nowrap",
                                                                limits.activeType === 'limitA'
                                                                    ? "bg-blue-600 text-white border-blue-500 shadow-xs"
                                                                    : "text-blue-400 bg-blue-500/10 hover:bg-blue-500/20 border-blue-500/35"
                                                            )}
                                                            title={`Kauflimit Sicherheit A übernehmen & aktivieren: ${limits.limitA.toFixed(2)} ${limitCurr}`}
                                                        >
                                                            <span className="font-bold">A</span>
                                                            <span className="font-mono tabular-nums">{limits.limitA.toFixed(2)}</span>
                                                        </button>
                                                    )}
                                                    {limits.limitB !== null && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleApplyBuyLimitPreset(limits.limitB!, 'quality')}
                                                            className={cn(
                                                                "h-8 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-all cursor-pointer active:scale-95 whitespace-nowrap",
                                                                limits.activeType === 'limitB'
                                                                    ? "bg-purple-600 text-white border-purple-500 shadow-xs"
                                                                    : "text-purple-400 bg-purple-500/10 hover:bg-purple-500/20 border-purple-500/35"
                                                            )}
                                                            title={`Kauflimit Qualität B übernehmen & aktivieren: ${limits.limitB.toFixed(2)} ${limitCurr}`}
                                                        >
                                                            <span className="font-bold">B</span>
                                                            <span className="font-mono tabular-nums">{limits.limitB.toFixed(2)}</span>
                                                        </button>
                                                    )}
                                                    {limits.limitC !== null && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleApplyBuyLimitPreset(limits.limitC!, 'risk')}
                                                            className={cn(
                                                                "h-8 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-all cursor-pointer active:scale-95 whitespace-nowrap",
                                                                limits.activeType === 'limitC'
                                                                    ? "bg-amber-600 text-white border-amber-500 shadow-xs"
                                                                    : "text-amber-400 bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/35"
                                                            )}
                                                            title={`Kauflimit Risiko C übernehmen & aktivieren: ${limits.limitC.toFixed(2)} ${limitCurr}`}
                                                        >
                                                            <span className="font-bold">C</span>
                                                            <span className="font-mono tabular-nums">{limits.limitC.toFixed(2)}</span>
                                                        </button>
                                                    )}
                                                    {limits.savedManualLimit !== null && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleApplyBuyLimitPreset(limits.savedManualLimit!, 'manual')}
                                                            className={cn(
                                                                "h-8 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-all cursor-pointer active:scale-95 whitespace-nowrap",
                                                                limits.activeType === 'manual'
                                                                    ? "bg-pink-600 text-white border-pink-500 shadow-xs"
                                                                    : "text-pink-400 bg-pink-500/10 hover:bg-pink-500/20 border-pink-500/35"
                                                            )}
                                                            title={`Zuvor manuell gesetztes Kauflimit übernehmen: ${limits.savedManualLimit.toFixed(2)} ${limitCurr}`}
                                                        >
                                                            <span className="font-bold">M</span>
                                                            <span className="font-mono tabular-nums">{limits.savedManualLimit.toFixed(2)}</span>
                                                        </button>
                                                    )}
                                                    {limits.activeType === 'fairValue' && stock?.targetPrice && stock.targetPrice > 0 && (() => {
                                                        const fwMode = stock.fairValueParams?.valuationMode || 'conservative';
                                                        const fwCls =
                                                            fwMode === 'quality'
                                                                ? "bg-purple-600 text-white border-purple-500 shadow-xs"
                                                                : fwMode === 'risk'
                                                                    ? "bg-amber-600 text-white border-amber-500 shadow-xs"
                                                                    : fwMode === 'manual'
                                                                        ? "bg-pink-600 text-white border-pink-500 shadow-xs"
                                                                        : "bg-blue-600 text-white border-blue-500 shadow-xs";
                                                        return (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleApplyBuyLimitPreset(stock.targetPrice!, 'fairValue')}
                                                                className={cn(
                                                                    "h-8 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-all cursor-pointer active:scale-95 whitespace-nowrap",
                                                                    fwCls
                                                                )}
                                                                title={`Aktives Fairer-Wert-Kauflimit übernehmen: ${stock.targetPrice.toFixed(2)} ${limitCurr}`}
                                                            >
                                                                <span className="font-bold">FW</span>
                                                                <span className="font-mono tabular-nums">{stock.targetPrice.toFixed(2)}</span>
                                                            </button>
                                                        );
                                                    })()}
                                                </>
                                            )}

                                            {isUnsavedCustomPrice && (
                                                <button
                                                    type="button"
                                                    onClick={handleSaveManualFromPrice}
                                                    className="h-8 px-2.5 py-0 rounded-lg border border-pink-400/70 bg-pink-600 hover:bg-pink-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-all cursor-pointer shadow-xs active:scale-95 whitespace-nowrap animate-in fade-in zoom-in-95 duration-150"
                                                    title={mode === 'sell'
                                                        ? `Eingegebenen Kurs ${price.toFixed(2)} ${limitCurr} als fixes manuelles Verkaufslimit M speichern`
                                                        : `Eingegebenen Kurs ${price.toFixed(2)} ${limitCurr} als fixes manuelles Kauflimit M speichern`}
                                                >
                                                    <Check className="size-3.5 shrink-0" />
                                                    <span>M {price.toFixed(2)} speichern</span>
                                                </button>
                                            )}

                                            {quickLimitSavedFeedback && (
                                                <span className="h-8 px-2.5 py-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-400 text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none whitespace-nowrap">
                                                    <Check className="size-3.5" />
                                                    <span>Gespeichert</span>
                                                </span>
                                            )}

                                            {stock?.symbol && (
                                                <>
                                                    <button
                                                        type="button"
                                                        onClick={() => navigate(`/fair-value?stock=${encodeURIComponent(String(stock.id || stock.symbol))}&from=calculator`)}
                                                        className="h-8 text-xs font-semibold text-blue-400 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 px-3 py-0 rounded-lg transition-all cursor-pointer shadow-xs active:scale-95 inline-flex items-center justify-center gap-1.5 leading-none whitespace-nowrap"
                                                        title="Zu Fairer Wert, Kauf- & Verkaufslimit-Rechner springen"
                                                    >
                                                        <Telescope className="size-3.5 text-blue-400 shrink-0" />
                                                        <span>Fairer Wert</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => navigate(`/dividends/edit/${encodeURIComponent(String(stock.id))}?from=calculator&section=kursdaten`)}
                                                        className="h-8 text-xs font-semibold text-muted-foreground hover:text-foreground bg-background hover:bg-muted border border-border px-3 py-0 rounded-lg transition-all cursor-pointer shadow-xs active:scale-95 inline-flex items-center justify-center gap-1.5 leading-none whitespace-nowrap"
                                                        title={`Kursdaten bearbeiten (${activeLimitVal ? `Limit ${activeLimitVal.toFixed(2)} ${limitCurr}` : 'Stammdaten & Limite'})`}
                                                    >
                                                        <Pencil className="size-3.5 shrink-0" />
                                                        <span>Kursdaten</span>
                                                    </button>
                                                </>
                                            )}
                                        </div>
                                    );
                                })()}

                                {/* Core Inputs - Compact Grid */}
                                {(() => {
                                    const rechnerBtn = (mode === 'buy' || mode === 'sell') ? (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const stock = stocks.find(s => s.id === selectedStockId);
                                                const rawCur = String(simCurrency || stock?.currency || 'USD');
                                                const cur = rawCur === 'GBp' ? 'GBP' : (['CHF', 'USD', 'EUR', 'GBP'].includes(rawCur) ? rawCur : 'USD');
                                                let prevAmount = '';
                                                try {
                                                    const raw = localStorage.getItem('finanz_rechner_share_calc');
                                                    if (raw) prevAmount = (JSON.parse(raw) || {}).amount || '';
                                                } catch {}
                                                const priceNum = Number(price);
                                                const sharesNum = Number(shares);
                                                const amount = sharesNum > 0 && priceNum > 0
                                                    ? String(Number((sharesNum * priceNum).toFixed(2)))
                                                    : prevAmount;
                                                const ownedPos = stock
                                                    ? positions.find(p => String(p.stockId) === String(stock.id) && p.shares > 0)
                                                    : undefined;
                                                const tradeAction = mode === 'sell'
                                                    ? (ownedPos && sharesNum > 0 && sharesNum < ownedPos.shares ? 'partialSell' : 'sell')
                                                    : (ownedPos ? 'buyMore' : 'buy');
                                                try {
                                                    localStorage.setItem('finanz_rechner_share_calc', JSON.stringify({
                                                        selectedStockId: stock ? stock.id : '',
                                                        amount,
                                                        price: priceNum > 0 ? String(Number(priceNum.toFixed(4))) : '',
                                                        currency: cur,
                                                        budgetInChf: false,
                                                        fractionalMode: isCrypto,
                                                        tradeAction
                                                    }));
                                                    if (sharesNum > 0 && priceNum > 0) {
                                                        const divPerShareDisplay = isAccumulating
                                                            ? 0
                                                            : (isGBp ? dividend / 100 : dividend);
                                                        const targetPayload: TargetSellTransferPayload = {
                                                            ts: Date.now(),
                                                            stockId: stock?.id || '',
                                                            positionId: ownedPos?.id || '',
                                                            name: stock?.name || simName || '',
                                                            symbol: stock?.symbol || simSymbol || '',
                                                            isin: stock?.isin || simIsin || '',
                                                            currency: displayNativeCurrency,
                                                            rawCurrency: simCurrency || stock?.currency || 'CHF',
                                                            type: (stock?.type || simulatorState.simType || 'stock') as TargetSellTransferPayload['type'],
                                                            distributionPolicy: isAccumulating ? 'accumulating' : 'distributing',
                                                            frequency: isAccumulating ? undefined : frequency,
                                                            shares: sharesNum,
                                                            buyPrice: isGBp ? priceNum / 100 : priceNum,
                                                            dividendPerShare: Number.isFinite(divPerShareDisplay) && divPerShareDisplay > 0 ? divPerShareDisplay : 0,
                                                            taxRate,
                                                            broker: simBroker || ownedPos?.broker || '',
                                                            onlyIfTargetMode: true,
                                                            fees: {
                                                                courtagePercent: fees.courtagePercent,
                                                                courtageMin: fees.courtageMin,
                                                                stampDutyPercent: fees.stampDutyPercent,
                                                                exchangeFee: fees.exchangeFee,
                                                                fxMarkupPercent: fees.fxMarkupPercent || 0,
                                                                feeCurrency: fees.feeCurrency || 'CHF'
                                                            }
                                                        };
                                                        localStorage.setItem(TARGET_SELL_TRANSFER_KEY, JSON.stringify(targetPayload));
                                                    }
                                                } catch {}
                                                navigate('/exchange-rates?from=calculator&focus=share-calc');
                                            }}
                                            title={isCrypto
                                                ? 'Finanz Rechner öffnen · Krypto-Menge, Gebühren und Verkaufsziel berechnen'
                                                : 'Aktien Rechner öffnen · aus deinem Budget die mögliche Anzahl Anteile berechnen'}
                                            className="h-5 px-1.5 py-0 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs font-semibold inline-flex items-center justify-center gap-1 leading-normal transition-colors cursor-pointer shrink-0"
                                        >
                                            <CalculatorIcon className="size-3 shrink-0" />
                                            <span>Rechner</span>
                                        </button>
                                    ) : null;

                                    return (
                                <div className={cn("grid gap-3 items-start", isCrypto ? "grid-cols-1 sm:grid-cols-3" : "calc-core-inputs grid-cols-2 xl:grid-cols-4")}>
                                    {isCrypto && (
                                        <div className="space-y-1">
                                            <div className="h-5 flex items-center justify-between gap-1.5">
                                                <label className="text-xs uppercase font-medium text-amber-500 whitespace-nowrap truncate min-w-0">
                                                    Betrag {simCurrency === 'GBp' ? 'GBP' : (simCurrency || 'CHF')}
                                                </label>
                                                {rechnerBtn}
                                            </div>
                                            <input
                                                type="text"
                                                inputMode="decimal"
                                                value={cryptoAmountText}
                                                onFocus={() => { isEditingCryptoAmountRef.current = true; }}
                                                onBlur={() => {
                                                    isEditingCryptoAmountRef.current = false;
                                                    if (price > 0 && shares > 0) {
                                                        setCryptoAmountText(String(parseFloat((shares * price).toFixed(2))));
                                                    } else {
                                                        setCryptoAmountText('');
                                                    }
                                                }}
                                                onChange={(e) => {
                                                    const raw = e.target.value;
                                                    setCryptoAmountText(raw);
                                                    const normalized = raw.replace(/'/g, '').replace(',', '.').trim();
                                                    if (normalized === '') {
                                                        updateSimulatorState({ shares: 0 });
                                                        return;
                                                    }
                                                    const parsed = parseFloat(normalized);
                                                    if (!isNaN(parsed) && parsed >= 0 && price > 0) {
                                                        updateSimulatorState({ shares: parseFloat((parsed / price).toFixed(8)) });
                                                    }
                                                }}
                                                placeholder="z.B. 1500"
                                                className="w-full px-2 py-1.5 text-lg rounded-md border border-amber-500/40 bg-amber-500/5 text-foreground text-right font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-amber-500"
                                            />
                                            <div className="text-xs text-muted-foreground text-right mt-1.5 h-5 font-medium">
                                                {simCurrency === 'GBp' ? 'GBP' : (simCurrency || 'CHF')}
                                            </div>
                                        </div>
                                    )}
                                    <div className="space-y-1">
                                        <div className="h-5 flex items-center justify-between gap-1.5">
                                            <label className="text-xs uppercase font-medium text-muted-foreground whitespace-nowrap min-w-0">
                                                {isCrypto ? `Menge ${cryptoCoinLabel}` : 'Anzahl'}
                                            </label>
                                            {!isCrypto && rechnerBtn}
                                        </div>
                                        <LocalNumberInput
                                            step={isCrypto ? "0.0001" : "any"}
                                            value={shares}
                                            onChange={(val) => updateSimulatorState({ shares: val })}
                                            className="w-full px-2 py-1.5 text-lg rounded-md border border-input bg-background/50 text-foreground text-right font-mono tabular-nums focus:ring-1 focus:ring-primary no-spinner"
                                        />
                                        <div className="text-xs text-muted-foreground text-right mt-1.5 h-5 font-medium">
                                            {isCrypto ? cryptoCoinLabel : 'Stück'}
                                        </div>
                                    </div>

                                    {(() => {
                                        const stock = stocks.find(s => s.id === selectedStockId);
                                        const limits = getStockLimits(stock, rates);
                                        const priceClass = getPriceClassification(price, stock?.currentPrice || (stock as any)?.price, limits, simCurrency || stock?.currency);
                                        const sellPriceClass = (() => {
                                            if (mode !== 'sell' || !price || price <= 0) return null;
                                            const rawMkt = stock?.currentPrice || (stock as any)?.price || 0;
                                            const mkt = stock?.currency === 'GBp' ? rawMkt / 100 : rawMkt;
                                            if (limits.sellA !== null && Math.abs(price - limits.sellA) < 0.02) {
                                                return { label: 'VK A', colorClass: 'text-blue-400 font-bold', badgeClass: 'text-blue-400 bg-blue-500/15 border-blue-500/30' };
                                            }
                                            if (limits.sellB !== null && Math.abs(price - limits.sellB) < 0.02) {
                                                return { label: 'VK B', colorClass: 'text-purple-400 font-bold', badgeClass: 'text-purple-400 bg-purple-500/15 border-purple-500/30' };
                                            }
                                            if (limits.sellC !== null && Math.abs(price - limits.sellC) < 0.02) {
                                                return { label: 'VK C', colorClass: 'text-amber-400 font-bold', badgeClass: 'text-amber-400 bg-amber-500/15 border-amber-500/30' };
                                            }
                                            if (limits.sellLimit && limits.sellLimit > 0 && Math.abs(price - (stock?.currency === 'GBp' ? limits.sellLimit / 100 : limits.sellLimit)) < 0.02) {
                                                if (limits.activeSellType === 'sellA') {
                                                    return { label: 'VK A', colorClass: 'text-blue-400 font-bold', badgeClass: 'text-blue-400 bg-blue-500/15 border-blue-500/30' };
                                                }
                                                if (limits.activeSellType === 'sellB') {
                                                    return { label: 'VK B', colorClass: 'text-purple-400 font-bold', badgeClass: 'text-purple-400 bg-purple-500/15 border-purple-500/30' };
                                                }
                                                if (limits.activeSellType === 'sellC') {
                                                    return { label: 'VK C', colorClass: 'text-amber-400 font-bold', badgeClass: 'text-amber-400 bg-amber-500/15 border-amber-500/30' };
                                                }
                                                return { label: 'VK M', colorClass: 'text-pink-400 font-bold', badgeClass: 'text-pink-400 bg-pink-500/15 border-pink-500/30' };
                                            }
                                            if (limits.savedManualSellLimit !== null && Math.abs(price - (stock?.currency === 'GBp' ? limits.savedManualSellLimit / 100 : limits.savedManualSellLimit)) < 0.02) {
                                                return { label: 'VK M', colorClass: 'text-pink-400 font-bold', badgeClass: 'text-pink-400 bg-pink-500/15 border-pink-500/30' };
                                            }
                                            if (mkt > 0 && Math.abs(price - mkt) < 0.02) {
                                                return null;
                                            }
                                            return { label: 'Manuell', colorClass: 'text-pink-400 font-bold', badgeClass: 'text-pink-400 bg-pink-500/15 border-pink-500/30' };
                                        })();
                                        return (
                                            <div className="space-y-1">
                                                <div className="h-5 flex items-center justify-between gap-1 overflow-hidden">
                                                    <label className="text-xs uppercase font-medium text-muted-foreground whitespace-nowrap shrink-0">
                                                        <span className="2xl:hidden calc-compact-only">{mode === 'buy' ? 'Kauf' : 'Verkauf'} {simCurrency === 'GBp' ? 'GBP' : (simCurrency || 'CHF')}</span>
                                                        <span className="hidden 2xl:inline calc-wide-only">{mode === 'buy' ? 'Kaufpreis' : 'Verkaufspreis'} {simCurrency === 'GBp' ? 'GBP' : (simCurrency || 'CHF')}</span>
                                                    </label>
                                                    {(stocks.find(s => s.id === selectedStockId)?.symbol) && (
                                                        <button
                                                            type="button"
                                                            onClick={async () => {
                                                                const stock = stocks.find(s => s.id === selectedStockId);
                                                                if (!stock?.symbol) return;
                                                                const res = await fetchStockHistory(stock.symbol, '1D');
                                                                if (res.data && res.data.length > 0) {
                                                                    let val = res.data[res.data.length - 1].value;
                                                                    updateSimulatorState({
                                                                        price: val,
                                                                        ...(mode === 'sell' ? { sellPrice: val } : { buyPrice: val })
                                                                    });
                                                                }
                                                            }}
                                                            className="h-5 px-1.5 py-0 text-xs inline-flex items-center justify-center gap-1 text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/20 dark:text-blue-400 border border-blue-500/30 rounded-md transition-colors whitespace-nowrap shrink-0 leading-none font-semibold cursor-pointer"
                                                            title="Aktuellen Kurs laden"
                                                        >
                                                            <RefreshCw className="size-3 shrink-0" />
                                                            <span className="hidden 2xl:inline calc-wide-only">Kurs laden</span>
                                                        </button>
                                                    )}
                                                </div>
                                                <LocalNumberInput
                                                    step="0.01"
                                                    value={simCurrency === 'GBp' || simCurrency === 'GBP' ? parseFloat(price.toFixed(4)) : parseFloat(price.toFixed(2))}
                                                    onChange={(val) => updateSimulatorState({
                                                        price: val,
                                                        ...(mode === 'sell' ? { sellPrice: val } : { buyPrice: val })
                                                    })}
                                                    className={cn(
                                                        "w-full px-2 py-1.5 text-lg rounded-md border border-input bg-background/50 text-right font-mono focus:ring-1 focus:ring-primary no-spinner transition-colors",
                                                        mode === 'buy' && priceClass?.colorClass
                                                            ? priceClass.colorClass
                                                            : mode === 'sell' && sellPriceClass?.colorClass
                                                                ? sellPriceClass.colorClass
                                                                : "text-foreground"
                                                    )}
                                                />
                                                <div className="text-xs text-muted-foreground text-right mt-1.5 h-5 font-medium flex items-center justify-end gap-1.5">
                                                    <span>pro Anteil</span>
                                                    {mode === 'buy' && priceClass && priceClass.type !== 'market' && (
                                                        <span className={cn("text-xs px-1.5 py-0.5 rounded border font-semibold leading-none shadow-2xs", priceClass.badgeClass)}>
                                                            {priceClass.label}
                                                        </span>
                                                    )}
                                                    {mode === 'sell' && sellPriceClass && (
                                                        <span className={cn("text-xs px-1.5 py-0.5 rounded border font-semibold leading-none shadow-2xs", sellPriceClass.badgeClass)}>
                                                            {sellPriceClass.label}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })()}

                                    {!isCrypto && (
                                    <div className="space-y-1">
                                        <div className="h-5 flex items-center justify-between gap-1 overflow-hidden">
                                            <label className="text-xs uppercase font-medium text-muted-foreground whitespace-nowrap shrink-0">
                                                <span className="2xl:hidden calc-compact-only">Div. {simCurrency === 'GBp' ? 'GBP' : (simCurrency || 'CHF')}</span>
                                                <span className="hidden 2xl:inline calc-wide-only">Dividende {simCurrency === 'GBp' ? 'GBP' : (simCurrency || 'CHF')}</span>
                                            </label>
                                            {frequency !== 'annually' ? (
                                                <button
                                                    type="button"
                                                    onClick={() => setDividendInputMode(m => m === 'annual' ? 'periodic' : 'annual')}
                                                    className="text-xs text-blue-500 hover:text-blue-600 dark:text-blue-400 font-bold uppercase tracking-wide whitespace-nowrap shrink-0 hover:underline cursor-pointer transition-colors"
                                                    title="Klicken zum Umschalten zwischen Dividende pro Jahr und Dividende pro Ausschüttung"
                                                >
                                                    <span className="2xl:hidden calc-compact-only">{dividendInputMode === 'annual' ? 'Jahr ⇄' : `${frequency === 'semi-annually' ? 'Halbj.' : frequency === 'quarterly' ? 'Quart.' : 'Monat'} ⇄`}</span>
                                                    <span className="hidden 2xl:inline calc-wide-only">{dividendInputMode === 'annual' ? 'PRO JAHR ⇄' : `PRO ${frequency === 'semi-annually' ? 'HALBJAHR' : frequency === 'quarterly' ? 'QUARTAL' : 'MONAT'} ⇄`}</span>
                                                </button>
                                            ) : (
                                                <span className="text-xs text-blue-500 font-bold uppercase tracking-wide whitespace-nowrap shrink-0">
                                                    <span className="2xl:hidden calc-compact-only">Jahr</span>
                                                    <span className="hidden 2xl:inline calc-wide-only">PRO JAHR</span>
                                                </span>
                                            )}
                                        </div>
                                        <LocalNumberInput
                                            step="0.001"
                                            value={
                                                dividend && dividend > 0
                                                    ? (dividendInputMode === 'periodic' && frequency !== 'annually'
                                                        ? parseFloat((dividend / freqFactor).toFixed(4))
                                                        : parseFloat(dividend.toFixed(4)))
                                                    : undefined
                                            }
                                            onChange={(val) => {
                                                const annualVal = (dividendInputMode === 'periodic' && frequency !== 'annually')
                                                    ? val * freqFactor
                                                    : val;
                                                updateSimulatorState({ dividend: parseFloat(annualVal.toFixed(4)) });
                                            }}
                                            placeholder="0.00"
                                            className="w-full px-2 py-1.5 text-lg rounded-md border border-input bg-background/50 text-foreground text-right font-mono focus:ring-1 focus:ring-primary no-spinner"
                                        />
                                        <div
                                            onClick={() => frequency !== 'annually' && setDividendInputMode(m => m === 'annual' ? 'periodic' : 'annual')}
                                            className={cn(
                                                "text-xs text-muted-foreground text-right mt-1.5 h-5 font-medium truncate",
                                                frequency !== 'annually' && "cursor-pointer hover:text-blue-500 transition-colors"
                                            )}
                                            title={frequency !== 'annually' ? "Klicken zum Umschalten · pro Jahr oder pro Ausschüttung" : undefined}
                                        >
                                            {dividend && dividend > 0 && frequency !== 'annually' ? (
                                                dividendInputMode === 'annual'
                                                    ? `≈ ${(dividend / freqFactor).toFixed(3)} ${simCurrency || 'CHF'} · ${frequency === 'semi-annually' ? 'Halbjahr' : frequency === 'quarterly' ? 'Quartal' : 'Monat'}`
                                                    : `≈ ${dividend.toFixed(3)} ${simCurrency || 'CHF'} pro Jahr`
                                            ) : (
                                                'pro Jahr'
                                            )}
                                        </div>
                                    </div>
                                    )}

                                    {!isCrypto && (
                                    <div className="space-y-1">
                                        <div className="h-5 flex items-center justify-between gap-1 overflow-hidden">
                                            <label className="text-xs uppercase font-medium text-muted-foreground whitespace-nowrap shrink-0">
                                                <span className="2xl:hidden calc-compact-only">Rend. %</span>
                                                <span className="hidden 2xl:inline calc-wide-only">Rendite %</span>
                                            </label>
                                            {frequency !== 'annually' ? (
                                                <button
                                                    type="button"
                                                    onClick={() => setYieldInputMode(m => m === 'annual' ? 'periodic' : 'annual')}
                                                    className="text-xs text-green-600 dark:text-green-400 hover:text-green-700 dark:hover:text-green-300 font-bold uppercase tracking-wide whitespace-nowrap shrink-0 hover:underline cursor-pointer transition-colors"
                                                    title="Klicken zum Umschalten zwischen Rendite pro Jahr und Rendite pro Ausschüttung"
                                                >
                                                    <span className="2xl:hidden calc-compact-only">{yieldInputMode === 'annual' ? 'Jahr ⇄' : `${frequency === 'semi-annually' ? 'Halbj.' : frequency === 'quarterly' ? 'Quart.' : 'Monat'} ⇄`}</span>
                                                    <span className="hidden 2xl:inline calc-wide-only">{yieldInputMode === 'annual' ? 'PRO JAHR ⇄' : `PRO ${frequency === 'semi-annually' ? 'HALBJAHR' : frequency === 'quarterly' ? 'QUARTAL' : 'MONAT'} ⇄`}</span>
                                                </button>
                                            ) : (
                                                <span className="text-xs text-green-600 dark:text-green-400 font-bold uppercase tracking-wide whitespace-nowrap shrink-0">
                                                    <span className="2xl:hidden calc-compact-only">Jahr</span>
                                                    <span className="hidden 2xl:inline calc-wide-only">PRO JAHR</span>
                                                </span>
                                            )}
                                        </div>
                                        <div className="relative">
                                            <LocalNumberInput
                                                step="0.01"
                                                value={
                                                    price > 0 && dividend > 0
                                                        ? (yieldInputMode === 'periodic' && frequency !== 'annually'
                                                            ? parseFloat((((dividend / price) * 100) / freqFactor).toFixed(2))
                                                            : parseFloat(((dividend / price) * 100).toFixed(2)))
                                                        : undefined
                                                }
                                                onChange={(val) => {
                                                    if (price > 0) {
                                                        const annualPercent = (yieldInputMode === 'periodic' && frequency !== 'annually')
                                                            ? val * freqFactor
                                                            : val;
                                                        const newDiv = (annualPercent / 100) * price;
                                                        updateSimulatorState({ dividend: parseFloat(newDiv.toFixed(4)) });
                                                    }
                                                }}
                                                placeholder="0.00"
                                                className="w-full pl-2 pr-6 py-1.5 text-lg rounded-md border border-input bg-background/50 text-foreground text-right font-mono focus:ring-1 focus:ring-primary no-spinner"
                                            />
                                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none font-bold">
                                                %
                                            </span>
                                        </div>
                                        <div
                                            onClick={() => frequency !== 'annually' && setYieldInputMode(m => m === 'annual' ? 'periodic' : 'annual')}
                                            className={cn(
                                                "text-xs text-muted-foreground text-right mt-1.5 h-5 font-medium truncate",
                                                frequency !== 'annually' && "cursor-pointer hover:text-green-600 transition-colors"
                                            )}
                                            title={frequency !== 'annually' ? "Klicken zum Umschalten · pro Jahr oder pro Ausschüttung" : undefined}
                                        >
                                            {price > 0 && dividend > 0 && frequency !== 'annually' ? (
                                                yieldInputMode === 'annual'
                                                    ? `≈ ${(((dividend / price) * 100) / freqFactor).toFixed(2)} % · ${frequency === 'semi-annually' ? 'Halbjahr' : frequency === 'quarterly' ? 'Quartal' : 'Monat'}`
                                                    : `≈ ${((dividend / price) * 100).toFixed(2)} % pro Jahr`
                                            ) : (
                                                'pro Jahr'
                                            )}
                                        </div>
                                    </div>
                                    )}
                                </div>
                                    );
                                })()}

                                {/* Ausschüttungs-Frequenz & Art Selector */}
                                {isCrypto ? null : isManual && isETF ? (
                                    <div className="flex items-center justify-between gap-1.5 p-2 bg-muted/30 border border-border/50 rounded-xl whitespace-nowrap overflow-x-auto">
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <span className="text-xs font-semibold text-foreground whitespace-nowrap">Ausschüttung:</span>
                                            <div className="flex bg-muted p-0.5 rounded-lg border border-border/50 shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={() => updateSimulatorState({ simDistributionPolicy: 'distributing', simFrequency: frequency || 'quarterly' })}
                                                    className={cn(
                                                        "px-2.5 py-1 text-xs rounded-md transition-all font-medium whitespace-nowrap",
                                                        !isAccumulating
                                                            ? "bg-primary text-primary-foreground shadow-xs font-bold"
                                                            : "text-muted-foreground hover:text-foreground"
                                                    )}
                                                >
                                                    Ausschüttend
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => updateSimulatorState({ simDistributionPolicy: 'accumulating', dividend: 0 })}
                                                    className={cn(
                                                        "px-2.5 py-1 text-xs rounded-md transition-all font-medium whitespace-nowrap",
                                                        isAccumulating
                                                            ? "bg-amber-500 text-white shadow-xs font-bold"
                                                            : "text-muted-foreground hover:text-foreground"
                                                    )}
                                                >
                                                    Thesaurierend
                                                </button>
                                            </div>
                                        </div>
                                        {isAccumulating ? (
                                            <span className="text-xs text-muted-foreground italic truncate pl-2">
                                                Erträge verbleiben im Fonds
                                            </span>
                                        ) : (
                                            <div className="flex items-center gap-1 bg-muted p-0.5 rounded-lg border border-border/50 shrink-0">
                                                {(['annually', 'semi-annually', 'quarterly', 'monthly'] as const).map((freq) => {
                                                    const labels: Record<string, string> = {
                                                        'annually': 'Jährlich',
                                                        'semi-annually': 'Halbjährlich',
                                                        'quarterly': 'Quartalsweise',
                                                        'monthly': 'Monatlich'
                                                    };
                                                    const isSelected = frequency === freq;
                                                    return (
                                                        <button
                                                            key={freq}
                                                            type="button"
                                                            onClick={() => updateSimulatorState({ simFrequency: freq })}
                                                            className={cn(
                                                                "px-2.5 py-1 text-xs rounded-md transition-all font-medium whitespace-nowrap",
                                                                isSelected
                                                                    ? "bg-primary text-primary-foreground shadow-xs font-bold"
                                                                    : "text-muted-foreground hover:text-foreground hover:bg-background/50"
                                                            )}
                                                        >
                                                            {labels[freq]}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                ) : isAccumulating ? (
                                    <div className="flex items-center justify-between gap-1.5 p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl whitespace-nowrap overflow-x-auto">
                                        <div className="flex items-center gap-2 shrink-0">
                                            <span className="text-xs font-semibold text-foreground">Ausschüttungs-Art:</span>
                                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-bold bg-amber-500/20 text-amber-500">
                                                Thesaurierend
                                            </span>
                                        </div>
                                        <span className="text-xs text-muted-foreground italic truncate pl-2">
                                            Erträge verbleiben im Fonds · keine Barausschüttung
                                        </span>
                                    </div>
                                ) : !(dividend > 0) ? (
                                    <div className="flex items-center justify-between gap-2 p-2 bg-muted/30 border border-slate-300 dark:border-slate-700/80 rounded-xl">
                                        <span className="text-xs font-semibold text-foreground whitespace-nowrap">Ausschüttungs-Frequenz:</span>
                                        <span className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-medium bg-muted text-muted-foreground border border-slate-300 dark:border-slate-700/80">
                                            Keine Ausschüttung
                                        </span>
                                    </div>
                                ) : (
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 p-2 bg-muted/30 border border-slate-300 dark:border-slate-700/80 rounded-xl">
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <span className="text-xs font-semibold text-foreground whitespace-nowrap">Ausschüttungs-Frequenz:</span>
                                        </div>
                                        <div className="grid grid-cols-4 sm:flex items-center gap-0.5 sm:gap-1 bg-muted p-0.5 rounded-lg border border-border/50 w-full sm:w-auto">
                                            {(['annually', 'semi-annually', 'quarterly', 'monthly'] as const).map((freq) => {
                                                const labels: Record<string, string> = {
                                                    'annually': 'Jährlich',
                                                    'semi-annually': 'Halbjährlich',
                                                    'quarterly': 'Quartalsweise',
                                                    'monthly': 'Monatlich'
                                                };
                                                const isSelected = frequency === freq;
                                                return (
                                                    <button
                                                        key={freq}
                                                        type="button"
                                                        onClick={() => updateSimulatorState({ simFrequency: freq })}
                                                        className={cn(
                                                            "px-1 sm:px-2.5 py-1 text-xs rounded-md transition-all font-medium whitespace-nowrap text-center",
                                                            isSelected
                                                                ? "bg-primary text-primary-foreground shadow-xs font-bold"
                                                                : "text-muted-foreground hover:text-foreground hover:bg-background/50"
                                                        )}
                                                    >
                                                        {labels[freq]}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                {/* Manual Currency Select - Only show if New Simulation */}
                                {(selectedStockId === 'new' || !selectedStockId) && (
                                    <div className="flex items-center justify-end">
                                        <select
                                            value={simCurrency || 'CHF'}
                                            onChange={(e) => updateSimulatorState({ simCurrency: e.target.value })}
                                            className="text-xs border border-input bg-background text-foreground rounded px-2 py-1 focus:ring-1 focus:ring-primary transition-all"
                                            aria-label="Währung auswählen"
                                        >
                                            <option value="CHF">CHF</option>
                                            <option value="USD">USD</option>
                                            <option value="EUR">EUR</option>
                                            <option value="GBP">GBP</option>
                                            <option value="GBp">GBp (Pence)</option>
                                        </select>
                                    </div>
                                )}
                                {/* Bank / Broker Auswahl – gilt für Depot-Übernahme, Simulation, Auftragsbuch & Gebühren-Tarif */}
                                <div className="flex items-center justify-between gap-2 p-2 bg-muted/30 border border-slate-300 dark:border-slate-700/80 rounded-xl">
                                    <label
                                        htmlFor="simulator-broker-input"
                                        className="flex items-center gap-1.5 text-xs font-semibold text-foreground whitespace-nowrap shrink-0"
                                    >
                                        <Building2 className="size-3.5 text-amber-500 shrink-0" />
                                        <span>Bank / Broker:</span>
                                    </label>
                                    <BrokerCombobox
                                        id="simulator-broker-input"
                                        value={simBroker || ''}
                                        options={brokerSuggestions}
                                        onChange={handleBrokerChange}
                                        placeholder="z.B. Bank Cler, Cash, Swissquote, UBS..."
                                        showTariffHint={true}
                                        dropdownAlign="left"
                                        dropdownClassName="-right-[9px]"
                                        className="flex-1 max-w-[330px]"
                                    />
                                </div>

                                {/* Execute Action */}
                                <div className="flex gap-3">
                                    <button
                                        onClick={onExecute}
                                        disabled={shares <= 0 || price <= 0 || (mode === 'buy' && selectedStockId === 'new' && (!simName || !simSymbol))}
                                        className={`flex-1 py-2 rounded-md text-sm font-bold flex items-center justify-center gap-2 transition-all shadow-sm ${showSuccess
                                            ? 'bg-green-600 text-white hover:bg-green-700'
                                            : mode === 'buy'
                                                ? 'bg-blue-600 text-white hover:bg-blue-700'
                                                : 'bg-red-600 text-white hover:bg-red-700'
                                            } disabled:opacity-50 disabled:cursor-not-allowed`}
                                    >
                                        {showSuccess ? <Check size={16} /> : (mode === 'buy' ? <Plus size={16} /> : <Coins size={16} />)}
                                        {showSuccess
                                            ? 'Ausgeführt!'
                                            : searchParams.get('from') === 'portfolio'
                                                ? 'Position hinzufügen'
                                                : mode === 'buy'
                                                    ? 'Kaufen & Ins Depot übernehmen'
                                                    : 'Verkaufen & Ausbuchen'
                                        }
                                    </button>
                                </div>

                                {/* Archive Simulation Action */}
                                {/* Archive Simulation Action */}
                                <button
                                    onClick={handleSaveCurrentSimulation}
                                    className={`w-full py-2 rounded-md font-medium text-xs flex items-center justify-center gap-2 border transition-all ${
                                        showSavedFeedback
                                            ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400'
                                            : 'border-border bg-background hover:bg-muted text-foreground shadow-xs'
                                    }`}
                                >
                                    {showSavedFeedback ? (
                                        <>
                                            <Check size={14} className="text-emerald-400" />
                                            <span>Im Simulations-Archiv gespeichert!</span>
                                        </>
                                    ) : (
                                        <>
                                            <BookmarkPlus size={14} className="text-amber-400" />
                                            <span>Simulation archivieren</span>
                                        </>
                                    )}
                                </button>

                                {/* Auftragsbuch Action, Tranche & Gültigkeit */}
                                <div className="p-2.5 rounded-lg bg-blue-950/20 border border-blue-500/25 space-y-2">
                                    <div className="flex items-center justify-between gap-2 text-xs">
                                        <span className="text-muted-foreground font-medium flex items-center gap-1.5 whitespace-nowrap">
                                            <Calendar size={13} className="text-blue-400 shrink-0" />
                                            {orderValidUntil ? 'Gültig bis:' : 'Unbefristet · bis Limite'}
                                        </span>
                                        <input
                                            type="date"
                                            value={orderValidUntil}
                                            onChange={e => setOrderValidUntil(e.target.value)}
                                            className="h-7 px-2 py-0 text-xs bg-background border border-slate-300 dark:border-slate-700/80 rounded-md font-mono text-foreground focus:outline-hidden focus:border-primary"
                                        />
                                    </div>
                                    <div className="flex items-center gap-1 flex-wrap">
                                        {([
                                            { label: 'Wochenende', val: getEndOfWeekDate() },
                                            { label: '+7 T.', val: getOffsetDateStr(7) },
                                            { label: '+14 T.', val: getOffsetDateStr(14) },
                                            { label: '+30 T.', val: getOffsetDateStr(30) },
                                            { label: 'Ultimo', val: getUltimoDateStr() },
                                            { label: 'Unbefristet', val: '' }
                                        ]).map(preset => {
                                            const isActive = orderValidUntil === preset.val;
                                            return (
                                                <button
                                                    key={preset.label}
                                                    type="button"
                                                    onClick={() => setOrderValidUntil(preset.val)}
                                                    className={cn(
                                                        "h-7 px-2 py-0 inline-flex items-center justify-center leading-normal text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap",
                                                        isActive
                                                            ? "bg-blue-600/25 border-blue-500/50 text-blue-500 dark:text-blue-300 font-semibold"
                                                            : "bg-muted/70 hover:bg-muted border-slate-300/70 dark:border-slate-700/80 text-muted-foreground hover:text-foreground"
                                                    )}
                                                >
                                                    {preset.label}
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-blue-500/15">
                                        <span className="text-xs text-muted-foreground font-medium whitespace-nowrap">Tranche</span>
                                        <div className="flex items-center gap-1 flex-wrap">
                                            {([
                                                { val: '' as const, label: 'Keine' },
                                                { val: 1 as const, label: '1. Tranche' },
                                                { val: 2 as const, label: '2. Tranche' },
                                                { val: 3 as const, label: '3. Tranche' }
                                            ]).map(opt => {
                                                const isSelected = orderTranche === opt.val;
                                                return (
                                                    <button
                                                        key={opt.label}
                                                        type="button"
                                                        onClick={() => setOrderTranche(opt.val)}
                                                        className={cn(
                                                            "h-7 px-2 py-0 inline-flex items-center justify-center leading-normal text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap",
                                                            isSelected
                                                                ? "bg-indigo-500/20 border-indigo-500/50 text-indigo-600 dark:text-indigo-300 font-semibold"
                                                                : "bg-muted/70 hover:bg-muted border-slate-300/70 dark:border-slate-700/80 text-muted-foreground hover:text-foreground"
                                                        )}
                                                    >
                                                        {opt.label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                    <button
                                        onClick={handleSaveToOrderBook}
                                        disabled={shares <= 0 || price <= 0}
                                        className={`w-full py-2.5 rounded-md font-semibold text-xs flex items-center justify-center gap-2 transition-all shadow-sm active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed ${
                                            showOrderBookSavedFeedback
                                                ? 'bg-emerald-600 text-white shadow-emerald-900/30'
                                                : 'bg-blue-600 hover:bg-blue-500 text-white shadow-blue-900/30'
                                        }`}
                                    >
                                        {showOrderBookSavedFeedback ? (
                                            <>
                                                <Check size={15} className="text-white" />
                                                <span className="text-white">Im Auftragsbuch angelegt!</span>
                                            </>
                                        ) : (
                                            <>
                                                <ClipboardList size={15} className="text-white" />
                                                <span className="text-white">Als Auftrag ins Auftragsbuch</span>
                                            </>
                                        )}
                                    </button>
                                </div>

                                {/* Aktuelle Zonen-Einordnung zum aktuellen Kurs (strikt getrennt: Kaufzonen vs. Verkaufszonen) */}
                                {selectedStock && selectedRadarItem && (() => {
                                    const normVal = (v: number) => (selectedStock.currency === 'GBp' ? v / 100 : v);
                                    const zoneCurr = selectedRadarItem.displayCurrency || (simCurrency === 'GBp' ? 'GBP' : simCurrency || 'CHF');
                                    const curLiveNorm = normVal(selectedRadarItem.currentPrice);

                                    if (mode === 'buy') {
                                        const z1 = selectedRadarItem.supportZones.find(z => z.id === 'zone1');
                                        const z2 = selectedRadarItem.supportZones.find(z => z.id === 'zone2');
                                        const z3 = selectedRadarItem.supportZones.find(z => z.id === 'zone3');

                                        const applyBuyZonePrice = (rawTarget: number) => {
                                            const clean = parseFloat(normVal(rawTarget).toFixed(2));
                                            updateSimulatorState({
                                                mode: 'buy',
                                                price: clean,
                                                buyPrice: clean
                                            });
                                        };

                                        // Welche Kaufzone gehört zum aktuell gewählten Kaufpreis (A / B / C / M / manuell / Kurs)?
                                        const evalBuyPrice = price > 0 ? price : curLiveNorm;
                                        const z1Max = z1 ? normVal(z1.maxPrice) : null;
                                        const z2Max = z2 ? normVal(z2.maxPrice) : null;
                                        const z3Max = z3 ? normVal(z3.maxPrice) : null;

                                        let activeBuyZone: 1 | 2 | 3 | null = null;
                                        if (evalBuyPrice > 0) {
                                            if (z3Max !== null && evalBuyPrice <= z3Max) {
                                                activeBuyZone = 3;
                                            } else if (z2Max !== null && evalBuyPrice <= z2Max) {
                                                activeBuyZone = 2;
                                            } else if (z1Max !== null && evalBuyPrice <= z1Max) {
                                                activeBuyZone = 1;
                                            }
                                        }

                                        // Klarer Kauf-Abstand im aktivierten Feld (aktueller Kurs vs. gewählter Kaufpreis)
                                        const formatBuyZoneSub = (z: NonNullable<typeof z1>, isActive: boolean) => {
                                            if (isActive && curLiveNorm > 0 && evalBuyPrice > 0) {
                                                if (curLiveNorm <= evalBuyPrice) {
                                                    const underPct = ((curLiveNorm - evalBuyPrice) / evalBuyPrice) * 100;
                                                    return underPct <= -0.05
                                                        ? `Kauf Ziel erreicht · ${underPct.toFixed(1)} %`
                                                        : 'Kauf Ziel erreicht';
                                                }
                                                const distToBuyPct = ((evalBuyPrice - curLiveNorm) / curLiveNorm) * 100;
                                                return `Noch ${distToBuyPct.toFixed(1)} % bis Kauf`;
                                            }
                                            if (z.status === 'in_range') return 'Kurs in Zone';
                                            if (z.status === 'below') return 'Unterschritten';
                                            return `Noch ${z.distancePct > 0 ? '+' : ''}${z.distancePct.toFixed(1)} %`;
                                        };

                                        const buyTiles = [
                                            z1 ? {
                                                key: 'z1',
                                                label: 'Zone 1 · Einstieg',
                                                active: activeBuyZone === 1,
                                                range: `${normVal(z1.minPrice).toFixed(2)} – ${normVal(z1.maxPrice).toFixed(2)} ${zoneCurr}`,
                                                sub: formatBuyZoneSub(z1, activeBuyZone === 1),
                                                activeCls: 'bg-teal-500/20 border-teal-500 ring-1 ring-teal-500/50 text-teal-300',
                                                idleCls: 'bg-background/60 border-border/70 hover:border-teal-500/50 text-foreground',
                                                labelCls: 'text-teal-400',
                                                subActiveCls: 'text-teal-300',
                                                onClick: () => applyBuyZonePrice(z1.targetPrice),
                                                title: `Kaufzone 1 · Zielkurs ${normVal(z1.targetPrice).toFixed(2)} ${zoneCurr} als Kaufpreis übernehmen`
                                            } : null,
                                            z2 ? {
                                                key: 'z2',
                                                label: 'Zone 2 · Nachkauf',
                                                active: activeBuyZone === 2,
                                                range: `${normVal(z2.minPrice).toFixed(2)} – ${normVal(z2.maxPrice).toFixed(2)} ${zoneCurr}`,
                                                sub: formatBuyZoneSub(z2, activeBuyZone === 2),
                                                activeCls: 'bg-amber-500/20 border-amber-500 ring-1 ring-amber-500/50 text-amber-300',
                                                idleCls: 'bg-background/60 border-border/70 hover:border-amber-500/50 text-foreground',
                                                labelCls: 'text-amber-400',
                                                subActiveCls: 'text-amber-300',
                                                onClick: () => applyBuyZonePrice(z2.targetPrice),
                                                title: `Kaufzone 2 · Zielkurs ${normVal(z2.targetPrice).toFixed(2)} ${zoneCurr} als Kaufpreis übernehmen`
                                            } : null,
                                            z3 ? {
                                                key: 'z3',
                                                label: 'Zone 3 · Crash',
                                                active: activeBuyZone === 3,
                                                range: `≤ ${normVal(z3.maxPrice).toFixed(2)} ${zoneCurr}`,
                                                sub: formatBuyZoneSub(z3, activeBuyZone === 3),
                                                activeCls: 'bg-rose-500/20 border-rose-500 ring-1 ring-rose-500/50 text-rose-300',
                                                idleCls: 'bg-background/60 border-border/70 hover:border-rose-500/50 text-foreground',
                                                labelCls: 'text-rose-400',
                                                subActiveCls: 'text-rose-300',
                                                onClick: () => applyBuyZonePrice(z3.targetPrice),
                                                title: `Kaufzone 3 · Zielkurs ${normVal(z3.targetPrice).toFixed(2)} ${zoneCurr} als Kaufpreis übernehmen`
                                            } : null
                                        ].filter((t): t is NonNullable<typeof t> => t !== null);

                                        return (
                                            <div className="p-3.5 rounded-xl bg-muted/40 border border-border/70 space-y-2.5">
                                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                                    <span className="text-sm font-bold text-foreground flex items-center gap-1.5">
                                                        <Radar className="size-4 text-emerald-400 shrink-0" />
                                                        <span>Aktuelle Kaufzonen</span>
                                                    </span>
                                                </div>

                                                {buyTiles.length > 0 && (
                                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                                        {buyTiles.map(tile => (
                                                            <button
                                                                key={tile.key}
                                                                type="button"
                                                                onClick={tile.onClick}
                                                                title={tile.title}
                                                                className={cn(
                                                                    "p-3 rounded-lg border text-left transition-all cursor-pointer active:scale-[0.98] flex flex-col gap-1",
                                                                    tile.active ? tile.activeCls : tile.idleCls
                                                                )}
                                                            >
                                                                <div className="flex items-center justify-between gap-1">
                                                                    <span className={cn("text-[13px] font-bold truncate", tile.labelCls)}>{tile.label}</span>
                                                                    {tile.active && (
                                                                        <span className="size-2 rounded-full bg-current shrink-0 animate-pulse" />
                                                                    )}
                                                                </div>
                                                                <div className="text-sm font-mono font-bold text-foreground tabular-nums truncate">
                                                                    {tile.range}
                                                                </div>
                                                                <div className={cn(
                                                                    "text-[13px] font-mono font-semibold tabular-nums",
                                                                    tile.active ? tile.subActiveCls : "text-foreground/85"
                                                                )}>
                                                                    {tile.sub}
                                                                </div>
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    }

                                    // VERKAUFEN-MODUS: Nur Verkaufszonen & Verkaufs-Status
                                    const sellLimitsInfo = getStockLimits(selectedStock, rates);
                                    const activeFvProfile: 'conservative' | 'quality' | 'risk' | 'manual' =
                                        selectedRadarItem.effectiveSellLimit &&
                                        (selectedRadarItem.sellLimitType === 'conservative' ||
                                            selectedRadarItem.sellLimitType === 'quality' ||
                                            selectedRadarItem.sellLimitType === 'risk')
                                            ? selectedRadarItem.sellLimitType
                                            : selectedRadarItem.fairValueMode;

                                    const matchedFvRaw =
                                        activeFvProfile === 'conservative'
                                            ? (sellLimitsInfo.fvA || selectedRadarItem.fairValue)
                                            : activeFvProfile === 'quality'
                                                ? (sellLimitsInfo.fvB || selectedRadarItem.fairValue)
                                                : activeFvProfile === 'risk'
                                                    ? (sellLimitsInfo.fvC || selectedRadarItem.fairValue)
                                                    : selectedRadarItem.fairValue;
                                    const fvRaw = matchedFvRaw && matchedFvRaw > 0 ? matchedFvRaw : null;
                                    const fvNorm = fvRaw ? normVal(fvRaw) : null;
                                    const fvGapFromLivePct = fvNorm && curLiveNorm > 0
                                        ? ((curLiveNorm - fvNorm) / fvNorm) * 100
                                        : null;
                                    const fvProfileTheme =
                                        activeFvProfile === 'quality'
                                            ? {
                                                label: 'Fairer Wert · B',
                                                activeCls: 'bg-purple-500/20 border-purple-500 ring-1 ring-purple-500/50 text-purple-300',
                                                idleCls: 'bg-background/60 border-border/70 hover:border-purple-500/50 text-foreground',
                                                labelCls: 'text-purple-400',
                                                subActiveCls: 'text-purple-300'
                                            }
                                            : activeFvProfile === 'risk'
                                                ? {
                                                    label: 'Fairer Wert · C',
                                                    activeCls: 'bg-amber-500/20 border-amber-500 ring-1 ring-amber-500/50 text-amber-300',
                                                    idleCls: 'bg-background/60 border-border/70 hover:border-amber-500/50 text-foreground',
                                                    labelCls: 'text-amber-400',
                                                    subActiveCls: 'text-amber-300'
                                                }
                                                : activeFvProfile === 'manual'
                                                    ? {
                                                        label: 'Fairer Wert · M',
                                                        activeCls: 'bg-pink-500/20 border-pink-500 ring-1 ring-pink-500/50 text-pink-300',
                                                        idleCls: 'bg-background/60 border-border/70 hover:border-pink-500/50 text-foreground',
                                                        labelCls: 'text-pink-400',
                                                        subActiveCls: 'text-pink-300'
                                                    }
                                                    : {
                                                        label: 'Fairer Wert · A',
                                                        activeCls: 'bg-blue-500/20 border-blue-500 ring-1 ring-blue-500/50 text-blue-300',
                                                        idleCls: 'bg-background/60 border-border/70 hover:border-blue-500/50 text-foreground',
                                                        labelCls: 'text-blue-400',
                                                        subActiveCls: 'text-blue-300'
                                                    };

                                    const sellTargetRaw = selectedRadarItem.effectiveSellLimit
                                        || (fvRaw ? fvRaw * 1.25 : null);
                                    const sellTargetNorm = sellTargetRaw ? normVal(sellTargetRaw) : null;
                                    const sellDistPct = sellTargetNorm && curLiveNorm > 0
                                        ? ((sellTargetNorm - curLiveNorm) / curLiveNorm) * 100
                                        : null;

                                    const approachLowRaw = selectedRadarItem.effectiveSellLimit
                                        ? selectedRadarItem.effectiveSellLimit * 0.93
                                        : (fvRaw ? fvRaw * 1.20 : null);
                                    const approachHighRaw = selectedRadarItem.effectiveSellLimit
                                        ? selectedRadarItem.effectiveSellLimit
                                        : (fvRaw ? fvRaw * 1.30 : null);
                                    const approachMidRaw = approachLowRaw && approachHighRaw ? (approachLowRaw + approachHighRaw) / 2 : null;
                                    const approachDistPct = approachLowRaw && curLiveNorm > 0
                                        ? ((normVal(approachLowRaw) - curLiveNorm) / curLiveNorm) * 100
                                        : null;

                                    const sellTargetLabel = selectedRadarItem.effectiveSellLimit
                                        ? (selectedRadarItem.sellLimitType === 'conservative'
                                            ? 'Ziel · VK A'
                                            : selectedRadarItem.sellLimitType === 'quality'
                                                ? 'Ziel · VK B'
                                                : selectedRadarItem.sellLimitType === 'risk'
                                                    ? 'Ziel · VK C'
                                                    : selectedRadarItem.sellLimitType === 'manual'
                                                        ? 'Ziel · VK M'
                                                        : 'Ziel · Verkauf')
                                        : 'Ziel · FW +25 %';

                                    const isOverFairOnly = Boolean(
                                        selectedRadarItem.sellStatus === null &&
                                        fvRaw &&
                                        selectedRadarItem.currentPrice >= fvRaw
                                    );

                                    const applySellZonePrice = (rawTarget: number) => {
                                        const clean = parseFloat(normVal(rawTarget).toFixed(2));
                                        updateSimulatorState({
                                            mode: 'sell',
                                            price: clean,
                                            sellPrice: clean
                                        });
                                    };

                                    const sellTargetTheme =
                                        selectedRadarItem.effectiveSellLimit && selectedRadarItem.sellLimitType === 'conservative'
                                            ? {
                                                activeCls: 'bg-blue-500/20 border-blue-500 ring-1 ring-blue-500/50 text-blue-300',
                                                idleCls: 'bg-background/60 border-border/70 hover:border-blue-500/50 text-foreground',
                                                labelCls: 'text-blue-400',
                                                statusCls: 'text-blue-400 font-semibold'
                                            }
                                            : selectedRadarItem.effectiveSellLimit && selectedRadarItem.sellLimitType === 'quality'
                                                ? {
                                                    activeCls: 'bg-purple-500/20 border-purple-500 ring-1 ring-purple-500/50 text-purple-300',
                                                    idleCls: 'bg-background/60 border-border/70 hover:border-purple-500/50 text-foreground',
                                                    labelCls: 'text-purple-400',
                                                    statusCls: 'text-purple-400 font-semibold'
                                                }
                                                : selectedRadarItem.effectiveSellLimit && selectedRadarItem.sellLimitType === 'risk'
                                                    ? {
                                                        activeCls: 'bg-amber-500/20 border-amber-500 ring-1 ring-amber-500/50 text-amber-300',
                                                        idleCls: 'bg-background/60 border-border/70 hover:border-amber-500/50 text-foreground',
                                                        labelCls: 'text-amber-400',
                                                        statusCls: 'text-amber-400 font-semibold'
                                                    }
                                                    : selectedRadarItem.effectiveSellLimit && selectedRadarItem.sellLimitType === 'manual'
                                                        ? {
                                                            activeCls: 'bg-pink-500/20 border-pink-500 ring-1 ring-pink-500/50 text-pink-300',
                                                            idleCls: 'bg-background/60 border-border/70 hover:border-pink-500/50 text-foreground',
                                                            labelCls: 'text-pink-400',
                                                            statusCls: 'text-pink-400 font-semibold'
                                                        }
                                                        : {
                                                            activeCls: 'bg-orange-500/20 border-orange-500 ring-1 ring-orange-500/50 text-orange-300',
                                                            idleCls: 'bg-background/60 border-border/70 hover:border-orange-500/50 text-foreground',
                                                            labelCls: 'text-orange-400',
                                                            statusCls: 'text-orange-400 font-semibold'
                                                        };

                                    const sellTiles = [
                                        fvRaw && fvNorm ? {
                                            key: 'fv',
                                            label: fvProfileTheme.label,
                                            active: isOverFairOnly,
                                            range: `${fvNorm.toFixed(2)} ${zoneCurr}`,
                                            sub: fvGapFromLivePct !== null
                                                ? (fvGapFromLivePct >= 0
                                                    ? `Überschritten · +${fvGapFromLivePct.toFixed(1)} %`
                                                    : `Darunter · ${fvGapFromLivePct.toFixed(1)} %`)
                                                : '—',
                                            activeCls: fvProfileTheme.activeCls,
                                            idleCls: fvProfileTheme.idleCls,
                                            labelCls: fvProfileTheme.labelCls,
                                            subActiveCls: fvProfileTheme.subActiveCls,
                                            onClick: () => applySellZonePrice(fvRaw),
                                            title: `${fvProfileTheme.label} (${fvNorm.toFixed(2)} ${zoneCurr}) als Verkaufspreis übernehmen`
                                        } : null,
                                        approachLowRaw && approachHighRaw && approachMidRaw ? {
                                            key: 'approach',
                                            label: 'Verkauf Anlauf',
                                            active: selectedRadarItem.sellStatus === 'approaching',
                                            range: `${normVal(approachLowRaw).toFixed(2)} – ${normVal(approachHighRaw).toFixed(2)} ${zoneCurr}`,
                                            sub: selectedRadarItem.sellStatus === 'approaching'
                                                ? (selectedRadarItem.sellSource === 'limit' && selectedRadarItem.sellGapPct !== null
                                                    ? `Aktiv · noch ${Math.abs(selectedRadarItem.sellGapPct).toFixed(1)} %`
                                                    : 'Aktiv')
                                                : selectedRadarItem.sellStatus === 'reached'
                                                    ? 'Überschritten'
                                                    : approachDistPct !== null
                                                        ? `Noch ${approachDistPct >= 0 ? '+' : ''}${approachDistPct.toFixed(1)} %`
                                                        : '—',
                                            activeCls: 'bg-orange-500/20 border-orange-500 ring-1 ring-orange-500/50 text-orange-300',
                                            idleCls: 'bg-background/60 border-border/70 hover:border-orange-500/50 text-foreground',
                                            labelCls: 'text-orange-400',
                                            subActiveCls: 'text-orange-300',
                                            onClick: () => applySellZonePrice(approachMidRaw),
                                            title: `Anlauf-Kurs ${normVal(approachMidRaw).toFixed(2)} ${zoneCurr} als Verkaufspreis übernehmen`
                                        } : null,
                                        sellTargetRaw && sellTargetNorm ? {
                                            key: 'target',
                                            label: sellTargetLabel,
                                            active: selectedRadarItem.sellStatus === 'reached',
                                            range: `${sellTargetNorm.toFixed(2)} ${zoneCurr}`,
                                            sub: selectedRadarItem.sellStatus === 'reached'
                                                ? (selectedRadarItem.sellSource === 'limit' && selectedRadarItem.sellGapPct !== null && selectedRadarItem.sellGapPct >= 0.05
                                                    ? `Verkauf Ziel erreicht · +${selectedRadarItem.sellGapPct.toFixed(1)} %`
                                                    : selectedRadarItem.sellSource === 'valuation' && selectedRadarItem.fairValueGapPct !== null
                                                        ? `Verkauf Ziel erreicht · +${selectedRadarItem.fairValueGapPct.toFixed(0)} %`
                                                        : 'Verkauf Ziel erreicht')
                                                : sellDistPct !== null
                                                    ? `Noch ${sellDistPct >= 0 ? '+' : ''}${sellDistPct.toFixed(1)} %`
                                                    : '—',
                                            activeCls: sellTargetTheme.activeCls,
                                            idleCls: sellTargetTheme.idleCls,
                                            labelCls: sellTargetTheme.labelCls,
                                            subActiveCls: sellTargetTheme.labelCls,
                                            onClick: () => applySellZonePrice(sellTargetRaw),
                                            title: `Verkaufsziel ${sellTargetNorm.toFixed(2)} ${zoneCurr} als Verkaufspreis übernehmen`
                                        } : null
                                    ].filter((t): t is NonNullable<typeof t> => t !== null);

                                    return (
                                        <div className="p-3.5 rounded-xl bg-muted/40 border border-border/70 space-y-2.5">
                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                                <span className="text-sm font-bold text-foreground flex items-center gap-1.5">
                                                    <Radar className="size-4 text-orange-400 shrink-0" />
                                                    <span>Aktuelle Verkaufszonen</span>
                                                </span>
                                            </div>

                                            {sellTiles.length > 0 && (
                                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                                    {sellTiles.map(tile => (
                                                        <button
                                                            key={tile.key}
                                                            type="button"
                                                            onClick={tile.onClick}
                                                            title={tile.title}
                                                            className={cn(
                                                                "p-3 rounded-lg border text-left transition-all cursor-pointer active:scale-[0.98] flex flex-col gap-1",
                                                                tile.active ? tile.activeCls : tile.idleCls
                                                            )}
                                                        >
                                                            <div className="flex items-center justify-between gap-1">
                                                                <span className={cn("text-[13px] font-bold truncate", tile.labelCls)}>{tile.label}</span>
                                                                {tile.active && (
                                                                    <span className="size-2 rounded-full bg-current shrink-0 animate-pulse" />
                                                                )}
                                                            </div>
                                                            <div className="text-sm font-mono font-bold text-foreground tabular-nums truncate">
                                                                {tile.range}
                                                            </div>
                                                            <div className={cn(
                                                                "text-[13px] font-mono font-semibold tabular-nums",
                                                                tile.active ? tile.subActiveCls : "text-foreground/85"
                                                            )}>
                                                                {tile.sub}
                                                            </div>
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })()}
                            </div>

                            <div className="space-y-2.5">
                                {/* Advanced Fees Section */}
                                {fees.showAdvanced && (
                                    <div className="bg-muted/40 p-2.5 rounded-md space-y-2 border border-slate-300 dark:border-slate-700/80 animate-in fade-in slide-in-from-top-2">
                                        {activeBrokerPreset && (
                                            <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-md bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 text-xs">
                                                <span className="font-semibold text-blue-800 dark:text-blue-300 whitespace-nowrap">
                                                    Tarif {activeBrokerPreset.name}
                                                </span>
                                                <span className="text-slate-600 dark:text-slate-300 text-right tabular-nums">
                                                    {activeBrokerPreset.detailLabel}
                                                </span>
                                            </div>
                                        )}
                                        {/* Fee Currency Toggle - Only if foreign stock */}
                                        {simCurrency !== 'CHF' && (
                                            <div className="flex justify-end items-center gap-2 mb-1">
                                                <span className="text-xs uppercase text-muted-foreground mr-1">Gebühren in:</span>
                                                <div className="flex bg-background border border-slate-300 dark:border-slate-700/80 rounded p-0.5">
                                                    <button
                                                        onClick={() => updateSimulatorState({ fees: { ...fees, feeCurrency: 'CHF' } })}
                                                        className={`h-6 px-2 py-0 inline-flex items-center justify-center leading-normal text-xs rounded transition-colors cursor-pointer ${!fees.feeCurrency || fees.feeCurrency === 'CHF' ? 'bg-primary text-primary-foreground font-bold' : 'text-muted-foreground hover:text-foreground'}`}
                                                    >
                                                        CHF
                                                    </button>
                                                    <button
                                                        onClick={() => updateSimulatorState({ fees: { ...fees, feeCurrency: 'NATIVE' } })}
                                                        className={`h-6 px-2 py-0 inline-flex items-center justify-center leading-normal text-xs rounded transition-colors cursor-pointer ${fees.feeCurrency === 'NATIVE' ? 'bg-primary text-primary-foreground font-bold' : 'text-muted-foreground hover:text-foreground'}`}
                                                    >
                                                        {simCurrency === 'GBp' ? 'GBP' : simCurrency}
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                        {isCrypto ? (
                                            <div className="space-y-2.5">
                                                <div className="space-y-1">
                                                    <label className="text-xs uppercase text-amber-500 font-semibold block">Krypto-Gebühren</label>
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {[
                                                            { label: 'Kraken Maker 0.25%', pct: 0.25 },
                                                            { label: 'Kraken Taker 0.40%', pct: 0.40 },
                                                            { label: 'Ohne Gebühr 0%', pct: 0 }
                                                        ].map(preset => {
                                                            const isActive = Math.abs((fees.courtagePercent || 0) - preset.pct) < 0.001 && (fees.courtageMin || 0) === 0 && (fees.stampDutyPercent || 0) === 0 && (fees.exchangeFee || 0) === 0;
                                                            return (
                                                                <button
                                                                    key={preset.label}
                                                                    type="button"
                                                                    onClick={() => updateSimulatorState({
                                                                        fees: {
                                                                            ...fees,
                                                                            courtagePercent: preset.pct,
                                                                            courtageMin: 0,
                                                                            stampDutyPercent: 0,
                                                                            exchangeFee: 0,
                                                                            fxMarkupPercent: 0
                                                                        }
                                                                    })}
                                                                    className={cn(
                                                                        "h-7 flex-1 px-2 py-0 inline-flex items-center justify-center leading-none text-xs border rounded-md transition-colors whitespace-nowrap cursor-pointer",
                                                                        isActive
                                                                            ? "bg-amber-600 text-white border-amber-700 font-bold shadow-sm"
                                                                            : "bg-background hover:bg-muted text-foreground border-input"
                                                                    )}
                                                                >
                                                                    {preset.label}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                                <div className="flex items-center justify-between gap-4">
                                                    <label className="text-xs uppercase text-muted-foreground whitespace-nowrap">Trading-Gebühr %</label>
                                                    <LocalNumberInput
                                                        step="0.01"
                                                        value={fees.courtagePercent}
                                                        onChange={(val) => updateSimulatorState({
                                                            fees: { ...fees, courtagePercent: val, courtageMin: 0, stampDutyPercent: 0, exchangeFee: 0, fxMarkupPercent: 0 }
                                                        })}
                                                        className="w-24 px-2 py-1 text-sm rounded border border-input bg-background text-foreground text-right font-mono tabular-nums no-spinner"
                                                    />
                                                </div>
                                            </div>
                                        ) : (
                                            <>
                                        <div className="grid grid-cols-2 gap-3">
                                            <div className="space-y-1">
                                                <label className="text-xs uppercase text-muted-foreground">Courtage %</label>
                                                <LocalNumberInput
                                                    step="0.01"
                                                    value={fees.courtagePercent}
                                                    onChange={(val) => updateSimulatorState({ fees: { ...fees, courtagePercent: val } })}
                                                    className="w-full px-2 py-1 text-sm rounded border border-slate-300 dark:border-slate-700/80 bg-background text-foreground text-right tabular-nums no-spinner"
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-xs uppercase text-muted-foreground">Min. {displayFeeCurrency}</label>
                                                <LocalNumberInput
                                                    value={fees.courtageMin}
                                                    onChange={(val) => updateSimulatorState({ fees: { ...fees, courtageMin: val } })}
                                                    className="w-full px-2 py-1 text-sm rounded border border-slate-300 dark:border-slate-700/80 bg-background text-foreground text-right tabular-nums no-spinner"
                                                />
                                            </div>
                                        </div>

                                        <div className="space-y-1">
                                            <label className="text-xs uppercase text-muted-foreground block">Stempelsteuer</label>
                                            <div className="flex gap-2">
                                                <button
                                                    onClick={() => updateSimulatorState({ fees: { ...fees, stampDutyPercent: 0.075 } })}
                                                    className={`flex-1 py-1.5 text-xs border rounded transition-colors flex items-center justify-center gap-2 cursor-pointer ${fees.stampDutyPercent === 0.075
                                                        ? 'bg-red-600 text-white border-red-700 font-bold shadow-sm'
                                                        : 'bg-background hover:bg-muted text-foreground border-slate-300 dark:border-slate-700/80'
                                                        }`}
                                                >
                                                    {/* Swiss Cross SVG */}
                                                    <svg width="14" height="14" viewBox="0 0 32 32" className="shrink-0">
                                                        {fees.stampDutyPercent !== 0.075 && <rect width="32" height="32" fill="#D52B1E" rx="4" />}
                                                        <path d="M13 6h6v7h7v6h-7v7h-6v-7h-7v-6h7z" fill={fees.stampDutyPercent === 0.075 ? "currentColor" : "white"} />
                                                    </svg>
                                                    Schweiz 0.075%
                                                </button>
                                                <button
                                                    onClick={() => updateSimulatorState({ fees: { ...fees, stampDutyPercent: 0.15 } })}
                                                    className={`flex-1 py-1.5 text-xs border rounded transition-colors flex items-center justify-center gap-2 cursor-pointer ${fees.stampDutyPercent === 0.15
                                                        ? 'bg-blue-600 text-white border-blue-700 font-bold shadow-sm'
                                                        : 'bg-background hover:bg-muted text-foreground border-slate-300 dark:border-slate-700/80'
                                                        }`}
                                                >
                                                    {/* Earth Icon (SVG) */}
                                                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                                                        <circle cx="12" cy="12" r="10"></circle>
                                                        <line x1="2" y1="12" x2="22" y2="12"></line>
                                                        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1 4-10 15.3 15.3 0 0 1 4-10z"></path>
                                                    </svg>
                                                    Ausland 0.15%
                                                </button>
                                                <button
                                                    onClick={() => updateSimulatorState({ fees: { ...fees, stampDutyPercent: 0.65 } })}
                                                    className={`flex-1 py-1.5 text-xs border rounded transition-colors flex items-center justify-center gap-2 cursor-pointer ${fees.stampDutyPercent === 0.65
                                                        ? 'bg-indigo-600 text-white border-indigo-700 font-bold shadow-sm'
                                                        : 'bg-background hover:bg-muted text-foreground border-slate-300 dark:border-slate-700/80'
                                                        }`}
                                                    title="UK SDRT 0.50 % + CH Stempel 0.15 %"
                                                >
                                                    🇬🇧 UK+CH 0.65%
                                                </button>
                                            </div>
                                        </div>

                                        <div className="flex items-center justify-between gap-4">
                                            <label className="text-xs uppercase text-muted-foreground whitespace-nowrap">Börsengebühren</label>
                                            <LocalNumberInput
                                                step="0.01"
                                                value={fees.exchangeFee}
                                                onChange={(val) => updateSimulatorState({ fees: { ...fees, exchangeFee: val } })}
                                                className="w-24 px-2 py-1 text-sm rounded border border-slate-300 dark:border-slate-700/80 bg-background text-foreground text-right tabular-nums no-spinner"
                                            />
                                        </div>

                                        <div className="flex items-center justify-between gap-4">
                                            <label className="text-xs uppercase text-muted-foreground whitespace-nowrap">FX Marge %</label>
                                            <LocalNumberInput
                                                step="0.01"
                                                value={fees.fxMarkupPercent || 0}
                                                onChange={(val) => updateSimulatorState({ fees: { ...fees, fxMarkupPercent: val } })}
                                                className="w-24 px-2 py-1 text-sm rounded border border-slate-300 dark:border-slate-700/80 bg-background text-foreground text-right tabular-nums no-spinner"
                                                title="Wechselkurs-Aufschlag der Bank – typisch 0.25 % bis 1.50 %"
                                            />
                                        </div>
                                            </>
                                        )}

                                        {/* Distribution Policy Toggle (Specific for ETFs) */}
                                        {((!selectedStockId || selectedStockId === 'new') && simulatorState.simType === 'etf') && (
                                            <div className="flex items-center justify-between gap-4 pt-1">
                                                <label className="text-xs uppercase text-muted-foreground whitespace-nowrap">Ausschüttung</label>
                                                <div className="flex bg-background border border-input rounded-md p-0.5 gap-0.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => updateSimulatorState({ simDistributionPolicy: 'distributing', simFrequency: frequency || 'quarterly' })}
                                                        className={cn(
                                                            "h-7 px-2.5 inline-flex items-center justify-center leading-none py-0 text-xs rounded transition-colors cursor-pointer",
                                                            !isAccumulating
                                                                ? "bg-primary text-primary-foreground font-bold"
                                                                : "text-muted-foreground hover:text-foreground"
                                                        )}
                                                    >
                                                        Ausschüttend
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => updateSimulatorState({ simDistributionPolicy: 'accumulating', dividend: 0 })}
                                                        className={cn(
                                                            "h-7 px-2.5 inline-flex items-center justify-center leading-none py-0 text-xs rounded transition-colors cursor-pointer",
                                                            isAccumulating
                                                                ? "bg-amber-500 text-white font-bold"
                                                                : "text-muted-foreground hover:text-foreground"
                                                        )}
                                                    >
                                                        Thesaurierend
                                                    </button>
                                                </div>
                                            </div>
                                        )}

                                        {/* Removed redundant 'Total Gebühren' display as per user request (lower breakdown is sufficient) */}
                                        {/* 
                                    <div className="pt-2 border-t border-border/50 flex justify-between items-center">
                                        <span className="text-xs text-muted-foreground">Total Gebühren</span>
                                        <div className="text-right">
                                            {fees.feeCurrency === 'NATIVE' && (
                                                <div className="text-xs font-mono text-muted-foreground mb-1">
                                                    -{(totalFeesInFeeCurrency).toFixed(2)} {displayFeeCurrency}
                                                </div>
                                            )}
                                            <span className="text-sm font-bold text-red-500">-{totalFees.toFixed(2)} CHF</span>
                                        </div>
                                    </div> 
                                    */}
                                    </div>
                                )}

                                {/* Results / Breakdown */}
                                <div className="space-y-2 pt-0.5">
                                    <div className="p-2.5 bg-muted rounded-md space-y-1.5 text-xs">
                                        <div className="flex justify-between items-center">
                                            <span className="text-muted-foreground">Volumen {displayNativeCurrency}:</span>
                                            <span className="font-mono font-medium tabular-nums">
                                                {(simCurrency === 'GBp' ? volumeNative / 100 : volumeNative).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {displayNativeCurrency}
                                            </span>
                                        </div>
                                        <div className="flex justify-between items-center text-muted-foreground">
                                            <span>Volumen CHF:</span>
                                            <span className="font-mono tabular-nums">{volumeCHF.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF</span>
                                        </div>

                                        {/* FX Rate Info */}
                                        {simCurrency !== 'CHF' && (
                                            <div className="flex justify-between items-center text-muted-foreground pt-0.5">
                                                <span>Wechselkurs:</span>
                                                <div className="flex flex-col items-end">
                                                    <span className="line-through opacity-50 text-xs tabular-nums">
                                                        {convertToCHF(1, simCurrency, rates).toFixed(4)}
                                                    </span>
                                                    <span className={cn("tabular-nums", mode === 'buy' ? 'text-red-400' : 'text-orange-400')}>
                                                        {(getCHF(1, simCurrency)).toFixed(4)}
                                                        <span className="text-xs ml-1">+{fees.fxMarkupPercent || 0}%</span>
                                                    </span>
                                                </div>
                                            </div>
                                        )}

                                        <div className="h-px bg-border my-1" />
                                        <div className="space-y-0.5">
                                            <div className="flex justify-between">
                                                <span>Courtage:</span>
                                                <span className="text-red-500 font-mono tabular-nums">
                                                    {mode === 'buy' ? '+' : '-'} {calcCourtage.toFixed(2)} {displayFeeCurrency}
                                                </span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span>Stempelsteuer:</span>
                                                <span className="text-red-500 font-mono tabular-nums">
                                                    {mode === 'buy' ? '+' : '-'} {calcStamp.toFixed(2)} {displayFeeCurrency}
                                                </span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span>Börsengebühr:</span>
                                                <span className="text-red-500 font-mono tabular-nums">
                                                    {mode === 'buy' ? '+' : '-'} {fees.exchangeFee.toFixed(2)} {displayFeeCurrency}
                                                </span>
                                            </div>
                                            {/* Total Fees in selected fee currency */}
                                            <div className="flex justify-between pt-1 border-t border-border/50 mt-1 font-semibold">
                                                <span>Total Gebühren {displayFeeCurrency}:</span>
                                                <span className="text-red-500 font-mono tabular-nums">
                                                    {mode === 'buy' ? '+' : '-'} {totalFeesInFeeCurrency.toFixed(2)} {displayFeeCurrency}
                                                </span>
                                            </div>
                                            {fees.feeCurrency === 'NATIVE' && displayFeeCurrency !== 'CHF' && (
                                                <div className="flex justify-between text-xs text-muted-foreground/80 pt-0.5">
                                                    <span className="italic pl-1">↳ entspricht ca. Gegenwert in CHF:</span>
                                                    <span className="font-mono text-muted-foreground tabular-nums">~ {totalFees.toFixed(2)} CHF</span>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Field 1: Investition Total */}
                                    <div className="p-2.5 px-3 bg-blue-600 text-white rounded-lg space-y-1 text-xs shadow-sm">
                                        <div className="flex justify-between items-center w-full">
                                            <span className="font-semibold text-white">
                                                {mode === 'buy' ? 'Investition Total' : 'Netto Erlös'}
                                            </span>
                                            <span className="text-xl font-bold text-white leading-tight tabular-nums">
                                                {(mode === 'buy' ? totalInvestCHF : totalProceedsCHF).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                            </span>
                                        </div>
                                        <div className="flex flex-wrap justify-between items-center gap-2 w-full text-xs text-white/95 pt-1 border-t border-white/20">
                                            <span className="whitespace-nowrap">
                                                inkl. {totalFees.toFixed(2)} CHF Gebühren
                                            </span>
                                            {mode === 'buy' && shares > 0 && price > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const ownedPos = selectedStock
                                                            ? positions.find(p => String(p.stockId) === String(selectedStock.id) && p.shares > 0)
                                                            : undefined;
                                                        const divPerShareDisplay = isAccumulating
                                                            ? 0
                                                            : (isGBp ? dividend / 100 : dividend);
                                                        const payload: TargetSellTransferPayload = {
                                                            ts: Date.now(),
                                                            stockId: selectedStock?.id || '',
                                                            positionId: ownedPos?.id || '',
                                                            name: selectedStock?.name || simName || '',
                                                            symbol: selectedStock?.symbol || simSymbol || '',
                                                            isin: selectedStock?.isin || simIsin || '',
                                                            currency: displayNativeCurrency,
                                                            rawCurrency: simCurrency || selectedStock?.currency || 'CHF',
                                                            type: (selectedStock?.type || simulatorState.simType || 'stock') as TargetSellTransferPayload['type'],
                                                            distributionPolicy: isAccumulating ? 'accumulating' : 'distributing',
                                                            frequency: isAccumulating ? undefined : frequency,
                                                            shares,
                                                            buyPrice: isGBp ? price / 100 : price,
                                                            dividendPerShare: Number.isFinite(divPerShareDisplay) && divPerShareDisplay > 0 ? divPerShareDisplay : 0,
                                                            taxRate,
                                                            broker: simBroker || ownedPos?.broker || '',
                                                            fees: {
                                                                courtagePercent: fees.courtagePercent,
                                                                courtageMin: fees.courtageMin,
                                                                stampDutyPercent: fees.stampDutyPercent,
                                                                exchangeFee: fees.exchangeFee,
                                                                fxMarkupPercent: fees.fxMarkupPercent || 0,
                                                                feeCurrency: fees.feeCurrency || 'CHF'
                                                            }
                                                        };
                                                        try {
                                                            localStorage.setItem(TARGET_SELL_TRANSFER_KEY, JSON.stringify(payload));
                                                            const curShare = ['CHF', 'USD', 'EUR', 'GBP'].includes(displayNativeCurrency) ? displayNativeCurrency : 'USD';
                                                            const buyPriceDisplay = isGBp ? price / 100 : price;
                                                            localStorage.setItem('finanz_rechner_share_calc', JSON.stringify({
                                                                selectedStockId: selectedStock ? selectedStock.id : '',
                                                                amount: String(Number((shares * buyPriceDisplay).toFixed(2))),
                                                                price: String(Number(buyPriceDisplay.toFixed(4))),
                                                                currency: curShare,
                                                                budgetInChf: false
                                                            }));
                                                        } catch {}
                                                        navigate('/exchange-rates?from=calculator&focus=gain-calc');
                                                    }}
                                                    title="Im Gewinn Rechner den nötigen Verkaufskurs für deine Wunschrendite inkl. Dividende und aller Kauf- und Verkaufsgebühren berechnen"
                                                    className="h-7 px-2.5 py-0 rounded-md border border-white/35 bg-white/15 hover:bg-white/25 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-normal whitespace-nowrap transition-colors cursor-pointer shrink-0"
                                                >
                                                    <CalculatorIcon className="size-3.5 shrink-0" />
                                                    <span>Zielkurs-Rechner</span>
                                                    <ArrowRight className="size-3.5 shrink-0" />
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {/* Field 2: Brutto & Netto Rendite (Only for distributing assets) */}
                                    {mode === 'buy' && !isAccumulating && dividend > 0 && (
                                        <div className="p-2 px-3 bg-blue-600 text-white rounded-lg space-y-1 text-xs shadow-sm">
                                            <div className="flex justify-between items-center w-full">
                                                <span className="font-semibold text-white">Brutto-Rendite</span>
                                                <span className="text-lg font-bold text-white leading-tight tabular-nums">
                                                    {grossYield.toFixed(2)}%
                                                </span>
                                            </div>
                                            <div className="flex justify-between items-center w-full text-xs text-white/95 pt-1 border-t border-white/20">
                                                <span>{taxRate > 0 ? `Netto-Rendite nach ${taxRate}% QSt` : 'Netto-Rendite'}</span>
                                                <span className="text-lg font-bold text-white leading-tight tabular-nums">
                                                    {(taxRate > 0 ? (grossYield * taxFactor) : netYield).toFixed(2)}%
                                                </span>
                                            </div>
                                        </div>
                                    )}

                                    {/* Field 3: Native Foreign Currency Dividend (e.g. EUR / USD) */}
                                    {mode === 'buy' && !isAccumulating && dividend > 0 && simCurrency && simCurrency !== 'CHF' && (
                                        <div className="p-2 px-3 bg-blue-600 text-white rounded-lg space-y-1 text-xs shadow-sm">
                                            <div className="flex justify-between items-center w-full">
                                                <span className="font-semibold text-white">
                                                    {taxRate > 0 ? 'Erw. Jährl. Dividende Brutto' : 'Erw. Jährliche Dividende'}
                                                </span>
                                                <span className="text-lg font-bold text-white leading-tight tabular-nums">
                                                    {(simCurrency === 'GBp' ? (annualDivNative / 100) : annualDivNative).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {displayNativeCurrency}
                                                </span>
                                            </div>
                                            {taxRate > 0 ? (
                                                <div className="flex flex-wrap justify-between items-center gap-2 w-full text-xs text-white/95 pt-1 border-t border-white/20">
                                                    <span className="truncate">
                                                        Netto nach {taxRate}% QSt
                                                        {frequency !== 'annually' && (() => {
                                                            const valNet = simCurrency === 'GBp' ? (annualDivNativeNet / 100) : annualDivNativeNet;
                                                            const payoutNet = valNet / freqFactor;
                                                            const periodLabel = frequency === 'monthly' ? 'Monat' : frequency === 'quarterly' ? 'Quartal' : 'Halbjahr';
                                                            return ` · ${payoutNet.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${displayNativeCurrency} / ${periodLabel}`;
                                                        })()}
                                                    </span>
                                                    <span className="text-lg font-bold text-white leading-tight tabular-nums shrink-0">
                                                        {(simCurrency === 'GBp' ? (annualDivNativeNet / 100) : annualDivNativeNet).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {displayNativeCurrency}
                                                    </span>
                                                </div>
                                            ) : (
                                                <div className="flex justify-between items-center w-full text-xs text-white/95 pt-1 border-t border-white/20">
                                                    <span>
                                                        {frequency !== 'annually' ? `Auszahlung pro ${frequency === 'semi-annually' ? 'Halbjahr' : frequency === 'quarterly' ? 'Quartal' : 'Monat'}` : 'Ausschüttung'}
                                                    </span>
                                                    <span className="text-lg font-bold text-white leading-tight tabular-nums">
                                                        {frequency !== 'annually' && dividend > 0 && shares > 0
                                                            ? `${(simCurrency === 'GBp' ? (annualDivNative / freqFactor / 100) : (annualDivNative / freqFactor)).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${displayNativeCurrency}`
                                                            : '1x pro Jahr'}
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Field 4: CHF Dividend */}
                                    {mode === 'buy' && !isAccumulating && dividend > 0 && (
                                        <div className="p-2 px-3 bg-blue-600 text-white rounded-lg space-y-1 text-xs shadow-sm">
                                            <div className="flex justify-between items-center w-full">
                                                <span className="font-semibold text-white">
                                                    {taxRate > 0 ? 'Erw. Jährl. Dividende Brutto' : 'Erw. Jährliche Dividende'}
                                                </span>
                                                <span className="text-lg font-bold text-white leading-tight tabular-nums">
                                                    {annualDividendCHF.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                                </span>
                                            </div>
                                            {taxRate > 0 ? (
                                                <div className="flex flex-wrap justify-between items-center gap-2 w-full text-xs text-white/95 pt-1 border-t border-white/20">
                                                    <span className="truncate">
                                                        Netto nach {taxRate}% QSt
                                                        {frequency !== 'annually' && (() => {
                                                            const payoutNet = annualDividendCHFNet / freqFactor;
                                                            const periodLabel = frequency === 'monthly' ? 'Monat' : frequency === 'quarterly' ? 'Quartal' : 'Halbjahr';
                                                            return ` · ${payoutNet.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF / ${periodLabel}`;
                                                        })()}
                                                    </span>
                                                    <span className="text-lg font-bold text-white leading-tight tabular-nums shrink-0">
                                                        {annualDividendCHFNet.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF
                                                    </span>
                                                </div>
                                            ) : (
                                                <div className="flex justify-between items-center w-full text-xs text-white/95 pt-1 border-t border-white/20">
                                                    <span>
                                                        {frequency !== 'annually' ? `Auszahlung pro ${frequency === 'semi-annually' ? 'Halbjahr' : frequency === 'quarterly' ? 'Quartal' : 'Monat'}` : 'Ausschüttung'}
                                                    </span>
                                                    <span className="text-lg font-bold text-white leading-tight tabular-nums">
                                                        {frequency !== 'annually' && annualDividendCHF > 0
                                                            ? `${(annualDividendCHF / freqFactor).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF`
                                                            : '1x pro Jahr'}
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Verkaufs-Modus: Wegfallende Dividende & verbleibende Bestands-Dividende */}
                                    {mode === 'sell' && !isAccumulating && dividend > 0 && shares > 0 && (() => {
                                        const ownedPos = selectedStock ? positions.find(p => String(p.stockId) === String(selectedStock.id) && p.shares > 0) : null;
                                        const ownedShares = ownedPos?.shares || 0;
                                        const effectiveSoldShares = ownedShares > 0 ? Math.min(shares, ownedShares) : shares;
                                        const remainingShares = ownedShares > 0 ? Math.max(0, ownedShares - shares) : null;

                                        // Dividende hängt an der Stückzahl (nicht am Verkaufspreis); Umrechnung zum neutralen FX-Kurs
                                        const lostNativeAnnualRaw = effectiveSoldShares * dividend;
                                        const lostNativeAnnual = simCurrency === 'GBp' ? lostNativeAnnualRaw / 100 : lostNativeAnnualRaw;
                                        const lostChfAnnual = simCurrency && simCurrency !== 'CHF'
                                            ? convertToCHF(lostNativeAnnual, displayNativeCurrency, rates)
                                            : lostNativeAnnual;
                                        const lostChfAnnualNet = lostChfAnnual * taxFactor;
                                        const lostChfPerPeriod = lostChfAnnual / freqFactor;
                                        const lostNativePerPeriod = lostNativeAnnual / freqFactor;

                                        const remNativeAnnualRaw = remainingShares !== null ? remainingShares * dividend : 0;
                                        const remNativeAnnual = simCurrency === 'GBp' ? remNativeAnnualRaw / 100 : remNativeAnnualRaw;
                                        const remChfAnnual = simCurrency && simCurrency !== 'CHF'
                                            ? convertToCHF(remNativeAnnual, displayNativeCurrency, rates)
                                            : remNativeAnnual;
                                        const remChfPerPeriod = remChfAnnual / freqFactor;

                                        const periodLabel = frequency === 'monthly'
                                            ? 'Monat'
                                            : frequency === 'quarterly'
                                                ? 'Quartal'
                                                : frequency === 'semi-annually'
                                                    ? 'Halbjahr'
                                                    : 'Jahr';

                                        const fmtAmt = (v: number, c: string) =>
                                            `${v.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;

                                        return (
                                            <div className="p-3 rounded-xl border border-rose-500/35 bg-rose-500/10 space-y-2 text-xs shadow-xs">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="font-bold text-rose-400 flex items-center gap-1.5 min-w-0">
                                                        <Coins className="size-3.5 shrink-0" />
                                                        <span className="truncate">Dividenden-Wegfall · -{effectiveSoldShares.toLocaleString('de-CH')} Stk.</span>
                                                    </span>
                                                    <span className="font-mono font-extrabold text-sm sm:text-base text-rose-400 tabular-nums whitespace-nowrap shrink-0">
                                                        -{fmtAmt(lostChfAnnual, 'CHF')} / J.
                                                    </span>
                                                </div>

                                                <div className="space-y-1 pt-1.5 border-t border-rose-500/20">
                                                    {simCurrency && simCurrency !== 'CHF' && (
                                                        <div className="flex items-center justify-between gap-2 text-muted-foreground">
                                                            <span className="whitespace-nowrap">Originalwährung · Jahr</span>
                                                            <span className="font-mono font-semibold text-rose-300 tabular-nums whitespace-nowrap">
                                                                -{fmtAmt(lostNativeAnnual, displayNativeCurrency)}
                                                            </span>
                                                        </div>
                                                    )}
                                                    {frequency !== 'annually' && (
                                                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-muted-foreground">
                                                            <span className="whitespace-nowrap">Pro {periodLabel}</span>
                                                            <span className="font-mono font-semibold text-rose-300 tabular-nums whitespace-nowrap ml-auto">
                                                                -{fmtAmt(lostChfPerPeriod, 'CHF')}
                                                                {simCurrency && simCurrency !== 'CHF'
                                                                    ? ` · -${fmtAmt(lostNativePerPeriod, displayNativeCurrency)}`
                                                                    : ''}
                                                            </span>
                                                        </div>
                                                    )}
                                                    {taxRate > 0 && (
                                                        <div className="flex items-center justify-between gap-2 text-muted-foreground">
                                                            <span className="whitespace-nowrap">Netto nach {taxRate} % QSt</span>
                                                            <span className="font-mono font-semibold text-rose-300 tabular-nums whitespace-nowrap">
                                                                -{fmtAmt(lostChfAnnualNet, 'CHF')} / J.
                                                            </span>
                                                        </div>
                                                    )}
                                                </div>

                                                {remainingShares !== null && (
                                                    <div className="pt-1.5 border-t border-rose-500/20 flex items-center justify-between gap-2 flex-wrap">
                                                        <span className="font-semibold text-foreground whitespace-nowrap">
                                                            {remainingShares > 0
                                                                ? `Verbleibend · ${remainingShares.toLocaleString('de-CH')} Stk.`
                                                                : 'Restbestand · 0 Stk.'}
                                                        </span>
                                                        {remainingShares > 0 ? (
                                                            <span className="font-mono font-bold text-emerald-400 tabular-nums whitespace-nowrap">
                                                                {fmtAmt(remChfAnnual, 'CHF')} / J.
                                                                {frequency !== 'annually'
                                                                    ? ` · ${fmtAmt(remChfPerPeriod, 'CHF')} / ${periodLabel}`
                                                                    : ''}
                                                            </span>
                                                        ) : (
                                                            <span className="font-semibold text-rose-400">
                                                                Kompletter Dividenden-Wegfall
                                                            </span>
                                                        )}
                                                    </div>
                                                )}
                                                {ownedShares > 0 && shares > ownedShares && (
                                                    <div className="text-xs text-amber-400">
                                                        Hinweis: Eingabe {shares.toLocaleString('de-CH')} Stk. liegt über deinem Bestand von {ownedShares.toLocaleString('de-CH')} Stk.
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })()}

                                    {/* Nächste Dividenden-Termine (in Kaufen UND Verkaufen sichtbar) */}
                                    {selectedStock && !isAccumulating && dividend > 0 && (() => {
                                        const nextSlot = upcomingDividendInfo.slots[0];
                                        const perPeriodNativeRaw = (shares * dividend) / freqFactor;
                                        const perPeriodNative = simCurrency === 'GBp' ? perPeriodNativeRaw / 100 : perPeriodNativeRaw;
                                        const perPeriodChf = simCurrency && simCurrency !== 'CHF'
                                            ? convertToCHF(perPeriodNative, displayNativeCurrency, rates)
                                            : perPeriodNative;

                                        return (
                                            <div className="p-3 rounded-xl bg-muted/40 border border-border/70 space-y-2 text-xs">
                                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                                    <span className="font-bold text-foreground flex items-center gap-1.5">
                                                        <Calendar className="size-3.5 text-blue-400 shrink-0" />
                                                        <span>Nächste Dividenden-Termine</span>
                                                    </span>
                                                    <div className="flex items-center gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={handleFetchDividendDatesInline}
                                                            disabled={isLoadingDivDates}
                                                            className="h-7 px-2.5 py-0 rounded-md border border-blue-500/70 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 leading-none transition-colors cursor-pointer"
                                                            title="Dividenden-Termine direkt über DivvyDiary oder Yahoo Finance laden und speichern"
                                                        >
                                                            <RefreshCw className={cn("size-3 shrink-0", isLoadingDivDates && "animate-spin")} />
                                                            <span>{isLoadingDivDates ? 'Lädt…' : 'Termine laden'}</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => navigate(`/dividends/edit/${encodeURIComponent(String(selectedStock.id))}?from=calculator&section=termine`)}
                                                            className="h-7 px-2.5 py-0 rounded-md border border-border bg-background hover:bg-muted text-xs font-semibold text-muted-foreground hover:text-foreground inline-flex items-center justify-center gap-1 leading-none transition-colors cursor-pointer"
                                                            title="Dividenden-Termine manuell bearbeiten oder über DivvyDiary prüfen"
                                                        >
                                                            <Pencil className="size-3 shrink-0" />
                                                            <span>Bearbeiten</span>
                                                        </button>
                                                    </div>
                                                </div>

                                                {divDatesFeedback && (
                                                    <div
                                                        className={cn(
                                                            "px-2.5 py-1.5 rounded-lg border text-xs leading-snug",
                                                            divDatesFeedback.type === 'success'
                                                                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                                                                : "bg-amber-500/10 border-amber-500/30 text-amber-400"
                                                        )}
                                                    >
                                                        {divDatesFeedback.text}
                                                    </div>
                                                )}

                                                {upcomingDividendInfo.slots.length > 0 ? (
                                                    <div className="space-y-1.5">
                                                        {upcomingDividendInfo.slots.map((slot, idx) => (
                                                            <div
                                                                key={`${slot.exDate || ''}-${slot.payDate || ''}-${idx}`}
                                                                className="flex items-center justify-between gap-2 flex-wrap px-2.5 py-1.5 rounded-lg bg-background/70 border border-border/50"
                                                            >
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className="text-muted-foreground">Ex-Tag:</span>
                                                                    <span className="font-mono font-bold text-foreground tabular-nums">{slot.exFormatted}</span>
                                                                    {slot.daysToEx !== null && (
                                                                        <span className={cn(
                                                                            "px-1.5 py-0.5 rounded text-xs font-semibold leading-none",
                                                                            slot.daysToEx < 0
                                                                                ? "bg-muted text-muted-foreground"
                                                                                : slot.daysToEx <= 14
                                                                                    ? "bg-amber-500/20 text-amber-400 border border-amber-500/35"
                                                                                    : "bg-blue-500/15 text-blue-400 border border-blue-500/30"
                                                                        )}>
                                                                            {slot.daysToEx < 0 ? 'Vorbei' : slot.daysToEx === 0 ? 'Heute' : `in ${slot.daysToEx} T.`}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className="text-muted-foreground">Zahltag:</span>
                                                                    <span className="font-mono font-bold text-foreground tabular-nums">{slot.payFormatted}</span>
                                                                    {slot.daysToPay !== null && slot.daysToPay >= 0 && (
                                                                        <span className="px-1.5 py-0.5 rounded text-xs font-semibold leading-none bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                                                                            {slot.daysToPay === 0 ? 'Heute' : `in ${slot.daysToPay} T.`}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        ))}

                                                        {nextSlot && upcomingDividendInfo.hasFuture && shares > 0 && perPeriodChf > 0 && (
                                                            nextSlot.daysToEx !== null && nextSlot.daysToEx >= 0 ? (
                                                                mode === 'sell' ? (
                                                                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 leading-snug">
                                                                        Verkauf vor dem Ex-Tag ({nextSlot.exFormatted}) verliert bereits die nächste Ausschüttung von <strong className="font-mono">-{perPeriodChf.toLocaleString('de-CH', { style: 'currency', currency: 'CHF' })}</strong>.
                                                                    </div>
                                                                ) : (
                                                                    <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 leading-snug">
                                                                        Kauf vor dem Ex-Tag ({nextSlot.exFormatted}) sichert bereits die nächste Ausschüttung von <strong className="font-mono">+{perPeriodChf.toLocaleString('de-CH', { style: 'currency', currency: 'CHF' })}</strong>.
                                                                    </div>
                                                                )
                                                            ) : nextSlot.daysToEx !== null && nextSlot.daysToEx < 0 && nextSlot.daysToPay !== null && nextSlot.daysToPay >= 0 && mode === 'sell' ? (
                                                                <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 leading-snug">
                                                                    Ex-Tag ({nextSlot.exFormatted}) bereits vorbei — die Zahlung am {nextSlot.payFormatted} (<strong className="font-mono">{perPeriodChf.toLocaleString('de-CH', { style: 'currency', currency: 'CHF' })}</strong>) erhältst du trotzdem.
                                                                </div>
                                                            ) : null
                                                        )}

                                                        {!upcomingDividendInfo.hasFuture && (
                                                            <div className="text-xs text-muted-foreground">
                                                                Letzter gespeicherter Termin — klicke oben auf «Termine laden», um aktuelle Termine abzurufen.
                                                            </div>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <div className="text-xs text-muted-foreground">
                                                        Noch keine Dividenden-Termine hinterlegt — klicke oben auf «Termine laden».
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })()}

                                    {/* Info Badge for Accumulating (Thesaurierend) / Zero Dividend */}
                                    {mode === 'buy' && (isAccumulating || dividend === 0) && (
                                        <div className="p-3 bg-muted/40 border border-border/60 rounded-xl space-y-1 text-xs">
                                            <div className="flex items-center gap-1.5 font-semibold text-foreground">
                                                <Coins size={14} className="text-amber-500" />
                                                <span>{isAccumulating ? 'Thesaurierender ETF' : 'Keine Dividende'}</span>
                                            </div>
                                            <p className="text-xs text-muted-foreground leading-relaxed">
                                                {isAccumulating
                                                    ? 'Erträge werden direkt im Fonds reinvestiert. Es fallen keine periodischen Dividenden-Auszahlungen an.'
                                                    : 'Dieser Titel zahlt keine laufende Dividende. Rendite- und Ausschüttungsfelder entfallen.'
                                                }
                                            </p>
                                        </div>
                                    )}

                                    {/* Direkt-Auswahl: In Watchlist speichern / abwählen (1 Klick, ohne Scrollen direkt rechts sichtbar) */}
                                    {mode === 'buy' && (
                                        <div className="p-3.5 rounded-xl bg-blue-500/5 dark:bg-blue-950/25 border border-blue-500/25 space-y-2.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                                                    <Eye className="size-4 text-blue-500 shrink-0" />
                                                    <span>In Watchlist speichern</span>
                                                </div>
                                                {watchlistFeedback?.type === 'added' ? (
                                                    <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                                                        <Check className="size-3.5 shrink-0" />
                                                        Gespeichert!
                                                    </span>
                                                ) : watchlistFeedback?.type === 'removed' ? (
                                                    <span className="text-xs font-bold text-rose-500 dark:text-rose-400 inline-flex items-center gap-1">
                                                        <X className="size-3.5 shrink-0" />
                                                        Entfernt
                                                    </span>
                                                ) : !canSaveToWatchlist ? (
                                                    <span className="text-xs text-muted-foreground">
                                                        Zuerst Titel laden
                                                    </span>
                                                ) : (
                                                    <span className="text-xs text-muted-foreground">
                                                        1 Klick an-/abwählen
                                                    </span>
                                                )}
                                            </div>
                                            <div className="flex flex-wrap gap-1.5">
                                                {watchlists.map(wl => {
                                                    const isAlreadyInWl = Boolean(selectedStockId && selectedStockId !== 'new' && wl.stockIds.includes(selectedStockId));
                                                    return (
                                                        <button
                                                            key={wl.id}
                                                            type="button"
                                                            disabled={!canSaveToWatchlist}
                                                            onClick={() => handleToggleWatchlist(wl.id)}
                                                            className={cn(
                                                                "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-none transition-all cursor-pointer active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed",
                                                                isAlreadyInWl
                                                                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/40 hover:bg-rose-500/15 hover:text-rose-400 hover:border-rose-500/40"
                                                                    : "bg-background/80 text-foreground border-border hover:bg-blue-600 hover:text-white hover:border-blue-500"
                                                            )}
                                                            title={
                                                                !canSaveToWatchlist
                                                                    ? 'Zuerst Aktie / ETF auswählen oder Name & Symbol laden'
                                                                    : isAlreadyInWl
                                                                        ? `Aus Watchlist ${wl.name} entfernen`
                                                                        : `Direkt in Watchlist ${wl.name} speichern`
                                                            }
                                                        >
                                                            {isAlreadyInWl ? (
                                                                <Check className="size-3.5 shrink-0" />
                                                            ) : (
                                                                <Plus className="size-3.5 shrink-0 opacity-75" />
                                                            )}
                                                            <span>{wl.name}</span>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    )}
                                </div>


                            </div>
                        </div>
                    </div>

                    {/* Projection Section (Right Col -> Now Below) */}
                    {/* Projection Section (Moved to Financial Calculator) */}
                    <div className="hidden"></div>
                </div>
            </div>

            {/* Simulations-Archiv Modal */}
            <SimulationArchiveModal
                isOpen={showArchive}
                onClose={() => setShowArchive(false)}
                onLoadSimulation={handleLoadSimulation}
                onExportPdf={handleExportPdfFromSim}
            />

            {/* Auftragsbuch Modal */}
            <OrderBookModal
                isOpen={showOrderBook}
                onClose={() => setShowOrderBook(false)}
                onLoadIntoSimulator={handleLoadOrderIntoSimulator}
            />

            {/* Kauf- & Verkaufs-Radar Modal */}
            {(() => {
                const initialRadarScope = resolveRadarInitialSource({
                    stock: selectedStock,
                    stocks,
                    positions,
                    watchlists,
                    tradeMode: mode
                });
                return (
                    <TradeRadarModal
                        isOpen={showTradeRadar}
                        onClose={() => {
                            setShowTradeRadar(false);
                            setRadarReturnOverride(null);
                            if (searchParams.get('radar') === 'true') {
                                const nextParams = new URLSearchParams(searchParams);
                                nextParams.delete('radar');
                                nextParams.delete('radarMode');
                                nextParams.delete('radarSource');
                                nextParams.delete('radarCategory');
                                nextParams.delete('radarHighlight');
                                const qs = nextParams.toString();
                                navigate(qs ? `/calculator?${qs}` : '/calculator', { replace: true });
                            }
                        }}
                        radar={tradeRadar}
                        initialTradeMode={radarReturnOverride?.mode || mode}
                        initialCategory={radarReturnOverride?.category || radarInitialCategory}
                        initialSourceFilter={radarReturnOverride?.sourceFilter || initialRadarScope.sourceFilter}
                        initialSearchTerm={radarReturnOverride ? '' : initialRadarScope.searchTerm}
                        highlightStockId={radarReturnOverride ? undefined : (selectedStock ? String(selectedStock.id) : undefined)}
                        highlightSymbol={radarReturnOverride?.highlightSymbol || selectedStock?.symbol}
                        watchlists={watchlists}
                        isRefreshing={isGlobalRefreshing}
                        onRefreshPrices={() => refreshAllPrices(true)}
                        onSelectForTrade={handleSelectFromRadar}
                    />
                );
            })()}

            {/* Guide / Anleitung Modal */}
            {showGuide && (
                <div
                    className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
                    onClick={() => setShowGuide(false)}
                >
                    <div
                        className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200 text-foreground"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Header */}
                        <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-muted/30 shrink-0">
                            <div className="flex items-center gap-3">
                                <div className="p-2.5 rounded-xl bg-blue-500/10 text-blue-500">
                                    <BookOpen className="size-5" />
                                </div>
                                <div>
                                    <h2 className="text-lg font-bold">Praxis-Anleitung & Steuerregeln</h2>
                                    <p className="text-xs text-muted-foreground">Kauf / Verkauf & Gebühren-Simulator für Schweizer Anleger</p>
                                </div>
                            </div>
                            <button
                                onClick={() => setShowGuide(false)}
                                className="p-1.5 hover:bg-muted rounded-lg text-muted-foreground hover:text-foreground transition-colors"
                            >
                                <X className="size-5" />
                            </button>
                        </div>

                        {/* Content */}
                        <div className="p-5 overflow-y-auto space-y-5 text-sm">
                            {/* Step by step */}
                            <div>
                                <h3 className="font-semibold text-primary flex items-center gap-2 mb-2">
                                    <span className="flex items-center justify-center size-5 rounded-full bg-primary/20 text-primary text-xs font-bold">1</span>
                                    Schnelleinstieg & Ablauf
                                </h3>
                                <div className="bg-muted/40 rounded-xl p-3.5 space-y-2 text-xs text-muted-foreground border border-border/50">
                                    <p><strong className="text-foreground">1. Titel wählen:</strong> Aktie/ETF aus der Suchliste wählen oder manuell Symbol (z. B. <code className="text-foreground bg-muted px-1 py-0.5 rounded">VHYL.AS</code>) eingeben und auf <span className="text-foreground font-semibold">«Aktie / ETF laden»</span> klicken.</p>
                                    <p><strong className="text-foreground">2. Beträge eingeben:</strong> Anzahl Anteile und Kaufpreis festlegen. Der Simulator errechnet sofort das Volumen und die geschätzte Jahresdividende.</p>
                                    <p><strong className="text-foreground">3. Übernehmen:</strong> Mit <span className="text-blue-500 font-semibold">«+ Kaufen & ins Depot übernehmen»</span> direkt ins Portfolio buchen oder mit <span className="text-blue-500 font-semibold">«In Watchlist speichern»</span> vormerken.</p>
                                </div>
                            </div>

                            {/* Stempelsteuer */}
                            <div>
                                <h3 className="font-semibold text-primary flex items-center gap-2 mb-2">
                                    <span className="flex items-center justify-center size-5 rounded-full bg-primary/20 text-primary text-xs font-bold">2</span>
                                    Eidgenössische Stempelsteuer (Schweizer Banken z. B. Raiffeisen)
                                </h3>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                    <div className="p-3 rounded-xl border border-border/60 bg-muted/20 space-y-1">
                                        <div className="font-bold text-xs text-red-500 flex items-center gap-1.5">
                                            <span>🇨🇭</span> Schweiz: 0.075%
                                        </div>
                                        <p className="text-xs text-muted-foreground leading-relaxed">
                                            Gilt für Schweizer Titel mit <strong className="text-foreground">CH-ISIN</strong> (z. B. Nestlé, Novartis, Roche, Swisscom).
                                        </p>
                                    </div>
                                    <div className="p-3 rounded-xl border border-blue-500/30 bg-blue-500/5 space-y-1">
                                        <div className="font-bold text-xs text-blue-500 flex items-center gap-1.5">
                                            <span>🌍</span> Ausland: 0.15%
                                        </div>
                                        <p className="text-xs text-muted-foreground leading-relaxed">
                                            Gilt für <strong className="text-foreground">alle Auslandsmärkte</strong>! Z. B. <strong className="text-foreground">XETRA</strong> (ETFs wie Vanguard IE..., deutsche Aktien) & <strong className="text-foreground">USA</strong> (Apple, MSFT). USA verlangen beim Kauf keine eigene Stempelabgabe.
                                        </p>
                                    </div>
                                    <div className="p-3 rounded-xl border border-indigo-500/30 bg-indigo-500/5 space-y-1">
                                        <div className="font-bold text-xs text-indigo-500 flex items-center gap-1.5">
                                            <span>🇬🇧</span> UK + CH: 0.65%
                                        </div>
                                        <p className="text-xs text-muted-foreground leading-relaxed">
                                            Für echte UK-Aktien mit ISIN <strong className="text-foreground">GB…</strong> an der London Stock Exchange: 0.50 % UK Stamp Duty + 0.15 % CH = 0.65 %. Für irische oder EU-ETFs an der LSE mit ISIN <strong className="text-foreground">IE… / LU…</strong> gilt nur Ausland 0.15 %.
                                        </p>
                                    </div>
                                </div>
                            </div>

                            {/* Währung & XETRA/USA Praxis */}
                            <div>
                                <h3 className="font-semibold text-primary flex items-center gap-2 mb-2">
                                    <span className="flex items-center justify-center size-5 rounded-full bg-primary/20 text-primary text-xs font-bold">3</span>
                                    Währung & Gebührenwährung
                                </h3>
                                <div className="bg-muted/40 rounded-xl p-3.5 space-y-2 text-xs text-muted-foreground border border-border/50">
                                    <p>
                                        Über den Umschalter <strong className="text-foreground">«GEBÜHREN IN: CHF / EUR / USD»</strong> legen Sie fest, in welcher Währung Ihre Bank die Spesen abrechnet:
                                    </p>
                                    <ul className="list-disc pl-4 space-y-1">
                                        <li><strong className="text-foreground">XETRA (Deutschland / Europa):</strong> Gebühren in <strong className="text-foreground">EUR</strong> wählen. Courtage (z. B. 0.5%, Min 40 EUR) und Börsenspesen (3 EUR) werden in Euro berechnet.</li>
                                        <li><strong className="text-foreground">USA (NYSE / NASDAQ):</strong> Gebühren in <strong className="text-foreground">USD</strong> wählen (und Stempelsteuer auf <em>Ausland 0.15%</em> belassen).</li>
                                        <li><strong className="text-foreground">SIX Swiss Exchange:</strong> Gebühren in <strong className="text-foreground">CHF</strong> wählen.</li>
                                    </ul>
                                    <p className="pt-1 text-xs italic">
                                        ↳ Der Simulator rechnet alle Beträge automatisch zum aktuellen FX-Kurs inkl. Bankmarge in Schweizer Franken (CHF) um.
                                    </p>
                                </div>
                            </div>

                            {/* Problemstaaten: Dänemark, Frankreich, Italien */}
                            <div>
                                <h3 className="font-semibold text-amber-500 flex items-center gap-2 mb-2">
                                    <span className="flex items-center justify-center size-5 rounded-full bg-amber-500/20 text-amber-500 text-xs font-bold">4</span>
                                    <AlertTriangle className="size-4 text-amber-500 inline" />
                                    Problemstaaten für Dividenden (Dänemark, Frankreich, Italien)
                                </h3>
                                <div className="space-y-2.5">
                                    <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-2 text-xs">
                                        <div className="font-bold text-foreground flex items-center gap-2">
                                            <span>🇩🇰</span> Dänemark (z. B. Novo Nordisk):
                                        </div>
                                        <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                                            <li><strong className="text-foreground">Kauf:</strong> Stempelsteuer <strong className="text-foreground">Ausland 0.15%</strong> (Währung DKK).</li>
                                            <li><strong className="text-red-400 font-semibold">Dividendenfalle:</strong> Dänemark zieht <strong className="text-foreground">27%</strong> Quellensteuer ab. Die Schweiz rechnet im DA-1-Steuerformular maximal <strong className="text-foreground">15%</strong> an.</li>
                                            <li><strong className="text-foreground">Konsequenz:</strong> Die verbleibenden <strong className="text-amber-400">12%</strong> müssen in Kopenhagen beim <em>Skattestyrelsen</em> mühsam und mit hohen Bankspesen zurückgefordert werden – für Kleinanleger oft ein De-Facto-Verlust.</li>
                                        </ul>
                                    </div>

                                    <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-2 text-xs">
                                        <div className="font-bold text-foreground flex items-center gap-2">
                                            <span>🇫🇷</span> Frankreich (z. B. TotalEnergies, LVMH, Sanofi):
                                        </div>
                                        <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                                            <li><strong className="text-foreground">Kauf & Transaktionssteuer:</strong> Neben der Schweizer Stempelsteuer (0.15%) erhebt Frankreich eine eigene <strong className="text-foreground">Finanztransaktionssteuer (FTT) von 0.30%</strong> auf Käufe französischer Grosskonzerne.</li>
                                            <li><strong className="text-red-400 font-semibold">Dividendenfalle:</strong> Frankreich zieht <strong className="text-foreground">25%</strong> Quellensteuer ab (DA-1 erstattet nur 15%). Ohne teure Vorab-Befreiung durch die Bank gehen 10% verloren.</li>
                                        </ul>
                                    </div>

                                    <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-2 text-xs">
                                        <div className="font-bold text-foreground flex items-center gap-2">
                                            <span>🇮🇹</span> Italien (z. B. Enel, Eni, Intesa Sanpaolo):
                                        </div>
                                        <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                                            <li><strong className="text-foreground">Kauf & Transaktionssteuer:</strong> Italien verlangt zusätzlich eine <strong className="text-foreground">Tobin Tax (FTT) von 0.10%</strong> auf den Kaufwert.</li>
                                            <li><strong className="text-red-400 font-semibold">Dividendenfalle:</strong> <strong className="text-foreground">26%</strong> Quellensteuer. Eine Rückforderung der verbleibenden 11% in Italien gilt wegen jahrelanger Verfahren in Rom als praktisch aussichtslos.</li>
                                        </ul>
                                    </div>

                                    <div className="p-2.5 rounded-lg bg-green-500/10 border border-green-500/20 text-xs text-muted-foreground">
                                        <span className="font-semibold text-green-500">✅ Dividenden-freundliche Alternativen:</span> <strong>Schweiz</strong> (100% Rückerstattung über Steuererklärung), <strong>USA</strong> (15% dank W-8BEN zu 100% über DA-1 anrechenbar) und <strong>Grossbritannien</strong> (0% Quellensteuer auf Dividenden!).
                                    </div>
                                </div>
                            </div>

                            {/* Rendite */}
                            <div>
                                <h3 className="font-semibold text-primary flex items-center gap-2 mb-2">
                                    <span className="flex items-center justify-center size-5 rounded-full bg-primary/20 text-primary text-xs font-bold">5</span>
                                    Brutto- vs. Netto-Rendite
                                </h3>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <div className="p-3 rounded-xl border border-border/60 bg-muted/20">
                                        <div className="font-semibold text-xs text-foreground mb-1">Brutto-Rendite</div>
                                        <p className="text-xs text-muted-foreground">
                                            Reine Dividendenrendite auf den reinen Aktienkurswert: <br />
                                            <code className="text-foreground text-xs">Jährliche Dividende ÷ Kaufwert</code>
                                        </p>
                                    </div>
                                    <div className="p-3 rounded-xl border border-primary/30 bg-primary/5">
                                        <div className="font-semibold text-xs text-primary mb-1">Netto-Rendite (1. Jahr)</div>
                                        <p className="text-xs text-muted-foreground">
                                            Reale Dividendenrendite nach Abzug aller Kaufkosten (Courtage, Stempel, Börsenspesen, FX): <br />
                                            <code className="text-foreground text-xs">Dividende ÷ (Kaufwert + Gesamtkosten)</code>
                                        </p>
                                    </div>
                                </div>
                            </div>

                            {/* Speicherung */}
                            <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/20 text-xs text-muted-foreground">
                                <span className="font-semibold text-foreground">💾 Automatische Speicherung:</span> Alle eingestellten Gebührensätze (Courtage %, Min, Börsenspesen, Stempelsteuer) werden dauerhaft im Browser gespeichert und stehen automatisch als Ihr Standard bei jedem nächsten Titel bereit.
                            </div>
                        </div>

                        {/* Footer */}
                        <div className="px-5 py-3 border-t border-border bg-muted/20 flex justify-end shrink-0">
                            <button
                                onClick={() => setShowGuide(false)}
                                className="px-4 py-2 bg-primary text-primary-foreground hover:bg-primary/90 font-medium text-xs rounded-xl shadow-xs transition-colors"
                            >
                                Schliessen
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div >

    );
}
