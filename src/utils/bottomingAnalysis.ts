import { fetchStockHistory, type ChartDataPoint } from '../services/yahoo-finance';
import { isSpotCryptoSymbol } from './market';

export type SlopeDirection = 'rising' | 'flat' | 'falling';
export type StructureType = 'higher_low' | 'double_bottom' | 'none';
export type CheckStatus = 'pass' | 'partial' | 'fail';

export type BottomingRegime =
    | 'downtrend'          // Phase 1: Abwärtstrend / Ausverkauf
    | 'stabilizing'        // Phase 2: Erste Stabilisierung (Zeit & Erholung)
    | 'bottoming'          // Phase 3: Bodenbildung aktiv (GD 50 / Höheres Tief)
    | 'breakout'           // Phase 4: Trendbruch (über SMA 200)
    | 'confirmed_reversal' // Phase 5: Bestätigte Trendwende (Goldenes Kreuz)
    | 'uptrend'            // Sonderfall Phase 5: Intakter Aufwärtstrend ohne tiefe Vorkorrektur
    | 'uptrend_pullback';  // Sonderfall: Normale Korrektur im intakten Aufwärtstrend

export interface BottomingCheckItem {
    id: 'time_hold' | 'structure' | 'sma50' | 'sma200' | 'golden_cross';
    label: string;
    status: CheckStatus;
    summary: string;
    detail: string;
}

export interface BottomingAnalysisResult {
    phase: 1 | 2 | 3 | 4 | 5;
    regime: BottomingRegime;
    phaseTitle: string;
    phaseShortLabel: string;
    isCrypto: boolean;
    currentPrice: number;
    // Low & rebound metrics
    lowPrice: number;
    lowDate: string;
    daysSinceLow: number;
    tradingDaysSinceLow: number;
    reboundFromLowPct: number;
    correctionDepthPct: number; // negative % from prior peak to low
    peakPrice1Y: number;
    drawdownFromPeakPct: number;
    // Structure (W-bottom / higher low)
    structure: StructureType;
    secondLowPrice: number | null;
    secondLowDate: string | null;
    // Short-term momentum (1W = 5 trading days, 1M = 21 trading days)
    change1WPct: number | null;
    change1MPct: number | null;
    shortTermTrend: SlopeDirection;
    // Moving averages
    sma50: number | null;
    sma200: number | null;
    distSma50Pct: number | null;
    distSma200Pct: number | null;
    sma50Slope: SlopeDirection;
    sma200Slope: SlopeDirection;
    daysAboveSma50: number;
    daysAboveSma200: number;
    isGoldenCross: boolean;
    goldenCrossDaysAgo: number | null;
    deathCrossDaysAgo: number | null;
    // Interpretation & guidance
    headline: string;
    nextTrigger: string;
    warning: string | null;
    typicalDurationLabel: string;
    checks: BottomingCheckItem[];
    passedCount: number;
}

interface DailyPoint {
    dayKey: string;
    date: string;
    value: number;
    sma50: number | null;
    sma200: number | null;
}

// Lightweight 15-min in-memory cache so StockDetail & Fairer Wert share 1Y daily history without duplicate requests
const DAILY_HISTORY_CACHE = new Map<string, { fetchedAt: number; data: ChartDataPoint[] }>();
const CACHE_TTL_MS = 15 * 60 * 1000;

export async function getDailyHistoryForBottoming(
    symbol: string,
    existingDailyPoints?: ChartDataPoint[] | null
): Promise<ChartDataPoint[] | null> {
    const key = (symbol || '').trim().toUpperCase();
    if (!key) return null;

    // Reuse already loaded daily history when it has >= 180 trading days
    if (existingDailyPoints && existingDailyPoints.length >= 180) {
        const daySet = new Set(existingDailyPoints.map(p => String(p.date).slice(0, 10)));
        if (daySet.size >= 180) {
            DAILY_HISTORY_CACHE.set(key, { fetchedAt: Date.now(), data: existingDailyPoints });
            return existingDailyPoints;
        }
    }

    const cached = DAILY_HISTORY_CACHE.get(key);
    if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
        return cached.data;
    }

    try {
        const res = await fetchStockHistory(symbol, '1Y');
        if (res?.data && res.data.length > 0) {
            DAILY_HISTORY_CACHE.set(key, { fetchedAt: Date.now(), data: res.data });
            return res.data;
        }
    } catch {
        // ignore network error
    }
    return cached?.data || null;
}

