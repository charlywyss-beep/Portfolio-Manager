import type { HistoricalDividendChartData, HistoricalDividendEvent } from '../services/yahoo-finance';

export type DividendCadence = 'monthly' | 'quarterly' | 'semiannual' | 'annual' | 'irregular';

export interface DividendFairValueModel {
    symbol: string;
    currency: string;
    cadence: DividendCadence;
    payoutsPerYear: number;
    /** 10-year trimmed average historical dividend yield in % (e.g. 1.85 means 1.85 %) */
    fairYieldPct: number;
    /** Latest annualized regular dividend per share (in chart currency) */
    currentAnnualDividend: number;
    /** Latest calculated Dividend Fair Value (in chart currency) */
    currentFairValue: number;
    /** Latest Dividend Fair Value -25 % buy zone (in chart currency) */
    currentBuyZone: number;
    /** Latest Dividend Fair Value +25 % overvaluation zone (in chart currency) */
    currentSellZone: number;
    /** Latest dividend yield in % */
    currentYieldPct: number;
    /** Latest gap vs. Dividend Fair Value in % (negative = undervalued, positive = overvalued) */
    currentGapPct: number;
    /** Calibration years effectively covered */
    calibrationYears: number;
    /** Cleaned regular dividend events sorted ascending by ms */
    regularDividends: HistoricalDividendEvent[];
    /** Max allowed silence gap (ms) before a dividend counts as suspended */
    maxSilenceMs: number;
    /** Number of payouts summed for run-rate TTM dividend */
    runRateCount: number;
    /** Calibration scale factor applied if Yahoo dividends were reported in a slightly different currency */
    yieldScaleFactor: number;
    /** True when historical dividends swung wildly (e.g. cyclical oil/mining windfalls like Petrobras) */
    isVolatileDividend: boolean;
    /** Max annual dividend divided by median annual dividend in calibration window */
    dividendSwingRatio: number;
}

export interface DividendFairValuePoint {
    divFairValue: number | null;
    divFairValueLow: number | null;
    divFairValueHigh: number | null;
    divYieldPct: number | null;
    divGapPct: number | null;
    annualDiv: number | null;
}

const DAY_MS = 86400 * 1000;

function median(values: number[]): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function detectCadence(events: HistoricalDividendEvent[]): { cadence: DividendCadence; payoutsPerYear: number; maxSilenceDays: number } {
    if (events.length < 2) {
        return { cadence: 'annual', payoutsPerYear: 1, maxSilenceDays: 430 };
    }
    const recent = events.slice(-Math.min(events.length, 24));
    const gapsDays: number[] = [];
    for (let i = 1; i < recent.length; i++) {
        const diffDays = (recent[i].ms - recent[i - 1].ms) / DAY_MS;
        if (diffDays > 10 && diffDays < 500) {
            gapsDays.push(diffDays);
        }
    }
    if (gapsDays.length === 0) {
        return { cadence: 'annual', payoutsPerYear: 1, maxSilenceDays: 440 };
    }
    const medGap = median(gapsDays);

    // Measure dispersion around median gap: highly irregular payers (e.g. Petrobras with 5–9 variable tranches/year)
    // should use a true trailing 365-day TTM sum instead of a fixed N-payout count.
    const deviations = gapsDays.map(g => Math.abs(g - medGap));
    const madRatio = medGap > 0 ? median(deviations) / medGap : 0;

    if (medGap >= 24 && medGap <= 38 && madRatio <= 0.25) {
        return { cadence: 'monthly', payoutsPerYear: 12, maxSilenceDays: 75 };
    }
    if (medGap >= 75 && medGap <= 115 && madRatio <= 0.25) {
        return { cadence: 'quarterly', payoutsPerYear: 4, maxSilenceDays: 185 };
    }
    if (medGap >= 150 && medGap <= 220 && madRatio <= 0.25) {
        return { cadence: 'semiannual', payoutsPerYear: 2, maxSilenceDays: 290 };
    }
    if (medGap >= 300 && medGap <= 430 && madRatio <= 0.25) {
        return { cadence: 'annual', payoutsPerYear: 1, maxSilenceDays: 440 };
    }

    // Irregular schedule (e.g. 5–9 split/variable installments per year like Petrobras)
    return { cadence: 'irregular', payoutsPerYear: 0, maxSilenceDays: 390 };
}

