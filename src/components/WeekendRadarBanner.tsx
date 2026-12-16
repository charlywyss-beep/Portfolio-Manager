import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Zap, TrendingUp, TrendingDown, ChevronDown, ChevronUp, ArrowRight } from 'lucide-react';
import { usePortfolioData } from '../hooks/usePortfolioData';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { convertToCHF } from '../utils/currency';
import { InfoHelp } from './InfoHelp';
import { cn } from '../utils';
import { fetchStockQuotes, fetchStockHistory, type ChartDataPoint } from '../services/yahoo-finance';

interface RadarQuote {
    price: number;
    previousClose: number;
    open?: number;
    changePercent: number;
    changeAmount: number;
    currency?: string;
}

interface EuCloseRefCache {
    targetEuCloseMs: number;
    esRefPrice: number | null;
    nqRefPrice: number | null;
}

function getPreviousEuropeanCloseMs(now: Date = new Date()): number {
    const d = new Date(now);
    const day = d.getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
    let daysBack = 1;
    if (day === 1) daysBack = 3;      // Mon -> Fri 17:30
    else if (day === 0) daysBack = 2; // Sun -> Fri 17:30
    else daysBack = 1;                // Tue–Sat -> previous day 17:30
    d.setDate(d.getDate() - daysBack);
    d.setHours(17, 30, 0, 0);
    return d.getTime();
}

function findPriceNearTimestamp(points: ChartDataPoint[] | null | undefined, targetMs: number, maxDiffMs = 90 * 60 * 1000): number | null {
    if (!points || points.length === 0) return null;
    let bestPrice: number | null = null;
    let bestDiff = Infinity;
    for (const pt of points) {
        if (!pt || !Number.isFinite(pt.value) || pt.value <= 0) continue;
        const ms = new Date(pt.date).getTime();
        if (!Number.isFinite(ms)) continue;
        const diff = Math.abs(ms - targetMs);
        if (diff < bestDiff) {
            bestDiff = diff;
            bestPrice = pt.value;
        }
    }
    return bestDiff <= maxDiffMs ? bestPrice : null;
}

function isEuropeanListedPosition(pos: any): boolean {
    const sym = (pos?.stock?.symbol || '').trim().toUpperCase();
    const cur = (pos?.stock?.currency || '').trim().toUpperCase();
    if (/\.(SW|VX|DE|F|L|PA|AS|MI|MC|BR|VI|ST|HE|CO|OL|LS|IR|BE|DU|HM|MU|SG|HA)$/.test(sym)) {
        return true;
    }
    if (cur === 'CHF' || cur === 'EUR' || cur === 'GBP' || cur === 'GBX') {
        return true;
    }
    return false;
}

const DEFAULT_RADAR_QUOTES: Record<string, RadarQuote> = {
    'NQ=F': { price: 21540.50, previousClose: 21420.00, changePercent: 0.56, changeAmount: 120.50, currency: 'USD' },
    'ES=F': { price: 5985.25, previousClose: 5962.50, changePercent: 0.38, changeAmount: 22.75, currency: 'USD' },
    '2559.T': { price: 22450, previousClose: 22450, open: 22450, changePercent: 0, changeAmount: 0, currency: 'JPY' },
    'BTC-CHF': { price: 68150, previousClose: 67700, changePercent: 0.65, changeAmount: 450, currency: 'CHF' },
    'GC=F': { price: 4142.60, previousClose: 4131.45, changePercent: 0.27, changeAmount: 11.15, currency: 'USD' }
};

interface WeekendRadarBannerProps {
    className?: string;
    showPortfolioEstimate?: boolean;
}

