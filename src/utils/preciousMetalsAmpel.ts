import { fetchStockHistory, type ChartDataPoint } from '../services/yahoo-finance';
import { analyzeBottomingPhase, type BottomingAnalysisResult } from './bottomingAnalysis';

export type MetalMode = 'gold' | 'silver';
export type AmpelColor = 'green' | 'yellow' | 'red';
export type AmpelId = 'dollar' | 'yields' | 'metal_vs_miners' | 'majors_vs_juniors';
export type AmpelRange = '3M' | '6M' | '1Y' | '3Y';

export interface AmpelSeriesPoint {
    dayKey: string;
    date: string;
    topValue: number;
    topSma50: number | null;
    bottomValue: number;
    bottomSma50: number | null;
}

export interface AmpelSignalResult {
    id: AmpelId;
    order: 1 | 2 | 3 | 4;
    title: string;
    shortTitle: string;
    color: AmpelColor;
    colorLabel: string;
    topSymbol: string;
    topDisplayLabel: string;
    topUnit: string;
    topDecimals: number;
    bottomSymbol: string;
    bottomDisplayLabel: string;
    bottomUnit: string;
    bottomDecimals: number;
    directionHint: string;
    currentValue: number;
    sma50: number | null;
    distSma50Pct: number | null;
    change1WPct: number | null;
    change1MPct: number | null;
    change3MPct: number | null;
    relativeOutperf1MPct?: number | null;
    hasFallingHighs?: boolean;
    headline: string;
    detail: string;
    series: AmpelSeriesPoint[];
}

export interface PreciousMetalsAmpelSnapshot {
    metal: MetalMode;
    fetchedAt: string;
    signals: AmpelSignalResult[];
    counts: {
        green: number;
        yellow: number;
        red: number;
    };
    overallColor: AmpelColor;
    overallTitle: string;
    overallSummary: string;
    spotQuote: {
        symbol: string;
        label: string;
        price: number;
        change1DPct: number | null;
        change1MPct: number | null;
        currency: string;
    } | null;
    minersQuote: {
        symbol: string;
        label: string;
        price: number;
        change1DPct: number | null;
        change1MPct: number | null;
        currency: string;
    } | null;
    juniorsQuote: {
        symbol: string;
        label: string;
        price: number;
        change1DPct: number | null;
        change1MPct: number | null;
        currency: string;
    } | null;
    goldSilverRatio: {
        current: number;
        change1MPct: number | null;
        sma50: number | null;
    } | null;
    metalBottoming: BottomingAnalysisResult | null;
    minersBottoming: BottomingAnalysisResult | null;
    isPartial: boolean;
}

interface DailyBar {
    dayKey: string;
    date: string;
    value: number;
    sma50: number | null;
    sma200: number | null;
}

const HISTORY_CACHE = new Map<string, { fetchedAt: number; bars: DailyBar[]; rawPoints: ChartDataPoint[] }>();
const SNAPSHOT_CACHE = new Map<MetalMode, { fetchedAt: number; data: PreciousMetalsAmpelSnapshot }>();
const CACHE_TTL_MS = 14 * 60 * 1000; // 14 Minuten (abgestimmt auf 15-Min.-Auto-Refresh in US-Handelszeit)

function normalizeDailyBars(points: ChartDataPoint[], scaleGuardYield = false): DailyBar[] {
    const byDay = new Map<string, ChartDataPoint>();
    for (const p of points) {
        if (!p || typeof p.value !== 'number' || !Number.isFinite(p.value) || p.value <= 0) continue;
        const dayKey = String(p.date).slice(0, 10);
        if (dayKey.length < 10) continue;
        byDay.set(dayKey, p);
    }

    const sortedKeys = Array.from(byDay.keys()).sort();
    const bars: DailyBar[] = sortedKeys.map(k => {
        const pt = byDay.get(k)!;
        const scale = scaleGuardYield && pt.value > 20 ? 0.1 : 1;
        return {
            dayKey: k,
            date: pt.date,
            value: pt.value * scale,
            sma50: typeof pt.sma50 === 'number' && Number.isFinite(pt.sma50) ? pt.sma50 * scale : null,
            sma200: typeof pt.sma200 === 'number' && Number.isFinite(pt.sma200) ? pt.sma200 * scale : null,
        };
    });

    // Backfill SMA 50 / SMA 200 where missing
    let sum50 = 0;
    let sum200 = 0;
    for (let i = 0; i < bars.length; i++) {
        sum50 += bars[i].value;
        if (i >= 50) sum50 -= bars[i - 50].value;
        if (bars[i].sma50 === null && i >= 49) {
            bars[i].sma50 = sum50 / 50;
        }

        sum200 += bars[i].value;
        if (i >= 200) sum200 -= bars[i - 200].value;
        if (bars[i].sma200 === null && i >= 199) {
            bars[i].sma200 = sum200 / 200;
        }
    }

    return bars;
}