/**
 * Smooths extreme one-off special dividends (> 2.2x surrounding median)
 * so the historical Fair-Value curve doesn't show artificial spikes.
 */
function cleanSpecialDividends(events: HistoricalDividendEvent[]): HistoricalDividendEvent[] {
    if (events.length < 4) return events.map(e => ({ ...e }));
    return events.map((ev, idx) => {
        const neighbors: number[] = [];
        for (let k = Math.max(0, idx - 3); k <= Math.min(events.length - 1, idx + 3); k++) {
            if (k !== idx) neighbors.push(events[k].amount);
        }
        const refMed = median(neighbors);
        if (refMed > 0 && ev.amount > refMed * 2.2) {
            return { ...ev, amount: refMed };
        }
        return { ...ev };
    });
}

function computeAnnualDividendAtMs(
    events: HistoricalDividendEvent[],
    ms: number,
    runRateCount: number,
    maxSilenceMs: number
): number {
    if (events.length === 0) return 0;

    // Binary search for last event with event.ms <= ms
    let lo = 0;
    let hi = events.length - 1;
    let lastIdx = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (events[mid].ms <= ms) {
            lastIdx = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }

    if (lastIdx < 0) return 0;

    // Check if dividend was suspended / discontinued
    if (ms - events[lastIdx].ms > maxSilenceMs) {
        return 0;
    }

    // For irregular schedules (runRateCount <= 0), sum all payouts within the true trailing 365.25-day window
    if (runRateCount <= 0) {
        const ttmStart = ms - 365.25 * DAY_MS;
        let ttmSum = 0;
        for (let i = lastIdx; i >= 0; i--) {
            if (events[i].ms <= ttmStart) break;
            ttmSum += events[i].amount;
        }
        return ttmSum;
    }

    // Sum up to runRateCount consecutive payouts backwards, stopping if there was a prior suspension gap
    let sum = 0;
    let count = 0;
    let prevMs = events[lastIdx].ms;
    for (let i = lastIdx; i >= 0 && count < runRateCount; i--) {
        if (i < lastIdx && prevMs - events[i].ms > maxSilenceMs) {
            break;
        }
        sum += events[i].amount;
        count++;
        prevMs = events[i].ms;
    }

    if (count === 0) return 0;
    // If at the very start of dividend history fewer than runRateCount payouts exist yet, annualize cleanly
    if (count < runRateCount) {
        return (sum / count) * runRateCount;
    }
    return sum;
}

