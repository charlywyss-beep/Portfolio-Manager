import { useState, useMemo, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
    Calculator,
    TrendingUp,
    Coins,
    ArrowDownRight,
    ChevronDown,
    ChevronUp,
    RotateCcw,
    RefreshCw,
    Sparkles,
    Table2,
    Check,
    Wallet,
    ListChecks,
    Info,
    X,
    Calendar,
    Telescope,
    ArrowRight
} from 'lucide-react';
import {
    ComposedChart,
    Area,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer
} from 'recharts';
import { cn } from '../utils';
import { usePortfolioData } from '../hooks/usePortfolioData';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { convertToCHF } from '../utils/currency';
import { isEtfAsset, getEtfDistributionType, ETF_PRESETS } from '../utils/fairValue';
import { getStockLimits } from '../pages/DividendCalculator';
import { CalculatorPresetSelect, type PresetSelectOption } from './CalculatorPresetSelect';
import { Logo } from './Logo';

const COMPOUND_STORAGE_KEY = 'finanz_rechner_compound_calc_v2';
const LEGACY_COMPOUND_STORAGE_KEY = 'finanz_rechner_compound_calc';

type ContributionInterval = 'monthly' | 'quarterly' | 'yearly';

interface SavedCompoundState {
    selectedSourceId: string;
    selectedPositionIds?: string[];
    initialCapital: number;
    originalInvested: number | null;
    contributionAmount: number;
    contributionInterval: ContributionInterval;
    years: number;
    dividendYield: number;
    priceAppreciation: number;
    reinvest: boolean;
    dipEnabled: boolean;
    dipAmount: number;
    dipInputMode?: 'chf' | 'shares';
    dipShares?: number;
    dipDropPct: number;
    dipTargetMode?: 'pct' | 'price';
    dipTargetPrice?: string;
    dipDelayMonths: number;
    showTable: boolean;
    showChart?: boolean;
    showAllYears: boolean;
}

interface SourcePresetMeta {
    id: string;
    label: string;
    symbol?: string;
    group: string;
    currentValueChf: number;
    costBasisChf: number;
    annualDividendChf: number;
    dividendYield: number; // Aktuelle Kurs-Rendite (Nachkauf heute)
    yieldOnCost: number; // Einstands-Rendite auf Kaufkurs (YoC)
    suggestedPriceGrowth: number;
    isEtf: boolean;
    isAccumulating: boolean;
    hasDividend: boolean;
    shares?: number;
    buyPriceNative?: number;
    currentPriceNative?: number;
    currency?: string;
    fxToChf?: number;
    positionId?: string;
    stockId?: string;
    logoUrl?: string;
    linkedStocks?: Array<{ stockId: string; symbol: string; label: string }>;
}

type MultiPickerFilter = 'dividends' | 'div_stocks' | 'div_etfs' | 'all';

const getFrequencyFactor = (freq?: string) => {
    switch (freq) {
        case 'monthly': return 12;
        case 'quarterly': return 4;
        case 'semi-annually': return 2;
        case 'annually': return 1;
        case 'none': return 0;
        default: return 1;
    }
};

const loadSavedCompoundState = (): Partial<SavedCompoundState> => {
    try {
        const raw = localStorage.getItem(COMPOUND_STORAGE_KEY);
        if (raw) {
            return JSON.parse(raw) || {};
        }
        const legacyRaw = localStorage.getItem(LEGACY_COMPOUND_STORAGE_KEY);
        if (legacyRaw) {
            const legacy = JSON.parse(legacyRaw) || {};
            return {
                initialCapital: typeof legacy.initialCapital === 'number' ? legacy.initialCapital : undefined,
                contributionAmount: typeof legacy.monthlyContribution === 'number' ? legacy.monthlyContribution : undefined,
                contributionInterval: 'monthly',
                years: typeof legacy.years === 'number' ? legacy.years : undefined,
                dividendYield: typeof legacy.dividendYield === 'number' ? legacy.dividendYield : undefined,
                priceAppreciation: typeof legacy.priceAppreciation === 'number' ? legacy.priceAppreciation : undefined,
                reinvest: typeof legacy.reinvest === 'boolean' ? legacy.reinvest : undefined
            };
        }
        return {};
    } catch {
        return {};
    }
};

const preventArrowStep = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
    }
};

const formatCHF = (val: number, decimals = 0) => {
    if (!Number.isFinite(val)) return 'CHF 0';
    return `CHF ${val.toLocaleString('de-CH', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
    })}`;
};

const formatSignedCHF = (val: number) => {
    if (!Number.isFinite(val)) return 'CHF 0';
    const prefix = val < 0 ? '-CHF ' : 'CHF ';
    return `${prefix}${Math.abs(Math.round(val)).toLocaleString('de-CH')}`;
};

const formatNumber = (val: number, decimals = 0) => {
    if (!Number.isFinite(val)) return '0';
    return val.toLocaleString('de-CH', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
    });
};

