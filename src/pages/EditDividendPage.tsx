import { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Trash2, Search, Pencil, Check, Calculator, ShieldCheck, Sparkles, Sliders, Save, AlertTriangle, Calendar, RefreshCw, ExternalLink } from 'lucide-react';
import { usePortfolio } from '../context/PortfolioContext';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import type { Stock, Currency } from '../types';
import { useCurrencyFormatter, convertToCHF } from '../utils/currency';
import { getWithholdingTaxRate, detectStockCountry, COUNTRY_TAX_RATES } from '../utils/tax';
import { fetchStockHistory, fetchStockQuote, fetchSmartDividendSchedule, resolveKnownIsin, type DividendSlotSource, type SmartDividendHistoryItem } from '../services/yahoo-finance';
import { getDivvyDiaryApiKey } from '../services/divvydiary';
import { cn } from '../utils';
import { computeSmartAutoParams, applyRiskModeParams, calculateDcfFairValue } from '../utils/fairValue';
import { translateSector } from '../utils/sectorTranslation';

// Helper to get annual factor
const getFrequencyFactor = (freq: string) => {
    switch (freq) {
        case 'monthly': return 12;
        case 'quarterly': return 4;
        case 'semi-annually': return 2;
        case 'annually': return 1;
        default: return 1;
    }
};

// Helper to fix corrupted date years (e.g., 0002 instead of 2026)
const sanitizeDateYear = (dateStr: string, referenceDate?: string): string => {
    if (!dateStr || dateStr.length < 4) return dateStr;

    // Parse year from YYYY-MM-DD format (first 4 chars)
    const year = parseInt(dateStr.substring(0, 4), 10);

    // Check if year is clearly wrong (< 1900 or > 2100)
    if (isNaN(year) || year < 1900 || year > 2100) {
        // Try to use reference date's year
        if (referenceDate && referenceDate.length >= 4) {
            const refYear = parseInt(referenceDate.substring(0, 4), 10);
            if (!isNaN(refYear) && refYear >= 1900 && refYear <= 2100) {
                return refYear.toString() + dateStr.substring(4);
            }
        }
        // Fallback: Use current year
        const thisYear = new Date().getFullYear();
        return thisYear.toString() + dateStr.substring(4);
    }

    return dateStr;
};