// Helper: Position-specific beta and index reference based on index type, home market, sector & dividend profile
function getPositionEstimatedBeta(pos: any, nqPct: number, esPct: number) {
    const cur = (pos.stock?.currency || 'USD').toUpperCase();
    const sym = (pos.stock?.symbol || '').trim().toUpperCase();
    const sector = (pos.stock?.sector || '').toLowerCase();
    const country = (pos.stock?.country || '').toLowerCase();
    const name = (pos.stock?.name || '').toLowerCase();
    const type = (pos.stock?.type || '').toLowerCase();
    const isEtf = type === 'etf' || /\betf\b/.test(name) || name.includes('ucits') || name.includes('ftse') || name.includes('msci') || name.includes('vanguard') || name.includes('ishares') || name.includes('invesco');
    const yieldPct = Number(pos.stock?.dividendYield || 0);
    const isHighDiv = yieldPct >= 3.0 || name.includes('dividend') || name.includes('income') || name.includes('aristocrat') || name.includes('high div');

    const isTech = sector.includes('tech') ||
                   sector.includes('software') ||
                   sector.includes('semiconductor') ||
                   sector.includes('halbleiter') ||
                   sector.includes('it') ||
                   sector.includes('kommunikation') ||
                   sector.includes('communication') ||
                   name.includes('nasdaq') ||
                   name.includes('semiconductor') ||
                   name.includes('technology');

    const isDefensive = sector.includes('energie') ||
                        sector.includes('energy') ||
                        sector.includes('öl') ||
                        sector.includes('oil') ||
                        sector.includes('gas') ||
                        sector.includes('versorger') ||
                        sector.includes('utilities') ||
                        sector.includes('gesundheit') ||
                        sector.includes('health') ||
                        sector.includes('pharma') ||
                        sector.includes('konsum') ||
                        sector.includes('staples') ||
                        sector.includes('tabak') ||
                        sector.includes('tobacco') ||
                        sector.includes('immobilien') ||
                        sector.includes('real estate') ||
                        sector.includes('reit') ||
                        sector.includes('rohstoff') ||
                        sector.includes('material') ||
                        sector.includes('finanz') ||
                        sector.includes('bank') ||
                        sector.includes('versicher');

    // 1. ETFs: Index-Typ hat IMMER Vorrang vor der Handelswährung (z. B. EQQQ.DE in EUR = Nasdaq-100!)
    if (isEtf) {
        const isNasdaqEtf = name.includes('nasdaq') || name.includes('eqqq') || name.includes('qqq') ||
            /^(EQQQ|SXRV|QQQ|QQQM|CNDX|NQSE|ANAV|CSNDX)\b/.test(sym);
        if (isNasdaqEtf) {
            return { basePct: nqPct, beta: 0.95 };
        }

        const isSp500OrUsEtf = name.includes('s&p') || name.includes('sp500') || name.includes('us quality') || name.includes('us equity') || name.includes('usa') ||
            /^(SPY|VOO|IVV|CSPX|VUAA|VUSA|SXR8|FUSD|FUSA|QDVG|QDVE)\b/.test(sym);
        if (isSp500OrUsEtf) {
            return { basePct: esPct, beta: isHighDiv ? 0.78 : 0.95 };
        }

        const isWorld = name.includes('world') || name.includes('all-world') || name.includes('acwi') || name.includes('global') ||
            /^(VWRA|VWCE|VWRL|VWRP|VT|IWDA|SWDA|EUNL|SSAC|SPYI|WEBN|2559)\b/.test(sym);
        if (isWorld) {
            // Welt-ETF (~64% USA + korrelierte globale Märkte): real ~0.85, High-Dividend ~0.65
            return { basePct: esPct, beta: isHighDiv ? 0.65 : 0.85 };
        }

        if (isTech) {
            return { basePct: nqPct, beta: 0.90 };
        }
        if (isHighDiv) {
            return { basePct: esPct, beta: 0.60 };
        }
        return { basePct: esPct, beta: 0.70 };
    }

    // 2. US-Unternehmen (auch als EUR/CHF-Zweitlisting wie Alphabet ABEA.DE, NVIDIA NVD.DE etc.)
    const isUsCompany = cur === 'USD' ||
        country.includes('usa') ||
        country.includes('united states') ||
        country.includes('vereinigte staaten') ||
        /\b(alphabet|google|apple|microsoft|nvidia|amazon|meta platforms|tesla|broadcom|netflix|amd|palantir|berkshire|visa|mastercard|coca-cola|pepsico|johnson|procter|abbvie|exxon|chevron|mcdonald|walmart|costco|jpmorgan)\b/.test(name);
    if (isUsCompany) {
        if (isTech) return { basePct: nqPct, beta: 0.95 };
        if (isDefensive || isHighDiv) return { basePct: esPct, beta: 0.50 };
        return { basePct: esPct, beta: 0.75 };
    }

    // 3. Schweizer Einzeltitel (CHF: Nestlé, Novartis, Roche, Swiss Re...)
    if (cur === 'CHF') {
        if (isTech) return { basePct: nqPct, beta: 0.65 };
        if (isDefensive || isHighDiv) return { basePct: esPct, beta: 0.30 };
        return { basePct: esPct, beta: 0.40 };
    }

    // 4. UK & Commonwealth (GBP: BAT, Unilever, Shell, Rio Tinto etc.)
    if (cur === 'GBP' || cur === 'GBX') {
        if (isTech) return { basePct: nqPct, beta: 0.70 };
        if (isDefensive || isHighDiv) return { basePct: esPct, beta: 0.35 };
        return { basePct: esPct, beta: 0.45 };
    }

    // 5. Europäische Einzeltitel (EUR)
    if (cur === 'EUR') {
        if (isTech) return { basePct: nqPct, beta: 0.80 };
        if (isDefensive || isHighDiv) return { basePct: esPct, beta: 0.40 };
        return { basePct: esPct, beta: 0.55 };
    }

    // Fallback
    if (isTech) return { basePct: nqPct, beta: 0.90 };
    if (isDefensive || isHighDiv) return { basePct: esPct, beta: 0.45 };
    return { basePct: esPct, beta: 0.65 };
}