async function fetchSymbolDaily3Y(
    symbol: string,
    options?: { forceRefresh?: boolean; scaleGuardYield?: boolean }
): Promise<{ bars: DailyBar[]; rawPoints: ChartDataPoint[] } | null> {
    const key = symbol.trim().toUpperCase();
    const cached = HISTORY_CACHE.get(key);
    if (!options?.forceRefresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
        return { bars: cached.bars, rawPoints: cached.rawPoints };
    }

    try {
        const res = await fetchStockHistory(symbol, '3Y');
        if (res?.data && res.data.length >= 20) {
            const bars = normalizeDailyBars(res.data, options?.scaleGuardYield);
            if (bars.length >= 20) {
                HISTORY_CACHE.set(key, { fetchedAt: Date.now(), bars, rawPoints: res.data });
                return { bars, rawPoints: res.data };
            }
        }
    } catch {
        // fallback to stale cache if available
    }

    if (cached) {
        return { bars: cached.bars, rawPoints: cached.rawPoints };
    }
    return null;
}

async function fetchWithFallback(
    primary: string,
    fallback: string,
    options?: { forceRefresh?: boolean; scaleGuardYield?: boolean }
): Promise<{ symbol: string; bars: DailyBar[]; rawPoints: ChartDataPoint[] } | null> {
    const first = await fetchSymbolDaily3Y(primary, options);
    if (first && first.bars.length >= 30) {
        return { symbol: primary, ...first };
    }
    const second = await fetchSymbolDaily3Y(fallback, options);
    if (second && second.bars.length >= 30) {
        return { symbol: fallback, ...second };
    }
    return null;
}

function computeSma50OnValues(values: number[]): (number | null)[] {
    const result: (number | null)[] = new Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
        sum += values[i];
        if (i >= 50) sum -= values[i - 50];
        if (i >= 49) {
            result[i] = sum / 50;
        }
    }
    return result;
}

function buildAlignedSeries(topBars: DailyBar[], bottomBars: DailyBar[]): AmpelSeriesPoint[] {
    if (topBars.length === 0 || bottomBars.length === 0) return [];
    const bottomMap = new Map<string, DailyBar>();
    for (const b of bottomBars) {
        bottomMap.set(b.dayKey, b);
    }

    const aligned: AmpelSeriesPoint[] = [];
    let lastBottom: DailyBar | null = null;
    for (const t of topBars) {
        const exact = bottomMap.get(t.dayKey);
        if (exact) {
            lastBottom = exact;
        }
        if (lastBottom) {
            aligned.push({
                dayKey: t.dayKey,
                date: t.date,
                topValue: t.value,
                topSma50: t.sma50,
                bottomValue: lastBottom.value,
                bottomSma50: lastBottom.sma50,
            });
        }
    }
    return aligned;
}

function buildRatioBars(numeratorBars: DailyBar[], denominatorBars: DailyBar[]): DailyBar[] {
    if (numeratorBars.length === 0 || denominatorBars.length === 0) return [];
    const denomMap = new Map<string, DailyBar>();
    for (const b of denominatorBars) {
        denomMap.set(b.dayKey, b);
    }

    const raw: { dayKey: string; date: string; value: number }[] = [];
    for (const n of numeratorBars) {
        const d = denomMap.get(n.dayKey);
        if (d && d.value > 0 && n.value > 0) {
            raw.push({
                dayKey: n.dayKey,
                date: n.date,
                value: n.value / d.value,
            });
        }
    }

    const sma50Arr = computeSma50OnValues(raw.map(r => r.value));
    return raw.map((r, idx) => ({
        dayKey: r.dayKey,
        date: r.date,
        value: r.value,
        sma50: sma50Arr[idx],
        sma200: null,
    }));
}