export function buildDividendFairValueModel(
    raw: HistoricalDividendChartData | null,
    options?: { windowYears?: number; currentPrice?: number }
): DividendFairValueModel | null {
    if (!raw || raw.prices.length < 10 || raw.dividends.length < 2) {
        return null;
    }

    const windowYears = options?.windowYears ?? 10;
    const latestPricePoint = raw.prices[raw.prices.length - 1];
    const latestMs = latestPricePoint.ms;
    const cutoffMs = latestMs - windowYears * 365.25 * DAY_MS;

    const regularDividends = cleanSpecialDividends(raw.dividends);
    const { cadence, payoutsPerYear, maxSilenceDays } = detectCadence(regularDividends);
    const maxSilenceMs = maxSilenceDays * DAY_MS;

    // Sample historical yields and annual dividends across the calibration window (up to 10 years)
    const sampleYields: number[] = [];
    const sampleAnnualDivs: number[] = [];
    let firstValidMs: number | null = null;
    let lastValidMs: number | null = null;

    for (const pt of raw.prices) {
        if (pt.ms < cutoffMs || pt.close <= 0) continue;
        const annDiv = computeAnnualDividendAtMs(regularDividends, pt.ms, payoutsPerYear, maxSilenceMs);
        if (annDiv <= 0) continue;
        const yPct = (annDiv / pt.close) * 100;
        if (Number.isFinite(yPct) && yPct > 0.05 && yPct < 35) {
            sampleYields.push(yPct);
            sampleAnnualDivs.push(annDiv);
            if (firstValidMs === null) firstValidMs = pt.ms;
            lastValidMs = pt.ms;
        }
    }

    if (sampleYields.length < 8) {
        return null;
    }

    // Detect highly cyclical / windfall dividends (e.g. Petrobras 2022 mega payouts)
    const medDiv = median(sampleAnnualDivs);
    const maxDiv = Math.max(...sampleAnnualDivs);
    const dividendSwingRatio = medDiv > 0 ? maxDiv / medDiv : 1;
    const maxYieldSample = Math.max(...sampleYields);
    const isVolatileDividend = dividendSwingRatio >= 2.8 || maxYieldSample >= 18;

    // For steady dividend payers use the true arithmetic mean; for extreme windfall cyclicals use median so 1 boom year doesn't distort everything
    const fairYieldPct = isVolatileDividend
        ? median(sampleYields)
        : sampleYields.reduce((acc, v) => acc + v, 0) / sampleYields.length;
    if (!Number.isFinite(fairYieldPct) || fairYieldPct <= 0.05) {
        return null;
    }

    const latestPrice = (options?.currentPrice && options.currentPrice > 0) ? options.currentPrice : latestPricePoint.close;
    const currentAnnualDividend = computeAnnualDividendAtMs(regularDividends, latestMs, payoutsPerYear, maxSilenceMs);
    const currentFairValue = currentAnnualDividend > 0 ? currentAnnualDividend / (fairYieldPct / 100) : 0;
    const currentYieldPct = latestPrice > 0 && currentAnnualDividend > 0 ? (currentAnnualDividend / latestPrice) * 100 : 0;
    const currentGapPct = currentFairValue > 0 && latestPrice > 0
        ? ((latestPrice - currentFairValue) / currentFairValue) * 100
        : 0;

    const coveredYears = firstValidMs !== null && lastValidMs !== null
        ? Math.max(1, Math.round(((lastValidMs - firstValidMs) / (365.25 * DAY_MS)) * 10) / 10)
        : 1;

    return {
        symbol: raw.symbol,
        currency: raw.currency,
        cadence,
        payoutsPerYear,
        fairYieldPct,
        currentAnnualDividend,
        currentFairValue,
        currentBuyZone: currentFairValue * 0.75,
        currentSellZone: currentFairValue * 1.25,
        currentYieldPct,
        currentGapPct,
        calibrationYears: Math.min(windowYears, coveredYears),
        regularDividends,
        maxSilenceMs,
        runRateCount: payoutsPerYear,
        yieldScaleFactor: 1,
        isVolatileDividend,
        dividendSwingRatio
    };
}

export function evaluateDividendFairValueAtDate(
    model: DividendFairValueModel | null,
    dateMs: number,
    displayPrice: number,
    conversionRate = 1
): DividendFairValuePoint {
    if (!model || !Number.isFinite(dateMs) || dateMs <= 0) {
        return {
            divFairValue: null,
            divFairValueLow: null,
            divFairValueHigh: null,
            divYieldPct: null,
            divGapPct: null,
            annualDiv: null
        };
    }

    const annDivNative = computeAnnualDividendAtMs(
        model.regularDividends,
        dateMs,
        model.runRateCount,
        model.maxSilenceMs
    );

    if (annDivNative <= 0) {
        return {
            divFairValue: null,
            divFairValueLow: null,
            divFairValueHigh: null,
            divYieldPct: 0,
            divGapPct: null,
            annualDiv: 0
        };
    }

    const fvNative = annDivNative / (model.fairYieldPct / 100);
    const fvDisplay = fvNative * conversionRate;
    const annDivDisplay = annDivNative * conversionRate;
    const divYieldPct = displayPrice > 0 ? (annDivDisplay / displayPrice) * 100 : null;
    const divGapPct = fvDisplay > 0 && displayPrice > 0
        ? ((displayPrice - fvDisplay) / fvDisplay) * 100
        : null;

    return {
        divFairValue: fvDisplay,
        divFairValueLow: fvDisplay * 0.75,
        divFairValueHigh: fvDisplay * 1.25,
        divYieldPct,
        divGapPct,
        annualDiv: annDivDisplay
    };
}