const parseDecimalInput = (raw: string): number => {
    const cleaned = raw.replace(/['\s]/g, '').replace(',', '.');
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : 0;
};

const INTERVAL_META: Record<ContributionInterval, { label: string; short: string; perYear: number }> = {
    monthly: { label: 'Monatlich', short: 'Mt.', perYear: 12 },
    quarterly: { label: 'Quartal', short: 'Quart.', perYear: 4 },
    yearly: { label: 'Jährlich', short: 'Jahr', perYear: 1 }
};

const ACCUMULATING_RETURN_PRESETS = [
    { label: 'Konservativ 5 %', shortLabel: 'Konservativ', priceGrowth: 5.0 },
    { label: 'CHF-Realistisch 6.5 %', shortLabel: 'Realistisch', priceGrowth: 6.5 },
    { label: 'Welt-ETF 8 %', shortLabel: 'Welt-ETF', priceGrowth: 8.0 },
    { label: 'Wachstum 10 %', shortLabel: 'Wachstum', priceGrowth: 10.0 }
];

const DISTRIBUTING_GROWTH_PRESETS = [
    { label: 'Vorsichtig 2 %', shortLabel: 'Vorsichtig', priceGrowth: 2.0 },
    { label: 'CHF-Realistisch 3 %', shortLabel: 'Realistisch', priceGrowth: 3.0 },
    { label: 'Normal 4.5 %', shortLabel: 'Normal', priceGrowth: 4.5 },
    { label: 'Stark 6.5 %', shortLabel: 'Stark', priceGrowth: 6.5 }
];

const YEAR_PRESETS = [1, 3, 5, 10, 15, 20, 30];
const SPARRATE_STEPS = [0, 50, 100, 200, 250, 500, 750, 1000];
const GAIN_TONE_POS = 'text-emerald-600 dark:text-emerald-400';
const GAIN_TONE_NEG = 'text-rose-600 dark:text-rose-400';
const gainTone = (v: number) => (v < 0 ? GAIN_TONE_NEG : GAIN_TONE_POS);

const DIP_DELAY_PRESETS = [
    { months: 0, label: 'Sofort' },
    { months: 3, label: '3 Mt.' },
    { months: 6, label: '6 Mt.' },
    { months: 12, label: '12 Mt.' },
    { months: 18, label: '18 Mt.' },
    { months: 24, label: '24 Mt.' }
];

import type { LinkedSelectionEvent } from '../pages/ExchangeRates';

interface CompoundInterestProjectionProps {
    isLinked?: boolean;
    linkedSelection?: LinkedSelectionEvent | null;
    initialTransfer?: { stockId?: string; positionId?: string; key: number } | null;
    onEmitLinkedSelection?: (evt: Omit<LinkedSelectionEvent, 'key'>) => void;
}

export function CompoundInterestProjection({
    isLinked = true,
    linkedSelection,
    initialTransfer,
    onEmitLinkedSelection
}: CompoundInterestProjectionProps = {}) {
    const { positions, totals } = usePortfolioData();
    const { rates } = useExchangeRates();

    const [initial] = useState<Partial<SavedCompoundState>>(() => loadSavedCompoundState());

    const [selectedSourceId, setSelectedSourceId] = useState<string>(initial.selectedSourceId || '');
    const [selectedPositionIds, setSelectedPositionIds] = useState<string[]>(
        Array.isArray(initial.selectedPositionIds) ? initial.selectedPositionIds : []
    );
    const [isMultiPickerOpen, setIsMultiPickerOpen] = useState<boolean>(false);
    const [multiFilter, setMultiFilter] = useState<MultiPickerFilter>('dividends');
    const [openInfoCard, setOpenInfoCard] = useState<'end' | 'gain' | 'growth' | 'div' | null>(null);
    const [isDipInfoOpen, setIsDipInfoOpen] = useState<boolean>(false);
    const [isRhythmOpen, setIsRhythmOpen] = useState<boolean>(false);
    const [isRhythmInfoOpen, setIsRhythmInfoOpen] = useState<boolean>(false);
    const [dipYears, setDipYears] = useState<number>(1);
    const multiPickerRef = useRef<HTMLDivElement>(null);
    const multiToggleRef = useRef<HTMLButtonElement>(null);
    const [initialCapitalStr, setInitialCapitalStr] = useState<string>(
        String(typeof initial.initialCapital === 'number' && Number.isFinite(initial.initialCapital) ? initial.initialCapital : 10000)
    );
    const [originalInvested, setOriginalInvested] = useState<number | null>(
        typeof initial.originalInvested === 'number' && Number.isFinite(initial.originalInvested) && initial.originalInvested > 0
            ? initial.originalInvested
            : null
    );
    const [contributionStr, setContributionStr] = useState<string>(
        String(typeof initial.contributionAmount === 'number' && Number.isFinite(initial.contributionAmount) ? initial.contributionAmount : 500)
    );
    const [contributionInterval, setContributionInterval] = useState<ContributionInterval>(
        initial.contributionInterval === 'quarterly' || initial.contributionInterval === 'yearly'
            ? initial.contributionInterval
            : 'monthly'
    );
    const [yearsStr, setYearsStr] = useState<string>(
        String(typeof initial.years === 'number' && Number.isFinite(initial.years) ? initial.years : 10)
    );
    const [dividendYieldStr, setDividendYieldStr] = useState<string>(
        String(typeof initial.dividendYield === 'number' && Number.isFinite(initial.dividendYield) ? initial.dividendYield : 2.0)
    );
    const [priceAppreciationStr, setPriceAppreciationStr] = useState<string>(
        String(typeof initial.priceAppreciation === 'number' && Number.isFinite(initial.priceAppreciation) ? initial.priceAppreciation : 6.0)
    );
    const [reinvest, setReinvest] = useState<boolean>(typeof initial.reinvest === 'boolean' ? initial.reinvest : false);

    // Optional Rücksetzer / Einmal-Zukauf Simulator
    const [dipEnabled, setDipEnabled] = useState<boolean>(Boolean(initial.dipEnabled));
    const [dipInputMode, setDipInputMode] = useState<'chf' | 'shares'>(
        initial.dipInputMode === 'shares' ? 'shares' : 'chf'
    );
    const [dipAmountStr, setDipAmountStr] = useState<string>(
        String(typeof initial.dipAmount === 'number' && Number.isFinite(initial.dipAmount) ? initial.dipAmount : 20000)
    );
    const [dipSharesStr, setDipSharesStr] = useState<string>(
        String(typeof initial.dipShares === 'number' && Number.isFinite(initial.dipShares) ? initial.dipShares : 250)
    );
    const [dipTargetMode, setDipTargetMode] = useState<'pct' | 'price'>(
        initial.dipTargetMode === 'price' ? 'price' : 'pct'
    );
    const [dipDropPctStr, setDipDropPctStr] = useState<string>(
        String(typeof initial.dipDropPct === 'number' && Number.isFinite(initial.dipDropPct) ? initial.dipDropPct : 9)
    );
    const [dipTargetPriceStr, setDipTargetPriceStr] = useState<string>(
        typeof initial.dipTargetPrice === 'string' ? initial.dipTargetPrice : ''
    );
    const [dipDelayMonths, setDipDelayMonths] = useState<number>(
        typeof initial.dipDelayMonths === 'number' && Number.isFinite(initial.dipDelayMonths) ? initial.dipDelayMonths : 6
    );
    const [activeDipLimitModel, setActiveDipLimitModel] = useState<'A' | 'B' | 'C' | null>(null);

    const [showTable, setShowTable] = useState<boolean>(typeof initial.showTable === 'boolean' ? initial.showTable : true);
    const [showChart, setShowChart] = useState<boolean>(typeof initial.showChart === 'boolean' ? initial.showChart : true);
    const [showAllYears, setShowAllYears] = useState<boolean>(Boolean(initial.showAllYears));
    const [hasMounted, setHasMounted] = useState(false);
    const [loadedToast, setLoadedToast] = useState<string | null>(null);
    const [isReloadingSource, setIsReloadingSource] = useState(false);

    const initialCapital = Math.max(0, parseDecimalInput(initialCapitalStr));
    const contributionAmount = Math.max(0, parseDecimalInput(contributionStr));
    const years = Math.min(50, Math.max(1, Math.round(parseDecimalInput(yearsStr) || 1)));
    const dividendYield = Math.min(25, Math.max(0, parseDecimalInput(dividendYieldStr)));
    const priceAppreciation = Math.min(50, Math.max(-50, parseDecimalInput(priceAppreciationStr)));
    const rawDipAmountInput = Math.max(0, parseDecimalInput(dipAmountStr));
    const rawDipSharesInput = Math.max(0, parseDecimalInput(dipSharesStr));
    const rawDipDropPctInput = Math.min(60, Math.max(0, parseDecimalInput(dipDropPctStr)));

    useEffect(() => {
        setHasMounted(true);
    }, []);

    // Auto-collapse Multi-Auswahl when clicking outside or pressing Escape
    useEffect(() => {
        if (!isMultiPickerOpen) return;
        const handleMouseDown = (e: MouseEvent) => {
            const target = e.target as Node | null;
            if (
                target &&
                !multiPickerRef.current?.contains(target) &&
                !multiToggleRef.current?.contains(target)
            ) {
                setIsMultiPickerOpen(false);
            }
        };
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setIsMultiPickerOpen(false);
            }
        };
        document.addEventListener('mousedown', handleMouseDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleMouseDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isMultiPickerOpen]);

    useEffect(() => {
        if (!openInfoCard && !isDipInfoOpen && !isRhythmInfoOpen) return;
        const handleEsc = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setOpenInfoCard(null);
                setIsDipInfoOpen(false);
                setIsRhythmInfoOpen(false);
            }
        };
        document.addEventListener('keydown', handleEsc);
        return () => document.removeEventListener('keydown', handleEsc);
    }, [openInfoCard, isDipInfoOpen, isRhythmInfoOpen]);

    useEffect(() => {
        try {
            const payload: SavedCompoundState = {
                selectedSourceId,
                selectedPositionIds,
                initialCapital,
                originalInvested,
                contributionAmount,
                contributionInterval,
                years,
                dividendYield,
                priceAppreciation,
                reinvest,
                dipEnabled,
                dipAmount: rawDipAmountInput,
                dipInputMode,
                dipShares: rawDipSharesInput,
                dipDropPct: rawDipDropPctInput,
                dipTargetMode,
                dipTargetPrice: dipTargetPriceStr,
                dipDelayMonths,
                showTable,
                showChart,
                showAllYears
            };
            localStorage.setItem(COMPOUND_STORAGE_KEY, JSON.stringify(payload));
        } catch {}
    }, [
        selectedSourceId,
        selectedPositionIds,
        initialCapital,
        originalInvested,
        contributionAmount,
        contributionInterval,
        years,
        dividendYield,
        priceAppreciation,
        reinvest,
        dipEnabled,
        rawDipAmountInput,
        dipInputMode,
        rawDipSharesInput,
        rawDipDropPctInput,
        dipTargetMode,
        dipTargetPriceStr,
        dipDelayMonths,
        showTable,
        showChart,
        showAllYears
    ]);

    // Build portfolio sources (Depot aggregates, Dividend baskets & individual held ETFs/Stocks)
    const { sourceMetaMap, selectOptions, positionMetas } = useMemo(() => {
        const metaMap = new Map<string, SourcePresetMeta>();
        const opts: PresetSelectOption[] = [];
        const allPosMetas: SourcePresetMeta[] = [];

        const activePositions = positions.filter(p => p.shares > 0 && p.stock);

        const computePositionDividendChf = (p: typeof activePositions[number]) => {
            const s = p.stock;
            if (s.distributionPolicy === 'accumulating' || s.dividendFrequency === 'none') return 0;
            let divNative = 0;
            if (s.dividendAmount && s.dividendAmount > 0) {
                divNative = s.dividendAmount * p.shares * getFrequencyFactor(s.dividendFrequency);
            } else if (s.dividendYield && s.dividendYield > 0) {
                divNative = p.currentValue * (s.dividendYield / 100);
            }
            return convertToCHF(divNative, s.dividendCurrency || s.currency, rates);
        };

        const computeGroupGrowth = (groupPos: typeof activePositions, groupValueChf: number, groupYield: number) => {
            if (groupValueChf <= 0) return Math.max(2, Number((8 - groupYield).toFixed(1)));
            let weighted = 0;
            let weightSum = 0;
            groupPos.forEach(p => {
                const valChf = convertToCHF(p.currentValue, p.stock.currency, rates);
                if (valChf <= 0) return;
                const symUpper = (p.stock.symbol || '').toUpperCase();
                const isEtf = isEtfAsset(p.stock, null, symUpper);
                const etfPreset = ETF_PRESETS[symUpper];
                let g: number;
                if (etfPreset) {
                    g = etfPreset.growthA;
                } else if (p.stock.fairValueParams?.growthRate && p.stock.fairValueParams.growthRate > 0) {
                    g = Math.min(15, p.stock.fairValueParams.growthRate);
                } else if (isEtf) {
                    const dist = getEtfDistributionType(p.stock, null, symUpper, p.stock.dividendYield || 0);
                    g = dist === 'accumulating' ? 8.0 : 5.5;
                } else {
                    const y = p.stock.dividendYield || 0;
                    g = y >= 4.0 ? 3.5 : y >= 2.0 ? 5.5 : 8.0;
                }
                weighted += g * valChf;
                weightSum += valChf;
            });
            return weightSum > 0 ? Number((weighted / weightSum).toFixed(1)) : 6.0;
        };

        const registerGroupPreset = (
            id: string,
            label: string,
            sublabel: string,
            groupPos: typeof activePositions,
            isEtfGroup: boolean,
            overrideVal?: number,
            overrideCost?: number,
            overrideIncome?: number
        ) => {
            const valChf = overrideVal !== undefined
                ? overrideVal
                : groupPos.reduce((sum, p) => sum + convertToCHF(p.currentValue, p.stock.currency, rates), 0);
            if (valChf <= 0 || groupPos.length === 0) return;
            const costChf = overrideCost !== undefined
                ? overrideCost
                : groupPos.reduce((sum, p) => sum + p.costBasis * (p.averageEntryFxRate ?? 1), 0);
            const annualDivChf = overrideIncome !== undefined
                ? overrideIncome
                : groupPos.reduce((sum, p) => sum + computePositionDividendChf(p), 0);
            const mktYield = Number(((annualDivChf / valChf) * 100).toFixed(2));
            const yoc = costChf > 0 ? Number(((annualDivChf / costChf) * 100).toFixed(2)) : mktYield;
            const growth = computeGroupGrowth(groupPos, valChf, mktYield);
            const meta: SourcePresetMeta = {
                id,
                label,
                group: 'Depot-Übersicht',
                currentValueChf: valChf,
                costBasisChf: costChf,
                annualDividendChf: annualDivChf,
                dividendYield: mktYield,
                yieldOnCost: yoc,
                suggestedPriceGrowth: growth,
                isEtf: isEtfGroup,
                isAccumulating: isEtfGroup && mktYield === 0,
                hasDividend: annualDivChf > 0
            };
            metaMap.set(id, meta);
            opts.push({
                value: id,
                label,
                sublabel: mktYield > 0 ? `${sublabel} · ${mktYield.toFixed(2)} %` : sublabel,
                meta: formatCHF(valChf),
                group: 'Depot-Übersicht'
            });
        };

        const etfPos = activePositions.filter(p => isEtfAsset(p.stock, null, p.stock.symbol));
        const stockPos = activePositions.filter(p => !isEtfAsset(p.stock, null, p.stock.symbol));
        const divAllPos = activePositions.filter(p => computePositionDividendChf(p) > 0);
        const divStockPos = stockPos.filter(p => computePositionDividendChf(p) > 0);
        const divEtfPos = etfPos.filter(p => computePositionDividendChf(p) > 0);

        // 1. Aggregate presets (Depot + Dividenden-Bestand)
        const allPortfolioValue = totals.totalValueStock > 0 ? totals.totalValueStock : totals.totalValue;
        if (allPortfolioValue > 0 && activePositions.length > 0) {
            const allCost = totals.totalValueStock > 0 ? totals.totalCostStock : totals.totalCost;
            const allIncome = totals.totalValueStock > 0 ? totals.projectedYearlyDividends : totals.totalProjectedIncome;
            registerGroupPreset('group:all', 'Gesamt-Depot', `${activePositions.length} Titel`, activePositions, false, allPortfolioValue, allCost, allIncome);
        }
        if (divAllPos.length > 0) {
            registerGroupPreset('group:div_all', 'Alle Dividenden-Titel', `${divAllPos.length} Titel`, divAllPos, false);
        }
        if (divStockPos.length > 0) {
            registerGroupPreset('group:div_stocks', 'Dividenden-Aktien', `${divStockPos.length} Aktien`, divStockPos, false);
        }
        if (divEtfPos.length > 0) {
            registerGroupPreset('group:div_etfs', 'Dividenden-ETFs', `${divEtfPos.length} ETFs`, divEtfPos, true);
        }
        if (etfPos.length > 0 && totals.etfValue > 0) {
            registerGroupPreset('group:etfs', 'Alle ETFs', `${etfPos.length} ETFs`, etfPos, true, totals.etfValue, totals.etfCost);
        }
        if (stockPos.length > 0 && totals.stockValue > 0) {
            registerGroupPreset('group:stocks', 'Alle Aktien', `${stockPos.length} Aktien`, stockPos, false, totals.stockValue, totals.stockCost);
        }

        // 2. Individual ETFs & Stocks (with exact Yield on Cost + Kurs-Rendite matching DividendPlanner)
        const mapPosition = (p: typeof activePositions[number], groupName: string) => {
            const symUpper = (p.stock.symbol || '').toUpperCase();
            const valChf = convertToCHF(p.currentValue, p.stock.currency, rates);
            const entryFx = p.averageEntryFxRate ?? 1;
            const costChf = p.costBasis * entryFx;
            const isEtf = isEtfAsset(p.stock, null, symUpper);
            const etfPreset = ETF_PRESETS[symUpper];
            const distType = isEtf
                ? (etfPreset?.distribution || getEtfDistributionType(p.stock, null, symUpper, p.stock.dividendYield || 0))
                : null;
            const isAccumulating = isEtf && distType === 'accumulating';
            const divChf = computePositionDividendChf(p);

            const fFactor = getFrequencyFactor(p.stock.dividendFrequency);
            const annualPayoutNative = (p.stock.dividendAmount && p.stock.dividendAmount > 0 && fFactor > 0)
                ? p.stock.dividendAmount * fFactor
                : 0;
            const divCurSame = !p.stock.dividendCurrency || p.stock.dividendCurrency === p.stock.currency;

            const marketYield = isAccumulating
                ? 0
                : (annualPayoutNative > 0 && p.stock.currentPrice > 0 && divCurSame)
                    ? Number(((annualPayoutNative / p.stock.currentPrice) * 100).toFixed(2))
                    : (valChf > 0 && divChf > 0
                        ? Number(((divChf / valChf) * 100).toFixed(2))
                        : Number((p.stock.dividendYield || 0).toFixed(2)));

            const yieldOnCost = isAccumulating
                ? 0
                : (annualPayoutNative > 0 && p.buyPriceAvg > 0 && divCurSame)
                    ? Number(((annualPayoutNative / p.buyPriceAvg) * 100).toFixed(2))
                    : (costChf > 0 && divChf > 0
                        ? Number(((divChf / costChf) * 100).toFixed(2))
                        : marketYield);

            let suggestedGrowth = 6.0;
            if (etfPreset) {
                suggestedGrowth = etfPreset.growthA;
            } else if (p.stock.fairValueParams?.growthRate && p.stock.fairValueParams.growthRate > 0) {
                suggestedGrowth = Number(Math.min(15, p.stock.fairValueParams.growthRate).toFixed(1));
            } else if (isEtf) {
                suggestedGrowth = isAccumulating ? 8.0 : 5.5;
            } else {
                suggestedGrowth = marketYield >= 4.0 ? 3.5 : marketYield >= 2.0 ? 5.5 : 8.0;
            }

            const isGBp = p.stock.currency === 'GBp';
            const currentPriceNative = isGBp ? p.stock.currentPrice / 100 : p.stock.currentPrice;
            const buyPriceNative = isGBp ? p.buyPriceAvg / 100 : p.buyPriceAvg;
            const fxToChf = currentPriceNative > 0 && p.shares > 0
                ? valChf / (currentPriceNative * p.shares)
                : 1;
            const id = `pos:${p.id}`;
            const meta: SourcePresetMeta = {
                id,
                label: p.stock.name,
                symbol: p.stock.symbol,
                group: groupName,
                currentValueChf: valChf,
                costBasisChf: costChf,
                annualDividendChf: divChf,
                dividendYield: marketYield,
                yieldOnCost,
                suggestedPriceGrowth: suggestedGrowth,
                isEtf,
                isAccumulating,
                hasDividend: !isAccumulating && (divChf > 0 || marketYield > 0),
                shares: p.shares,
                buyPriceNative,
                currentPriceNative,
                currency: isGBp ? 'GBP' : p.stock.currency,
                fxToChf,
                positionId: p.id,
                stockId: p.stock.id,
                logoUrl: p.stock.logoUrl
            };
            metaMap.set(id, meta);
            allPosMetas.push(meta);
            opts.push({
                value: id,
                label: p.stock.name,
                sublabel: isAccumulating
                    ? `${p.stock.symbol} · Acc`
                    : (marketYield > 0 ? `${p.stock.symbol} · ${marketYield.toFixed(2)} %` : p.stock.symbol),
                meta: formatCHF(valChf),
                group: groupName
            });
        };

        [...etfPos]
            .sort((a, b) => convertToCHF(b.currentValue, b.stock.currency, rates) - convertToCHF(a.currentValue, a.stock.currency, rates))
            .forEach(p => mapPosition(p, 'ETFs im Bestand'));

        [...stockPos]
            .sort((a, b) => convertToCHF(b.currentValue, b.stock.currency, rates) - convertToCHF(a.currentValue, a.stock.currency, rates))
            .forEach(p => mapPosition(p, 'Aktien im Bestand'));

        return { sourceMetaMap: metaMap, selectOptions: opts, positionMetas: allPosMetas };
    }, [positions, totals, rates]);

    // Build synthetic activeSource when custom multi-selection is active
    const customMultiSource = useMemo<SourcePresetMeta | null>(() => {
        if (selectedSourceId !== 'custom:multi' || selectedPositionIds.length === 0) return null;
        const picked = selectedPositionIds
            .map(pid => sourceMetaMap.get(`pos:${pid}`))
            .filter((m): m is SourcePresetMeta => Boolean(m));
        if (picked.length === 0) return null;
        if (picked.length === 1) return picked[0];

        const sumVal = picked.reduce((s, m) => s + m.currentValueChf, 0);
        const sumCost = picked.reduce((s, m) => s + m.costBasisChf, 0);
        const sumDiv = picked.reduce((s, m) => s + m.annualDividendChf, 0);
        const weightedGrowth = sumVal > 0
            ? Number((picked.reduce((s, m) => s + m.suggestedPriceGrowth * m.currentValueChf, 0) / sumVal).toFixed(1))
            : 5.5;
        const mktYield = sumVal > 0 ? Number(((sumDiv / sumVal) * 100).toFixed(2)) : 0;
        const yoc = sumCost > 0 ? Number(((sumDiv / sumCost) * 100).toFixed(2)) : mktYield;
        const allAcc = picked.every(m => m.isAccumulating);
        const allEtf = picked.every(m => m.isEtf);

        return {
            id: 'custom:multi',
            label: `Eigene Auswahl · ${picked.length} Titel`,
            symbol: picked.slice(0, 4).map(m => m.symbol).filter(Boolean).join(', ') + (picked.length > 4 ? ` +${picked.length - 4}` : ''),
            group: 'Eigene Auswahl',
            currentValueChf: sumVal,
            costBasisChf: sumCost,
            annualDividendChf: sumDiv,
            dividendYield: mktYield,
            yieldOnCost: yoc,
            suggestedPriceGrowth: weightedGrowth,
            isEtf: allEtf,
            isAccumulating: allAcc,
            hasDividend: sumDiv > 0,
            linkedStocks: picked
                .filter(m => Boolean(m.stockId && m.symbol))
                .map(m => ({ stockId: m.stockId!, symbol: m.symbol!, label: m.label }))
        };
    }, [selectedSourceId, selectedPositionIds, sourceMetaMap]);

    const activeSource = selectedSourceId === 'custom:multi'
        ? customMultiSource
        : (selectedSourceId ? (sourceMetaMap.get(selectedSourceId) || null) : null);

    // Einmal-Zukauf: unterstützt sowohl CHF-Betrag als auch Stückzahl zu Zielkurs (und Rabatt % oder direkten Zielkurs)
    const dipUnitPriceNative = activeSource?.currentPriceNative && activeSource.currentPriceNative > 0
        ? activeSource.currentPriceNative
        : 0;
    const dipFxToChf = activeSource?.fxToChf && activeSource.fxToChf > 0
        ? activeSource.fxToChf
        : 0;
    const canUseDipShareMode = Boolean(dipUnitPriceNative > 0 && dipFxToChf > 0 && activeSource?.currency);
    const effectiveDipTargetMode: 'pct' | 'price' = canUseDipShareMode ? dipTargetMode : 'pct';
    const enteredDipTargetPrice = Math.max(0, parseDecimalInput(dipTargetPriceStr));
    const dipTargetPriceNativeCalc = effectiveDipTargetMode === 'price' && enteredDipTargetPrice > 0
        ? enteredDipTargetPrice
        : (dipUnitPriceNative > 0 ? dipUnitPriceNative * (1 - rawDipDropPctInput / 100) : 0);
    const dipDropPct = effectiveDipTargetMode === 'price' && dipUnitPriceNative > 0 && enteredDipTargetPrice > 0
        ? Math.min(60, Math.max(0, ((dipUnitPriceNative - enteredDipTargetPrice) / dipUnitPriceNative) * 100))
        : rawDipDropPctInput;
    const effectiveDipInputMode: 'chf' | 'shares' = canUseDipShareMode ? dipInputMode : 'chf';
    const dipTargetPriceChf = dipTargetPriceNativeCalc > 0 && dipFxToChf > 0
        ? dipTargetPriceNativeCalc * dipFxToChf
        : 0;
    const dipAmount = effectiveDipInputMode === 'shares' && dipTargetPriceChf > 0
        ? rawDipSharesInput * dipTargetPriceChf
        : rawDipAmountInput;

    // Bei Titelwechsel den direkten Zielkurs sauber auf den neuen Titel aktualisieren
    useEffect(() => {
        setActiveDipLimitModel(null);
        if (!canUseDipShareMode || dipTargetMode !== 'price') return;
        const nextTarget = dipUnitPriceNative * (1 - rawDipDropPctInput / 100);
        setDipTargetPriceStr(nextTarget > 0 ? nextTarget.toFixed(2) : '');
    }, [selectedSourceId]);

    // Kauflimits A / B / C / M und zugehöriger Fairer Wert (A / B / C) für den geladenen Einzeltitel
    const dipLimitPresets = useMemo(() => {
        if (!activeSource?.positionId) return null;
        const pos = positions.find(p => p.id === activeSource.positionId);
        const stock = pos?.stock;
        if (!stock) return null;
        const limits: any = getStockLimits(stock, rates);
        const isGBp = stock.currency === 'GBp';
        const norm = (v: number | null | undefined) =>
            v && v > 0 ? (isGBp ? v / 100 : v) : 0;
        const fvA = norm(limits.fvA);
        const fvB = norm(limits.fvB);
        const fvC = norm(limits.fvC);
        const fwMode = stock.fairValueParams?.valuationMode || 'conservative';
        const defaultFwVal = limits.activeType === 'fairValue' && stock.targetPrice && stock.targetPrice > 0
            ? norm(stock.targetPrice)
            : (fwMode === 'quality'
                ? (fvB || fvA)
                : fwMode === 'risk'
                    ? (fvC || fvA)
                    : fvA);
        const activeFwVal = activeDipLimitModel === 'A'
            ? (fvA || defaultFwVal)
            : activeDipLimitModel === 'B'
                ? (fvB || defaultFwVal)
                : activeDipLimitModel === 'C'
                    ? (fvC || defaultFwVal)
                    : defaultFwVal;
        const activeFwLabel = activeDipLimitModel ? `Fairer Wert ${activeDipLimitModel}` : 'Fairer Wert · FW';
        const activeFwShort = activeDipLimitModel ? `FW ${activeDipLimitModel}` : 'FW';
        const activeFwTone: 'blue' | 'purple' | 'amber' | 'sky' =
            activeDipLimitModel === 'A' ? 'blue'
            : activeDipLimitModel === 'B' ? 'purple'
            : activeDipLimitModel === 'C' ? 'amber'
            : 'sky';
        return {
            letters: [
                { key: 'A' as const, label: 'A', value: norm(limits.limitA), title: 'Kauflimit A · Sicherheit', tone: 'blue' as const },
                { key: 'B' as const, label: 'B', value: norm(limits.limitB), title: 'Kauflimit B · Qualität', tone: 'purple' as const },
                { key: 'C' as const, label: 'C', value: norm(limits.limitC), title: 'Kauflimit C · Risiko', tone: 'amber' as const },
                { key: 'M' as const, label: 'M', value: norm(limits.savedManualLimit), title: 'Kauflimit M · Manuell', tone: 'pink' as const }
            ],
            fairValue: {
                key: 'FW' as const,
                label: activeFwShort,
                value: activeFwVal,
                title: activeFwLabel,
                tone: activeFwTone
            }
        };
    }, [activeSource?.positionId, positions, rates, activeDipLimitModel]);

    const applyDipTargetPrice = (targetVal: number, limitKey?: 'A' | 'B' | 'C' | 'M' | 'FW') => {
        if (!(targetVal > 0)) return;
        if (limitKey === 'A' || limitKey === 'B' || limitKey === 'C') {
            setActiveDipLimitModel(limitKey);
        } else if (limitKey === 'M') {
            setActiveDipLimitModel(null);
        }
        setDipTargetMode('price');
        setDipTargetPriceStr(targetVal.toFixed(2));
        if (dipUnitPriceNative > 0) {
            const pct = Math.min(60, Math.max(0, ((dipUnitPriceNative - targetVal) / dipUnitPriceNative) * 100));
            setDipDropPctStr(pct.toFixed(1));
        }
    };

    const applyMetaToInputs = (meta: SourcePresetMeta, toastLabel: string) => {
        setInitialCapitalStr(String(Math.round(meta.currentValueChf)));
        setOriginalInvested(meta.costBasisChf > 0 ? Math.round(meta.costBasisChf) : null);
        setDividendYieldStr(String(meta.dividendYield));
        setPriceAppreciationStr(String(meta.suggestedPriceGrowth));
        // Thesaurierer legen intern wieder an; Ausschütter zahlen standardmässig aufs Konto aus
        setReinvest(meta.isAccumulating);
        setLoadedToast(toastLabel);
        window.setTimeout(() => setLoadedToast(null), 2200);
    };

    const handleSelectSource = (sourceId: string) => {
        setSelectedSourceId(sourceId);
        setSelectedPositionIds([]);
        setIsMultiPickerOpen(false);
        if (!sourceId) {
            setOriginalInvested(null);
            return;
        }
        const meta = sourceMetaMap.get(sourceId);
        if (!meta) return;
        applyMetaToInputs(meta, meta.symbol ? `${meta.symbol} geladen` : `${meta.label} geladen`);
        if (isLinked && onEmitLinkedSelection) {
            if (meta.stockId) {
                onEmitLinkedSelection({
                    source: 'compound',
                    kind: 'stock',
                    stockId: meta.stockId
                });
            } else if (sourceId.startsWith('group:')) {
                onEmitLinkedSelection({
                    source: 'compound',
                    kind: 'aggregate',
                    aggregatePresetId: sourceId,
                    aggregateLabel: meta.label,
                    capitalCHF: meta.currentValueChf,
                    annualIncomeCHF: meta.annualDividendChf,
                    yieldPct: meta.dividendYield
                });
            }
        }
    };

    // Synchronisation beim direkten Öffnen über „Rechner“ aus Positionen, Aktiendetails oder Kauf / Verkauf
    const consumedTransferKeyRef = useRef<number | null>(null);
    useEffect(() => {
        if (!initialTransfer || !isLinked) return;
        if (consumedTransferKeyRef.current === initialTransfer.key) return;
        if (!initialTransfer.stockId && !initialTransfer.positionId) return;
        const isProtectedGroupOrMulti =
            selectedSourceId.startsWith('group:') ||
            selectedSourceId === 'custom:multi' ||
            selectedPositionIds.length > 1;
        if (isProtectedGroupOrMulti) {
            consumedTransferKeyRef.current = initialTransfer.key;
            return;
        }
        if (positionMetas.length === 0) return;
        const matchMeta =
            (initialTransfer.positionId ? positionMetas.find(m => m.id === `pos:${initialTransfer.positionId}`) : undefined)
            || (initialTransfer.stockId ? positionMetas.find(m => m.stockId === initialTransfer.stockId) : undefined);
        consumedTransferKeyRef.current = initialTransfer.key;
        if (!matchMeta || matchMeta.id === selectedSourceId) return;
        setSelectedSourceId(matchMeta.id);
        setSelectedPositionIds([]);
        setIsMultiPickerOpen(false);
        applyMetaToInputs(matchMeta, matchMeta.symbol ? `${matchMeta.symbol} geladen` : `${matchMeta.label} geladen`);
    }, [initialTransfer, isLinked, positionMetas]);

    // Synchronisation von unteren Rechnern (schützt aktive Multi-Auswahl & Depot-Gruppen!)
    useEffect(() => {
        if (!linkedSelection || !isLinked || linkedSelection.source === 'compound') return;
        if (linkedSelection.kind !== 'stock' || !linkedSelection.stockId) return;
        const isProtectedGroupOrMulti =
            selectedSourceId.startsWith('group:') ||
            selectedSourceId === 'custom:multi' ||
            selectedPositionIds.length > 1;
        if (isProtectedGroupOrMulti) return;
        const matchMeta = positionMetas.find(m => m.stockId === linkedSelection.stockId);
        if (!matchMeta || matchMeta.id === selectedSourceId) return;
        setSelectedSourceId(matchMeta.id);
        setSelectedPositionIds([]);
        setIsMultiPickerOpen(false);
        applyMetaToInputs(matchMeta, matchMeta.symbol ? `${matchMeta.symbol} geladen` : `${matchMeta.label} geladen`);
    }, [linkedSelection?.key]);

    const handleReloadActiveSource = () => {
        if (!activeSource) return;
        setIsReloadingSource(true);
        applyMetaToInputs(
            activeSource,
            activeSource.symbol ? `${activeSource.symbol} neu geladen` : `${activeSource.label} neu geladen`
        );
        window.setTimeout(() => setIsReloadingSource(false), 450);
    };

    const applyCustomSelection = (nextPosIds: string[]) => {
        setSelectedPositionIds(nextPosIds);
        if (nextPosIds.length === 0) {
            if (selectedSourceId === 'custom:multi' || selectedSourceId.startsWith('pos:')) {
                setSelectedSourceId('');
                setOriginalInvested(null);
            }
            return;
        }
        const picked = nextPosIds
            .map(pid => sourceMetaMap.get(`pos:${pid}`))
            .filter((m): m is SourcePresetMeta => Boolean(m));
        if (picked.length === 0) return;

        if (picked.length === 1) {
            setSelectedSourceId(picked[0].id);
            applyMetaToInputs(picked[0], picked[0].symbol ? `${picked[0].symbol} geladen` : `${picked[0].label} geladen`);
            if (isLinked && onEmitLinkedSelection && picked[0].stockId) {
                onEmitLinkedSelection({
                    source: 'compound',
                    kind: 'stock',
                    stockId: picked[0].stockId
                });
            }
            return;
        }

        const sumVal = picked.reduce((s, m) => s + m.currentValueChf, 0);
        const sumCost = picked.reduce((s, m) => s + m.costBasisChf, 0);
        const sumDiv = picked.reduce((s, m) => s + m.annualDividendChf, 0);
        const weightedGrowth = sumVal > 0
            ? Number((picked.reduce((s, m) => s + m.suggestedPriceGrowth * m.currentValueChf, 0) / sumVal).toFixed(1))
            : 5.5;
        const mktYield = sumVal > 0 ? Number(((sumDiv / sumVal) * 100).toFixed(2)) : 0;
        const yoc = sumCost > 0 ? Number(((sumDiv / sumCost) * 100).toFixed(2)) : mktYield;

        setSelectedSourceId('custom:multi');
        applyMetaToInputs({
            id: 'custom:multi',
            label: `${picked.length} Titel`,
            group: 'Eigene Auswahl',
            currentValueChf: sumVal,
            costBasisChf: sumCost,
            annualDividendChf: sumDiv,
            dividendYield: mktYield,
            yieldOnCost: yoc,
            suggestedPriceGrowth: weightedGrowth,
            isEtf: picked.every(m => m.isEtf),
            isAccumulating: picked.every(m => m.isAccumulating),
            hasDividend: sumDiv > 0
        }, `${picked.length} Titel kombiniert`);
        if (isLinked && onEmitLinkedSelection) {
            onEmitLinkedSelection({
                source: 'compound',
                kind: 'aggregate',
                aggregatePresetId: 'custom:multi',
                aggregateLabel: `Multi-Auswahl · ${picked.length} Titel`,
                capitalCHF: sumVal,
                annualIncomeCHF: sumDiv,
                yieldPct: mktYield
            });
        }
    };

    const toggleMultiPosition = (posId: string) => {
        const currentIds = selectedPositionIds.length > 0
            ? selectedPositionIds
            : (selectedSourceId.startsWith('pos:') ? [selectedSourceId.slice(4)] : []);
        const exists = currentIds.includes(posId);
        const next = exists
            ? currentIds.filter(id => id !== posId)
            : [...currentIds, posId];
        applyCustomSelection(next);
    };

    const filteredPickerMetas = useMemo(() => {
        if (multiFilter === 'dividends') return positionMetas.filter(m => m.hasDividend);
        if (multiFilter === 'div_stocks') return positionMetas.filter(m => !m.isEtf && m.hasDividend);
        if (multiFilter === 'div_etfs') return positionMetas.filter(m => m.isEtf && m.hasDividend);
        return positionMetas;
    }, [positionMetas, multiFilter]);

    const handleApplyGrowthPreset = (priceGrowthPct: number) => {
        setPriceAppreciationStr(String(priceGrowthPct));
    };

    const stepContribution = (dir: 1 | -1) => {
        const current = contributionAmount;
        if (dir === 1) {
            const nextPreset = SPARRATE_STEPS.find(s => s > current);
            if (nextPreset !== undefined) {
                setContributionStr(String(nextPreset));
            } else {
                setContributionStr(String(Math.floor(current / 250) * 250 + 250));
            }
        } else {
            if (current <= 0) return;
            if (current > 1000) {
                const prev = Math.ceil(current / 250) * 250 - 250;
                setContributionStr(String(Math.max(1000, prev)));
                return;
            }
            const prevPresets = SPARRATE_STEPS.filter(s => s < current);
            const prev = prevPresets.length > 0 ? prevPresets[prevPresets.length - 1] : 0;
            setContributionStr(String(prev));
        }
    };

    const handleResetDefaults = () => {
        setSelectedSourceId('');
        setSelectedPositionIds([]);
        setIsMultiPickerOpen(false);
        setInitialCapitalStr('10000');
        setOriginalInvested(null);
        setContributionStr('500');
        setContributionInterval('monthly');
        setYearsStr('10');
        setDividendYieldStr('2');
        setPriceAppreciationStr('6');
        setReinvest(false);
        setDipEnabled(false);
        setDipInputMode('chf');
        setDipAmountStr('20000');
        setDipSharesStr('250');
        setDipTargetMode('pct');
        setDipDropPctStr('9');
        setDipTargetPriceStr('');
        setDipDelayMonths(6);
        setDipYears(1);
    };

    const annualContribution = contributionAmount * INTERVAL_META[contributionInterval].perYear;
    const isEffectivelyAccumulating = dividendYield <= 0.001;
    const totalAnnualRatePct = useMemo(() => {
        const g = priceAppreciation / 100;
        const d = dividendYield / 100;
        const mPrice = Math.pow(Math.max(0.01, 1 + g), 1 / 12) - 1;
        if (reinvest && d > 0) {
            return (Math.pow(1 + mPrice + d / 12, 12) - 1) * 100;
        }
        return priceAppreciation + dividendYield;
    }, [priceAppreciation, dividendYield, reinvest]);

    // Core monthly simulation engine (exact compounding + no-reinvest comparison + optional dip injection)
    const simulation = useMemo(() => {
        const g = priceAppreciation / 100;
        const d = dividendYield / 100;
        const mPrice = Math.pow(Math.max(0.01, 1 + g), 1 / 12) - 1;
        const mDivRate = d / 12;

        // Also run parallel tracks: without reinvest AND without Sparrate (for direct comparison)
        let capital = initialCapital;
        let invested = initialCapital;
        let noReinvestCapital = initialCapital;
        let noSavingsCapital = initialCapital;
        let noSavingsNoReinvestCapital = initialCapital;
        let noSavingsDivPaid = 0;
        let totalSavingsContrib = 0;
        let cumulativeDivPaid = 0;
        let cumulativeDivReinvested = 0;
        let cumulativePriceGain = 0;

        const dipEffectiveMonth = dipEnabled && dipAmount > 0 && Math.round(dipDelayMonths) <= years * 12
            ? Math.max(0, Math.round(dipDelayMonths))
            : -1;
        const dipMultiplier = dipDropPct > 0 && dipDropPct < 90 ? 1 / (1 - dipDropPct / 100) : 1;

        // Apply month-0 immediate dip injection if delay === 0
        if (dipEffectiveMonth === 0) {
            const effectiveAdded = dipAmount * dipMultiplier;
            invested += dipAmount;
            capital += effectiveAdded;
            noReinvestCapital += effectiveAdded;
            noSavingsCapital += effectiveAdded;
            noSavingsNoReinvestCapital += effectiveAdded;
            cumulativePriceGain += (effectiveAdded - dipAmount);
        }

        const hasExistingProfitBand = Boolean(originalInvested && originalInvested > 0 && initialCapital > originalInvested);
        const existingGainBandRounded = hasExistingProfitBand ? Math.round(initialCapital - originalInvested!) : 0;

        const rows: Array<{
            yearIndex: number;
            yearLabel: string;
            capital: number;
            invested: number;
            chartBaseInvested: number;
            chartExistingGain: number;
            priceGainPart: number;
            divGainPart: number;
            totalGain: number;
            totalGainSincePurchase: number | null;
            yearlyGrowth: number;
            annualDividend: number;
            cumulativeDivPaid: number;
            noReinvestTotal: number;
            projectedSharePriceNative: number | null;
        }> = [];

        const pushYear = (yr: number, yearlyGrowth: number, annualDiv: number) => {
            const depotGainRounded = Math.round(capital - invested);
            const paidDivRounded = Math.round(cumulativeDivPaid);
            // In Auszahlen mode, Depot Gewinn & Zuwachs count ONLY Kursgewinn (+ Sparrate); Dividende stays separate in KPI 4
            const totalGainRounded = depotGainRounded;
            const divGainRounded = reinvest && d > 0
                ? Math.min(Math.max(0, depotGainRounded), Math.round(Math.max(0, capital - noReinvestCapital)))
                : 0;
            const priceGainRounded = reinvest
                ? Math.max(0, depotGainRounded - divGainRounded)
                : depotGainRounded;
            const sharePriceNative = activeSource?.currentPriceNative && activeSource.currentPriceNative > 0
                ? activeSource.currentPriceNative * Math.pow(Math.max(0.01, 1 + g), yr)
                : null;
            const freshAdded = invested - initialCapital;
            const chartBaseInvested = hasExistingProfitBand
                ? Math.round(originalInvested! + freshAdded)
                : Math.round(invested);
            const totalGainSincePurchase = originalInvested && originalInvested > 0
                ? Math.round(capital - (originalInvested + freshAdded))
                : null;

            rows.push({
                yearIndex: yr,
                yearLabel: yr === 0 ? 'Heute' : (years <= 10 ? `Jahr ${yr}` : `J${yr}`),
                capital: Math.round(capital),
                invested: Math.round(invested),
                chartBaseInvested,
                chartExistingGain: existingGainBandRounded,
                priceGainPart: priceGainRounded,
                divGainPart: divGainRounded,
                totalGain: totalGainRounded,
                totalGainSincePurchase,
                yearlyGrowth: Math.round(yearlyGrowth),
                annualDividend: Math.round(annualDiv),
                cumulativeDivPaid: paidDivRounded,
                noReinvestTotal: Math.round(noReinvestCapital),
                projectedSharePriceNative: sharePriceNative
            });
        };

        pushYear(0, 0, capital * d);

        for (let yr = 1; yr <= years; yr++) {
            const startYearCapital = capital;
            let yearContrib = 0;
            let yearDivSum = 0;

            for (let mInYr = 1; mInYr <= 12; mInYr++) {
                const absMonth = (yr - 1) * 12 + mInYr;

                // Regular contribution at start of period
                let contribThisMonth = 0;
                if (contributionAmount > 0) {
                    if (contributionInterval === 'monthly') {
                        contribThisMonth = contributionAmount;
                    } else if (contributionInterval === 'quarterly' && (mInYr - 1) % 3 === 0) {
                        contribThisMonth = contributionAmount;
                    } else if (contributionInterval === 'yearly' && mInYr === 1) {
                        contribThisMonth = contributionAmount;
                    }
                }
                if (contribThisMonth > 0) {
                    invested += contribThisMonth;
                    capital += contribThisMonth;
                    noReinvestCapital += contribThisMonth;
                    totalSavingsContrib += contribThisMonth;
                    yearContrib += contribThisMonth;
                }

                // Optional dip / one-time lump sum injection after dipEffectiveMonth full months
                if (dipEffectiveMonth > 0 && dipEffectiveMonth < years * 12 && absMonth === dipEffectiveMonth + 1) {
                    const effectiveAdded = dipAmount * dipMultiplier;
                    invested += dipAmount;
                    capital += effectiveAdded;
                    noReinvestCapital += effectiveAdded;
                    noSavingsCapital += effectiveAdded;
                    noSavingsNoReinvestCapital += effectiveAdded;
                    cumulativePriceGain += (effectiveAdded - dipAmount);
                    yearContrib += dipAmount;
                }

                // Monthly return (exact Kursgewinn + exact Dividendenrendite d/12)
                const monthPriceGain = capital * mPrice;
                const monthDiv = capital * mDivRate;

                capital += monthPriceGain;
                cumulativePriceGain += monthPriceGain;

                if (reinvest) {
                    capital += monthDiv;
                    cumulativeDivReinvested += monthDiv;
                } else {
                    cumulativeDivPaid += monthDiv;
                }
                yearDivSum += monthDiv;

                // Parallel non-reinvested portfolio (price appreciation only)
                noReinvestCapital += noReinvestCapital * mPrice;

                // Parallel portfolio without Sparrate (same returns, reinvest & dip)
                const noSavPriceGain = noSavingsCapital * mPrice;
                const noSavDiv = noSavingsCapital * mDivRate;
                noSavingsCapital += noSavPriceGain;
                if (reinvest) {
                    noSavingsCapital += noSavDiv;
                } else {
                    noSavingsDivPaid += noSavDiv;
                }
                noSavingsNoReinvestCapital += noSavingsNoReinvestCapital * mPrice;

                // Edge case: dip arrives exactly at end of horizon (e.g. 12 Mt. on 1-year horizon)
                if (dipEffectiveMonth === years * 12 && absMonth === years * 12) {
                    const effectiveAdded = dipAmount * dipMultiplier;
                    invested += dipAmount;
                    capital += effectiveAdded;
                    noReinvestCapital += effectiveAdded;
                    noSavingsCapital += effectiveAdded;
                    noSavingsNoReinvestCapital += effectiveAdded;
                    cumulativePriceGain += (effectiveAdded - dipAmount);
                    yearContrib += dipAmount;
                }
            }

            // Pure investment growth in this year (excluding fresh money added during the year)
            const pureYearlyGrowth = (capital - startYearCapital) - yearContrib;
            pushYear(yr, pureYearlyGrowth, yearDivSum);
        }

        // Isolated monthly simulator (exact same mPrice / mDivRate / reinvest logic as main engine)
        const runIsolated = (
            contribForMonth: (absMonth: number, mInYr: number) => number,
            finalInjection = 0,
            horizonYears = years
        ) => {
            let cap = 0;
            let paid = 0;
            for (let yr = 1; yr <= horizonYears; yr++) {
                for (let mInYr = 1; mInYr <= 12; mInYr++) {
                    const absMonth = (yr - 1) * 12 + mInYr;
                    cap += contribForMonth(absMonth, mInYr);
                    const pGain = cap * mPrice;
                    const dGain = cap * mDivRate;
                    cap += pGain;
                    if (reinvest) {
                        cap += dGain;
                    } else {
                        paid += dGain;
                    }
                }
            }
            cap += finalInjection;
            return {
                capital: cap,
                paidDiv: paid,
                total: cap + (reinvest ? 0 : paid)
            };
        };

        // Dedicated Sofort vs. Monatlich gestaffelt vs. Rücksetzer comparison (isolated on dipAmount)
        const rawEffRateAnnual = (priceAppreciation + (reinvest ? dividendYield : 0)) / 100;
        const flatSim = { capital: dipAmount, paidDiv: 0, total: dipAmount };
        const sofortSim = dipYears === 0
            ? flatSim
            : runIsolated((absMonth) => (absMonth === 1 ? dipAmount : 0), 0, dipYears);
        const staggeredMonthlySlice = dipAmount / 12;
        const staggeredSim = dipYears === 0
            ? flatSim
            : runIsolated((absMonth) => (absMonth <= 12 ? staggeredMonthlySlice : 0), 0, dipYears);
        const dipSim = dipDelayMonths < dipYears * 12
            ? runIsolated((absMonth) => (absMonth === dipDelayMonths + 1 ? dipAmount * dipMultiplier : 0), 0, dipYears)
            : dipDelayMonths === dipYears * 12
                ? { capital: dipAmount * dipMultiplier, paidDiv: 0, total: dipAmount * dipMultiplier }
                : flatSim;
        const sofortEnd = sofortSim.total;
        const staggeredEnd = staggeredSim.total;
        const dipEnd = dipSim.total;
        const dipDiff = Math.round(dipEnd) - Math.round(sofortEnd);
        const staggeredDiffVsSofort = Math.round(staggeredEnd) - Math.round(sofortEnd);
        const breakEvenMonths = dipDropPct > 0 && rawEffRateAnnual > 0.001
            ? Math.min(240, (12 * Math.log(dipMultiplier)) / Math.log(1 + rawEffRateAnnual))
            : 0;

        // Sparplan-Vergleich bei gleicher Jahressumme: Monatlich vs. Quartalsweise vs. Jährlich
        const rhythmPaidIn = Math.round(annualContribution * years);
        const rhythmMonthlySim = annualContribution > 0
            ? runIsolated(() => annualContribution / 12)
            : { capital: 0, paidDiv: 0, total: 0 };
        const rhythmQuarterlySim = annualContribution > 0
            ? runIsolated((_, mInYr) => ((mInYr - 1) % 3 === 0 ? annualContribution / 4 : 0))
            : { capital: 0, paidDiv: 0, total: 0 };
        const rhythmYearlySim = annualContribution > 0
            ? runIsolated((_, mInYr) => (mInYr === 1 ? annualContribution : 0))
            : { capital: 0, paidDiv: 0, total: 0 };
        const rhythmMonthlyEnd = Math.round(rhythmMonthlySim.total);
        const rhythmQuarterlyEnd = Math.round(rhythmQuarterlySim.total);
        const rhythmYearlyEnd = Math.round(rhythmYearlySim.total);
        const rhythmYearlyDiffVsMonthly = rhythmYearlyEnd - rhythmMonthlyEnd;
        const rhythmQuarterlyDiffVsMonthly = rhythmQuarterlyEnd - rhythmMonthlyEnd;
        const rhythmYearlyExtraPct = rhythmPaidIn > 0 ? (rhythmYearlyDiffVsMonthly / rhythmPaidIn) * 100 : 0;

        // Extra shares calculation if a single position with price/FX is selected
        let extraSharesNow: number | null = null;
        let sharesAtCurrent: number | null = null;
        let sharesAtDip: number | null = null;
        let dipTargetPriceNative: number | null = null;
        if (activeSource?.currentPriceNative && activeSource.currentPriceNative > 0 && activeSource.fxToChf && activeSource.fxToChf > 0) {
            const dipAmountNative = dipAmount / activeSource.fxToChf;
            const targetPrice = dipTargetPriceNativeCalc > 0
                ? dipTargetPriceNativeCalc
                : activeSource.currentPriceNative * (1 - dipDropPct / 100);
            dipTargetPriceNative = targetPrice;
            sharesAtCurrent = dipAmountNative / activeSource.currentPriceNative;
            sharesAtDip = targetPrice > 0 ? dipAmountNative / targetPrice : null;
            if (sharesAtDip !== null) {
                extraSharesNow = sharesAtDip - sharesAtCurrent;
            }
        }

        // Nachkauf-Dividenden-Rendite & neuer Misch-YoC (Einkauf vs. Nachkauf heute vs. Rücksetzer)
        const dipBuyYieldPct = dividendYield > 0 ? dividendYield * dipMultiplier : 0;
        const extraAnnualDivAtCurrent = dipAmount * (dividendYield / 100);
        const extraAnnualDivAtDip = dipAmount * (dipBuyYieldPct / 100);
        const baseAnnualDivNow = activeSource?.annualDividendChf && activeSource.annualDividendChf > 0
            ? activeSource.annualDividendChf
            : initialCapital * (dividendYield / 100);
        const baseCostForYoC = originalInvested && originalInvested > 0 ? originalInvested : initialCapital;
        const currentYoCPct = baseCostForYoC > 0 ? (baseAnnualDivNow / baseCostForYoC) * 100 : dividendYield;
        const blendedYoCAtCurrent = (baseCostForYoC + dipAmount) > 0
            ? ((baseAnnualDivNow + extraAnnualDivAtCurrent) / (baseCostForYoC + dipAmount)) * 100
            : dividendYield;
        const blendedYoCAtDip = (baseCostForYoC + dipAmount) > 0
            ? ((baseAnnualDivNow + extraAnnualDivAtDip) / (baseCostForYoC + dipAmount)) * 100
            : dipBuyYieldPct;

        const depotGainWithoutSavingsRounded = Math.round(noSavingsCapital - (invested - totalSavingsContrib));
        const divPaidWithoutSavingsRounded = Math.round(noSavingsDivPaid);
        const gainWithoutSavingsRounded = depotGainWithoutSavingsRounded;
        const divGainWithoutSavingsRounded = reinvest && d > 0
            ? Math.min(Math.max(0, depotGainWithoutSavingsRounded), Math.round(Math.max(0, noSavingsCapital - noSavingsNoReinvestCapital)))
            : 0;
        const priceGainWithoutSavingsRounded = reinvest
            ? Math.max(0, depotGainWithoutSavingsRounded - divGainWithoutSavingsRounded)
            : depotGainWithoutSavingsRounded;
        const finalRowObj = rows[rows.length - 1];

        return {
            rows,
            finalRow: finalRowObj,
            cumulativeDivReinvested: Math.round(cumulativeDivReinvested),
            cumulativeDivPaid: Math.round(cumulativeDivPaid),
            totalSavingsContrib: Math.round(totalSavingsContrib),
            endCapitalWithoutSavings: Math.round(noSavingsCapital),
            gainWithoutSavings: gainWithoutSavingsRounded,
            priceGainWithoutSavings: priceGainWithoutSavingsRounded,
            divGainWithoutSavings: divGainWithoutSavingsRounded,
            divPaidWithoutSavings: divPaidWithoutSavingsRounded,
            savingsEndDiff: Math.round(capital - noSavingsCapital),
            savingsCompoundBonus: finalRowObj.totalGain - gainWithoutSavingsRounded,
            reinvestAdvantage: finalRowObj.divGainPart,
            dipComparison: {
                sofortEnd: Math.round(sofortEnd),
                sofortPaidDiv: Math.round(sofortSim.paidDiv),
                staggeredEnd: Math.round(staggeredEnd),
                staggeredPaidDiv: Math.round(staggeredSim.paidDiv),
                staggeredMonthlySlice,
                staggeredDiffVsSofort,
                dipEnd: Math.round(dipEnd),
                dipPaidDiv: Math.round(dipSim.paidDiv),
                diff: dipDiff,
                breakEvenMonths: Math.round(breakEvenMonths),
                dipTargetPriceNative,
                sharesAtCurrent,
                sharesAtDip,
                extraSharesNow,
                dipBuyYieldPct,
                extraAnnualDivAtCurrent: Math.round(extraAnnualDivAtCurrent),
                extraAnnualDivAtDip: Math.round(extraAnnualDivAtDip),
                currentYoCPct,
                blendedYoCAtCurrent,
                blendedYoCAtDip
            },
            rhythmComparison: {
                totalPaidIn: rhythmPaidIn,
                monthlyEnd: rhythmMonthlyEnd,
                monthlyGain: rhythmMonthlyEnd - rhythmPaidIn,
                monthlyPaidDiv: Math.round(rhythmMonthlySim.paidDiv),
                quarterlyEnd: rhythmQuarterlyEnd,
                quarterlyGain: rhythmQuarterlyEnd - rhythmPaidIn,
                quarterlyPaidDiv: Math.round(rhythmQuarterlySim.paidDiv),
                quarterlyDiffVsMonthly: rhythmQuarterlyDiffVsMonthly,
                yearlyEnd: rhythmYearlyEnd,
                yearlyGain: rhythmYearlyEnd - rhythmPaidIn,
                yearlyPaidDiv: Math.round(rhythmYearlySim.paidDiv),
                yearlyDiffVsMonthly: rhythmYearlyDiffVsMonthly,
                yearlyExtraPct: rhythmYearlyExtraPct
            }
        };
    }, [
        initialCapital,
        originalInvested,
        contributionAmount,
        contributionInterval,
        annualContribution,
        years,
        dividendYield,
        priceAppreciation,
        reinvest,
        dipEnabled,
        dipAmount,
        dipDropPct,
        dipDelayMonths,
        dipYears,
        activeSource
    ]);

    const finalRow = simulation.finalRow;
    const gainSharePct = finalRow.capital > 0 ? (Math.max(0, finalRow.totalGain) / finalRow.capital) * 100 : 0;
    const totalSinceOriginalCost = originalInvested && originalInvested > 0
        ? finalRow.capital - (originalInvested + (finalRow.invested - initialCapital))
        : null;
    const yieldOnInvestedPct = finalRow.invested > 0
        ? (finalRow.yearlyGrowth / finalRow.invested) * 100
        : 0;

    const existingProfitChf = originalInvested && originalInvested > 0 ? initialCapital - originalInvested : null;
    const existingProfitPct = originalInvested && originalInvested > 0 ? ((initialCapital - originalInvested) / originalInvested) * 100 : null;

    const hasPriorPositionDiff = existingProfitChf !== null && Math.abs(existingProfitChf) >= 1;

    const visibleTableRows = useMemo(() => {
        const includeStart = hasPriorPositionDiff;
        if (showAllYears || years <= 10) {
            return simulation.rows.filter(r => includeStart ? r.yearIndex >= 0 : r.yearIndex > 0);
        }
        const milestones = new Set([1, 2, 3, 5, 10, 15, 20, 25, 30, 40, 50, years]);
        return simulation.rows.filter(r => (includeStart && r.yearIndex === 0) || (r.yearIndex > 0 && milestones.has(r.yearIndex)));
    }, [simulation.rows, showAllYears, years, hasPriorPositionDiff]);

    const activeGrowthPresets = isEffectivelyAccumulating ? ACCUMULATING_RETURN_PRESETS : DISTRIBUTING_GROWTH_PRESETS;
    const growthPresetMatch = (target: number) => Math.abs(priceAppreciation - target) < 0.05;
    const actualGrowthPresetValue = existingProfitPct !== null
        ? Math.min(50, Math.max(-50, Number(existingProfitPct.toFixed(1))))
        : null;
    const matchedFixedGrowthPreset = activeGrowthPresets.find(p => growthPresetMatch(p.priceGrowth)) || null;
    const isActualGrowthSelected = !matchedFixedGrowthPreset && actualGrowthPresetValue !== null && growthPresetMatch(actualGrowthPresetValue);
    const activeGrowthShortLabel = matchedFixedGrowthPreset
        ? matchedFixedGrowthPreset.shortLabel
        : isActualGrowthSelected
            ? 'Aktuell'
            : 'Eigene';

    return (
        <div className="p-4 sm:p-5 rounded-xl bg-card border border-border shadow-sm space-y-4">
            {/* Header Row: Title + Portfolio Source Picker + Reset */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 flex-wrap">
                    <div className="p-2 rounded-lg bg-primary/15 text-primary shrink-0">
                        <Calculator className="size-5" />
                    </div>
                    <div>
                        <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-bold text-lg text-foreground leading-tight">Zinseszins Rechner</h3>
                            <span
                                className="h-6 px-2 py-0 rounded-md bg-blue-500/15 border border-blue-500/30 text-blue-600 dark:text-blue-400 text-xs font-bold inline-flex items-center justify-center leading-none"
                                title={!isEffectivelyAccumulating
                                    ? (reinvest
                                        ? `Reinvest aktiv\nKursgewinn ${formatNumber(priceAppreciation, 1)} % + wieder angelegte Dividende ${formatNumber(dividendYield, 2)} %\n= effektiv ${formatNumber(totalAnnualRatePct, 1)} % p.a.`
                                        : `Auszahlen aktiv\nDepot wächst mit ${formatNumber(priceAppreciation, 1)} % Kursgewinn p.a.\nZusätzlich fliessen ${formatNumber(dividendYield, 2)} % Dividende bar aufs Konto\n(= ${formatNumber(priceAppreciation + dividendYield, 2)} % Gesamtrendite).`)
                                    : `Reines Kurswachstum ${formatNumber(priceAppreciation, 1)} % p.a.`}
                            >
                                {!isEffectivelyAccumulating
                                    ? (reinvest
                                        ? `Gesamt ${formatNumber(totalAnnualRatePct, 1)} % p.a. · Reinvest`
                                        : `Depot ${formatNumber(priceAppreciation, 1)} % · Konto-Div. ${formatNumber(dividendYield, 2)} %`)
                                    : `Gesamt ${formatNumber(totalAnnualRatePct, 1)} % p.a.`}
                            </span>
                            {loadedToast && (
                                <span className="h-6 px-2 py-0 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-600 dark:text-emerald-400 text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none">
                                    <Check className="size-3" />
                                    <span>{loadedToast}</span>
                                </span>
                            )}
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                            Depot, einzelne ETFs oder Aktien direkt übernehmen – inkl. Sparrate, Reinvest und Rücksetzer-Check
                        </p>
                    </div>
                </div>

                {/* Source Selector + Multi-Picker + Reset */}
                <div className="flex items-center gap-2 w-full lg:w-auto lg:min-w-[520px]">
                    {selectOptions.length > 0 && (
                        <div className="flex-1 min-w-0 flex items-center gap-1.5">
                            <Wallet className="size-4 text-primary shrink-0 hidden sm:block" />
                            <CalculatorPresetSelect
                                value={selectedSourceId === 'custom:multi' ? '' : selectedSourceId}
                                onChange={handleSelectSource}
                                options={selectOptions}
                                placeholder={selectedSourceId === 'custom:multi'
                                    ? `Eigene Auswahl · ${selectedPositionIds.length} Titel`
                                    : 'Aus Bestand übernehmen · Depot, Dividenden, ETFs...'}
                                ariaLabel="Bestandsposition oder Depot in Zinseszins-Rechner laden"
                                menuClassName="sm:left-auto sm:right-0 sm:w-[440px] lg:w-[480px] max-w-[calc(100vw-2rem)]"
                            />
                        </div>
                    )}
                    {positionMetas.length > 0 && (
                        <button
                            ref={multiToggleRef}
                            type="button"
                            onClick={() => setIsMultiPickerOpen(v => !v)}
                            aria-expanded={isMultiPickerOpen}
                            title={'Einzelne oder mehrere Dividenden-Aktien\n& ETFs aus dem Bestand kombinieren'}
                            className={cn(
                                "h-8 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-none transition-colors cursor-pointer shrink-0 whitespace-nowrap shadow-xs",
                                isMultiPickerOpen || selectedSourceId === 'custom:multi'
                                    ? "bg-blue-600 text-white border-blue-500"
                                    : "bg-white hover:bg-slate-50 border-slate-300 hover:border-slate-400 dark:bg-slate-900/85 dark:hover:bg-slate-800/95 dark:border-slate-500/75 dark:hover:border-blue-400/70 text-foreground"
                            )}
                        >
                            <ListChecks className="size-3.5" />
                            <span>
                                {selectedPositionIds.length > 1 ? `Auswahl ${selectedPositionIds.length}` : 'Multi-Auswahl'}
                            </span>
                            {isMultiPickerOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={handleResetDefaults}
                        title="Standardwerte wiederherstellen"
                        className="h-8 px-2.5 py-0 rounded-lg border bg-white hover:bg-slate-50 border-slate-300 hover:border-slate-400 dark:bg-slate-900/85 dark:hover:bg-slate-800/95 dark:border-slate-500/75 dark:hover:border-blue-400/70 text-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-none transition-colors cursor-pointer shrink-0 shadow-xs"
                    >
                        <RotateCcw className="size-3.5" />
                        <span className="hidden sm:inline">Reset</span>
                    </button>
                </div>
            </div>

            {/* Collapsible Multi-Select Portfolio Picker (especially for Dividend Stocks & ETFs) */}
            {isMultiPickerOpen && positionMetas.length > 0 && (
                <div
                    ref={multiPickerRef}
                    className="p-3 rounded-xl border border-blue-500/45 bg-muted/25 dark:bg-slate-900/55 space-y-2.5"
                >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                            {([
                                { key: 'dividends', label: 'Nur Dividenden' },
                                { key: 'div_stocks', label: 'Div.-Aktien' },
                                { key: 'div_etfs', label: 'Div.-ETFs' },
                                { key: 'all', label: 'Alle Bestandstitel' }
                            ] as Array<{ key: MultiPickerFilter; label: string }>).map(tab => (
                                <button
                                    key={tab.key}
                                    type="button"
                                    onClick={() => setMultiFilter(tab.key)}
                                    className={cn(
                                        "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center leading-none transition-colors cursor-pointer whitespace-nowrap",
                                        multiFilter === tab.key
                                            ? "bg-blue-600 text-white border-blue-500"
                                            : "bg-white hover:bg-slate-50 border-slate-300 dark:bg-slate-900/85 dark:hover:bg-slate-800 dark:border-slate-600/75 text-foreground"
                                    )}
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                                type="button"
                                onClick={() => applyCustomSelection(filteredPickerMetas.map(m => m.positionId!).filter(Boolean))}
                                className="h-7 px-2.5 py-0 rounded-lg border border-slate-300 dark:border-slate-600/75 bg-white hover:bg-slate-50 dark:bg-slate-900/85 dark:hover:bg-slate-800 text-xs font-semibold text-foreground inline-flex items-center justify-center leading-none transition-colors cursor-pointer whitespace-nowrap"
                            >
                                Alle {filteredPickerMetas.length} wählen
                            </button>
                            {(selectedPositionIds.length > 0 || selectedSourceId.startsWith('pos:')) && (
                                <button
                                    type="button"
                                    onClick={() => applyCustomSelection([])}
                                    className="h-7 px-2.5 py-0 rounded-lg border border-slate-300 dark:border-slate-600/75 bg-white hover:bg-slate-50 dark:bg-slate-900/85 dark:hover:bg-slate-800 text-xs font-semibold text-muted-foreground hover:text-foreground inline-flex items-center justify-center leading-none transition-colors cursor-pointer whitespace-nowrap"
                                >
                                    Leeren
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => setIsMultiPickerOpen(false)}
                                title={'Auswahl übernehmen und\nMulti-Auswahl einklappen'}
                                className="h-7 px-2.5 py-0 rounded-lg border border-emerald-500 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                            >
                                <ChevronUp className="size-3.5" />
                                <span>Fertig</span>
                            </button>
                        </div>
                    </div>

                    {filteredPickerMetas.length === 0 ? (
                        <div className="text-xs text-muted-foreground py-2 text-center">
                            Keine Titel in dieser Filter-Auswahl vorhanden.
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2 max-h-56 overflow-y-auto pr-0.5">
                            {filteredPickerMetas.map(m => {
                                const pid = m.positionId!;
                                const isChecked = selectedPositionIds.includes(pid) || selectedSourceId === m.id;
                                const showYoCDiff = m.hasDividend && Math.abs(m.yieldOnCost - m.dividendYield) > 0.05;
                                return (
                                    <button
                                        key={m.id}
                                        type="button"
                                        onClick={() => toggleMultiPosition(pid)}
                                        className={cn(
                                            "p-2 rounded-lg border text-left transition-colors cursor-pointer flex items-start justify-between gap-2",
                                            isChecked
                                                ? "bg-blue-500/15 border-blue-500/60 text-foreground"
                                                : "bg-background/80 hover:bg-muted/60 border-slate-300/80 dark:border-slate-600/65 dark:bg-slate-900/70 dark:hover:bg-slate-800/80 text-foreground"
                                        )}
                                    >
                                        <div className="flex items-start gap-2 min-w-0">
                                            <span className={cn(
                                                "mt-0.5 size-4 rounded border inline-flex items-center justify-center shrink-0 transition-colors",
                                                isChecked
                                                    ? "bg-blue-600 border-blue-500 text-white"
                                                    : "bg-background dark:bg-slate-900 border-slate-400 dark:border-slate-500"
                                            )}>
                                                {isChecked && <Check className="size-3" />}
                                            </span>
                                            <div className="min-w-0">
                                                <div className="text-xs font-bold truncate leading-tight">{m.label}</div>
                                                <div className="text-xs font-mono text-muted-foreground truncate mt-0.5">
                                                    {m.symbol} · {formatCHF(m.currentValueChf)}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="text-right shrink-0 tabular-nums">
                                            {m.hasDividend ? (
                                                <>
                                                    <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400 leading-tight">
                                                        {m.yieldOnCost.toFixed(2)} %
                                                    </div>
                                                    {showYoCDiff && (
                                                        <div className="text-xs text-amber-600 dark:text-amber-400 leading-tight mt-0.5">
                                                            Kurs {m.dividendYield.toFixed(2)} %
                                                        </div>
                                                    )}
                                                </>
                                            ) : (
                                                <span className="text-xs text-muted-foreground">
                                                    {m.isAccumulating ? 'Acc' : '0 %'}
                                                </span>
                                            )}
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {/* Active Position Context Banner (when a portfolio item/group/multi is loaded) */}
            {activeSource && (
                <div className="px-3.5 py-2.5 rounded-xl bg-muted/35 dark:bg-slate-900/45 border border-slate-300/80 dark:border-slate-600/60 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
                    <div className="flex items-center gap-3 min-w-0 flex-wrap">
                        {activeSource.positionId && (
                            activeSource.stockId ? (
                                <Link
                                    to={`/stock/${encodeURIComponent(activeSource.stockId)}?from=exchange-rates`}
                                    title={`Zur Detailansicht\n${activeSource.label}`}
                                    className="shrink-0 rounded-lg hover:opacity-85 transition-opacity focus:outline-none focus:ring-2 focus:ring-primary/40"
                                >
                                    <Logo
                                        url={activeSource.logoUrl}
                                        alt={activeSource.label}
                                        fallback={(activeSource.symbol || activeSource.label).slice(0, 2)}
                                        size="size-10 sm:size-12"
                                    />
                                </Link>
                            ) : (
                                <Logo
                                    url={activeSource.logoUrl}
                                    alt={activeSource.label}
                                    fallback={(activeSource.symbol || activeSource.label).slice(0, 2)}
                                    size="size-10 sm:size-12"
                                    className="shrink-0"
                                />
                            )
                        )}
                        <div className="flex flex-col gap-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                                {activeSource.stockId ? (
                                    <Link
                                        to={`/stock/${encodeURIComponent(activeSource.stockId)}?from=exchange-rates`}
                                        title={`Zur Detailansicht\n${activeSource.label}`}
                                        className="text-base sm:text-lg font-extrabold text-foreground hover:text-primary tracking-tight leading-snug transition-colors"
                                    >
                                        {activeSource.label}
                                    </Link>
                                ) : (
                                    <span className="text-base sm:text-lg font-extrabold text-foreground tracking-tight leading-snug">
                                        {activeSource.label}
                                    </span>
                                )}
                                {activeSource.stockId && activeSource.symbol ? (
                                    <Link
                                        to={`/stock/${encodeURIComponent(activeSource.stockId)}?from=exchange-rates`}
                                        title={`Zur Detailansicht\n${activeSource.label}`}
                                        className="h-6 px-2 py-0 rounded-md font-mono text-xs font-bold bg-background border border-border text-foreground hover:border-primary/60 hover:text-primary hover:bg-primary/5 inline-flex items-center justify-center leading-none shrink-0 transition-colors cursor-pointer"
                                    >
                                        {activeSource.symbol}
                                    </Link>
                                ) : activeSource.linkedStocks && activeSource.linkedStocks.length > 0 ? (
                                    <div className="flex items-center gap-1 flex-wrap">
                                        {activeSource.linkedStocks.slice(0, 4).map(item => (
                                            <Link
                                                key={item.stockId}
                                                to={`/stock/${encodeURIComponent(item.stockId)}?from=exchange-rates`}
                                                title={`Zur Detailansicht\n${item.label}`}
                                                className="h-6 px-2 py-0 rounded-md font-mono text-xs font-bold bg-background border border-border text-foreground hover:border-primary/60 hover:text-primary hover:bg-primary/5 inline-flex items-center justify-center leading-none shrink-0 transition-colors cursor-pointer"
                                            >
                                                {item.symbol}
                                            </Link>
                                        ))}
                                        {activeSource.linkedStocks.length > 4 && (
                                            <span className="h-6 px-2 py-0 rounded-md font-mono text-xs font-bold bg-background border border-border text-muted-foreground inline-flex items-center justify-center leading-none shrink-0">
                                                +{activeSource.linkedStocks.length - 4}
                                            </span>
                                        )}
                                    </div>
                                ) : activeSource.symbol ? (
                                    <span className="h-6 px-2 py-0 rounded-md font-mono text-xs font-bold bg-background border border-border text-foreground inline-flex items-center justify-center leading-none shrink-0">
                                        {activeSource.symbol}
                                    </span>
                                ) : null}
                                {activeSource.shares && (
                                    <span className="text-xs sm:text-sm font-semibold text-muted-foreground tabular-nums">
                                        {formatNumber(activeSource.shares, activeSource.shares % 1 === 0 ? 0 : 2)} Stk.
                                    </span>
                                )}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap tabular-nums">
                                {activeSource.isEtf && (
                                    <span className={cn(
                                        "h-6 px-2 py-0 rounded-md text-xs font-semibold border inline-flex items-center justify-center leading-none",
                                        activeSource.isAccumulating
                                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/35"
                                            : "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/35"
                                    )}>
                                        {activeSource.isAccumulating ? 'Thesaurierend · Dividenden im Kurs' : 'Ausschüttend'}
                                    </span>
                                )}
                                {activeSource.hasDividend && (
                                    <>
                                        <span
                                            className="h-6 px-2 py-0 rounded-md text-xs font-bold border bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/35 inline-flex items-center justify-center leading-none"
                                            title={'Dividendenrendite auf deinen Kaufkurs\nHeutige Jahresdividende bezogen auf\ndeinen ursprünglichen Kaufpreis.'}
                                        >
                                            Div. % Kauf {activeSource.yieldOnCost.toFixed(2)} %
                                        </span>
                                        <span
                                            className="h-6 px-2 py-0 rounded-md text-xs font-bold border bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/35 inline-flex items-center justify-center leading-none"
                                            title={'Aktuelle Dividendenrendite zum heutigen Kurs\nGilt für Nachkäufe und Sparraten – ergibt auf\nden heutigen Marktwert dieselbe CHF-Dividende\nwie Div. % Kauf auf deinen ursprünglichen Einsatz.'}
                                        >
                                            Div. % Nachkauf Kurs {activeSource.dividendYield.toFixed(2)} %
                                        </span>
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                    {activeSource.currentPriceNative && activeSource.currentPriceNative > 0 && activeSource.currency ? (
                        <div className="lg:justify-self-center px-3 py-1.5 rounded-lg bg-background/80 dark:bg-slate-900/80 border border-slate-300/80 dark:border-slate-600/70 inline-flex items-center gap-2.5 flex-wrap tabular-nums shrink-0">
                            {activeSource.buyPriceNative && activeSource.buyPriceNative > 0 && (
                                <>
                                    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
                                        <span className="text-xs font-semibold text-muted-foreground">Ø Kaufkurs</span>
                                        <span className="text-sm sm:text-base font-bold font-mono text-foreground">
                                            {formatNumber(activeSource.buyPriceNative, 2)} {activeSource.currency}
                                        </span>
                                    </span>
                                    <span className="text-muted-foreground/60 font-semibold">→</span>
                                </>
                            )}
                            <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
                                <span className="text-xs font-semibold text-muted-foreground">Aktuell</span>
                                <span className="text-sm sm:text-base font-extrabold font-mono text-foreground">
                                    {formatNumber(activeSource.currentPriceNative, 2)} {activeSource.currency}
                                </span>
                                {activeSource.currency !== 'CHF' && activeSource.fxToChf && activeSource.fxToChf > 0 && (
                                    <span className="text-xs sm:text-sm font-mono font-semibold text-blue-600 dark:text-blue-400">
                                        · {formatNumber(activeSource.currentPriceNative * activeSource.fxToChf, 2)} CHF
                                    </span>
                                )}
                            </span>
                        </div>
                    ) : (
                        <div className="hidden lg:block" />
                    )}
                    <div className="flex items-center lg:justify-end gap-2 flex-wrap tabular-nums text-xs sm:text-sm shrink-0">
                        {originalInvested && originalInvested > 0 && existingProfitChf !== null && existingProfitPct !== null && (
                            <div
                                className="px-3 py-1.5 rounded-lg bg-background/80 dark:bg-slate-900/80 border border-slate-300/80 dark:border-slate-600/70 inline-flex items-center gap-2.5 flex-wrap"
                                title={`Ursprünglicher Einsatz: ${formatNumber(originalInvested, 0)} CHF\nHeutiger Marktwert · Startkapital: ${formatNumber(initialCapital, 0)} CHF\nDifferenz durch Kurs & Wechselkurs: ${existingProfitChf >= 0 ? '+' : '-'}${formatNumber(Math.abs(existingProfitChf), 0)} CHF · ${existingProfitPct >= 0 ? '+' : ''}${existingProfitPct.toFixed(1)} %`}
                            >
                                <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
                                    <span className="text-xs font-semibold text-muted-foreground">Einsatz</span>
                                    <strong className="text-sm font-extrabold font-mono text-foreground">
                                        {formatNumber(originalInvested, 0)} CHF
                                    </strong>
                                </span>
                                <span className="text-muted-foreground/50">·</span>
                                <span className={cn(
                                    "font-bold font-mono text-xs sm:text-sm whitespace-nowrap",
                                    existingProfitChf >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400"
                                )}>
                                    {existingProfitChf >= 0 ? '+' : '-'}{formatNumber(Math.abs(existingProfitChf), 0)} CHF · {existingProfitPct >= 0 ? '+' : ''}{existingProfitPct.toFixed(1)} %
                                </span>
                            </div>
                        )}
                        <button
                            type="button"
                            onClick={handleReloadActiveSource}
                            title={`Aktuelle Werte für ${activeSource.symbol || activeSource.label}\naus dem Bestand neu einlesen`}
                            className="h-8 px-2.5 py-0 rounded-lg border border-blue-500/45 bg-blue-500/15 hover:bg-blue-500/25 text-blue-600 dark:text-blue-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-normal transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                        >
                            <RefreshCw className={cn("size-3.5", isReloadingSource && "animate-spin")} />
                            <span>Neu laden</span>
                        </button>
                    </div>
                </div>
            )}

            {/* Quick Scenario & Horizon Bar (uniform h-7 buttons) */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-semibold text-muted-foreground mr-0.5">
                        {isEffectivelyAccumulating ? 'Rendite p.a.:' : 'Kursgewinn p.a.:'}
                    </span>
                    {activeGrowthPresets.map(preset => (
                        <button
                            key={preset.priceGrowth}
                            type="button"
                            onClick={() => handleApplyGrowthPreset(preset.priceGrowth)}
                            title={isEffectivelyAccumulating
                                ? `Setzt jährliches Wachstum auf ${formatNumber(preset.priceGrowth, 1)} % p.a.`
                                : `Setzt Kursgewinn p.a. direkt auf ${formatNumber(preset.priceGrowth, 1)} %\nZusammen mit ${formatNumber(dividendYield, 2)} % Dividende\n= ${formatNumber(preset.priceGrowth + dividendYield, 2)} % Gesamtrendite p.a.`}
                            className={cn(
                                "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center leading-normal transition-colors cursor-pointer whitespace-nowrap",
                                growthPresetMatch(preset.priceGrowth)
                                    ? "bg-blue-600 text-white border-blue-500 shadow-xs"
                                    : "bg-white hover:bg-slate-50 border-slate-300 dark:bg-slate-900/75 dark:hover:bg-slate-800 dark:border-slate-600/70 text-foreground"
                            )}
                        >
                            {preset.label}
                        </button>
                    ))}
                    {actualGrowthPresetValue !== null && existingProfitPct !== null && (
                        <button
                            type="button"
                            onClick={() => handleApplyGrowthPreset(actualGrowthPresetValue)}
                            title={`Übernimmt die bisherige Entwicklung seit Einsatz · ${existingProfitPct >= 0 ? '+' : ''}${existingProfitPct.toFixed(1)} % als Kursentwicklung p.a.`}
                            className={cn(
                                "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold font-mono tabular-nums inline-flex items-center justify-center leading-normal transition-colors cursor-pointer whitespace-nowrap",
                                growthPresetMatch(actualGrowthPresetValue)
                                    ? (actualGrowthPresetValue >= 0
                                        ? "bg-emerald-600 text-white border-emerald-500 shadow-xs"
                                        : "bg-rose-600 text-white border-rose-500 shadow-xs")
                                    : (actualGrowthPresetValue >= 0
                                        ? "bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/50 text-emerald-700 dark:text-emerald-300"
                                        : "bg-rose-500/10 hover:bg-rose-500/20 border-rose-500/50 text-rose-600 dark:text-rose-300")
                            )}
                        >
                            Aktuell {actualGrowthPresetValue >= 0 ? '+' : ''}{actualGrowthPresetValue.toFixed(1)} %
                        </button>
                    )}
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-semibold text-muted-foreground mr-0.5">Laufzeit:</span>
                    {YEAR_PRESETS.map(y => (
                        <button
                            key={y}
                            type="button"
                            onClick={() => setYearsStr(String(y))}
                            className={cn(
                                "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center leading-none transition-colors cursor-pointer whitespace-nowrap tabular-nums",
                                years === y
                                    ? "bg-blue-600 text-white border-blue-500 shadow-xs"
                                    : "bg-white hover:bg-slate-50 border-slate-300 dark:bg-slate-900/75 dark:hover:bg-slate-800 dark:border-slate-600/70 text-foreground"
                            )}
                        >
                            {y} J
                        </button>
                    ))}
                </div>
            </div>

            {/* Primary Inputs Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
                {/* 1. Startkapital */}
                <div className="space-y-1 lg:col-span-2">
                    <div className="h-5 flex items-center justify-between gap-1">
                        <label className="text-xs font-semibold text-foreground leading-none whitespace-nowrap">
                            Startkapital CHF
                        </label>
                        {activeSource && originalInvested && originalInvested > 0 && existingProfitChf !== null && (
                            <span
                                className="text-xs font-medium text-blue-600 dark:text-blue-400 leading-none whitespace-nowrap"
                                title={`Heutiger Marktwert inkl. Kurs- und Wechselkursschwankung: ${formatNumber(initialCapital, 0)} CHF\nUrsprünglicher Einsatz: ${formatNumber(originalInvested, 0)} CHF\nDifferenz: ${existingProfitChf >= 0 ? '+' : '-'}${formatNumber(Math.abs(existingProfitChf), 0)} CHF`}
                            >
                                Wert heute
                            </span>
                        )}
                    </div>
                    <div className="relative">
                        <input
                            type="text"
                            inputMode="decimal"
                            value={initialCapitalStr}
                            onChange={(e) => {
                                setInitialCapitalStr(e.target.value);
                                if (selectedSourceId) setSelectedSourceId('');
                                if (selectedPositionIds.length > 0) setSelectedPositionIds([]);
                                if (originalInvested !== null) setOriginalInvested(null);
                            }}
                            onKeyDown={preventArrowStep}
                            onFocus={(e) => e.target.select()}
                            className="w-full h-9 pl-2.5 pr-11 text-sm font-mono font-semibold rounded-lg border border-slate-300 dark:border-slate-600/75 bg-background/70 dark:bg-slate-900/80 text-foreground text-right focus:outline-none focus:ring-2 focus:ring-primary/30"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground pointer-events-none">
                            CHF
                        </span>
                    </div>
                </div>

                {/* 2. Sparrate + Stepper Arrows (0, 50, 100, 200, 250, 500, 750, 1000...) + Interval Toggle */}
                <div className="space-y-1 lg:col-span-3">
                    <div className="h-5 flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-foreground leading-none">
                            Sparrate CHF
                        </label>
                        <span className="text-xs text-muted-foreground tabular-nums leading-none whitespace-nowrap">
                            {annualContribution > 0
                                ? `${formatCHF(annualContribution)} / Jahr${years > 1 ? ` · ${years} Jahre: ${formatCHF(simulation.totalSavingsContrib)}` : ''}`
                                : 'Keine Sparrate'}
                        </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                        <div className="relative flex-1 min-w-0 flex items-center">
                            <input
                                type="text"
                                inputMode="decimal"
                                value={contributionStr}
                                onChange={(e) => setContributionStr(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'ArrowUp') {
                                        e.preventDefault();
                                        stepContribution(1);
                                    } else if (e.key === 'ArrowDown') {
                                        e.preventDefault();
                                        stepContribution(-1);
                                    }
                                }}
                                onFocus={(e) => e.target.select()}
                                className="w-full h-9 pl-2.5 pr-[4.5rem] text-sm font-mono font-semibold rounded-lg border border-slate-300 dark:border-slate-600/75 bg-background/70 dark:bg-slate-900/80 text-foreground text-right focus:outline-none focus:ring-2 focus:ring-primary/30"
                            />
                            <span className="absolute right-9 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground pointer-events-none">
                                CHF
                            </span>
                            <div className="absolute right-0.5 top-0.5 bottom-0.5 w-7 flex flex-col border-l border-slate-300/80 dark:border-slate-600/70 rounded-r-md overflow-hidden">
                                <button
                                    type="button"
                                    onClick={() => stepContribution(1)}
                                    title={'Sparrate erhöhen\nStufen: 50 · 100 · 200 · 250 · 500 · 750 · 1\'000'}
                                    aria-label="Sparrate erhöhen"
                                    className="flex-1 flex items-center justify-center text-foreground/75 hover:text-foreground hover:bg-slate-200/80 dark:hover:bg-slate-700/80 transition-colors cursor-pointer"
                                >
                                    <ChevronUp className="size-3.5" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => stepContribution(-1)}
                                    disabled={contributionAmount <= 0}
                                    title={'Sparrate verringern\nStufen: 1\'000 · 750 · 500 · 250 · 200 · 100 · 50 · 0'}
                                    aria-label="Sparrate verringern"
                                    className="flex-1 flex items-center justify-center border-t border-slate-300/70 dark:border-slate-600/60 text-foreground/75 hover:text-foreground hover:bg-slate-200/80 dark:hover:bg-slate-700/80 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                >
                                    <ChevronDown className="size-3.5" />
                                </button>
                            </div>
                        </div>
                        <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-600/75 bg-muted/40 dark:bg-slate-900/80 p-0.5 h-9 shrink-0">
                            {(['monthly', 'quarterly', 'yearly'] as ContributionInterval[]).map(iv => (
                                <button
                                    key={iv}
                                    type="button"
                                    onClick={() => setContributionInterval(iv)}
                                    className={cn(
                                        "h-full px-2 py-0 rounded-md text-xs font-semibold inline-flex items-center justify-center leading-none transition-colors cursor-pointer whitespace-nowrap",
                                        contributionInterval === iv
                                            ? "bg-blue-600 text-white shadow-2xs"
                                            : "text-foreground/80 hover:text-foreground hover:bg-muted"
                                    )}
                                >
                                    {INTERVAL_META[iv].short}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                {/* 3. Jahre (with Up/Down stepper arrows for 1-50 J) */}
                <div className="space-y-1 lg:col-span-2">
                    <div className="h-5 flex items-center justify-between gap-1">
                        <label className="text-xs font-semibold text-foreground leading-none">
                            Jahre
                        </label>
                    </div>
                    <div className="relative flex items-center">
                        <input
                            type="text"
                            inputMode="numeric"
                            value={yearsStr}
                            onChange={(e) => setYearsStr(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'ArrowUp') {
                                    e.preventDefault();
                                    setYearsStr(String(Math.min(50, years + 1)));
                                } else if (e.key === 'ArrowDown') {
                                    e.preventDefault();
                                    setYearsStr(String(Math.max(1, years - 1)));
                                }
                            }}
                            onFocus={(e) => e.target.select()}
                            className="w-full h-9 pl-2.5 pr-14 text-sm font-mono font-semibold rounded-lg border border-slate-300 dark:border-slate-600/75 bg-background/70 dark:bg-slate-900/80 text-foreground text-right focus:outline-none focus:ring-2 focus:ring-primary/30"
                        />
                        <span className="absolute right-9 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground pointer-events-none">
                            J
                        </span>
                        <div className="absolute right-0.5 top-0.5 bottom-0.5 w-7 flex flex-col border-l border-slate-300/80 dark:border-slate-600/70 rounded-r-md overflow-hidden">
                            <button
                                type="button"
                                onClick={() => setYearsStr(String(Math.min(50, years + 1)))}
                                disabled={years >= 50}
                                title="1 Jahr erhöhen"
                                aria-label="1 Jahr erhöhen"
                                className="flex-1 flex items-center justify-center text-foreground/75 hover:text-foreground hover:bg-slate-200/80 dark:hover:bg-slate-700/80 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                            >
                                <ChevronUp className="size-3.5" />
                            </button>
                            <button
                                type="button"
                                onClick={() => setYearsStr(String(Math.max(1, years - 1)))}
                                disabled={years <= 1}
                                title="1 Jahr verringern"
                                aria-label="1 Jahr verringern"
                                className="flex-1 flex items-center justify-center border-t border-slate-300/70 dark:border-slate-600/60 text-foreground/75 hover:text-foreground hover:bg-slate-200/80 dark:hover:bg-slate-700/80 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                            >
                                <ChevronDown className="size-3.5" />
                            </button>
                        </div>
                    </div>
                </div>

                {/* 4. Kursgewinn % */}
                <div className="space-y-1 lg:col-span-2">
                    <div className="h-5 flex items-center justify-between gap-1">
                        <label className="text-xs font-semibold text-foreground leading-none">
                            Kursgewinn % p.a.
                        </label>
                    </div>
                    <div className="relative">
                        <span className={cn(
                            "absolute left-2.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-xs font-semibold pointer-events-none select-none whitespace-nowrap",
                            isActualGrowthSelected
                                ? (priceAppreciation >= 0
                                    ? "text-emerald-700 dark:text-emerald-400"
                                    : "text-rose-600 dark:text-rose-400")
                                : matchedFixedGrowthPreset
                                    ? "text-blue-600 dark:text-blue-400"
                                    : "text-muted-foreground"
                        )}>
                            {(matchedFixedGrowthPreset || isActualGrowthSelected) && (
                                <Check className="size-3.5 shrink-0" />
                            )}
                            <span>{activeGrowthShortLabel}</span>
                        </span>
                        <input
                            type="text"
                            inputMode="decimal"
                            value={priceAppreciationStr}
                            onChange={(e) => setPriceAppreciationStr(e.target.value)}
                            onKeyDown={preventArrowStep}
                            onFocus={(e) => e.target.select()}
                            className={cn(
                                "w-full h-9 pl-[96px] pr-7 text-sm font-mono font-semibold rounded-lg border text-right focus:outline-none focus:ring-2 focus:ring-primary/30 transition-colors",
                                isActualGrowthSelected
                                    ? (priceAppreciation >= 0
                                        ? "bg-emerald-50/70 dark:bg-emerald-500/[0.08] border-emerald-500/60 dark:border-emerald-400/60 text-emerald-700 dark:text-emerald-300"
                                        : "bg-rose-50/70 dark:bg-rose-500/[0.08] border-rose-500/60 dark:border-rose-400/60 text-rose-600 dark:text-rose-300")
                                    : matchedFixedGrowthPreset
                                        ? "bg-blue-50/50 dark:bg-blue-500/[0.08] border-blue-500/50 dark:border-blue-400/50 text-foreground"
                                        : "bg-background/70 dark:bg-slate-900/80 border-slate-300 dark:border-slate-600/75 text-foreground",
                                !isActualGrowthSelected && priceAppreciation < 0 && "text-rose-600 dark:text-rose-400"
                            )}
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground pointer-events-none">
                            %
                        </span>
                    </div>
                </div>

                {/* 5. Div. Rendite % + clear Auszahlen | Reinvest segmented toggle */}
                <div className="space-y-1 lg:col-span-3">
                    <div className="h-5 flex items-center justify-between gap-1">
                        <label className="text-xs font-semibold text-foreground leading-none">
                            Div. Rendite %
                        </label>
                        {!isEffectivelyAccumulating && (
                            <span className="text-xs text-muted-foreground leading-none whitespace-nowrap">
                                {reinvest ? 'Wieder anlegen' : 'Aufs Konto'}
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-1.5">
                        <div className="relative flex-1 min-w-0">
                            <input
                                type="text"
                                inputMode="decimal"
                                value={dividendYieldStr}
                                onChange={(e) => setDividendYieldStr(e.target.value)}
                                onKeyDown={preventArrowStep}
                                onFocus={(e) => e.target.select()}
                                className="w-full h-9 pl-2.5 pr-7 text-sm font-mono font-semibold rounded-lg border border-slate-300 dark:border-slate-600/75 bg-background/70 dark:bg-slate-900/80 text-foreground text-right focus:outline-none focus:ring-2 focus:ring-primary/30"
                            />
                            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground pointer-events-none">
                                %
                            </span>
                        </div>
                        {!isEffectivelyAccumulating && (
                            <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-600/75 bg-muted/40 dark:bg-slate-900/80 p-0.5 h-9 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setReinvest(false)}
                                    title={'Standard für Ausschütter\nDividenden werden bar aufs Konto ausgezahlt\nund nicht automatisch wieder angelegt.'}
                                    className={cn(
                                        "h-full px-2 py-0 rounded-md text-xs font-semibold inline-flex items-center justify-center leading-none transition-colors cursor-pointer whitespace-nowrap",
                                        !reinvest
                                            ? "bg-amber-600 text-white shadow-2xs"
                                            : "text-foreground/80 hover:text-foreground hover:bg-muted"
                                    )}
                                >
                                    Auszahlen
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setReinvest(true)}
                                    title={'Dividenden-Reinvest (DRIP)\nAusschüttungen werden sofort wieder angelegt\nund erzeugen zusätzlichen Zinseszins.'}
                                    className={cn(
                                        "h-full px-2 py-0 rounded-md text-xs font-semibold inline-flex items-center justify-center leading-none transition-colors cursor-pointer whitespace-nowrap",
                                        reinvest
                                            ? "bg-emerald-600 text-white shadow-2xs"
                                            : "text-foreground/80 hover:text-foreground hover:bg-muted"
                                    )}
                                >
                                    Reinvest
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Optional Einmal-Zukauf / Rücksetzer-Check (Collapsible) */}
            <div className={cn(
                "rounded-xl border overflow-hidden transition-colors",
                dipEnabled
                    ? "border-amber-500/40 bg-amber-500/5"
                    : "border-slate-300/80 dark:border-slate-600/60 bg-muted/30 hover:border-amber-500/40"
            )}>
                <div className="px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
                    <div className="inline-flex items-center gap-2 flex-wrap">
                        <button
                            type="button"
                            onClick={() => setDipEnabled(v => !v)}
                            className="inline-flex items-center gap-2 text-xs font-semibold text-foreground cursor-pointer"
                        >
                            <span className={cn(
                                "size-4 rounded border inline-flex items-center justify-center transition-colors",
                                dipEnabled
                                    ? "bg-blue-600 border-blue-500 text-white"
                                    : "bg-background dark:bg-slate-900 border-slate-400 dark:border-slate-500"
                            )}>
                                {dipEnabled && <Check className="size-3" />}
                            </span>
                            <ArrowDownRight className="size-4 text-amber-500 shrink-0" />
                            <span>Einmal-Zukauf & Rücksetzer-Check</span>
                            <span className="text-muted-foreground font-normal hidden sm:inline">
                                Sofort, monatlich gestaffelt oder auf Rücksetzer warten vergleichen
                            </span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setIsDipInfoOpen(v => !v)}
                            title="Erklärung zu Einmal-Zukauf, Rücksetzer-Rabatt und maximaler Wartezeit anzeigen"
                            aria-label="Info zu Einmal-Zukauf & Rücksetzer-Check"
                            className={cn(
                                "size-5 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
                                isDipInfoOpen
                                    ? "bg-amber-600 text-white"
                                    : "text-amber-600/85 dark:text-amber-400/85 hover:bg-amber-500/20 hover:text-amber-600 dark:hover:text-amber-300"
                            )}
                        >
                            <Info className="size-3.5" />
                        </button>
                    </div>
                </div>

                {isDipInfoOpen && (
                    <div className="mx-3 mb-3 p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs space-y-2 animate-in fade-in duration-150">
                        <div className="flex items-center justify-between gap-2">
                            <div className="font-bold text-sm text-amber-600 dark:text-amber-400 inline-flex items-center gap-1.5">
                                <Info className="size-4 shrink-0" />
                                <span>Erklärung · Einmal-Zukauf & Rücksetzer-Check</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsDipInfoOpen(false)}
                                className="h-6 px-2 py-0 rounded-md border border-slate-300 dark:border-slate-600/75 bg-background/80 hover:bg-muted text-foreground text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-colors cursor-pointer"
                            >
                                <X className="size-3.5" />
                                <span>Schliessen</span>
                            </button>
                        </div>
                        <ul className="space-y-1.5 text-foreground/90 leading-relaxed list-disc pl-4">
                            <li>
                                <strong>Einmal-Zukauf CHF / Stk.:</strong> Zusätzlicher einmaliger Zukauf – wahlweise als CHF-Betrag oder direkt als Stückzahl zum Zielkurs, z. B. 250 Stk. zu 27.61 USD.
                            </li>
                            <li>
                                <strong>Rücksetzer % / Zielkurs:</strong> Erwarteter Kursrückgang in Prozent oder direkt als Zielkurs in Titelwährung eingeben – der jeweils andere Wert rechnet sofort mit.
                            </li>
                            <li>
                                <strong>Wartezeit bis Rücksetzer:</strong> Monate bis zum erwarteten Rücksetzer wählen.
                            </li>
                            <li>
                                <strong>Laufzeit:</strong> Wie viele Jahre der einmalige Betrag nach dem Kauf arbeitet – 0 bis 10 Jahre. Der Zukauf wird nur einmal gerechnet, nicht jedes Jahr. Gilt nur für die Vergleichskacheln hier, die Hauptkacheln unten nutzen weiter das Feld Jahre.
                            </li>
                            <li>
                                <strong>Sofort kaufen / Monatlich / Rücksetzer / Fazit:</strong> Die vier Kacheln darunter vergleichen denselben Betrag bei Sofortkauf, monatlich verteilt über 12 Monate und Kauf nach Rücksetzer. Im Fazit steht zudem, bis zu wie vielen Monaten sich das Warten maximal lohnt.
                            </li>
                            <li>
                                <strong>Häkchen oben links:</strong> Schaltet den Einmal-Zukauf zusätzlich zu Startkapital und Sparrate in den 4 Hauptkacheln, der Jahresübersicht und im Chart ein oder wieder aus.
                            </li>
                        </ul>
                    </div>
                )}

                {dipEnabled && (
                    <div className="px-3 pb-3 pt-2 border-t border-border/60 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] gap-3 items-end">
                            <div className="space-y-1">
                                <div className="min-h-6 flex flex-wrap items-center justify-between gap-2">
                                    <div className="inline-flex items-center gap-1.5 shrink-0">
                                        <label className="text-xs font-semibold text-foreground whitespace-nowrap">
                                            Einmal-Zukauf
                                        </label>
                                        <div className="h-6 inline-flex items-center rounded-md border border-slate-300 dark:border-slate-600/75 bg-background/80 p-0.5 shrink-0">
                                            <button
                                                type="button"
                                                aria-pressed={effectiveDipInputMode === 'chf'}
                                                onClick={() => {
                                                    if (effectiveDipInputMode === 'shares' && dipAmount > 0) {
                                                        setDipAmountStr(String(Math.round(dipAmount)));
                                                    }
                                                    setDipInputMode('chf');
                                                }}
                                                className={cn(
                                                    "h-full px-1.5 py-0 inline-flex items-center justify-center leading-normal text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap",
                                                    effectiveDipInputMode === 'chf'
                                                        ? "bg-blue-100 dark:bg-blue-500/25 text-blue-800 dark:text-blue-300"
                                                        : "text-muted-foreground hover:text-foreground"
                                                )}
                                            >
                                                CHF
                                            </button>
                                            <button
                                                type="button"
                                                disabled={!canUseDipShareMode}
                                                aria-pressed={effectiveDipInputMode === 'shares'}
                                                title={canUseDipShareMode
                                                    ? 'Einmal-Zukauf als Stückzahl zum Zielkurs eingeben'
                                                    : 'Stückzahl nur bei geladenem Einzeltitel verfügbar'}
                                                onClick={() => {
                                                    if (!canUseDipShareMode) return;
                                                    if (effectiveDipInputMode === 'chf' && dipTargetPriceChf > 0 && rawDipAmountInput > 0) {
                                                        setDipSharesStr(String(Math.max(1, Math.round(rawDipAmountInput / dipTargetPriceChf))));
                                                    }
                                                    setDipInputMode('shares');
                                                }}
                                                className={cn(
                                                    "h-full px-1.5 py-0 inline-flex items-center justify-center leading-normal text-xs font-semibold rounded transition-colors whitespace-nowrap",
                                                    !canUseDipShareMode
                                                        ? "text-muted-foreground/40 cursor-not-allowed"
                                                        : effectiveDipInputMode === 'shares'
                                                            ? "bg-amber-100 dark:bg-amber-500/25 text-amber-900 dark:text-amber-300 cursor-pointer"
                                                            : "text-muted-foreground hover:text-foreground cursor-pointer"
                                                )}
                                            >
                                                Stk.
                                            </button>
                                        </div>
                                    </div>
                                    {effectiveDipInputMode === 'shares' && dipAmount > 0 ? (
                                        <span
                                            className="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400 tabular-nums whitespace-nowrap"
                                            title={`${formatNumber(rawDipSharesInput, rawDipSharesInput % 1 === 0 ? 0 : 2)} Stk. × ${formatNumber(dipTargetPriceNativeCalc, 2)} ${activeSource?.currency || ''}`}
                                        >
                                            = {formatNumber(Math.round(dipAmount), 0)} CHF
                                        </span>
                                    ) : effectiveDipInputMode === 'chf' && simulation.dipComparison.sharesAtDip !== null && dipAmount > 0 ? (
                                        <span className="text-xs font-mono text-muted-foreground tabular-nums whitespace-nowrap">
                                            ≈ {formatNumber(simulation.dipComparison.sharesAtDip, 1)} Stk.
                                        </span>
                                    ) : null}
                                </div>
                                {effectiveDipInputMode === 'shares' ? (
                                    <div className="relative">
                                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-amber-600 dark:text-amber-400 pointer-events-none select-none whitespace-nowrap">
                                            zu Zielkurs
                                        </span>
                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            value={dipSharesStr}
                                            onChange={(e) => setDipSharesStr(e.target.value)}
                                            onKeyDown={preventArrowStep}
                                            onFocus={(e) => e.target.select()}
                                            aria-label="Einmal-Zukauf Stückzahl"
                                            className="w-full h-8 pl-[76px] pr-11 text-sm font-mono font-semibold rounded-lg border border-amber-500/60 dark:border-amber-400/60 bg-amber-50/40 dark:bg-amber-500/[0.07] text-foreground text-right focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                                        />
                                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground pointer-events-none">
                                            Stk.
                                        </span>
                                    </div>
                                ) : (
                                    <div className="relative">
                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            value={dipAmountStr}
                                            onChange={(e) => setDipAmountStr(e.target.value)}
                                            onKeyDown={preventArrowStep}
                                            onFocus={(e) => e.target.select()}
                                            aria-label="Einmal-Zukauf Betrag in CHF"
                                            className="w-full h-8 pl-2.5 pr-11 text-sm font-mono font-semibold rounded-lg border border-slate-300 dark:border-slate-600/75 bg-background/70 dark:bg-slate-900/80 text-foreground text-right focus:outline-none focus:ring-2 focus:ring-primary/30"
                                        />
                                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground pointer-events-none">
                                            CHF
                                        </span>
                                    </div>
                                )}
                            </div>

                            <div className="space-y-1">
                                <div className="min-h-6 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5">
                                    <div className="inline-flex items-center gap-2 flex-wrap shrink-0">
                                        <label className="text-xs font-semibold text-foreground whitespace-nowrap">
                                            {effectiveDipTargetMode === 'price' ? 'Zielkurs' : 'Rücksetzer'}
                                        </label>
                                        <div className="h-6 inline-flex items-center rounded-md border border-slate-300 dark:border-slate-600/75 bg-background/80 p-0.5 shrink-0">
                                            <button
                                                type="button"
                                                aria-pressed={effectiveDipTargetMode === 'pct'}
                                                onClick={() => {
                                                    if (effectiveDipTargetMode === 'price') {
                                                        setDipDropPctStr(dipDropPct.toFixed(1));
                                                    }
                                                    setDipTargetMode('pct');
                                                }}
                                                className={cn(
                                                    "h-full px-1.5 py-0 inline-flex items-center justify-center leading-normal text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap",
                                                    effectiveDipTargetMode === 'pct'
                                                        ? "bg-blue-100 dark:bg-blue-500/25 text-blue-800 dark:text-blue-300"
                                                        : "text-muted-foreground hover:text-foreground"
                                                )}
                                            >
                                                %
                                            </button>
                                            <button
                                                type="button"
                                                disabled={!canUseDipShareMode}
                                                aria-pressed={effectiveDipTargetMode === 'price'}
                                                title={canUseDipShareMode
                                                    ? `Zielkurs direkt in ${activeSource?.currency} eingeben`
                                                    : 'Direkter Zielkurs nur bei geladenem Einzeltitel verfügbar'}
                                                onClick={() => {
                                                    if (!canUseDipShareMode) return;
                                                    const nextTarget = dipUnitPriceNative * (1 - dipDropPct / 100);
                                                    setDipTargetPriceStr(nextTarget > 0 ? nextTarget.toFixed(2) : '');
                                                    setDipTargetMode('price');
                                                }}
                                                className={cn(
                                                    "h-full px-1.5 py-0 inline-flex items-center justify-center leading-normal text-xs font-semibold rounded transition-colors whitespace-nowrap",
                                                    !canUseDipShareMode
                                                        ? "text-muted-foreground/40 cursor-not-allowed"
                                                        : effectiveDipTargetMode === 'price'
                                                            ? "bg-amber-100 dark:bg-amber-500/25 text-amber-900 dark:text-amber-300 cursor-pointer"
                                                            : "text-muted-foreground hover:text-foreground cursor-pointer"
                                                )}
                                            >
                                                {activeSource?.currency || 'Kurs'}
                                            </button>
                                        </div>
                                        {canUseDipShareMode && dipLimitPresets && (
                                            <>
                                                <div
                                                    className="inline-flex items-center gap-1.5 shrink-0"
                                                    title="Kauflimit A / B / C / M oder Fairer Wert direkt als Zielkurs übernehmen"
                                                >
                                                    {[
                                                        ...dipLimitPresets.letters,
                                                        {
                                                            key: 'FW' as const,
                                                            label: dipLimitPresets.fairValue.label,
                                                            value: dipLimitPresets.fairValue.value,
                                                            title: dipLimitPresets.fairValue.title,
                                                            tone: dipLimitPresets.fairValue.tone
                                                        }
                                                    ].map(chip => {
                                                        const hasVal = chip.value > 0;
                                                        const isActive = hasVal && effectiveDipTargetMode === 'price' && Math.abs(dipTargetPriceNativeCalc - chip.value) < 0.015;
                                                        const idleCls =
                                                            chip.tone === 'blue' ? 'bg-blue-500/15 hover:bg-blue-500/25 border-blue-500/45 text-blue-700 dark:text-blue-300'
                                                            : chip.tone === 'purple' ? 'bg-purple-500/15 hover:bg-purple-500/25 border-purple-500/45 text-purple-700 dark:text-purple-300'
                                                            : chip.tone === 'amber' ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/45 text-amber-700 dark:text-amber-300'
                                                            : chip.tone === 'pink' ? 'bg-pink-500/15 hover:bg-pink-500/25 border-pink-500/45 text-pink-700 dark:text-pink-300'
                                                            : 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-500/45 text-sky-700 dark:text-sky-300';
                                                        const activeCls =
                                                            chip.tone === 'blue' ? 'bg-blue-100 dark:bg-blue-500/30 border-blue-500 dark:border-blue-400 text-blue-900 dark:text-blue-200 ring-1 ring-blue-400/50'
                                                            : chip.tone === 'purple' ? 'bg-purple-100 dark:bg-purple-500/30 border-purple-500 dark:border-purple-400 text-purple-900 dark:text-purple-200 ring-1 ring-purple-400/50'
                                                            : chip.tone === 'amber' ? 'bg-amber-100 dark:bg-amber-500/30 border-amber-500 dark:border-amber-400 text-amber-900 dark:text-amber-200 ring-1 ring-amber-400/50'
                                                            : chip.tone === 'pink' ? 'bg-pink-100 dark:bg-pink-500/30 border-pink-500 dark:border-pink-400 text-pink-900 dark:text-pink-200 ring-1 ring-pink-400/50'
                                                            : 'bg-sky-100 dark:bg-sky-500/30 border-sky-500 dark:border-sky-400 text-sky-900 dark:text-sky-200 ring-1 ring-sky-400/50';
                                                        return (
                                                            <button
                                                                key={chip.key}
                                                                type="button"
                                                                disabled={!hasVal}
                                                                aria-pressed={isActive}
                                                                onClick={() => hasVal && applyDipTargetPrice(chip.value, chip.key)}
                                                                title={hasVal
                                                                    ? `${chip.title} · ${formatNumber(chip.value, 2)} ${activeSource?.currency} als Zielkurs laden`
                                                                    : `${chip.title} nicht hinterlegt`}
                                                                className={cn(
                                                                    "h-6 min-w-[26px] px-1.5 py-0 rounded-md border inline-flex items-center justify-center leading-normal text-xs font-bold transition-colors whitespace-nowrap",
                                                                    !hasVal
                                                                        ? "border-slate-300/60 dark:border-slate-700/70 bg-background/40 text-muted-foreground/35 cursor-not-allowed"
                                                                        : isActive
                                                                            ? cn(activeCls, "cursor-pointer")
                                                                            : cn(idleCls, "cursor-pointer")
                                                                )}
                                                            >
                                                                {chip.label}
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                                {activeSource?.stockId && (
                                                    <Link
                                                        to={`/fair-value?stock=${encodeURIComponent(String(activeSource.stockId))}&from=exchange-rates`}
                                                        title={`Fairer Wert & Kauflimits für ${activeSource.label} öffnen`}
                                                        className="h-6 px-2.5 py-0 rounded-md border border-blue-500/45 bg-blue-500/15 hover:bg-blue-500/25 text-blue-700 dark:text-blue-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-normal transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                                    >
                                                        <Telescope className="size-3.5 shrink-0" />
                                                        <span>Fairer Wert</span>
                                                        <ArrowRight className="size-3 shrink-0" />
                                                    </Link>
                                                )}
                                            </>
                                        )}
                                    </div>
                                    {effectiveDipTargetMode === 'price' ? (
                                        dipUnitPriceNative > 0 && dipTargetPriceNativeCalc > dipUnitPriceNative + 0.005 ? (
                                            <span className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                                                +{formatNumber(((dipTargetPriceNativeCalc - dipUnitPriceNative) / dipUnitPriceNative) * 100, 1)} % über Kurs
                                            </span>
                                        ) : (
                                            <span className="text-xs font-mono font-semibold text-amber-600 dark:text-amber-400 tabular-nums whitespace-nowrap">
                                                Rabatt -{formatNumber(dipDropPct, 1)} %
                                            </span>
                                        )
                                    ) : simulation.dipComparison.dipTargetPriceNative !== null && activeSource?.currency ? (
                                        <span className="text-xs font-mono font-semibold text-amber-600 dark:text-amber-400 tabular-nums whitespace-nowrap">
                                            Zielkurs {formatNumber(simulation.dipComparison.dipTargetPriceNative, 2)} {activeSource.currency}
                                        </span>
                                    ) : null}
                                </div>
                                {effectiveDipTargetMode === 'price' ? (
                                    <div className="relative">
                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            value={dipTargetPriceStr}
                                            onChange={(e) => {
                                                const raw = e.target.value;
                                                setDipTargetPriceStr(raw);
                                                const p = parseDecimalInput(raw);
                                                if (p > 0 && dipUnitPriceNative > 0) {
                                                    const nextPct = Math.min(60, Math.max(0, ((dipUnitPriceNative - p) / dipUnitPriceNative) * 100));
                                                    setDipDropPctStr(nextPct.toFixed(1));
                                                }
                                            }}
                                            onKeyDown={preventArrowStep}
                                            onFocus={(e) => e.target.select()}
                                            aria-label="Zielkurs für Einmal-Zukauf"
                                            className="w-full h-8 pl-2.5 pr-11 text-sm font-mono font-semibold rounded-lg border border-amber-500/60 dark:border-amber-400/60 bg-amber-50/40 dark:bg-amber-500/[0.07] text-foreground text-right focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                                        />
                                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground pointer-events-none">
                                            {activeSource?.currency}
                                        </span>
                                    </div>
                                ) : (
                                    <div className="relative">
                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            value={dipDropPctStr}
                                            onChange={(e) => setDipDropPctStr(e.target.value)}
                                            onKeyDown={preventArrowStep}
                                            onFocus={(e) => e.target.select()}
                                            aria-label="Rücksetzer-Rabatt in Prozent"
                                            className="w-full h-8 pl-2.5 pr-7 text-sm font-mono font-semibold rounded-lg border border-slate-300 dark:border-slate-600/75 bg-background/70 dark:bg-slate-900/80 text-foreground text-right focus:outline-none focus:ring-2 focus:ring-primary/30"
                                        />
                                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground pointer-events-none">
                                            %
                                        </span>
                                    </div>
                                )}
                            </div>

                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-foreground block">Wartezeit bis Rücksetzer</label>
                                <div className="flex items-center gap-1 flex-wrap">
                                    {DIP_DELAY_PRESETS.map(p => (
                                        <button
                                            key={p.months}
                                            type="button"
                                            onClick={() => setDipDelayMonths(p.months)}
                                            className={cn(
                                                "h-8 px-2 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center leading-none transition-colors cursor-pointer whitespace-nowrap",
                                                dipDelayMonths === p.months
                                                    ? "bg-blue-600 text-white border-blue-500"
                                                    : "bg-white hover:bg-slate-50 border-slate-300 dark:bg-slate-900/80 dark:hover:bg-slate-800 dark:border-slate-600/75 text-foreground"
                                            )}
                                        >
                                            {p.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-foreground block">Laufzeit</label>
                                <div className="relative w-28">
                                    <input
                                        type="text"
                                        inputMode="numeric"
                                        value={String(dipYears)}
                                        onChange={(e) => {
                                            const n = parseInt(e.target.value.replace(/\D/g, ''), 10);
                                            setDipYears(Number.isFinite(n) ? Math.min(10, Math.max(0, n)) : 0);
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'ArrowUp') {
                                                e.preventDefault();
                                                setDipYears(v => Math.min(10, v + 1));
                                            } else if (e.key === 'ArrowDown') {
                                                e.preventDefault();
                                                setDipYears(v => Math.max(0, v - 1));
                                            }
                                        }}
                                        onFocus={(e) => e.target.select()}
                                        className="w-full h-8 pl-2.5 pr-14 text-sm font-mono font-semibold rounded-lg border border-slate-300 dark:border-slate-600/75 bg-background/70 dark:bg-slate-900/80 text-foreground text-right focus:outline-none focus:ring-2 focus:ring-primary/30"
                                    />
                                    <span className="absolute right-9 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground pointer-events-none">
                                        J
                                    </span>
                                    <div className="absolute right-0.5 top-0.5 bottom-0.5 w-7 flex flex-col border-l border-slate-300/80 dark:border-slate-600/70 rounded-r-md overflow-hidden">
                                        <button
                                            type="button"
                                            onClick={() => setDipYears(v => Math.min(10, v + 1))}
                                            disabled={dipYears >= 10}
                                            title="1 Jahr erhöhen"
                                            aria-label="Laufzeit um 1 Jahr erhöhen"
                                            className="flex-1 flex items-center justify-center text-foreground/75 hover:text-foreground hover:bg-slate-200/80 dark:hover:bg-slate-700/80 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                        >
                                            <ChevronUp className="size-3" />
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setDipYears(v => Math.max(0, v - 1))}
                                            disabled={dipYears <= 0}
                                            title="1 Jahr verringern"
                                            aria-label="Laufzeit um 1 Jahr verringern"
                                            className="flex-1 flex items-center justify-center border-t border-slate-300/70 dark:border-slate-600/60 text-foreground/75 hover:text-foreground hover:bg-slate-200/80 dark:hover:bg-slate-700/80 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                        >
                                            <ChevronDown className="size-3" />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {dipAmount > 0 && (
                            <div className="space-y-2.5">
                                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 text-xs">
                                    <div className="p-2.5 rounded-lg flex flex-col bg-background/80 dark:bg-slate-900/60 border border-slate-300/80 dark:border-slate-600/60">
                                        <div className="text-muted-foreground font-medium tabular-nums">
                                            Sofort kaufen · {formatCHF(dipAmount)}
                                        </div>
                                        <div className="text-base font-bold text-foreground tabular-nums order-last mt-auto pt-1.5">
                                            {formatCHF(simulation.dipComparison.sofortEnd)}
                                        </div>
                                        <div className="text-muted-foreground mt-0.5 tabular-nums">
                                            Gewinn{' '}
                                            <span className={cn("font-semibold", gainTone(simulation.dipComparison.sofortEnd - Math.round(dipAmount)))}>
                                                {formatCHF(simulation.dipComparison.sofortEnd - Math.round(dipAmount))}
                                            </span>
                                            {simulation.dipComparison.sharesAtCurrent !== null
                                                ? ` · ≈ ${formatNumber(simulation.dipComparison.sharesAtCurrent, 1)} Stk.`
                                                : ''}
                                        </div>
                                    </div>

                                    <div className="p-2.5 rounded-lg flex flex-col bg-background/80 dark:bg-slate-900/60 border border-slate-300/80 dark:border-slate-600/60">
                                        <div className="text-muted-foreground font-medium tabular-nums">
                                            Monatlich · 12 × {formatCHF(simulation.dipComparison.staggeredMonthlySlice)}
                                        </div>
                                        <div className="text-base font-bold text-foreground tabular-nums order-last mt-auto pt-1.5">
                                            {formatCHF(simulation.dipComparison.staggeredEnd)}
                                        </div>
                                        <div className="text-muted-foreground mt-0.5 tabular-nums">
                                            Gewinn{' '}
                                            <span className={cn("font-semibold", gainTone(simulation.dipComparison.staggeredEnd - Math.round(dipAmount)))}>
                                                {formatCHF(simulation.dipComparison.staggeredEnd - Math.round(dipAmount))}
                                            </span>
                                            {simulation.dipComparison.staggeredDiffVsSofort !== 0 && (
                                                <span className={cn(
                                                    "font-semibold",
                                                    gainTone(simulation.dipComparison.staggeredDiffVsSofort)
                                                )}>
                                                    {' '}· {formatCHF(Math.abs(simulation.dipComparison.staggeredDiffVsSofort))}{' '}
                                                    {simulation.dipComparison.staggeredDiffVsSofort < 0 ? 'weniger' : 'mehr'}
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    <div className="p-2.5 rounded-lg flex flex-col bg-background/80 dark:bg-slate-900/60 border border-slate-300/80 dark:border-slate-600/60">
                                        <div className="text-muted-foreground font-medium">
                                            Rücksetzer -{formatNumber(dipDropPct, 1)} % {dipDelayMonths === 0 ? '· sofort' : `nach ${dipDelayMonths} Mt.`}
                                        </div>
                                        <div className="text-base font-bold text-foreground tabular-nums order-last mt-auto pt-1.5">
                                            {formatCHF(simulation.dipComparison.dipEnd)}
                                        </div>
                                        <div className="text-muted-foreground mt-0.5 tabular-nums">
                                            {dipDelayMonths > dipYears * 12 ? (
                                                <span className="text-amber-600 dark:text-amber-400 font-medium">
                                                    Wartezeit länger als Laufzeit
                                                </span>
                                            ) : (
                                                <>
                                                    Gewinn{' '}
                                                    <span className={cn("font-semibold", gainTone(simulation.dipComparison.dipEnd - Math.round(dipAmount)))}>
                                                        {formatCHF(simulation.dipComparison.dipEnd - Math.round(dipAmount))}
                                                    </span>
                                                    {simulation.dipComparison.sharesAtDip !== null
                                                        ? (effectiveDipInputMode === 'shares'
                                                            ? ` · ${formatNumber(rawDipSharesInput, rawDipSharesInput % 1 === 0 ? 0 : 2)} Stk.`
                                                            : ` · ≈ ${formatNumber(simulation.dipComparison.sharesAtDip, 1)} Stk.`)
                                                        : dipDropPct > 0
                                                            ? ` · ${formatNumber((1 / Math.max(0.1, 1 - dipDropPct / 100) - 1) * 100, 1)} % mehr Anteile`
                                                            : ''}
                                                </>
                                            )}
                                        </div>
                                    </div>

                                    <div className={cn(
                                        "p-2.5 rounded-lg border flex flex-col",
                                        simulation.dipComparison.diff > 0
                                            ? "bg-emerald-500/10 border-emerald-500/35"
                                            : simulation.dipComparison.diff < 0
                                                ? "bg-rose-500/10 border-rose-500/35"
                                                : "bg-background/80 dark:bg-slate-900/60 border-slate-300/80 dark:border-slate-600/60"
                                    )}>
                                        <div className="font-semibold text-foreground">
                                            Fazit nach {dipYears === 1 ? '1 Jahr' : `${dipYears} Jahren`}
                                        </div>
                                        <div className={cn(
                                            "text-base font-bold tabular-nums mt-0.5",
                                            simulation.dipComparison.diff > 0
                                                ? "text-emerald-600 dark:text-emerald-400"
                                                : simulation.dipComparison.diff < 0
                                                    ? "text-rose-600 dark:text-rose-400"
                                                    : "text-foreground"
                                        )}>
                                            {simulation.dipComparison.diff > 0
                                                ? `Warten ${formatCHF(simulation.dipComparison.diff)} besser`
                                                : simulation.dipComparison.diff < 0
                                                    ? `Warten ${formatCHF(Math.abs(simulation.dipComparison.diff))} schlechter`
                                                    : 'Kein Unterschied'}
                                        </div>
                                        <div className="text-foreground/80 mt-0.5">
                                            {simulation.dipComparison.diff === 0
                                                ? 'Sofortkauf und Rücksetzer sind identisch'
                                                : simulation.dipComparison.breakEvenMonths > 0
                                                    ? (simulation.dipComparison.diff < 0
                                                        ? `Warten lohnt nur bis zu ~${simulation.dipComparison.breakEvenMonths} ${simulation.dipComparison.breakEvenMonths === 1 ? 'Monat' : 'Monaten'} · Sofort kaufen`
                                                        : `Warten lohnt bis zu ~${simulation.dipComparison.breakEvenMonths} ${simulation.dipComparison.breakEvenMonths === 1 ? 'Monat' : 'Monaten'}`)
                                                    : dipDropPct > 0 && simulation.dipComparison.diff > 0
                                                        ? 'Bei stagnierendem oder fallendem Kurs lohnt sich Warten auf den Zielkurs'
                                                        : 'Ohne Rabatt lohnt sich Warten nicht · Sofort kaufen'}
                                        </div>
                                    </div>
                                </div>

                                {dividendYield > 0 && (
                                    <div className="px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                                        <div className="flex items-center gap-3 flex-wrap text-foreground">
                                            <span>
                                                Nachkauf heute: <strong className="text-amber-600 dark:text-amber-400">{dividendYield.toFixed(2)} %</strong> · {formatCHF(simulation.dipComparison.extraAnnualDivAtCurrent)} / Jahr
                                            </span>
                                            {dipDropPct > 0 && (
                                                <span>
                                                    Bei -{formatNumber(dipDropPct, 1)} %: <strong className="text-emerald-600 dark:text-emerald-400">{simulation.dipComparison.dipBuyYieldPct.toFixed(2)} %</strong> · {formatCHF(simulation.dipComparison.extraAnnualDivAtDip)} / Jahr
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-foreground/90 font-semibold">
                                            Misch-Div. % auf Einsatz: <span className="text-muted-foreground">{simulation.dipComparison.currentYoCPct.toFixed(2)} %</span> →{' '}
                                            <strong className="text-emerald-600 dark:text-emerald-400">
                                                {(dipDropPct > 0 ? simulation.dipComparison.blendedYoCAtDip : simulation.dipComparison.blendedYoCAtCurrent).toFixed(2)} %
                                            </strong>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Sparplan-Vergleich: Monatlich vs. Quartalsweise vs. Jährlich bei gleicher Jahressumme */}
            {annualContribution > 0 && (
                <div className={cn(
                    "rounded-xl border overflow-hidden transition-colors",
                    isRhythmOpen
                        ? "border-emerald-500/35 bg-emerald-500/5"
                        : "border-slate-300/80 dark:border-slate-600/60 bg-muted/30 hover:border-emerald-500/35"
                )}>
                    <div className="px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
                        <div className="inline-flex items-center gap-2 flex-wrap">
                            <button
                                type="button"
                                onClick={() => setIsRhythmOpen(v => !v)}
                                className="inline-flex items-center gap-2 text-xs font-semibold text-foreground cursor-pointer"
                            >
                                <Calendar className="size-4 text-emerald-500 shrink-0" />
                                <span>Sparplan-Vergleich</span>
                                <span className="text-muted-foreground font-normal hidden sm:inline tabular-nums">
                                    Monatlich, quartalsweise oder jährlich bei gleicher Jahressumme {formatCHF(annualContribution)}
                                </span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setIsRhythmInfoOpen(v => !v)}
                                title="Erklärung zum Sparplan-Vergleich anzeigen"
                                aria-label="Info zu Sparplan-Vergleich"
                                className={cn(
                                    "size-5 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
                                    isRhythmInfoOpen
                                        ? "bg-emerald-600 text-white"
                                        : "text-emerald-600/85 dark:text-emerald-400/85 hover:bg-emerald-500/20 hover:text-emerald-600 dark:hover:text-emerald-300"
                                )}
                            >
                                <Info className="size-3.5" />
                            </button>
                        </div>
                        <div className="inline-flex items-center gap-2 shrink-0">
                            <span className={cn(
                                "h-6 px-2 py-0 rounded-md text-xs font-bold border inline-flex items-center justify-center leading-none tabular-nums",
                                simulation.rhythmComparison.yearlyDiffVsMonthly > 0
                                    ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-600 dark:text-emerald-400"
                                    : simulation.rhythmComparison.yearlyDiffVsMonthly < 0
                                        ? "bg-rose-500/15 border-rose-500/35 text-rose-600 dark:text-rose-400"
                                        : "bg-muted/60 border-border text-muted-foreground"
                            )}>
                                {simulation.rhythmComparison.yearlyDiffVsMonthly > 0
                                    ? `Jährlich ${formatCHF(simulation.rhythmComparison.yearlyDiffVsMonthly)} besser`
                                    : simulation.rhythmComparison.yearlyDiffVsMonthly < 0
                                        ? `Jährlich ${formatCHF(Math.abs(simulation.rhythmComparison.yearlyDiffVsMonthly))} schlechter`
                                        : 'Kein Unterschied'}
                            </span>
                            <button
                                type="button"
                                onClick={() => setIsRhythmOpen(v => !v)}
                                className="h-6 px-2 py-0 rounded-md border border-slate-300 dark:border-slate-600/75 bg-background/80 hover:bg-muted text-foreground text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-colors cursor-pointer"
                            >
                                <span>{isRhythmOpen ? 'Einklappen' : 'Aufklappen'}</span>
                                {isRhythmOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                            </button>
                        </div>
                    </div>

                    {isRhythmInfoOpen && (
                        <div className="mx-3 mb-3 p-3.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-xs space-y-2 animate-in fade-in duration-150">
                            <div className="flex items-center justify-between gap-2">
                                <div className="font-bold text-sm text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1.5">
                                    <Info className="size-4 shrink-0" />
                                    <span>Erklärung · Sparplan-Vergleich</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setIsRhythmInfoOpen(false)}
                                    className="h-6 px-2 py-0 rounded-md border border-slate-300 dark:border-slate-600/75 bg-background/80 hover:bg-muted text-foreground text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-colors cursor-pointer"
                                >
                                    <X className="size-3.5" />
                                    <span>Schliessen</span>
                                </button>
                            </div>
                            <ul className="space-y-1.5 text-foreground/90 leading-relaxed list-disc pl-4">
                                <li>
                                    <strong>Grundlage:</strong> Vergleicht deine eingestellte Jahressumme der Sparrate über die gesamte Laufzeit – unabhängig davon, ob oben Mt., Quart. oder Jahr gewählt ist.
                                </li>
                                <li>
                                    <strong>Monatlich / Quartalsweise / Jährlich:</strong> Zeigt Endwert und Gewinn deiner Sparraten bei 12 Monatsraten, 4 Quartalsraten oder 1 Einzahlung am Jahresanfang.
                                </li>
                                <li>
                                    <strong>Fazit:</strong> Zeigt den Rendite-Unterschied in CHF zwischen jährlicher und monatlicher Einzahlung bei identischer Einzahlungssumme.
                                </li>
                            </ul>
                        </div>
                    )}

                    {isRhythmOpen && (
                        <div className="px-3 pb-3 pt-2 border-t border-border/60">
                            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 text-xs">
                                <div className={cn(
                                    "p-2.5 rounded-lg border flex flex-col",
                                    contributionInterval === 'monthly'
                                        ? "bg-blue-500/10 border-blue-500/40"
                                        : "bg-background/80 dark:bg-slate-900/60 border-slate-300/80 dark:border-slate-600/60"
                                )}>
                                    <div className="flex items-center justify-between gap-1.5">
                                        <span className="text-muted-foreground font-medium tabular-nums">
                                            Monatlich · 12 × {formatCHF(annualContribution / 12)}
                                        </span>
                                        {contributionInterval === 'monthly' && (
                                            <span className="h-5 px-1.5 rounded bg-blue-600 text-white text-xs font-semibold inline-flex items-center leading-none">
                                                Aktiv
                                            </span>
                                        )}
                                    </div>
                                    <div className="text-base font-bold text-foreground tabular-nums order-last mt-auto pt-1.5">
                                        {formatCHF(simulation.rhythmComparison.monthlyEnd)}
                                    </div>
                                    <div className="text-muted-foreground mt-0.5 tabular-nums">
                                        Gewinn{' '}
                                        <span className={cn("font-semibold", gainTone(simulation.rhythmComparison.monthlyGain))}>
                                            {formatCHF(simulation.rhythmComparison.monthlyGain)}
                                        </span>
                                        {!reinvest && simulation.rhythmComparison.monthlyPaidDiv > 0
                                            ? ` · inkl. ${formatCHF(simulation.rhythmComparison.monthlyPaidDiv)} Div.`
                                            : ''}
                                    </div>
                                </div>

                                <div className={cn(
                                    "p-2.5 rounded-lg border flex flex-col",
                                    contributionInterval === 'quarterly'
                                        ? "bg-blue-500/10 border-blue-500/40"
                                        : "bg-background/80 dark:bg-slate-900/60 border-slate-300/80 dark:border-slate-600/60"
                                )}>
                                    <div className="flex items-center justify-between gap-1.5">
                                        <span className="text-muted-foreground font-medium tabular-nums">
                                            Quartalsweise · 4 × {formatCHF(annualContribution / 4)}
                                        </span>
                                        {contributionInterval === 'quarterly' && (
                                            <span className="h-5 px-1.5 rounded bg-blue-600 text-white text-xs font-semibold inline-flex items-center leading-none">
                                                Aktiv
                                            </span>
                                        )}
                                    </div>
                                    <div className="text-base font-bold text-foreground tabular-nums order-last mt-auto pt-1.5">
                                        {formatCHF(simulation.rhythmComparison.quarterlyEnd)}
                                    </div>
                                    <div className="mt-0.5 tabular-nums text-muted-foreground">
                                        Gewinn{' '}
                                        <span className={cn("font-semibold", gainTone(simulation.rhythmComparison.quarterlyGain))}>
                                            {formatCHF(simulation.rhythmComparison.quarterlyGain)}
                                        </span>
                                        {simulation.rhythmComparison.quarterlyDiffVsMonthly !== 0 && (
                                            <span className={cn(
                                                "font-semibold",
                                                simulation.rhythmComparison.quarterlyDiffVsMonthly > 0
                                                    ? "text-emerald-600 dark:text-emerald-400"
                                                    : "text-rose-600 dark:text-rose-400"
                                            )}>
                                                {' '}· {formatCHF(Math.abs(simulation.rhythmComparison.quarterlyDiffVsMonthly))}{' '}
                                                {simulation.rhythmComparison.quarterlyDiffVsMonthly > 0 ? 'besser' : 'schlechter'}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <div className={cn(
                                    "p-2.5 rounded-lg border flex flex-col",
                                    contributionInterval === 'yearly'
                                        ? "bg-blue-500/10 border-blue-500/40"
                                        : "bg-background/80 dark:bg-slate-900/60 border-slate-300/80 dark:border-slate-600/60"
                                )}>
                                    <div className="flex items-center justify-between gap-1.5">
                                        <span className="text-muted-foreground font-medium tabular-nums">
                                            Jährlich · 1 × {formatCHF(annualContribution)}
                                        </span>
                                        {contributionInterval === 'yearly' && (
                                            <span className="h-5 px-1.5 rounded bg-blue-600 text-white text-xs font-semibold inline-flex items-center leading-none">
                                                Aktiv
                                            </span>
                                        )}
                                    </div>
                                    <div className="text-base font-bold text-foreground tabular-nums order-last mt-auto pt-1.5">
                                        {formatCHF(simulation.rhythmComparison.yearlyEnd)}
                                    </div>
                                    <div className="mt-0.5 tabular-nums text-muted-foreground">
                                        Gewinn{' '}
                                        <span className={cn("font-semibold", gainTone(simulation.rhythmComparison.yearlyGain))}>
                                            {formatCHF(simulation.rhythmComparison.yearlyGain)}
                                        </span>
                                        {simulation.rhythmComparison.yearlyDiffVsMonthly !== 0 && (
                                            <span className={cn(
                                                "font-semibold",
                                                simulation.rhythmComparison.yearlyDiffVsMonthly > 0
                                                    ? "text-emerald-600 dark:text-emerald-400"
                                                    : "text-rose-600 dark:text-rose-400"
                                            )}>
                                                {' '}· {formatCHF(Math.abs(simulation.rhythmComparison.yearlyDiffVsMonthly))}{' '}
                                                {simulation.rhythmComparison.yearlyDiffVsMonthly > 0 ? 'besser' : 'schlechter'}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <div className={cn(
                                    "p-2.5 rounded-lg border flex flex-col",
                                    simulation.rhythmComparison.yearlyDiffVsMonthly > 0
                                        ? "bg-emerald-500/10 border-emerald-500/35"
                                        : simulation.rhythmComparison.yearlyDiffVsMonthly < 0
                                            ? "bg-rose-500/10 border-rose-500/35"
                                            : "bg-background/80 dark:bg-slate-900/60 border-slate-300/80 dark:border-slate-600/60"
                                )}>
                                    <div className="font-semibold text-foreground">
                                        Fazit nach {years === 1 ? '1 Jahr' : `${years} Jahren`}
                                    </div>
                                    <div className={cn(
                                        "text-base font-bold tabular-nums mt-0.5",
                                        simulation.rhythmComparison.yearlyDiffVsMonthly > 0
                                            ? "text-emerald-600 dark:text-emerald-400"
                                            : simulation.rhythmComparison.yearlyDiffVsMonthly < 0
                                                ? "text-rose-600 dark:text-rose-400"
                                                : "text-foreground"
                                    )}>
                                        {simulation.rhythmComparison.yearlyDiffVsMonthly > 0
                                            ? `Jährlich ${formatCHF(simulation.rhythmComparison.yearlyDiffVsMonthly)} besser`
                                            : simulation.rhythmComparison.yearlyDiffVsMonthly < 0
                                                ? `Jährlich ${formatCHF(Math.abs(simulation.rhythmComparison.yearlyDiffVsMonthly))} schlechter`
                                                : 'Kein Unterschied'}
                                    </div>
                                    <div className="text-foreground/80 mt-0.5 tabular-nums">
                                        Einzahlung {formatCHF(simulation.rhythmComparison.totalPaidIn)} · {formatNumber(Math.abs(simulation.rhythmComparison.yearlyExtraPct), 1)} % Unterschied
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* 4 Key Result KPI Cards (always visible above chart) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {/* KPI 1: Endkapital (Links: Ohne Sparrate | Rechts: Mit Sparrate in Grün) */}
                {(() => {
                    const hasSavings = simulation.totalSavingsContrib > 0;
                    const activeDipAmount = dipEnabled && dipAmount > 0 && Math.round(dipDelayMonths) <= years * 12 ? Math.round(dipAmount) : 0;
                    const baseInvestedWithoutSavings = finalRow.invested - simulation.totalSavingsContrib;
                    const pureStartCapital = Math.max(0, baseInvestedWithoutSavings - activeDipAmount);
                    const factorWithSavings = finalRow.invested > 0 ? finalRow.capital / finalRow.invested : 1;
                    const factorWithoutSavings = baseInvestedWithoutSavings > 0
                        ? simulation.endCapitalWithoutSavings / baseInvestedWithoutSavings
                        : 1;

                    return (
                        <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 flex flex-col">
                            <div className="min-h-[22px] flex items-center justify-between gap-2 text-[13px] font-semibold text-foreground/85">
                                <span className="inline-flex items-center gap-1.5">
                                    <span>Endkapital nach {years === 1 ? '1 Jahr' : `${years} Jahren`}</span>
                                    <button
                                        type="button"
                                        onClick={() => setOpenInfoCard(c => c === 'end' ? null : 'end')}
                                        title="Erklärung zu allen Werten in diesem Feld anzeigen"
                                        aria-label="Info zu Endkapital"
                                        className={cn(
                                            "size-5 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
                                            openInfoCard === 'end'
                                                ? "bg-blue-600 text-white"
                                                : "text-blue-600/80 dark:text-blue-400/80 hover:bg-blue-500/20 hover:text-blue-600 dark:hover:text-blue-300"
                                        )}
                                    >
                                        <Info className="size-3.5" />
                                    </button>
                                </span>
                                <span
                                    className={cn(
                                        "text-xs sm:text-sm font-mono font-bold tabular-nums shrink-0 whitespace-nowrap",
                                        isActualGrowthSelected && priceAppreciation < 0
                                            ? "text-rose-600 dark:text-rose-400"
                                            : isActualGrowthSelected && priceAppreciation >= 0
                                                ? "text-emerald-600 dark:text-emerald-400"
                                                : "text-blue-600 dark:text-blue-400"
                                    )}
                                    title={hasSavings
                                        ? `${activeGrowthShortLabel} · Faktor auf eingesetztes Kapital\nOhne Sparrate: × ${factorWithoutSavings.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}\nMit Sparrate: × ${factorWithSavings.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}`
                                        : `${activeGrowthShortLabel} · Faktor auf das eingesetzte Kapital\nEndkapital geteilt durch alle Einzahlungen`}
                                >
                                    <span className="font-sans font-semibold">{activeGrowthShortLabel}</span>
                                    {' · × '}
                                    {(hasSavings ? factorWithSavings : factorWithoutSavings).toLocaleString('de-CH', {
                                        minimumFractionDigits: 2,
                                        maximumFractionDigits: 3
                                    })}
                                </span>
                            </div>

                            {hasSavings ? (
                                <>
                                    <div className="mt-1.5 flex items-baseline justify-between gap-2 tabular-nums leading-tight">
                                        <span
                                            className="text-xl sm:text-2xl font-extrabold text-blue-600 dark:text-blue-400 whitespace-nowrap"
                                            title={`Endkapital ohne Sparrate nach ${years} Jahren\nBasis: ${formatCHF(baseInvestedWithoutSavings)}`}
                                        >
                                            {formatCHF(simulation.endCapitalWithoutSavings)}
                                        </span>
                                        <span
                                            className="text-xl sm:text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 whitespace-nowrap"
                                            title={`Endkapital mit Sparrate nach ${years} Jahren\nEingezahlt: ${formatCHF(finalRow.invested)} (davon +${formatCHF(simulation.totalSavingsContrib)} Sparrate)\nMehr Endkapital: ${formatSignedCHF(simulation.savingsEndDiff)}\nDavon Extra-Zinseszins: ${formatSignedCHF(simulation.savingsCompoundBonus)}`}
                                        >
                                            {formatCHF(finalRow.capital)}
                                        </span>
                                    </div>
                                    <div className="mt-2 grid grid-cols-[auto_auto_auto_auto_minmax(0,1fr)_auto_auto_auto_auto] items-baseline gap-x-1 gap-y-0.5 text-xs tabular-nums">
                                        {/* Row 1: Ohne Sparrate | Sparrate pro Jahr */}
                                        <span className="col-span-4 text-foreground/75 whitespace-nowrap pr-2">Ohne Sparrate</span>
                                        <span />
                                        <span className="text-emerald-600/90 dark:text-emerald-400/90 text-right whitespace-nowrap">
                                            Sparrate 1 Jahr
                                        </span>
                                        <span className="text-emerald-600/80 dark:text-emerald-400/80 text-center">·</span>
                                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap">
                                            CHF
                                        </span>
                                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap">
                                            {formatNumber(annualContribution, 0)}
                                        </span>

                                        {/* Row 2: Startkapital | (bei >1 Jahr: Sparrate X Jahre, bei 1 Jahr: direkt Mehr Endkapital) */}
                                        <span className="text-foreground/80 whitespace-nowrap">
                                            {hasPriorPositionDiff ? 'Startkapital' : 'Eingezahlt'}
                                        </span>
                                        <span className="text-foreground/50 text-center">·</span>
                                        <span className="font-mono font-bold text-foreground text-right whitespace-nowrap">CHF</span>
                                        <span className="font-mono font-bold text-foreground text-right whitespace-nowrap pr-2">
                                            {formatNumber(pureStartCapital, 0)}
                                        </span>
                                        <span />
                                        {years > 1 ? (
                                            <>
                                                <span
                                                    className="text-emerald-600/90 dark:text-emerald-400/90 text-right whitespace-nowrap"
                                                    title={`Eingezahlte Sparrate in ${years} Jahren: ${formatCHF(simulation.totalSavingsContrib)}\nGesamt eingezahlt: ${formatCHF(finalRow.invested)}`}
                                                >
                                                    Sparrate {years} Jahre
                                                </span>
                                                <span className="text-emerald-600/80 dark:text-emerald-400/80 text-center">·</span>
                                                <span
                                                    className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap"
                                                    title={`Eingezahlte Sparrate in ${years} Jahren: ${formatCHF(simulation.totalSavingsContrib)}\nGesamt eingezahlt: ${formatCHF(finalRow.invested)}`}
                                                >
                                                    CHF
                                                </span>
                                                <span
                                                    className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap"
                                                    title={`Eingezahlte Sparrate in ${years} Jahren: ${formatCHF(simulation.totalSavingsContrib)}\nGesamt eingezahlt: ${formatCHF(finalRow.invested)}`}
                                                >
                                                    {formatNumber(simulation.totalSavingsContrib, 0)}
                                                </span>

                                                {/* Row 3: Optional Einmal-Zukauf links | Mehr Endkapital durch Sparrate rechts */}
                                                {activeDipAmount > 0 ? (
                                                    <>
                                                        <span className="text-amber-600 dark:text-amber-400 font-medium whitespace-nowrap">
                                                            Einmal-Zukauf
                                                        </span>
                                                        <span className="text-amber-600/70 dark:text-amber-400/70 text-center">·</span>
                                                        <span className="font-mono font-bold text-amber-600 dark:text-amber-400 text-right whitespace-nowrap">
                                                            CHF
                                                        </span>
                                                        <span className="font-mono font-bold text-amber-600 dark:text-amber-400 text-right whitespace-nowrap pr-2">
                                                            {formatNumber(activeDipAmount, 0)}
                                                        </span>
                                                        <span />
                                                    </>
                                                ) : (
                                                    <span className="col-span-5" />
                                                )}
                                                <span
                                                    className="text-emerald-600 dark:text-emerald-400 font-semibold text-right whitespace-nowrap"
                                                    title={`Gesamter Effekt der Sparrate auf das Endkapital\nEingezahlte Sparrate ${formatCHF(simulation.totalSavingsContrib)} + Gewinn darauf ${formatCHF(simulation.savingsCompoundBonus)} = ${formatCHF(simulation.savingsEndDiff)}`}
                                                >
                                                    Mehr Endkapital
                                                </span>
                                                <span className="text-emerald-600/80 dark:text-emerald-400/80 text-center">·</span>
                                                <span
                                                    className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap"
                                                    title={`Gesamter Effekt der Sparrate auf das Endkapital\nEingezahlte Sparrate ${formatCHF(simulation.totalSavingsContrib)} + Gewinn darauf ${formatCHF(simulation.savingsCompoundBonus)} = ${formatCHF(simulation.savingsEndDiff)}`}
                                                >
                                                    {simulation.savingsEndDiff < 0 ? '-CHF' : 'CHF'}
                                                </span>
                                                <span
                                                    className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap"
                                                    title={`Gesamter Effekt der Sparrate auf das Endkapital\nEingezahlte Sparrate ${formatCHF(simulation.totalSavingsContrib)} + Gewinn darauf ${formatCHF(simulation.savingsCompoundBonus)} = ${formatCHF(simulation.savingsEndDiff)}`}
                                                >
                                                    {formatNumber(Math.abs(simulation.savingsEndDiff), 0)}
                                                </span>
                                            </>
                                        ) : (
                                            <>
                                                <span
                                                    className="text-emerald-600 dark:text-emerald-400 font-semibold text-right whitespace-nowrap"
                                                    title={`Gesamter Effekt der Sparrate auf das Endkapital\nEingezahlte Sparrate ${formatCHF(simulation.totalSavingsContrib)} + Gewinn darauf ${formatCHF(simulation.savingsCompoundBonus)} = ${formatCHF(simulation.savingsEndDiff)}`}
                                                >
                                                    Mehr Endkapital
                                                </span>
                                                <span className="text-emerald-600/80 dark:text-emerald-400/80 text-center">·</span>
                                                <span
                                                    className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap"
                                                    title={`Gesamter Effekt der Sparrate auf das Endkapital\nEingezahlte Sparrate ${formatCHF(simulation.totalSavingsContrib)} + Gewinn darauf ${formatCHF(simulation.savingsCompoundBonus)} = ${formatCHF(simulation.savingsEndDiff)}`}
                                                >
                                                    {simulation.savingsEndDiff < 0 ? '-CHF' : 'CHF'}
                                                </span>
                                                <span
                                                    className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap"
                                                    title={`Gesamter Effekt der Sparrate auf das Endkapital\nEingezahlte Sparrate ${formatCHF(simulation.totalSavingsContrib)} + Gewinn darauf ${formatCHF(simulation.savingsCompoundBonus)} = ${formatCHF(simulation.savingsEndDiff)}`}
                                                >
                                                    {formatNumber(Math.abs(simulation.savingsEndDiff), 0)}
                                                </span>

                                                {activeDipAmount > 0 && (
                                                    <>
                                                        <span className="text-amber-600 dark:text-amber-400 font-medium whitespace-nowrap">
                                                            Einmal-Zukauf
                                                        </span>
                                                        <span className="text-amber-600/70 dark:text-amber-400/70 text-center">·</span>
                                                        <span className="font-mono font-bold text-amber-600 dark:text-amber-400 text-right whitespace-nowrap">
                                                            CHF
                                                        </span>
                                                        <span className="font-mono font-bold text-amber-600 dark:text-amber-400 text-right whitespace-nowrap pr-2">
                                                            {formatNumber(activeDipAmount, 0)}
                                                        </span>
                                                        <span className="col-span-5" />
                                                    </>
                                                )}
                                            </>
                                        )}
                                    </div>
                                </>
                            ) : (
                                <>
                                    <div className="mt-1.5 text-xl sm:text-2xl font-extrabold text-blue-600 dark:text-blue-400 tabular-nums leading-tight">
                                        {formatCHF(finalRow.capital)}
                                    </div>
                                    <div className="mt-2 text-xs text-foreground/85 tabular-nums space-y-0.5">
                                        <div className="flex items-baseline justify-between gap-2">
                                            <span>
                                                {hasPriorPositionDiff ? 'Startkapital' : 'Eingezahlt'}: <strong className="font-mono">{formatCHF(pureStartCapital)}</strong>
                                            </span>
                                            <span className="text-muted-foreground whitespace-nowrap">ohne Sparrate</span>
                                        </div>
                                        {activeDipAmount > 0 && (
                                            <div className="text-amber-600 dark:text-amber-400 font-medium">
                                                Einmal-Zukauf: <strong className="font-mono">{formatNumber(activeDipAmount, 0)} CHF</strong>
                                                {effectiveDipInputMode === 'shares' && rawDipSharesInput > 0 && activeSource?.currency && (
                                                    <span className="font-mono">
                                                        {' '}· {formatNumber(rawDipSharesInput, rawDipSharesInput % 1 === 0 ? 0 : 2)} Stk. zu {formatNumber(dipTargetPriceNativeCalc, 2)} {activeSource.currency}
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </>
                            )}
                        </div>
                    );
                })()}

                {/* KPI 2: Reiner Gewinn / Zinseszins (Links: Ohne Sparrate | Rechts: Mit Sparrate) */}
                {(() => {
                    const hasSavings = simulation.totalSavingsContrib > 0;
                    const baseInvestedWithoutSavings = finalRow.invested - simulation.totalSavingsContrib;
                    const returnWithSavingsPct = finalRow.invested > 0
                        ? (finalRow.totalGain / finalRow.invested) * 100
                        : 0;
                    const returnWithoutSavingsPct = baseInvestedWithoutSavings > 0
                        ? (simulation.gainWithoutSavings / baseInvestedWithoutSavings) * 100
                        : 0;
                    const gainTooltipLines = [
                        `Gewinn ohne Sparrate in ${years} ${years === 1 ? 'Jahr' : 'Jahren'}: ${formatSignedCHF(simulation.gainWithoutSavings)} (${returnWithoutSavingsPct >= 0 ? '+' : ''}${returnWithoutSavingsPct.toFixed(1)} %)`,
                        ...(hasSavings ? [
                            `Gewinn mit Sparrate in ${years} ${years === 1 ? 'Jahr' : 'Jahren'}: ${formatSignedCHF(finalRow.totalGain)} (${returnWithSavingsPct >= 0 ? '+' : ''}${returnWithSavingsPct.toFixed(1)} %)`,
                            `Extra-Zinseszins durch Sparrate: ${formatSignedCHF(simulation.savingsCompoundBonus)}`
                        ] : []),
                        `Gewinn-Anteil am Endkapital: ${gainSharePct.toFixed(0)} %`
                    ];
                    if (totalSinceOriginalCost !== null && existingProfitChf !== null) {
                        gainTooltipLines.push(`Inkl. bisheriger Differenz (${formatSignedCHF(existingProfitChf)}): ${formatSignedCHF(totalSinceOriginalCost)}`);
                    }
                    const gainTooltip = gainTooltipLines.join('\n');
                    const divBonusValue = reinvest ? finalRow.divGainPart : 0;
                    const priceBonusValue = finalRow.priceGainPart;
                    const divBonusWithoutSavings = reinvest ? simulation.divGainWithoutSavings : 0;
                    const priceBonusWithoutSavings = simulation.priceGainWithoutSavings;

                    return (
                        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col">
                            <div className="min-h-[22px] flex items-center justify-between gap-2 text-[13px] font-semibold text-foreground/85">
                                <span className="inline-flex items-center gap-1.5">
                                    <Sparkles className="size-3.5 text-emerald-500 shrink-0" />
                                    <span>Gewinn in {years === 1 ? '1 Jahr' : `${years} Jahren`}</span>
                                    <button
                                        type="button"
                                        onClick={() => setOpenInfoCard(c => c === 'gain' ? null : 'gain')}
                                        title="Erklärung zu allen Werten in diesem Feld anzeigen"
                                        aria-label="Info zu Gewinn"
                                        className={cn(
                                            "size-5 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
                                            openInfoCard === 'gain'
                                                ? "bg-emerald-600 text-white"
                                                : "text-emerald-600/80 dark:text-emerald-400/80 hover:bg-emerald-500/20 hover:text-emerald-600 dark:hover:text-emerald-300"
                                        )}
                                    >
                                        <Info className="size-3.5" />
                                    </button>
                                </span>
                                <span
                                    className={cn(
                                        "text-sm sm:text-[15px] font-mono font-bold tabular-nums shrink-0",
                                        returnWithSavingsPct >= 0
                                            ? "text-emerald-600 dark:text-emerald-400"
                                            : "text-rose-500"
                                    )}
                                    title={gainTooltip}
                                >
                                    {returnWithSavingsPct.toFixed(1)} %
                                </span>
                            </div>

                            {hasSavings ? (
                                <>
                                    <div className="mt-1.5 flex items-baseline justify-between gap-2 tabular-nums leading-tight">
                                        <span
                                            className={cn(
                                                "text-xl sm:text-2xl font-extrabold whitespace-nowrap",
                                                simulation.gainWithoutSavings >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"
                                            )}
                                            title={gainTooltip}
                                        >
                                            {simulation.gainWithoutSavings < 0 ? `-${formatCHF(Math.abs(simulation.gainWithoutSavings))}` : formatCHF(simulation.gainWithoutSavings)}
                                        </span>
                                        <span
                                            className={cn(
                                                "text-xl sm:text-2xl font-extrabold whitespace-nowrap",
                                                finalRow.totalGain >= 0 ? "text-emerald-500 dark:text-emerald-300" : "text-rose-500"
                                            )}
                                            title={gainTooltip}
                                        >
                                            {finalRow.totalGain < 0 ? `-${formatCHF(Math.abs(finalRow.totalGain))}` : formatCHF(finalRow.totalGain)}
                                        </span>
                                    </div>
                                    <div className="mt-2 grid grid-cols-[auto_auto_auto_auto_minmax(0,1fr)_auto_auto_auto_auto] items-baseline gap-x-1 gap-y-0.5 text-xs tabular-nums">
                                        {/* Row 1: Ohne Sparrate | Extra-Gewinn durch Sparrate */}
                                        <span className="col-span-4 text-foreground/75 whitespace-nowrap pr-2">Ohne Sparrate</span>
                                        <span />
                                        <span
                                            className="text-emerald-600 dark:text-emerald-400 font-semibold text-right whitespace-nowrap"
                                            title={`Zusätzlicher Gewinn durch deine Sparrate in ${years === 1 ? '1 Jahr' : `${years} Jahren`}`}
                                        >
                                            Extra-Gewinn
                                        </span>
                                        <span className="text-emerald-600/80 dark:text-emerald-400/80 text-center">·</span>
                                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap">
                                            {simulation.savingsCompoundBonus < 0 ? '-CHF' : 'CHF'}
                                        </span>
                                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap">
                                            {formatNumber(Math.abs(simulation.savingsCompoundBonus), 0)}
                                        </span>

                                        {/* Row 2: Kursgewinn ohne | Kursgewinn mit */}
                                        <span className="text-foreground/80 whitespace-nowrap">Kursgewinn</span>
                                        <span className="text-emerald-600/80 dark:text-emerald-400/80 text-center">·</span>
                                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap">
                                            {priceBonusWithoutSavings < 0 ? '-CHF' : 'CHF'}
                                        </span>
                                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap pr-2">
                                            {formatNumber(Math.abs(priceBonusWithoutSavings), 0)}
                                        </span>
                                        <span />
                                        <span className="text-foreground/80 text-right whitespace-nowrap">Kursgewinn</span>
                                        <span className="text-emerald-600/80 dark:text-emerald-400/80 text-center">·</span>
                                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap">
                                            {priceBonusValue < 0 ? '-CHF' : 'CHF'}
                                        </span>
                                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap">
                                            {formatNumber(Math.abs(priceBonusValue), 0)}
                                        </span>

                                        {/* Row 3: Reinvest/Ausgezahlt ohne | Reinvest/Ausgezahlt mit */}
                                        {!isEffectivelyAccumulating && (divBonusValue > 0 || divBonusWithoutSavings > 0) && (
                                            <>
                                                <span className="text-foreground/80 whitespace-nowrap">
                                                    {reinvest ? 'Reinvest' : 'Ausgezahlt'}
                                                </span>
                                                <span className="text-emerald-600/80 dark:text-emerald-400/80 text-center">·</span>
                                                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap">
                                                    CHF
                                                </span>
                                                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap pr-2">
                                                    {formatNumber(divBonusWithoutSavings, 0)}
                                                </span>
                                                <span />
                                                <span className="text-foreground/80 text-right whitespace-nowrap">
                                                    {reinvest ? 'Reinvest' : 'Ausgezahlt'}
                                                </span>
                                                <span className="text-emerald-600/80 dark:text-emerald-400/80 text-center">·</span>
                                                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap">
                                                    CHF
                                                </span>
                                                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-right whitespace-nowrap">
                                                    {formatNumber(divBonusValue, 0)}
                                                </span>
                                            </>
                                        )}
                                    </div>
                                </>
                            ) : (
                                <>
                                    <div
                                        className={cn(
                                            "mt-1.5 text-xl sm:text-2xl font-extrabold tabular-nums leading-tight",
                                            finalRow.totalGain >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"
                                        )}
                                        title={gainTooltip}
                                    >
                                        {finalRow.totalGain < 0 ? `-${formatCHF(Math.abs(finalRow.totalGain))}` : formatCHF(finalRow.totalGain)}
                                    </div>
                                    <div className="mt-2 text-xs text-foreground/85 tabular-nums">
                                        <div className="flex items-baseline justify-between gap-2">
                                            {!isEffectivelyAccumulating && divBonusValue > 0 ? (
                                                <>
                                                    <span className="whitespace-nowrap">
                                                        Kursgewinn ·{' '}
                                                        <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                                                            {priceBonusValue < 0 ? `-${formatCHF(Math.abs(priceBonusValue))}` : formatCHF(priceBonusValue)}
                                                        </strong>
                                                    </span>
                                                    <span className="whitespace-nowrap">
                                                        {reinvest ? 'Reinvest' : 'Ausgezahlt'} ·{' '}
                                                        <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                                                            {formatCHF(divBonusValue)}
                                                        </strong>
                                                    </span>
                                                </>
                                            ) : (
                                                <>
                                                    <span className="whitespace-nowrap">Nur Kursgewinn</span>
                                                    <span className="text-muted-foreground whitespace-nowrap">
                                                        {!isEffectivelyAccumulating && !reinvest
                                                            ? 'ohne Dividende'
                                                            : `Anteil ${gainSharePct.toFixed(0)} %`}
                                                    </span>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>
                    );
                })()}

                {/* KPI 3: Jahreszuwachs im Zieljahr (Schneeball-Geschwindigkeit) */}
                <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/30 flex flex-col">
                    <div className="min-h-[22px] flex items-center justify-between gap-2 text-[13px] font-semibold text-foreground/85">
                        <span className="inline-flex items-center gap-1.5">
                            <TrendingUp className="size-3.5 text-purple-500 shrink-0" />
                            <span>Zuwachs im {years}. Jahr</span>
                            <button
                                type="button"
                                onClick={() => setOpenInfoCard(c => c === 'growth' ? null : 'growth')}
                                title="Erklärung zu allen Werten in diesem Feld anzeigen"
                                aria-label="Info zu Jahreszuwachs"
                                className={cn(
                                    "size-5 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
                                    openInfoCard === 'growth'
                                        ? "bg-purple-600 text-white"
                                        : "text-purple-600/80 dark:text-purple-400/80 hover:bg-purple-500/20 hover:text-purple-600 dark:hover:text-purple-300"
                                )}
                            >
                                <Info className="size-3.5" />
                            </button>
                        </span>
                        <span className={cn(
                            "text-sm sm:text-[15px] font-mono font-bold tabular-nums shrink-0",
                            yieldOnInvestedPct < 0
                                ? "text-rose-500 dark:text-rose-400"
                                : "text-purple-600 dark:text-purple-400"
                        )}>
                            {yieldOnInvestedPct.toFixed(1)} % / Einz.
                        </span>
                    </div>
                    <div className={cn(
                        "mt-1.5 text-xl sm:text-2xl font-extrabold tabular-nums leading-tight",
                        finalRow.yearlyGrowth < 0
                            ? "text-rose-500 dark:text-rose-400"
                            : "text-purple-600 dark:text-purple-400"
                    )}>
                        {finalRow.yearlyGrowth < 0 ? `-${formatCHF(Math.abs(finalRow.yearlyGrowth))}` : formatCHF(finalRow.yearlyGrowth)}
                    </div>
                    <div className="mt-2 text-xs text-foreground/80 tabular-nums">
                        im {years}. Jahr · <strong>{formatCHF(finalRow.yearlyGrowth / 12)} / Mt.</strong>
                    </div>
                </div>

                {/* KPI 4: Dividenden / Passives Einkommen ODER Thesaurierend */}
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col">
                    <div className="min-h-[22px] flex items-center justify-between gap-2 text-[13px] font-semibold text-foreground/85">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                            <Coins className="size-3.5 text-amber-500 shrink-0" />
                            <span>{isEffectivelyAccumulating ? 'Ausschüttung' : `Dividende in ${years === 1 ? '1 Jahr' : `${years} Jahren`}`}</span>
                            <button
                                type="button"
                                onClick={() => setOpenInfoCard(c => c === 'div' ? null : 'div')}
                                title="Erklärung zu allen Werten in diesem Feld anzeigen"
                                aria-label="Info zu Dividende"
                                className={cn(
                                    "size-5 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
                                    openInfoCard === 'div'
                                        ? "bg-amber-600 text-white"
                                        : "text-amber-600/80 dark:text-amber-400/80 hover:bg-amber-500/20 hover:text-amber-600 dark:hover:text-amber-300"
                                )}
                            >
                                <Info className="size-3.5" />
                            </button>
                        </span>
                        {!isEffectivelyAccumulating && (
                            <span
                                className="text-sm sm:text-[15px] font-mono font-bold text-amber-600 dark:text-amber-400 tabular-nums shrink-0 whitespace-nowrap"
                                title={`Erwartete Jahresdividende im ${years}. Jahr`}
                            >
                                {formatCHF(finalRow.annualDividend)} / J
                            </span>
                        )}
                    </div>
                    {isEffectivelyAccumulating ? (
                        <>
                            <div className="mt-1.5 text-xl sm:text-2xl font-extrabold text-amber-600 dark:text-amber-400 leading-tight">
                                {activeSource?.isAccumulating ? 'Thesaurierend' : 'Keine Dividende'}
                            </div>
                            <div className="mt-2 text-xs text-foreground/80">
                                Reines Kurswachstum · 0 CHF Ausschüttung
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="mt-1.5 text-xl sm:text-2xl font-extrabold text-amber-600 dark:text-amber-400 tabular-nums leading-tight">
                                {formatCHF(reinvest ? simulation.reinvestAdvantage : simulation.cumulativeDivPaid)}
                            </div>
                            <div className="mt-2 text-xs text-foreground/80 tabular-nums">
                                im {years}. Jahr · <strong>{formatCHF(finalRow.annualDividend / 12)} / Mt.</strong>
                                {finalRow.invested > 0 && (
                                    <> · <strong>{((finalRow.annualDividend / finalRow.invested) * 100).toFixed(1)} %</strong></>
                                )}
                                {' · '}{reinvest ? 'reinvestiert' : 'bar aufs Konto'}
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* Live Contextual Info-Box for the selected KPI Card */}
            {openInfoCard && (() => {
                const hasSavings = simulation.totalSavingsContrib > 0;
                const baseInvestedWithoutSavings = finalRow.invested - simulation.totalSavingsContrib;
                const factorVal = finalRow.invested > 0 ? finalRow.capital / finalRow.invested : 1;
                const returnPctVal = finalRow.invested > 0 ? (finalRow.totalGain / finalRow.invested) * 100 : 0;
                const divYoCVal = finalRow.invested > 0 ? (finalRow.annualDividend / finalRow.invested) * 100 : 0;
                const reinvestExtraPriceGain = Math.max(0, simulation.reinvestAdvantage - simulation.cumulativeDivReinvested);

                const themeMap = {
                    end: {
                        wrap: 'bg-blue-500/10 border-blue-500/40',
                        title: 'text-blue-600 dark:text-blue-400',
                        heading: `Erklärung · Endkapital nach ${years} ${years === 1 ? 'Jahr' : 'Jahren'}`
                    },
                    gain: {
                        wrap: 'bg-emerald-500/10 border-emerald-500/40',
                        title: 'text-emerald-600 dark:text-emerald-400',
                        heading: `Erklärung · Gewinn in ${years} ${years === 1 ? 'Jahr' : 'Jahren'}`
                    },
                    growth: {
                        wrap: 'bg-purple-500/10 border-purple-500/40',
                        title: 'text-purple-600 dark:text-purple-400',
                        heading: `Erklärung · Zuwachs im ${years}. Jahr`
                    },
                    div: {
                        wrap: 'bg-amber-500/10 border-amber-500/40',
                        title: 'text-amber-600 dark:text-amber-400',
                        heading: isEffectivelyAccumulating
                            ? 'Erklärung · Ausschüttung'
                            : `Erklärung · Dividende in ${years} ${years === 1 ? 'Jahr' : 'Jahren'}`
                    }
                }[openInfoCard];

                return (
                    <div className={cn("p-3.5 rounded-xl border text-xs space-y-2 animate-in fade-in duration-150", themeMap.wrap)}>
                        <div className="flex items-center justify-between gap-2">
                            <div className={cn("font-bold text-sm inline-flex items-center gap-1.5", themeMap.title)}>
                                <Info className="size-4 shrink-0" />
                                <span>{themeMap.heading}</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setOpenInfoCard(null)}
                                className="h-6 px-2 py-0 rounded-md border border-slate-300 dark:border-slate-600/75 bg-background/80 hover:bg-muted text-foreground text-xs font-semibold inline-flex items-center justify-center gap-1 leading-none transition-colors cursor-pointer"
                            >
                                <X className="size-3.5" />
                                <span>Schliessen</span>
                            </button>
                        </div>

                        {openInfoCard === 'end' && (
                            <ul className="space-y-1.5 text-foreground/90 leading-relaxed list-disc pl-4">
                                <li>
                                    <strong>Endkapital {formatCHF(finalRow.capital)}:</strong> Erwarteter Depotwert nach {years} {years === 1 ? 'Jahr' : 'Jahren'} bei{' '}
                                    <strong>{priceAppreciation} %</strong> Kursgewinn
                                    {isEffectivelyAccumulating
                                        ? ' (ohne Dividenden-Ausschüttung).'
                                        : <> und <strong>{dividendYield} %</strong> Dividende ({reinvest ? 'wieder angelegt' : 'bar aufs Konto ausgezahlt'}).</>}
                                    {!reinvest && simulation.cumulativeDivPaid > 0 && (
                                        <> Inkl. <strong className="font-mono text-emerald-600 dark:text-emerald-400">+{formatCHF(simulation.cumulativeDivPaid)}</strong> ausgezahlter Konto-Dividenden ergibt das gesamt <strong className="font-mono">{formatCHF(finalRow.capital + simulation.cumulativeDivPaid)}</strong>.</>
                                    )}
                                </li>
                                <li>
                                    <strong>{activeGrowthShortLabel} · Faktor × {factorVal.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}:</strong> Endkapital geteilt durch alle Einzahlungen –{' '}
                                    <span className="font-mono">{formatCHF(finalRow.capital)} ÷ {formatCHF(finalRow.invested)} = × {factorVal.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}</span>
                                    . Zeigt, mit welchem Faktor sich dein eingesetztes Geld vermehrt.
                                </li>
                                <li>
                                    <strong>Eingezahlt {formatCHF(finalRow.invested)}:</strong> Startkapital{' '}
                                    <span className="font-mono">{formatCHF(Math.max(0, baseInvestedWithoutSavings - (dipEnabled && dipAmount > 0 ? Math.round(dipAmount) : 0)))}</span>
                                    {dipEnabled && dipAmount > 0 && (
                                        <> plus Einmal-Zukauf <span className="font-mono">{formatCHF(Math.round(dipAmount))}</span></>
                                    )}
                                    {hasSavings
                                        ? <> plus Sparrate <span className="font-mono">{formatCHF(simulation.totalSavingsContrib)}</span> über {years === 1 ? '1 Jahr' : `${years} Jahre`}.</>
                                        : ' ohne zusätzliche Sparrate.'}
                                </li>
                                {hasSavings && (
                                    <li>
                                        <strong>Links vs. Rechts:</strong> Links steht dein Ergebnis <strong>ohne Sparrate</strong> ({formatCHF(simulation.endCapitalWithoutSavings)}),
                                        rechts in Grün <strong>mit Sparrate</strong> ({formatCHF(finalRow.capital)}) – das sind{' '}
                                        <strong className="text-emerald-600 dark:text-emerald-400">{formatSignedCHF(simulation.savingsEndDiff)}</strong> mehr Endkapital
                                        ({formatCHF(simulation.totalSavingsContrib)} eigene Einzahlung + {formatSignedCHF(simulation.savingsCompoundBonus)} Extra-Zinseszins).
                                    </li>
                                )}
                            </ul>
                        )}

                        {openInfoCard === 'gain' && (
                            <ul className="space-y-1.5 text-foreground/90 leading-relaxed list-disc pl-4">
                                <li>
                                    <strong>Gewinn {formatSignedCHF(finalRow.totalGain)}:</strong> Reiner Depot-Gewinn ab heute (
                                    <span className="font-mono">{formatCHF(finalRow.capital)} − {formatCHF(finalRow.invested)}</span>
                                    ).{' '}
                                    {reinvest
                                        ? <><strong>Wichtig:</strong> Kursgewinn und Reinvest sind darin <strong>bereits zusammen enthalten</strong> – sie werden nicht noch einmal dazugerechnet!</>
                                        : <>Im Modus <strong>Auszahlen</strong> wächst das Depot nur durch Kursgewinn und Sparrate – deine Dividenden werden separat im Feld <strong>Dividende</strong> ausgewiesen und nicht ins Depot hochgerechnet.</>}
                                </li>
                                <li>
                                    <strong>Rendite {returnPctVal >= 0 ? '+' : ''}{returnPctVal.toFixed(1)} %:</strong> Gewinn bezogen auf dein eingesetztes Kapital (
                                    <span className="font-mono">{formatSignedCHF(finalRow.totalGain)} ÷ {formatCHF(finalRow.invested)}</span>
                                    ). Mit laufender Sparrate ist dieser Prozentsatz etwas tiefer als ohne Sparrate, weil spätere Einzahlungen kürzer angelegt sind.
                                </li>
                                <li>
                                    <strong>Aufteilung:</strong> Reines Kurswachstum{' '}
                                    <strong className="font-mono text-emerald-600 dark:text-emerald-400">{formatSignedCHF(finalRow.priceGainPart)}</strong>
                                    {reinvest && !isEffectivelyAccumulating && dividendYield > 0 && (
                                        <> plus Dividenden-Reinvest{' '}
                                        <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                                            +{formatCHF(finalRow.divGainPart)}
                                        </strong>
                                        {` = exakt ${formatSignedCHF(finalRow.totalGain)}.`}</>
                                    )}
                                    {!reinvest && !isEffectivelyAccumulating && dividendYield > 0 && (
                                        <> (zusätzliche Bar-Dividenden aufs Konto: <strong className="font-mono text-amber-600 dark:text-amber-400">+{formatCHF(simulation.cumulativeDivPaid)}</strong> in {years} J).</>
                                    )}
                                </li>
                                {hasSavings && (
                                    <li>
                                        <strong>Links vs. Rechts:</strong> Links dein Gewinn <strong>ohne Sparrate</strong> ({formatSignedCHF(simulation.gainWithoutSavings)}),
                                        rechts <strong>mit Sparrate</strong> ({formatSignedCHF(finalRow.totalGain)}) – der Unterschied{' '}
                                        <strong className="text-emerald-600 dark:text-emerald-400">{formatSignedCHF(simulation.savingsCompoundBonus)}</strong> ist reiner Zusatz-Zinseszins durch deine Sparrate.
                                    </li>
                                )}
                            </ul>
                        )}

                        {openInfoCard === 'growth' && (
                            <ul className="space-y-1.5 text-foreground/90 leading-relaxed list-disc pl-4">
                                <li>
                                    <strong>Zuwachs im {years}. Jahr ({formatSignedCHF(finalRow.yearlyGrowth)}):</strong> Der reine Anlagegewinn <strong>nur im {years}. Jahr</strong>{' '}
                                    (ohne neue Sparraten-Einzahlungen). Bei 1 Jahr Laufzeit identisch mit dem Gesamtgewinn.
                                </li>
                                <li>
                                    <strong>{yieldOnInvestedPct.toFixed(1)} % / Einz.:</strong> Dieser Jahreszuwachs bezogen auf dein gesamtes eingezahltes Kapital (
                                    <span className="font-mono">{formatCHF(finalRow.yearlyGrowth)} ÷ {formatCHF(finalRow.invested)} = {yieldOnInvestedPct.toFixed(1)} %</span>
                                    ). Über viele Jahre steigt diese Zahl stark an (Schneeball-Effekt).
                                </li>
                                <li>
                                    <strong>im {years}. Jahr · {formatCHF(finalRow.yearlyGrowth / 12)} / Mt.:</strong> Durchschnittlicher monatlicher Vermögenszuwachs im {years}. Jahr (
                                    <span className="font-mono">{formatCHF(finalRow.yearlyGrowth)} ÷ 12</span>).
                                </li>
                            </ul>
                        )}

                        {openInfoCard === 'div' && (
                            isEffectivelyAccumulating ? (
                                <ul className="space-y-1.5 text-foreground/90 leading-relaxed list-disc pl-4">
                                    <li>
                                        <strong>{activeSource?.isAccumulating ? 'Thesaurierend' : 'Keine Dividende'}:</strong> Es werden keine Dividenden aufs Konto ausgeschüttet – der gesamte Ertrag entsteht über den Kursgewinn.
                                    </li>
                                </ul>
                            ) : (
                                <ul className="space-y-1.5 text-foreground/90 leading-relaxed list-disc pl-4">
                                    {reinvest ? (
                                        <li>
                                            <strong>Gesamt-Reinvest in {years === 1 ? '1 Jahr' : `${years} Jahren`} ({formatCHF(simulation.reinvestAdvantage)}):</strong>{' '}
                                            Gesamter Mehrwert durch wieder angelegte Dividenden über alle {years === 1 ? '12 Monate' : `${years} Jahre`} – bestehend aus{' '}
                                            <span className="font-mono">{formatCHF(simulation.cumulativeDivReinvested)}</span> wieder angelegten Dividenden plus{' '}
                                            <span className="font-mono">{formatCHF(reinvestExtraPriceGain)}</span> Kursgewinn auf diese nachgekauften Anteile.
                                        </li>
                                    ) : (
                                        <li>
                                            <strong>Gesamt-Dividende in {years === 1 ? '1 Jahr' : `${years} Jahren`} ({formatCHF(simulation.cumulativeDivPaid)}):</strong>{' '}
                                            Aufsummierte Bar-Dividenden, die über {years === 1 ? '1 Jahr' : `alle ${years} Jahre`} direkt auf dein Konto ausgezahlt werden (ohne automatisches Reinvestieren).
                                        </li>
                                    )}
                                    <li>
                                        <strong>im {years}. Jahr · {formatCHF(finalRow.annualDividend)} / J ({formatCHF(finalRow.annualDividend / 12)} / Mt.):</strong>{' '}
                                        Erwarteter Dividenden-Ertrag <strong>nur im {years}. Jahr</strong> bei <strong>{dividendYield} %</strong> Rendite auf das im Jahresverlauf wachsende Depotkapital.
                                    </li>
                                    <li>
                                        <strong>Dividendenrendite im {years}. Jahr ({divYoCVal.toFixed(1)} %):</strong> Deine Jahresdividende im {years}. Jahr bezogen auf dein eingesetztes Kapital (
                                        <span className="font-mono">{formatCHF(finalRow.annualDividend)} ÷ {formatCHF(finalRow.invested)} = {divYoCVal.toFixed(1)} %</span>).
                                    </li>
                                </ul>
                            )
                        )}
                    </div>
                );
            })()}

            {/* 1. Collapsible Year-by-Year Milestone Table (now above Chart) */}
            <div className="rounded-xl border border-slate-300/80 dark:border-slate-600/60 overflow-hidden bg-background/40">
                <div className="px-3 py-2 bg-muted/35 dark:bg-slate-900/50 border-b border-border/70 flex items-center justify-between gap-2 flex-wrap">
                    <button
                        type="button"
                        onClick={() => setShowTable(v => !v)}
                        className="inline-flex items-center gap-2 text-xs font-bold text-foreground cursor-pointer hover:text-primary transition-colors"
                    >
                        <Table2 className="size-3.5 text-primary shrink-0" />
                        <span>
                            Jahresübersicht · {showAllYears || years <= 10 ? 'Alle Jahre' : 'Meilensteine'}
                        </span>
                    </button>
                    <div className="flex items-center gap-1.5 flex-wrap">
                        {showTable && years > 10 && (
                            <button
                                type="button"
                                onClick={() => setShowAllYears(v => !v)}
                                className="h-7 px-2.5 py-0 rounded-lg border border-slate-300 dark:border-slate-600/75 bg-white hover:bg-slate-50 dark:bg-slate-900/80 dark:hover:bg-slate-800 text-xs font-semibold text-foreground inline-flex items-center justify-center leading-none transition-colors cursor-pointer"
                            >
                                {showAllYears ? 'Nur Meilensteine' : `Alle ${years} Jahre zeigen`}
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => setShowTable(v => !v)}
                            className="h-7 px-2.5 py-0 rounded-lg border border-slate-300 dark:border-slate-600/75 bg-white hover:bg-slate-50 dark:bg-slate-900/80 dark:hover:bg-slate-800 text-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-none transition-colors cursor-pointer"
                        >
                            <span>{showTable ? 'Einklappen' : 'Anzeigen'}</span>
                            {showTable ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                        </button>
                    </div>
                </div>
                {showTable && (
                    <div className="overflow-x-auto max-h-[320px] overflow-y-auto">
                        <table className="w-full text-xs">
                            <thead className="bg-muted/30 text-foreground/90 sticky top-0 z-10 border-b border-border/70">
                                <tr>
                                    <th className="py-2 px-3 text-left font-bold whitespace-nowrap">Jahr</th>
                                    <th className="py-2 px-3 text-right font-bold whitespace-nowrap">
                                        {existingProfitChf !== null && existingProfitChf > 0 ? 'Einsatz & Sparrate' : 'Eingezahlt'}
                                    </th>
                                    <th className="py-2 px-3 text-right font-bold whitespace-nowrap">Jahreszuwachs</th>
                                    <th className="py-2 px-3 text-right font-bold whitespace-nowrap">Rendite p.a.</th>
                                    <th className="py-2 px-3 text-right font-bold whitespace-nowrap">Gewinn ab heute</th>
                                    {hasPriorPositionDiff && (
                                        <>
                                            <th className="py-2 px-3 text-right font-bold whitespace-nowrap">Gesamtgewinn</th>
                                            <th className="py-2 px-3 text-right font-bold whitespace-nowrap">Gesamt %</th>
                                        </>
                                    )}
                                    {!isEffectivelyAccumulating && (
                                        <th className="py-2 px-3 text-right font-bold whitespace-nowrap">Dividende / J</th>
                                    )}
                                    {activeSource?.currentPriceNative && activeSource.currency && (
                                        <th className="py-2 px-3 text-right font-bold whitespace-nowrap">Kurs {activeSource.symbol}</th>
                                    )}
                                    <th className="py-2 px-3 text-right font-bold whitespace-nowrap">Endkapital</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border/50 tabular-nums font-mono">
                                {visibleTableRows.map(row => {
                                    const isTodayRow = row.yearIndex === 0;
                                    const yearlyPct = !isTodayRow && row.invested > 0
                                        ? (row.yearlyGrowth / row.invested) * 100
                                        : null;
                                    const totalSinceBase = row.chartBaseInvested > 0 && row.totalGainSincePurchase !== null
                                        ? (row.totalGainSincePurchase / row.chartBaseInvested) * 100
                                        : null;
                                    const renderAlignedChf = (v: number) => (
                                        <span className="inline-flex items-baseline justify-between gap-1.5 min-w-[11.5ch]">
                                            <span>{v < 0 ? '-CHF' : 'CHF'}</span>
                                            <span className="text-right">{formatNumber(Math.abs(v), 0)}</span>
                                        </span>
                                    );
                                    return (
                                        <tr
                                            key={row.yearIndex}
                                            className={cn(
                                                "transition-colors",
                                                isTodayRow ? "bg-teal-500/10 hover:bg-teal-500/15" : "hover:bg-muted/30"
                                            )}
                                        >
                                            <td className="py-2 px-3 font-sans font-bold text-foreground whitespace-nowrap">
                                                {isTodayRow ? 'Heute' : `Jahr ${row.yearIndex}`}
                                            </td>
                                            <td className="py-2 px-3 text-right text-foreground/85 whitespace-nowrap">
                                                {renderAlignedChf(row.chartBaseInvested)}
                                            </td>
                                            <td className="py-2 px-3 text-right font-semibold text-purple-600 dark:text-purple-400 whitespace-nowrap">
                                                {isTodayRow ? (
                                                    <span className="text-muted-foreground font-normal">–</span>
                                                ) : (
                                                    renderAlignedChf(row.yearlyGrowth)
                                                )}
                                            </td>
                                            <td className="py-2 px-3 text-right font-medium text-purple-500 dark:text-purple-300 whitespace-nowrap">
                                                {yearlyPct !== null ? `${yearlyPct.toFixed(1)} %` : (
                                                    <span className="text-muted-foreground font-normal">–</span>
                                                )}
                                            </td>
                                            <td className={cn(
                                                "py-2 px-3 text-right font-bold whitespace-nowrap",
                                                isTodayRow
                                                    ? "text-muted-foreground font-normal"
                                                    : row.totalGain >= 0
                                                        ? "text-emerald-600 dark:text-emerald-400"
                                                        : "text-rose-500"
                                            )}>
                                                {isTodayRow ? '–' : renderAlignedChf(row.totalGain)}
                                            </td>
                                            {hasPriorPositionDiff && (
                                                <>
                                                    <td className={cn(
                                                        "py-2 px-3 text-right font-bold whitespace-nowrap",
                                                        (row.totalGainSincePurchase ?? 0) >= 0 ? "text-teal-600 dark:text-teal-400" : "text-rose-500"
                                                    )}>
                                                        {row.totalGainSincePurchase !== null ? renderAlignedChf(row.totalGainSincePurchase) : '–'}
                                                    </td>
                                                    <td className={cn(
                                                        "py-2 px-3 text-right font-medium whitespace-nowrap",
                                                        (totalSinceBase ?? 0) >= 0 ? "text-teal-600/90 dark:text-teal-300" : "text-rose-500"
                                                    )}>
                                                        {totalSinceBase !== null ? `${totalSinceBase.toFixed(1)} %` : '–'}
                                                    </td>
                                                </>
                                            )}
                                            {!isEffectivelyAccumulating && (
                                                <td className="py-2 px-3 text-right font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                                                    {renderAlignedChf(row.annualDividend)}
                                                </td>
                                            )}
                                            {activeSource?.currentPriceNative && activeSource.currency && (
                                                <td className="py-2 px-3 text-right text-foreground/85 whitespace-nowrap">
                                                    {row.projectedSharePriceNative !== null
                                                        ? `${formatNumber(row.projectedSharePriceNative, 2)} ${activeSource.currency}`
                                                        : '–'}
                                                </td>
                                            )}
                                            <td className="py-2 px-3 text-right font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                                {renderAlignedChf(row.capital)}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* 2. Collapsible Stacked Compounding Chart (now below Table) */}
            <div className="rounded-xl border border-slate-300/80 dark:border-slate-600/60 overflow-hidden bg-background/40">
                <div className="px-3 py-2 bg-muted/35 dark:bg-slate-900/50 border-b border-border/70 flex items-center justify-between gap-2 flex-wrap text-xs">
                    <div className="flex items-center gap-4 flex-wrap text-foreground/90">
                        <button
                            type="button"
                            onClick={() => setShowChart(v => !v)}
                            className="inline-flex items-center gap-2 font-bold text-foreground cursor-pointer hover:text-primary transition-colors"
                        >
                            <TrendingUp className="size-3.5 text-primary shrink-0" />
                            <span>Verlaufs-Chart</span>
                        </button>
                        <span className="inline-flex items-center gap-1.5">
                            <span className="size-2.5 rounded-sm bg-slate-500/80" />
                            <span>{existingProfitChf !== null && existingProfitChf > 0 ? 'Einsatz & Sparrate' : 'Eingezahlt'}</span>
                        </span>
                        {existingProfitChf !== null && existingProfitChf > 0 && (
                            <span className="inline-flex items-center gap-1.5">
                                <span className="size-2.5 rounded-sm bg-teal-500" />
                                <span>Bisheriger Gewinn</span>
                            </span>
                        )}
                        <span className="inline-flex items-center gap-1.5">
                            <span className="size-2.5 rounded-sm bg-blue-500" />
                            <span>{existingProfitChf !== null && existingProfitChf > 0 ? 'Kursgewinn ab heute' : 'Kursgewinn & Zinseszins'}</span>
                        </span>
                        {reinvest && dividendYield > 0 && (
                            <>
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="size-2.5 rounded-sm bg-emerald-500" />
                                    <span>Dividenden-Reinvest</span>
                                </span>
                                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                                    <span className="w-4 h-0.5 border-t-2 border-dashed border-amber-400" />
                                    <span>Ohne Reinvest</span>
                                </span>
                            </>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={() => setShowChart(v => !v)}
                        className="h-7 px-2.5 py-0 rounded-lg border border-slate-300 dark:border-slate-600/75 bg-white hover:bg-slate-50 dark:bg-slate-900/80 dark:hover:bg-slate-800 text-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-none transition-colors cursor-pointer"
                    >
                        <span>{showChart ? 'Einklappen' : 'Anzeigen'}</span>
                        {showChart ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                    </button>
                </div>

                {showChart && (
                    <div className="p-3 pt-2">
                        <div className="h-[300px] w-full min-h-[300px] min-w-0">
                            {hasMounted && (
                                <ResponsiveContainer width="100%" height="100%" debounce={100} minWidth={1} minHeight={1}>
                                    <ComposedChart data={simulation.rows} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
                                        <defs>
                                            <linearGradient id="compoundInvested" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="5%" stopColor="#64748b" stopOpacity={0.45} />
                                                <stop offset="95%" stopColor="#64748b" stopOpacity={0.12} />
                                            </linearGradient>
                                            <linearGradient id="compoundExistingGain" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="5%" stopColor="#14b8a6" stopOpacity={0.48} />
                                                <stop offset="95%" stopColor="#14b8a6" stopOpacity={0.16} />
                                            </linearGradient>
                                            <linearGradient id="compoundPriceGain" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.55} />
                                                <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.15} />
                                            </linearGradient>
                                            <linearGradient id="compoundDivGain" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="5%" stopColor="#10b981" stopOpacity={0.6} />
                                                <stop offset="95%" stopColor="#10b981" stopOpacity={0.15} />
                                            </linearGradient>
                                        </defs>
                                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                                        <XAxis
                                            dataKey="yearLabel"
                                            stroke="hsl(var(--muted-foreground))"
                                            fontSize={12}
                                            tickLine={false}
                                            axisLine={false}
                                        />
                                        <YAxis
                                            stroke="hsl(var(--muted-foreground))"
                                            fontSize={12}
                                            tickLine={false}
                                            axisLine={false}
                                            width={58}
                                            tickFormatter={(val: number) =>
                                                val >= 1_000_000
                                                    ? `${(val / 1_000_000).toFixed(1)}M`
                                                    : `${Math.round(val / 1000)}k`
                                            }
                                        />
                                        <Tooltip
                                            content={({ active, payload }) => {
                                                if (!active || !payload || !payload.length) return null;
                                                const row = payload[0].payload as typeof simulation.rows[number];
                                                const gainPct = row.invested > 0 ? (row.totalGain / row.invested) * 100 : 0;
                                                const yearlyPct = row.yearIndex > 0 && row.invested > 0 ? (row.yearlyGrowth / row.invested) * 100 : null;
                                                const hasPrior = existingProfitChf !== null && Math.abs(existingProfitChf) >= 1 && row.totalGainSincePurchase !== null;
                                                const totalSincePct = hasPrior && row.chartBaseInvested > 0 && row.totalGainSincePurchase !== null
                                                    ? (row.totalGainSincePurchase / row.chartBaseInvested) * 100
                                                    : null;
                                                const renderChfCols = (val: number, colorClass: string) => (
                                                    <>
                                                        <span className={cn("font-mono font-bold text-right whitespace-nowrap pl-2", colorClass)}>
                                                            {val < 0 ? '-CHF' : 'CHF'}
                                                        </span>
                                                        <span className={cn("font-mono font-bold text-right whitespace-nowrap", colorClass)}>
                                                            {formatNumber(Math.abs(val), 0)}
                                                        </span>
                                                    </>
                                                );
                                                return (
                                                    <div className="rounded-xl border border-border bg-card/95 backdrop-blur-sm px-3 py-2.5 shadow-xl text-xs min-w-[265px] tabular-nums">
                                                        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-baseline gap-x-1.5 gap-y-1">
                                                            {/* Header row */}
                                                            <span className="col-span-2 font-bold text-foreground whitespace-nowrap pb-1 border-b border-border/60">
                                                                {row.yearIndex === 0 ? 'Heute' : `Nach ${row.yearIndex === 1 ? '1 Jahr' : `${row.yearIndex} Jahren`}`}
                                                            </span>
                                                            <span className="font-mono font-bold text-blue-600 dark:text-blue-400 text-right whitespace-nowrap pl-2 pb-1 border-b border-border/60">
                                                                CHF
                                                            </span>
                                                            <span className="font-mono font-bold text-blue-600 dark:text-blue-400 text-right whitespace-nowrap pb-1 border-b border-border/60">
                                                                {formatNumber(row.capital, 0)}
                                                            </span>

                                                            {/* Einsatz & Sparrate */}
                                                            <span className="text-muted-foreground whitespace-nowrap pr-2">
                                                                {hasPrior && existingProfitChf! > 0 ? 'Einsatz & Sparrate' : 'Eingezahlt'}
                                                            </span>
                                                            <span />
                                                            {renderChfCols(row.chartBaseInvested, 'text-foreground font-semibold')}

                                                            {/* Bisheriger Gewinn */}
                                                            {hasPrior && (
                                                                <>
                                                                    <span className="text-muted-foreground whitespace-nowrap pr-2">Bisheriger Gewinn</span>
                                                                    <span className={cn(
                                                                        "font-mono text-right whitespace-nowrap",
                                                                        existingProfitChf! >= 0 ? "text-teal-600/85 dark:text-teal-400/85" : "text-rose-500"
                                                                    )}>
                                                                        {existingProfitPct !== null ? `${existingProfitPct.toFixed(1)} %` : ''}
                                                                    </span>
                                                                    {renderChfCols(existingProfitChf!, existingProfitChf! >= 0 ? 'text-teal-600 dark:text-teal-400 font-semibold' : 'text-rose-500 font-semibold')}
                                                                </>
                                                            )}

                                                            {/* Gewinn ab heute */}
                                                            <span className="text-muted-foreground whitespace-nowrap pr-2">Gewinn ab heute</span>
                                                            <span className={cn(
                                                                "font-mono text-right whitespace-nowrap",
                                                                row.totalGain >= 0 ? "text-emerald-600/90 dark:text-emerald-400/90" : "text-rose-500"
                                                            )}>
                                                                {gainPct.toFixed(1)} %
                                                            </span>
                                                            {renderChfCols(row.totalGain, row.totalGain >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500')}

                                                            {/* Gesamtgewinn */}
                                                            {hasPrior && row.totalGainSincePurchase !== null && (
                                                                <>
                                                                    <span className="font-semibold text-foreground whitespace-nowrap pr-2 pt-1 border-t border-border/50">
                                                                        Gesamtgewinn
                                                                    </span>
                                                                    <span className={cn(
                                                                        "font-mono text-right whitespace-nowrap pt-1 border-t border-border/50",
                                                                        row.totalGainSincePurchase >= 0 ? "text-emerald-600/90 dark:text-emerald-400/90" : "text-rose-500"
                                                                    )}>
                                                                        {totalSincePct !== null ? `${totalSincePct.toFixed(1)} %` : ''}
                                                                    </span>
                                                                    <span className={cn(
                                                                        "font-mono font-bold text-right whitespace-nowrap pl-2 pt-1 border-t border-border/50",
                                                                        row.totalGainSincePurchase >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"
                                                                    )}>
                                                                        {row.totalGainSincePurchase < 0 ? '-CHF' : 'CHF'}
                                                                    </span>
                                                                    <span className={cn(
                                                                        "font-mono font-bold text-right whitespace-nowrap pt-1 border-t border-border/50",
                                                                        row.totalGainSincePurchase >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"
                                                                    )}>
                                                                        {formatNumber(Math.abs(row.totalGainSincePurchase), 0)}
                                                                    </span>
                                                                </>
                                                            )}

                                                            {/* Zuwachs im X. Jahr */}
                                                            {row.yearIndex > 0 && (
                                                                <>
                                                                    <span className="text-muted-foreground whitespace-nowrap pr-2">
                                                                        Zuwachs im {row.yearIndex}. Jahr
                                                                    </span>
                                                                    <span className="font-mono text-right text-purple-600/85 dark:text-purple-400/85 whitespace-nowrap">
                                                                        {yearlyPct !== null ? `${yearlyPct.toFixed(1)} %` : ''}
                                                                    </span>
                                                                    {renderChfCols(row.yearlyGrowth, 'text-purple-600 dark:text-purple-400 font-semibold')}
                                                                </>
                                                            )}

                                                            {/* Dividende im X. Jahr */}
                                                            {!isEffectivelyAccumulating && (
                                                                <>
                                                                    <span className="text-muted-foreground whitespace-nowrap pr-2">
                                                                        Dividende im {row.yearIndex || 1}. Jahr
                                                                    </span>
                                                                    <span />
                                                                    {renderChfCols(row.annualDividend, 'text-amber-600 dark:text-amber-400 font-semibold')}
                                                                </>
                                                            )}

                                                            {/* Kurs */}
                                                            {row.projectedSharePriceNative !== null && activeSource?.currency && (
                                                                <>
                                                                    <span className="col-span-2 text-muted-foreground whitespace-nowrap pr-2 pt-1 border-t border-border/60">
                                                                        Kurs {activeSource.symbol}
                                                                    </span>
                                                                    <span className="col-span-2 font-mono font-semibold text-foreground text-right whitespace-nowrap pt-1 border-t border-border/60">
                                                                        ~{formatNumber(row.projectedSharePriceNative, 2)} {activeSource.currency}
                                                                    </span>
                                                                </>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            }}
                                        />
                                        <Area
                                            type="monotone"
                                            dataKey="chartBaseInvested"
                                            stackId="total"
                                            stroke="#64748b"
                                            strokeWidth={1.5}
                                            fill="url(#compoundInvested)"
                                            isAnimationActive={false}
                                        />
                                        {existingProfitChf !== null && existingProfitChf > 0 && (
                                            <Area
                                                type="monotone"
                                                dataKey="chartExistingGain"
                                                stackId="total"
                                                stroke="#14b8a6"
                                                strokeWidth={1.5}
                                                fill="url(#compoundExistingGain)"
                                                isAnimationActive={false}
                                            />
                                        )}
                                        <Area
                                            type="monotone"
                                            dataKey="priceGainPart"
                                            stackId="total"
                                            stroke="#3b82f6"
                                            strokeWidth={2}
                                            fill="url(#compoundPriceGain)"
                                            isAnimationActive={false}
                                        />
                                        {reinvest && dividendYield > 0 && (
                                            <Area
                                                type="monotone"
                                                dataKey="divGainPart"
                                                stackId="total"
                                                stroke="#10b981"
                                                strokeWidth={2}
                                                fill="url(#compoundDivGain)"
                                                isAnimationActive={false}
                                            />
                                        )}
                                        {reinvest && dividendYield > 0 && (
                                            <Line
                                                type="monotone"
                                                dataKey="noReinvestTotal"
                                                stroke="#f59e0b"
                                                strokeWidth={1.75}
                                                strokeDasharray="4 4"
                                                dot={false}
                                                isAnimationActive={false}
                                            />
                                        )}
                                    </ComposedChart>
                                </ResponsiveContainer>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