function pctChangeOverTradingDays(bars: DailyBar[], tradingDays: number): number | null {
    if (bars.length <= tradingDays) return null;
    const latest = bars[bars.length - 1].value;
    const prev = bars[bars.length - 1 - tradingDays].value;
    if (!prev || prev <= 0) return null;
    return ((latest - prev) / prev) * 100;
}

function getSma50Slope(bars: DailyBar[]): 'rising' | 'flat' | 'falling' {
    if (bars.length < 15) return 'flat';
    const latest = bars[bars.length - 1].sma50;
    const earlier = bars[bars.length - 11]?.sma50;
    if (!latest || !earlier || earlier <= 0) return 'flat';
    const deltaPct = ((latest - earlier) / earlier) * 100;
    if (deltaPct >= 0.25) return 'rising';
    if (deltaPct <= -0.25) return 'falling';
    return 'flat';
}

/**
 * Erkennt eine Abfolge fallender Hochs (Lower Highs) über die letzten ~90 Handelstage,
 * z. B. Oktober-Hoch -> tieferes Zwischenhoch -> aktueller Kurs darunter.
 */
function detectFallingHighs(bars: DailyBar[]): boolean {
    if (bars.length < 70) return false;
    const recent = bars.slice(-90);
    const n = recent.length;
    const seg1 = recent.slice(0, Math.floor(n * 0.42));
    const seg2 = recent.slice(Math.floor(n * 0.42), Math.floor(n * 0.78));
    const seg3 = recent.slice(Math.floor(n * 0.78));

    if (seg1.length === 0 || seg2.length === 0 || seg3.length === 0) return false;

    const max1 = Math.max(...seg1.map(b => b.value));
    const max2 = Math.max(...seg2.map(b => b.value));
    const max3 = Math.max(...seg3.map(b => b.value));
    const current = recent[recent.length - 1].value;

    const strictSequence = max1 > max2 * 1.004 && max2 > max3 * 1.002 && current < max1 * 0.985;
    const clearPullbackFromPeak = max1 > max3 * 1.015 && current < max2 * 0.992 && current < max1 * 0.975;
    return strictSequence || clearPullbackFromPeak;
}

function colorToGerman(color: AmpelColor): string {
    if (color === 'green') return 'Grün';
    if (color === 'yellow') return 'Gelb';
    return 'Rot';
}

function extractQuoteSummary(symbol: string, label: string, bars: DailyBar[] | null, currency: string) {
    if (!bars || bars.length === 0) return null;
    const latest = bars[bars.length - 1].value;
    const prev = bars.length >= 2 ? bars[bars.length - 2].value : null;
    const change1DPct = prev && prev > 0 ? ((latest - prev) / prev) * 100 : null;
    const change1MPct = pctChangeOverTradingDays(bars, 21);
    return {
        symbol,
        label,
        price: latest,
        change1DPct,
        change1MPct,
        currency,
    };
}

export function sliceAmpelSeriesByRange(series: AmpelSeriesPoint[], range: AmpelRange): AmpelSeriesPoint[] {
    if (series.length === 0) return [];
    const lastMs = new Date(series[series.length - 1].date).getTime();
    const daysBack = range === '3M' ? 92 : range === '6M' ? 183 : range === '1Y' ? 366 : 3 * 366;
    const cutoff = lastMs - daysBack * 24 * 3600 * 1000;
    const sliced = series.filter(pt => new Date(pt.date).getTime() >= cutoff);
    return sliced.length >= 5 ? sliced : series;
}