export type FairValueSpreadTone = 'green' | 'yellow' | 'red' | 'blue';

export interface FairValueSpreadAssessment {
    diffAbs: number;
    diffPct: number;
    tone: FairValueSpreadTone;
    shortLabel: string;
    ruleTitle: string;
    ruleHint: string;
}

/**
 * Bewertet die Schere zwischen historischem Dividenden-Fair-Value und aktuellem Gewinn-Fair-Value (A / B / C).
 * Faustregel:
 * - |Gap| <= 20 %        -> Grün · Stimmig
 * - +20 % bis +45 %      -> Gelb · Prüfen
 * - Über +45 %           -> Rot  · Grosse Schere / Turnaround
 * - Unter -20 %          -> Blau · Wachstums-Profil (Gewinn-Modell stärker als Div-Historie)
 */
export function evaluateFairValueSpread(
    divFairValue: number | null | undefined,
    epsFairValue: number | null | undefined,
    options?: { isVolatileDividend?: boolean }
): FairValueSpreadAssessment | null {
    if (
        typeof divFairValue !== 'number' || !Number.isFinite(divFairValue) || divFairValue <= 0 ||
        typeof epsFairValue !== 'number' || !Number.isFinite(epsFairValue) || epsFairValue <= 0
    ) {
        return null;
    }

    const diffAbs = divFairValue - epsFairValue;
    const diffPct = (diffAbs / epsFairValue) * 100;

    if (options?.isVolatileDividend && Math.abs(diffPct) > 20) {
        return {
            diffAbs,
            diffPct,
            tone: 'yellow',
            shortLabel: 'Zyklisch',
            ruleTitle: 'Stark schwankende Dividende · Zykliker',
            ruleHint: 'Die Dividende schwankt historisch extrem – die Dividenden-Kurve ist hier nur begrenzt aussagekräftig. Orientiere dich bevorzugt am Gewinn-Modell Fairer Wert A.'
        };
    }

    if (Math.abs(diffPct) <= 20) {
        return {
            diffAbs,
            diffPct,
            tone: 'green',
            shortLabel: 'Stimmig',
            ruleTitle: '0 % bis 20 % · Stimmig',
            ruleHint: 'Historische Dividenden-Bewertung und heutige Ertragskraft passen sauber zusammen – hohe Aussagekraft.'
        };
    }

    if (diffPct > 20 && diffPct <= 45) {
        return {
            diffAbs,
            diffPct,
            tone: 'yellow',
            shortLabel: 'Vorsicht',
            ruleTitle: '21 % bis 45 % · Vorsicht',
            ruleHint: 'Die Dividenden-Kurve ist optimistischer als die aktuellen Gewinne – Wachstum, Margen und Free Cashflow gegenprüfen.'
        };
    }

    if (diffPct > 45) {
        return {
            diffAbs,
            diffPct,
            tone: 'red',
            shortLabel: 'Risiko',
            ruleTitle: 'ab 46 % · Hohes Risiko',
            ruleHint: 'Grosse Modell-Abweichung – der Markt preist Gegenwind, Gewinnschwäche oder Dividenden-Risiko ein. Immer am strengeren Fairer Wert A und GD 50 orientieren.'
        };
    }

    return {
        diffAbs,
        diffPct,
        tone: 'blue',
        shortLabel: 'Wachstum',
        ruleTitle: 'ab -21 % · Wachstums-Profil',
        ruleHint: 'Heutige Gewinne und Wachstum liegen deutlich über der historischen Dividenden-Bewertung – hier führt das Gewinn-Modell.'
    };
}

export interface DividendEntryScore {
    score: number;
    chancePoints: number;
    trustPoints: number;
    divPoints: number;
    epsPoints: number;
    tone: FairValueSpreadTone;
    label: string;
    rangeLabel: string;
    summary: string;
    isOvervalued: boolean;
}