function normalizeToDailyPoints(rawPoints: ChartDataPoint[], livePrice?: number): DailyPoint[] {
    const byDay = new Map<string, ChartDataPoint>();
    for (const p of rawPoints) {
        if (!p || typeof p.value !== 'number' || !Number.isFinite(p.value) || p.value <= 0) continue;
        const dayKey = String(p.date).slice(0, 10);
        if (!dayKey || dayKey.length < 10) continue;
        byDay.set(dayKey, p);
    }

    const sortedKeys = Array.from(byDay.keys()).sort();
    const daily: DailyPoint[] = sortedKeys.map(k => {
        const pt = byDay.get(k)!;
        return {
            dayKey: k,
            date: pt.date,
            value: pt.value,
            sma50: typeof pt.sma50 === 'number' && Number.isFinite(pt.sma50) ? pt.sma50 : null,
            sma200: typeof pt.sma200 === 'number' && Number.isFinite(pt.sma200) ? pt.sma200 : null
        };
    });

    if (daily.length === 0) return daily;

    // Update latest point with live price if supplied, valid, and same unit scale (protects against GBp/GBP mismatches)
    if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0) {
        const lastVal = daily[daily.length - 1].value;
        const ratio = lastVal > 0 ? livePrice / lastVal : 1;
        if (ratio > 0.25 && ratio < 4) {
            daily[daily.length - 1] = {
                ...daily[daily.length - 1],
                value: livePrice
            };
        }
    }

    // Backfill local SMA 50 / SMA 200 if missing on points
    const needsSma50 = daily[daily.length - 1].sma50 === null;
    const needsSma200 = daily[daily.length - 1].sma200 === null;
    if (needsSma50 || needsSma200) {
        let sum50 = 0;
        let sum200 = 0;
        for (let i = 0; i < daily.length; i++) {
            const v = daily[i].value;
            sum50 += v;
            sum200 += v;
            if (i >= 50) sum50 -= daily[i - 50].value;
            if (i >= 200) sum200 -= daily[i - 200].value;
            if (needsSma50 && i >= 49) {
                daily[i].sma50 = sum50 / 50;
            }
            if (needsSma200 && i >= 199) {
                daily[i].sma200 = sum200 / 200;
            }
        }
    }

    return daily;
}

function getSlopeDirection(current: number | null, previous: number | null, thresholdPct: number): SlopeDirection {
    if (current === null || previous === null || previous <= 0) return 'flat';
    const pct = ((current - previous) / previous) * 100;
    if (pct > thresholdPct) return 'rising';
    if (pct < -thresholdPct) return 'falling';
    return 'flat';
}

function slopeWord(slope: SlopeDirection): string {
    if (slope === 'rising') return 'steigend';
    if (slope === 'falling') return 'fallend';
    return 'abflachend';
}

function formatDaysGerman(days: number): string {
    return days === 1 ? '1 Tag' : `${days} Tagen`;
}

function formatPriceShort(value: number, currency: string): string {
    const decimals = value >= 1000 ? 0 : value >= 10 ? 2 : 3;
    const formatted = new Intl.NumberFormat('de-CH', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
    }).format(value);
    return `${formatted} ${currency}`;
}