export function EditDividendPage() {
    const { stockId } = useParams();
    const [searchParams] = useSearchParams();
    const location = useLocation();
    const navigate = useNavigate();
    const prefillStock = (location.state as any)?.prefillStock as Partial<Stock> | undefined;
    const { stocks, positions, orderBook, updateStockDividend, updateStockPrice, updateStock, addStock } = usePortfolio();
    const { rates, formatCurrency } = useCurrencyFormatter();

    // Scroll directly to target section if requested via query or hash
    useEffect(() => {
        const section = searchParams.get('section') || (window.location.hash ? window.location.hash.replace('#', '') : null);
        if (section) {
            const timer = setTimeout(() => {
                const el = document.getElementById(`section-${section}`) || document.getElementById(section);
                if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            }, 300);
            return () => clearTimeout(timer);
        }
    }, [searchParams]);

    const [selectedStockId, setSelectedStockId] = useState(''); // Local state for selection
    const [stockNameOverride, setStockNameOverride] = useState<string | undefined>(undefined);

    const [symbol, setSymbol] = useState(''); // NEW: Allow editing symbol
    const [isin, setIsin] = useState(''); // NEW: Allow editing ISIN
    const [sector, setSector] = useState(''); // NEW: Allow editing Sector
    const [domain, setDomain] = useState(''); // NEW: For logo generation
    const [price, setPrice] = useState('');
    const [targetPrice, setTargetPrice] = useState('');
    const [sellLimit, setSellLimit] = useState('');
    const [fairValue, setFairValue] = useState('');
    const [amount, setAmount] = useState('');
    const [yieldPercent, setYieldPercent] = useState('');
    const [currency, setCurrency] = useState<Currency>('CHF');
    const [logoUrl, setLogoUrl] = useState('');
    const [exDate, setExDate] = useState('');
    const [payDate, setPayDate] = useState('');
    const [frequency, setFrequency] = useState<'none' | 'quarterly' | 'semi-annually' | 'annually' | 'monthly'>('quarterly');
    const [withholdingTaxRate, setWithholdingTaxRate] = useState<string>('');

    const [quarterlyDates, setQuarterlyDates] = useState<{ exDate: string; payDate: string; }[]>([
        { exDate: '', payDate: '' },
        { exDate: '', payDate: '' },
        { exDate: '', payDate: '' },
        { exDate: '', payDate: '' }
    ]);
    const [fvModeTick, setFvModeTick] = useState(0);
    const [isSavedFeedback, setIsSavedFeedback] = useState(false);
    const [isDirty, setIsDirty] = useState(false);
    const [showUnsavedModal, setShowUnsavedModal] = useState(false);
    const [isFetchingSchedule, setIsFetchingSchedule] = useState(false);
    const [scheduleFeedback, setScheduleFeedback] = useState<{
        type: 'success' | 'warning';
        provider?: 'divvydiary' | 'yahoo';
        message: string;
        detail?: string;
        hint?: string;
        recentHistory?: SmartDividendHistoryItem[];
        historyCurrency?: string | null;
        hasSpecialDividendHint?: boolean;
    } | null>(null);
    const [slotSources, setSlotSources] = useState<Record<number, DividendSlotSource>>({});
    const [slotExtraPayDates, setSlotExtraPayDates] = useState<Record<number, string[]>>({});

    // Derived state
    const rawId = decodeURIComponent((stockId || selectedStockId || '').trim());
    const stock = stocks.find(s =>
        s.id.trim() === rawId ||
        s.id.toLowerCase() === rawId.toLowerCase() ||
        s.symbol.toLowerCase() === rawId.toLowerCase() ||
        s.isin?.toLowerCase() === rawId.toLowerCase()
    ) || (() => {
        const foundPos = positions.find(p => p.id === rawId || p.stockId === rawId);
        return foundPos ? stocks.find(s => s.id === foundPos.stockId) : undefined;
    })();

    const matchingOrderFallback = !stock && rawId
        ? (orderBook || []).find(o =>
            o.stockId === rawId ||
            `order_${o.id}` === rawId ||
            o.stockSymbol?.toLowerCase() === rawId.toLowerCase() ||
            o.stockIsin?.toLowerCase() === rawId.toLowerCase()
        )
        : undefined;

    const currentStockId = stock?.id || rawId;

    const inputRef = useRef<HTMLTextAreaElement>(null);

    // Auto-resize stock name textarea
    useEffect(() => {
        if (inputRef.current) {
            inputRef.current.style.height = '0px';
            const scrollHeight = inputRef.current.scrollHeight;
            inputRef.current.style.height = `${Math.max(32, scrollHeight)}px`;
            inputRef.current.style.overflow = 'hidden';
        }
    }, [stockNameOverride, stock?.name]);

    // Auto-resize stock name textarea
    useEffect(() => {
        if (inputRef.current) {
            inputRef.current.style.height = '0px';
            const scrollHeight = inputRef.current.scrollHeight;
            inputRef.current.style.height = `${Math.max(32, scrollHeight)}px`;
            inputRef.current.style.overflow = 'hidden';
        }
    }, [stockNameOverride, stock?.name]);

    const handleBack = () => {
        if (isDirty) {
            setShowUnsavedModal(true);
        } else {
            navigate(-1);
        }
    };


    // Pre-fill fields when stock ID changes
    useEffect(() => {
        if (stock) {
            setSymbol(stock.symbol || ''); // Pre-fill symbol
            const autoIsin = stock.isin || resolveKnownIsin(stock.symbol) || '';
            setIsin(autoIsin); // Pre-fill ISIN (with automatic lookup if missing)
            const existingSector = stock.sector ? translateSector(stock.sector) : '';
            setSector(existingSector); // Pre-fill Sector
            if (!existingSector && stock.symbol) {
                fetchStockQuote(stock.symbol).then(q => {
                    if (q && q.sector) {
                        const translated = translateSector(q.sector);
                        setSector(translated);
                        updateStock(stock.id, { sector: translated });
                    }
                }).catch(() => {});
            }
            setPrice(stock.currentPrice ? stock.currentPrice.toFixed(2) : '');
            setTargetPrice(stock.targetPrice ? stock.targetPrice.toFixed(2) : '');
            setSellLimit(stock.sellLimit ? stock.sellLimit.toFixed(2) : '');

            // Resolve Fair Value: from stock, from saved params map, or auto-calculated on the fly (matching StockDetail)
            let resolvedFv = stock.fairValue ? stock.fairValue.toFixed(2) : '';
            if (!resolvedFv) {
                const symKey = (stock.symbol || '').toUpperCase();
                let localParams: any = null;
                try {
                    const mapRaw = localStorage.getItem('fair_value_params_map');
                    if (mapRaw) localParams = JSON.parse(mapRaw)[symKey];
                } catch {}
                const activeP = (localParams && Number(localParams.eps) > 0) ? localParams : stock.fairValueParams;
                const effPrice = stock.currentPrice || 0;
                if (activeP && Number(activeP.eps) > 0) {
                    if (activeP.manualFairValue && Number(activeP.manualFairValue) > 0) {
                        resolvedFv = Number(activeP.manualFairValue).toFixed(2);
                    } else {
                        const dcf = calculateDcfFairValue(activeP, effPrice);
                        if (dcf.fairValue > 0) resolvedFv = dcf.fairValue.toFixed(2);
                    }
                } else if (effPrice > 0) {
                    const autoP = computeSmartAutoParams({ price: effPrice, dividendYield: stock.dividendYield }, null, stock, symKey, 'conservative', rates);
                    const dcf = calculateDcfFairValue(autoP, effPrice);
                    if (dcf.fairValue > 0) resolvedFv = dcf.fairValue.toFixed(2);
                }
            }
            setFairValue(resolvedFv);

            const hasAnyDividendData =
                Number(stock.dividendAmount || 0) > 0 ||
                Number(stock.dividendYield || 0) > 0 ||
                Boolean(stock.dividendExDate) ||
                Boolean(stock.dividendPayDate) ||
                Boolean(stock.dividendDates?.some(d => d.exDate || d.payDate));

            const am = Number(stock.dividendAmount || 0) > 0 ? stock.dividendAmount : undefined;
            const freq = !hasAnyDividendData ? 'none' : (stock.dividendFrequency || 'quarterly');
            setAmount(am !== undefined ? am.toString() : '');

            // Recalculate yield on mount to ensure it matches current price/amount
            const currentP = stock.currentPrice;
            if (freq === 'none') {
                setYieldPercent('');
            } else if (currentP && am) {
                const factor = getFrequencyFactor(freq);
                const calcYield = ((am * factor) / currentP) * 100;
                setYieldPercent(calcYield.toFixed(2));
            } else {
                setYieldPercent(stock.dividendYield && stock.dividendYield > 0 ? stock.dividendYield.toFixed(2) : '');
            }

            setCurrency(stock.dividendCurrency || stock.currency);
            setLogoUrl(stock.logoUrl || '');
            setExDate(stock.dividendExDate || '');
            setPayDate(stock.dividendPayDate || '');
            setFrequency(freq);
            setWithholdingTaxRate(stock.withholdingTaxRate !== undefined && stock.withholdingTaxRate !== null ? stock.withholdingTaxRate.toString() : '');

            if (stock.dividendDates && stock.dividendDates.length > 0) {
                // Sanitize dates when loading to fix corrupted years
                const dates = stock.dividendDates.map((d: any) => ({
                    exDate: sanitizeDateYear(d.exDate || ''),
                    payDate: sanitizeDateYear(d.payDate || '', d.exDate)
                }));
                while (dates.length < 4) dates.push({ exDate: '', payDate: '' });
                setQuarterlyDates(dates);
            } else if (stock.dividendExDate || stock.dividendPayDate) {
                setQuarterlyDates([
                    {
                        exDate: sanitizeDateYear(stock.dividendExDate || ''),
                        payDate: sanitizeDateYear(stock.dividendPayDate || '', stock.dividendExDate)
                    },
                    { exDate: '', payDate: '' },
                    { exDate: '', payDate: '' },
                    { exDate: '', payDate: '' }
                ]);
            } else {
                setQuarterlyDates(Array(4).fill({ exDate: '', payDate: '' }));
            }
            setIsDirty(false);
            setStockNameOverride(undefined);
            setScheduleFeedback(null);
            setSlotSources({});
            setSlotExtraPayDates({});
        } else if (matchingOrderFallback) {
            const sym = (matchingOrderFallback.stockSymbol || rawId || '').toUpperCase();
            setStockNameOverride(matchingOrderFallback.stockName || sym);
            setSymbol(sym);
            setIsin(matchingOrderFallback.stockIsin || resolveKnownIsin(sym) || '');
            const isLikelyEtfOrder = /\b(ETF|UCITS|MSCI|FTSE|NASDAQ|S&P|ALL-WORLD)\b/i.test(matchingOrderFallback.stockName || '') || /^(EQQQ|SXRV|CSNDX|VWCE|VWRA|VWRL|VHYL|SWDA|IWDA|VUSA|TDIV|FUSD|WINC)\b/i.test(sym);
            setSector(isLikelyEtfOrder ? 'ETF' : '');
            const orderPrice = matchingOrderFallback.limitPrice ? matchingOrderFallback.limitPrice.toFixed(2) : '';
            setPrice(orderPrice);
            if (matchingOrderFallback.mode === 'buy' && orderPrice) {
                setTargetPrice(orderPrice);
            } else if (matchingOrderFallback.mode === 'sell' && orderPrice) {
                setSellLimit(orderPrice);
            }
            const inferredCur = (matchingOrderFallback.currency as Currency)
                || (/\.(DE|PA|AS|MI|MC|BR|VI|F)$/.test(sym) ? 'EUR'
                    : sym.endsWith('.SW') ? 'CHF'
                    : sym.endsWith('.L') ? 'GBP'
                    : 'USD');
            setCurrency(inferredCur);
            const orderHasDiv = Boolean(matchingOrderFallback.grossYield && matchingOrderFallback.grossYield > 0);
            const orderFreq = orderHasDiv ? (matchingOrderFallback.dividendFrequency || 'quarterly') : 'none';
            setFrequency(orderFreq as any);
            if (orderHasDiv && matchingOrderFallback.grossYield) {
                setYieldPercent(matchingOrderFallback.grossYield.toFixed(2));
                if (matchingOrderFallback.limitPrice && matchingOrderFallback.limitPrice > 0) {
                    const factor = getFrequencyFactor(orderFreq);
                    const perPeriod = ((matchingOrderFallback.limitPrice * (matchingOrderFallback.grossYield / 100)) / factor);
                    setAmount(perPeriod.toFixed(2));
                }
            } else {
                setYieldPercent('');
                setAmount('');
            }
            setIsDirty(false);
            setScheduleFeedback(null);
            setSlotSources({});
            setSlotExtraPayDates({});
        } else if (!stock && (prefillStock || rawId)) {
            const sym = (prefillStock?.symbol || rawId || '').trim().toUpperCase();
            setSymbol(sym);
            setStockNameOverride(prefillStock?.name || sym);
            setIsin(prefillStock?.isin || resolveKnownIsin(sym) || '');
            setSector(prefillStock?.sector ? translateSector(prefillStock.sector) : '');
            setLogoUrl(prefillStock?.logoUrl || '');
            setPrice(prefillStock?.currentPrice && prefillStock.currentPrice > 0 ? prefillStock.currentPrice.toFixed(2) : '');
            const inferredCur = (prefillStock?.currency as Currency)
                || (/\.(DE|PA|AS|MI|MC|BR|VI|F)$/.test(sym) ? 'EUR'
                    : (sym.endsWith('.SW') || sym.endsWith('-CHF')) ? 'CHF'
                    : sym.endsWith('.L') ? 'GBP'
                    : 'USD');
            setCurrency(inferredCur);
            setFrequency('none');
            setYieldPercent('');
            setAmount('');
            setIsDirty(false);
            setScheduleFeedback(null);
            setSlotSources({});
            setSlotExtraPayDates({});
        }
    }, [stock?.id, stock?.symbol, matchingOrderFallback?.id, prefillStock?.symbol, rawId]);


    // Handlers
    const getEffectivePrice = () => {
        return price ? parseFloat(price) : (stock?.currentPrice || 0);
    };

    const handlePriceChange = (newPrice: string) => {
        setPrice(newPrice);
        const p = parseFloat(newPrice.replace(',', '.'));
        const a = parseFloat(amount.replace(',', '.'));

        if (newPrice && !isNaN(p) && amount && !isNaN(a)) {
            const factor = getFrequencyFactor(frequency);
            const newYield = ((a * factor) / p) * 100;
            if (isFinite(newYield)) {
                setYieldPercent(newYield.toFixed(2));
            }
        }
    };

    const handleYieldChange = (newYield: string) => {
        setYieldPercent(newYield);
        const currentP = getEffectivePrice();
        const y = parseFloat(newYield.replace(',', '.'));

        if (currentP && newYield && !isNaN(y)) {
            const yieldValue = y;
            const factor = getFrequencyFactor(frequency);
            const dividendAmount = ((currentP * yieldValue) / 100) / factor;
            if (isFinite(dividendAmount)) {
                setAmount(dividendAmount.toFixed(4));
            }
        }
    };

    const handleAmountChange = (newAmount: string) => {
        setAmount(newAmount);
        const currentP = getEffectivePrice();
        const a = parseFloat(newAmount.replace(',', '.'));

        if (currentP && newAmount && !isNaN(a)) {
            const dividendAmount = a;
            const factor = getFrequencyFactor(frequency);
            const yieldValue = ((dividendAmount * factor) / currentP) * 100;
            if (isFinite(yieldValue)) {
                setYieldPercent(yieldValue.toFixed(2));
            }
        }
    };

    const handleFrequencyChange = (newFrequency: 'none' | 'quarterly' | 'semi-annually' | 'annually' | 'monthly') => {
        setFrequency(newFrequency);
        // Skip yield recalculation if 'none' is selected
        if (newFrequency === 'none') return;

        const currentP = getEffectivePrice();
        if (amount && currentP && !isNaN(parseFloat(amount))) {
            const dividendAmount = parseFloat(amount);
            const factor = getFrequencyFactor(newFrequency);
            const yieldValue = ((dividendAmount * factor) / currentP) * 100;
            if (isFinite(yieldValue)) {
                setYieldPercent(yieldValue.toFixed(2));
            }
        }
    };

    const handleQuarterlyDateChange = (index: number, field: 'exDate' | 'payDate', value: string) => {
        const newDates = [...quarterlyDates];
        newDates[index] = { ...newDates[index], [field]: value };
        setQuarterlyDates(newDates);
        setSlotSources(prev => {
            if (!(index in prev)) return prev;
            const next = { ...prev };
            delete next[index];
            return next;
        });
    };

    const handleAutoFetchSchedule = async () => {
        const targetSym = (symbol || stock?.symbol || '').trim();
        const targetIsin = (isin || stock?.isin || '').trim();
        if ((!targetSym && !targetIsin) || isFetchingSchedule) return;

        setIsFetchingSchedule(true);
        setScheduleFeedback(null);
        try {
            const existingPairs = (frequency === 'quarterly' || frequency === 'semi-annually')
                ? quarterlyDates
                : (exDate || payDate ? [{ exDate, payDate }] : []);

            const result = await fetchSmartDividendSchedule(targetSym, {
                isin: targetIsin || undefined,
                isEtf: stock?.type === 'etf',
                currentFrequency: frequency,
                existingDates: existingPairs
            });

            if (result.resolvedIsin && !isin.trim()) {
                setIsin(result.resolvedIsin);
                setIsDirty(true);
            }

            if (result.error || result.slots.length === 0) {
                const parsedAmt = parseFloat((amount || '').replace(',', '.'));
                const hasExistingDates = Boolean(exDate || payDate || quarterlyDates.some(d => d.exDate || d.payDate));
                if ((!(parsedAmt > 0)) && !hasExistingDates) {
                    setFrequency('none');
                    setAmount('');
                    setYieldPercent('');
                    setExDate('');
                    setPayDate('');
                    setQuarterlyDates(Array(4).fill({ exDate: '', payDate: '' }));
                    setIsDirty(true);
                    setScheduleFeedback({
                        type: 'warning',
                        provider: result.provider,
                        message: 'Keine Dividende gefunden — auf «Keine Dividende» gesetzt.',
                        detail: result.divvyDiaryHint || 'Falls der Titel doch ausschüttet, über DivvyDiary prüfen oder Rhythmus oben manuell wählen.'
                    });
                    return;
                }
                setScheduleFeedback({
                    type: 'warning',
                    provider: result.provider,
                    message: result.error || 'Keine Dividenden-Termine gefunden.',
                    detail: result.divvyDiaryHint || 'Nutze DivvyDiary rechts daneben zur schnellen Prüfung.'
                });
                return;
            }

            const newFreq = result.frequency;
            if (newFreq !== frequency) {
                const oldFactor = getFrequencyFactor(frequency);
                const newFactor = getFrequencyFactor(newFreq);
                setFrequency(newFreq);
                if (amount && !isNaN(parseFloat(amount.replace(',', '.'))) && oldFactor > 0 && newFactor > 0) {
                    const scaledAmount = (parseFloat(amount.replace(',', '.')) * oldFactor) / newFactor;
                    if (isFinite(scaledAmount) && scaledAmount > 0) {
                        setAmount(scaledAmount.toFixed(4));
                    }
                }
            }

            const nextSources: Record<number, DividendSlotSource> = {};
            const nextExtraPays: Record<number, string[]> = {};
            if (newFreq === 'quarterly' || newFreq === 'semi-annually') {
                const filled = result.slots.map((s, i) => {
                    nextSources[i] = s.source;
                    if (s.extraPayDates && s.extraPayDates.length > 0) {
                        nextExtraPays[i] = s.extraPayDates;
                    }
                    return { exDate: s.exDate, payDate: s.payDate };
                });
                while (filled.length < 4) filled.push({ exDate: '', payDate: '' });
                setQuarterlyDates(filled);
                if (filled[0]) {
                    setExDate(filled[0].exDate);
                    setPayDate(filled[0].payDate);
                }
            } else {
                const first = result.slots[0];
                if (first) {
                    setExDate(first.exDate);
                    setPayDate(first.payDate);
                    nextSources[0] = first.source;
                    if (first.extraPayDates && first.extraPayDates.length > 0) {
                        nextExtraPays[0] = first.extraPayDates;
                    }
                }
            }

            setSlotSources(nextSources);
            setSlotExtraPayDates(nextExtraPays);
            setIsDirty(true);

            const paidCount = result.slots.filter(s => s.source === 'paid').length;
            const providerLabel = result.provider === 'divvydiary' ? 'DivvyDiary' : 'Yahoo Finance';
            const parts: string[] = [];
            if (paidCount > 0) parts.push(`${paidCount} bezahlt`);
            if (result.officialCount > 0) parts.push(`${result.officialCount} offiziell`);
            if (result.historyCount > 0) parts.push(`${result.historyCount} bestätigt`);
            if (result.projectedCount > 0) parts.push(`${result.projectedCount} geschätzt`);

            const offsetHint = result.provider === 'divvydiary'
                ? 'Exakte Ex- & Zahltage'
                : result.payOffsetSource === 'official'
                    ? `Zahltag-Abstand offiziell +${result.payOffsetDays} T`
                    : result.payOffsetSource === 'learned'
                        ? `Zahltag-Abstand gelernt +${result.payOffsetDays} T`
                        : `Zahltag-Abstand Markt +${result.payOffsetDays} T`;

            const freqLabel = newFreq === 'quarterly' ? 'Quartalsweise'
                : newFreq === 'semi-annually' ? 'Halbjährlich'
                    : newFreq === 'monthly' ? 'Monatlich' : 'Jährlich';

            let hint: string | undefined;
            if (result.provider === 'yahoo') {
                if (result.divvyDiaryHint) {
                    hint = `DivvyDiary: ${result.divvyDiaryHint} — Fallback auf Yahoo Finance genutzt.`;
                } else if (!getDivvyDiaryApiKey()) {
                    hint = 'Tipp: DivvyDiary API-Key in den Einstellungen hinterlegen für exakte Zahltage.';
                } else if (!targetIsin && !result.resolvedIsin) {
                    hint = 'Tipp: ISIN oben eintragen, damit DivvyDiary exakte Ex- und Zahltage liefert.';
                }
            }

            setScheduleFeedback({
                type: 'success',
                provider: result.provider,
                message: `${result.slots.length} ${result.slots.length === 1 ? 'Termin' : 'Termine'} geladen · ${freqLabel} · Quelle ${providerLabel}`,
                detail: `${parts.join(' · ')} · ${offsetHint}`,
                hint,
                recentHistory: result.recentHistory,
                historyCurrency: result.currency || currency,
                hasSpecialDividendHint: result.hasSpecialDividendHint
            });
        } catch {
            setScheduleFeedback({
                type: 'warning',
                message: 'Termine konnten nicht geladen werden.',
                detail: 'Bitte später erneut versuchen oder DivvyDiary öffnen.'
            });
        } finally {
            setIsFetchingSchedule(false);
        }
    };

    const handleAutoFillExDates = () => {
        if (frequency === 'quarterly' || frequency === 'semi-annually') {
            const newDates = quarterlyDates.map(qd => {
                if (qd.payDate && !qd.exDate) {
                    const p = new Date(qd.payDate);
                    if (!isNaN(p.getTime())) {
                        p.setDate(p.getDate() - 14);
                        return { ...qd, exDate: p.toISOString().split('T')[0] };
                    }
                } else if (qd.exDate && !qd.payDate) {
                    const p = new Date(qd.exDate);
                    if (!isNaN(p.getTime())) {
                        p.setDate(p.getDate() + 14);
                        return { ...qd, payDate: p.toISOString().split('T')[0] };
                    }
                } else if (qd.payDate) {
                    const p = new Date(qd.payDate);
                    if (!isNaN(p.getTime())) {
                        p.setDate(p.getDate() - 14);
                        return { ...qd, exDate: p.toISOString().split('T')[0] };
                    }
                }
                return qd;
            });
            setQuarterlyDates(newDates);
            setIsDirty(true);
        } else {
            if (payDate && !exDate) {
                const p = new Date(payDate);
                if (!isNaN(p.getTime())) {
                    p.setDate(p.getDate() - 14);
                    setExDate(p.toISOString().split('T')[0]);
                    setIsDirty(true);
                }
            } else if (exDate && !payDate) {
                const p = new Date(exDate);
                if (!isNaN(p.getTime())) {
                    p.setDate(p.getDate() + 14);
                    setPayDate(p.toISOString().split('T')[0]);
                    setIsDirty(true);
                }
            }
        }
    };

    const handleSetVanguardSchedule = () => {
        let year = new Date().getFullYear();
        for (const q of quarterlyDates) {
            const d = q.payDate || q.exDate;
            if (d && d.length >= 4) {
                const y = parseInt(d.substring(0, 4));
                if (!isNaN(y) && y >= 2020 && y <= 2035) {
                    year = y;
                    break;
                }
            }
        }

        const newDates = [
            { exDate: `${year}-03-12`, payDate: `${year}-03-26` },
            { exDate: `${year}-06-11`, payDate: `${year}-06-25` },
            { exDate: `${year}-09-10`, payDate: `${year}-09-24` },
            { exDate: `${year}-12-10`, payDate: `${year}-12-23` }
        ];
        setQuarterlyDates(newDates);
        setIsDirty(true);
    };



    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();

        let targetId = stock?.id || currentStockId;
        if (!targetId) return;

        // If this security came from the OrderBook and isn't in `stocks` yet, create it first so all edits persist
        if (!stock) {
            const symUpper = (symbol || matchingOrderFallback?.stockSymbol || rawId || '').trim().toUpperCase();
            const parsedPrice = parseFloat((price || '').replace(',', '.')) || matchingOrderFallback?.limitPrice || 0;
            const resolvedName = (stockNameOverride || matchingOrderFallback?.stockName || symUpper).trim();
            const isLikelyEtfNew = sector.toUpperCase() === 'ETF' || /\b(ETF|UCITS|MSCI|FTSE|NASDAQ|S&P|ALL-WORLD)\b/i.test(resolvedName);
            targetId = addStock({
                symbol: symUpper,
                name: resolvedName,
                isin: isin.trim().toUpperCase() || resolveKnownIsin(symUpper) || undefined,
                sector: sector.trim() || (isLikelyEtfNew ? 'ETF' : 'Allgemein'),
                type: isLikelyEtfNew ? 'etf' : 'stock',
                currency: currency || 'EUR',
                currentPrice: parsedPrice,
                previousClose: parsedPrice,
                logoUrl: logoUrl || undefined,
                targetPrice: targetPrice ? parseFloat(targetPrice.replace(',', '.')) || undefined : undefined,
                targetPriceType: targetPrice ? 'manual' : undefined,
                sellLimit: sellLimit ? parseFloat(sellLimit.replace(',', '.')) || undefined : undefined,
                fairValue: fairValue ? parseFloat(fairValue.replace(',', '.')) || undefined : undefined,
            });
        }

        // Update Price
        if (price && (!stock || parseFloat(price.replace(',', '.')) !== stock.currentPrice)) {
            updateStockPrice(targetId, parseFloat(price.replace(',', '.')));
        }

        // Update Stock Details (Symbol, Logo, Target Price)
        const updates: Partial<Stock> = {};

        // Name Update
        if (stockNameOverride !== undefined && stockNameOverride.trim().replace(/\r\n/g, '\n') !== (stock?.name || '').replace(/\r\n/g, '\n')) {
            updates.name = stockNameOverride.trim();
        }

        // Symbol update
        if (symbol && (!stock || symbol !== stock.symbol)) {
            updates.symbol = symbol.toUpperCase(); // Ensure uppercase
        }

        if (logoUrl !== undefined && (!stock || logoUrl !== stock.logoUrl)) {
            updates.logoUrl = logoUrl;
        }
        if (isin !== undefined && (!stock || isin !== stock.isin)) {
            updates.isin = isin;
        }
        if (sector !== undefined && (!stock || sector !== stock.sector)) {
            updates.sector = sector;
        }
        if (targetPrice !== undefined) {
            const trimmedTp = targetPrice.trim();
            if (trimmedTp !== '') {
                const parsedTp = parseFloat(trimmedTp.replace(',', '.'));
                if (!isNaN(parsedTp) && parsedTp > 0) {
                    const priceActuallyChanged = !stock?.targetPrice || Math.abs(parsedTp - stock.targetPrice) > 0.01;
                    updates.targetPrice = parsedTp;
                    if (priceActuallyChanged) {
                        updates.targetPriceType = 'manual';

                        // Synchronize manual mode in fairValueParams only when user actually changed targetPrice
                        const now = new Date().toISOString();
                        let map: Record<string, any> = {};
                        try {
                            const mapRaw = localStorage.getItem('fair_value_params_map');
                            if (mapRaw) map = JSON.parse(mapRaw);
                        } catch {}
                        const symKey = (symbol || stock?.symbol || '').toUpperCase();
                        const existingLocal = (symKey ? map[symKey] : null) || {};
                        const existingParams = stock?.fairValueParams || {};
                        const nextEntry = {
                            ...existingParams,
                            ...existingLocal,
                            isCustom: true,
                            valuationMode: 'manual' as const,
                            manualTargetPrice: parsedTp,
                            updatedAt: now
                        };
                        updates.fairValueParams = nextEntry;
                        if (symKey) {
                            map[symKey] = nextEntry;
                            try {
                                localStorage.setItem('fair_value_params_map', JSON.stringify(map));
                            } catch {}
                        }
                    }
                }
            } else {
                updates.targetPrice = undefined;
                updates.targetPriceType = undefined;
            }
        }
        if (sellLimit !== undefined) {
            const trimmedSl = sellLimit.trim();
            const parsedSl = trimmedSl !== '' ? parseFloat(trimmedSl.replace(',', '.')) : undefined;
            const validSl = parsedSl !== undefined && !isNaN(parsedSl) && parsedSl > 0 ? parseFloat(parsedSl.toFixed(2)) : undefined;
            const sellChanged = (!stock && validSl !== undefined)
                || (stock && ((validSl === undefined) !== (stock.sellLimit === undefined) || (validSl !== undefined && stock.sellLimit !== undefined && Math.abs(validSl - stock.sellLimit) > 0.01)));
            if (sellChanged) {
                updates.sellLimit = validSl;
                updates.sellLimitType = validSl ? 'manual' : undefined;
                if (validSl) {
                    const symKey = (symbol || stock?.symbol || '').toUpperCase();
                    updates.fairValueParams = {
                        ...(updates.fairValueParams || stock?.fairValueParams || {}),
                        manualSellLimit: validSl,
                        sellLimitType: 'manual'
                    };
                    if (symKey) {
                        try {
                            const mapRaw = localStorage.getItem('fair_value_params_map');
                            const map = mapRaw ? JSON.parse(mapRaw) : {};
                            map[symKey] = {
                                ...map[symKey],
                                sellLimit: validSl,
                                sellLimitType: 'manual',
                                manualSellLimit: validSl
                            };
                            localStorage.setItem('fair_value_params_map', JSON.stringify(map));
                        } catch {}
                    }
                }
            }
        }
        if (fairValue !== undefined && (!stock || (fairValue ? parseFloat(fairValue.replace(',', '.')) : undefined) !== stock.fairValue)) {
            updates.fairValue = fairValue ? parseFloat(fairValue.replace(',', '.')) : undefined;
        }
        if (currency && (!stock || currency !== stock.currency)) {
            updates.currency = currency;
        }

        const parsedTax = withholdingTaxRate.trim() !== '' ? parseFloat(withholdingTaxRate.replace(',', '.')) : undefined;
        updates.withholdingTaxRate = typeof parsedTax === 'number' && !isNaN(parsedTax) ? parsedTax : undefined;

        if (Object.keys(updates).length > 0) {
            updateStock(targetId, updates);
        }

        // Dividends Logic - If 'none' frequency OR no positive dividend/dates entered, clear all dividend data cleanly
        const parsedAmountVal = parseFloat((amount || '').replace(',', '.'));
        const parsedYieldVal = parseFloat((yieldPercent || '').replace(',', '.'));
        const hasAnyManualDates = Boolean(exDate || payDate || quarterlyDates.some(d => d.exDate || d.payDate));
        const isEffectivelyNoDividend = frequency === 'none' || ((!(parsedAmountVal > 0)) && (!(parsedYieldVal > 0)) && !hasAnyManualDates);

        if (isEffectivelyNoDividend) {
            if (frequency !== 'none') setFrequency('none');
            setAmount('');
            setYieldPercent('');
            updateStockDividend(targetId, {
                dividendYield: undefined,
                dividendAmount: undefined,
                dividendCurrency: undefined,
                dividendExDate: undefined,
                dividendPayDate: undefined,
                dividendDates: undefined,
                dividendFrequency: 'none'
            });
        } else {
            let submissionDates = undefined;
            // Sanitize Single/Annual dates
            let submissionExDate = exDate ? sanitizeDateYear(exDate) : undefined;
            let submissionPayDate = payDate ? sanitizeDateYear(payDate, exDate) : undefined;

            if (frequency === 'quarterly' || frequency === 'semi-annually') {
                const datesToConsider = frequency === 'quarterly' ? quarterlyDates : quarterlyDates.slice(0, 2);

                // Sanitize Quarterly dates
                submissionDates = datesToConsider.map(d => ({
                    exDate: sanitizeDateYear(d.exDate || ''),
                    payDate: sanitizeDateYear(d.payDate || '', d.exDate)
                }));

                // Set exDate/payDate from the first available one for display/sorting (optional)
                const firstValid = submissionDates.find(d => d.exDate || d.payDate);
                if (firstValid) {
                    submissionExDate = firstValid.exDate;
                    submissionPayDate = firstValid.payDate;
                }
            }

            updateStockDividend(targetId, {
                dividendYield: yieldPercent ? parseFloat(yieldPercent.replace(',', '.')) : undefined,
                dividendAmount: amount ? parseFloat(amount.replace(',', '.')) : undefined,
                dividendCurrency: currency,
                dividendExDate: submissionExDate || undefined,
                dividendPayDate: submissionPayDate || undefined,
                dividendDates: submissionDates,
                dividendFrequency: frequency,
                withholdingTaxRate: typeof parsedTax === 'number' && !isNaN(parsedTax) ? parsedTax : undefined
            });
        }

        // Stay on page and show saved feedback
        setIsDirty(false);
        setIsSavedFeedback(true);
        setTimeout(() => setIsSavedFeedback(false), 2000);
    };

    // Global Keyboard Shortcut: Ctrl+S / Cmd+S or Ctrl+Enter to save from anywhere
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'Enter')) {
                e.preventDefault();
                handleSubmit(e as unknown as React.FormEvent);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    });

    const convertAmount = (val: number, from: Currency | string, to: Currency | string) => {
        if (!rates || from === to) return val;

        // 1. Convert to CHF (Base)
        // Handle GBp (Pence) special case: Divide by 100 to get Pounds
        let amountInCHF = 0;
        let rateFrom = rates[from === 'GBp' ? 'GBP' : from] || 1;

        let normalizedFromVal = val;
        if (from === 'GBp') normalizedFromVal = val / 100;

        // If from is CHF, amount is already CHF. Else divide by rate (Currency per CHF)
        if (from === 'CHF') amountInCHF = normalizedFromVal;
        else amountInCHF = normalizedFromVal / rateFrom;

        // 2. Convert CHF to target
        let rateTo = rates[to === 'GBp' ? 'GBP' : to] || 1;
        let result = 0;

        if (to === 'CHF') result = amountInCHF;
        else result = amountInCHF * rateTo;

        // Handle GBp (Pence) target: Multiply by 100
        if (to === 'GBp') result = result * 100;

        return result;
    };

    const handleCurrencyChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const newCurrency = e.target.value as Currency;
        const oldCurrency = currency;
        setCurrency(newCurrency);

        // Auto-Convert Dividend Amount if present
        if (amount && !isNaN(parseFloat(amount))) {
            const currentVal = parseFloat(amount.replace(',', '.'));
            const newVal = convertAmount(currentVal, oldCurrency, newCurrency);
            if (isFinite(newVal)) {
                setAmount(newVal.toFixed(4));
            }
        }
    };

    return (
        <div className="bg-background pb-20">
            {/* Header */}
            <div className="flex items-center gap-3 sm:gap-4 pl-14 pr-4 py-3 sm:py-4 sm:min-h-[88px] sm:pl-[60px] md:pl-[60px] xl:pl-8 border-b border-border bg-background sticky top-0 z-50 w-full shadow-md">
                <button
                    type="button"
                    onClick={handleBack}
                    className="inline-flex items-center justify-center size-[38px] sm:size-12 [@media(max-height:500px)]:size-9 rounded-xl bg-secondary/90 hover:bg-secondary text-foreground border border-foreground/40 hover:border-foreground/75 shadow-sm shrink-0 transition-all active:scale-95 cursor-pointer"
                    title="Zurück"
                    aria-label="Zurück"
                >
                    <ArrowLeft className="size-5 sm:size-6 [@media(max-height:500px)]:size-4" />
                </button>
                <div className="flex-1 flex items-center gap-3 min-w-0 mr-2">
                    {logoUrl && (
                        <img
                            src={logoUrl}
                            alt="Logo"
                            className="size-10 sm:size-12 rounded-lg bg-white object-contain p-1 border border-border shrink-0"
                            onError={(e) => (e.currentTarget.style.display = 'none')}
                        />
                    )}
                    <div className="flex-1 min-w-0">
                        {stock ? (
                            <div className="flex items-center gap-1.5 group/edit max-w-xl">
                                <textarea
                                    ref={inputRef}
                                    rows={1}
                                    className="w-full text-lg sm:text-xl md:text-2xl font-bold bg-transparent border border-transparent hover:border-border/80 focus:border-primary focus:bg-background/80 focus:ring-1 focus:ring-primary rounded-lg px-2 py-0.5 -ml-1 transition-all outline-none resize-none overflow-hidden text-foreground placeholder:text-muted-foreground leading-tight"
                                    value={stockNameOverride !== undefined ? stockNameOverride : (stock?.name || '')}
                                    onChange={(e) => {
                                        setStockNameOverride(e.target.value);
                                        setIsDirty(true);
                                    }}
                                    placeholder="Name der Position (Enter für Zeilenumbruch)"
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                            handleSubmit(e);
                                        }
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={() => inputRef.current?.focus()}
                                    className="p-1 text-muted-foreground hover:text-primary hover:bg-muted/50 rounded-md transition-all shrink-0"
                                    title="Name bearbeiten"
                                >
                                    <Pencil className="size-3.5" />
                                </button>
                            </div>
                        ) : (prefillStock || rawId) ? (
                            <h1 className="text-xl font-bold truncate">{stockNameOverride || prefillStock?.name || rawId}</h1>
                        ) : (
                            <h1 className="text-xl font-bold truncate">Stammdaten erfassen</h1>
                        )}
                        <div className="flex items-center gap-2 text-muted-foreground mt-0.5 text-xs sm:text-sm truncate">
                            <span className="font-bold text-foreground">
                                {stock ? stock.symbol : (symbol || rawId || 'Neue Erfassung')}
                            </span>
                            {!stock && (prefillStock || rawId) && (
                                <>
                                    <span>•</span>
                                    <span>Neu anlegen &amp; bearbeiten</span>
                                </>
                            )}
                            {stock && (sector || stock.sector) && (sector || stock.sector) !== 'Simuliert' && (
                                <>
                                    <span>•</span>
                                    <span>{translateSector(sector || stock.sector)}</span>
                                </>
                            )}
                        </div>
                    </div>
                </div>

                {/* Always-visible Header Speichern Button (Connected with entire form) */}
                <button
                    form="dividend-form"
                    type="submit"
                    onClick={handleSubmit}
                    className={cn(
                        "flex items-center gap-2 px-3.5 sm:px-5 py-2 sm:py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all transform active:scale-95 shadow-md shrink-0 ml-auto cursor-pointer",
                        isSavedFeedback
                            ? "bg-emerald-600 text-white shadow-emerald-500/25 ring-2 ring-emerald-400"
                            : isDirty
                            ? "bg-primary text-primary-foreground hover:bg-primary/90 shadow-primary/30 ring-2 ring-primary/50"
                            : "bg-primary text-primary-foreground hover:bg-primary/90 shadow-primary/20"
                    )}
                    title="Alles speichern (Name, Kurse, Limits, Termine & Dividenden) [Strg + S]"
                >
                    {isSavedFeedback ? (
                        <>
                            <Check className="size-4 stroke-[3]" />
                            <span>Gespeichert!</span>
                        </>
                    ) : (
                        <>
                            <Save className="size-4" />
                            <span>{isDirty ? "Alles speichern" : "Speichern"}</span>
                            {isDirty && (
                                <span className="size-2 rounded-full bg-amber-300 ring-2 ring-white/50 animate-pulse ml-0.5" />
                            )}
                        </>
                    )}
                </button>
            </div>

            <div className="p-4 sm:p-6 max-w-3xl md:max-w-4xl lg:max-w-5xl mx-auto w-full">
                <form id="dividend-form" onSubmit={handleSubmit} onChangeCapture={() => setIsDirty(true)} className="space-y-6">

                    {/* Stock Selection if no ID passed */}
                    {!stockId && (
                        <div className="bg-card border border-border rounded-xl p-4 shadow-sm space-y-4">
                            <h3 className="font-semibold text-sm uppercase tracking-wider text-muted-foreground">Aktie auswählen</h3>
                            <div className="space-y-2">
                                <select
                                    value={selectedStockId}
                                    onChange={(e) => setSelectedStockId(e.target.value)}
                                    required
                                    className="w-full px-3 py-2 border rounded-md bg-background text-foreground text-lg"
                                >
                                    <option value="">Bitte wählen...</option>
                                    {stocks.map((s) => (
                                        <option key={s.id} value={s.id}>
                                            {s.name} ({s.symbol})
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>
                    )}

                    {(!stockId && !selectedStockId) ? (
                        <div className="text-center text-muted-foreground py-8">
                            Bitte wähle zuerst eine Aktie aus.
                        </div>
                    ) : (
                        <>
                            {/* Stock Definition Section (Symbol & Logo) */}
                            <div id="section-stammdaten" className="bg-card border border-border rounded-xl p-4 shadow-sm space-y-4 scroll-mt-20">
                                <h3 className="font-semibold text-sm uppercase tracking-wider text-muted-foreground">Stammdaten</h3>
                                <div className="space-y-4">
                                    <div className="space-y-2">
                                        <label className="text-sm font-medium">Symbol (Ticker) <span className="text-xs text-muted-foreground">(für Charts)</span></label>
                                        <div className="relative">
                                            <input
                                                type="text"
                                                value={symbol}
                                                onChange={(e) => setSymbol(e.target.value)}
                                                placeholder="z.B. AAPL oder NESN.SW"
                                                className={cn(
                                                    "w-full px-3 py-2 border rounded-md bg-background text-foreground font-mono uppercase",
                                                    (currency === 'CHF' && symbol && !symbol.includes('.')) ? "border-amber-500 focus:ring-amber-500" : ""
                                                )}
                                            />
                                        </div>
                                        {currency === 'CHF' && symbol && !symbol.includes('.') && (
                                            <div className="flex items-center gap-2 text-amber-500 animate-pulse mt-1">
                                                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-alert-triangle shrink-0"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" /><path d="M12 9v4" /><path d="M12 17h.01" /></svg>
                                                <p className="text-xs font-medium">
                                                    Hinweis: Für <b>CHF</b> Aktien an der Schweizer Börse fehlt meist die Endung <b>.SW</b>
                                                </p>
                                            </div>
                                        )}
                                        <p className="text-xs text-muted-foreground">
                                            Nutze Yahoo Finance Symbole (z.B. <b>NESN.SW</b> für Nestle, <b>BATS.L</b> für BAT)
                                        </p>
                                    </div>
                                    <div className="pt-2 flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const query = `${stock?.name || symbol} Yahoo Finance Symbol`;
                                                window.open(`https://www.google.com/search?q=${encodeURIComponent(query)}`, '_blank');
                                            }}
                                            className="flex-1 px-2 py-1.5 bg-secondary text-secondary-foreground text-xs font-medium rounded-md hover:bg-secondary/80 border border-border whitespace-nowrap"
                                            title="Global Search (US/UK)"
                                        >
                                            Global
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const query = `${stock?.name || symbol} Frankfurt Yahoo Finance Symbol`;
                                                window.open(`https://www.google.com/search?q=${encodeURIComponent(query)}`, '_blank');
                                            }}
                                            className="flex-1 px-2 py-1.5 bg-secondary text-secondary-foreground text-xs font-medium rounded-md hover:bg-secondary/80 border border-border whitespace-nowrap"
                                            title="Frankfurt (.F)"
                                        >
                                            Frankfurt
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const query = `${stock?.name || symbol} Xetra Yahoo Finance Symbol`;
                                                window.open(`https://www.google.com/search?q=${encodeURIComponent(query)}`, '_blank');
                                            }}
                                            className="flex-1 px-2 py-1.5 bg-secondary text-secondary-foreground text-xs font-medium rounded-md hover:bg-secondary/80 border border-border whitespace-nowrap"
                                            title="Xetra (.DE)"
                                        >
                                            Xetra
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const query = `${stock?.name || symbol} SIX Swiss Exchange Yahoo Finance Symbol`;
                                                window.open(`https://www.google.com/search?q=${encodeURIComponent(query)}`, '_blank');
                                            }}
                                            className="flex-1 px-2 py-1.5 bg-secondary text-secondary-foreground text-xs font-medium rounded-md hover:bg-secondary/80 border border-border whitespace-nowrap"
                                            title="Schweiz (.SW)"
                                        >
                                            Schweiz
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const query = `${stock?.name || symbol} London Stock Exchange Yahoo Finance Symbol`;
                                                window.open(`https://www.google.com/search?q=${encodeURIComponent(query)}`, '_blank');
                                            }}
                                            className="flex-1 px-2 py-1.5 bg-secondary text-secondary-foreground text-xs font-medium rounded-md hover:bg-secondary/80 border border-border whitespace-nowrap"
                                            title="London (.L)"
                                        >
                                            London
                                        </button>
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-sm font-medium">ISIN</label>
                                        <input
                                            type="text"
                                            value={isin}
                                            onChange={(e) => setIsin(e.target.value)}
                                            placeholder="z.B. CH0038863350"
                                            className="w-full px-3 py-2 border rounded-md bg-background text-foreground font-mono uppercase"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-sm font-medium">Sektor</label>
                                        <input
                                            type="text"
                                            value={sector}
                                            onChange={(e) => setSector(e.target.value)}
                                            placeholder="z.B. Technologie oder Konsumgüter"
                                            className="w-full px-3 py-2 border rounded-md bg-background text-foreground"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-sm font-medium">Logo URL</label>
                                        <div className="flex gap-2">
                                            <input
                                                type="url"
                                                placeholder="https://example.com/logo.png"
                                                value={logoUrl}
                                                onChange={(e) => setLogoUrl(e.target.value)}
                                                className="flex-1 min-w-0 px-3 py-2 border rounded-md bg-background text-foreground text-xs"
                                            />
                                            {logoUrl && (
                                                <img
                                                    src={logoUrl}
                                                    alt="Preview"
                                                    className="size-9 rounded-md border border-border bg-white object-contain p-1"
                                                    onError={(e) => (e.currentTarget.style.display = 'none')}
                                                />
                                            )}
                                        </div>

                                        <div className="pt-2 flex flex-col gap-2">
                                            <div className="flex gap-2 items-end">
                                                <div className="flex-1 space-y-1">
                                                    <label className="text-xs text-muted-foreground uppercase font-semibold">Domain für Logo</label>
                                                    <input
                                                        type="text"
                                                        placeholder="z.B. novartis.com"
                                                        value={domain}
                                                        onChange={(e) => setDomain(e.target.value)}
                                                        className="w-full px-3 py-2 border rounded-md bg-background text-foreground text-sm"
                                                    />
                                                </div>
                                            </div>
                                            <div className="flex gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (!domain) return;
                                                        let clean = domain.toLowerCase().replace('https://', '').replace('http://', '').replace('www.', '');
                                                        if (clean.includes('/')) clean = clean.split('/')[0];
                                                        setLogoUrl(`https://logo.clearbit.com/${clean}`);
                                                    }}
                                                    disabled={!domain}
                                                    className="flex-1 px-3 py-2 bg-secondary text-secondary-foreground text-xs font-medium rounded-md hover:bg-secondary/80 border border-border disabled:opacity-50"
                                                >
                                                    Clearbit Logo
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (!domain) return;
                                                        let clean = domain.toLowerCase().replace('https://', '').replace('http://', '').replace('www.', '');
                                                        if (clean.includes('/')) clean = clean.split('/')[0];
                                                        setLogoUrl(`https://www.google.com/s2/favicons?domain=${clean}&sz=128`);
                                                    }}
                                                    disabled={!domain}
                                                    className="flex-1 px-3 py-2 bg-secondary text-secondary-foreground text-xs font-medium rounded-md hover:bg-secondary/80 border border-border disabled:opacity-50"
                                                >
                                                    Google Icon
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (!domain) return;
                                                        let clean = domain.toLowerCase().replace('https://', '').replace('http://', '').replace('www.', '');
                                                        if (clean.includes('/')) clean = clean.split('/')[0];
                                                        setLogoUrl(`https://icons.duckduckgo.com/ip3/${clean}.ico`);
                                                    }}
                                                    disabled={!domain}
                                                    className="flex-1 px-3 py-2 bg-secondary text-secondary-foreground text-xs font-medium rounded-md hover:bg-secondary/80 border border-border disabled:opacity-50"
                                                >
                                                    DDG Icon
                                                </button>
                                            </div>
                                            <div className="pt-1">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const query = stock ? `${stock.name} logo transparent` : `${symbol || domain} logo transparent`;
                                                        window.open(`https://www.google.com/search?q=${encodeURIComponent(query)}&tbm=isch`, '_blank');
                                                    }}
                                                    className="w-full text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center justify-center gap-1"
                                                >
                                                    <Search className="size-3" /> Logo auf Google suchen
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Price Section */}
                            <div id="section-kursdaten" className="bg-card border border-border rounded-xl p-4 shadow-sm space-y-4 scroll-mt-20">
                                <div className="flex items-center justify-between">
                                    <h3 className="font-semibold text-sm uppercase tracking-wider text-muted-foreground">Kursdaten</h3>
                                    {currentStockId && (
                                        <button
                                            type="button"
                                            onClick={() => navigate(`/calculator?stock=${encodeURIComponent(String(currentStockId))}`)}
                                            className="h-7 flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 text-blue-300 border border-blue-400/30 transition-all cursor-pointer shadow-sm active:scale-95"
                                            title="Aktie direkt in Kauf / Verkauf öffnen"
                                        >
                                            <Calculator className="size-3.5 shrink-0" />
                                            <span>Kauf / Verkauf</span>
                                        </button>
                                    )}
                                </div>

                                {/* Kaufpreis Average Display (uses historical purchase FX rate just like Positionen & Zinseszins Rechner) */}
                                {(() => {
                                    const matchedStock = stocks.find(s => String(s.id) === String(currentStockId) || (stock && s.symbol.toLowerCase() === stock.symbol.toLowerCase()));
                                    const matchedPos = positions.find(p => String(p.stockId) === String(currentStockId) || (stock && p.stockId === stock.id));
                                    if (!matchedStock || !matchedPos) return null;
                                    const posCurrency = matchedStock.currency || 'CHF';
                                    const buyNative = matchedPos.buyPriceAvg || 0;
                                    const hasHistFx = Boolean(matchedPos.averageEntryFxRate && matchedPos.averageEntryFxRate > 0 && posCurrency !== 'CHF');
                                    const buyChf = hasHistFx
                                        ? buyNative * matchedPos.averageEntryFxRate!
                                        : convertToCHF(buyNative, posCurrency, rates);
                                    return (
                                        <div className="flex justify-between items-center py-2 px-3 bg-muted/30 rounded-lg border border-border/50 mb-2">
                                            <label className="text-sm font-medium text-muted-foreground">Kaufpreis Ø</label>
                                            <span
                                                className="font-mono font-medium"
                                                title={hasHistFx
                                                    ? `Historischer Kauf-Wechselkurs: ${matchedPos.averageEntryFxRate!.toFixed(4)} CHF`
                                                    : undefined}
                                            >
                                                {posCurrency === 'CHF'
                                                    ? formatCurrency(buyNative, 'CHF', false)
                                                    : `${formatCurrency(buyNative, posCurrency, false)} · ${formatCurrency(buyChf, 'CHF', false)}`}
                                            </span>
                                        </div>
                                    );
                                })()}

                                <div className="grid grid-cols-2 gap-4">
                                    <div className="flex flex-col h-full gap-2">
                                        <div className="flex justify-between items-center min-h-[28px]">
                                            <label className="text-sm font-medium">Aktueller Kurs <span className="text-xs text-muted-foreground">({currency === 'GBp' ? 'GBP' : currency})</span></label>
                                            {symbol && (
                                                <button
                                                    type="button"
                                                    onClick={async () => {
                                                        const [res, q] = await Promise.all([
                                                            fetchStockHistory(symbol, '1D'),
                                                            fetchStockQuote(symbol).catch(() => null)
                                                        ]);
                                                        if (res?.data && res.data.length > 0) {
                                                            let val = res.data[res.data.length - 1].value;

                                                            setPrice(val.toFixed(2));

                                                            // Auto-sync yield
                                                            const am = parseFloat(amount.replace(',', '.'));
                                                            if (!isNaN(am) && val > 0) {
                                                                const factor = getFrequencyFactor(frequency);
                                                                const yieldValue = ((am * factor) / val) * 100;
                                                                if (isFinite(yieldValue)) {
                                                                    setYieldPercent(yieldValue.toFixed(2));
                                                                }
                                                            }
                                                        }
                                                        if (q && q.sector && !sector) {
                                                            const translated = translateSector(q.sector);
                                                            setSector(translated);
                                                            if (currentStockId) {
                                                                updateStock(currentStockId, { sector: translated });
                                                            }
                                                        }
                                                    }}
                                                    className="h-7 px-2.5 py-1 text-xs font-semibold rounded-lg border transition-all flex items-center gap-1.5 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border-blue-500/30 cursor-pointer shadow-sm active:scale-95"
                                                    title="Kurs von Yahoo Finance laden"
                                                >
                                                    <RefreshCw className="size-3.5 shrink-0" />
                                                    <span>Kurs laden</span>
                                                </button>
                                            )}
                                        </div>
                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            autoComplete="off"
                                            step="0.01"
                                            required
                                            value={price}
                                            onChange={(e) => handlePriceChange(e.target.value)}
                                            onFocus={(e) => e.target.select()}
                                            className="w-full h-11 px-3 py-2 border border-border/80 rounded-lg bg-background text-foreground text-lg font-mono font-medium mt-auto focus:border-primary focus:outline-none transition-colors"
                                        />
                                    </div>
                                    {(() => {
                                        void fvModeTick;
                                        const currentStockObj = stocks.find(s => String(s.id) === String(currentStockId));
                                        const symKey = (currentStockObj?.symbol || symbol || '').toUpperCase();
                                        let localParams: any = null;
                                        try {
                                            const mapRaw = localStorage.getItem('fair_value_params_map');
                                            if (symKey && mapRaw) {
                                                const map = JSON.parse(mapRaw);
                                                if (map[symKey]) localParams = map[symKey];
                                            }
                                        } catch {
                                            // ignore
                                        }
                                        const stockParams = currentStockObj?.fairValueParams;
                                        let activeParams = stockParams || localParams;
                                        if (localParams && stockParams) {
                                            const localTime = localParams.updatedAt ? new Date(localParams.updatedAt).getTime() : 0;
                                            const stockTime = stockParams.updatedAt ? new Date(stockParams.updatedAt).getTime() : 0;
                                            activeParams = localTime >= stockTime ? localParams : stockParams;
                                        }

                                        const effectivePrice = parseFloat((price || '').toString().replace(',', '.')) || currentStockObj?.currentPrice || 0;
                                        // Ignore saved params with currency-distorted EPS (implausible P/E < 2.5)
                                        if (activeParams && effectivePrice > 0 && Number(activeParams.eps) > 0 && effectivePrice / Number(activeParams.eps) < 2.5) {
                                            activeParams = null;
                                        }
                                        const parsedYield = parseFloat((yieldPercent || '').toString().replace(',', '.'));
                                        const effectiveYield = !isNaN(parsedYield) && parsedYield >= 0 ? parsedYield : currentStockObj?.dividendYield;
                                        const smartAutoConservative = computeSmartAutoParams(
                                            { price: effectivePrice, dividendYield: effectiveYield },
                                            null,
                                            currentStockObj,
                                            symKey,
                                            'conservative',
                                            rates
                                        );
                                        const smartAutoQuality = computeSmartAutoParams(
                                            { price: effectivePrice, dividendYield: effectiveYield },
                                            null,
                                            currentStockObj,
                                            symKey,
                                            'quality',
                                            rates
                                        );
                                        const smartAutoRisk = applyRiskModeParams(smartAutoConservative);

                                        let currentMode: 'conservative' | 'quality' | 'risk' | 'manual' = 'conservative';
                                        if (activeParams?.valuationMode === 'quality') {
                                            currentMode = 'quality';
                                        } else if (activeParams?.valuationMode === 'risk') {
                                            currentMode = 'risk';
                                        } else if (activeParams?.valuationMode === 'conservative') {
                                            currentMode = 'conservative';
                                        } else if (activeParams?.valuationMode === 'manual' || activeParams?.isCustom) {
                                            currentMode = 'manual';
                                        } else if (currentStockObj?.targetPriceType === 'quality' || currentStockObj?.targetPriceType === 'risk' || currentStockObj?.targetPriceType === 'conservative') {
                                            currentMode = currentStockObj.targetPriceType;
                                        } else if (currentStockObj?.targetPriceType === 'manual') {
                                            currentMode = 'manual';
                                        }

                                        let effectiveFairValue = 0;
                                        let calcBuyPrice: number | null = null;
                                        let mosPct = 20;

                                        if (currentMode === 'quality') {
                                            const qParams = (activeParams?.valuationMode === 'quality' && !activeParams?.isCustom && activeParams?.eps > 0) ? activeParams : smartAutoQuality;
                                            const dcf = calculateDcfFairValue(qParams, effectivePrice);
                                            effectiveFairValue = dcf.fairValue;
                                            calcBuyPrice = dcf.buyPrice;
                                            mosPct = dcf.mos;
                                        } else if (currentMode === 'risk') {
                                            const rParams = (activeParams?.valuationMode === 'risk' && !activeParams?.isCustom && activeParams?.eps > 0) ? activeParams : smartAutoRisk;
                                            const dcf = calculateDcfFairValue(rParams, effectivePrice);
                                            effectiveFairValue = dcf.fairValue;
                                            calcBuyPrice = dcf.buyPrice;
                                            mosPct = dcf.mos;
                                        } else if (currentMode === 'conservative') {
                                            const cParams = (activeParams?.valuationMode === 'conservative' && !activeParams?.isCustom && activeParams?.eps > 0) ? activeParams : smartAutoConservative;
                                            const dcf = calculateDcfFairValue(cParams, effectivePrice);
                                            effectiveFairValue = dcf.fairValue;
                                            calcBuyPrice = dcf.buyPrice;
                                            mosPct = dcf.mos;
                                        } else {
                                            // 'manual'
                                            mosPct = activeParams?.mos ?? smartAutoConservative.mos ?? 20;
                                            effectiveFairValue = (activeParams?.manualFairValue && Number(activeParams.manualFairValue) > 0)
                                                ? Number(activeParams.manualFairValue)
                                                : (activeParams?.eps > 0 ? calculateDcfFairValue(activeParams, effectivePrice).fairValue : (parseFloat((fairValue || '').replace(',', '.')) || 0));
                                            calcBuyPrice = effectiveFairValue > 0 ? effectiveFairValue * (1 - mosPct / 100) : null;
                                        }

                                        const parsedFv = parseFloat((fairValue || '').toString().replace(',', '.')) || effectiveFairValue;

                                        // Keep fairValue input in sync with current valuation mode if not in manual custom mode
                                        if (currentMode !== 'manual' && effectiveFairValue > 0 && Math.abs((parseFloat((fairValue || '').replace(',', '.')) || 0) - effectiveFairValue) > 0.01) {
                                            setTimeout(() => setFairValue(effectiveFairValue.toFixed(2)), 0);
                                        }

                                        const parsedTarget = parseFloat((targetPrice || '').toString().replace(',', '.'));
                                        const hasCustomTarget = !isNaN(parsedTarget) && parsedTarget > 0;
                                        const savedTargetType = currentStockObj?.targetPriceType;
                                        const isModelMatchByType = savedTargetType === (currentMode === 'risk' ? 'risk' : currentMode === 'quality' ? 'quality' : 'conservative');
                                        const isModelMatchByPrice = calcBuyPrice !== null && hasCustomTarget && Math.abs(parsedTarget - calcBuyPrice) <= 0.05;
                                        const isModelBuyPriceActive = (isModelMatchByType || isModelMatchByPrice) && currentMode !== 'manual';
                                        const isFairValueMatchByType = savedTargetType === 'fairValue';
                                        const isFairValueMatchByPrice = effectiveFairValue > 0 && hasCustomTarget && Math.abs(parsedTarget - effectiveFairValue) <= 0.05;
                                        const isFairValueTargetActive = !isModelBuyPriceActive && (isFairValueMatchByType || isFairValueMatchByPrice) && currentMode !== 'manual';

                                        const handleToggleFvMode = () => {
                                            if (!symKey) return;
                                            const now = new Date().toISOString();
                                            let map: Record<string, any> = {};
                                            try {
                                                const mapRaw = localStorage.getItem('fair_value_params_map');
                                                if (mapRaw) map = JSON.parse(mapRaw);
                                            } catch {
                                                // ignore
                                            }
                                            const existingLocal = map[symKey] || {};
                                            const existingBackup = existingLocal.customBackup || stockParams?.customBackup || (activeParams?.isCustom ? activeParams : null);
                                            const shouldAutoSyncLimit = calcBuyPrice !== null && (
                                                !targetPrice ||
                                                parseFloat(targetPrice) === 0 ||
                                                Math.abs(parsedTarget - calcBuyPrice) <= 0.05 ||
                                                currentStockObj?.targetPriceType === currentMode ||
                                                (currentStockObj?.targetPriceType && currentStockObj?.targetPriceType !== 'manual')
                                            );

                                            const nextMode: 'conservative' | 'quality' | 'risk' | 'manual' =
                                                currentMode === 'conservative'
                                                    ? 'quality'
                                                    : currentMode === 'quality'
                                                        ? 'risk'
                                                        : currentMode === 'risk'
                                                            ? 'manual'
                                                            : 'conservative';

                                            if (nextMode === 'manual') {
                                                const manualBuyPrice = existingBackup?.manualTargetPrice || (targetPrice ? parseFloat(targetPrice.replace(',', '.')) : undefined) || currentStockObj?.targetPrice || (effectiveFairValue > 0 ? parseFloat((effectiveFairValue * 0.8).toFixed(2)) : undefined);
                                                const manualFv = (existingBackup?.manualFairValue && Number(existingBackup.manualFairValue) > 0)
                                                    ? Number(existingBackup.manualFairValue)
                                                    : (currentStockObj?.fairValue || effectiveFairValue);

                                                const nextEntry = {
                                                    ...(existingBackup || activeParams || smartAutoConservative),
                                                    isCustom: true,
                                                    valuationMode: 'manual' as const,
                                                    manualFairValue: manualFv,
                                                    manualTargetPrice: manualBuyPrice,
                                                    customBackup: existingBackup || { manualFairValue: manualFv, manualTargetPrice: manualBuyPrice },
                                                    updatedAt: now
                                                };
                                                map[symKey] = nextEntry;
                                                try {
                                                    localStorage.setItem('fair_value_params_map', JSON.stringify(map));
                                                } catch {}

                                                if (manualFv > 0) setFairValue(manualFv.toFixed(2));
                                                if (manualBuyPrice && manualBuyPrice > 0) setTargetPrice(manualBuyPrice.toFixed(2));

                                                if (currentStockObj) {
                                                    updateStock(currentStockObj.id, {
                                                        fairValueParams: nextEntry,
                                                        ...(manualFv > 0 ? { fairValue: manualFv } : {}),
                                                        ...(manualBuyPrice && manualBuyPrice > 0 ? { targetPrice: manualBuyPrice, targetPriceType: 'manual' } : { targetPriceType: 'manual' })
                                                    });
                                                }
                                            } else {
                                                const targetSmartParams =
                                                    nextMode === 'quality'
                                                        ? smartAutoQuality
                                                        : nextMode === 'risk'
                                                            ? smartAutoRisk
                                                            : smartAutoConservative;

                                                const manualBackupToSave = currentMode === 'manual' ? {
                                                    ...(existingBackup || activeParams || smartAutoConservative),
                                                    ...(!isNaN(parsedFv) && parsedFv > 0 ? { manualFairValue: parsedFv } : {}),
                                                    ...(targetPrice ? { manualTargetPrice: parseFloat(targetPrice.replace(',', '.')) } : {}),
                                                    updatedAt: now
                                                } : existingBackup;

                                                const dcfNext = calculateDcfFairValue(targetSmartParams, effectivePrice);
                                                const newFv = parseFloat(dcfNext.fairValue.toFixed(2));
                                                const nextEntry = {
                                                    ...targetSmartParams,
                                                    isCustom: false,
                                                    valuationMode: nextMode,
                                                    ...(manualBackupToSave ? { customBackup: manualBackupToSave } : {}),
                                                    updatedAt: now
                                                };
                                                map[symKey] = nextEntry;
                                                try {
                                                    localStorage.setItem('fair_value_params_map', JSON.stringify(map));
                                                } catch {
                                                    // ignore
                                                }
                                                if (newFv > 0) {
                                                    setFairValue(newFv.toFixed(2));
                                                }
                                                const newNextBuyPrice = parseFloat((newFv * (1 - targetSmartParams.mos / 100)).toFixed(2));
                                                if (shouldAutoSyncLimit && newNextBuyPrice > 0) {
                                                    setTargetPrice(newNextBuyPrice.toFixed(2));
                                                }
                                                if (currentStockObj) {
                                                    updateStock(currentStockObj.id, {
                                                        ...(newFv > 0 ? { fairValue: newFv } : {}),
                                                        targetPriceType: nextMode,
                                                        ...(shouldAutoSyncLimit && newNextBuyPrice > 0 ? { targetPrice: newNextBuyPrice } : {}),
                                                        fairValueParams: nextEntry
                                                    });
                                                }
                                            }
                                            setFvModeTick(t => t + 1);
                                        };

                                        const modeMeta = {
                                            conservative: {
                                                label: 'Sicherheit (A)',
                                                shortLabel: 'Sicherheit A',
                                                nextTitle: 'Sicherheit (A): Klick für Wechsel zu Qualität (B)',
                                                badge: 'text-blue-400 bg-blue-500/15 border-blue-500/40',
                                                toggleBtn: 'text-blue-400 bg-blue-500/15 hover:bg-blue-500/25 border-blue-500/40',
                                                syncBtn: 'text-blue-400/90 hover:text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 border-blue-500/30',
                                                input: 'border-blue-500/60 focus:border-blue-400 text-blue-400 bg-blue-500/5',
                                                fvInput: 'border-blue-500/60 hover:border-blue-400 text-blue-400 bg-blue-500/5',
                                                targetType: 'conservative' as const,
                                            },
                                            quality: {
                                                label: 'Qualität (B)',
                                                shortLabel: 'Qualität B',
                                                nextTitle: 'Qualität (B): Klick für Wechsel zu Risiko-Abschlag (C)',
                                                badge: 'text-purple-400 bg-purple-500/15 border-purple-500/40',
                                                toggleBtn: 'text-purple-400 bg-purple-500/15 hover:bg-purple-500/25 border-purple-500/40',
                                                syncBtn: 'text-purple-400/90 hover:text-purple-300 bg-purple-500/10 hover:bg-purple-500/20 border-purple-500/30',
                                                input: 'border-purple-500/60 focus:border-purple-400 text-purple-400 bg-purple-500/5',
                                                fvInput: 'border-purple-500/60 hover:border-purple-400 text-purple-400 bg-purple-500/5',
                                                targetType: 'quality' as const,
                                            },
                                            risk: {
                                                label: 'Risiko-Abschlag (C)',
                                                shortLabel: 'Risiko-Abschlag C',
                                                nextTitle: 'Risiko-Abschlag (C): Klick für Wechsel zu Sicherheit (A)',
                                                badge: 'text-amber-400 bg-amber-500/15 border-amber-500/40',
                                                toggleBtn: 'text-amber-400 bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40',
                                                syncBtn: 'text-amber-400/90 hover:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/30',
                                                input: 'border-amber-500/60 focus:border-amber-400 text-amber-400 bg-amber-500/5',
                                                fvInput: 'border-amber-500/60 hover:border-amber-400 text-amber-400 bg-amber-500/5',
                                                targetType: 'risk' as const,
                                            },
                                            manual: {
                                                label: 'Manuell',
                                                shortLabel: 'Manuell',
                                                nextTitle: 'Manuell: Klick für Wechsel zu Sicherheit (A)',
                                                badge: 'text-pink-400 bg-pink-500/15 border-pink-500/40',
                                                toggleBtn: 'text-pink-400 bg-pink-500/15 hover:bg-pink-500/25 border-pink-500/40',
                                                syncBtn: 'text-pink-400/90 hover:text-pink-300 bg-pink-500/10 hover:bg-pink-500/20 border-pink-500/30',
                                                input: 'border-pink-500/60 focus:border-pink-400 text-pink-400 bg-pink-500/5',
                                                fvInput: 'border-pink-500/60 hover:border-pink-400 text-pink-400 bg-pink-500/5',
                                                targetType: 'manual' as const,
                                            },
                                        }[currentMode];

                                        return (
                                            <>
                                                {/* Kauflimit */}
                                                <div className="flex flex-col h-full gap-2">
                                                    <div className="flex justify-between items-center min-h-[28px] gap-2 flex-wrap">
                                                        <div className="flex items-center gap-2">
                                                            <label className="text-sm font-medium">Kauflimit</label>
                                                            {hasCustomTarget && !isModelBuyPriceActive && (
                                                                isFairValueTargetActive ? (
                                                                    <span className={cn(
                                                                        "h-7 px-2 text-xs font-semibold rounded-md border inline-flex items-center justify-center leading-none py-0 gap-1 shadow-xs",
                                                                        modeMeta.badge
                                                                    )}>
                                                                        <Check className="size-3 shrink-0" />
                                                                        <span>{parsedTarget.toFixed(2)} Aktiv Fairer Wert {currentMode === 'risk' ? 'C' : currentMode === 'quality' ? 'B' : 'A'}</span>
                                                                    </span>
                                                                ) : (
                                                                    <span className="h-7 px-2 text-xs font-semibold rounded-md bg-pink-500/15 text-pink-400 border border-pink-500/30 inline-flex items-center justify-center leading-none py-0 gap-1 shadow-xs">
                                                                        <Check className="size-3 shrink-0" />
                                                                        <span>{parsedTarget.toFixed(2)} Aktiv Manuell</span>
                                                                    </span>
                                                                )
                                                            )}
                                                        </div>
                                                        {calcBuyPrice !== null && (
                                                            isModelBuyPriceActive ? (
                                                                <div className={cn(
                                                                    "h-7 px-2.5 py-1 text-xs font-semibold rounded-lg border flex items-center gap-1.5 shadow-sm",
                                                                    modeMeta.badge
                                                                )}>
                                                                    <Check className="size-3.5 shrink-0" />
                                                                    <span>{(hasCustomTarget ? parsedTarget : calcBuyPrice).toFixed(2)} Aktiv ({modeMeta.shortLabel})</span>
                                                                </div>
                                                            ) : (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        const val = calcBuyPrice.toFixed(2);
                                                                        setTargetPrice(val);
                                                                        if (currentStockObj) {
                                                                            updateStock(currentStockObj.id, {
                                                                                targetPrice: parseFloat(val),
                                                                                targetPriceType: modeMeta.targetType
                                                                            });
                                                                        }
                                                                    }}
                                                                    className={cn(
                                                                        "h-7 px-2.5 py-1 text-xs font-semibold rounded-lg border transition-all flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95",
                                                                        modeMeta.syncBtn
                                                                    )}
                                                                    title={`Klick: Berechneten Kaufpreis (${calcBuyPrice.toFixed(2)}) als Kauflimit übernehmen`}
                                                                >
                                                                    <Sparkles className="size-3.5 shrink-0" />
                                                                    <span>Kaufpreis ({calcBuyPrice.toFixed(2)}) übernehmen</span>
                                                                </button>
                                                            )
                                                        )}
                                                    </div>
                                                    <input
                                                        type="text"
                                                        inputMode="decimal"
                                                        autoComplete="off"
                                                        placeholder="z.B. 800 (beliebiger eigener Wert)"
                                                        value={targetPrice}
                                                        onChange={(e) => setTargetPrice(e.target.value)}
                                                        onBlur={() => {
                                                            const val = parseFloat(targetPrice.replace(',', '.'));
                                                            if (!isNaN(val) && val > 0) {
                                                                setTargetPrice(val.toFixed(2));
                                                                if (currentStockObj) {
                                                                    const isModelMatch = calcBuyPrice !== null && Math.abs(val - calcBuyPrice) <= 0.05;
                                                                    const isFvMatch = effectiveFairValue > 0 && Math.abs(val - effectiveFairValue) <= 0.05;
                                                                    updateStock(currentStockObj.id, {
                                                                        targetPrice: val,
                                                                        targetPriceType: isModelMatch ? modeMeta.targetType : (isFvMatch && currentMode !== 'manual' ? 'fairValue' : 'manual')
                                                                    });
                                                                }
                                                            }
                                                        }}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter') {
                                                                const val = parseFloat(targetPrice.replace(',', '.'));
                                                                if (!isNaN(val) && val > 0) {
                                                                    setTargetPrice(val.toFixed(2));
                                                                    if (currentStockObj) {
                                                                        const isModelMatch = calcBuyPrice !== null && Math.abs(val - calcBuyPrice) <= 0.05;
                                                                        const isFvMatch = effectiveFairValue > 0 && Math.abs(val - effectiveFairValue) <= 0.05;
                                                                        updateStock(currentStockObj.id, {
                                                                            targetPrice: val,
                                                                            targetPriceType: isModelMatch ? modeMeta.targetType : (isFvMatch && currentMode !== 'manual' ? 'fairValue' : 'manual')
                                                                        });
                                                                    }
                                                                }
                                                                (e.target as HTMLElement).blur();
                                                            }
                                                        }}
                                                        onFocus={(e) => e.target.select()}
                                                        className={cn(
                                                            "w-full h-11 px-3 py-2 rounded-lg border text-lg font-mono font-medium mt-auto transition-colors focus:outline-none",
                                                            (isModelBuyPriceActive || isFairValueTargetActive)
                                                                ? modeMeta.input
                                                                : hasCustomTarget
                                                                    ? "border-pink-500/60 focus:border-pink-400 text-pink-400 bg-pink-500/5"
                                                                    : "border-border/80 focus:border-primary text-foreground bg-background"
                                                        )}
                                                    />
                                                </div>

                                                {/* Verkaufslimit */}
                                                <div className="flex flex-col h-full gap-2">
                                                    {(() => {
                                                        const parsedSell = parseFloat((sellLimit || '').replace(',', '.'));
                                                        const hasValidSell = !isNaN(parsedSell) && parsedSell > 0;
                                                        const matchesSavedSell = Boolean(
                                                            hasValidSell &&
                                                            currentStockObj?.sellLimit &&
                                                            Math.abs(parsedSell - currentStockObj.sellLimit) <= 0.01
                                                        );
                                                        const activeSlType = matchesSavedSell
                                                            ? (currentStockObj?.sellLimitType || currentStockObj?.fairValueParams?.sellLimitType || 'manual')
                                                            : 'manual';
                                                        const slBadge =
                                                            activeSlType === 'conservative'
                                                                ? { label: 'Sicherheit A', cls: 'bg-blue-500/15 text-blue-400 border-blue-500/35', input: 'border-blue-500/60 focus:border-blue-400 text-blue-400 bg-blue-500/5' }
                                                                : activeSlType === 'quality'
                                                                    ? { label: 'Qualität B', cls: 'bg-purple-500/15 text-purple-400 border-purple-500/35', input: 'border-purple-500/60 focus:border-purple-400 text-purple-400 bg-purple-500/5' }
                                                                    : activeSlType === 'risk'
                                                                        ? { label: 'Risiko C', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/35', input: 'border-amber-500/60 focus:border-amber-400 text-amber-400 bg-amber-500/5' }
                                                                        : { label: 'Manuell', cls: 'bg-pink-500/15 text-pink-400 border-pink-500/35', input: 'border-pink-500/60 focus:border-pink-400 text-pink-400 bg-pink-500/5' };
                                                        return (
                                                            <>
                                                                <div className="flex justify-between items-center min-h-[28px] gap-2">
                                                                    <label className="text-sm font-medium">Verkaufslimit</label>
                                                                    {hasValidSell && (
                                                                        <span className={cn("h-7 px-2.5 py-0 text-xs font-semibold rounded-lg border inline-flex items-center justify-center leading-none whitespace-nowrap", slBadge.cls)}>
                                                                            {slBadge.label}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <input
                                                                    type="text"
                                                                    inputMode="decimal"
                                                                    autoComplete="off"
                                                                    placeholder="Preis zum Verkauf..."
                                                                    value={sellLimit}
                                                                    onChange={(e) => setSellLimit(e.target.value)}
                                                                    onFocus={(e) => e.target.select()}
                                                                    className={cn(
                                                                        "w-full h-11 px-3 py-2 border rounded-lg text-lg font-mono font-medium mt-auto focus:outline-none transition-colors",
                                                                        hasValidSell
                                                                            ? slBadge.input
                                                                            : "border-border/80 bg-background text-foreground focus:border-primary"
                                                                    )}
                                                                />
                                                            </>
                                                        );
                                                    })()}
                                                </div>

                                                {/* Fairer Wert */}
                                                <div className="flex flex-col h-full gap-2">
                                                    <div className="flex justify-between items-center min-h-[28px]">
                                                        <button
                                                            type="button"
                                                            onClick={() => navigate(`/fair-value?stock=${encodeURIComponent(String(currentStockId || symKey))}`)}
                                                            className="text-sm font-medium hover:text-primary transition-colors cursor-pointer text-left flex items-center gap-1.5"
                                                            title="Zum Fenster Fairer Wert wechseln"
                                                        >
                                                            <span>Fairer Wert</span>
                                                            <ExternalLink className="size-3.5 text-muted-foreground hover:text-primary" />
                                                        </button>
                                                        {((!isNaN(effectiveFairValue) && effectiveFairValue > 0) || (!isNaN(parseFloat(fairValue)) && parseFloat(fairValue) > 0)) && (
                                                            <button
                                                                type="button"
                                                                onClick={handleToggleFvMode}
                                                                className={cn(
                                                                    "h-7 px-2.5 py-1 text-xs font-semibold rounded-lg border transition-all cursor-pointer shadow-sm active:scale-95 flex items-center gap-1.5",
                                                                    modeMeta.toggleBtn
                                                                )}
                                                                title={modeMeta.nextTitle}
                                                            >
                                                                {currentMode === 'conservative' && <ShieldCheck className="size-3.5 shrink-0" />}
                                                                {currentMode === 'quality' && <Sparkles className="size-3.5 shrink-0" />}
                                                                {currentMode === 'risk' && <AlertTriangle className="size-3.5 shrink-0" />}
                                                                {currentMode === 'manual' && <Sliders className="size-3.5 shrink-0" />}
                                                                <span>{modeMeta.label}</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                    <input
                                                        type="text"
                                                        readOnly
                                                        placeholder="Optional"
                                                        value={fairValue || (effectiveFairValue > 0 ? effectiveFairValue.toFixed(2) : '')}
                                                        onClick={() => navigate(`/fair-value?stock=${encodeURIComponent(String(currentStockId || symKey))}`)}
                                                        title="Klicken, um zum Fenster Fairer Wert zu wechseln"
                                                        className={cn(
                                                            "w-full h-11 px-3 py-2 border rounded-lg bg-background text-lg font-mono font-medium mt-auto transition-colors cursor-pointer focus:outline-none",
                                                            !isNaN(parsedFv) && parsedFv > 0
                                                                ? modeMeta.fvInput
                                                                : "border-border/80 text-foreground hover:border-primary/50"
                                                        )}
                                                    />
                                                </div>
                                            </>
                                        );
                                    })()}
                                </div>
                            </div>

                            {/* Dividend Section - Always visible */}
                            <div className="bg-card border border-border rounded-xl p-4 shadow-sm space-y-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="font-semibold text-sm uppercase tracking-wider text-muted-foreground">Dividende</h3>
                                    {frequency === 'none' && (
                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={handleAutoFetchSchedule}
                                                disabled={isFetchingSchedule || (!symbol.trim() && !isin.trim())}
                                                className="h-7 inline-flex items-center justify-center gap-1.5 px-2.5 py-0 rounded-md text-xs font-medium leading-none border bg-blue-600 text-white border-blue-500 hover:bg-blue-500 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                                                title="Automatisch bei DivvyDiary / Yahoo Finance prüfen, ob eine Dividende existiert"
                                            >
                                                <RefreshCw className={cn("size-3.5 shrink-0", isFetchingSchedule && "animate-spin")} />
                                                <span>{isFetchingSchedule ? 'Prüfe...' : 'Dividende prüfen'}</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const cleanIsin = (isin || stock?.isin || '').trim();
                                                    const url = cleanIsin
                                                        ? `https://divvydiary.com/de/${encodeURIComponent(cleanIsin)}`
                                                        : `https://divvydiary.com/de/search?q=${encodeURIComponent(stock?.name || symbol)}`;
                                                    window.open(url, '_blank');
                                                }}
                                                className="h-7 inline-flex items-center justify-center gap-1.5 px-2.5 py-0 rounded-md text-xs font-medium leading-none border bg-secondary text-secondary-foreground border-border hover:bg-secondary/80 transition-colors cursor-pointer whitespace-nowrap"
                                                title="Bei DivvyDiary nachsehen"
                                            >
                                                <ExternalLink className="size-3.5 shrink-0" />
                                                <span>DivvyDiary</span>
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {/* Frequency selector at top */}
                                <div className="space-y-2">
                                    <label className="text-sm font-medium">Ausschüttungsrhythmus</label>
                                    <select
                                        value={frequency}
                                        onChange={(e) => handleFrequencyChange(e.target.value as any)}
                                        className="w-full px-3 py-2 border rounded-md bg-background text-foreground"
                                    >
                                        <option value="none">Keine Dividende</option>
                                        <option value="quarterly">Quartalsweise (4x/Jahr)</option>
                                        <option value="semi-annually">Halbjährlich (2x/Jahr)</option>
                                        <option value="annually">Jährlich (1x/Jahr)</option>
                                        <option value="monthly">Monatlich (12x/Jahr)</option>
                                    </select>
                                </div>

                                {frequency === 'none' && scheduleFeedback && (
                                    <div className="p-3 rounded-lg border border-amber-500/35 bg-amber-500/10 text-xs space-y-0.5">
                                        <p className="font-semibold text-amber-700 dark:text-amber-300">{scheduleFeedback.message}</p>
                                        {scheduleFeedback.detail && (
                                            <p className="text-muted-foreground">{scheduleFeedback.detail}</p>
                                        )}
                                    </div>
                                )}

                                {/* Only show dividend details if frequency is not 'none' */}
                                {frequency !== 'none' && (
                                    <>

                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="space-y-2">
                                                <label className="text-sm font-medium">Rendite %</label>
                                                <div className="space-y-2">
                                                    <input
                                                        type="text"
                                                        inputMode="decimal"
                                                        autoComplete="off"
                                                        step="0.01"
                                                        placeholder="z.B. 3.90"
                                                        value={yieldPercent}
                                                        onChange={(e) => handleYieldChange(e.target.value)}
                                                        onFocus={(e) => e.target.select()}
                                                        className="w-full px-3 py-2 border rounded-md bg-background text-foreground text-lg"
                                                    />
                                                    {(() => {
                                                        const currentPos = positions.find(p => String(p.stockId) === String(currentStockId) || (stock && p.stockId === stock.id));
                                                        const buyPriceAvg = currentPos?.buyPriceAvg;
                                                        const am = parseFloat(amount.replace(',', '.'));
                                                        const factor = getFrequencyFactor(frequency);
                                                        const currentP = getEffectivePrice();

                                                        if (isNaN(am) || am <= 0 || !currentP || currentP <= 0) return null;

                                                        const currentMathYield = (am * factor / currentP) * 100;
                                                        const targetVal = buyPriceAvg && buyPriceAvg > 0 ? buyPriceAvg : (targetPrice ? parseFloat(targetPrice.replace(',', '.')) : stock?.targetPrice);

                                                        if (!targetVal || targetVal <= 0 || Math.abs(currentP - targetVal) < 0.01) {
                                                            // Only show mathematical current yield if no distinct target/buy price exists
                                                            return (
                                                                <div className="flex justify-between items-center px-2 py-1 bg-muted/30 border border-border/50 rounded text-xs">
                                                                    <span className="text-muted-foreground font-medium uppercase tracking-wider">Aktuell (Math.)</span>
                                                                    <span className="text-foreground font-bold font-mono">{currentMathYield.toFixed(2)}%</span>
                                                                </div>
                                                            );
                                                        }

                                                        const targetYield = (am * factor / targetVal) * 100;
                                                        const isEinstand = buyPriceAvg && buyPriceAvg > 0;

                                                        return (
                                                            <div className={cn(
                                                                "mt-2 px-2 py-1 inline-flex items-center gap-2 rounded border text-xs font-mono font-bold",
                                                                isEinstand ? "bg-blue-50 dark:bg-blue-900/20 border-blue-100 dark:border-blue-900/30 text-blue-700 dark:text-blue-300" : "bg-amber-50 dark:bg-amber-900/20 border-amber-100 dark:border-amber-900/30 text-amber-700 dark:text-amber-300"
                                                            )}>
                                                                <span className="uppercase tracking-wider opacity-70">{isEinstand ? 'Rendite (Einstand)' : 'Rendite (Kauflimit)'}</span>
                                                                <span>{targetYield.toFixed(2)}%</span>
                                                            </div>
                                                        );
                                                    })()}
                                                </div>
                                            </div>

                                            <div className="space-y-2">
                                                <label className="text-sm font-medium">Betrag <span className="text-xs text-muted-foreground">({currency === 'GBp' ? 'GBP' : currency})</span></label>
                                                <input
                                                    type="text"
                                                    inputMode="decimal"
                                                    autoComplete="off"
                                                    step="0.01"
                                                    placeholder="z.B. 0.60"
                                                    value={amount}
                                                    onChange={(e) => handleAmountChange(e.target.value)}
                                                    onFocus={(e) => e.target.select()}
                                                    className="w-full px-3 py-2 border rounded-md bg-background text-foreground text-lg"
                                                />
                                            </div>
                                        </div>

                                        <div className="space-y-2">
                                            <label className="text-sm font-medium">Währung</label>
                                            <select
                                                value={currency}
                                                onChange={handleCurrencyChange}
                                                className="w-full px-3 py-2 border rounded-md bg-background text-foreground"
                                            >
                                                <option value="CHF">CHF (Schweizer Franken)</option>
                                                <option value="USD">USD (US Dollar)</option>
                                                <option value="EUR">EUR (Euro)</option>
                                                <option value="GBp">GBp (Britische Pence)</option>
                                                <option value="GBP">GBP (Britische Pfund)</option>
                                            </select>
                                            {(symbol.toUpperCase().endsWith('.AS') || symbol.toUpperCase().endsWith('.DE') || symbol.toUpperCase().endsWith('.PA')) && currency !== 'EUR' && (
                                                <button
                                                    type="button"
                                                    onClick={() => setCurrency('EUR')}
                                                    className="text-xs font-semibold text-blue-500 hover:text-blue-400 mt-1 inline-flex items-center gap-1 cursor-pointer"
                                                >
                                                    <span>💡 Ticker {symbol} handelt in EUR. Klick für Wechsel zu EUR</span>
                                                </button>
                                            )}
                                        </div>


                                        <div className="space-y-2">
                                            <label className="text-sm font-medium">Ausschüttung</label>
                                            <div className="flex bg-muted rounded-lg p-1 border border-border">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        updateStock(currentStockId!, { distributionPolicy: 'distributing' });
                                                    }}
                                                    className={cn(
                                                        "flex-1 px-3 py-2 text-sm font-medium rounded-md transition-all",
                                                        stock?.distributionPolicy !== 'accumulating'
                                                            ? "bg-background text-foreground shadow-sm"
                                                            : "text-muted-foreground hover:text-foreground"
                                                    )}
                                                >
                                                    Ausschüttend
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        updateStock(currentStockId!, { distributionPolicy: 'accumulating' });
                                                    }}
                                                    className={cn(
                                                        "flex-1 px-3 py-2 text-sm font-medium rounded-md transition-all",
                                                        stock?.distributionPolicy === 'accumulating'
                                                            ? "bg-background text-foreground shadow-sm"
                                                            : "text-muted-foreground hover:text-foreground"
                                                    )}
                                                >
                                                    Thesaurierend
                                                </button>
                                            </div>
                                        </div>

                                        {/* Quellensteuer (Withholding Tax) */}
                                        <div className="bg-muted/40 border border-border/80 rounded-xl p-4 space-y-3">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-sm font-semibold text-foreground">Quellensteuer</span>
                                                    {(() => {
                                                        const detectedCountry = detectStockCountry(stock);
                                                        const info = COUNTRY_TAX_RATES[detectedCountry];
                                                        if (!info) return null;
                                                        return (
                                                            <span className="text-xs px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium flex items-center gap-1">
                                                                <span>{info.flag}</span>
                                                                <span>{info.countryName} Standard: {info.rate}%</span>
                                                            </span>
                                                        );
                                                    })()}
                                                </div>
                                                <span className="text-xs text-muted-foreground">
                                                    {withholdingTaxRate.trim() === '' ? 'Automatisch ermittelt' : 'Manuell angepasst'}
                                                </span>
                                            </div>

                                            <div className="space-y-2">
                                                <div className="flex items-center gap-2">
                                                    <div className="relative flex-1">
                                                        <input
                                                            type="text"
                                                            inputMode="decimal"
                                                            step="0.01"
                                                            placeholder={`z.B. ${getWithholdingTaxRate(stock)}`}
                                                            value={withholdingTaxRate}
                                                            onChange={(e) => {
                                                                setIsDirty(true);
                                                                setWithholdingTaxRate(e.target.value);
                                                            }}
                                                            className="w-full px-3 py-2 border rounded-md bg-background text-foreground pr-8 text-base font-mono"
                                                        />
                                                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground font-bold text-sm">%</span>
                                                    </div>
                                                    {withholdingTaxRate.trim() !== '' && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setIsDirty(true);
                                                                setWithholdingTaxRate('');
                                                            }}
                                                            className="px-2.5 py-2 text-xs font-medium border border-border rounded-md hover:bg-muted text-muted-foreground hover:text-foreground"
                                                            title="Auf Landes-Standard zurücksetzen"
                                                        >
                                                            Auto ({getWithholdingTaxRate({ ...stock, withholdingTaxRate: undefined })}%)
                                                        </button>
                                                    )}
                                                </div>

                                                {/* Presets */}
                                                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                                    <span className="text-xs text-muted-foreground mr-1">Vorgaben:</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => { setIsDirty(true); setWithholdingTaxRate('15'); }}
                                                        className={cn(
                                                            "px-2 py-1 text-xs rounded border transition-all",
                                                            withholdingTaxRate === '15' ? "bg-primary text-primary-foreground border-primary font-bold" : "bg-background border-border text-foreground hover:bg-muted"
                                                        )}
                                                    >
                                                        🇺🇸 15% (USA W-8BEN)
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => { setIsDirty(true); setWithholdingTaxRate('30'); }}
                                                        className={cn(
                                                            "px-2 py-1 text-xs rounded border transition-all",
                                                            withholdingTaxRate === '30' ? "bg-primary text-primary-foreground border-primary font-bold" : "bg-background border-border text-foreground hover:bg-muted"
                                                        )}
                                                    >
                                                        🇺🇸 30% (USA Standard)
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => { setIsDirty(true); setWithholdingTaxRate('35'); }}
                                                        className={cn(
                                                            "px-2 py-1 text-xs rounded border transition-all",
                                                            withholdingTaxRate === '35' ? "bg-primary text-primary-foreground border-primary font-bold" : "bg-background border-border text-foreground hover:bg-muted"
                                                        )}
                                                    >
                                                        🇨🇭 35% (CH VSt)
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => { setIsDirty(true); setWithholdingTaxRate('0'); }}
                                                        className={cn(
                                                            "px-2 py-1 text-xs rounded border transition-all",
                                                            withholdingTaxRate === '0' ? "bg-primary text-primary-foreground border-primary font-bold" : "bg-background border-border text-foreground hover:bg-muted"
                                                        )}
                                                    >
                                                        🇬🇧 0% (UK / IE)
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => { setIsDirty(true); setWithholdingTaxRate('26.375'); }}
                                                        className={cn(
                                                            "px-2 py-1 text-xs rounded border transition-all",
                                                            withholdingTaxRate === '26.375' ? "bg-primary text-primary-foreground border-primary font-bold" : "bg-background border-border text-foreground hover:bg-muted"
                                                        )}
                                                    >
                                                        🇩🇪 26.4% (DE)
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => { setIsDirty(true); setWithholdingTaxRate('25'); }}
                                                        className={cn(
                                                            "px-2 py-1 text-xs rounded border transition-all",
                                                            withholdingTaxRate === '25' ? "bg-primary text-primary-foreground border-primary font-bold" : "bg-background border-border text-foreground hover:bg-muted"
                                                        )}
                                                    >
                                                        🇫🇷 25% (FR)
                                                    </button>
                                                </div>
                                            </div>

                                            {/* Live Net Calculation Preview */}
                                            {(() => {
                                                const am = parseFloat(amount.replace(',', '.'));
                                                if (isNaN(am) || am <= 0) return null;
                                                const taxRate = withholdingTaxRate.trim() !== '' ? parseFloat(withholdingTaxRate.replace(',', '.')) : getWithholdingTaxRate(stock);
                                                if (isNaN(taxRate)) return null;

                                                const currentPos = positions.find(p => (stock && p.stockId === stock.id) || p.id === rawId);
                                                const effectiveShares = currentPos?.shares || 1;
                                                const totalGrossNative = am * effectiveShares;
                                                const taxNative = totalGrossNative * (taxRate / 100);
                                                const totalNetNative = totalGrossNative - taxNative;
                                                const curr = currency === 'GBp' ? 'GBP' : currency;
                                                const totalNetCHF = convertToCHF(totalNetNative, curr);

                                                return (
                                                    <div className="mt-3 p-3 bg-background rounded-lg border border-border/80 text-xs space-y-1.5">
                                                        <div className="flex justify-between items-center text-muted-foreground">
                                                            <span>Brutto {currentPos?.shares ? `(${currentPos.shares} Anteile)` : '(1 Anteil)'}:</span>
                                                            <span className="font-mono font-semibold text-foreground">{totalGrossNative.toFixed(2)} {curr}</span>
                                                        </div>
                                                        <div className="flex justify-between items-center text-red-500 dark:text-red-400">
                                                            <span>Abzug Quellensteuer ({taxRate}%):</span>
                                                            <span className="font-mono font-semibold">-{taxNative.toFixed(2)} {curr}</span>
                                                        </div>
                                                        <div className="h-px bg-border my-1" />
                                                        <div className="flex justify-between items-center font-bold text-sm">
                                                            <span className="text-foreground">Netto-Gutschrift:</span>
                                                            <div className="text-right">
                                                                <span className="font-mono text-green-600 dark:text-green-400">{totalNetNative.toFixed(2)} {curr}</span>
                                                                {curr !== 'CHF' && (
                                                                    <span className="block text-xs text-muted-foreground font-mono">≈ {totalNetCHF.toFixed(2)} CHF</span>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>
                                                );
                                            })()}
                                        </div>

                                        {amount && !isNaN(parseFloat(amount)) && (
                                            <div className="p-4 bg-muted/50 rounded-lg text-center border border-border">
                                                <p className="text-sm font-medium text-muted-foreground">Erwartete Jahresausschüttung</p>
                                                <p className="text-2xl font-bold text-foreground mt-1">
                                                    {(parseFloat(amount.replace(',', '.')) * getFrequencyFactor(frequency)).toFixed(2)} {currency === 'GBp' ? 'GBP' : currency}
                                                </p>
                                                {currency === 'GBp' && (
                                                    <p className="text-sm text-muted-foreground mt-1">
                                                        ≈ {((parseFloat(amount.replace(',', '.')) * getFrequencyFactor(frequency)) / 100).toFixed(2)} GBP (Pfund)
                                                    </p>
                                                )}
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>

                            <div className="pt-2">
                                <button
                                    form="dividend-form"
                                    type="submit"
                                    className={cn(
                                        "w-full px-4 py-3.5 text-base sm:text-lg font-bold rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer",
                                        isSavedFeedback
                                            ? "bg-emerald-600 text-white ring-2 ring-emerald-400"
                                            : "bg-primary text-primary-foreground hover:bg-primary/90 shadow-primary/25"
                                    )}
                                    title="Alles speichern [Strg + S]"
                                >
                                    {isSavedFeedback ? (
                                        <>
                                            <Check className="size-5 stroke-[3]" />
                                            <span>Gespeichert!</span>
                                        </>
                                    ) : (
                                        <>
                                            <Save className="size-5" />
                                            <span>{isDirty ? "Alle Änderungen speichern" : "Speichern"}</span>
                                        </>
                                    )}
                                </button>
                            </div>

                            {/* Dates Section - Only show if frequency is not 'none' */}
                            {frequency !== 'none' && (() => {
                                const termineBtnBase = "h-7 inline-flex items-center justify-center gap-1.5 px-2.5 py-0 rounded-md text-xs font-medium leading-none border transition-colors whitespace-nowrap";
                                const todayMidnight = new Date();
                                todayMidnight.setHours(0, 0, 0, 0);
                                const getDaysFromToday = (iso?: string): number | null => {
                                    if (!iso) return null;
                                    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
                                    if (!m) return null;
                                    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
                                    return Math.round((d.getTime() - todayMidnight.getTime()) / 86400000);
                                };

                                const renderExDateBadges = (idx: number, exDateStr?: string, payDateStr?: string) => {
                                    const exDays = getDaysFromToday(exDateStr);
                                    const payDays = getDaysFromToday(payDateStr);
                                    const src = slotSources[idx];

                                    return (
                                        <>
                                            {exDays !== null && exDays < 0 && (
                                                <span
                                                    className={cn(
                                                        "inline-flex items-center px-1.5 py-0.5 rounded text-xs font-semibold leading-none border",
                                                        payDays !== null && payDays >= 0
                                                            ? "bg-[#e61919] dark:bg-[#ff2424] text-white border-[#e61919] dark:border-[#ff2424]"
                                                            : "bg-muted text-muted-foreground border-border"
                                                    )}
                                                    title={payDays !== null && payDays >= 0 ? 'Ex-Tag vorbei — Auszahlung steht noch aus' : 'Ex-Tag liegt in der Vergangenheit'}
                                                >
                                                    Vorbei
                                                </span>
                                            )}
                                            {exDays === 0 && (
                                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-semibold leading-none bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/40">
                                                    Heute
                                                </span>
                                            )}
                                            {exDays !== null && exDays > 0 && (
                                                <span
                                                    className={cn(
                                                        "inline-flex items-center px-1.5 py-0.5 rounded text-xs font-semibold leading-none border tabular-nums",
                                                        exDays <= 14
                                                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35"
                                                            : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                                                    )}
                                                    title={`Ex-Tag in ${exDays} Tagen`}
                                                >
                                                    In {exDays} T
                                                </span>
                                            )}
                                            {src === 'official' && (exDays === null || exDays >= 0) && (
                                                <span
                                                    className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-semibold leading-none bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30"
                                                    title="Offiziell gemeldeter Termin"
                                                >
                                                    Offiziell
                                                </span>
                                            )}
                                            {src === 'history' && (exDays === null || exDays >= 0) && (
                                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium leading-none bg-sky-500/15 text-sky-600 dark:text-sky-400 border border-sky-500/30">
                                                    Bestätigt
                                                </span>
                                            )}
                                            {src === 'projected' && (exDays === null || exDays >= 0) && (
                                                <span
                                                    className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium leading-none bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
                                                    title="Kommender Termin — aus Vorjahr geschätzt"
                                                >
                                                    Geschätzt
                                                </span>
                                            )}
                                        </>
                                    );
                                };

                                const renderPayDateBadges = (exDateStr?: string, payDateStr?: string) => {
                                    const exDays = getDaysFromToday(exDateStr);
                                    const payDays = getDaysFromToday(payDateStr);
                                    if (payDays === null) return null;
                                    if (payDays < 0) {
                                        return (
                                            <span
                                                className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-semibold leading-none bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30"
                                                title="Zahltag liegt in der Vergangenheit — bereits ausbezahlt"
                                            >
                                                Bezahlt
                                            </span>
                                        );
                                    }
                                    if (exDays !== null && exDays < 0) {
                                        return (
                                            <span
                                                className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-semibold leading-none bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35 tabular-nums"
                                                title="Ex-Tag vorbei — Auszahlung steht bevor"
                                            >
                                                {payDays === 0 ? 'Zahltag heute' : `Ausstehend · in ${payDays} T`}
                                            </span>
                                        );
                                    }
                                    return null;
                                };
                                const divvyUrl = isin.trim()
                                    ? `https://divvydiary.com/symbols/${encodeURIComponent(isin.trim().toUpperCase())}`
                                    : `https://divvydiary.com/de/alle-wertpapiere`;

                                return (
                                <div id="section-termine" className="bg-card border border-border rounded-xl p-4 shadow-sm space-y-4 scroll-mt-20">
                                    <div className="flex flex-wrap justify-between items-center gap-2">
                                        <h3 className="font-semibold text-sm uppercase tracking-wider text-muted-foreground">Termine</h3>
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            {(symbol || stock?.symbol || isin.trim()) && (
                                                <button
                                                    type="button"
                                                    onClick={handleAutoFetchSchedule}
                                                    disabled={isFetchingSchedule}
                                                    className={cn(
                                                        termineBtnBase,
                                                        isFetchingSchedule
                                                            ? "bg-muted text-muted-foreground border-border cursor-wait"
                                                            : "bg-blue-600 hover:bg-blue-700 text-white border-blue-600 shadow-sm"
                                                    )}
                                                    title="Termine automatisch über DivvyDiary (mit ISIN & API-Key) oder Yahoo Finance laden"
                                                >
                                                    <RefreshCw className={cn("size-3.5 shrink-0", isFetchingSchedule && "animate-spin")} />
                                                    <span>{isFetchingSchedule ? 'Lade Termine...' : 'Termine automatisch laden'}</span>
                                                </button>
                                            )}
                                            <a
                                                href={divvyUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className={cn(
                                                    termineBtnBase,
                                                    "text-sky-700 dark:text-sky-300 bg-sky-50 hover:bg-sky-100 dark:bg-sky-900/30 dark:hover:bg-sky-900/50 border-sky-200 dark:border-sky-800/60"
                                                )}
                                                title={isin.trim()
                                                    ? `Direkt zu ${isin.trim().toUpperCase()} auf DivvyDiary öffnen`
                                                    : 'DivvyDiary Wertpapier-Übersicht öffnen (ISIN oben eintragen für Direktlink)'}
                                            >
                                                <ExternalLink className="size-3.5 shrink-0" />
                                                <span>DivvyDiary</span>
                                            </a>
                                            {frequency === 'quarterly' && (
                                                <button
                                                    type="button"
                                                    onClick={handleSetVanguardSchedule}
                                                    className={cn(
                                                        termineBtnBase,
                                                        "text-blue-600 hover:text-blue-700 dark:text-blue-400 bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/30 border-blue-200 dark:border-blue-800/50"
                                                    )}
                                                    title="Vanguard Standard-Quartale März, Juni, Sept, Dez eintragen"
                                                >
                                                    <Calendar className="size-3.5 shrink-0" />
                                                    <span>Vanguard-Quartale</span>
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={handleAutoFillExDates}
                                                className={cn(
                                                    termineBtnBase,
                                                    "text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-900/30 border-emerald-200 dark:border-emerald-800/50"
                                                )}
                                                title="Ex-Tage automatisch 14 Tage vor den eingetragenen Zahltagen berechnen"
                                            >
                                                <Sparkles className="size-3.5 shrink-0" />
                                                <span>Ex-Tage ±14 T</span>
                                            </button>
                                            {symbol && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const year = new Date().getFullYear();
                                                        window.open(`https://www.google.com/search?q=${encodeURIComponent(symbol)}+dividend+dates+${year}+${year + 1}`, '_blank');
                                                    }}
                                                    className={cn(
                                                        termineBtnBase,
                                                        "text-primary hover:text-primary/80 bg-primary/10 hover:bg-primary/15 border-primary/20"
                                                    )}
                                                    title="Auf Google nach Dividenden-Terminen suchen"
                                                >
                                                    <Search className="size-3.5 shrink-0" />
                                                    <span>Google</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {scheduleFeedback && (
                                        <div className={cn(
                                            "rounded-lg px-3 py-2.5 text-xs border space-y-2",
                                            scheduleFeedback.type === 'success'
                                                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                                                : "bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300"
                                        )}>
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="space-y-0.5">
                                                    <div className="font-semibold">{scheduleFeedback.message}</div>
                                                    {scheduleFeedback.detail && (
                                                        <div className="text-muted-foreground">{scheduleFeedback.detail}</div>
                                                    )}
                                                    {scheduleFeedback.hint && (
                                                        <div className="text-sky-700 dark:text-sky-300 pt-0.5 flex flex-wrap items-center gap-2">
                                                            <span>{scheduleFeedback.hint}</span>
                                                            {!getDivvyDiaryApiKey() && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => navigate('/settings')}
                                                                    className="underline font-semibold hover:opacity-80"
                                                                >
                                                                    Zu Einstellungen
                                                                </button>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                                {scheduleFeedback.type === 'success' && isDirty && (
                                                    <span className="font-medium text-emerald-700 dark:text-emerald-300">
                                                        Noch nicht gespeichert
                                                    </span>
                                                )}
                                            </div>
                                            {scheduleFeedback.recentHistory && scheduleFeedback.recentHistory.length > 0 && (
                                                <div className="pt-1.5 border-t border-emerald-500/20 space-y-1">
                                                    <div className="text-muted-foreground font-medium">
                                                        {scheduleFeedback.provider === 'divvydiary'
                                                            ? 'Letzte echte DivvyDiary-Ex-Tage:'
                                                            : 'Letzte echte Yahoo-Ex-Tage:'}
                                                    </div>
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {scheduleFeedback.recentHistory.map((item, idx) => {
                                                            const [y, m, d] = item.exDate.split('-');
                                                            const formattedDate = (d && m && y) ? `${d}.${m}.${y}` : item.exDate;
                                                            const cur = scheduleFeedback.historyCurrency || '';
                                                            return (
                                                                <span
                                                                    key={`${item.exDate}-${idx}`}
                                                                    className={cn(
                                                                        "inline-flex items-center gap-1 px-2 py-0.5 rounded border text-xs tabular-nums",
                                                                        item.isLikelySpecial
                                                                            ? "bg-amber-500/15 border-amber-500/35 text-amber-800 dark:text-amber-200"
                                                                            : "bg-background/70 border-border text-foreground"
                                                                    )}
                                                                    title={item.isLikelySpecial ? 'Abweichender Termin oder Betrag — mögliche Sonderdividende' : 'Reguläre Yahoo-Ausschüttung'}
                                                                >
                                                                    <span>{formattedDate}</span>
                                                                    {item.amount > 0 && (
                                                                        <span className="text-muted-foreground">
                                                                            {item.amount.toFixed(2)}{cur ? ` ${cur}` : ''}
                                                                        </span>
                                                                    )}
                                                                    {item.isLikelySpecial && (
                                                                        <span className="font-semibold text-amber-700 dark:text-amber-300">Sonder?</span>
                                                                    )}
                                                                </span>
                                                            );
                                                        })}
                                                    </div>
                                                    {scheduleFeedback.hasSpecialDividendHint && (
                                                        <div className="text-amber-700 dark:text-amber-300 pt-0.5">
                                                            Mögliche Sonderdividende erkannt — Sonderdividenden werden nicht in den regulären Jahresplan übernommen.
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    <div className="grid grid-cols-2 gap-4 text-xs text-muted-foreground border-b border-border/50 pb-2">
                                        <div>
                                            <span className="font-semibold text-foreground">Links · Ex-Tag</span> — Stichtag für Dividenden-Anspruch
                                        </div>
                                        <div>
                                            <span className="font-semibold text-foreground">Rechts · Zahltag</span> — Gutschrift auf deinem Konto
                                        </div>
                                    </div>

                                    {(frequency === 'quarterly' || frequency === 'semi-annually') ? (
                                        <div className="space-y-4">
                                            {quarterlyDates.slice(0, frequency === 'semi-annually' ? 2 : 4).map((date, idx) => (
                                                <div key={idx} className="grid grid-cols-2 gap-4 pb-4 border-b border-border/50 last:border-0 last:pb-0">
                                                    <div className="space-y-1">
                                                        <div className="flex justify-between items-center gap-1.5">
                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                <label className="text-xs text-muted-foreground font-medium uppercase">
                                                                    {frequency === 'quarterly' ? `Q${idx + 1}` : `${idx + 1}.`} Ex-Datum
                                                                </label>
                                                                {renderExDateBadges(idx, date.exDate, date.payDate)}
                                                            </div>
                                                            {date.exDate && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleQuarterlyDateChange(idx, 'exDate', '')}
                                                                    className="text-muted-foreground hover:text-red-500 transition-colors p-0.5"
                                                                    title="Datum löschen"
                                                                >
                                                                    <Trash2 className="size-3" />
                                                                </button>
                                                            )}
                                                        </div>
                                                        <input
                                                            type="date"
                                                            value={sanitizeDateYear(date.exDate)}
                                                            onChange={(e) => handleQuarterlyDateChange(idx, 'exDate', e.target.value)}
                                                            className="w-full px-2 py-2 text-sm border rounded bg-background"
                                                        />
                                                    </div>
                                                    <div className="space-y-1">
                                                        <div className="flex justify-between items-center gap-1.5">
                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                <label className="text-xs text-muted-foreground font-medium uppercase">
                                                                    {frequency === 'quarterly' ? `Q${idx + 1}` : `${idx + 1}.`} Zahl-Datum
                                                                </label>
                                                                {renderPayDateBadges(date.exDate, date.payDate)}
                                                                {slotExtraPayDates[idx]?.map((extraIso, eIdx) => {
                                                                    const [ey, em, ed] = extraIso.split('-');
                                                                    const fmt = (ed && em && ey) ? `${ed}.${em}.${ey}` : extraIso;
                                                                    return (
                                                                        <span
                                                                            key={extraIso}
                                                                            className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium leading-none bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 tabular-nums"
                                                                            title="Aufgeteilte Auszahlung in mehrere Tranchen zum selben Ex-Tag"
                                                                        >
                                                                            + {eIdx + 2}. Tranche {fmt}
                                                                        </span>
                                                                    );
                                                                })}
                                                            </div>
                                                            {date.payDate && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleQuarterlyDateChange(idx, 'payDate', '')}
                                                                    className="text-muted-foreground hover:text-red-500 transition-colors p-0.5"
                                                                    title="Datum löschen"
                                                                >
                                                                    <Trash2 className="size-3" />
                                                                </button>
                                                            )}
                                                        </div>
                                                        <input
                                                            type="date"
                                                            value={sanitizeDateYear(date.payDate, date.exDate)}
                                                            onChange={(e) => handleQuarterlyDateChange(idx, 'payDate', e.target.value)}
                                                            className="w-full px-2 py-2 text-sm border rounded bg-background"
                                                        />
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="space-y-2">
                                                <div className="flex justify-between items-center gap-1.5">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <label className="text-sm font-medium">Ex-Datum</label>
                                                        {renderExDateBadges(0, exDate, payDate)}
                                                    </div>
                                                    {exDate && (
                                                        <button
                                                            type="button"
                                                            onClick={() => { setExDate(''); setIsDirty(true); }}
                                                            className="text-muted-foreground hover:text-red-500 transition-colors p-0.5"
                                                            title="Datum löschen"
                                                        >
                                                            <Trash2 className="size-3" />
                                                        </button>
                                                    )}
                                                </div>
                                                <input
                                                    type="date"
                                                    value={sanitizeDateYear(exDate)}
                                                    onChange={(e) => {
                                                        setExDate(e.target.value);
                                                        setSlotSources({});
                                                        setIsDirty(true);
                                                    }}
                                                    className="w-full px-3 py-2 border rounded-md bg-background text-foreground"
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <div className="flex justify-between items-center gap-1.5">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <label className="text-sm font-medium">Zahl-Datum</label>
                                                        {renderPayDateBadges(exDate, payDate)}
                                                    </div>
                                                    {payDate && (
                                                        <button
                                                            type="button"
                                                            onClick={() => { setPayDate(''); setIsDirty(true); }}
                                                            className="text-muted-foreground hover:text-red-500 transition-colors p-0.5"
                                                            title="Datum löschen"
                                                        >
                                                            <Trash2 className="size-3" />
                                                        </button>
                                                    )}
                                                </div>
                                                <input
                                                    type="date"
                                                    value={sanitizeDateYear(payDate, exDate)}
                                                    onChange={(e) => {
                                                        setPayDate(e.target.value);
                                                        setSlotSources({});
                                                        setIsDirty(true);
                                                    }}
                                                    className="w-full px-3 py-2 border rounded-md bg-background text-foreground"
                                                />
                                            </div>
                                        </div>
                                    )}
                                </div>
                                );
                            })()}
                        </>
                    )}
                </form>
            </div>

            {/* Modal: Ungespeicherte Änderungen beim Klick auf Zurück */}
            {showUnsavedModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
                    <div className="bg-card border border-border rounded-2xl p-6 shadow-2xl max-w-sm w-full space-y-4">
                        <div className="flex items-center gap-3 text-amber-500">
                            <AlertTriangle className="size-6 shrink-0" />
                            <h3 className="text-lg font-bold text-foreground">Änderungen speichern?</h3>
                        </div>
                        <p className="text-sm text-muted-foreground leading-relaxed">
                            Sie haben Änderungen an <strong>{stock?.name || 'dieser Position'}</strong> vorgenommen. Möchten Sie diese vor dem Verlassen speichern?
                        </p>
                        <div className="flex flex-col gap-2 pt-2">
                            <button
                                type="button"
                                onClick={(e) => {
                                    handleSubmit(e);
                                    setIsDirty(false);
                                    setShowUnsavedModal(false);
                                    navigate(-1);
                                }}
                                className="w-full py-2.5 px-4 bg-primary text-primary-foreground hover:bg-primary/90 font-semibold text-sm rounded-xl transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                            >
                                <Save className="size-4" />
                                <span>Speichern & Zurück</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setIsDirty(false);
                                    setShowUnsavedModal(false);
                                    navigate(-1);
                                }}
                                className="w-full py-2 px-4 bg-muted hover:bg-muted/80 text-foreground font-medium text-sm rounded-xl transition-colors cursor-pointer"
                            >
                                Verwerfen
                            </button>
                            <button
                                type="button"
                                onClick={() => setShowUnsavedModal(false)}
                                className="w-full py-1.5 px-4 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                            >
                                Abbrechen
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