/**
 * Kombiniert historischen Dividenden-Rabatt, heutigen Gewinn-Rabatt (Fairer Wert A/B/C)
 * und das Modell-Gap-Risiko in einen transparenten 0–100 Chance-Risiko-Score.
 * 4 klare 25er-Stufen (höher = besserer Einstieg):
 * - 75 bis 100: Stark · Top-Einstiegszone
 * - 50 bis 74:  Prüfen / Fair · Halten
 * - 25 bis 49:  Kein Schnäppchen / Risiko · Vorsicht
 * - 0 bis 24:   Teuer / Hohes Risiko · Kein Kauf
 */
export function evaluateDividendEntryScore(
    currentPrice: number | null | undefined,
    divFairValue: number | null | undefined,
    epsFairValue: number | null | undefined,
    options?: { isVolatileDividend?: boolean }
): DividendEntryScore | null {
    if (
        typeof currentPrice !== 'number' || !Number.isFinite(currentPrice) || currentPrice <= 0 ||
        typeof divFairValue !== 'number' || !Number.isFinite(divFairValue) || divFairValue <= 0 ||
        typeof epsFairValue !== 'number' || !Number.isFinite(epsFairValue) || epsFairValue <= 0
    ) {
        return null;
    }

    const spread = evaluateFairValueSpread(divFairValue, epsFairValue, options);
    if (!spread) return null;

    if (options?.isVolatileDividend) {
        const epsDiscountPct = ((epsFairValue - currentPrice) / epsFairValue) * 100;
        const epsPts = Math.round(Math.min(50, Math.max(0, (epsDiscountPct / 25) * 50)));
        const score = Math.min(60, Math.max(15, 10 + epsPts));
        return {
            score,
            chancePoints: epsPts,
            trustPoints: 10,
            divPoints: 0,
            epsPoints: epsPts,
            tone: 'yellow',
            label: 'Zyklisch',
            rangeLabel: score >= 50 ? '50 bis 74' : '25 bis 49',
            summary: 'Stark schwankende bzw. zyklische Dividende – die Dividenden-Kurve ist eingeschränkt aussagekräftig. Nutze hier bevorzugt Fairer Wert A.',
            isOvervalued: false
        };
    }

    const divDiscountPct = ((divFairValue - currentPrice) / divFairValue) * 100;
    const epsDiscountPct = ((epsFairValue - currentPrice) / epsFairValue) * 100;

    const divPoints = Math.round(Math.min(30, Math.max(0, (divDiscountPct / 25) * 30)));
    const epsPoints = Math.round(Math.min(30, Math.max(0, (epsDiscountPct / 25) * 30)));
    const chancePoints = divPoints + epsPoints;

    let trustPoints = 40;
    if (spread.diffPct > 100) {
        trustPoints = 0;
    } else if (spread.diffPct > 45) {
        trustPoints = 10;
    } else if (spread.diffPct > 20) {
        trustPoints = 25;
    }

    const isOvervalued = divDiscountPct < -5 && epsDiscountPct < -5;
    if (isOvervalued) {
        const overPenalty = Math.min(24, Math.round(Math.abs(Math.min(divDiscountPct, epsDiscountPct))));
        const score = Math.max(0, 24 - overPenalty);
        return {
            score,
            chancePoints: 0,
            trustPoints,
            divPoints: 0,
            epsPoints: 0,
            tone: 'red',
            label: 'Teuer',
            rangeLabel: '0 bis 24',
            summary: 'Kurs liegt über beiden Fairen Werten – kein Kauf, bei Übergewicht Teilgewinn prüfen.',
            isOvervalued: true
        };
    }

    const score = Math.min(100, Math.max(0, chancePoints + trustPoints));

    if (score >= 75) {
        return {
            score,
            chancePoints,
            trustPoints,
            divPoints,
            epsPoints,
            tone: 'green',
            label: 'Stark',
            rangeLabel: '75 bis 100',
            summary: 'Doppelt günstig unter beiden Fairen Werten bei hoher Modell-Übereinstimmung – starker Einstieg in 2 bis 3 Limit-Tranchen.',
            isOvervalued: false
        };
    }

    if (score >= 50) {
        if (spread.tone === 'red' || spread.tone === 'yellow') {
            return {
                score,
                chancePoints,
                trustPoints,
                divPoints,
                epsPoints,
                tone: 'yellow',
                label: 'Prüfen',
                rangeLabel: '50 bis 74',
                summary: epsPoints > 0
                    ? 'Unter beiden Fairen Werten, aber erhöhter Modell-Gap – erst Gewinn, Free Cashflow und GD 50 prüfen.'
                    : 'Historisch günstig, auf heutiger Gewinn-Basis aber bereits bezahlt – Bestand halten, für Neukauf Rücksetzer abwarten.',
                isOvervalued: false
            };
        }
        return {
            score,
            chancePoints,
            trustPoints,
            divPoints,
            epsPoints,
            tone: 'blue',
            label: 'Fair · Halten',
            rangeLabel: '50 bis 74',
            summary: 'Beide Modelle sind stimmig, der Kurs liegt aber nahe am fairen Bereich – Bestand ruhig halten, kein dringender Nachkauf.',
            isOvervalued: false
        };
    }

    if (score >= 25) {
        const isHighGapRisk = spread.diffPct > 45;
        return {
            score,
            chancePoints,
            trustPoints,
            divPoints,
            epsPoints,
            tone: isHighGapRisk ? 'red' : 'yellow',
            label: isHighGapRisk ? 'Hohes Risiko' : 'Kein Schnäppchen',
            rangeLabel: '25 bis 49',
            summary: isHighGapRisk
                ? 'Sehr grosser Modell-Gap ohne ausreichende Gewinn-Deckung – hohe Vorsicht, nicht blind nachlaufen.'
                : 'Auf heutiger Gewinn-Basis kein frisches Schnäppchen mehr – Bestand laufen lassen, für Neukauf auf Rücksetzer warten.',
            isOvervalued: false
        };
    }

    return {
        score,
        chancePoints,
        trustPoints,
        divPoints,
        epsPoints,
        tone: 'red',
        label: 'Kein Kauf',
        rangeLabel: '0 bis 24',
        summary: 'Sehr ungünstiges Chance-Risiko-Verhältnis – aktuell zu teuer oder zu unsicher für einen Einstieg.',
        isOvervalued: false
    };
}