export function analyzeBottomingPhase(
    rawPoints: ChartDataPoint[],
    symbol: string,
    currency: string,
    livePrice?: number
): BottomingAnalysisResult | null {
    const dailyAll = normalizeToDailyPoints(rawPoints, livePrice);
    if (dailyAll.length < 30) return null;

    // Use the most recent ~260 trading days (~1 year) for clean phase detection
    const daily = dailyAll.length > 265 ? dailyAll.slice(-265) : dailyAll;
    const n = daily.length;
    const last = daily[n - 1];
    const currentPrice = last.value;
    const isCrypto = isSpotCryptoSymbol(symbol || '');
    const displayCurr = currency === 'GBp' ? 'GBP' : (currency || 'CHF');

    // Asset-class-calibrated thresholds (crypto moves ~2x wider than equities)
    const minStableDays = isCrypto ? 21 : 14;
    const earlyStableDays = isCrypto ? 12 : 10;
    const minReboundPct = isCrypto ? 8 : 5;
    const meaningfulCorrectionPct = isCrypto ? -20 : -12;
    const minBounceForStructure = isCrypto ? 0.08 : 0.04;
    const minPullbackForStructure = isCrypto ? 0.04 : 0.02;
    const minRecoveryAfterRetest = isCrypto ? 0.03 : 0.015;

    // 1. Find 1Y peak first, then locate the relevant correction low!
    // If the asset is currently pulling back from a recent peak (e.g. VWRA rallying to 190 and dropping to 175),
    // the active correction low MUST be measured AFTER that peak — not an old low from 8 months ago before the rally!
    const windowStart = Math.max(0, n - 180);
    let peakIdx = windowStart;
    for (let i = windowStart + 1; i < n; i++) {
        if (daily[i].value > daily[peakIdx].value) {
            peakIdx = i;
        }
    }
    let peakPrice1Y = daily[0].value;
    for (let i = 1; i < n; i++) {
        if (daily[i].value > peakPrice1Y) peakPrice1Y = daily[i].value;
    }

    const peakPriceRecent = daily[peakIdx].value;
    const drawdownFromRecentPeakPct = peakPriceRecent > 0 ? ((currentPrice - peakPriceRecent) / peakPriceRecent) * 100 : 0;
    const drawdownFromPeakPct = peakPrice1Y > 0 ? ((currentPrice - peakPrice1Y) / peakPrice1Y) * 100 : 0;

    // Use post-peak low whenever we are in an active drawdown from the recent peak (at least -4% stocks / -8% crypto)
    const activeDrawdownThreshold = isCrypto ? -8 : -4;
    const usePostPeakLow = peakIdx < n - 1 && drawdownFromRecentPeakPct <= activeDrawdownThreshold;
    const lowSearchStart = usePostPeakLow ? peakIdx : windowStart;

    let lowIdx = lowSearchStart;
    for (let i = lowSearchStart + 1; i < n; i++) {
        if (daily[i].value < daily[lowIdx].value) {
            lowIdx = i;
        }
    }
    const lowPt = daily[lowIdx];
    const lowPrice = lowPt.value;
    const lowDate = lowPt.dayKey;

    const msPerDay = 86400000;
    const lowMs = new Date(`${lowPt.dayKey}T00:00:00Z`).getTime();
    const lastMs = new Date(`${last.dayKey}T00:00:00Z`).getTime();
    const daysSinceLow = Math.max(0, Math.round((lastMs - lowMs) / msPerDay));
    const tradingDaysSinceLow = Math.max(0, n - 1 - lowIdx);
    const reboundFromLowPct = lowPrice > 0 ? ((currentPrice - lowPrice) / lowPrice) * 100 : 0;

    // Peak before low (for correction depth)
    let peakBeforeLow = daily[0].value;
    for (let i = 1; i <= lowIdx; i++) {
        if (daily[i].value > peakBeforeLow) peakBeforeLow = daily[i].value;
    }
    const correctionDepthPct = peakBeforeLow > 0 ? ((lowPrice - peakBeforeLow) / peakBeforeLow) * 100 : 0;

    // Short-term 1W (~5 trading days) and 1M (~21 trading days) performance so user sees short-term vs long-term trend at a glance
    const idx1W = Math.max(0, n - 1 - (isCrypto ? 7 : 5));
    const idx1M = Math.max(0, n - 1 - (isCrypto ? 30 : 21));
    const change1WPct = daily[idx1W].value > 0 ? ((currentPrice - daily[idx1W].value) / daily[idx1W].value) * 100 : null;
    const change1MPct = daily[idx1M].value > 0 ? ((currentPrice - daily[idx1M].value) / daily[idx1M].value) * 100 : null;
    const shortTermThreshold = isCrypto ? 3.5 : 1.5;
    const shortTermTrend: SlopeDirection =
        change1WPct !== null && change1MPct !== null
            ? (change1WPct < -shortTermThreshold && change1MPct < -shortTermThreshold
                ? 'falling'
                : change1WPct > shortTermThreshold && change1MPct > shortTermThreshold
                    ? 'rising'
                    : change1MPct < -shortTermThreshold * 2
                        ? 'falling'
                        : change1MPct > shortTermThreshold * 2
                            ? 'rising'
                            : 'flat')
            : 'flat';

    // 2. Detect Higher Low / Double Bottom structure after the low (works even after breakout above first bounce peak!)
    let structure: StructureType = 'none';
    let secondLowPrice: number | null = null;
    let secondLowDate: string | null = null;

    if (tradingDaysSinceLow >= 10) {
        const post = daily.slice(lowIdx); // index 0 is lowPt
        // Scan for any valid bounce peak followed by a meaningful pullback trough that held and recovered
        let runningPeakVal = lowPrice;
        let runningPeakIdx = 0;
        let bestCandidate: { idx: number; val: number; type: StructureType } | null = null;

        for (let i = 3; i < post.length - 2; i++) {
            if (post[i].value > runningPeakVal) {
                runningPeakVal = post[i].value;
                runningPeakIdx = i;
            }
            if (runningPeakIdx >= 3 && runningPeakVal >= lowPrice * (1 + minBounceForStructure)) {
                const pullbackFromBounce = (runningPeakVal - post[i].value) / runningPeakVal;
                const bouncedOffRetest = currentPrice >= post[i].value * (1 + minRecoveryAfterRetest);
                if (pullbackFromBounce >= minPullbackForStructure && bouncedOffRetest && post[i].value >= lowPrice * 0.985) {
                    // Track the deepest point of the current pullback swing, preferring the latest valid swing
                    const candType: StructureType = post[i].value >= lowPrice * 1.02 ? 'higher_low' : 'double_bottom';
                    if (!bestCandidate || runningPeakIdx > bestCandidate.idx || post[i].value < bestCandidate.val) {
                        bestCandidate = { idx: i, val: post[i].value, type: candType };
                    }
                }
            }
        }

        if (bestCandidate) {
            structure = bestCandidate.type;
            secondLowPrice = bestCandidate.val;
            secondLowDate = post[bestCandidate.idx].dayKey;
        }
    }

    // 3. Moving Averages & Slopes
    const sma50 = last.sma50;
    const sma200 = last.sma200;
    const distSma50Pct = sma50 && sma50 > 0 ? ((currentPrice - sma50) / sma50) * 100 : null;
    const distSma200Pct = sma200 && sma200 > 0 ? ((currentPrice - sma200) / sma200) * 100 : null;

    const prevSma50 = n > 11 ? daily[n - 11].sma50 : daily[0].sma50;
    const prevSma200 = n > 21 ? daily[n - 21].sma200 : daily[0].sma200;
    const sma50Slope = getSlopeDirection(sma50, prevSma50, isCrypto ? 0.6 : 0.35);
    const sma200Slope = getSlopeDirection(sma200, prevSma200, isCrypto ? 0.45 : 0.25);

    let daysAboveSma50 = 0;
    for (let i = n - 1; i >= 0; i--) {
        if (daily[i].sma50 !== null && daily[i].value > daily[i].sma50!) {
            daysAboveSma50++;
        } else {
            break;
        }
    }
    let daysAboveSma200 = 0;
    for (let i = n - 1; i >= 0; i--) {
        if (daily[i].sma200 !== null && daily[i].value > daily[i].sma200!) {
            daysAboveSma200++;
        } else {
            break;
        }
    }

    const aboveSma50 = sma50 !== null && currentPrice > sma50;
    const aboveSma200 = sma200 !== null && currentPrice > sma200;
    const isGoldenCross = sma50 !== null && sma200 !== null && sma50 > sma200;

    // Detect most recent Golden Cross or Death Cross in the last 120 trading days
    let goldenCrossDaysAgo: number | null = null;
    let deathCrossDaysAgo: number | null = null;
    const crossLookbackStart = Math.max(1, n - 120);
    for (let i = n - 1; i >= crossLookbackStart; i--) {
        const cur50 = daily[i].sma50;
        const cur200 = daily[i].sma200;
        const prv50 = daily[i - 1].sma50;
        const prv200 = daily[i - 1].sma200;
        if (cur50 === null || cur200 === null || prv50 === null || prv200 === null) continue;
        if (goldenCrossDaysAgo === null && prv50 <= prv200 && cur50 > cur200) {
            const crossMs = new Date(`${daily[i].dayKey}T00:00:00Z`).getTime();
            goldenCrossDaysAgo = Math.max(0, Math.round((lastMs - crossMs) / msPerDay));
        }
        if (deathCrossDaysAgo === null && prv50 >= prv200 && cur50 < cur200) {
            const crossMs = new Date(`${daily[i].dayKey}T00:00:00Z`).getTime();
            deathCrossDaysAgo = Math.max(0, Math.round((lastMs - crossMs) / msPerDay));
        }
    }

    // 4. Build the 5 transparent technical checks
    const timeHoldStatus: CheckStatus =
        daysSinceLow >= minStableDays && reboundFromLowPct >= minReboundPct
            ? 'pass'
            : (daysSinceLow >= earlyStableDays && reboundFromLowPct >= minReboundPct * 0.7) || daysSinceLow >= minStableDays
                ? 'partial'
                : 'fail';

    const structureStatus: CheckStatus =
        structure === 'higher_low'
            ? 'pass'
            : structure === 'double_bottom'
                ? 'pass'
                : daysSinceLow >= minStableDays && reboundFromLowPct >= minReboundPct
                    ? 'partial'
                    : 'fail';

    const sma50Status: CheckStatus =
        aboveSma50 && daysAboveSma50 >= 3 && sma50Slope !== 'falling'
            ? 'pass'
            : aboveSma50 || (distSma50Pct !== null && distSma50Pct >= -3 && sma50Slope !== 'falling')
                ? 'partial'
                : 'fail';

    const sma200Status: CheckStatus =
        aboveSma200 && daysAboveSma200 >= 3
            ? 'pass'
            : aboveSma200
                ? 'partial'
                : 'fail';

    const goldenCrossStatus: CheckStatus =
        isGoldenCross && sma200Slope !== 'falling'
            ? 'pass'
            : isGoldenCross
                ? 'partial'
                : 'fail';

    const checks: BottomingCheckItem[] = [
        {
            id: 'time_hold',
            label: '1. Zeitdauer & Tief hält',
            status: timeHoldStatus,
            summary: daysSinceLow === 0
                ? `Neues Tief heute · ${formatPriceShort(lowPrice, displayCurr)}`
                : `Tief vor ${formatDaysGerman(daysSinceLow)} · +${reboundFromLowPct.toFixed(1)} % Erholung`,
            detail: `Ziel: Mind. ${minStableDays} Tage ohne tieferes Tief und +${minReboundPct} % Abstand zum Tief (${formatPriceShort(lowPrice, displayCurr)}).`
        },
        {
            id: 'structure',
            label: '2. Struktur · Höheres Tief',
            status: structureStatus,
            summary: structure === 'higher_low' && secondLowPrice
                ? `Höheres Tief bei ${formatPriceShort(secondLowPrice, displayCurr)}`
                : structure === 'double_bottom' && secondLowPrice
                    ? `Doppel-Tief gehalten bei ${formatPriceShort(secondLowPrice, displayCurr)}`
                    : 'Noch kein zweites Tief getestet',
            detail: 'Ein erfolgreicher Rücktest über dem ersten Tief (W-Formation) trennt echte Bodenbildung von einem kurzen Strohfeuer.'
        },
        {
            id: 'sma50',
            label: '3. Ausbruch über GD 50',
            status: sma50Status,
            summary: sma50 !== null && distSma50Pct !== null
                ? aboveSma50
                    ? `Seit ${daysAboveSma50} T. über GD 50 · ${slopeWord(sma50Slope)}`
                    : `${distSma50Pct.toFixed(1)} % unter GD 50 · ${slopeWord(sma50Slope)}`
                : 'GD 50 nicht verfügbar',
            detail: sma50 !== null
                ? `GD 50 liegt bei ${formatPriceShort(sma50, displayCurr)}. Nachhaltig ab mind. 3 Tagen darüber.`
                : 'Benötigt mind. 50 Handelstage.'
        },
        {
            id: 'sma200',
            label: '4. Trendbruch über SMA 200',
            status: sma200Status,
            summary: sma200 !== null && distSma200Pct !== null
                ? aboveSma200
                    ? `Seit ${daysAboveSma200} T. über SMA 200 · ${slopeWord(sma200Slope)}`
                    : `${distSma200Pct.toFixed(1)} % unter SMA 200 · ${slopeWord(sma200Slope)}`
                : 'SMA 200 nicht verfügbar',
            detail: sma200 !== null
                ? `200-Tage-Linie liegt bei ${formatPriceShort(sma200, displayCurr)} und markiert die Grenze zwischen Abwärts- und Aufwärtstrend.`
                : 'Benötigt mind. 200 Handelstage.'
        },
        {
            id: 'golden_cross',
            label: '5. Goldenes Kreuz',
            status: goldenCrossStatus,
            summary: isGoldenCross
                ? goldenCrossDaysAgo !== null
                    ? `Vor ${goldenCrossDaysAgo} Tagen · SMA 200 ${slopeWord(sma200Slope)}`
                    : `GD 50 über SMA 200 · SMA 200 ${slopeWord(sma200Slope)}`
                : sma50 !== null && sma200 !== null && sma200 > 0
                    ? `GD 50 noch ${(((sma50 - sma200) / sma200) * 100).toFixed(1)} % unter SMA 200`
                    : 'Noch nicht gebildet',
            detail: 'GD 50 kreuzt den SMA 200 von unten nach oben – stärkstes Bestätigungssignal, wenn der SMA 200 selbst mitdreht.'
        }
    ];

    const passedCount = checks.filter(c => c.status === 'pass').length;

    // 5. Determine overall regime & phase (1..5) cleanly including Uptrend / Pullback edge cases
    // IMPORTANT: A breakdown clearly below SMA 200 (< -1.5%) is NEVER a harmless uptrend pullback!
    const hadDeepCorrection = correctionDepthPct <= meaningfulCorrectionPct;
    const isPullbackInUptrend =
        isGoldenCross &&
        sma200Slope === 'rising' &&
        !aboveSma50 &&
        (aboveSma200 || (distSma200Pct !== null && distSma200Pct >= -1.5)) &&
        drawdownFromPeakPct > (isCrypto ? -20 : -12);

    let phase: 1 | 2 | 3 | 4 | 5 = 1;
    let regime: BottomingRegime = 'downtrend';
    let phaseTitle = 'Abwärtstrend';
    let phaseShortLabel = 'Phase 1 · Abwärtstrend';
    let headline = '';
    let nextTrigger = '';
    let warning: string | null = null;

    if (isPullbackInUptrend) {
        phase = 4;
        regime = 'uptrend_pullback';
        phaseTitle = 'Korrektur im Aufwärtstrend';
        phaseShortLabel = 'Aufwärtstrend · Rücksetzer';
        headline = 'Kein Bärenmarkt – übergeordneter Aufwärtstrend (Goldenes Kreuz & steigender SMA 200) bleibt intakt, aktueller Rücksetzer unter den GD 50.';
        nextTrigger = sma50 !== null
            ? `Nächster Schritt: Rückkehr über GD 50 bei ${formatPriceShort(sma50, displayCurr)} bestätigt Fortsetzung.`
            : 'Nächster Schritt: Stabilisierung und neues Zwischenhoch abwarten.';
    } else if (isGoldenCross && aboveSma200 && aboveSma50 && sma50Slope !== 'falling') {
        phase = 5;
        if (hadDeepCorrection || (goldenCrossDaysAgo !== null && goldenCrossDaysAgo <= 90)) {
            regime = 'confirmed_reversal';
            phaseTitle = 'Bestätigte Trendwende';
            phaseShortLabel = 'Phase 5 · Trendwende';
            headline = goldenCrossDaysAgo !== null
                ? `Trendwende bestätigt: Goldenes Kreuz vor ${goldenCrossDaysAgo} Tagen, Kurs stabil über GD 50 und SMA 200.`
                : 'Trendwende bestätigt: Kurs stabil über steigendem GD 50 und 200-Tage-Linie.';
            nextTrigger = sma50 !== null
                ? `Trend intakt solange der Kurs sich im Bereich über GD 50 (${formatPriceShort(sma50, displayCurr)}) hält.`
                : 'Aufwärtstrend intakt – Rücksetzer an Unterstützungen beobachten.';
        } else {
            regime = 'uptrend';
            phaseTitle = 'Intakter Aufwärtstrend';
            phaseShortLabel = 'Aufwärtstrend aktiv';
            headline = 'Stabiler Aufwärtstrend ohne tiefere Vorkorrektur – Kurs läuft über GD 50 und 200-Tage-Linie.';
            nextTrigger = sma50 !== null
                ? `Gesunde Rücksetzer Richtung GD 50 (${formatPriceShort(sma50, displayCurr)}) bieten bessere Einstiegspunkte als Hinterherlaufen.`
                : 'Aufwärtstrend intakt.';
        }
    } else if (aboveSma200 && daysAboveSma200 >= 2 && aboveSma50) {
        phase = 4;
        regime = 'breakout';
        phaseTitle = 'Trendbruch läuft';
        phaseShortLabel = 'Phase 4 · Trendbruch';
        headline = `Abwärtstrend gebrochen: Kurs hält sich seit ${daysAboveSma200} Tagen über der 200-Tage-Linie.`;
        nextTrigger = !isGoldenCross
            ? 'Nächster Schritt für volle Bestätigung: GD 50 kreuzt den SMA 200 von unten nach oben (Goldenes Kreuz).'
            : 'Nächster Schritt: GD 50 weiter ansteigend und SMA 200 dreht nach oben.';
    } else if (
        (aboveSma50 && daysAboveSma50 >= 2) ||
        (structure !== 'none' && timeHoldStatus === 'pass')
    ) {
        phase = 3;
        regime = 'bottoming';
        phaseTitle = 'Bodenbildung aktiv';
        phaseShortLabel = 'Phase 3 · Bodenbildung';
        headline = structure !== 'none' && aboveSma50
            ? `Belastbare Bodenbildung: ${structure === 'higher_low' ? 'Höheres Tief' : 'Doppel-Tief'} gebildet und Kurs über GD 50.`
            : aboveSma50
                ? `Erste Bodenbildung: Kurs liegt seit ${daysAboveSma50} Tagen über dem GD 50 (${slopeWord(sma50Slope)}).`
                : `Bodenstruktur erkennbar: ${structure === 'higher_low' ? 'Höheres Tief' : 'Doppel-Tief'} hält seit ${daysSinceLow} Tagen.`;
        nextTrigger = sma200 !== null && !aboveSma200
            ? `Nächster Schritt: Nachhaltiger Ausbruch über die 200-Tage-Linie bei ${formatPriceShort(sma200, displayCurr)}.`
            : sma50 !== null && !aboveSma50
                ? `Nächster Schritt: Rückeroberung des GD 50 bei ${formatPriceShort(sma50, displayCurr)}.`
                : 'Nächster Schritt: Stabilisierung über SMA 200 abwarten.';
    } else if (
        (daysSinceLow >= earlyStableDays && reboundFromLowPct >= minReboundPct) ||
        (aboveSma50 && daysAboveSma50 >= 1)
    ) {
        phase = 2;
        regime = 'stabilizing';
        phaseTitle = 'Erste Stabilisierung';
        phaseShortLabel = 'Phase 2 · Stabilisierung';
        headline = `Verkaufsdruck lässt nach: Das Tief von ${formatPriceShort(lowPrice, displayCurr)} hält seit ${daysSinceLow} Tagen (+${reboundFromLowPct.toFixed(1)} % Erholung), Kurs aber noch unter dem Trend.`;
        nextTrigger = sma50 !== null
            ? `Nächster Schritt für echte Bodenbildung: Ausbruch über GD 50 bei ${formatPriceShort(sma50, displayCurr)} und ein höheres Tief.`
            : 'Nächster Schritt: Zweites höheres Tief abwarten.';
        if (sma50Slope === 'falling' && !aboveSma50) {
            warning = 'Mögliches Strohfeuer beachten: Solange der GD 50 fällt und kein höheres Tief bestätigt ist, kann das Tief nochmals getestet werden.';
        }
    } else {
        phase = 1;
        regime = 'downtrend';
        phaseTitle = 'Abwärtstrend · Ausverkauf';
        phaseShortLabel = 'Phase 1 · Abwärtstrend';
        headline = daysSinceLow === 0
            ? `Noch kein Boden erkennbar: Neues Korrektur-Tief heute bei ${formatPriceShort(lowPrice, displayCurr)} – kurzfristig im Abwärtstrend.`
            : daysSinceLow <= 5
                ? `Noch kein Boden erkennbar: Tief erst vor ${formatDaysGerman(daysSinceLow)} bei ${formatPriceShort(lowPrice, displayCurr)} erreicht – kurzfristiger Abwärtstrend läuft.`
                : `Laufende Schwächephase unter GD 50 und SMA 200 – Tief von ${formatPriceShort(lowPrice, displayCurr)} noch ohne tragfähige Gegenbewegung.`;
        nextTrigger = sma50 !== null
            ? `Nächster Schritt: Mind. ${minStableDays} Tage ohne neues Tief, +${minReboundPct} % Erholung und Annäherung an GD 50 (${formatPriceShort(sma50, displayCurr)}).`
            : `Nächster Schritt: Mind. ${minStableDays} Tage ohne tieferes Tief abwarten.`;
        if (reboundFromLowPct >= minReboundPct * 0.85 && daysSinceLow > 0 && daysSinceLow < earlyStableDays) {
            warning = `Kurzer Rückprall (+${reboundFromLowPct.toFixed(1)} % in nur ${formatDaysGerman(daysSinceLow)}) ist noch keine Bodenbildung – erst Zeitdauer und ein höheres Tief schaffen Sicherheit.`;
        } else if (deathCrossDaysAgo !== null && deathCrossDaysAgo <= 35) {
            warning = `Kürzliches Todeskreuz vor ${formatDaysGerman(deathCrossDaysAgo)} – Käufe besser geduldig in kleinen Limit-Tranchen aufteilen.`;
        } else if (isGoldenCross && !aboveSma200 && shortTermTrend === 'falling') {
            warning = `Achtung Trendbruch nach unten: Langfristig war der SMA 200 noch steigend, aber kurzfristig (1W / 1M) herrscht Abwärtstrend und der Kurs ist unter die 200-Tage-Linie gerutscht.`;
        }
    }

    return {
        phase,
        regime,
        phaseTitle,
        phaseShortLabel,
        isCrypto,
        currentPrice,
        lowPrice,
        lowDate,
        daysSinceLow,
        tradingDaysSinceLow,
        reboundFromLowPct,
        correctionDepthPct,
        peakPrice1Y,
        drawdownFromPeakPct,
        structure,
        secondLowPrice,
        secondLowDate,
        change1WPct,
        change1MPct,
        shortTermTrend,
        sma50,
        sma200,
        distSma50Pct,
        distSma200Pct,
        sma50Slope,
        sma200Slope,
        daysAboveSma50,
        daysAboveSma200,
        isGoldenCross,
        goldenCrossDaysAgo,
        deathCrossDaysAgo,
        headline,
        nextTrigger,
        warning,
        typicalDurationLabel: isCrypto ? 'Typische Krypto-Bodenbildung: 2–6 Monate' : 'Typische Aktien-/ETF-Bodenbildung: 4–12 Wochen',
        checks,
        passedCount
    };
}