export function WeekendRadarBanner({ className, showPortfolioEstimate = true }: WeekendRadarBannerProps) {
    const navigate = useNavigate();
    const { totals, positions: enrichedPositions } = usePortfolioData();
    const { rates } = useExchangeRates();

    // Collapsed state in localStorage
    const [isCollapsed, setIsCollapsed] = useState(() => {
        try {
            return localStorage.getItem('portfolio_dashboard_radar_collapsed') === 'true';
        } catch {
            return false;
        }
    });

    const toggleCollapsed = () => {
        setIsCollapsed(prev => {
            const next = !prev;
            try { localStorage.setItem('portfolio_dashboard_radar_collapsed', String(next)); } catch {}
            return next;
        });
    };

    // Cached quotes from market overview + radar cache
    const [quotes, setQuotes] = useState<Record<string, RadarQuote>>(() => {
        let merged: Record<string, RadarQuote> = { ...DEFAULT_RADAR_QUOTES };
        try {
            const raw = localStorage.getItem('portfolio_market_overview_quotes');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    merged = { ...merged, ...parsed };
                }
            }
            const radarRaw = localStorage.getItem('portfolio_radar_quotes_cache');
            if (radarRaw) {
                const parsedRadar = JSON.parse(radarRaw);
                if (parsedRadar && typeof parsedRadar === 'object') {
                    merged = { ...merged, ...parsedRadar };
                }
            }
        } catch {}
        return merged;
    });

    // Cached European 17:30 close reference prices for ES=F and NQ=F (captures 17:30–22:00 US catch-up gap!)
    const targetEuCloseMs = useMemo(() => getPreviousEuropeanCloseMs(), []);
    const [euCloseRef, setEuCloseRef] = useState<EuCloseRefCache>(() => {
        try {
            const raw = localStorage.getItem('portfolio_radar_eu_close_cache');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.targetEuCloseMs === targetEuCloseMs) {
                    return {
                        targetEuCloseMs,
                        esRefPrice: typeof parsed.esRefPrice === 'number' ? parsed.esRefPrice : null,
                        nqRefPrice: typeof parsed.nqRefPrice === 'number' ? parsed.nqRefPrice : null,
                    };
                }
            }
        } catch {}
        return { targetEuCloseMs, esRefPrice: null, nqRefPrice: null };
    });

    // Fresh fetch in background (local proxy with GitHub Pages fallback via fetchStockQuotes + 5d futures for 17:30 EU-close gap)
    useEffect(() => {
        let isCancelled = false;
        const fetchRadarQuotes = async () => {
            const updated: Record<string, RadarQuote> = {};
            try {
                const res = await fetch(`/api/yahoo-quote?symbol=NQ=F,ES=F,2559.T,BTC-CHF,GC=F&_=${Date.now()}`);
                if (res.ok && !isCancelled) {
                    const json = await res.json();
                    const results = json.quoteResponse?.result || [];
                    for (const r of results) {
                        if (r && r.symbol && r.regularMarketPrice !== undefined) {
                            const p = r.regularMarketPrice;
                            const prev = r.regularMarketPreviousClose || p;
                            const openVal = r.regularMarketOpen && r.regularMarketOpen > 0 ? r.regularMarketOpen : undefined;
                            const chg = p - prev;
                            const pct = prev > 0 ? (chg / prev) * 100 : (r.regularMarketChangePercent || 0);
                            updated[r.symbol] = {
                                price: p,
                                previousClose: prev,
                                open: openVal,
                                changePercent: pct,
                                changeAmount: chg,
                                currency: r.currency || (r.symbol === '2559.T' ? 'JPY' : 'USD')
                            };
                        }
                    }
                }
            } catch {}

            // Fallback (e.g. GitHub Pages / static build) if key symbols were not returned by local proxy
            const missingSyms = ['NQ=F', 'ES=F', '2559.T', 'BTC-CHF'].filter(s => !updated[s]);
            if (missingSyms.length > 0 && !isCancelled) {
                try {
                    const fallbackQuotes = await fetchStockQuotes(missingSyms);
                    for (const sym of missingSyms) {
                        const q = fallbackQuotes[sym];
                        if (q && q.price > 0) {
                            const prev = q.previousClose && q.previousClose > 0 ? q.previousClose : q.price;
                            const chg = q.price - prev;
                            const pct = prev > 0 ? (chg / prev) * 100 : 0;
                            updated[sym] = {
                                price: q.price,
                                previousClose: prev,
                                open: q.open && q.open > 0 ? q.open : undefined,
                                changePercent: pct,
                                changeAmount: chg,
                                currency: q.currency || (sym === '2559.T' ? 'JPY' : sym === 'BTC-CHF' ? 'CHF' : 'USD')
                            };
                        }
                    }
                } catch {}
            }

            if (Object.keys(updated).length > 0 && !isCancelled) {
                setQuotes(prev => {
                    const next = { ...prev, ...updated };
                    try {
                        localStorage.setItem('portfolio_radar_quotes_cache', JSON.stringify(updated));
                    } catch {}
                    return next;
                });
            }

            // Fetch 1W (5d, 15m) intraday futures history to anchor European-listed positions to last 17:30 CET close
            try {
                const [esHist, nqHist] = await Promise.all([
                    fetchStockHistory('ES=F', '1W'),
                    fetchStockHistory('NQ=F', '1W'),
                ]);
                if (!isCancelled) {
                    const esRefPrice = findPriceNearTimestamp(esHist?.data, targetEuCloseMs);
                    const nqRefPrice = findPriceNearTimestamp(nqHist?.data, targetEuCloseMs);
                    if (esRefPrice !== null || nqRefPrice !== null) {
                        const nextRef: EuCloseRefCache = { targetEuCloseMs, esRefPrice, nqRefPrice };
                        setEuCloseRef(nextRef);
                        try {
                            localStorage.setItem('portfolio_radar_eu_close_cache', JSON.stringify(nextRef));
                        } catch {}
                    }
                }
            } catch {}
        };
        fetchRadarQuotes();
        return () => { isCancelled = true; };
    }, [targetEuCloseMs]);

    // Phase calculation
    const marketPhase = useMemo(() => {
        const now = new Date();
        const day = now.getDay(); // 0 = Sun, 6 = Sat
        const hour = now.getHours();

        if (day === 6 || (day === 0 && hour < 24)) {
            return {
                status: 'weekend',
                label: 'Wochenende',
                hint: 'US-Futures öffnen So 24:00 MEZ',
                badgeClass: 'bg-amber-500/15 text-amber-500 border-amber-500/30'
            };
        }
        if (day === 1 && (hour < 15 || (hour === 15 && now.getMinutes() < 30))) {
            return {
                status: 'early',
                label: 'Wochenstart aktiv',
                hint: 'Asien & US-Futures im Handel',
                badgeClass: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
            };
        }
        return {
            status: 'active',
            label: 'Terminhandel aktiv',
            hint: '23h US-Futures im Handel',
            badgeClass: 'bg-blue-500/15 text-blue-400 border-blue-500/30'
        };
    }, []);

    const nqQuote = quotes['NQ=F'] || DEFAULT_RADAR_QUOTES['NQ=F'];
    const esQuote = quotes['ES=F'] || DEFAULT_RADAR_QUOTES['ES=F'];
    const tokyoQuote = quotes['2559.T'] || DEFAULT_RADAR_QUOTES['2559.T'];
    const btcQuote = quotes['BTC-CHF'] || DEFAULT_RADAR_QUOTES['BTC-CHF'];

    const tokyoIntradayPct = useMemo(() => {
        if (!tokyoQuote?.price || !tokyoQuote?.open || tokyoQuote.open <= 0) return null;
        return ((tokyoQuote.price - tokyoQuote.open) / tokyoQuote.open) * 100;
    }, [tokyoQuote]);

    const avgFuturesChange = useMemo(() => {
        const nqPct = nqQuote?.changePercent ?? 0;
        const esPct = esQuote?.changePercent ?? 0;
        return (nqPct + esPct) / 2;
    }, [nqQuote, esQuote]);

    // Portfolio estimate (realistic position-weighted + 17:30 European-close US catch-up gap for EU-listed ETFs & stocks)
    const portfolioEstimate = useMemo(() => {
        const stockVal = totals.totalValueStock || 0;
        if (stockVal <= 0) return null;

        const nqUsClosePct = nqQuote?.changePercent ?? 0;
        const esUsClosePct = esQuote?.changePercent ?? 0;

        const computeEuClosePct = (livePrice: number | undefined, refPrice: number | null, fallbackPct: number): number => {
            if (!livePrice || livePrice <= 0 || !refPrice || refPrice <= 0) return fallbackPct;
            const rawPct = ((livePrice - refPrice) / refPrice) * 100;
            if (!Number.isFinite(rawPct) || Math.abs(rawPct) > 25) return fallbackPct;
            return rawPct;
        };

        const esEuClosePct = computeEuClosePct(esQuote?.price, euCloseRef.esRefPrice, esUsClosePct);
        const nqEuClosePct = computeEuClosePct(nqQuote?.price, euCloseRef.nqRefPrice, nqUsClosePct);
        const hasEuCloseGap = euCloseRef.esRefPrice !== null || euCloseRef.nqRefPrice !== null;

        if (enrichedPositions && enrichedPositions.length > 0) {
            let totalEstimatedGainCHF = 0;
            let totalGapGainCHF = 0;
            let calculatedValCHF = 0;

            for (const pos of enrichedPositions) {
                if (!pos || !pos.stock) continue;
                const cur = pos.stock.currency || 'USD';
                const posValCHF = convertToCHF(pos.currentValue, cur, rates);
                if (posValCHF <= 0) continue;

                calculatedValCHF += posValCHF;
                const isEuListed = isEuropeanListedPosition(pos);
                const posNqPct = isEuListed ? nqEuClosePct : nqUsClosePct;
                const posEsPct = isEuListed ? esEuClosePct : esUsClosePct;

                const { basePct, beta } = getPositionEstimatedBeta(pos, posNqPct, posEsPct);
                const posExpectedPct = basePct * beta;
                totalEstimatedGainCHF += posValCHF * (posExpectedPct / 100);

                if (isEuListed && hasEuCloseGap) {
                    const { basePct: usOnlyBasePct } = getPositionEstimatedBeta(pos, nqUsClosePct, esUsClosePct);
                    const gapDeltaPct = (basePct - usOnlyBasePct) * beta;
                    totalGapGainCHF += posValCHF * (gapDeltaPct / 100);
                }
            }

            if (calculatedValCHF > 0) {
                const weightedPct = (totalEstimatedGainCHF / calculatedValCHF) * 100;
                const gapPct = (totalGapGainCHF / calculatedValCHF) * 100;
                return {
                    pct: weightedPct,
                    gainCHF: totalEstimatedGainCHF,
                    gapCHF: totalGapGainCHF,
                    gapPct,
                    hasEuCloseGap,
                    esAfterEuGapPct: esEuClosePct - esUsClosePct,
                    nqAfterEuGapPct: nqEuClosePct - nqUsClosePct,
                };
            }
        }

        const estimatedChangePct = avgFuturesChange * 0.55;
        const estimatedGainCHF = stockVal * (estimatedChangePct / 100);
        return {
            pct: estimatedChangePct,
            gainCHF: estimatedGainCHF,
            gapCHF: 0,
            gapPct: 0,
            hasEuCloseGap: false,
            esAfterEuGapPct: 0,
            nqAfterEuGapPct: 0,
        };
    }, [totals.totalValueStock, enrichedPositions, rates, nqQuote, esQuote, euCloseRef, avgFuturesChange]);

    const formatNum = (val: number | undefined, dec = 2) => {
        if (val === undefined || isNaN(val)) return '-';
        return val.toLocaleString('de-CH', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    };

    const openMarketDetail = (
        symbol: string,
        name: string,
        currency: string,
        tab: string,
        compare?: { symbol: string; name: string; currency: string }
    ) => {
        const compareParams = compare
            ? `&compare=${encodeURIComponent(compare.symbol)}&compareName=${encodeURIComponent(compare.name)}&compareCurrency=${encodeURIComponent(compare.currency)}`
            : '';
        navigate(`/stock/${encodeURIComponent(symbol)}?from=dashboard&tab=${encodeURIComponent(tab)}&name=${encodeURIComponent(name)}&currency=${encodeURIComponent(currency)}${compareParams}`);
    };

    return (
        <div className={cn(
            "bg-card/90 dark:bg-[#0f172a]/70 border border-border dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-sm backdrop-blur-sm transition-all",
            className
        )}>
            {/* Header */}
            <div 
                className="flex items-start sm:items-center justify-between gap-2.5 sm:gap-3 cursor-pointer select-none"
                onClick={toggleCollapsed}
            >
                <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0">
                    <div className="size-9 sm:size-10 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0 border border-amber-500/25 shadow-2xs mt-0.5 sm:mt-0">
                        <Zap className="size-4 sm:size-5" />
                    </div>
                    <div className="min-w-0 flex flex-col justify-center gap-1 sm:gap-0.5">
                        {/* Title Row */}
                        <div className="flex items-center gap-1.5 sm:gap-2">
                            <h2 className="text-sm sm:text-lg md:text-xl font-bold text-foreground tracking-tight whitespace-nowrap">
                                Frühstart-Radar
                            </h2>
                            <InfoHelp
                                title="Frühstart- & Nacht-Radar · Live-Daten Spickzettel"
                                items={[
                                    {
                                        term: "Dein Spickzettel • Wann kommen welche Live-Daten rein?",
                                        text: "1. Ab 00:00 Uhr: US-Futures (Nasdaq, S&P 500), Rohstoffe (Gold, Öl), Währungen & Asien (sofort).\n2. Ab 08:15 Uhr: Erste Früh-Indikation aus Frankfurt / Tradegate (*.F, da Handel ab 08:00 Uhr + 15 Min. Verzögerung).\n3. Ab 09:15 / 09:16 Uhr • Schweiz (SIX), Xetra (*.DE), London (*.L) & Paris (*.PA) (09:00 Uhr + 15 Min. Verzögerung).\n4. Ab 10:00 Uhr: Offizielle US Vorbörse (Pre-Market) ohne Verzögerung in Echtzeit!\n5. Ab 15:30 Uhr: Wall Street (New York) ohne Verzögerung in Echtzeit!"
                                    },
                                    {
                                        term: "Was zeigt dieses Radar?",
                                        text: "Das Radar fasst die globale Marktstimmung vor Beginn der regulären Handelszeiten zusammen – nachts und an Wochenenden."
                                    },
                                    {
                                        term: "US-Futures ab Sonntag 24:00 Uhr MEZ",
                                        text: "Die US-Index-Futures (Nasdaq 100 & S&P 500) starten am Sonntag um Mitternacht und handeln 23h täglich. Hier spiegelt sich die allererste Reaktion auf Wochenend-News wider."
                                    },
                                    {
                                        term: "Depot-Frühtendenz",
                                        text: "Schätzt basierend auf den US-Futures und deinem Aktienbestand die voraussichtliche Eröffnungstendenz deines Portfolios in Franken ab."
                                    },
                                    {
                                        term: "Tradegate-Frühstart ab Montag 08:00 Uhr",
                                        text: "Europäische Handelsplätze wie Tradegate und Xetra handeln US-Aktien bereits ab 08:00 Uhr morgens in Euro – Stunden vor dem offiziellen US-Pre-Market."
                                    }
                                ]}
                            />
                            {/* Status-Badge inline on desktop */}
                            <span className={cn("hidden sm:inline-flex h-7 px-3 rounded-full border leading-none items-center justify-center gap-1.5 shrink-0 text-xs font-bold", marketPhase.badgeClass)}>
                                <span className="size-1.5 rounded-full bg-current animate-pulse" />
                                {marketPhase.label}
                            </span>
                        </div>

                        {/* Mobile Badges Row: Status + Tendenz - identical shape, height and style */}
                        <div className="flex items-center gap-2 flex-wrap sm:hidden pt-0.5">
                            <span className={cn("h-7 px-2.5 rounded-full border leading-none inline-flex items-center justify-center gap-1.5 shrink-0 text-xs font-bold", marketPhase.badgeClass)}>
                                <span className="size-1.5 rounded-full bg-current animate-pulse" />
                                {marketPhase.label}
                            </span>
                            <div className={cn(
                                "h-7 px-2.5 rounded-full border leading-none inline-flex items-center justify-center gap-1.5 shrink-0 text-xs font-bold shadow-2xs whitespace-nowrap",
                                avgFuturesChange >= 0
                                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
                                    : "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25"
                            )}>
                                {avgFuturesChange >= 0 ? <TrendingUp className="size-3.5 stroke-[2.5]" /> : <TrendingDown className="size-3.5 stroke-[2.5]" />}
                                <span>Tendenz {avgFuturesChange >= 0 ? '+' : ''}{formatNum(avgFuturesChange, 2)}%</span>
                            </div>
                        </div>

                        {/* Desktop Hint */}
                        <p className="text-xs text-muted-foreground truncate hidden sm:block mt-0.5">
                            {marketPhase.hint} • US-Futures & Markt-Sentiment
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 self-center">
                    {/* Desktop Tendenz Badge */}
                    <div className={cn(
                        "hidden sm:inline-flex h-7 px-3 rounded-full border items-center justify-center gap-1.5 leading-none shadow-2xs whitespace-nowrap text-xs font-bold",
                        avgFuturesChange >= 0
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
                            : "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25"
                    )}>
                        {avgFuturesChange >= 0 ? <TrendingUp className="size-3.5 stroke-[2.5]" /> : <TrendingDown className="size-3.5 stroke-[2.5]" />}
                        <span>Tendenz {avgFuturesChange >= 0 ? '+' : ''}{formatNum(avgFuturesChange, 2)}%</span>
                    </div>

                    <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); toggleCollapsed(); }}
                        className="size-7 sm:size-8 rounded-lg hover:bg-muted text-muted-foreground flex items-center justify-center shrink-0 transition-colors"
                        aria-label={isCollapsed ? "Radar ausklappen" : "Radar einklappen"}
                    >
                        {isCollapsed ? <ChevronDown className="size-4 sm:size-5" /> : <ChevronUp className="size-4 sm:size-5" />}
                    </button>
                </div>
            </div>

            {/* Body */}
            {!isCollapsed && (
                <div className="mt-4 pt-4 border-t border-border/50 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 md:gap-4">
                        {/* 1. Nasdaq 100 Future */}
                        <div
                            onClick={() => openMarketDetail('NQ=F', 'Nasdaq 100 Future', 'USD', 'indices')}
                            title="Chart & Details für Nasdaq 100 Future öffnen"
                            className="bg-card dark:bg-[#162136] border border-border dark:border-slate-700/80 rounded-xl p-3.5 sm:p-4 shadow-sm hover:border-primary/50 hover:shadow-md active:scale-[0.99] transition-all flex flex-col justify-between min-w-0 cursor-pointer"
                        >
                            <div className="flex items-center justify-between gap-1">
                                <span className="text-sm text-muted-foreground font-medium truncate">Nasdaq 100 Future</span>
                                <span className="font-mono text-xs font-semibold text-muted-foreground bg-muted/60 dark:bg-muted/40 px-1.5 py-0.5 rounded shrink-0">USD</span>
                            </div>
                            <div className="text-xl lg:text-2xl font-bold tracking-tight text-foreground tabular-nums my-1">
                                {formatNum(nqQuote?.price, 2)}
                            </div>
                            <div className="flex items-center justify-between gap-2">
                                <span className={cn(
                                    "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs sm:text-sm font-semibold tabular-nums leading-none",
                                    (nqQuote?.changePercent ?? 0) >= 0
                                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                        : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                )}>
                                    {(nqQuote?.changePercent ?? 0) >= 0 ? '+' : ''}{formatNum(nqQuote?.changePercent, 2)}%
                                </span>
                                <span className="text-xs sm:text-sm text-muted-foreground tabular-nums">
                                    {(nqQuote?.changeAmount ?? 0) >= 0 ? '+' : ''}{formatNum(nqQuote?.changeAmount, 1)}
                                </span>
                            </div>
                        </div>

                        {/* 2. S&P 500 Future */}
                        <div
                            onClick={() => openMarketDetail('ES=F', 'S&P 500 Future', 'USD', 'indices')}
                            title="Chart & Details für S&P 500 Future öffnen"
                            className="bg-card dark:bg-[#162136] border border-border dark:border-slate-700/80 rounded-xl p-3.5 sm:p-4 shadow-sm hover:border-primary/50 hover:shadow-md active:scale-[0.99] transition-all flex flex-col justify-between min-w-0 cursor-pointer"
                        >
                            <div className="flex items-center justify-between gap-1">
                                <span className="text-sm text-muted-foreground font-medium truncate">S&P 500 Future</span>
                                <span className="font-mono text-xs font-semibold text-muted-foreground bg-muted/60 dark:bg-muted/40 px-1.5 py-0.5 rounded shrink-0">USD</span>
                            </div>
                            <div className="text-xl lg:text-2xl font-bold tracking-tight text-foreground tabular-nums my-1">
                                {formatNum(esQuote?.price, 2)}
                            </div>
                            <div className="flex items-center justify-between gap-2">
                                <span className={cn(
                                    "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs sm:text-sm font-semibold tabular-nums leading-none",
                                    (esQuote?.changePercent ?? 0) >= 0
                                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                        : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                )}>
                                    {(esQuote?.changePercent ?? 0) >= 0 ? '+' : ''}{formatNum(esQuote?.changePercent, 2)}%
                                </span>
                                <span className="text-xs sm:text-sm text-muted-foreground tabular-nums">
                                    {(esQuote?.changeAmount ?? 0) >= 0 ? '+' : ''}{formatNum(esQuote?.changeAmount, 1)}
                                </span>
                            </div>
                        </div>

                        {/* 3. All-World Tokio (2559.T · MSCI ACWI) */}
                        <div
                            onClick={() => openMarketDetail(
                                '2559.T',
                                'All-World Tokio · MSCI ACWI',
                                'JPY',
                                'indices',
                                { symbol: '^N225', name: 'Nikkei 225', currency: 'JPY' }
                            )}
                            title="Intraday-Vergleich All-World Tokio 2559.T vs. Nikkei 225 öffnen"
                            className="bg-card dark:bg-[#162136] border border-border dark:border-slate-700/80 rounded-xl p-3.5 sm:p-4 shadow-sm hover:border-primary/50 hover:shadow-md active:scale-[0.99] transition-all flex flex-col justify-between min-w-0 cursor-pointer"
                        >
                            <div className="flex items-center justify-between gap-1">
                                <div className="flex items-center gap-1 min-w-0">
                                    <span className="text-sm text-muted-foreground font-medium truncate">All-World Tokio</span>
                                    <div onClick={(e) => e.stopPropagation()} className="inline-flex">
                                        <InfoHelp
                                            title="All-World Tokio · 2559.T"
                                            items={[
                                                {
                                                    term: "Wichtig am Montagmorgen (Intraday-Tendenz)",
                                                    text: "Bei 2559.T nicht die linke Tages-% beachten, sondern ob der Kurs (bzw. die Linie im Intraday-Chart) nach der Eröffnung um 01:00 Uhr bis 07:30 Uhr weiter steigt oder fällt. Die Tages-% vergleicht mit dem Tokio-Schluss von Freitag 07:30 Uhr und enthält montags zuerst den kompletten US-Freitag."
                                                },
                                                {
                                                    term: "Was bedeutet «Ab 01:00»?",
                                                    text: "Reine Intraday-Veränderung ab dem Tokio-Eröffnungskurs (01:00 Uhr MEZ) bis zum aktuellen Kurs bzw. Schluss (07:30 Uhr MEZ) – komplett ohne Freitags-Nachholeffekt."
                                                },
                                                {
                                                    term: "Was steckt in 2559.T?",
                                                    text: "MAXIS MSCI ACWI ETF an der Börse Tokio (Handel Mo–Fr 01:00–07:30 Uhr MEZ). Bildet über 2'300 weltweite Aktien inkl. Asien & Japan ab – praktisch deckungsgleich mit dem FTSE All-World (VWRA.L). Notiert in JPY (USD/JPY-Einfluss beachten)."
                                                }
                                            ]}
                                        />
                                    </div>
                                </div>
                                <span className="font-mono text-xs font-semibold text-muted-foreground bg-muted/60 dark:bg-muted/40 px-1.5 py-0.5 rounded shrink-0">JPY</span>
                            </div>
                            <div className="text-xl lg:text-2xl font-bold tracking-tight text-foreground tabular-nums my-1">
                                {formatNum(tokyoQuote?.price, 0)}
                            </div>
                            <div className="flex items-center justify-between gap-2">
                                <span className={cn(
                                    "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs sm:text-sm font-semibold tabular-nums leading-none",
                                    (tokyoQuote?.changePercent ?? 0) >= 0
                                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                        : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                )}>
                                    {(tokyoQuote?.changePercent ?? 0) >= 0 ? '+' : ''}{formatNum(tokyoQuote?.changePercent, 2)}%
                                </span>
                                {tokyoIntradayPct !== null ? (
                                    <span
                                        className={cn(
                                            "text-xs font-semibold tabular-nums whitespace-nowrap",
                                            tokyoIntradayPct >= 0
                                                ? "text-emerald-600 dark:text-emerald-400"
                                                : "text-rose-600 dark:text-rose-400"
                                        )}
                                        title="Reine Intraday-Veränderung ab Tokio-Eröffnung 01:00 Uhr MEZ bis 07:30 Uhr (ohne Freitags-Nachholeffekt)"
                                    >
                                        Ab 01:00 {tokyoIntradayPct >= 0 ? '+' : ''}{formatNum(tokyoIntradayPct, 2)}%
                                    </span>
                                ) : (
                                    <span className="text-xs text-muted-foreground font-mono">
                                        2559.T
                                    </span>
                                )}
                            </div>
                        </div>

                        {/* 4. Bitcoin 24/7 Sentiment */}
                        <div
                            onClick={() => openMarketDetail('BTC-CHF', 'Bitcoin CHF', 'CHF', 'crypto')}
                            title="Chart & Details für Bitcoin CHF öffnen"
                            className="bg-card dark:bg-[#162136] border border-border dark:border-slate-700/80 rounded-xl p-3.5 sm:p-4 shadow-sm hover:border-primary/50 hover:shadow-md active:scale-[0.99] transition-all flex flex-col justify-between min-w-0 cursor-pointer"
                        >
                            <div className="flex items-center justify-between gap-1">
                                <span className="text-sm text-muted-foreground font-medium truncate">Bitcoin 24/7</span>
                                <span className="font-mono text-xs font-semibold text-muted-foreground bg-muted/60 dark:bg-muted/40 px-1.5 py-0.5 rounded shrink-0">CHF</span>
                            </div>
                            <div className="text-xl lg:text-2xl font-bold tracking-tight text-foreground tabular-nums my-1">
                                {formatNum(btcQuote?.price, 0)}
                            </div>
                            <div className="flex items-center justify-between gap-2">
                                <span className={cn(
                                    "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs sm:text-sm font-semibold tabular-nums leading-none",
                                    (btcQuote?.changePercent ?? 0) >= 0
                                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                        : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                )}>
                                    {(btcQuote?.changePercent ?? 0) >= 0 ? '+' : ''}{formatNum(btcQuote?.changePercent, 2)}%
                                </span>
                                <span className="text-xs sm:text-sm text-muted-foreground tabular-nums">
                                    {(btcQuote?.changeAmount ?? 0) >= 0 ? '+' : ''}{formatNum(btcQuote?.changeAmount, 0)}
                                </span>
                            </div>
                        </div>

                        {/* 5. Portfolio Früh-Indikation */}
                        {showPortfolioEstimate && portfolioEstimate && (
                            <div
                                onClick={() => navigate('/market-overview?tab=portfolio')}
                                title="Bestand in der Marktübersicht öffnen"
                                className="bg-card dark:bg-[#162136] border border-border dark:border-slate-700/80 rounded-xl p-3.5 sm:p-4 shadow-sm hover:border-primary/50 hover:shadow-md active:scale-[0.99] transition-all flex flex-col justify-between min-w-0 cursor-pointer"
                            >
                                <div className="flex items-center justify-between gap-1">
                                    <div className="flex items-center gap-1 min-w-0">
                                        <span className="text-sm font-medium text-blue-500 dark:text-blue-400 truncate">Depot-Frühtendenz</span>
                                        <div onClick={(e) => e.stopPropagation()} className="inline-flex">
                                            <InfoHelp
                                                title="Depot-Frühtendenz · Berechnung inkl. US-Nachholeffekt"
                                                items={[
                                                    {
                                                        term: "1. US-Nachholeffekt ab 17:30 Uhr MEZ (Europa-Schluss)",
                                                        text: "Europäische ETFs & Aktien (`*.SW`, `*.DE`, `*.L`, `*.F`, `*.PA`) schliessen bereits um **17:30 Uhr MEZ**. Für all diese Positionen misst die App die Bewegung von `ES=F` und `NQ=F` direkt ab **17:30 Uhr des letzten Handelstags** – damit ist die späte US-Bewegung (`17:30–22:00 Uhr`) automatisch im Aufhol-Gap enthalten!\n\nReine US-Aktien (`USD`, ohne Europa-Börsenkürzel) werden weiterhin ab US-Schluss `22:00 Uhr` gerechnet."
                                                    },
                                                    {
                                                        term: "2. Index- & sektorgerechte Gewichtung (Beta)",
                                                        text: "• **Nasdaq-100 ETFs** (z. B. `EQQQ.DE`, egal ob EUR/USD/CHF): `0.95` auf `NQ=F`\n• **S&P 500 ETFs:** `0.95` auf `ES=F` (High-Dividend `0.78`)\n• **All-World / MSCI World ETFs:** `0.85` auf `ES=F` (High-Dividend `0.65`)\n• **US-Aktien & EUR-Zweitlistings** (z. B. `ABEA.DE`): `0.95` (Tech) / `0.50–0.75` (Standard)\n• **CH / UK / EU-Einzeltitel:** defensiv `0.30–0.55` je nach Sektor"
                                                    },
                                                    {
                                                        term: "3. Was bedeutet «inkl. Gap»?",
                                                        text: "Zeigt den reinen US-Abend-Anteil (`17:30–22:00 Uhr`), den europäische ETFs & Aktien zur Eröffnung ab `08:00/09:00 Uhr` zusätzlich zu den heutigen US-Futures nachholen."
                                                    }
                                                ]}
                                            />
                                        </div>
                                    </div>
                                    <span className="font-mono text-xs font-semibold text-muted-foreground bg-muted/60 dark:bg-muted/40 px-1.5 py-0.5 rounded shrink-0">CHF</span>
                                </div>
                                <div className={cn(
                                    "text-xl lg:text-2xl font-bold tracking-tight tabular-nums my-1",
                                    portfolioEstimate.pct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                )}>
                                    {portfolioEstimate.gainCHF >= 0 ? '+' : ''}{formatNum(portfolioEstimate.gainCHF, 0)} CHF
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                    <span className={cn(
                                        "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs sm:text-sm font-semibold tabular-nums leading-none",
                                        portfolioEstimate.pct >= 0
                                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                            : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                    )}>
                                        {portfolioEstimate.pct >= 0 ? '+' : ''}{formatNum(portfolioEstimate.pct, 2)}%
                                    </span>
                                    {portfolioEstimate.hasEuCloseGap && Math.abs(portfolioEstimate.gapPct) >= 0.10 ? (
                                        <span
                                            className="text-xs font-medium text-muted-foreground tabular-nums truncate"
                                            title={`US-Nachholeffekt ab 17:30 Uhr: ${portfolioEstimate.gapCHF >= 0 ? '+' : ''}${formatNum(portfolioEstimate.gapCHF, 0)} CHF (${portfolioEstimate.gapPct >= 0 ? '+' : ''}${formatNum(portfolioEstimate.gapPct, 2)}%) · S&P 500 nach 17:30: ${portfolioEstimate.esAfterEuGapPct >= 0 ? '+' : ''}${formatNum(portfolioEstimate.esAfterEuGapPct, 2)}% · Nasdaq nach 17:30: ${portfolioEstimate.nqAfterEuGapPct >= 0 ? '+' : ''}${formatNum(portfolioEstimate.nqAfterEuGapPct, 2)}%`}
                                        >
                                            inkl. Gap {portfolioEstimate.gapPct >= 0 ? '+' : ''}{formatNum(portfolioEstimate.gapPct, 2)}%
                                        </span>
                                    ) : (
                                        <span className="text-xs text-muted-foreground">
                                            Indikation
                                        </span>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Frühstart-Abgleich: Frühtendenz vs. Wahre Tagesperformance */}
                    {portfolioEstimate && totals.dailyGain !== undefined && (() => {
                        const isWeekend = marketPhase.status === 'weekend';
                        const nowLocal = new Date();
                        const isBeforeEuropeanOpen = nowLocal.getDay() >= 1 && nowLocal.getDay() <= 5 && nowLocal.getHours() < 9;
                        const isWaitingForOpen = !isWeekend && (!totals.isAnyMarketActiveToday || isBeforeEuropeanOpen);
                        const diffCHF = totals.dailyGain - portfolioEstimate.gainCHF;
                        const isBetter = diffCHF >= 0;

                        const validTimestamps = enrichedPositions
                            .map(p => p.stock?.lastQuoteDate ? new Date(p.stock.lastQuoteDate).getTime() : 0)
                            .filter(t => t > 0);
                        const latestTimestamp = validTimestamps.length > 0 ? Math.max(...validTimestamps) : 0;
                        const lastTradingDate = latestTimestamp > 0 ? new Date(latestTimestamp) : new Date();
                        const dayStr = String(lastTradingDate.getDate()).padStart(2, '0');
                        const monthStr = String(lastTradingDate.getMonth() + 1).padStart(2, '0');
                        const yearStr = String(lastTradingDate.getFullYear()).slice(-2);
                        const shortDateLabel = `${dayStr}.${monthStr}.${yearStr}`;

                        return (
                            <div className="bg-card/70 dark:bg-[#131d31] border border-border dark:border-slate-700/70 rounded-xl p-2.5 sm:p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                                <div className="flex items-center gap-2 flex-wrap min-w-0">
                                    <span className="font-semibold text-foreground flex items-center gap-1.5 shrink-0">
                                        <span className={cn(
                                            "size-2 rounded-full",
                                            isWeekend ? "bg-amber-500" : isWaitingForOpen ? "bg-amber-500 animate-pulse" : "bg-emerald-500 animate-pulse"
                                        )} />
                                        {isWeekend
                                            ? `Rückblick Freitag ${shortDateLabel}:`
                                            : isWaitingForOpen
                                                ? 'Vor Börsenstart:'
                                                : 'Live-Abgleich heute:'}
                                    </span>
                                    {(isWeekend || isWaitingForOpen) ? (
                                        <>
                                            <span className="text-muted-foreground whitespace-nowrap">
                                                Performance {shortDateLabel}:{' '}
                                                <strong className={totals.dailyGain >= 0 ? "text-emerald-500 font-semibold" : "text-rose-500 font-semibold"}>
                                                    {totals.dailyGain >= 0 ? '+' : ''}{formatNum(totals.dailyGain, 0)} CHF · {totals.dailyGainPercent >= 0 ? '+' : ''}{formatNum(totals.dailyGainPercent, 2)}%
                                                </strong>
                                            </span>
                                            <span className="text-muted-foreground/60 hidden md:inline">→</span>
                                            <span className="text-muted-foreground whitespace-nowrap">
                                                {isWaitingForOpen ? 'Frühtendenz heute:' : 'Frühtendenz:'}{' '}
                                                <strong className={portfolioEstimate.gainCHF >= 0 ? "text-emerald-500 font-semibold" : "text-rose-500 font-semibold"}>
                                                    {portfolioEstimate.gainCHF >= 0 ? '+' : ''}{formatNum(portfolioEstimate.gainCHF, 0)} CHF · {portfolioEstimate.pct >= 0 ? '+' : ''}{formatNum(portfolioEstimate.pct, 2)}%
                                                </strong>
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <span className="text-muted-foreground whitespace-nowrap">
                                                Frühtendenz:{' '}
                                                <strong className={portfolioEstimate.gainCHF >= 0 ? "text-emerald-500 font-semibold" : "text-rose-500 font-semibold"}>
                                                    {portfolioEstimate.gainCHF >= 0 ? '+' : ''}{formatNum(portfolioEstimate.gainCHF, 0)} CHF · {portfolioEstimate.pct >= 0 ? '+' : ''}{formatNum(portfolioEstimate.pct, 2)}%
                                                </strong>
                                            </span>
                                            <span className="text-muted-foreground/60 hidden md:inline">→</span>
                                            <span className="text-muted-foreground whitespace-nowrap">
                                                Wahre Performance:{' '}
                                                <strong className={totals.dailyGain >= 0 ? "text-emerald-500 font-semibold" : "text-rose-500 font-semibold"}>
                                                    {totals.dailyGain >= 0 ? '+' : ''}{formatNum(totals.dailyGain, 0)} CHF · {totals.dailyGainPercent >= 0 ? '+' : ''}{formatNum(totals.dailyGainPercent, 2)}%
                                                </strong>
                                            </span>
                                        </>
                                    )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto pt-1 sm:pt-0">
                                    {isWaitingForOpen ? (
                                        <>
                                            <span className="text-muted-foreground text-xs">
                                                Live-Abgleich:
                                            </span>
                                            <span className="font-bold px-2 py-0.5 rounded text-xs tabular-nums border bg-amber-500/15 text-amber-500 border-amber-500/30">
                                                Ab 09:00 Uhr
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <span className="text-muted-foreground text-xs">
                                                {isBetter ? 'Besser als Tendenz:' : 'Schwächer als Tendenz:'}
                                            </span>
                                            <span className={cn(
                                                "font-bold px-2 py-0.5 rounded text-xs tabular-nums border",
                                                isBetter 
                                                    ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30" 
                                                    : "bg-rose-500/15 text-rose-500 border-rose-500/30"
                                            )}>
                                                {isBetter ? '+' : ''}{formatNum(diffCHF, 0)} CHF
                                            </span>
                                        </>
                                    )}
                                    <InfoHelp
                                        title={
                                            isWeekend
                                                ? `Rückblick Freitag ${shortDateLabel} · Ergebnis vs. Tendenz`
                                                : isWaitingForOpen
                                                    ? "Vor Börsenstart · Vortags-Performance vs. Frühtendenz heute"
                                                    : "Live-Abgleich · Frühtendenz vs. Wahre Performance"
                                        }
                                        items={
                                            isWaitingForOpen
                                                ? [
                                                    {
                                                        term: "Warum noch kein Live-Abgleich?",
                                                        text: `Deine Depotwerte stehen vor 09:00 Uhr noch auf der Performance vom letzten Handelstag ${shortDateLabel}, während die US-Futures bereits die neue Frühtendenz für heute anzeigen – aktuell ${portfolioEstimate.gainCHF >= 0 ? '+' : ''}${formatNum(portfolioEstimate.gainCHF, 0)} CHF. Ein direkter Abgleich vor Börseneröffnung würde den Vortag mit der neuen Tagestendenz vermischen.`
                                                    },
                                                    {
                                                        term: "Wann startet der Live-Abgleich?",
                                                        text: "Pünktlich um 09:00 Uhr MEZ mit Eröffnung der europäischen Börsen (Zürich, Xetra, London) schaltet diese Leiste automatisch auf den Live-Abgleich um und misst, ob sich dein Depot besser oder schwächer als die Frühtendenz schlägt."
                                                    },
                                                    {
                                                        term: "Vorab-Indikation ab 08:00 Uhr",
                                                        text: "Auf Tradegate werden US-Aktien bereits ab 08:00 Uhr MEZ in Euro gehandelt – diese ersten Kurse siehst du direkt in deiner Positionsliste und den Aktiendetails."
                                                    }
                                                ]
                                                : [
                                                    {
                                                        term: isWeekend ? "Warum steht hier Rückblick Freitag?" : "Was vergleicht diese Leiste?",
                                                        text: isWeekend
                                                            ? "Am Wochenende ruht der reguläre Börsenhandel. Dieser Abgleich zeigt den Stand vom letzten Handelstag (Freitagsschluss). Die neuen US-Futures für die kommende Woche öffnen erst am Sonntag um 24:00 Uhr MEZ."
                                                            : "Hier wird die Depot-Frühtendenz (die am Wochenende oder vor 15:30 Uhr MEZ auf Basis der US-Futures ermittelt wurde) mit der tatsächlich gemessenen Tagesperformance deines Portfolios abgeglichen."
                                                    },
                                                    {
                                                        term: isBetter ? "Besser als Tendenz" : "Schwächer als Tendenz",
                                                        text: isBetter
                                                            ? "Dein Depot hat um den angezeigten Betrag besser abgeschnitten als die reinen US-Futures vor Börsenstart vermuten ließen (z. B. durch defensive Schweizer Dividendentitel oder starke Einzeltitel)."
                                                            : "Dein Depot blieb hinter den US-Futures-Vorgaben zurück."
                                                    },
                                                    {
                                                        term: "Wann startet der neue Wochen-Abgleich?",
                                                        text: "Sonntag ab 24:00 Uhr MEZ laufen die ersten neuen US-Futures ein. Ab Montag 09:00 Uhr (Schweiz) und 15:30 Uhr (Wall Street) vergleicht die Leiste dann live die neuen Kurse der Woche."
                                                    }
                                                ]
                                        }
                                    />
                                </div>
                            </div>
                        );
                    })()}

                    {/* Bottom Link to Market Overview */}
                    <div className="flex items-center justify-between pt-1 text-xs sm:text-sm">
                        <span className="text-muted-foreground text-xs">
                            Tradegate & Xetra handeln US-Aktien börsentäglich ab 08:00 Uhr MEZ.
                        </span>
                        <button
                            onClick={() => navigate('/market-overview')}
                            className="inline-flex items-center gap-1 text-primary hover:underline font-bold text-xs sm:text-sm group shrink-0"
                        >
                            <span>Zur Marktübersicht</span>
                            <ArrowRight className="size-3.5 group-hover:translate-x-0.5 transition-transform" />
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