export const DIVIDEND_FAIR_VALUE_GUIDE_ITEMS = [
    {
        term: '1 · Durchgezogene violette Kurve · Fairer Wert',
        text: 'Die durchgezogene violette Kurve zeigt den historischen Fairen Wert auf Basis der laufenden Dividende über bis zu 10 Jahre. Läuft der Aktienkurs unter der violetten Kurve, ist die Aktie historisch günstig bewertet – läuft er darüber, bezahlt der Markt einen Aufschlag.'
    },
    {
        term: '2 · Gestrichelte Linien · ±25 %-Band',
        text: 'Die grüne gestrichelte Linie unten liegt bei -25 % unter dem Fairen Wert und markiert die klare Unterbewertungs- und Kaufzone. Die rote gestrichelte Linie oben liegt bei +25 % über dem Fairen Wert und zeigt eine deutliche Überbewertung. Das Band lässt sich jederzeit per Klick auf ±25 %-Band ein- oder ausblenden.'
    },
    {
        term: '3 · Ø 5J oder Ø 10J & Trend-Filter',
        text: 'Für jeden Zeitpunkt wird die laufende Jahresdividende durch die durchschnittliche Dividendenrendite der letzten 10 Jahre oder 5 Jahre geteilt – oben rechts kannst du jederzeit zwischen Ø 10J für den gesamten Zyklus und Ø 5J für den strengeren aktuellen Blick umschalten. GD 200 in Gelb und GD 50 in Smaragd-Grün bleiben sichtbar, damit du Bewertung und Trendwende zusammen prüfen kannst.'
    },
    {
        term: '4 · Wichtigste Sicherheits-Regel',
        text: 'Niemals blind kaufen, nur weil der Kurs tief unter der violetten Kurve liegt. Wird eine Dividende gekürzt oder gestrichen, fällt der Faire Wert sofort stark ab oder auf 0 – prüfe bei grossen Abschlägen immer zuerst Gewinn, Free Cashflow und Geschäftsmodell.'
    }
];