export async function loadPreciousMetalsAmpel(
    metal: MetalMode,
    options?: { forceRefresh?: boolean }
): Promise<PreciousMetalsAmpelSnapshot> {
    const cached = SNAPSHOT_CACHE.get(metal);
    if (!options?.forceRefresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
        return cached.data;
    }

    const metalName = metal === 'gold' ? 'Gold' : 'Silber';
    const minersName = metal === 'gold' ? 'Goldminen' : 'Silberminen';
    const juniorName = metal === 'gold' ? 'Junior-Goldminen' : 'Junior-Silberminen';

    const spotPrimary = metal === 'gold' ? 'GC=F' : 'SI=F';
    const spotFallback = metal === 'gold' ? 'GLD' : 'SLV';
    const metalEtfSymbol = metal === 'gold' ? 'GLD' : 'SLV';
    const minersEtfSymbol = metal === 'gold' ? 'GDX' : 'SIL';
    const juniorsEtfSymbol = metal === 'gold' ? 'GDXJ' : 'SILJ';
    const otherSpotSymbol = metal === 'gold' ? 'SI=F' : 'GC=F';

    const [
        dollarRes,
        yieldRes,
        spotRes,
        metalEtfRes,
        minersRes,
        juniorsRes,
        otherSpotRes,
    ] = await Promise.all([
        fetchWithFallback('DX-Y.NYB', 'UUP', { forceRefresh: options?.forceRefresh }),
        fetchSymbolDaily3Y('^TNX', { forceRefresh: options?.forceRefresh, scaleGuardYield: true }),
        fetchWithFallback(spotPrimary, spotFallback, { forceRefresh: options?.forceRefresh }),
        fetchSymbolDaily3Y(metalEtfSymbol, { forceRefresh: options?.forceRefresh }),
        fetchSymbolDaily3Y(minersEtfSymbol, { forceRefresh: options?.forceRefresh }),
        fetchSymbolDaily3Y(juniorsEtfSymbol, { forceRefresh: options?.forceRefresh }),
        fetchSymbolDaily3Y(otherSpotSymbol, { forceRefresh: options?.forceRefresh }),
    ]);

    const spotBars = spotRes?.bars || metalEtfRes?.bars || [];
    const spotSymbolActual = spotRes?.symbol || metalEtfSymbol;
    const signals: AmpelSignalResult[] = [];
    let isPartial = false;

    // --- AMPEL 1: US-DOLLAR (DXY) ---
    if (dollarRes && dollarRes.bars.length >= 20) {
        const bars = dollarRes.bars;
        const latest = bars[bars.length - 1];
        const sma50 = latest.sma50;
        const distSma50Pct = sma50 && sma50 > 0 ? ((latest.value - sma50) / sma50) * 100 : null;
        const change1WPct = pctChangeOverTradingDays(bars, 5);
        const change1MPct = pctChangeOverTradingDays(bars, 21);
        const change3MPct = pctChangeOverTradingDays(bars, 63);
        const slope = getSma50Slope(bars);
        const fallingHighs = detectFallingHighs(bars);

        let color: AmpelColor = 'red';
        let headline = `Steigender Dollar belastet ${metalName} – Trendwende abwarten.`;
        let detail = `Solange der US-Dollar über dem GD 50 Stärke zeigt, fehlt dem ${metalName}-Markt der Liquiditäts-Rückenwind.`;

        if (
            distSma50Pct !== null &&
            distSma50Pct <= -0.4 &&
            (slope === 'falling' || (change1MPct !== null && change1MPct <= -0.6))
        ) {
            color = 'green';
            headline = `Fallender Dollar liefert Liquiditäts-Rückenwind für ${metalName}.`;
            detail = `Der US-Dollar notiert unter dem GD 50 und schwächt sich ab – historisch ein starkes Umfeld für steigende Edelmetallpreise.`;
        } else if (
            (distSma50Pct !== null && distSma50Pct <= 0.4) ||
            fallingHighs ||
            (change1MPct !== null && change1MPct <= -0.7 && (distSma50Pct ?? 99) < 1.5)
        ) {
            color = 'yellow';
            headline = `Dollar verliert an Schwung – klare Trendwende steht noch aus.`;
            detail = fallingHighs
                ? `Erste fallende Hochs im Dollar sind sichtbar. Ein nachhaltiger Bruch unter den GD 50 schaltet die Ampel auf Grün.`
                : `Der Dollar konsolidiert nahe dem GD 50. Erst fallende Kurse unter dem GD 50 bringen echten Rückenwind.`;
        }

        const isDxy = dollarRes.symbol === 'DX-Y.NYB';
        signals.push({
            id: 'dollar',
            order: 1,
            title: '1 · US-Dollar',
            shortTitle: 'US-Dollar',
            color,
            colorLabel: colorToGerman(color),
            topSymbol: dollarRes.symbol,
            topDisplayLabel: isDxy ? 'US-Dollar-Index DXY' : 'US-Dollar ETF UUP',
            topUnit: isDxy ? 'Pkt.' : 'USD',
            topDecimals: 2,
            bottomSymbol: spotSymbolActual,
            bottomDisplayLabel: `${metalName} Spot`,
            bottomUnit: 'USD',
            bottomDecimals: 2,
            directionHint: `Fallender Dollar = gut für ${metalName}`,
            currentValue: latest.value,
            sma50,
            distSma50Pct,
            change1WPct,
            change1MPct,
            change3MPct,
            hasFallingHighs: fallingHighs,
            headline,
            detail,
            series: buildAlignedSeries(bars, spotBars),
        });
    } else {
        isPartial = true;
    }

    // --- AMPEL 2: US 10J ZINSEN (^TNX) ---
    if (yieldRes && yieldRes.bars.length >= 20) {
        const bars = yieldRes.bars;
        const latest = bars[bars.length - 1];
        const sma50 = latest.sma50;
        const distSma50Pct = sma50 && sma50 > 0 ? ((latest.value - sma50) / sma50) * 100 : null;
        const change1WPct = pctChangeOverTradingDays(bars, 5);
        const change1MPct = pctChangeOverTradingDays(bars, 21);
        const change3MPct = pctChangeOverTradingDays(bars, 63);
        const slope = getSma50Slope(bars);
        const fallingHighs = detectFallingHighs(bars);
        const absChange1M = bars.length > 21 ? latest.value - bars[bars.length - 22].value : null;

        let color: AmpelColor = 'red';
        let headline = `Steigende US-Zinsen bei ${latest.value.toFixed(2)} % drücken als Konkurrenz.`;
        let detail = `Da ${metalName} keine Zinsen zahlt, ziehen steigende Staatsanleihe-Renditen über dem GD 50 institutionelles Kapital ab.`;

        const highYieldCompetition = latest.value >= 4.65;
        if (
            distSma50Pct !== null &&
            distSma50Pct <= -1.0 &&
            (slope === 'falling' || fallingHighs) &&
            (absChange1M !== null && absChange1M <= -0.10) &&
            !highYieldCompetition
        ) {
            color = 'green';
            headline = `Fallende US-Zinsen bei ${latest.value.toFixed(2)} % bringen Liquidität für ${metalName}.`;
            detail = `Die 10J-Rendite fällt unter den GD 50 mit abnehmendem Zinsdruck – Anleihen verlieren gegenüber Edelmetallen an Attraktivität.`;
        } else if (
            fallingHighs ||
            (distSma50Pct !== null && distSma50Pct <= 0.5) ||
            (absChange1M !== null && absChange1M <= -0.08)
        ) {
            color = 'yellow';
            headline = highYieldCompetition
                ? `Anleihen bei ${latest.value.toFixed(2)} % noch Konkurrenz – erste fallende Hochs.`
                : `Zinsen flachen ab – klarer Abwärtstrend noch nicht bestätigt.`;
            detail = fallingHighs
                ? `Es bilden sich erste fallende Hochs bei den 10J-Renditen. Dreht der Trend klar unter den GD 50, wechselt die Ampel auf Grün.`
                : `Der Renditedruck lässt nach, aber erst eine bestätigte Abwärtsbewegung unter dem GD 50 entlastet ${metalName} nachhaltig.`;
        }

        signals.push({
            id: 'yields',
            order: 2,
            title: '2 · US 10J Zinsen',
            shortTitle: 'Zinsen',
            color,
            colorLabel: colorToGerman(color),
            topSymbol: '^TNX',
            topDisplayLabel: 'US 10J Staatsanleihen',
            topUnit: '%',
            topDecimals: 2,
            bottomSymbol: spotSymbolActual,
            bottomDisplayLabel: `${metalName} Spot`,
            bottomUnit: 'USD',
            bottomDecimals: 2,
            directionHint: `Fallende Zinsen = gut für ${metalName}`,
            currentValue: latest.value,
            sma50,
            distSma50Pct,
            change1WPct,
            change1MPct,
            change3MPct,
            hasFallingHighs: fallingHighs,
            headline,
            detail,
            series: buildAlignedSeries(bars, spotBars),
        });
    } else {
        isPartial = true;
    }

    // --- AMPEL 3: METALL VS. GROSSE MINEN (GLD / GDX oder SLV / SIL) ---
    if (metalEtfRes && minersRes && metalEtfRes.bars.length >= 20 && minersRes.bars.length >= 20) {
        const ratioBars = buildRatioBars(metalEtfRes.bars, minersRes.bars);
        const latest = ratioBars[ratioBars.length - 1];
        const sma50 = latest?.sma50 ?? null;
        const distSma50Pct = latest && sma50 && sma50 > 0 ? ((latest.value - sma50) / sma50) * 100 : null;
        const change1WPct = pctChangeOverTradingDays(ratioBars, 5);
        const change1MPct = pctChangeOverTradingDays(ratioBars, 21);
        const change3MPct = pctChangeOverTradingDays(ratioBars, 63);

        const metal1M = pctChangeOverTradingDays(metalEtfRes.bars, 21);
        const miners1M = pctChangeOverTradingDays(minersRes.bars, 21);
        const relativeOutperf1MPct = (miners1M !== null && metal1M !== null) ? miners1M - metal1M : null;

        let color: AmpelColor = 'red';
        let headline = `${minersName} laufen schwächer als ${metalName} – Warnsignal aktiv.`;
        let detail = `Steigt das ${metalEtfSymbol} / ${minersEtfSymbol} Ratio, verlieren die Minen relativ zum Metall. In solchen Phasen wirkt der Minen-Hebel gegen Anleger.`;

        if (
            (distSma50Pct !== null && distSma50Pct <= -0.5 && (change1MPct ?? 0) <= -0.8) ||
            ((change1MPct ?? 0) <= -2.2 && (relativeOutperf1MPct ?? 0) >= 2.0)
        ) {
            color = 'green';
            headline = `${minersName} laufen stärker als ${metalName} – Frühindikator auf Grün.`;
            detail = `Das fallende ${metalEtfSymbol} / ${minersEtfSymbol} Ratio zeigt relative Stärke der Minen gegenüber dem Metall – historisch oft der Vorläufer größerer Aufwärtswellen.`;
        } else if (
            (distSma50Pct !== null && distSma50Pct <= 0.5) ||
            (change1MPct !== null && change1MPct <= 0.6) ||
            (change1WPct !== null && change1WPct <= -1.2)
        ) {
            color = 'yellow';
            headline = `${minersName} stabilisieren sich gegenüber ${metalName}.`;
            detail = `Das Ratio flacht ab und zeigt erste relative Erholung der Minen. Für Grün sollte das Ratio nachhaltig unter den GD 50 fallen.`;
        }

        if (latest) {
            signals.push({
                id: 'metal_vs_miners',
                order: 3,
                title: `3 · ${metalName} vs. Minen`,
                shortTitle: `${metalName} / Minen`,
                color,
                colorLabel: colorToGerman(color),
                topSymbol: `${metalEtfSymbol}/${minersEtfSymbol}`,
                topDisplayLabel: `${metalEtfSymbol} / ${minersEtfSymbol} Ratio`,
                topUnit: '',
                topDecimals: 2,
                bottomSymbol: minersEtfSymbol,
                bottomDisplayLabel: `${minersName} ETF ${minersEtfSymbol}`,
                bottomUnit: 'USD',
                bottomDecimals: 2,
                directionHint: `Fallendes Ratio = ${minersName} stärker als ${metalName}`,
                currentValue: latest.value,
                sma50,
                distSma50Pct,
                change1WPct,
                change1MPct,
                change3MPct,
                relativeOutperf1MPct,
                headline,
                detail,
                series: buildAlignedSeries(ratioBars, minersRes.bars),
            });
        }
    } else {
        isPartial = true;
    }

    // --- AMPEL 4: GROSSE MINEN VS. JUNIOR-MINEN (GDX / GDXJ oder SIL / SILJ) ---
    if (minersRes && juniorsRes && minersRes.bars.length >= 20 && juniorsRes.bars.length >= 20) {
        const ratioBars = buildRatioBars(minersRes.bars, juniorsRes.bars);
        const latest = ratioBars[ratioBars.length - 1];
        const sma50 = latest?.sma50 ?? null;
        const distSma50Pct = latest && sma50 && sma50 > 0 ? ((latest.value - sma50) / sma50) * 100 : null;
        const change1WPct = pctChangeOverTradingDays(ratioBars, 5);
        const change1MPct = pctChangeOverTradingDays(ratioBars, 21);
        const change3MPct = pctChangeOverTradingDays(ratioBars, 63);

        const majors1M = pctChangeOverTradingDays(minersRes.bars, 21);
        const juniors1M = pctChangeOverTradingDays(juniorsRes.bars, 21);
        const relativeOutperf1MPct = (juniors1M !== null && majors1M !== null) ? juniors1M - majors1M : null;

        let color: AmpelColor = 'red';
        let headline = `Kleine Minen laufen noch schwächer als die Grossen.`;
        let detail = `Ein steigendes ${minersEtfSymbol} / ${juniorsEtfSymbol} Ratio zeigt Risikoaversion: In echten Bullen-Runs müssen die ${juniorName} stärker anspringen als die Grossen.`;

        if (
            (distSma50Pct !== null && distSma50Pct <= -0.5 && (change1MPct ?? 0) <= -0.8) ||
            ((change1MPct ?? 0) <= -2.0 && (relativeOutperf1MPct ?? 0) >= 1.8)
        ) {
            color = 'green';
            headline = `Junior-Minen schlagen die Grossen – Risikoappetit bestätigt den Run.`;
            detail = `Das fallende ${minersEtfSymbol} / ${juniorsEtfSymbol} Ratio zeigt, dass Kapital gezielt in die hebelstärkeren Juniors strömt – typisches Signal starker Aufwärtsschübe.`;
        } else if (
            (distSma50Pct !== null && distSma50Pct <= 0.4) ||
            (change1MPct !== null && change1MPct <= 0.5) ||
            (change1WPct !== null && change1WPct <= -1.0)
        ) {
            color = 'yellow';
            headline = `Junior-Minen halten mit den Grossen Schritt – Ausbruch steht noch aus.`;
            detail = `Keine ausgeprägte Schwäche mehr bei ${juniorsEtfSymbol}. Für ein klares Grün sollten Juniors die großen Produzenten spürbar outperformen.`;
        }

        if (latest) {
            signals.push({
                id: 'majors_vs_juniors',
                order: 4,
                title: '4 · Junior-Minen',
                shortTitle: 'Juniors',
                color,
                colorLabel: colorToGerman(color),
                topSymbol: `${minersEtfSymbol}/${juniorsEtfSymbol}`,
                topDisplayLabel: `${minersEtfSymbol} / ${juniorsEtfSymbol} Ratio`,
                topUnit: '',
                topDecimals: 3,
                bottomSymbol: juniorsEtfSymbol,
                bottomDisplayLabel: `${juniorName} ETF ${juniorsEtfSymbol}`,
                bottomUnit: 'USD',
                bottomDecimals: 2,
                directionHint: `Fallendes Ratio = Juniors stärker als Grosse`,
                currentValue: latest.value,
                sma50,
                distSma50Pct,
                change1WPct,
                change1MPct,
                change3MPct,
                relativeOutperf1MPct,
                headline,
                detail,
                series: buildAlignedSeries(ratioBars, juniorsRes.bars),
            });
        }
    } else {
        isPartial = true;
    }

    // --- GESAMT-KONFLUENZ ---
    const counts = {
        green: signals.filter(s => s.color === 'green').length,
        yellow: signals.filter(s => s.color === 'yellow').length,
        red: signals.filter(s => s.color === 'red').length,
    };

    const score = counts.green * 2 + counts.yellow;
    let overallColor: AmpelColor = 'red';
    let overallTitle = 'Gegenwind · Abwarten';
    let overallSummary = `Makro und relative Minen-Stärke sprechen noch gegen grössere ${metalName}-Einstiege. Minen bleiben zyklisch und brauchen klare Bestätigung.`;

    if (counts.green >= 3 || score >= 6) {
        overallColor = 'green';
        overallTitle = counts.green === 4 ? 'Voller Rückenwind · Alle Ampeln grün' : 'Rückenwind · Einstiegsfenster offen';
        overallSummary = `Die Mehrheit der vier Ampeln steht auf Grün – gutes Chance-Risiko-Verhältnis für gestaffelte ${metalName}- und Minen-Positionen mit Charttechnik-Timing.`;
    } else if (counts.green >= 2 || score >= 4) {
        overallColor = 'yellow';
        overallTitle = 'Übergangsphase · Erste Tranche möglich';
        overallSummary = `Mehrere Treiber drehen in die richtige Richtung. Erste kleine Start-Positionen sind vertretbar, volle Grösse erst bei weiteren grünen Ampeln.`;
    } else if (counts.green === 1 && counts.yellow >= 1) {
        overallColor = 'yellow';
        overallTitle = 'Frühphase · Selektiv beobachten';
        overallSummary = `Ein erstes positives Signal ist aktiv, aber Dollar oder Juniors bremsen noch. Geduld bewahren oder maximal eine kleine Beobachtungs-Tranche prüfen.`;
    }

    // --- GOLD / SILBER RATIO ---
    let goldSilverRatio: PreciousMetalsAmpelSnapshot['goldSilverRatio'] = null;
    const goldBarsForRatio = metal === 'gold' ? spotRes?.bars : otherSpotRes?.bars;
    const silverBarsForRatio = metal === 'silver' ? spotRes?.bars : otherSpotRes?.bars;
    if (goldBarsForRatio && silverBarsForRatio && goldBarsForRatio.length >= 25 && silverBarsForRatio.length >= 25) {
        const gsRatioBars = buildRatioBars(goldBarsForRatio, silverBarsForRatio);
        if (gsRatioBars.length > 0) {
            const lastGs = gsRatioBars[gsRatioBars.length - 1];
            goldSilverRatio = {
                current: lastGs.value,
                change1MPct: pctChangeOverTradingDays(gsRatioBars, 21),
                sma50: lastGs.sma50,
            };
        }
    }

    // --- BODENBILDUNGS-TIMING (bestehende 5-Phasen-Engine) ---
    const sliceLast1YRaw = (pts?: ChartDataPoint[]): ChartDataPoint[] => {
        if (!pts || pts.length === 0) return [];
        const lastMs = new Date(pts[pts.length - 1].date).getTime();
        const cutoff = lastMs - 366 * 24 * 3600 * 1000;
        const filtered = pts.filter(p => new Date(p.date).getTime() >= cutoff);
        return filtered.length >= 60 ? filtered : pts.slice(-260);
    };

    const metalBottoming = spotRes?.rawPoints
        ? analyzeBottomingPhase(sliceLast1YRaw(spotRes.rawPoints), spotSymbolActual, 'USD')
        : null;
    const minersBottoming = minersRes?.rawPoints
        ? analyzeBottomingPhase(sliceLast1YRaw(minersRes.rawPoints), minersEtfSymbol, 'USD')
        : null;

    const snapshot: PreciousMetalsAmpelSnapshot = {
        metal,
        fetchedAt: new Date().toISOString(),
        signals,
        counts,
        overallColor,
        overallTitle,
        overallSummary,
        spotQuote: extractQuoteSummary(spotSymbolActual, `${metalName} Spot`, spotRes?.bars || null, 'USD'),
        minersQuote: extractQuoteSummary(minersEtfSymbol, `${minersName} ${minersEtfSymbol}`, minersRes?.bars || null, 'USD'),
        juniorsQuote: extractQuoteSummary(juniorsEtfSymbol, `${juniorName} ${juniorsEtfSymbol}`, juniorsRes?.bars || null, 'USD'),
        goldSilverRatio,
        metalBottoming,
        minersBottoming,
        isPartial,
    };

    SNAPSHOT_CACHE.set(metal, { fetchedAt: Date.now(), data: snapshot });
    return snapshot;
}
