import { StockName } from './StockName';
import { InfoHelp } from './InfoHelp';
import { DelayedDataBadge } from './DelayedDataBadge';
import { Logo } from './Logo';
import { useMemo, useState, useEffect, Fragment, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine, ReferenceDot, ReferenceArea } from 'recharts';
import { useCurrencyFormatter } from '../utils/currency';
import { Ruler, X, ArrowLeft, ArrowLeftRight, ArrowUpRight, Maximize2, Minimize2, HelpCircle, ShieldCheck, Sparkles, TriangleAlert, Sliders, RefreshCw, GitCompareArrows, Loader2, Check, Bell, BellRing, TrendingUp, Calculator, ClipboardList, BarChart2 } from 'lucide-react';
import { cn } from '../utils';
import { type TimeRange, type ChartDataPoint, fetchStockHistory, fetchHistoricalDividendChartData, type HistoricalDividendChartData } from '../services/yahoo-finance';
import { buildDividendFairValueModel, evaluateDividendFairValueAtDate, evaluateFairValueSpread, evaluateDividendEntryScore } from '../utils/dividendFairValue';
import { buildDividendFairValueGuideHeader, DIVIDEND_FAIR_VALUE_RICH_GUIDE_ITEMS } from './DividendFairValueGuide';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { usePortfolio } from '../context/PortfolioContext';
import type { StockPriceAlert } from '../types';

function isUsEquitySymbol(symbol: string | undefined): boolean {
    const s = (symbol || '').trim().toUpperCase();
    if (!s || s.startsWith('^') || s.includes('=')) return false;
    if (s.includes('.') && !s.endsWith('.US')) return false;
    if (/-(USD|CHF|EUR|GBP)$/.test(s)) return false;
    return true;
}

interface CompareTarget {
    symbol: string;
    name: string;
    currency?: string;
    badge?: string;
    kind?: 'index' | 'etf' | 'stock' | 'commodity';
    isCommodity?: boolean;
}

const COMPARE_BENCHMARKS: CompareTarget[] = [
    { symbol: '^N225', name: 'Nikkei 225', currency: 'JPY', badge: 'Japan', kind: 'index' },
    { symbol: '2559.T', name: 'All-World Tokio', currency: 'JPY', badge: 'MSCI ACWI', kind: 'etf' },
    { symbol: 'ES=F', name: 'S&P 500 Future', currency: 'USD', badge: 'US Future', kind: 'index' },
    { symbol: 'NQ=F', name: 'Nasdaq 100 Future', currency: 'USD', badge: 'US Future', kind: 'index' },
    { symbol: '^GSPC', name: 'S&P 500', currency: 'USD', badge: 'Index', kind: 'index' },
    { symbol: '^NDX', name: 'Nasdaq 100', currency: 'USD', badge: 'Index', kind: 'index' },
    { symbol: '^SSMI', name: 'SMI', currency: 'CHF', badge: 'Schweiz', kind: 'index' },
    { symbol: '^GDAXI', name: 'DAX', currency: 'EUR', badge: 'Deutschland', kind: 'index' },
    { symbol: 'VWRA.L', name: 'Vanguard FTSE All-World', currency: 'USD', badge: 'ETF', kind: 'etf' },
    { symbol: 'VT', name: 'Vanguard Total World US', currency: 'USD', badge: 'US Vor/Nach', kind: 'etf' },
    { symbol: 'SI=F', name: 'Silber Spot', currency: 'USD', badge: 'Spot', kind: 'index', isCommodity: true },
    { symbol: 'SLV', name: 'Silber ETF · iShares SLV', currency: 'USD', badge: 'Silber ETF', kind: 'etf', isCommodity: true },
    { symbol: 'GC=F', name: 'Gold Spot', currency: 'USD', badge: 'Spot', kind: 'index', isCommodity: true },
    { symbol: 'GLD', name: 'Gold ETF · SPDR GLD', currency: 'USD', badge: 'Gold ETF', kind: 'etf', isCommodity: true },
    { symbol: 'SIL', name: 'Silberminen ETF', currency: 'USD', badge: 'Minen', kind: 'etf', isCommodity: true },
    { symbol: 'SILJ', name: 'Junior Silberminen ETF', currency: 'USD', badge: 'Juniors', kind: 'etf', isCommodity: true },
    { symbol: 'GDX', name: 'Goldminen ETF', currency: 'USD', badge: 'Minen', kind: 'etf', isCommodity: true },
    { symbol: 'GDXJ', name: 'Junior Goldminen ETF', currency: 'USD', badge: 'Juniors', kind: 'etf', isCommodity: true },
    { symbol: 'DX-Y.NYB', name: 'US-Dollar-Index DXY', currency: 'USD', badge: 'Makro', kind: 'index', isCommodity: true },
    { symbol: 'CHF=X', name: 'USD / CHF Wechselkurs', currency: 'CHF', badge: 'Währung', kind: 'index', isCommodity: true },
    { symbol: '^TNX', name: 'US 10J Zinsen', currency: 'USD', badge: 'Zinsen', kind: 'index', isCommodity: true },
    { symbol: 'HG=F', name: 'Kupfer Spot', currency: 'USD', badge: 'Rohstoff', kind: 'commodity', isCommodity: true },
    { symbol: 'PL=F', name: 'Platin Spot', currency: 'USD', badge: 'Rohstoff', kind: 'commodity', isCommodity: true },
    { symbol: 'BZ=F', name: 'Brent Oil', currency: 'USD', badge: 'Rohstoff', kind: 'commodity', isCommodity: true },
    { symbol: 'CL=F', name: 'WTI Crude Oil', currency: 'USD', badge: 'Rohstoff', kind: 'commodity', isCommodity: true },
    { symbol: 'NG=F', name: 'Erdgas', currency: 'USD', badge: 'Rohstoff', kind: 'commodity', isCommodity: true },
    { symbol: 'BTC-USD', name: 'Bitcoin', currency: 'USD', badge: '24/7', kind: 'index' },
];

export const renderCompareQuickFormula = (scrollToItem: (id: string) => void) => (
    <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/30">
        <div className="flex items-center justify-between gap-2 mb-2.5">
            <p className="font-bold text-sm text-sky-700 dark:text-sky-300">
                Kurzanleitung · Schweiz (Mo–Fr)
            </p>
            <span className="text-xs text-sky-600/80 dark:text-sky-300/80 hidden sm:inline">
                Klick springt zu Details
            </span>
        </div>
        <ol className="space-y-1.5 text-sm leading-snug text-muted-foreground">
            <li>
                <button
                    type="button"
                    onClick={() => scrollToItem('compare-step-1')}
                    className="w-full text-left flex items-start gap-2.5 p-1.5 -mx-1.5 rounded-lg hover:bg-sky-500/15 transition-colors cursor-pointer group"
                    title="Zur ausführlichen Erklärung von Schritt 1 springen"
                >
                    <span className="size-5 rounded-full bg-sky-600 group-hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center shrink-0 mt-0.5 transition-colors">1</span>
                    <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="font-bold text-foreground group-hover:text-sky-600 dark:group-hover:text-sky-300 transition-colors">Tages-% ganz oben = Aufhol-Gap für Europa (08:00/09:00 Uhr)</div>
                        <div>
                            <strong className="text-foreground/90">Di–Fr:</strong> US-Handel nach Europa-Schluss{' '}
                            <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground whitespace-nowrap">17:30–22:00 Uhr</code>
                        </div>
                        <div>
                            <strong className="text-foreground/90">Montag:</strong> kompletter Europa-/US-Freitag + Wochenend-News
                        </div>
                    </div>
                    <span className="text-xs font-semibold text-sky-600/70 dark:text-sky-300/70 group-hover:text-sky-500 shrink-0 mt-0.5">↓</span>
                </button>
            </li>
            <li>
                <button
                    type="button"
                    onClick={() => scrollToItem('compare-step-2')}
                    className="w-full text-left flex items-start gap-2.5 p-1.5 -mx-1.5 rounded-lg hover:bg-sky-500/15 transition-colors cursor-pointer group"
                    title="Zur ausführlichen Erklärung von Schritt 2 springen"
                >
                    <span className="size-5 rounded-full bg-sky-600 group-hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center shrink-0 mt-0.5 transition-colors">2</span>
                    <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="font-bold text-foreground group-hover:text-sky-600 dark:group-hover:text-sky-300 transition-colors">
                            0%-Kurve ab <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground whitespace-nowrap">01:00 Uhr</code> = neue Tendenz heute Nacht
                        </div>
                        <div>
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Steigt über 0%:</span> echter Rückenwind
                            <span className="mx-1.5 text-muted-foreground/60">·</span>
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">Flach / fällt zurück:</span> nur Nachholeffekt, keine Rallye
                        </div>
                    </div>
                    <span className="text-xs font-semibold text-sky-600/70 dark:text-sky-300/70 group-hover:text-sky-500 shrink-0 mt-0.5">↓</span>
                </button>
            </li>
            <li>
                <button
                    type="button"
                    onClick={() => scrollToItem('compare-step-3')}
                    className="w-full text-left flex items-start gap-2.5 p-1.5 -mx-1.5 rounded-lg hover:bg-sky-500/15 transition-colors cursor-pointer group"
                    title="Zur ausführlichen Erklärung von Schritt 3 springen"
                >
                    <span className="size-5 rounded-full bg-sky-600 group-hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center shrink-0 mt-0.5 transition-colors">3</span>
                    <div className="min-w-0 flex-1">
                        <div className="font-bold text-foreground group-hover:text-sky-600 dark:group-hover:text-sky-300 transition-colors">Welt-ETF gegen Japan, US-Future &amp; Währung prüfen</div>
                        <div>
                            <span className="whitespace-nowrap"><code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">2559.T</code> (Welt)</span> mit{' '}
                            <span className="whitespace-nowrap"><code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">Nikkei 225</code></span> &amp;{' '}
                            <span className="whitespace-nowrap"><code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">ES=F</code></span> abgleichen ·{' '}
                            <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground whitespace-nowrap">USD/CHF</code> prüfen
                        </div>
                    </div>
                    <span className="text-xs font-semibold text-sky-600/70 dark:text-sky-300/70 group-hover:text-sky-500 shrink-0 mt-0.5">↓</span>
                </button>
            </li>
            <li>
                <button
                    type="button"
                    onClick={() => scrollToItem('compare-step-4')}
                    className="w-full text-left flex items-start gap-2.5 p-1.5 -mx-1.5 rounded-lg hover:bg-sky-500/15 transition-colors cursor-pointer group"
                    title="Zur ausführlichen Erklärung von Schritt 4 springen"
                >
                    <span className="size-5 rounded-full bg-sky-600 group-hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center shrink-0 mt-0.5 transition-colors">4</span>
                    <div className="min-w-0 flex-1">
                        <div className="font-bold text-foreground group-hover:text-sky-600 dark:group-hover:text-sky-300 transition-colors">Eröffnungs-Spreads an der SIX meiden</div>
                        <div>
                            Erst ab <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground whitespace-nowrap">09:15 Uhr</code> mit <strong>Limit-Order</strong> handeln{' '}
                            <span className="whitespace-nowrap">(US-Aktien ab <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">15:30 Uhr</code>)</span>
                        </div>
                    </div>
                    <span className="text-xs font-semibold text-sky-600/70 dark:text-sky-300/70 group-hover:text-sky-500 shrink-0 mt-0.5">↓</span>
                </button>
            </li>
            <li>
                <button
                    type="button"
                    onClick={() => scrollToItem('compare-step-5')}
                    className="w-full text-left flex items-start gap-2.5 p-1.5 -mx-1.5 rounded-lg hover:bg-sky-500/15 transition-colors cursor-pointer group"
                    title="Zur ausführlichen Erklärung von Schritt 5 springen"
                >
                    <span className="size-5 rounded-full bg-sky-600 group-hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center shrink-0 mt-0.5 transition-colors">5</span>
                    <div className="min-w-0 flex-1">
                        <div className="font-bold text-foreground group-hover:text-sky-600 dark:group-hover:text-sky-300 transition-colors">Abstand &amp; Mauszeiger ablesen (neutral, kein Verlust!)</div>
                        <div className="break-words">
                            <span><strong className="text-foreground">Abstand +:</strong> Hauptkurve liegt vorn</span>
                            <span className="mx-1.5 text-muted-foreground/60">·</span>
                            <span><strong className="text-foreground">Abstand −:</strong> Vergleichslinie liegt vorn (<code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">ES=F</code> prüfen)</span>
                        </div>
                    </div>
                    <span className="text-xs font-semibold text-sky-600/70 dark:text-sky-300/70 group-hover:text-sky-500 shrink-0 mt-0.5">↓</span>
                </button>
            </li>
            <li>
                <button
                    type="button"
                    onClick={() => scrollToItem('compare-step-6')}
                    className="w-full text-left flex items-start gap-2.5 p-1.5 -mx-1.5 rounded-lg hover:bg-sky-500/15 transition-colors cursor-pointer group"
                    title="Zur ausführlichen Erklärung von Schritt 6 springen"
                >
                    <span className="size-5 rounded-full bg-sky-600 group-hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center shrink-0 mt-0.5 transition-colors">6</span>
                    <div className="min-w-0 flex-1">
                        <div className="font-bold text-foreground group-hover:text-sky-600 dark:group-hover:text-sky-300 transition-colors">Schweizer Morgen-Zeitplan (Mo–Fr)</div>
                        <div className="break-words">
                            <span>Tokio <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">01:00–07:30</code> (beste Zeit <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">06:45–07:30</code>)</span>
                            <span className="mx-1.5 text-muted-foreground/60">·</span>
                            <span>SIX <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">09:00</code></span>
                            <span className="mx-1.5 text-muted-foreground/60">·</span>
                            <span>USA <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">15:30</code></span>
                        </div>
                    </div>
                    <span className="text-xs font-semibold text-sky-600/70 dark:text-sky-300/70 group-hover:text-sky-500 shrink-0 mt-0.5">↓</span>
                </button>
            </li>
            <li>
                <button
                    type="button"
                    onClick={() => scrollToItem('compare-step-7')}
                    className="w-full text-left flex items-start gap-2.5 p-1.5 -mx-1.5 rounded-lg hover:bg-sky-500/15 transition-colors cursor-pointer group"
                    title="Zur ausführlichen Erklärung von Schritt 7 springen"
                >
                    <span className="size-5 rounded-full bg-sky-600 group-hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center shrink-0 mt-0.5 transition-colors">7</span>
                    <div className="min-w-0 flex-1">
                        <div className="font-bold text-foreground group-hover:text-sky-600 dark:group-hover:text-sky-300 transition-colors">24h-Praxisregel &amp; passende Ticker</div>
                        <div className="break-words">
                            <span>Morgens <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">2559.T</code></span>
                            <span className="mx-1.5 text-muted-foreground/60">·</span>
                            <span><code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">10:00–15:30</code> <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">ES=F</code>/<code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">NQ=F</code></span>
                            <span className="mx-1.5 text-muted-foreground/60">·</span>
                            <span>Ab <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">15:30</code> <code className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-foreground">VT</code></span>
                        </div>
                    </div>
                    <span className="text-xs font-semibold text-sky-600/70 dark:text-sky-300/70 group-hover:text-sky-500 shrink-0 mt-0.5">↓</span>
                </button>
            </li>
        </ol>
    </div>
);

export const COMPARE_SWISS_GUIDE_ITEMS = [
    {
        id: "compare-step-1",
        term: "Schritt 1 · Tages-% (Gap) vs. 0%-Kurve (frischer Trend) – gilt Mo bis Fr!",
        text: "Im Vergleichsmodus werden beide Kurven links beim heutigen Handelsstart auf **0.00%** normiert (`1D`: Eröffnung **01:00 Uhr MEZ** in Tokio; `1W–5J`: erster sichtbarer Handelstag).\n\n**Wichtig an JEDEM Morgen (Montag bis Freitag) bei `2559.T` – zwei getrennte Signale:**\n• **1. Rote/grüne Tages-% ganz oben (z. B. `+0.98%`):** Vergleicht immer mit dem **letzten Tokio-Schlusskurs um 07:30 Uhr MEZ** und enthält daher das **Eröffnungs-Gap**:\n  – **Dienstag bis Freitag:** Enthält den gesamten gestrigen Europa- & US-Handel – vor allem die **späte US-Bewegung nach Europa-Schluss (`17:30–22:00 Uhr`)**, die dein Depot um 08:00/09:00 Uhr noch nachholt.\n  – **Montagmorgen:** Vergleicht mit **Freitag 07:30 Uhr** und enthält zuerst den kompletten **Europa-/US-Freitag** plus Wochenend-News.\n\n• **2. Vergleichs-Kurve ab der gestrichelten `0%`-Linie (`01:00 Uhr`):** Zeigt **ausschliesslich die neue, frische Dynamik in Asien heute Nacht** – komplett ohne Eröffnungs-Gap.\n\n**Rechenbeispiel:** Zeigt die Kopfzeile **`+0.98%`** Tagesplus, aber die grüne `2559.T`-Kurve ab `01:05 Uhr` **`+0.25%`**, dann sind **`~ +0.73%` Nachholeffekt (Gap)** vom US-Abend und **`+0.25%` echte neue Stärke** im laufenden Asien-Handel."
    },
    {
        id: "compare-step-2",
        term: "Schritt 2 · 0%-Kurve richtig lesen – die 4 Szenarien am Morgen (Mo–Fr)",
        text: "• **Szenario A · Tages-% grün UND Kurve ab `01:00` steigt klar über `0%` (nahe Tageshoch):** Nachholeffekt **plus** frisches Kaufinteresse in Asien. Beste Basis für eine freundliche Europa-Eröffnung um 09:00 Uhr mit Rückenwind.\n\n• **Szenario B · Tages-% deutlich grün (z. B. `+0.8%`), aber Kurve ab `01:00` flach um `0%` oder gibt Früh-Peak wieder ab:** **Reiner Nachholeffekt (Gap)** vom gestrigen US-Abend – keine neue Rallye in Asien. Europa startet meist grün (holt USA nach), pendelt danach aber oft seitwärts.\n\n• **Szenario C · Tages-% rot UND Kurve ab `01:00` fällt weiter unter `0%`:** Echter, anhaltender Verkaufsdruck. Ab 09:15 Uhr gezielt prüfen, ob deine **Kauflimits** erreicht werden.\n  – Dreht die Kurve ab `05:00–07:30 Uhr` wieder Richtung `0%` hoch, werden Dips bereits aufgekauft (beruhigendes Boden-Signal).\n\n• **Szenario D · Nikkei stark bewegt (z. B. `-2%` oder Spike `+0.9%` → Rückfall), `2559.T` deutlich stabiler:** Klassischer Japan-/Yen-Effekt! Der Welt-ETF bleibt stabiler als Japan – dein Schweizer/globaler ETF eröffnet meist gelassener als der Nikkei vermuten lässt."
    },
    {
        id: "compare-step-3",
        term: "Schritt 3 · Welt-ETF vs. Japan, US-Future & Währung (CHF / JPY)",
        text: "• **Hauptlinie (Rot/Grün · z. B. All-World Tokio `2559.T`):** Echter Welt-ETF (MSCI ACWI, über 2'300 Aktien: ~64% USA, ~15% Europa, ~5% Japan) – praktisch deckungsgleich mit deinem **Vanguard FTSE All-World**.\n\n• **Vergleichslinie (Hellblau · z. B. Nikkei 225 `^N225`):** Reiner japanischer Leitindex (100% Japan). Reagiert deutlich stärker auf lokale Japan-News, die Bank of Japan oder den Yen.\n\n• **US-Futures (`ES=F` / `NQ=F`):** Über **Vergleichen** kannst du statt Nikkei jederzeit **S&P 500 Future (`ES=F`)** oder **Nasdaq 100 Future (`NQ=F`)** einblenden – Montag bis Freitag (nach dem Wochenende ab Sonntag 24:00 Uhr) laufen diese minutengenau parallel zu Tokio (`01:00–07:30 Uhr`).\n\n• **Währungs-Check (`CHF` & `JPY`):** `2559.T` und `^N225` handeln in **JPY**, dein Depot rechnest du in **CHF**:\n  – **Starker Yen (`USD/JPY` fällt):** Drückt optisch die JPY-Kurse in Tokio – in **CHF** gerechnet fällt dein Welt-ETF (`VWRA.L` / `VWRL.SW`) dann oft spürbar **weniger stark** als die Yen-Linie anzeigt.\n  – **Starker Franken (`USD/CHF` fällt):** Bremst USD-Positionen für Schweizer Anleger leicht ab – ein kurzer Blick auf `USD/CHF` in der **Marktübersicht** zeigt sofort, ob Währungen drücken oder stützen."
    },
    {
        id: "compare-step-4",
        term: "Schritt 4 · Eröffnungs-Spreads meiden & konkrete Handlungsregel (SIX / US-Feiertage)",
        text: "• **07:00–07:30 Uhr (Morgen-Check):** Kurzer Blick auf `2559.T vs. Nikkei 225` (und bei Bedarf `vs. ES=F`) → trenne dabei immer **Tages-% (Aufhol-Gap)** und **0%-Kurve (frische Dynamik)**.\n\n• **09:00–09:15 Uhr (SIX-Eröffnung):** In den ersten 5–15 Minuten sind die Geld-/Brief-Spannen (**Spreads**) an der SIX oft unnötig breit. **Niemals «Bestens» direkt um 09:00 Uhr handeln** – setze immer eine **Limit-Order** oder warte bis **09:15 Uhr**.\n\n• **US-Aktien in Europa (EUR/CHF):** Grössere Orders bei US-Titeln idealerweise erst ab **15:30 Uhr** platzieren, wenn NYSE & Nasdaq live handeln und die Spreads am engsten sind.\n\n• **Hinweis US-Feiertage (z. B. Thanksgiving):** Wenn NYSE/Nasdaq geschlossen sind, holt Europa morgens zwar das Eröffnungs-Gap nach, läuft danach aber oft bei dünnem Volumen seitwärts – bei US-Titeln in EUR sind die Spreads dann breiter."
    },
    {
        id: "compare-step-5",
        term: "Schritt 5 · Abstand & Mauszeiger richtig ablesen",
        text: "Fahre mit der Maus über jeden beliebigen Zeitpunkt (z. B. `04:50` oder `07:30 Uhr`) – unten links im Chart erscheinen **beide Prozentwerte ab Start**, **beide Originalkurse** und der **Abstand** (bewusst **neutral** eingefärbt, weil ein Minus hier **keinen Verlust** bedeutet, sondern nur die Differenz `Hauptkurve − Vergleichslinie`):\n\n• **Abstand + (z. B. `+1.94%`):** Deine Hauptkurve (`2559.T`) liegt um `1.94%` vor der Vergleichslinie (`Nikkei 225`).\n• **Abstand − (z. B. `-0.73%`):** Die Vergleichslinie (`Nikkei 225`) liegt um `0.73%` weiter vorn – auch wenn beide Kurven im Plus sind! Bei grösserem Minus-Abstand kurz **E-Mini S&P 500 Future (`ES=F`)** gegenchecken."
    },
    {
        id: "compare-step-6",
        term: "Schritt 6 · Dein Schweizer Morgen-Zeitplan (Mo–Fr · MEZ / MESZ)",
        text: "• **00:00 Uhr (Mo–Fr · So→Mo nach Wochenende):** US-Futures (`ES=F`, `NQ=F`) starten nach der kurzen US-Wartungspause (`23:00–00:00 Uhr`) bzw. am Sonntagabend neu – erste globale Reaktion auf Nacht- oder Wochenend-News.\n• **01:00–03:30 Uhr:** Tokio Vormittags-Session (`2559.T` & `^N225` handeln live).\n• **03:30–04:30 Uhr:** Börsen-Mittagspause in Tokio (kurzes Seitwärtslaufen ist völlig normal).\n• **04:30–07:30 Uhr:** Tokio Nachmittags-Session (Nikkei bis 07:45 Uhr). **Beste Ablesezeit für dich in der Schweiz: ca. 06:45–07:30 Uhr.**\n• **08:00 Uhr (ab 08:15 Uhr in der App):** Tradegate & Frankfurt (`*.F`) starten – erste EUR-Indikationen.\n• **09:00 Uhr (ab 09:15 Uhr in der App):** **SIX Swiss Exchange (`*.SW`)**, Xetra (`*.DE`) & London (`*.L`) eröffnen regulär.\n• **10:00 Uhr:** Offizielle US-Vorbörse (`Pre-Market`) in Echtzeit.\n• **14:30 Uhr:** Wichtige US-Wirtschaftsdaten (Inflation/CPI, Arbeitsmarkt, BIP) – oft der stärkste Impuls vor Wall-Street-Start!\n• **15:30 Uhr:** Wall Street (New York) eröffnet – ab hier geben US-Kassakurse den Takt vor."
    },
    {
        id: "compare-step-7",
        term: "Schritt 7 · 24h-Praxisregel & ausgeschriebene Ticker-Symbole",
        text: "• **Morgens 01:00–07:30 Uhr (Asien / Frühtendenz):**\n  **MAXIS World Equity MSCI ACWI ETF Tokio (`2559.T`)** ↔ **Nikkei 225 (`^N225`)** / **E-Mini S&P 500 Future (`ES=F`)** / **E-Mini Nasdaq-100 Future (`NQ=F`)**.\n\n• **Tagsüber 10:00–15:30 Uhr (Europa live + US-Vorbörse · Button «10:00–15:30»):**\n  Wenn du in diesem Fenster zu deinem **Vanguard FTSE All-World UCITS ETF (`VWRA.L`)** den flüssigen Echtzeit-Verlauf ohne Treppenstufen sehen willst, wähle statt **Vanguard Total World Stock ETF USA (`VT`)** lieber **E-Mini S&P 500 Future (`ES=F`)** oder **E-Mini Nasdaq-100 Future (`NQ=F`)** – die handeln im Sekundentakt.\n\n• **Abends 15:30–22:00 Uhr + US-Nachbörse bis 02:00 Uhr (Button «Ab 15:30»):**\n  Jetzt ist **Vanguard Total World Stock ETF USA (`VT`)** perfekt – extrem liquide und zeigt dir nach Europa-Schluss (`17:30 Uhr`) exakt, wie dein **Vanguard FTSE All-World (`VWRA.L`)** in den USA weiterläuft!"
    }
];

export interface MeasurePoint {
    date: string;
    value: number;
    label?: string;
    extremumType?: 'high' | 'low';
    purchaseTag?: string;
}


export function formatRangeLabel(range: string): string {
    if (range === '1Y') return '1J';
    if (range === '3Y') return '3J';
    if (range === '5Y') return '5J';
    if (range === '10Y') return '10J';
    if (range === 'BUY') return 'Seit Kauf';
    return range;
}

export const FIBONACCI_INFO_ITEMS = [
    {
        term: "1. Was sind Fibonacci-Retracements?",
        text: "Nach einer Kursbewegung korrigiert eine Aktie selten in einer geraden Linie. Fibonacci-Retracements teilen die Spanne zwischen Hoch `0.0 %` und Tief `100.0 %` in bewährte Zonen ein, an denen Kurse erfahrungsgemäss Unterstützung finden und wieder nach oben drehen."
    },
    {
        term: "2. Die 3 wirklich wichtigen Support-Zonen",
        text: "• **61.8 % · Goldener Schnitt & Zone 50.0 % – 61.8 %:** Die wichtigste Kaufzone in einem intakten Aufwärtstrend. Viele Profis und Algorithmen legen ihre Limits genau in diesen Bereich – dreht der Kurs hier, gilt der Trend als bestätigt.\n\n• **78.6 % · Letzte Bastion:** Entscheidende Haltelinie nach stärkeren Abverkäufen. Hält sie, beginnt oft eine Bodenbildung; bricht sie nachhaltig, läuft der Kurs statistisch oft noch weiter Richtung `100.0 %`-Tief.\n\n• **38.2 % & 100.0 %:** `38.2 %` zählt vor allem bei sehr starken Dauerläufern (oft zusammen mit dem `GD 50`); `100.0 %` markiert das alte Tief / Doppelboden. **`23.6 %`** ist meist nur eine kleine Verschnaufpause und kann im Alltag ignoriert werden."
    },
    {
        term: "3. Top-Abgleich 1J ↔ 3J · Welche Zonen zählen?",
        text: "Statt alle Linien übereinander zu legen, kurz zwischen **`1J`** und **`3J`** umschalten und gezielt auf Überschneidungen achten:\n\n• **Top-Abgleich im Aufwärtstrend:** Fällt der **`1J`-Goldene Schnitt `61.8 %`** ungefähr auf **`3J`-`38.2 %` oder `50.0 %`** – oder direkt auf die **200-Tage-Linie `SMA 200`** → **stärkstes Einstiegs-Signal überhaupt.**\n\n• **Top-Abgleich nach starkem Rückgang:** Liegen **`1J`-`78.6 %`** und **`3J`-`78.6 %`** dicht beieinander, entsteht eine klare Entscheidungs-Zone – hält sie, spricht vieles für eine Bodenbildung; bricht sie, lohnt sich ein Kursalarm knapp darunter.\n\n• **Makro-Cluster `1J` + `3J`:** Liegen beide Goldenen Schnitte eng zusammen, bildet sich eine besonders starke mehrjährige Unterstützungs-Zone.\n\n• **`3M` für das Feintuning:** Hilft zusätzlich, kurzfristige Quartals-Rücksetzer abzupassen."
    },
    {
        term: "4. 10-Sekunden-Konfluenz-Check",
        text: "Eine einzelne Fibonacci-Linie ist nur ein Hinweis – richtig aussagekräftig wird eine Zone immer erst bei **mindestens 2 Treffern auf derselben Kurshöhe**:\n\n• **`1J`-Fibo + `3J`-Fibo** nah beieinander\n• **`61.8 %` oder `78.6 %` + `SMA 200`** bzw. **`GD 50`**\n• **`61.8 %` oder `78.6 %` + dein Fairer Wert** oder **Kaufzone 1–2**\n• **Frühere Tiefst- oder Ausbruchszonen** als horizontale Unterstützung"
    },
    {
        term: "5. Tipp: Kombination mit dem Messwerkzeug",
        text: "Klicke in der Menüleiste auf **`Messen`** und wähle zwei beliebige Punkte im Chart aus. Bei aktivem **`Φ Fibonacci`** berechnet die App die Fibo-Linien sofort millimetergenau für deinen individuellen Messbereich!"
    }
];

interface PriceHistoryChartProps {
    currentPrice: number;
    currency: string;
    volatility?: number;
    trend?: 'up' | 'down' | 'neutral';
    historyData?: ChartDataPoint[] | null;
    selectedRange?: TimeRange;
    onRangeChange?: (range: TimeRange) => void;
    showPrePost?: boolean;
    onTogglePrePost?: () => void;
    isRealtime?: boolean;
    quoteDate?: Date | null;
    previousClose?: number;
    isMarketOpen?: boolean;
    purchasePrice?: number;
    purchaseDate?: string;
    positionShares?: number;
    averageEntryFxRate?: number;
    purchases?: Array<{
        id?: string;
        date: string;
        shares?: number;
        price: number;
    }>;
    sellLimit?: number;
    buyLimit?: number;
    priceAlerts?: StockPriceAlert[];
    onOpenPriceAlerts?: () => void;
    onOpenBuyOrder?: () => void;
    onOpenOrderBook?: () => void;
    openOrderCount?: number;
    onOpenSeasonality?: () => void;
    modelBuyPrice?: number;
    zone1Price?: number;
    fairValue?: number;
    valuationMode?: 'conservative' | 'quality' | 'risk' | 'manual';
    buyLimitType?: 'conservative' | 'quality' | 'risk' | 'manual' | 'fairValue';
    onToggleValuationMode?: () => void;
    stockName?: string;
    stockSymbol?: string;
    knownDividendYieldPct?: number;
    stockLogoUrl?: string;
    stockDate?: string;
    onRefresh?: () => void;
    isRefreshing?: boolean;
    minutesAgo?: number;
    isFullscreen?: boolean;
    onToggleFullscreen?: (fullscreen: boolean) => void;
    headerActions?: React.ReactNode;
    rightMetaSlot?: React.ReactNode;
    chartInfoSlot?: React.ReactNode;
    extendedHours?: {
        isPre: boolean;
        label: string;
        price?: number | null;
        pct?: number | null;
        time?: number | string | null;
        timeText?: string | null;
    } | null;
    initialCompareTarget?: {
        symbol: string;
        name: string;
        currency?: string;
    } | null;
    onOpenCompareSymbol?: (target: { symbol: string; name: string; currency: string }) => void;
    onReturnToCompare?: () => void;
    returnToCompareLabel?: string;
}

export function PriceHistoryChart({
    currentPrice,
    currency,
    volatility = 0.02,
    trend = 'up',
    historyData,
    selectedRange = '1Y',
    onRangeChange,
    showPrePost = false,
    onTogglePrePost,
    quoteDate,
    previousClose,
    isMarketOpen = true,
    purchasePrice,
    purchaseDate,
    positionShares,
    averageEntryFxRate,
    purchases,
    sellLimit,
    buyLimit,
    priceAlerts,
    onOpenPriceAlerts,
    onOpenBuyOrder,
    onOpenOrderBook,
    openOrderCount,
    onOpenSeasonality,
    modelBuyPrice,
    zone1Price,
    fairValue,
    valuationMode,
    buyLimitType,
    onToggleValuationMode,
    stockName,
    stockSymbol,
    knownDividendYieldPct,
    stockLogoUrl,
    stockDate,
    onRefresh,
    isRefreshing,
    minutesAgo,
    isFullscreen: controlledFullscreen,
    onToggleFullscreen,
    headerActions,
    rightMetaSlot,
    chartInfoSlot,
    extendedHours,
    initialCompareTarget,
    onOpenCompareSymbol,
    onReturnToCompare,
    returnToCompareLabel
}: PriceHistoryChartProps) {
    const [hasMounted, setHasMounted] = useState(false);
    const [isNarrowPortrait, setIsNarrowPortrait] = useState(() =>
        typeof window !== 'undefined' ? (window.innerWidth < 520 && window.innerHeight > window.innerWidth) : false
    );

    useEffect(() => {
        const handleResize = () => {
            setIsNarrowPortrait(window.innerWidth < 520 && window.innerHeight > window.innerWidth);
        };
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);
    const [isMeasureMode, setIsMeasureMode] = useState(false);
    const [showFibonacci, setShowFibonacci] = useState(false);
    const [internalFullscreen, setInternalFullscreen] = useState(false);
    const isFullscreen = controlledFullscreen !== undefined ? controlledFullscreen : internalFullscreen;

    const handleToggleFullscreen = () => {
        const next = !isFullscreen;
        if (onToggleFullscreen) {
            onToggleFullscreen(next);
        } else {
            setInternalFullscreen(next);
        }
        if (!next) {
            setShowFibonacci(false);
        }
    };
    const [measurePoints, setMeasurePoints] = useState<MeasurePoint[]>([]);
    const lastMeasureClickRef = useRef(0);
    const [hoveredData, setHoveredData] = useState<{
        date: string;
        value: number;
        high?: number;
        low?: number;
        sma200?: number | null;
        sma50?: number | null;
        session?: 'pre' | 'regular' | 'post';
        plotValue?: number | null;
        comparePlotValue?: number | null;
        compareRawValue?: number | null;
        compareSession?: 'pre' | 'regular' | 'post';
        compareDate?: string | null;
        divFairValue?: number | null;
        divFairValueLow?: number | null;
        divFairValueHigh?: number | null;
        divYieldPct?: number | null;
        divGapPct?: number | null;
        annualDiv?: number | null;
    } | null>(null);
    const [selectedExtremum, setSelectedExtremum] = useState<'high' | 'low' | null>(null);

    // Historischer Dividenden-Fair-Value (10J Kurve + ±25 %-Band)
    const isNonDividendInstrument = useMemo(() => {
        const s = (stockSymbol || '').trim().toUpperCase();
        if (!s) return true;
        if (s.startsWith('^') || s.includes('=')) return true;
        if (/^(BTC|ETH|SOL|XRP|ADA|DOGE|LTC|DOT|AVAX|LINK|BNB|PAXG)[-.]/.test(s)) return true;
        if (/^(ZGLD|ZSIL|CSGOLD|CSSIL|JBGOLD|SLV|GLD|SGOL|SIVR|IAU|XAU|XAG)(\.|$)/.test(s)) return true;
        return false;
    }, [stockSymbol]);
    const isBelowMinDivYield = typeof knownDividendYieldPct === 'number' && Number.isFinite(knownDividendYieldPct) && knownDividendYieldPct < 2;
    const [showDivFairValue, setShowDivFairValue] = useState(false);
    const [showDivFairValueBand, setShowDivFairValueBand] = useState(true);
    const [showFairValueSpreadMeasure, setShowFairValueSpreadMeasure] = useState(true);
    const [divFvWindowYears, setDivFvWindowYears] = useState<5 | 10>(10);
    const [divFvRawData, setDivFvRawData] = useState<HistoricalDividendChartData | null>(null);
    const [divFvLoading, setDivFvLoading] = useState(false);
    const [divFvError, setDivFvError] = useState<string | null>(null);
    const [divFvUnavailable, setDivFvUnavailable] = useState(false);

    useEffect(() => {
        setShowDivFairValue(false);
        setShowDivFairValueBand(true);
        setDivFvRawData(null);
        setDivFvLoading(false);
        setDivFvError(null);
        setDivFvUnavailable(false);
    }, [stockSymbol]);

    useEffect(() => {
        if (!showDivFairValue || !stockSymbol || isNonDividendInstrument) return;
        if (divFvRawData && divFvRawData.symbol.toUpperCase() === stockSymbol.trim().toUpperCase()) return;

        let cancelled = false;
        setDivFvLoading(true);
        setDivFvError(null);

        fetchHistoricalDividendChartData(stockSymbol).then((res) => {
            if (cancelled) return;
            setDivFvLoading(false);
            const testModel = buildDividendFairValueModel(res, { windowYears: 10, currentPrice });
            if (!res || !testModel) {
                setDivFvRawData(null);
                setDivFvUnavailable(true);
                setDivFvError('Keine Dividenden-Historie für diesen Titel verfügbar');
                setShowDivFairValue(false);
                return;
            }
            if (testModel.currentYieldPct < 2) {
                setDivFvRawData(null);
                setDivFvUnavailable(true);
                setDivFvError(`Akt. Div.-Rendite ${testModel.currentYieldPct.toFixed(2)} % liegt unter 2 % – hier das Gewinn-Modell nutzen`);
                setShowDivFairValue(false);
                return;
            }
            setDivFvRawData(res);
            setDivFvUnavailable(false);
            // Bei extrem schwankenden Zyklikern (z. B. Öl-Sonderdividenden) das ±25 %-Band standardmässig ausblenden,
            // damit die steilen Sprünge den Chart nicht unnötig unruhig machen
            if (testModel.isVolatileDividend) {
                setShowDivFairValueBand(false);
            }
        }).catch(() => {
            if (cancelled) return;
            setDivFvLoading(false);
            setDivFvError('Dividenden-Historie konnte nicht geladen werden');
            setShowDivFairValue(false);
        });

        return () => { cancelled = true; };
    }, [showDivFairValue, stockSymbol, isNonDividendInstrument, divFvRawData, currentPrice]);

    // Chart Overlay Comparison State (Variante 1: 1-Chart Normalized % Overlay)
    const { stocks: portfolioStocks, positions: portfolioPositions } = usePortfolio();
    const [compareTarget, setCompareTarget] = useState<CompareTarget | null>(() => initialCompareTarget || null);
    const [compareHistory, setCompareHistory] = useState<ChartDataPoint[] | null>(null);
    const [compareCurrency, setCompareCurrency] = useState<string>(() => initialCompareTarget?.currency || 'USD');
    const [compareTimeMode, setCompareTimeMode] = useState<'sync' | 'pre10_1530' | 'us1530' | 'session'>('sync');
    const [normalizeCompareToCHF, setNormalizeCompareToCHF] = useState<boolean>(true);
    const [primaryFxHistory, setPrimaryFxHistory] = useState<ChartDataPoint[] | null>(null);
    const [compareFxHistory, setCompareFxHistory] = useState<ChartDataPoint[] | null>(null);
    const [isCompareFxLoading, setIsCompareFxLoading] = useState<boolean>(false);
    const [isCompareLoading, setIsCompareLoading] = useState(false);
    const [compareError, setCompareError] = useState<string | null>(null);
    const [showComparePicker, setShowComparePicker] = useState(false);
    const [compareFilterTab, setCompareFilterTab] = useState<'all' | 'commodity' | 'index' | 'etf' | 'stock'>('all');
    const [comparePickerPos, setComparePickerPos] = useState<{ top: number; left: number } | null>(null);
    const compareBtnRef = useRef<HTMLButtonElement>(null);
    const comparePopoverRef = useRef<HTMLDivElement>(null);
    const chartBoxRef = useRef<HTMLDivElement>(null);
    const [chartBoxHeight, setChartBoxHeight] = useState<number>(480);

    useEffect(() => {
        const el = chartBoxRef.current;
        if (!el) return;
        const updateHeight = () => {
            const h = el.getBoundingClientRect().height;
            if (h > 80) setChartBoxHeight(h);
        };
        updateHeight();
        if (typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(updateHeight);
        ro.observe(el);
        return () => ro.disconnect();
    }, [isFullscreen]);

    // Sync / reset comparison when navigating to another symbol or opening with a preselected compare target
    const initialCompareKey = initialCompareTarget ? `${initialCompareTarget.symbol}|${initialCompareTarget.name}|${initialCompareTarget.currency || ''}` : '';
    useEffect(() => {
        if (initialCompareTarget && initialCompareTarget.symbol.toUpperCase() !== (stockSymbol || '').toUpperCase()) {
            setCompareTarget(initialCompareTarget);
            setCompareCurrency(initialCompareTarget.currency || 'USD');
        } else {
            setCompareTarget(null);
            setCompareHistory(null);
        }
        setCompareTimeMode('sync');
        setCompareError(null);
        setShowComparePicker(false);
        setHoveredData(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stockSymbol, initialCompareKey]);

    // Position the comparison picker popover cleanly beneath the button (via portal so overflow-x-auto never clips it)
    useEffect(() => {
        if (!showComparePicker) return;
        const updatePosition = () => {
            const btn = compareBtnRef.current;
            if (!btn) return;
            const rect = btn.getBoundingClientRect();
            const popWidth = Math.min(320, window.innerWidth - 16);
            const left = Math.max(8, Math.min(rect.left, window.innerWidth - popWidth - 8));
            const top = Math.min(rect.bottom + 6, window.innerHeight - 360);
            setComparePickerPos({ top: Math.max(8, top), left });
        };
        updatePosition();
        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', updatePosition, true);
        return () => {
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('scroll', updatePosition, true);
        };
    }, [showComparePicker, isFullscreen]);

    // Close compare picker on outside click or Escape
    useEffect(() => {
        if (!showComparePicker) return;
        const handleOutside = (e: PointerEvent) => {
            const target = e.target as Node | null;
            if (
                compareBtnRef.current?.contains(target) ||
                comparePopoverRef.current?.contains(target)
            ) {
                return;
            }
            setShowComparePicker(false);
        };
        const handleKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                setShowComparePicker(false);
            }
        };
        document.addEventListener('pointerdown', handleOutside);
        window.addEventListener('keydown', handleKey, true);
        return () => {
            document.removeEventListener('pointerdown', handleOutside);
            window.removeEventListener('keydown', handleKey, true);
        };
    }, [showComparePicker]);

    // Context-smart benchmark presets (e.g. viewing 2559.T puts Nikkei 225 first, viewing ^N225 puts All-World Tokio first)
    const { compareBenchmarks, comparePortfolioItems } = useMemo(() => {
        const currentSym = (stockSymbol || '').trim().toUpperCase();
        const currentNameLower = (stockName || '').toLowerCase();
        const isSilverAsset = ['SI=F', 'SLV', 'SIL', 'SILJ', 'ZSIL.SW', 'ZSILH.SW', 'PHAG.L', 'PHAG.DE', 'SIVR'].includes(currentSym)
            || currentNameLower.includes('silber')
            || currentNameLower.includes('silver');
        const isGoldAsset = !isSilverAsset && (
            ['GC=F', 'GLD', 'GDX', 'GDXJ', 'ZGLD.SW', 'ZGLDH.SW', 'SGLD.L', '4GLD.DE', 'IAU'].includes(currentSym)
            || currentNameLower.includes('gold')
        );
        const priorityBySymbol: Record<string, string[]> = {
            '2559.T': ['^N225', 'ES=F', 'NQ=F', 'VWRA.L', 'VT', '^GSPC', '^SSMI', 'BTC-USD'],
            '^N225': ['2559.T', 'ES=F', 'NQ=F', '^GSPC', 'VWRA.L', 'VT', '^SSMI', 'BTC-USD'],
            'ES=F': ['NQ=F', '2559.T', '^N225', 'VT', '^GSPC', '^SSMI', 'BTC-USD'],
            'NQ=F': ['ES=F', '2559.T', '^N225', 'VT', '^NDX', '^GSPC', 'BTC-USD'],
            'VWRA.L': ['VT', '2559.T', 'ES=F', 'NQ=F', '^N225', '^GSPC', '^SSMI'],
            'VT': ['VWRA.L', '2559.T', 'ES=F', 'NQ=F', '^N225', '^GSPC', '^SSMI'],
        };
        const preferredOrder = priorityBySymbol[currentSym]
            || (isSilverAsset ? ['SI=F', 'SLV', 'SIL', 'SILJ', 'GC=F', 'GLD', 'DX-Y.NYB', 'CHF=X', '^TNX']
                : isGoldAsset ? ['GC=F', 'GLD', 'GDX', 'GDXJ', 'SI=F', 'SLV', 'DX-Y.NYB', 'CHF=X', '^TNX']
                    : currentSym.endsWith('.SW') ? ['^SSMI', '^GSPC', 'VWRA.L', '2559.T', '^N225', 'ES=F'] : []);

        const filteredBenchmarks = COMPARE_BENCHMARKS
            .filter(b => b.symbol.toUpperCase() !== currentSym)
            .sort((a, b) => {
                const ia = preferredOrder.indexOf(a.symbol);
                const ib = preferredOrder.indexOf(b.symbol);
                if (ia !== -1 && ib !== -1) return ia - ib;
                if (ia !== -1) return -1;
                if (ib !== -1) return 1;
                return 0;
            });

        const ownedIds = new Set(portfolioPositions.filter(p => p.shares > 0).map(p => p.stockId));
        const benchmarkSymbols = new Set(filteredBenchmarks.map(b => b.symbol.toUpperCase()));
        const seenSymbols = new Set<string>([currentSym]);
        const ownedList: CompareTarget[] = [];
        const watchList: CompareTarget[] = [];

        for (const s of portfolioStocks) {
            const symUpper = (s.symbol || '').trim().toUpperCase();
            if (!symUpper || seenSymbols.has(symUpper) || benchmarkSymbols.has(symUpper)) continue;
            seenSymbols.add(symUpper);
            const nameLower = (s.name || '').toLowerCase();
            const isMetalPortfolioItem =
                ['ZSIL.SW', 'ZGLD.SW', 'ZSILH.SW', 'ZGLDH.SW', 'PHAG.L', 'PHAG.DE', 'SGLD.L', '4GLD.DE'].includes(symUpper) ||
                nameLower.includes('silber') ||
                nameLower.includes('silver') ||
                nameLower.includes('gold');
            const item: CompareTarget = {
                symbol: s.symbol,
                name: s.name || s.symbol,
                currency: s.currency,
                badge: ownedIds.has(s.id) ? 'Depot' : 'Watchlist',
                kind: s.type === 'etf' ? 'etf' : 'stock',
                isCommodity: isMetalPortfolioItem,
            };
            if (ownedIds.has(s.id)) ownedList.push(item);
            else watchList.push(item);
        }

        ownedList.sort((a, b) => a.name.localeCompare(b.name, 'de'));
        watchList.sort((a, b) => a.name.localeCompare(b.name, 'de'));

        return {
            compareBenchmarks: filteredBenchmarks,
            comparePortfolioItems: [...ownedList, ...watchList],
        };
    }, [stockSymbol, stockName, portfolioStocks, portfolioPositions]);

    const handleSelectCompareTarget = (target: CompareTarget) => {
        setCompareTarget(target);
        setCompareCurrency(target.currency || 'USD');
        setCompareTimeMode('sync');
        setCompareError(null);
        setShowComparePicker(false);
        // Turn off currency-level tools while % comparison overlay is active
        setIsMeasureMode(false);
        setMeasurePoints([]);
        setShowFibonacci(false);
        setShowDivFairValue(false);
        setSelectedExtremum(null);
    };

    const handleClearCompare = () => {
        setCompareTarget(null);
        setCompareHistory(null);
        setCompareTimeMode('sync');
        setCompareError(null);
        setIsCompareLoading(false);
    };

    // Lock body scrolling and listen for Escape key when in fullscreen
    useEffect(() => {
        if (!isFullscreen) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !showComparePicker) {
                handleToggleFullscreen();
            }
        };
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        window.addEventListener('keydown', handleKeyDown);
        return () => {
            document.body.style.overflow = prevOverflow;
            window.removeEventListener('keydown', handleKeyDown);
        };
    }, [isFullscreen, showComparePicker]);

    useEffect(() => {
        if (!selectedExtremum) return;
        const handleOutsidePointerDown = (e: PointerEvent) => {
            const target = e.target as HTMLElement | null;
            if (!target?.closest('[data-extremum-btn="true"]')) {
                setSelectedExtremum(null);
            }
        };
        document.addEventListener('pointerdown', handleOutsidePointerDown);
        return () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
    }, [selectedExtremum]);

    // Clear hoveredData immediately when scrolling so it never shows through headers
    useEffect(() => {
        const handleScroll = () => {
            if (hoveredData) {
                setHoveredData(null);
            }
        };
        window.addEventListener('scroll', handleScroll, { passive: true });
        return () => window.removeEventListener('scroll', handleScroll);
    }, [hoveredData]);

    // Currency Conversion State
    const { rates } = useExchangeRates();
    const [showInCHF, setShowInCHF] = useState(false);
    const canConvert = currency !== 'CHF';

    // Auto-reset if currency changes to CHF
    useEffect(() => {
        if (!canConvert) setShowInCHF(false);
    }, [canConvert]);

    const conversionRate = useMemo(() => {
        if (!showInCHF || !canConvert) return 1;
        // rates are CHF-based (e.g. USD=1.12 means 1 CHF = 1.12 USD)
        // To convert USD to CHF: Value / 1.12
        const rate = rates[currency];
        return rate ? 1 / rate : 1;
    }, [showInCHF, canConvert, currency, rates]);

    const displayCurrency = showInCHF ? 'CHF' : currency;

    useEffect(() => {
        setHasMounted(true);
    }, []);

    // Measure EU Tradegate width on iPhone Landscape so [?] Fibonacci aligns pixel-for-pixel under [(i)] EU Tradegate
    const iphoneLandscapeEuRef = useRef<HTMLDivElement | null>(null);
    const [iphoneEuWidth, setIphoneEuWidth] = useState<number>(388);
    useEffect(() => {
        const el = iphoneLandscapeEuRef.current;
        if (!el) return;
        const update = () => {
            const w = Math.round(el.getBoundingClientRect().width);
            if (w > 200) {
                setIphoneEuWidth(Math.max(368, Math.min(440, w)));
            }
        };
        update();
        if (typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(update);
        ro.observe(el);
        return () => ro.disconnect();
    }, [rightMetaSlot]);

    // Measure 1D–SK timeframe bar width so Alarm / Auftragsbuch / Kauf-Auftrag match it pixel-for-pixel on iPad Portrait
    const rangeBarRef = useRef<HTMLDivElement | null>(null);
    const [rangeBarWidth, setRangeBarWidth] = useState<number>(384);
    useEffect(() => {
        const el = rangeBarRef.current;
        if (!el) return;
        const update = () => {
            const w = Math.round(el.getBoundingClientRect().width);
            if (w > 240) {
                setRangeBarWidth(w);
            }
        };
        update();
        if (typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(update);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // Reset measure points when mode is toggled or range changes
    useEffect(() => {
        setMeasurePoints([]);
    }, [isMeasureMode, selectedRange]);
    const { formatCurrency } = useCurrencyFormatter();

    const handleRangeChange = (range: TimeRange) => {
        if (range === '5Y') setDivFvWindowYears(5);
        else if (range === '10Y') setDivFvWindowYears(10);
        if (onRangeChange) onRangeChange(range);
    };

    // Use simulated data if no historyData is provided
    const rawData = useMemo(() => {
        if (historyData && historyData.length > 0) {
            // Check if we should append the currentPrice (Live connection)
            // Only during active regular market session (avoids flat tail at 08:54 on weekends/closed hours)
            const hasPostInHistory = historyData.some(p => p.session === 'post');
            if (selectedRange === '1D' && isMarketOpen && (!showPrePost || !hasPostInHistory) && currentPrice > 0) {
                const lastPoint = historyData[historyData.length - 1];
                const lastDate = new Date(lastPoint.date).getTime();
                const liveDate = quoteDate ? quoteDate.getTime() : Date.now();

                // If live date is significantly newer (> 5 min) than last history point
                if (liveDate > lastDate + 5 * 60 * 1000) {
                    return [
                        ...historyData,
                        {
                            date: new Date(liveDate).toISOString(),
                            value: currentPrice
                        }
                    ];
                }
            }
            return historyData;
        }

        const points: ChartDataPoint[] = [];
        const now = new Date();
        let days = 30; // default for loops
        let intervalHours = 24; // default for loops

        switch (selectedRange) {
            case '1D': days = 1; intervalHours = 0.5; break; // 30 min intervals
            case '1W': days = 7; intervalHours = 4; break; // 4h intervals simulates week well roughly
            case '1M': days = 30; intervalHours = 24; break;
            case '3M': days = 90; intervalHours = 24; break;
            case '6M': days = 180; intervalHours = 24; break;
            case '1Y': days = 365; intervalHours = 24; break;
            case '3Y': days = 365 * 3; intervalHours = 24 * 3; break;
            case '5Y': days = 365 * 5; intervalHours = 24 * 7; break; // Weekly
            case '10Y': days = 365 * 10; intervalHours = 24 * 7; break; // Weekly
        }

        // Generate mock data backwards from today
        let price = currentPrice;

        // Count iterations based on days and interval
        const hoursTotal = days * 24;
        const iterations = Math.ceil(hoursTotal / intervalHours);

        for (let i = 0; i < iterations; i++) {
            const date = new Date(now);
            date.setTime(date.getTime() - (i * intervalHours * 60 * 60 * 1000));

            // Skip weekends for daily data if interval is >= 24h
            if (intervalHours >= 24) {
                if (date.getDay() === 0 || date.getDay() === 6) continue;
            }

            // Random walk
            const change = 1 + (Math.random() * volatility * 2 - volatility);

            let bias = 0;
            if (trend === 'up') bias = -0.0005;
            if (trend === 'down') bias = 0.0005;

            price = price * (change + bias);

            points.push({
                date: date.toISOString(),
                value: price,
            });
        }

        return points.reverse();
    }, [currentPrice, selectedRange, volatility, trend, historyData, isMarketOpen, showPrePost, quoteDate]);

    const data = useMemo(() => {
        if (conversionRate === 1) return rawData;
        return rawData.map(d => ({
            ...d,
            value: d.value * conversionRate,
            high: (d.high !== undefined && d.high !== null) ? d.high * conversionRate : d.high,
            low: (d.low !== undefined && d.low !== null) ? d.low * conversionRate : d.low,
            sma200: (d.sma200 !== undefined && d.sma200 !== null) ? d.sma200 * conversionRate : d.sma200,
            sma50: (d.sma50 !== undefined && d.sma50 !== null) ? d.sma50 * conversionRate : d.sma50
        }));
    }, [rawData, conversionRate]);

    // Apply conversion to props
    const effectiveCurrentPrice = currentPrice * conversionRate;
    const effectivePreviousClose = previousClose ? previousClose * conversionRate : undefined;
    const effectivePurchasePrice = purchasePrice ? purchasePrice * conversionRate : undefined;
    const effectiveBuyLimit = buyLimit && buyLimit > 0 ? buyLimit * conversionRate : undefined;
    const effectiveModelBuyPrice = modelBuyPrice && modelBuyPrice > 0 ? modelBuyPrice * conversionRate : undefined;
    const effectiveFairValue = fairValue && fairValue > 0 ? fairValue * conversionRate : undefined;
    const effectiveZone1Price = zone1Price && zone1Price > 0 ? zone1Price * conversionRate : undefined;
    const effectiveSellLimit = sellLimit ? sellLimit * conversionRate : undefined;
    const effectivePriceAlerts = useMemo(() => {
        if (!priceAlerts || priceAlerts.length === 0) return [];
        return priceAlerts
            .filter(a => Number.isFinite(a.targetPrice) && a.targetPrice > 0)
            .map(a => {
                const effPrice = a.targetPrice * conversionRate;
                const triggered = currentPrice > 0
                    ? (a.direction === 'above' ? currentPrice >= a.targetPrice : currentPrice <= a.targetPrice)
                    : false;
                return {
                    ...a,
                    effectivePrice: effPrice,
                    triggered
                };
            });
    }, [priceAlerts, conversionRate, currentPrice]);

    // Strategy line themes based on valuationMode
    const fvTheme = useMemo(() => {
        switch (valuationMode) {
            case 'quality':
                return {
                    stroke: '#a855f7', // Purple-500
                    fill: '#d8b4fe',   // Purple-300
                    badge: 'B',
                    labelPrefix: 'Fairer Wert B',
                    modelBuyLabel: 'Kaufpreis Qualität B'
                };
            case 'risk':
                return {
                    stroke: '#f59e0b', // Amber-500
                    fill: '#fde047',   // Amber-300
                    badge: 'C',
                    labelPrefix: 'Fairer Wert C',
                    modelBuyLabel: 'Kaufpreis Risiko C'
                };
            case 'manual':
                return {
                    stroke: '#ec4899', // Pink-500
                    fill: '#f472b6',   // Pink-400
                    badge: 'Manuell',
                    labelPrefix: 'Fairer Wert Manuell',
                    modelBuyLabel: 'Kaufpreis Manuell'
                };
            case 'conservative':
            default:
                return {
                    stroke: '#3b82f6', // Blue-500
                    fill: '#93c5fd',   // Blue-300
                    badge: 'A',
                    labelPrefix: 'Fairer Wert A',
                    modelBuyLabel: 'Kaufpreis Sicherheit A'
                };
        }
    }, [valuationMode]);

    const buyLimitTheme = useMemo(() => {
        const mode = buyLimitType || valuationMode;
        switch (mode) {
            case 'quality':
                return {
                    stroke: '#a855f7',
                    fill: '#d8b4fe',
                    labelPrefix: 'Kauflimit B'
                };
            case 'risk':
                return {
                    stroke: '#f59e0b',
                    fill: '#fde047',
                    labelPrefix: 'Kauflimit C'
                };
            case 'manual':
                return {
                    stroke: '#ec4899',
                    fill: '#f472b6',
                    labelPrefix: 'Kauflimit Manuell'
                };
            case 'conservative':
                return {
                    stroke: '#3b82f6',
                    fill: '#93c5fd',
                    labelPrefix: 'Kauflimit A'
                };
            case 'fairValue':
                return {
                    stroke: fvTheme.stroke,
                    fill: fvTheme.fill,
                    labelPrefix: `Kauflimit ${fvTheme.labelPrefix}`
                };
            default:
                return {
                    stroke: '#3b82f6',
                    fill: '#93c5fd',
                    labelPrefix: 'Kauflimit'
                };
        }
    }, [buyLimitType, valuationMode, fvTheme]);


    // Calculate performance for the selected range
    let startPrice = data[0]?.value || 0;

    // For 1D, force startPrice to be Previous Close if available, to match "Daily Change" logic
    if (selectedRange === '1D' && effectivePreviousClose && effectivePreviousClose > 0) {
        startPrice = effectivePreviousClose;
    }

    // For BUY, use the actual purchase price for accurate performance (vs Portfolio)
    if (selectedRange === 'BUY' && effectivePurchasePrice && effectivePurchasePrice > 0) {
        startPrice = effectivePurchasePrice;
    }

    let endPrice = data[data.length - 1]?.value || 0;
    // For 1D and BUY, force endPrice to be currentPrice to match Header / Positionen (avoid chart data lag)
    if ((selectedRange === '1D' || selectedRange === 'BUY') && effectiveCurrentPrice > 0) {
        endPrice = effectiveCurrentPrice;
    }

    const performance = startPrice !== 0 ? ((endPrice - startPrice) / startPrice) * 100 : 0;
    const isPositive = performance >= 0;

    // Calculate Difference (Native)
    const diffNative = endPrice - startPrice;

    // Format native difference
    const diffNativeFormatted = (diffNative > 0 ? '+' : '') + formatCurrency(diffNative, displayCurrency, false);

    // Position / Bestand metrics for owned stocks & ETFs (nur echte Zahlen: Bestand & Gewinn/Verlust seit Kauf, reagiert auf CHF-Umschalter)
    const positionMetrics = useMemo(() => {
        if (!positionShares || positionShares <= 0) return null;
        const unitPrice = effectiveCurrentPrice > 0 ? effectiveCurrentPrice : endPrice;
        if (!unitPrice || unitPrice <= 0) return null;

        const positionValue = unitPrice * positionShares;
        const hasBuyCost = Boolean(purchasePrice && purchasePrice > 0);
        const purchaseCostNative = hasBuyCost ? purchasePrice! * positionShares : 0;
        const entryFx = (showInCHF && currency !== 'CHF' && averageEntryFxRate && averageEntryFxRate > 0)
            ? averageEntryFxRate
            : conversionRate;
        const purchaseCostDisplay = purchaseCostNative * entryFx;

        const totalGain = hasBuyCost ? (positionValue - purchaseCostDisplay) : null;
        const totalGainPct = (hasBuyCost && purchaseCostDisplay > 0 && totalGain !== null)
            ? (totalGain / purchaseCostDisplay) * 100
            : null;

        const formattedShares = Number.isInteger(positionShares)
            ? positionShares.toLocaleString('de-CH')
            : positionShares.toLocaleString('de-CH', { maximumFractionDigits: 4 });

        return {
            formattedShares,
            positionValue,
            totalGain,
            totalGainPct
        };
    }, [positionShares, effectiveCurrentPrice, endPrice, purchasePrice, showInCHF, currency, averageEntryFxRate, conversionRate]);

    const effectiveDateStr = useMemo(() => {
        if (stockDate) return stockDate;
        const validQuoteDate = quoteDate && !isNaN(quoteDate.getTime()) ? quoteDate : null;
        const lastDataDate = (historyData && historyData.length > 0)
            ? new Date(historyData[historyData.length - 1].date)
            : (data && data.length > 0 ? new Date(data[data.length - 1].date) : null);
        const validLastDataDate = lastDataDate && !isNaN(lastDataDate.getTime()) ? lastDataDate : null;
        const targetDate = (!isMarketOpen && (validQuoteDate || validLastDataDate))
            ? (validQuoteDate || validLastDataDate)
            : (validQuoteDate || validLastDataDate || new Date());
        if (!targetDate || isNaN(targetDate.getTime())) return null;
        return targetDate.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: '2-digit' });
    }, [stockDate, quoteDate, historyData, data, isMarketOpen]);

    const divFairValueModel = useMemo(
        () => buildDividendFairValueModel(divFvRawData, { windowYears: divFvWindowYears, currentPrice }),
        [divFvRawData, divFvWindowYears, currentPrice]
    );
    const isDivFairValueActive = Boolean(
        showDivFairValue &&
        !compareTarget &&
        divFairValueModel &&
        !['1D', '1W', '1M'].includes(selectedRange)
    );

    // Pre-evaluate Dividend Fair Value curve points aligned to `data` so domain & displayData stay 100 % in sync
    const divFairValuePoints = useMemo(() => {
        if (!isDivFairValueActive || !divFairValueModel || data.length === 0) return null;
        return data.map((pt) => {
            const ms = new Date(pt.date).getTime();
            return evaluateDividendFairValueAtDate(divFairValueModel, ms, pt.value, conversionRate);
        });
    }, [isDivFairValueActive, divFairValueModel, data, conversionRate]);

    // Calculate true Min/Max for the current range (uses candle low/high when provided by Yahoo so 3M/6M/1J match 1M intraday extremes)
    const lowPrices = data.map(d => (typeof d.low === 'number' && Number.isFinite(d.low) && d.low > 0) ? Math.min(d.value, d.low) : d.value);
    const highPrices = data.map(d => (typeof d.high === 'number' && Number.isFinite(d.high) && d.high > 0) ? Math.max(d.value, d.high) : d.value);
    const minPrice = lowPrices.length > 0 ? Math.min(...lowPrices) : 0;
    const maxPrice = highPrices.length > 0 ? Math.max(...highPrices) : 0;

    // Calculate Domain
    let calcMin = minPrice;
    let calcMax = maxPrice;

    // Expand domain cleanly for the current Dividend Fair Value & normal curve range,
    // without letting extreme historical windfall spikes (e.g. Petrobras 2022) crush the actual stock price chart
    if (isDivFairValueActive && divFairValuePoints && maxPrice > 0) {
        const currentDivFvDisplay = (divFairValueModel?.currentFairValue || 0) * conversionRate;
        const capMax = Math.max(maxPrice * 1.45, currentDivFvDisplay * 1.35);
        const capMin = Math.max(0, Math.min(minPrice, currentDivFvDisplay > 0 ? currentDivFvDisplay * 0.72 : minPrice) * 0.85);
        for (const p of divFairValuePoints) {
            if (p.divFairValue && p.divFairValue > 0) {
                if (p.divFairValue >= capMin) {
                    calcMin = Math.min(calcMin, p.divFairValue);
                }
                if (p.divFairValue <= capMax) {
                    calcMax = Math.max(calcMax, p.divFairValue);
                } else {
                    calcMax = Math.max(calcMax, capMax);
                }
            }
            if (showDivFairValueBand) {
                if (p.divFairValueLow && p.divFairValueLow > 0 && p.divFairValueLow >= capMin) {
                    calcMin = Math.min(calcMin, p.divFairValueLow);
                }
                if (p.divFairValueHigh && p.divFairValueHigh > 0 && p.divFairValueHigh <= capMax) {
                    calcMax = Math.max(calcMax, p.divFairValueHigh);
                }
            }
        }
        // Always include the current right-edge Fair Value & optional ±25 % endpoints cleanly
        if (currentDivFvDisplay > 0) {
            calcMin = Math.min(calcMin, showDivFairValueBand ? currentDivFvDisplay * 0.75 : currentDivFvDisplay);
            calcMax = Math.max(calcMax, showDivFairValueBand ? currentDivFvDisplay * 1.25 : currentDivFvDisplay);
        }
    }

    // Smart Scaling for 'Seit Kauf':
    // Only expand to show purchasePrice if it doesn't compress the data too much.
    // If the data range becomes < 15% of the total range (due to a far-away purchase price),
    // we prioritize showing the curve details over the purchase line.
    if (selectedRange === 'BUY' && effectivePurchasePrice && effectivePurchasePrice > 0) {
        const potentialMin = Math.min(calcMin, effectivePurchasePrice);
        const potentialMax = Math.max(calcMax, effectivePurchasePrice);

        const dataRange = calcMax - calcMin;
        const potentialRange = potentialMax - potentialMin;

        if (dataRange === 0 || (dataRange / potentialRange) > 0.15) {
            calcMin = potentialMin;
            calcMax = potentialMax;
        }
    }

    // Im 1D-Tagesverlauf den Vortags-Schlusskurs automatisch in die Y-Achse einbeziehen,
    // damit Eröffnungs-Gaps (z. B. tiefere Eröffnung + Intraday-Erholung bei rotem Minus zum Vortag)
    // sofort optisch klar sichtbar sind. Schutz gegen extreme Datenfehler (> 30 % Abstand).
    if (selectedRange === '1D' && !compareTarget && effectivePreviousClose && effectivePreviousClose > 0 && maxPrice > 0) {
        const midPrice = (minPrice + maxPrice) / 2;
        const relDiff = midPrice > 0 ? Math.abs(effectivePreviousClose - midPrice) / midPrice : 0;
        if (relDiff <= 0.3) {
            calcMin = Math.min(calcMin, effectivePreviousClose);
            calcMax = Math.max(calcMax, effectivePreviousClose);
        }
    }

    // Smart Domain Expansion for Strategy Lines (Ø Kauf, Kauflimit, Fairer Wert, Modell-Kaufpreis):
    // On 1D (Tagesverlauf) and 1W (Wochenverlauf), keep the Y-axis tightly zoomed to the actual price range so short-term movements are clearly visible (like Yahoo Finance 1T / 5T).
    // On longer timeframes (1M+), expand domain to accommodate active strategy lines so they remain visible.
    if (selectedRange !== '1D' && selectedRange !== '1W') {
        if (!isDivFairValueActive && effectiveZone1Price && effectiveZone1Price > 0) {
            calcMin = Math.min(calcMin, effectiveZone1Price);
            calcMax = Math.max(calcMax, effectiveZone1Price);
        }
        if (!isDivFairValueActive && effectiveBuyLimit && effectiveBuyLimit > 0) {
            calcMin = Math.min(calcMin, effectiveBuyLimit);
            calcMax = Math.max(calcMax, effectiveBuyLimit);
        }
        for (const alert of effectivePriceAlerts) {
            if (alert.effectivePrice > 0) {
                calcMin = Math.min(calcMin, alert.effectivePrice);
                calcMax = Math.max(calcMax, alert.effectivePrice);
            }
        }
        if (!isDivFairValueActive && effectiveModelBuyPrice && effectiveModelBuyPrice > 0) {
            calcMin = Math.min(calcMin, effectiveModelBuyPrice);
            calcMax = Math.max(calcMax, effectiveModelBuyPrice);
        }
        if (effectiveFairValue && effectiveFairValue > 0) {
            calcMin = Math.min(calcMin, effectiveFairValue);
            calcMax = Math.max(calcMax, effectiveFairValue);
        }
        if (effectivePurchasePrice && effectivePurchasePrice > 0) {
            // Expand for purchase price if it's within a reasonable distance (so it doesn't compress charts too much)
            const activeSpan = calcMax - calcMin;
            if (activeSpan > 0) {
                if (effectivePurchasePrice >= calcMin - activeSpan * 0.8 && effectivePurchasePrice <= calcMax + activeSpan * 0.8) {
                    calcMin = Math.min(calcMin, effectivePurchasePrice);
                    calcMax = Math.max(calcMax, effectivePurchasePrice);
                }
            } else {
                calcMin = Math.min(calcMin, effectivePurchasePrice);
                calcMax = Math.max(calcMax, effectivePurchasePrice);
            }
        }
    }

    const range = calcMax - calcMin;
    const topPadding = range === 0 ? calcMax * 0.045 : range * 0.045;
    const bottomPadding = range === 0 ? calcMax * 0.04 : range * 0.04;
    const rawDomainMin = Math.max(0, calcMin - bottomPadding);
    const rawDomainMax = calcMax + topPadding;

    // Generate clean, round "nice" ticks strictly inside the tight [rawDomainMin, rawDomainMax] domain
    // so the chart uses the full vertical height without jumping 50+ points above Fibo 0.0% Hoch.
    const yAxisInfo = useMemo(() => {
        if (rawDomainMax <= rawDomainMin || isNaN(rawDomainMin) || isNaN(rawDomainMax)) {
            return {
                ticks: undefined,
                domain: [rawDomainMin, rawDomainMax] as [number, number],
                step: 1,
            };
        }
        const span = rawDomainMax - rawDomainMin;
        const rawStep = span / 5.5;
        const power = Math.pow(10, Math.floor(Math.log10(rawStep)));
        const fraction = rawStep / power;

        let step: number;
        if (power < 1) {
            if (fraction < 1.35) step = 1 * power;
            else if (fraction < 2.2) step = 2 * power;
            else if (fraction < 3.6) step = 2.5 * power;
            else if (fraction < 7.2) step = 5 * power;
            else step = 10 * power;
        } else {
            if (fraction < 1.35) step = 1 * power;
            else if (fraction < 2.2) step = 2 * power;
            else if (fraction < 3.6 && power >= 10) step = 2.5 * power;
            else if (fraction < 7.2) step = 5 * power;
            else step = 10 * power;
            step = Math.round(step);
        }

        const buildTicksInside = (s: number) => {
            const first = Math.ceil((rawDomainMin - s * 1e-6) / s) * s;
            const last = Math.floor((rawDomainMax + s * 1e-6) / s) * s;
            const arr: number[] = [];
            for (let t = first; t <= last + s * 0.001; t += s) {
                arr.push(Number(t.toFixed(4)));
            }
            return arr;
        };

        let ticks = buildTicksInside(step);

        if (ticks.length > 7) {
            step = step * 2;
            ticks = buildTicksInside(step);
        } else if (ticks.length < 3 && step > 0.001) {
            const halfStep = power >= 1 && step % 2 !== 0 ? step : step / 2;
            if (halfStep !== step) {
                step = halfStep;
                ticks = buildTicksInside(step);
            }
        }

        return {
            ticks: ticks.length >= 2 ? ticks : undefined,
            domain: [rawDomainMin, rawDomainMax] as [number, number],
            step,
        };
    }, [rawDomainMin, rawDomainMax]);

    const domainMin = yAxisInfo.domain[0];
    const domainMax = yAxisInfo.domain[1];

    // Zone-1-Linie nur dann in die Label-Abstände einrechnen, wenn sie auch gezeichnet wird
    const zone1Shown = (effectiveZone1Price && effectiveZone1Price >= domainMin && effectiveZone1Price <= domainMax
        && (!effectiveBuyLimit || Math.abs(effectiveZone1Price - effectiveBuyLimit) > 0.05))
        ? effectiveZone1Price
        : undefined;

    // SMA calculation logic
    const sma200Data = useMemo(() => {
        // Do not display 200-day line on intraday or short ranges (1D, 1W, 1M)
        // 3M, 6M, 1Y, 3Y, 5Y and BUY display the accurate 200-day moving average
        if (['1D', '1W', '1M'].includes(selectedRange)) return null;

        if (!data || data.length === 0) return null;

        // 1. If data already has precomputed 200-day moving average from yahoo-finance service, use it!
        const hasPrecomputed = data.some(d => d.sma200 !== undefined && d.sma200 !== null);
        if (hasPrecomputed) {
            // Find the first valid calculated SMA value to backfill any leading nulls
            // so the line starts at Day 1 (index 0) and spans 100% of the visible chart (all 365 days / 3 years / 5 years)
            const firstValidSma = data.find(d => typeof d.sma200 === 'number' && !isNaN(d.sma200))?.sma200 ?? null;
            return data.map(d => ({
                date: d.date,
                value: (d.sma200 !== undefined && d.sma200 !== null) ? d.sma200 : firstValidSma
            }));
        }

        // 2. Fallback for mock/demo data:
        // For weekly data (5Y, BUY), 200 trading days is 40 weeks (40 * 5 = 200):
        const windowSize = (selectedRange === '5Y' || selectedRange === 'BUY') ? 40 : 200;

        // Compute rolling SMA, backfilling initial points so the line spans across the ENTIRE chart from day 1
        const smaPoints: { date: string; value: number | null }[] = [];
        let firstCalculatedSma: number | null = null;
        if (data.length >= windowSize) {
            const initialSlice = data.slice(0, windowSize);
            firstCalculatedSma = initialSlice.reduce((acc, curr) => acc + curr.value, 0) / windowSize;
        } else {
            firstCalculatedSma = data.reduce((acc, curr) => acc + curr.value, 0) / data.length;
        }

        for (let i = 0; i < data.length; i++) {
            if (i >= windowSize - 1) {
                const slice = data.slice(i - windowSize + 1, i + 1);
                const sum = slice.reduce((acc, curr) => acc + curr.value, 0);
                smaPoints.push({ date: data[i].date, value: sum / windowSize });
            } else {
                smaPoints.push({ date: data[i].date, value: firstCalculatedSma });
            }
        }
        return smaPoints;
    }, [data, selectedRange]);

    // GD 50: Durchschnitt der letzten 50 Handelstage (bei Wochenkerzen 10 Wochen).
    // Nutzt bevorzugt die vorab aus der erweiterten Historie berechneten sma50-Werte (damit GD 50 auch in 3M/6M/1J durchgängig läuft).
    // Fallback: tagesbasierte Berechnung aus den vorhandenen Punkten (z. B. Demo-/Mock-Daten).
    const sma50Map = useMemo(() => {
        if (['1D', '1W', '1M'].includes(selectedRange)) return null;
        if (!data || data.length === 0) return null;

        const hasPrecomputed = data.some(d => d.sma50 !== undefined && d.sma50 !== null);
        if (hasPrecomputed) {
            const map = new Map<string, number>();
            data.forEach(d => {
                if (typeof d.sma50 === 'number' && !isNaN(d.sma50)) {
                    map.set(d.date, d.sma50);
                }
            });
            return map;
        }

        const dayKey = (iso: string) => String(iso).slice(0, 10);
        const dayLast = new Map<string, number>();
        data.forEach(d => {
            if (typeof d.value === 'number' && !isNaN(d.value)) dayLast.set(dayKey(d.date), d.value);
        });
        const days = Array.from(dayLast.keys()).sort();
        if (days.length < 2) return null;

        const gaps: number[] = [];
        for (let i = 1; i < days.length; i++) {
            gaps.push((new Date(days[i]).getTime() - new Date(days[i - 1]).getTime()) / 86400000);
        }
        gaps.sort((a, b) => a - b);
        const medianGap = gaps[Math.floor(gaps.length / 2)] || 1;
        const windowSize = medianGap >= 5 ? 10 : 50;
        if (days.length < windowSize) return null;

        const avgByDay = new Map<string, number>();
        let sum = 0;
        for (let i = 0; i < days.length; i++) {
            sum += dayLast.get(days[i])!;
            if (i >= windowSize) sum -= dayLast.get(days[i - windowSize])!;
            if (i >= windowSize - 1) avgByDay.set(days[i], sum / windowSize);
        }

        const map = new Map<string, number>();
        data.forEach(d => {
            const v = avgByDay.get(dayKey(d.date));
            if (v !== undefined) map.set(d.date, v);
        });
        return map;
    }, [data, selectedRange]);

    // Filter display data based on selectedRange (Client-Side Slicing)
    const displayData = useMemo(() => {
        const smaMap = sma200Data ? new Map(sma200Data.map(s => [s.date, s.value])) : null;
        return data.map((p, idx) => {
            const dfv = divFairValuePoints?.[idx];
            return {
                ...p,
                sma200: smaMap && smaMap.has(p.date) ? (smaMap.get(p.date) ?? null) : (p.sma200 ?? null),
                sma50: sma50Map && sma50Map.has(p.date) ? (sma50Map.get(p.date) ?? null) : (p.sma50 ?? null),
                divFairValue: dfv?.divFairValue ?? null,
                divFairValueLow: dfv?.divFairValueLow ?? null,
                divFairValueHigh: dfv?.divFairValueHigh ?? null,
                divYieldPct: dfv?.divYieldPct ?? null,
                divGapPct: dfv?.divGapPct ?? null,
                annualDiv: dfv?.annualDiv ?? null
            };
        });
    }, [data, sma200Data, sma50Map, divFairValuePoints]);

    const hasPre = useMemo(() => (displayData || []).some(p => p.session === 'pre'), [displayData]);
    const hasPost = useMemo(() => (displayData || []).some(p => p.session === 'post'), [displayData]);
    const hasPrePostData = hasPre || hasPost;

    const effectiveExtendedHours = useMemo(() => {
        if (selectedRange !== '1D' && selectedRange !== '1W') return null;

        const propPrice = (extendedHours && extendedHours.price && extendedHours.price > 0)
            ? extendedHours.price * conversionRate
            : undefined;
        const propDiff = (propPrice && effectiveCurrentPrice > 0)
            ? (propPrice - effectiveCurrentPrice)
            : undefined;

        // 1. If 1D range and chart data contains pre or post session points
        if (displayData && displayData.length > 0) {
            const lastPoint = displayData[displayData.length - 1];
            if (lastPoint && (lastPoint.session === 'post' || lastPoint.session === 'pre')) {
                const isPre = lastPoint.session === 'pre';
                const price = lastPoint.value; // already converted by conversionRate
                const lastReg = [...displayData].reverse().find(p => !p.session || p.session === 'regular') || displayData[0];
                const base = (effectiveCurrentPrice > 0 ? effectiveCurrentPrice : lastReg?.value) || 1;
                const diff = price - base;
                const pct = base > 0 ? (diff / base) * 100 : 0;
                const d = new Date(lastPoint.date);
                const timeText = !isNaN(d.getTime()) ? d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' }) : '';
                return {
                    isPre,
                    label: isPre ? 'US Vorbörse' : 'US Nachbörse',
                    price,
                    pct,
                    diff,
                    timeText: extendedHours?.timeText || timeText
                };
            }
        }

        // 2. Fallback to prop if available (even before chart points load or when showPrePost is false)
        if (extendedHours && propPrice && propPrice > 0) {
            const base = (effectiveCurrentPrice > 0 ? effectiveCurrentPrice : 0) || 1;
            const diff = propDiff !== undefined ? propDiff : (propPrice - base);
            const pct = (extendedHours.pct !== undefined && extendedHours.pct !== null) ? extendedHours.pct : (base > 0 ? (diff / base) * 100 : 0);
            return {
                isPre: extendedHours.isPre,
                label: extendedHours.label || (extendedHours.isPre ? 'US Vorbörse' : 'US Nachbörse'),
                price: propPrice,
                pct,
                diff,
                timeText: extendedHours.timeText
            };
        }

        return null;
    }, [extendedHours, displayData, selectedRange, conversionRate, effectiveCurrentPrice]);

    // Einheitliche Pixel-Kollisionslösung für ALLE rechtsseitigen Linien-Labels (Ø Kauf, Limite, Fairer Wert, Zone 1, Verkaufslimit & alle Kursalarme):
    // Standard: Text knapp ÜBER der eigenen Linie (-5 px). Liegen Linien eng zusammen, weicht der tiefere Text
    // sauber UNTER seine Linie (+13 px) bzw. mit garantiertem Mindestabstand (16 px) aus – niemals überschrieben.
    const rightLabelYOffsets = useMemo(() => {
        const offsets = new Map<string, number>();
        const chartSpan = domainMax - domainMin;
        if (chartSpan <= 0) return offsets;

        const entries: Array<{ id: string; price: number }> = [];
        const pushIfVisible = (id: string, price?: number | null) => {
            if (typeof price === 'number' && Number.isFinite(price) && price > 0 && price >= domainMin && price <= domainMax) {
                entries.push({ id, price });
            }
        };

        pushIfVisible('purchase', effectivePurchasePrice);
        if (!isDivFairValueActive) {
            pushIfVisible('buyLimit', effectiveBuyLimit);
        }
        if (!isDivFairValueActive && effectiveModelBuyPrice && (!effectiveBuyLimit || Math.abs(effectiveModelBuyPrice - effectiveBuyLimit) > 0.05)) {
            pushIfVisible('modelBuy', effectiveModelBuyPrice);
        }
        if (!isDivFairValueActive) {
            pushIfVisible('zone1', zone1Shown);
        } else {
            const lastDivEntry = [...displayData].reverse().find(p => typeof p.divFairValue === 'number' && p.divFairValue > 0);
            if (lastDivEntry) {
                pushIfVisible('divFv', lastDivEntry.divFairValue);
                if (showDivFairValueBand) {
                    pushIfVisible('divFvHigh', lastDivEntry.divFairValueHigh);
                    pushIfVisible('divFvLow', lastDivEntry.divFairValueLow);
                }
            }
        }
        pushIfVisible('fairValue', effectiveFairValue);
        const lastLivePoint = displayData.length > 0 ? displayData[displayData.length - 1] : undefined;
        const lastLivePrice = lastLivePoint?.value;
        const isExtendedDup = Boolean(
            (selectedRange === '1D' || selectedRange === '1W') &&
            showPrePost &&
            effectiveExtendedHours?.price &&
            typeof lastLivePrice === 'number' &&
            Math.abs(effectiveExtendedHours.price - lastLivePrice) < 0.015
        );
        if (!compareTarget && !isExtendedDup && typeof lastLivePrice === 'number' && lastLivePrice > 0) {
            pushIfVisible('livePrice', lastLivePrice);
        }
        if (selectedRange === '1D' && !compareTarget && effectivePreviousClose && effectivePreviousClose > 0) {
            pushIfVisible('prevClose', effectivePreviousClose);
        }
        pushIfVisible('sellLimit', effectiveSellLimit);
        for (const alert of effectivePriceAlerts) {
            pushIfVisible(`alert:${alert.id}`, alert.effectivePrice);
        }

        if (entries.length === 0) return offsets;

        // Von oben (höchster Preis = kleinstes Pixel-Y) nach unten sortieren
        entries.sort((a, b) => b.price - a.price);

        const topPad = 14;
        const bottomPad = 30;
        const usableH = Math.max(120, chartBoxHeight - topPad - bottomPad);
        const minGap = 16;

        const placed = entries.map((e) => {
            const lineY = topPad + ((domainMax - e.price) / chartSpan) * usableH;
            return { id: e.id, lineY, y: lineY - 5 };
        });

        // Pass 1 (oben -> unten): Kollisionen auflösen; wenn ein Text auf der eigenen Linie landen würde, sauber DARUNTER (+13 px) springen
        for (let i = 1; i < placed.length; i++) {
            const prev = placed[i - 1];
            const curr = placed[i];
            if (curr.y < prev.y + minGap) {
                let nextY = prev.y + minGap;
                // Vermeiden, dass die eigene horizontale Linie mitten durch den Text schneidet
                if (nextY > curr.lineY - 2 && nextY < curr.lineY + 11) {
                    nextY = curr.lineY + 13;
                }
                curr.y = nextY;
            }
        }

        // Pass 2 (unterer Rand): Falls der unterste Text über den Chartboden hinausgeht, Block sanft nach oben schieben
        const maxAllowedY = topPad + usableH - 4;
        if (placed[placed.length - 1].y > maxAllowedY) {
            placed[placed.length - 1].y = maxAllowedY;
            for (let i = placed.length - 2; i >= 0; i--) {
                if (placed[i].y > placed[i + 1].y - minGap) {
                    placed[i].y = placed[i + 1].y - minGap;
                }
            }
        }

        for (const item of placed) {
            offsets.set(item.id, Math.round(item.y - item.lineY));
        }
        return offsets;
    }, [
        domainMin,
        domainMax,
        chartBoxHeight,
        effectivePurchasePrice,
        effectiveBuyLimit,
        effectiveModelBuyPrice,
        zone1Shown,
        effectiveFairValue,
        selectedRange,
        effectivePreviousClose,
        showPrePost,
        effectiveExtendedHours,
        effectiveSellLimit,
        effectivePriceAlerts,
        isDivFairValueActive,
        showDivFairValueBand,
        displayData,
        compareTarget
    ]);

    const totalDurationDays = useMemo(() => {
        if (!displayData || displayData.length < 2) return 0;
        const start = new Date(displayData[0].date).getTime();
        const end = new Date(displayData[displayData.length - 1].date).getTime();
        return Math.max(0, (end - start) / (1000 * 60 * 60 * 24));
    }, [displayData]);

    // Fetch historical series for active comparison symbol whenever symbol / timeframe / pre-post changes
    const compareFetchRange = useMemo<TimeRange>(() => {
        if (selectedRange !== 'BUY') return selectedRange;
        if (totalDurationDays > 1100) return '5Y';
        if (totalDurationDays > 365) return '3Y';
        if (totalDurationDays > 180) return '1Y';
        if (totalDurationDays > 90) return '6M';
        return '3M';
    }, [selectedRange, totalDurationDays]);

    useEffect(() => {
        if (!compareTarget) {
            setCompareHistory(null);
            setIsCompareLoading(false);
            setCompareError(null);
            return;
        }

        let cancelled = false;
        setIsCompareLoading(true);
        setCompareError(null);

        // Only request US pre/post-market hours when the comparison symbol itself is a US stock/ETF (incl. PBR-A / BRK-B, never .L / .SW / .T!)
        const isCompareUsEquity = isUsEquitySymbol(compareTarget.symbol);
        const isPrimaryNonUs = !isUsEquitySymbol(stockSymbol);
        const shouldIncludePrePost = selectedRange === '1D' && isCompareUsEquity && (showPrePost || isPrimaryNonUs);

        fetchStockHistory(compareTarget.symbol, compareFetchRange, undefined, {
            includePrePost: shouldIncludePrePost,
        })
            .then((res) => {
                if (cancelled) return;
                if (res.data && res.data.length > 0) {
                    setCompareHistory(res.data);
                    if (res.currency) setCompareCurrency(res.currency);
                    setCompareError(null);
                } else {
                    setCompareHistory(null);
                    setCompareError(res.error || 'Keine Kursdaten für diesen Zeitraum');
                }
            })
            .catch(() => {
                if (cancelled) return;
                setCompareHistory(null);
                setCompareError('Vergleichsdaten konnten nicht geladen werden');
            })
            .finally(() => {
                if (!cancelled) setIsCompareLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [compareTarget, compareFetchRange, selectedRange, showPrePost]);

    const normCurrencyCode = (c?: string | null): string => {
        const raw = String(c || '').trim();
        if (!raw) return '';
        if (raw === 'GBp' || raw === 'GBX') return 'GBP';
        if (raw === 'ILA') return 'ILS';
        return raw.toUpperCase();
    };
    const primaryCurNorm = normCurrencyCode(currency);
    const compareCurNorm = normCurrencyCode(compareCurrency || compareTarget?.currency);
    const hasDifferentCompareCurrencies = Boolean(
        compareTarget && primaryCurNorm && compareCurNorm && primaryCurNorm !== compareCurNorm
    );

    // Fetch historical FX rates to CHF whenever comparing two assets in different currencies
    useEffect(() => {
        if (!compareTarget || !hasDifferentCompareCurrencies || !normalizeCompareToCHF) {
            setPrimaryFxHistory(null);
            setCompareFxHistory(null);
            setIsCompareFxLoading(false);
            return;
        }

        let cancelled = false;
        setIsCompareFxLoading(true);

        const fetchFxPair = (cur: string): Promise<ChartDataPoint[] | null> => {
            if (!cur || cur === 'CHF') return Promise.resolve(null);
            return fetchStockHistory(`${cur}CHF=X`, compareFetchRange)
                .then((res) => (res.data && res.data.length > 0 ? res.data : null))
                .catch(() => null);
        };

        Promise.all([
            fetchFxPair(primaryCurNorm),
            fetchFxPair(compareCurNorm),
        ])
            .then(([pFx, cFx]) => {
                if (cancelled) return;
                setPrimaryFxHistory(pFx);
                setCompareFxHistory(cFx);
            })
            .finally(() => {
                if (!cancelled) setIsCompareFxLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [compareTarget, hasDifferentCompareCurrencies, normalizeCompareToCHF, primaryCurNorm, compareCurNorm, compareFetchRange]);

    // Align comparison series with primary series and normalize both to 0.00% at visible chart start
    const compareOverlay = useMemo(() => {
        const buildInactive = () => ({
            isActive: false,
            chartData: displayData.map(p => ({
                ...p,
                plotValue: p.value as number | null,
                comparePlotValue: null as number | null,
                compareRawValue: null as number | null,
                compareSession: undefined as 'pre' | 'regular' | 'post' | undefined,
                compareDate: null as string | null,
            })),
            yAxis: yAxisInfo,
            summary: null as null | {
                primaryLastPct: number;
                compareLastPct: number;
                compareLastRaw: number;
                spreadPct: number;
                primaryLastPoint: { date: string; plotValue: number } | null;
                lastComparePoint: { date: string; comparePlotValue: number } | null;
                primaryCloseDate: string | null;
                comparePostStartDate: string | null;
                usedSessionFallback: boolean;
                hasPre10_1530Overlap: boolean;
                hasUs1530Overlap: boolean;
                activeTimeMode: 'sync' | 'pre10_1530' | 'us1530' | 'session';
                isFxNormalized: boolean;
                primaryFxShiftPct: number | null;
                compareFxShiftPct: number | null;
            },
        });

        if (!compareTarget || !compareHistory || compareHistory.length === 0 || displayData.length === 0) {
            return buildInactive();
        }

        const allSortedCmp = compareHistory
            .map(p => ({
                date: p.date,
                ms: new Date(p.date).getTime(),
                dayKey: new Date(p.date).toISOString().slice(0, 10),
                value: p.value,
                session: p.session,
            }))
            .filter(p => !isNaN(p.ms) && Number.isFinite(p.value) && p.value > 0)
            .sort((a, b) => a.ms - b.ms);

        if (allSortedCmp.length === 0) {
            return buildInactive();
        }

        // Check whether both 1D series overlap in:
        // 1) US Pre-Market window (10:00–15:30 CET while Europe is live)
        // 2) Wall Street live window (from 15:30 CET onward)
        let hasPre10_1530Overlap = false;
        let pre10StartMs = 0;
        let pre1530EndMs = 0;
        let hasUs1530Overlap = false;
        let us1530CutoffMs = 0;
        if (selectedRange === '1D' && displayData.length > 0) {
            const firstDate = new Date(displayData[0].date);
            if (!isNaN(firstDate.getTime())) {
                const y = firstDate.getFullYear();
                const m = firstDate.getMonth();
                const d = firstDate.getDate();
                pre10StartMs = new Date(y, m, d, 9, 58, 0, 0).getTime();
                pre1530EndMs = new Date(y, m, d, 15, 32, 0, 0).getTime();
                us1530CutoffMs = new Date(y, m, d, 15, 25, 0, 0).getTime();

                const primaryPre = displayData.filter(p => {
                    const t = new Date(p.date).getTime();
                    return t >= pre10StartMs && t <= pre1530EndMs;
                });
                const cmpPre = allSortedCmp.filter(p => p.ms >= pre10StartMs && p.ms <= pre1530EndMs);
                hasPre10_1530Overlap = primaryPre.length >= 2 && cmpPre.length >= 2;

                const primaryAfter = displayData.filter(p => new Date(p.date).getTime() >= us1530CutoffMs);
                const cmpAfter = allSortedCmp.filter(p => p.ms >= us1530CutoffMs);
                hasUs1530Overlap = primaryAfter.length >= 2 && cmpAfter.length >= 2;
            }
        }

        const effectiveMode: 'sync' | 'pre10_1530' | 'us1530' | 'session' =
            selectedRange !== '1D'
                ? 'sync'
                : compareTimeMode === 'pre10_1530' && !hasPre10_1530Overlap
                    ? 'sync'
                    : compareTimeMode === 'us1530' && !hasUs1530Overlap
                        ? 'sync'
                        : compareTimeMode;

        // Slice working datasets depending on 1D compareTimeMode
        let workingPrimary = displayData;
        let sortedCmp = allSortedCmp;

        if (selectedRange === '1D' && effectiveMode === 'pre10_1530' && pre10StartMs > 0) {
            workingPrimary = displayData.filter(p => {
                const t = new Date(p.date).getTime();
                return t >= pre10StartMs && t <= pre1530EndMs;
            });
            sortedCmp = allSortedCmp.filter(p => p.ms >= pre10StartMs && p.ms <= pre1530EndMs);
        } else if (selectedRange === '1D' && effectiveMode === 'us1530' && us1530CutoffMs > 0) {
            workingPrimary = displayData.filter(p => new Date(p.date).getTime() >= us1530CutoffMs);
            sortedCmp = allSortedCmp.filter(p => p.ms >= us1530CutoffMs);
        } else if (selectedRange === '1D' && effectiveMode === 'session') {
            // Unsynced session overlay: strip pre/post hours so both regular market opens align at 0% on the left!
            const regPrimary = displayData.filter(p => !p.session || p.session === 'regular');
            if (regPrimary.length >= 2) workingPrimary = regPrimary;
            const regCmp = allSortedCmp.filter(p => !p.session || p.session === 'regular');
            if (regCmp.length >= 2) sortedCmp = regCmp;
        }

        if (workingPrimary.length === 0 || sortedCmp.length === 0) {
            return buildInactive();
        }

        const primaryBase = workingPrimary.find(p => Number.isFinite(p.value) && p.value > 0)?.value ?? 0;
        if (primaryBase <= 0) {
            return buildInactive();
        }

        const isIntraday = selectedRange === '1D' || selectedRange === '1W';
        let matchedRaw: (number | null)[] = new Array(workingPrimary.length).fill(null);
        const matchedSession: ('pre' | 'regular' | 'post' | undefined)[] = new Array(workingPrimary.length).fill(undefined);
        const matchedDate: (string | null)[] = new Array(workingPrimary.length).fill(null);
        let usedSessionFallback = false;

        if (selectedRange === '1D' && effectiveMode === 'session') {
            // Explicit unsynced mode: align both regular sessions from open (0%) to close
            usedSessionFallback = true;
            const n = workingPrimary.length;
            const m = sortedCmp.length;
            matchedRaw = workingPrimary.map((_, idx) => {
                const cmpIdx = n <= 1 ? m - 1 : Math.round((idx / (n - 1)) * (m - 1));
                const picked = sortedCmp[Math.min(m - 1, Math.max(0, cmpIdx))];
                matchedSession[idx] = picked.session;
                matchedDate[idx] = picked.date;
                return picked.value;
            });
        } else if (isIntraday) {
            const maxGapMs = selectedRange === '1D' ? 95 * 60 * 1000 : 12 * 60 * 60 * 1000;
            const forwardToleranceMs = 3 * 60 * 1000;
            const firstCmpMs = sortedCmp[0].ms;
            const lastCmpMs = sortedCmp[sortedCmp.length - 1].ms;
            const endCarryMs = selectedRange === '1D' ? 6 * 60 * 1000 : 30 * 60 * 1000;
            let j = 0;

            for (let i = 0; i < workingPrimary.length; i++) {
                const t = new Date(workingPrimary[i].date).getTime();
                if (isNaN(t)) continue;
                // Stop cleanly before comparison open or after comparison market close (no flat horizontal tail after 17:30!)
                if (t < firstCmpMs - endCarryMs || t > lastCmpMs + endCarryMs) continue;
                while (j + 1 < sortedCmp.length && sortedCmp[j + 1].ms <= t + forwardToleranceMs) {
                    j++;
                }
                // Pick the closer of j and j+1 when within tolerance
                let bestIdx = j;
                if (j + 1 < sortedCmp.length && Math.abs(sortedCmp[j + 1].ms - t) < Math.abs(sortedCmp[j].ms - t) && Math.abs(sortedCmp[j + 1].ms - t) <= forwardToleranceMs) {
                    bestIdx = j + 1;
                }
                const diff = Math.abs(sortedCmp[bestIdx].ms - t);
                if (diff <= maxGapMs) {
                    matchedRaw[i] = sortedCmp[bestIdx].value;
                    matchedSession[i] = sortedCmp[bestIdx].session;
                    matchedDate[i] = sortedCmp[bestIdx].date;
                }
            }

            const matchedCount = matchedRaw.filter(v => v !== null).length;
            // Fallback for 1D cross-timezone comparisons (e.g. Tokyo 01:00–07:30 vs US 15:30–22:00):
            // align by relative session progress so both curves remain directly comparable
            if (selectedRange === '1D' && matchedCount < 2 && sortedCmp.length >= 2) {
                usedSessionFallback = true;
                const n = workingPrimary.length;
                const m = sortedCmp.length;
                matchedRaw = workingPrimary.map((_, idx) => {
                    const cmpIdx = n <= 1 ? m - 1 : Math.round((idx / (n - 1)) * (m - 1));
                    const picked = sortedCmp[Math.min(m - 1, Math.max(0, cmpIdx))];
                    matchedSession[idx] = picked.session;
                    matchedDate[idx] = picked.date;
                    return picked.value;
                });
            }
        } else {
            // Daily / weekly alignment by YYYY-MM-DD with holiday carry-forward
            let j = 0;
            const firstPrimaryMs = new Date(workingPrimary[0].date).getTime();
            for (let i = 0; i < workingPrimary.length; i++) {
                const d = new Date(workingPrimary[i].date);
                const t = d.getTime();
                if (isNaN(t)) continue;
                const pKey = d.toISOString().slice(0, 10);
                while (j + 1 < sortedCmp.length && sortedCmp[j + 1].dayKey <= pKey) {
                    j++;
                }
                if (sortedCmp[j].dayKey <= pKey) {
                    matchedRaw[i] = sortedCmp[j].value;
                    matchedDate[i] = sortedCmp[j].date;
                } else if (i === 0 && Math.abs(sortedCmp[0].ms - firstPrimaryMs) <= 5 * 86400000) {
                    matchedRaw[i] = sortedCmp[0].value;
                    matchedDate[i] = sortedCmp[0].date;
                }
            }
        }

        const compareBaseRaw = matchedRaw.find((v): v is number => v !== null && v > 0) ?? 0;
        const validMatches = matchedRaw.filter(v => v !== null).length;

        if (compareBaseRaw <= 0 || validMatches < 2) {
            return buildInactive();
        }

        // Build historical FX lookup (currency -> CHF) when comparing assets in different currencies
        const buildFxLookup = (fxPoints: ChartDataPoint[] | null) => {
            if (!fxPoints || fxPoints.length === 0) return null;
            const sorted = fxPoints
                .map((pt) => {
                    const ms = new Date(pt.date).getTime();
                    return {
                        ms,
                        dayKey: !isNaN(ms) ? new Date(ms).toISOString().slice(0, 10) : '',
                        value: pt.value,
                    };
                })
                .filter((pt) => !isNaN(pt.ms) && Number.isFinite(pt.value) && pt.value > 0)
                .sort((a, b) => a.ms - b.ms);
            if (sorted.length === 0) return null;

            return (ms: number, dayKey: string): number => {
                if (isIntraday) {
                    let lo = 0;
                    let hi = sorted.length - 1;
                    while (lo < hi) {
                        const mid = (lo + hi + 1) >> 1;
                        if (sorted[mid].ms <= ms) lo = mid;
                        else hi = mid - 1;
                    }
                    return sorted[lo].value;
                }
                let lo = 0;
                let hi = sorted.length - 1;
                while (lo < hi) {
                    const mid = (lo + hi + 1) >> 1;
                    if (sorted[mid].dayKey <= dayKey) lo = mid;
                    else hi = mid - 1;
                }
                return sorted[lo].value;
            };
        };

        const needPrimaryFx = primaryCurNorm !== '' && primaryCurNorm !== 'CHF';
        const needCompareFx = compareCurNorm !== '' && compareCurNorm !== 'CHF';
        const primaryFxLookup = (hasDifferentCompareCurrencies && normalizeCompareToCHF && needPrimaryFx)
            ? buildFxLookup(primaryFxHistory)
            : null;
        const compareFxLookup = (hasDifferentCompareCurrencies && normalizeCompareToCHF && needCompareFx)
            ? buildFxLookup(compareFxHistory)
            : null;
        const isFxNormalized = Boolean(
            hasDifferentCompareCurrencies &&
            normalizeCompareToCHF &&
            (!needPrimaryFx || primaryFxLookup !== null) &&
            (!needCompareFx || compareFxLookup !== null)
        );

        const getPrimaryFx = (dateStr: string): number => {
            if (!isFxNormalized || !primaryFxLookup) return 1;
            const ms = new Date(dateStr).getTime();
            if (isNaN(ms)) return 1;
            return primaryFxLookup(ms, new Date(ms).toISOString().slice(0, 10));
        };
        const getCompareFx = (dateStr: string | null | undefined, fallbackDateStr: string): number => {
            if (!isFxNormalized || !compareFxLookup) return 1;
            const src = dateStr || fallbackDateStr;
            const ms = new Date(src).getTime();
            if (isNaN(ms)) return 1;
            return compareFxLookup(ms, new Date(ms).toISOString().slice(0, 10));
        };

        const firstPrimaryValid = workingPrimary.find(p => Number.isFinite(p.value) && p.value > 0);
        const primaryStartFx = firstPrimaryValid ? getPrimaryFx(firstPrimaryValid.date) : 1;
        const primaryBaseEff = primaryBase * primaryStartFx;

        const firstCompareIdx = matchedRaw.findIndex((v) => v !== null && v > 0);
        const compareStartFx = firstCompareIdx >= 0
            ? getCompareFx(matchedDate[firstCompareIdx], workingPrimary[firstCompareIdx].date)
            : 1;
        const compareBaseEff = compareBaseRaw * compareStartFx;

        let primaryEndFx = primaryStartFx;
        let compareEndFx = compareStartFx;

        let minPct = 0;
        let maxPct = 0;
        let lastComparePoint: { date: string; comparePlotValue: number } | null = null;
        let compareLastPct = 0;
        let compareLastRaw = compareBaseRaw;

        const chartData: Array<
            (typeof displayData)[number] & {
                plotValue: number | null;
                comparePlotValue: number | null;
                compareRawValue: number | null;
                compareSession?: 'pre' | 'regular' | 'post';
                compareDate?: string | null;
            }
        > = workingPrimary.map((p, idx) => {
            const pFx = getPrimaryFx(p.date);
            primaryEndFx = pFx;
            const plotValue = (((p.value * pFx) - primaryBaseEff) / primaryBaseEff) * 100;
            const rawCmp = matchedRaw[idx];
            let comparePlotValue: number | null = null;
            if (rawCmp !== null) {
                const cFx = getCompareFx(matchedDate[idx], p.date);
                compareEndFx = cFx;
                comparePlotValue = (((rawCmp * cFx) - compareBaseEff) / compareBaseEff) * 100;
            }

            if (Number.isFinite(plotValue)) {
                minPct = Math.min(minPct, plotValue);
                maxPct = Math.max(maxPct, plotValue);
            }
            if (comparePlotValue !== null && Number.isFinite(comparePlotValue)) {
                minPct = Math.min(minPct, comparePlotValue);
                maxPct = Math.max(maxPct, comparePlotValue);
                compareLastPct = comparePlotValue;
                compareLastRaw = rawCmp!;
                lastComparePoint = { date: p.date, comparePlotValue };
            }

            return {
                ...p,
                plotValue,
                comparePlotValue,
                compareRawValue: rawCmp,
                compareSession: matchedSession[idx],
                compareDate: matchedDate[idx],
            };
        });

        const lastPrimaryItem = chartData[chartData.length - 1];
        const primaryLastPct = lastPrimaryItem?.plotValue ?? 0;
        const primaryLastPoint = lastPrimaryItem && lastPrimaryItem.plotValue !== null
            ? { date: lastPrimaryItem.date, plotValue: lastPrimaryItem.plotValue }
            : null;

        // Extend 1D timeline past European close (e.g. VWRA.L / *.SW closing at 17:30) when comparing with a US ETF/stock (e.g. VT, SPY, QQQ)
        // in synchronized modes ('sync' or 'us1530') so the US regular session up to 22:00 CET and US after-hours remain visible!
        let primaryCloseDate: string | null = null;
        let comparePostStartDate: string | null = null;
        const isCompareUsEquity = isUsEquitySymbol(compareTarget.symbol);
        if (selectedRange === '1D' && !usedSessionFallback && effectiveMode !== 'pre10_1530' && isCompareUsEquity && lastPrimaryItem) {
            const lastPrimaryMs = new Date(lastPrimaryItem.date).getTime();
            const tailPoints = sortedCmp.filter(
                c => c.ms > lastPrimaryMs + 60 * 1000 && c.ms <= lastPrimaryMs + 9 * 60 * 60 * 1000
            );
            if (tailPoints.length >= 2) {
                primaryCloseDate = lastPrimaryItem.date;
                for (const tp of tailPoints) {
                    const tpFx = getCompareFx(tp.date, tp.date);
                    compareEndFx = tpFx;
                    const comparePlotValue = (((tp.value * tpFx) - compareBaseEff) / compareBaseEff) * 100;
                    if (Number.isFinite(comparePlotValue)) {
                        minPct = Math.min(minPct, comparePlotValue);
                        maxPct = Math.max(maxPct, comparePlotValue);
                        compareLastPct = comparePlotValue;
                        compareLastRaw = tp.value;
                        lastComparePoint = { date: tp.date, comparePlotValue };
                        if (!comparePostStartDate && tp.session === 'post') {
                            comparePostStartDate = tp.date;
                        }
                        chartData.push({
                            date: tp.date,
                            value: lastPrimaryItem.value,
                            sma200: null,
                            sma50: null,
                            divFairValue: null,
                            divFairValueLow: null,
                            divFairValueHigh: null,
                            divYieldPct: null,
                            divGapPct: null,
                            annualDiv: null,
                            plotValue: null,
                            comparePlotValue,
                            compareRawValue: tp.value,
                            compareSession: tp.session,
                            compareDate: tp.date,
                        });
                    }
                }
            }
        }

        // Build clean, tight % Y-axis ticks covering both curves and 0% so trends are immediately visible
        const span = Math.max(0.25, maxPct - minPct);
        const pad = span * 0.06;
        const rawMin = minPct - pad;
        const rawMax = maxPct + pad;
        const rawStep = (rawMax - rawMin) / 5;
        const power = Math.pow(10, Math.floor(Math.log10(rawStep)));
        const frac = rawStep / power;
        let step: number;
        if (frac < 1.35) step = 1 * power;
        else if (frac < 2.4) step = 2 * power;
        else if (frac < 3.4) step = 2.5 * power;
        else if (frac < 6.5) step = 5 * power;
        else step = 10 * power;

        let niceMin = Math.floor(rawMin / step) * step;
        let niceMax = Math.ceil(rawMax / step) * step;
        let ticks: number[] = [];
        for (let t = niceMin; t <= niceMax + step * 0.001; t += step) {
            const rounded = Math.abs(t) < 1e-6 ? 0 : Number(t.toFixed(4));
            ticks.push(rounded);
        }
        if (ticks.length > 8) {
            step = step * 2;
            niceMin = Math.floor(rawMin / step) * step;
            niceMax = Math.ceil(rawMax / step) * step;
            ticks = [];
            for (let t = niceMin; t <= niceMax + step * 0.001; t += step) {
                const rounded = Math.abs(t) < 1e-6 ? 0 : Number(t.toFixed(4));
                ticks.push(rounded);
            }
        }

        const cmpYAxis = {
            ticks: ticks.length >= 3 ? ticks : undefined,
            domain: [
                ticks.length > 0 ? ticks[0] : rawMin,
                ticks.length > 0 ? ticks[ticks.length - 1] : rawMax,
            ] as [number, number],
            step,
        };

        return {
            isActive: true,
            chartData,
            yAxis: cmpYAxis,
            summary: {
                primaryLastPct,
                compareLastPct,
                compareLastRaw,
                spreadPct: primaryLastPct - compareLastPct,
                primaryLastPoint,
                lastComparePoint,
                primaryCloseDate,
                comparePostStartDate,
                usedSessionFallback,
                hasPre10_1530Overlap,
                hasUs1530Overlap,
                activeTimeMode: effectiveMode,
                isFxNormalized,
                primaryFxShiftPct: isFxNormalized && needPrimaryFx && primaryStartFx > 0 ? ((primaryEndFx / primaryStartFx) - 1) * 100 : null,
                compareFxShiftPct: isFxNormalized && needCompareFx && compareStartFx > 0 ? ((compareEndFx / compareStartFx) - 1) * 100 : null,
            },
        };
    }, [compareTarget, compareHistory, displayData, selectedRange, yAxisInfo, compareTimeMode, hasDifferentCompareCurrencies, normalizeCompareToCHF, primaryCurNorm, compareCurNorm, primaryFxHistory, compareFxHistory]);

    const isCompareActive = compareOverlay.isActive;
    const weeklyCalendarOverlay = useMemo(() => {
        const base = compareOverlay.chartData;
        const isCryptoSym = /^(BTC|ETH|SOL|XRP|ADA|DOGE|LTC|DOT|AVAX|LINK|BNB)-(USD|CHF|EUR|GBP)$/i.test((stockSymbol || '').trim());
        if (selectedRange !== '1W' || isCompareActive || isCryptoSym || !base || base.length < 2) {
            return {
                chartData: base,
                holidayBands: [] as { start: string; end: string; tickDate: string; label: string }[],
                dayTicks: null as { date: string; dayKey: string; dayOfWeek: number; ms: number; isHoliday?: boolean; isTodayPending?: boolean }[] | null
            };
        }

        const toDayKey = (d: Date) =>
            `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

        // Group points by their trading day (keeping post-market CET midnight spillover 00:00–04:00 attached to its own trading day)
        const pointsByDay = new Map<string, any[]>();
        let currentDayKey: string | null = null;
        for (const pt of base) {
            const d = new Date(pt.date);
            if (isNaN(d.getTime())) continue;
            let assignedKey = toDayKey(d);
            if (pt.session === 'post' && d.getHours() < 6 && currentDayKey) {
                assignedKey = currentDayKey;
            } else {
                currentDayKey = assignedKey;
            }
            let arr = pointsByDay.get(assignedKey);
            if (!arr) {
                arr = [];
                pointsByDay.set(assignedKey, arr);
            }
            arr.push(pt);
        }

        const tradedKeys = Array.from(pointsByDay.keys()).sort();
        if (tradedKeys.length === 0) {
            return { chartData: base, holidayBands: [], dayTicks: null };
        }

        const parseLocalKey = (k: string) => {
            const [y, m, dd] = k.split('-').map(Number);
            return new Date(y, m - 1, dd, 0, 0, 0, 0);
        };

        const firstDay = parseLocalKey(tradedKeys[0]);
        const lastTradedDay = parseLocalKey(tradedKeys[tradedKeys.length - 1]);
        const nowLocal = new Date();
        const todayMidnight = new Date(nowLocal.getFullYear(), nowLocal.getMonth(), nowLocal.getDate(), 0, 0, 0, 0);
        const todayDow = todayMidnight.getDay();
        const daysSinceLastTraded = (todayMidnight.getTime() - lastTradedDay.getTime()) / 86400000;
        const calendarEnd = (todayDow >= 1 && todayDow <= 5 && todayMidnight > lastTradedDay && daysSinceLastTraded <= 4)
            ? todayMidnight
            : lastTradedDay;

        const avgCandlesPerDay = base.length / tradedKeys.length;
        const holidaySlotCount = Math.max(5, Math.min(9, Math.round(avgCandlesPerDay * 0.32)));
        const todayPendingSlotCount = Math.max(4, Math.min(7, Math.round(avgCandlesPerDay * 0.24)));

        const merged: any[] = [];
        const holidayBands: { start: string; end: string; tickDate: string; label: string }[] = [];
        const dayTicks: { date: string; dayKey: string; dayOfWeek: number; ms: number; isHoliday?: boolean; isTodayPending?: boolean }[] = [];

        const cursor = new Date(firstDay.getTime());
        while (cursor.getTime() <= calendarEnd.getTime()) {
            const dow = cursor.getDay();
            if (dow >= 1 && dow <= 5) {
                const k = toDayKey(cursor);
                const dayPts = pointsByDay.get(k);
                if (dayPts && dayPts.length > 0) {
                    merged.push(...dayPts);
                    const firstReg = dayPts.find(p => !p.session || p.session === 'regular') || dayPts[0];
                    dayTicks.push({
                        date: firstReg.date,
                        dayKey: k,
                        dayOfWeek: dow,
                        ms: new Date(firstReg.date).getTime()
                    });
                } else {
                    const isTodayPending = cursor.getTime() === todayMidnight.getTime();
                    const slotCount = isTodayPending ? todayPendingSlotCount : holidaySlotCount;
                    const slotDates: string[] = [];
                    for (let s = 0; s < slotCount; s++) {
                        const slotDate = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), 10, s * 15, 0, 0).toISOString();
                        slotDates.push(slotDate);
                        merged.push({
                            date: slotDate,
                            value: null,
                            calendarSlotKind: isTodayPending ? 'todayPending' : 'holiday'
                        });
                    }
                    const midDate = slotDates[Math.floor(slotDates.length / 2)];
                    dayTicks.push({
                        date: midDate,
                        dayKey: k,
                        dayOfWeek: dow,
                        ms: new Date(midDate).getTime(),
                        isHoliday: !isTodayPending,
                        isTodayPending
                    });
                    if (!isTodayPending) {
                        holidayBands.push({
                            start: slotDates[0],
                            end: slotDates[slotDates.length - 1],
                            tickDate: midDate,
                            label: 'Feiertag'
                        });
                    }
                }
            }
            cursor.setDate(cursor.getDate() + 1);
        }

        return { chartData: merged, holidayBands, dayTicks };
    }, [compareOverlay.chartData, selectedRange, isCompareActive, stockSymbol]);

    const chartDisplayData = weeklyCalendarOverlay.chartData;
    const activeYAxisInfo = compareOverlay.yAxis;
    const activeDomainMin = activeYAxisInfo.domain[0];
    const activeDomainMax = activeYAxisInfo.domain[1];

    const purchaseMarkers = useMemo(() => {
        if (!displayData || displayData.length === 0) return [];

        const parseDate = (dStr: string | undefined): number | null => {
            if (!dStr) return null;
            try {
                if (typeof dStr === 'string' && dStr.includes('.')) {
                    const parts = dStr.trim().split('.');
                    if (parts.length === 3) {
                        const d = parseInt(parts[0], 10);
                        const m = parseInt(parts[1], 10);
                        let y = parseInt(parts[2], 10);
                        if (y < 100) y += 2000;
                        const dt = new Date(y, m - 1, d);
                        return isNaN(dt.getTime()) ? null : dt.getTime();
                    }
                }
                const dt = new Date(dStr);
                return isNaN(dt.getTime()) ? null : dt.getTime();
            } catch {
                return null;
            }
        };

        const rawList = (purchases && purchases.length > 0)
            ? purchases
            : (purchasePrice ? [{ id: 'single', date: purchaseDate || '', price: purchasePrice, shares: undefined }] : []);

        if (rawList.length === 0) return [];

        const chartStart = new Date(displayData[0].date).getTime();
        const chartEnd = new Date(displayData[displayData.length - 1].date).getTime();
        const oneDay = 86400000;

        const validList = rawList
            .map(p => ({ ...p, time: parseDate(p.date) }))
            .filter((p): p is typeof p & { time: number } => p.time !== null)
            .sort((a, b) => a.time - b.time);

        const isMulti = validList.length > 1;

        return validList.map((p, index) => {
            if (p.time < (chartStart - oneDay) || p.time > (chartEnd + oneDay)) {
                return null;
            }

            let closest = displayData[0];
            let minDiff = Math.abs(new Date(closest.date).getTime() - p.time);
            for (let i = 1; i < displayData.length; i++) {
                const diff = Math.abs(new Date(displayData[i].date).getTime() - p.time);
                if (diff < minDiff) {
                    minDiff = diff;
                    closest = displayData[i];
                }
            }

            const formattedDate = new Date(p.time).toLocaleDateString('de-CH', {
                day: '2-digit',
                month: '2-digit',
                year: '2-digit'
            });

            const effectivePrice = p.price * conversionRate;
            const priceFormatted = formatCurrency(effectivePrice, displayCurrency, false);

            const labelText = isMulti
                ? `Kauf ${index + 1}: ${formattedDate} (${priceFormatted})`
                : `Kauf: ${formattedDate}`;

            const tooltipText = isMulti
                ? `Kauf ${index + 1}: ${formattedDate}${p.shares ? ` · ${p.shares.toLocaleString('de-CH')} Stk.` : ''} @ ${priceFormatted}`
                : `Kauf: ${formattedDate}${p.shares ? ` · ${p.shares.toLocaleString('de-CH')} Stk.` : ''} @ ${priceFormatted}`;

            return {
                id: p.id || `purchase-${index}`,
                dateKey: closest.date,
                effectivePrice,
                labelText,
                tooltipText,
                shares: p.shares,
                index
            };
        }).filter((m): m is NonNullable<typeof m> => m !== null);
    }, [purchases, purchasePrice, purchaseDate, displayData, conversionRate, displayCurrency, formatCurrency]);

    const { minPoint, maxPoint } = useMemo(() => {
        if (!displayData || displayData.length === 0) {
            return { minPoint: null, maxPoint: null };
        }
        const getLow = (p: (typeof displayData)[number]) =>
            (typeof p.low === 'number' && Number.isFinite(p.low) && p.low > 0) ? Math.min(p.value, p.low) : p.value;
        const getHigh = (p: (typeof displayData)[number]) =>
            (typeof p.high === 'number' && Number.isFinite(p.high) && p.high > 0) ? Math.max(p.value, p.high) : p.value;

        let minP = displayData[0];
        let minVal = getLow(minP);
        let maxP = displayData[0];
        let maxVal = getHigh(maxP);
        displayData.forEach((p) => {
            const lo = getLow(p);
            const hi = getHigh(p);
            if (lo < minVal) {
                minVal = lo;
                minP = p;
            }
            if (hi > maxVal) {
                maxVal = hi;
                maxP = p;
            }
        });
        return {
            minPoint: { ...minP, extremumValue: minVal },
            maxPoint: { ...maxP, extremumValue: maxVal }
        };
    }, [displayData]);

    const highMeasureIdx = useMemo(() => {
        if (!maxPoint) return -1;
        return measurePoints.findIndex(p => p.extremumType === 'high' || (p.date === maxPoint.date && Math.abs(p.value - maxPoint.extremumValue) < 0.0001));
    }, [measurePoints, maxPoint]);

    const lowMeasureIdx = useMemo(() => {
        if (!minPoint) return -1;
        return measurePoints.findIndex(p => p.extremumType === 'low' || (p.date === minPoint.date && Math.abs(p.value - minPoint.extremumValue) < 0.0001));
    }, [measurePoints, minPoint]);

    const handleExtremumMeasure = (type: 'high' | 'low') => {
        const pt = type === 'high' ? maxPoint : minPoint;
        if (!pt) return;

        setSelectedExtremum(null);

        const newPt: MeasurePoint = {
            date: pt.date,
            value: pt.extremumValue,
            label: type === 'high' ? 'Hoch · H' : 'Tief · T',
            extremumType: type
        };

        setMeasurePoints(prev => {
            if (prev.length >= 2) {
                return [newPt];
            }
            if (prev.length === 1 && (prev[0].extremumType === type || (prev[0].date === newPt.date && Math.abs(prev[0].value - newPt.value) < 0.0001))) {
                return [];
            }
            return [...prev, newPt];
        });
    };

    const handlePurchaseMeasure = (marker: (typeof purchaseMarkers)[number]) => {
        const tag = purchaseMarkers.length > 1 ? `K${marker.index + 1}` : 'K';
        const newPt: MeasurePoint = {
            date: marker.dateKey,
            value: marker.effectivePrice,
            label: purchaseMarkers.length > 1 ? `Kauf ${marker.index + 1}` : 'Kauf',
            purchaseTag: tag
        };
        setSelectedExtremum(null);
        setMeasurePoints(prev => {
            if (prev.length >= 2) {
                return [newPt];
            }
            if (prev.length === 1 && prev[0].purchaseTag === tag && prev[0].date === newPt.date) {
                return [];
            }
            return [...prev, newPt];
        });
    };

    const formatPointDate = (dateStr: string) => {
        try {
            const d = new Date(dateStr);
            if (selectedRange === '1D') {
                return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + (isNarrowPortrait ? '' : ' Uhr');
            }
            if (selectedRange === '1W') {
                const weekday = d.toLocaleDateString('de-DE', { weekday: 'short' });
                const date = d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
                return isNarrowPortrait ? date : `${weekday} ${date}`;
            }
            return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
        } catch {
            return dateStr;
        }
    };

    const holidayBands1W = weeklyCalendarOverlay.holidayBands;

    const lastDayPostStartDate = useMemo(() => {
        if (selectedRange !== '1W' || isCompareActive || !showPrePost || !hasPost || displayData.length < 2) return null;
        let lastRegIdx = -1;
        for (let i = displayData.length - 1; i >= 0; i--) {
            if (!displayData[i].session || displayData[i].session === 'regular') {
                lastRegIdx = i;
                break;
            }
        }
        if (lastRegIdx < 0 || lastRegIdx >= displayData.length - 1) return null;
        const firstLastPost = displayData.slice(lastRegIdx + 1).find(p => p.session === 'post');
        return firstLastPost ? firstLastPost.date : null;
    }, [selectedRange, isCompareActive, showPrePost, hasPost, displayData]);

    const formatXAxisTick = (str: string): string => {
        const date = new Date(str);
        if (isNaN(date.getTime())) return str;
        if (selectedRange === '1W' && lastDayPostStartDate && str === lastDayPostStartDate) {
            return date.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
        }
        const weekdayShort = date.toLocaleDateString('de-DE', { weekday: 'short' }).replace(/\.$/, '');
        if (selectedRange === '1D') {
            return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        }
        if (selectedRange === '1W' || selectedRange === '1M' || selectedRange === '3M' || selectedRange === '6M' || (selectedRange === 'BUY' && totalDurationDays <= 120)) {
            const dayMonth = `${date.getDate().toString().padStart(2, '0')}.${(date.getMonth() + 1).toString().padStart(2, '0')}`;
            return `${weekdayShort} ${dayMonth}`;
        }
        if (selectedRange === '1Y' || selectedRange === '3Y' || selectedRange === '5Y' || selectedRange === '10Y' || selectedRange === 'BUY') {
            return `${(date.getMonth() + 1).toString().padStart(2, '0')}.${date.getFullYear().toString().slice(-2)}`;
        }
        return date.toLocaleDateString([], { day: '2-digit', month: '2-digit' });
    };

    const measurement = useMemo(() => {
        if (measurePoints.length !== 2) return null;
        const p1 = measurePoints[0];
        const p2 = measurePoints[1];
        const diff = p2.value - p1.value;
        const percent = p1.value !== 0 ? (diff / p1.value) * 100 : 0;
        return { p1, p2, diff, percent };
    }, [measurePoints]);

    const fibonacciData = useMemo(() => {
        if (!showFibonacci || !isFullscreen) return null;

        let highVal: number | null = null;
        let lowVal: number | null = null;

        if (measurement) {
            highVal = Math.max(measurement.p1.value, measurement.p2.value);
            lowVal = Math.min(measurement.p1.value, measurement.p2.value);
        } else if (maxPoint && minPoint && maxPoint.extremumValue > minPoint.extremumValue) {
            highVal = maxPoint.extremumValue;
            lowVal = minPoint.extremumValue;
        }

        if (highVal === null || lowVal === null || highVal <= lowVal) {
            return null;
        }

        const delta = highVal - lowVal;

        const ratios = [
            { ratio: 0.000, label: '0.0%', name: 'Hoch', color: '#10b981', dash: '2 3' },
            { ratio: 0.236, label: '23.6%', name: '', color: '#06b6d4', dash: '2 3' },
            { ratio: 0.382, label: '38.2%', name: '', color: '#38bdf8', dash: '2 3' },
            { ratio: 0.500, label: '50.0%', name: 'Mitte', color: '#a855f7', dash: '2 3' },
            { ratio: 0.618, label: '61.8%', name: 'Φ', color: '#eab308', dash: '2 3' },
            { ratio: 0.786, label: '78.6%', name: 'Support', color: '#f472b6', dash: '2 3' },
            { ratio: 1.000, label: '100.0%', name: 'Tief', color: '#f87171', dash: '2 3' }
        ];

        const levels = ratios.map(r => {
            const price = highVal! - (r.ratio * delta);
            return {
                ...r,
                price,
                formattedPrice: formatCurrency(price, displayCurrency, false)
            };
        });

        return {
            highVal,
            lowVal,
            delta,
            levels,
            isFromMeasurement: !!measurement
        };
    }, [showFibonacci, isFullscreen, measurement, maxPoint, minPoint, formatCurrency, displayCurrency]);

    // Split-Linien bei Überdeckung zwischen Fibonacci (links) und Strategie-/Alarm-Linien (rechts):
    // Liegen eine Fibo-Linie und eine rechte Linie enger als 1.6 % der Chart-Höhe beieinander,
    // läuft die Fibo-Linie sauber von links bis zur Mitte und die Strategie-Linie ab der Mitte nach rechts.
    const { isStrategySplitRight, isFiboSplitLeft } = useMemo(() => {
        const span = domainMax - domainMin;
        const threshold = span > 0 ? span * 0.016 : 0;
        const fiboPrices = (fibonacciData?.levels || []).map(l => l.price);
        const rightPrices: number[] = [];
        const addIfVis = (p?: number | null) => {
            if (typeof p === 'number' && Number.isFinite(p) && p > 0 && p >= domainMin && p <= domainMax) {
                rightPrices.push(p);
            }
        };
        addIfVis(effectivePurchasePrice);
        addIfVis(effectiveBuyLimit);
        if (effectiveModelBuyPrice && (!effectiveBuyLimit || Math.abs(effectiveModelBuyPrice - effectiveBuyLimit) > 0.05)) {
            addIfVis(effectiveModelBuyPrice);
        }
        addIfVis(zone1Shown);
        addIfVis(effectiveFairValue);
        if (selectedRange === '1D' && !compareTarget && effectivePreviousClose && effectivePreviousClose > 0) {
            addIfVis(effectivePreviousClose);
        }
        if ((selectedRange === '1D' || selectedRange === '1W') && showPrePost && effectiveExtendedHours?.price) {
            addIfVis(effectiveExtendedHours.price);
        }
        addIfVis(effectiveSellLimit);
        for (const a of effectivePriceAlerts) {
            addIfVis(a.effectivePrice);
        }

        return {
            isStrategySplitRight: (price?: number | null) => {
                if (!fibonacciData || !price || threshold <= 0) return false;
                return fiboPrices.some(fp => Math.abs(price - fp) < threshold);
            },
            isFiboSplitLeft: (fiboPrice: number) => {
                if (threshold <= 0 || rightPrices.length === 0) return false;
                return rightPrices.some(rp => Math.abs(fiboPrice - rp) < threshold);
            }
        };
    }, [
        domainMin,
        domainMax,
        fibonacciData,
        effectivePurchasePrice,
        effectiveBuyLimit,
        effectiveModelBuyPrice,
        zone1Shown,
        effectiveFairValue,
        selectedRange,
        effectivePreviousClose,
        showPrePost,
        effectiveExtendedHours,
        effectiveSellLimit,
        effectivePriceAlerts,
        isDivFairValueActive,
        showDivFairValueBand,
        displayData,
        compareTarget
    ]);

    const measureBannerElement = isMeasureMode ? (
        <div className={cn(
            "w-full sm:w-auto relative z-20 animate-in fade-in max-w-full",
            isFullscreen
                ? "slide-in-from-top-1"
                : "sm:absolute my-2 sm:my-0 sm:top-2 sm:right-2 slide-in-from-right-2"
        )}>
            <div className="bg-blue-600 dark:bg-blue-500 text-white px-2.5 sm:px-3 py-1 rounded-xl shadow-2xl border border-blue-400/30 flex items-center justify-between sm:justify-start gap-1.5 sm:gap-2 text-xs overflow-x-auto scroller-none">
                {measurement ? (
                    <div className="flex items-center gap-1.5 sm:gap-2">
                        <div className={cn(
                            "flex flex-col items-center leading-tight px-2 py-0.5 rounded-lg border shadow-sm",
                            measurement.percent > 0
                                ? "bg-emerald-600 text-white border-emerald-500"
                                : measurement.percent < 0
                                    ? "bg-rose-600 text-white border-rose-500"
                                    : "bg-white/20 text-white border-white/30"
                        )}>
                            <span className="text-sm sm:text-base font-black whitespace-nowrap text-white">
                                {measurement.percent > 0 ? '+' : ''}{measurement.percent.toFixed(2)}%
                            </span>
                            <span className="text-xs font-bold text-white/95 whitespace-nowrap">
                                {measurement.diff > 0 ? '+' : ''}{formatCurrency(measurement.diff, displayCurrency, false)}
                            </span>
                        </div>
                        <div className="h-7 w-px bg-white/20" />
                        <div className="flex flex-col text-xs text-white font-medium leading-tight gap-0.5">
                            <div className="flex justify-between items-center gap-1.5 sm:gap-2">
                                <span className="font-bold text-blue-100 flex items-center gap-1">
                                    <span className="w-6 shrink-0">Von:</span>
                                    {measurement.p1.extremumType === 'high' ? (
                                        <span className="bg-emerald-600 text-white text-xs px-1 h-4 flex items-center justify-center rounded font-black shrink-0 border border-emerald-500 shadow-sm">H</span>
                                    ) : measurement.p1.extremumType === 'low' ? (
                                        <span className="bg-rose-600 text-white text-xs px-1 h-4 flex items-center justify-center rounded font-black shrink-0 border border-rose-500 shadow-sm">T</span>
                                    ) : measurement.p1.purchaseTag ? (
                                        <span className="bg-amber-500 text-white text-xs px-1 h-4 flex items-center justify-center rounded font-black shrink-0 border border-amber-400 shadow-sm">{measurement.p1.purchaseTag}</span>
                                    ) : (
                                        <span className="w-4 shrink-0" />
                                    )}
                                </span>
                                <span className="tabular-nums text-white font-bold whitespace-nowrap">
                                    {formatCurrency(measurement.p1.value, displayCurrency, false)}
                                    <span className="ml-1 text-xs text-blue-200 font-normal">
                                        {formatPointDate(measurement.p1.date)}
                                    </span>
                                </span>
                            </div>
                            <div className="flex justify-between items-center gap-1.5 sm:gap-2">
                                <span className="font-bold text-blue-100 flex items-center gap-1">
                                    <span className="w-6 shrink-0">Bis:</span>
                                    {measurement.p2.extremumType === 'high' ? (
                                        <span className="bg-emerald-600 text-white text-xs px-1 h-4 flex items-center justify-center rounded font-black shrink-0 border border-emerald-500 shadow-sm">H</span>
                                    ) : measurement.p2.extremumType === 'low' ? (
                                        <span className="bg-rose-600 text-white text-xs px-1 h-4 flex items-center justify-center rounded font-black shrink-0 border border-rose-500 shadow-sm">T</span>
                                    ) : measurement.p2.purchaseTag ? (
                                        <span className="bg-amber-500 text-white text-xs px-1 h-4 flex items-center justify-center rounded font-black shrink-0 border border-amber-400 shadow-sm">{measurement.p2.purchaseTag}</span>
                                    ) : (
                                        <span className="w-4 shrink-0" />
                                    )}
                                </span>
                                <span className="tabular-nums text-white font-bold whitespace-nowrap">
                                    {formatCurrency(measurement.p2.value, displayCurrency, false)}
                                    <span className="ml-1 text-xs text-blue-200 font-normal">
                                        {formatPointDate(measurement.p2.date)}
                                    </span>
                                </span>
                            </div>
                        </div>
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                setMeasurePoints(prev => [prev[1], prev[0]]);
                            }}
                            className="bg-white/20 hover:bg-white/30 p-1.5 rounded-lg transition-colors flex items-center justify-center text-white shrink-0 cursor-pointer"
                            title="Richtung umkehren (Start ⇄ Ziel)"
                        >
                            <ArrowLeftRight className="size-3.5" />
                        </button>
                    </div>
                ) : measurePoints.length === 1 ? (
                    <div className="flex items-center gap-2">
                        <div className="size-2 rounded-full bg-amber-300 animate-pulse shrink-0" />
                        <div className="flex flex-col leading-tight">
                            <span className="text-xs font-bold whitespace-nowrap flex items-center gap-1.5 text-white">
                                <span>1. Punkt:</span>
                                {measurePoints[0].extremumType === 'high' ? (
                                    <span className="bg-emerald-600 text-white text-xs px-1 h-4 flex items-center justify-center rounded font-black shrink-0 border border-emerald-500 shadow-sm">H</span>
                                ) : measurePoints[0].extremumType === 'low' ? (
                                    <span className="bg-rose-600 text-white text-xs px-1 h-4 flex items-center justify-center rounded font-black shrink-0 border border-rose-500 shadow-sm">T</span>
                                ) : measurePoints[0].purchaseTag ? (
                                    <span className="bg-amber-500 text-white text-xs px-1 h-4 flex items-center justify-center rounded font-black shrink-0 border border-amber-400 shadow-sm">{measurePoints[0].purchaseTag}</span>
                                ) : null}
                                <span className="tabular-nums text-white font-bold">{formatCurrency(measurePoints[0].value, displayCurrency, false)}</span>
                            </span>
                            <span className="text-xs text-blue-100">2. Punkt wählen: H, T, Kauf oder im Chart</span>
                        </div>
                    </div>
                ) : (
                    <div className="flex items-center gap-2">
                        <Ruler className="size-4 text-blue-200 shrink-0" />
                        <div className="flex flex-col leading-tight">
                            <span className="text-xs font-bold whitespace-nowrap">Messmodus aktiv</span>
                            <span className="text-xs text-blue-100">1. Punkt wählen: H, T, Kauf oder im Chart</span>
                        </div>
                    </div>
                )}

                {/* Quick H / T selection buttons in toolbar (untereinander ausgerichtet) */}
                <div className="flex flex-col gap-1 pl-1.5 border-l border-white/20 justify-center shrink-0">
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            handleExtremumMeasure('high');
                        }}
                        className={cn(
                            "px-2 py-0.5 rounded text-xs font-bold transition-all flex items-center justify-between gap-1.5 border min-w-[58px] cursor-pointer leading-none",
                            highMeasureIdx >= 0
                                ? "bg-emerald-600 text-white border-white/40 shadow-sm"
                                : "bg-white/20 hover:bg-white/30 text-white border-white/20"
                        )}
                        title={
                            highMeasureIdx >= 0
                                ? `Hoch ist Messpunkt ${highMeasureIdx + 1}`
                                : measurePoints.length === 0
                                    ? "Hoch als 1. Messpunkt wählen"
                                    : "Hoch als 2. Messpunkt wählen"
                        }
                    >
                        <span className="text-white">Hoch</span>
                        {highMeasureIdx >= 0 ? (
                            <span className="bg-black/30 text-white px-1 rounded text-xs font-bold leading-none">P{highMeasureIdx + 1}</span>
                        ) : (
                            <span className="text-xs text-white/60 font-bold leading-none">H</span>
                        )}
                    </button>

                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            handleExtremumMeasure('low');
                        }}
                        className={cn(
                            "px-2 py-0.5 rounded text-xs font-bold transition-all flex items-center justify-between gap-1.5 border min-w-[58px] cursor-pointer leading-none",
                            lowMeasureIdx >= 0
                                ? "bg-rose-600 text-white border-white/40 shadow-sm"
                                : "bg-white/20 hover:bg-white/30 text-white border-white/20"
                        )}
                        title={
                            lowMeasureIdx >= 0
                                ? `Tief ist Messpunkt ${lowMeasureIdx + 1}`
                                : measurePoints.length === 0
                                    ? "Tief als 1. Messpunkt wählen"
                                    : "Tief als 2. Messpunkt wählen"
                        }
                    >
                        <span className="text-white">Tief</span>
                        {lowMeasureIdx >= 0 ? (
                            <span className="bg-black/30 text-white px-1 rounded text-xs font-bold leading-none">P{lowMeasureIdx + 1}</span>
                        ) : (
                            <span className="text-xs text-white/60 font-bold leading-none">T</span>
                        )}
                    </button>
                </div>

                {/* Quick Kauf 1 / Kauf 2 ... buttons in toolbar */}
                {selectedRange !== '1D' && purchaseMarkers.length > 0 && (
                    <div className={cn(
                        "pl-1.5 border-l border-white/20 shrink-0",
                        purchaseMarkers.length > 1 ? "grid grid-rows-2 grid-flow-col gap-1" : "flex flex-col justify-center"
                    )}>
                        {purchaseMarkers.map((marker) => {
                            const tag = purchaseMarkers.length > 1 ? `K${marker.index + 1}` : 'Kauf';
                            const matchTag = purchaseMarkers.length > 1 ? `K${marker.index + 1}` : 'K';
                            const mIdx = measurePoints.findIndex(p => p.purchaseTag === matchTag && p.date === marker.dateKey);
                            return (
                                <button
                                    key={marker.id}
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handlePurchaseMeasure(marker);
                                    }}
                                    className={cn(
                                        "px-2 py-0.5 rounded text-xs font-bold transition-all flex items-center justify-between gap-1 border cursor-pointer leading-none whitespace-nowrap",
                                        mIdx >= 0
                                            ? "bg-amber-500 text-white border-white/40 shadow-sm"
                                            : "bg-white/20 hover:bg-white/30 text-white border-white/20"
                                    )}
                                    title={`${marker.tooltipText} als Messpunkt wählen`}
                                >
                                    <span>{tag}</span>
                                    {mIdx >= 0 && (
                                        <span className="bg-black/30 text-white px-1 rounded text-xs font-bold leading-none">P{mIdx + 1}</span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                )}

                <div className="flex items-center gap-1 pl-1.5 border-l border-white/20 shrink-0">
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            setShowFibonacci(prev => {
                                const next = !prev;
                                if (next && measurePoints.length < 2 && selectedRange !== '1Y' && selectedRange !== '3Y' && selectedRange !== '5Y') {
                                    if (!isFullscreen) handleToggleFullscreen();
                                    handleRangeChange('1Y');
                                }
                                return next;
                            });
                        }}
                        className={cn(
                            "h-7 px-2 rounded text-xs font-bold transition-all inline-flex items-center justify-center leading-none gap-1 cursor-pointer",
                            showFibonacci
                                ? "bg-purple-500 text-white shadow-sm"
                                : "bg-white/20 hover:bg-white/30 text-white"
                        )}
                        title="Fibonacci-Linien speziell für diesen 2-Punkte-Messbereich ein-/ausblenden"
                    >
                        <span className="font-serif font-black text-xs">Φ</span>
                        <span>Fibo</span>
                    </button>
                    {measurePoints.length > 0 && (
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                setMeasurePoints([]);
                            }}
                            className="h-7 bg-white/20 hover:bg-white/30 px-2 rounded text-xs font-bold inline-flex items-center justify-center leading-none transition-colors cursor-pointer"
                            title="Messung zurücksetzen"
                        >
                            Neu
                        </button>
                    )}
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            setIsMeasureMode(false);
                            setMeasurePoints([]);
                        }}
                        className="h-7 w-7 bg-white/20 hover:bg-white/40 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer"
                        title="Messen beenden"
                    >
                        <X className="size-3.5" />
                    </button>
                </div>
            </div>
        </div>
    ) : null;

    const extendedHoursBadgeElement = (effectiveExtendedHours && effectiveExtendedHours.price && effectiveExtendedHours.price > 0) ? (
        <div
            className={cn(
                "h-7 inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-0 rounded-lg border text-xs font-bold tabular-nums shrink-0 transition-all select-none shadow-2xs leading-none whitespace-nowrap max-w-full",
                effectiveExtendedHours.isPre
                    ? "bg-amber-500/10 border-amber-500/40"
                    : "bg-indigo-500/10 border-indigo-500/40"
            )}
            title={`${effectiveExtendedHours.label} ${effectiveExtendedHours.timeText ? `· ${effectiveExtendedHours.timeText}` : ''}`}
        >
            <span className={cn(
                "font-bold inline-flex items-center gap-1",
                effectiveExtendedHours.isPre
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-indigo-600 dark:text-indigo-400"
            )}>
                <span>US {effectiveExtendedHours.isPre ? 'Vorbörse' : 'Nachbörse'}</span>
                {effectiveExtendedHours.timeText && (
                    <span className="hidden sm:inline">· {effectiveExtendedHours.timeText}</span>
                )}
            </span>
            <span className="font-bold text-foreground">
                {formatCurrency(effectiveExtendedHours.price, displayCurrency, false)}
            </span>
            {effectiveExtendedHours.pct !== undefined && effectiveExtendedHours.pct !== null && (
                <span className={cn(
                    "font-bold",
                    effectiveExtendedHours.pct >= 0 ? "text-green-500" : "text-red-500"
                )}>
                    {effectiveExtendedHours.pct >= 0 ? '+' : ''}{effectiveExtendedHours.pct.toFixed(2)} %
                </span>
            )}
            {effectiveExtendedHours.diff !== undefined && effectiveExtendedHours.diff !== null && (
                <span className={cn(
                    "font-bold opacity-85 hidden xl:inline",
                    effectiveExtendedHours.diff >= 0 ? "text-green-500" : "text-red-500"
                )}>
                    {effectiveExtendedHours.diff >= 0 ? '+' : ''}{formatCurrency(effectiveExtendedHours.diff, displayCurrency, false)}
                </span>
            )}
        </div>
    ) : null;

    const positionMetricsElement = positionMetrics ? (
        <div
            className="inline-flex flex-wrap items-center leading-normal font-mono tabular-nums min-w-0 max-w-full text-xs lg:text-[13px] xl:text-sm gap-x-1.5 lg:gap-x-2 gap-y-0.5 ml-0"
            title={(() => {
                const parts = [
                    `Bestand: ${positionMetrics.formattedShares} Stk. · ${formatCurrency(positionMetrics.positionValue, displayCurrency, false)}`
                ];
                if (positionMetrics.totalGain !== null && positionMetrics.totalGainPct !== null) {
                    const totalLabel = positionMetrics.totalGain >= 0 ? 'Gewinn' : 'Verlust';
                    parts.push(`${totalLabel} Seit Kauf: ${positionMetrics.totalGainPct >= 0 ? '+' : ''}${positionMetrics.totalGainPct.toFixed(2)} % · ${positionMetrics.totalGain >= 0 ? '+' : ''}${formatCurrency(positionMetrics.totalGain, displayCurrency, false)}`);
                }
                return parts.join(' · ');
            })()}
        >
            <div className="inline-flex items-center gap-1.5 sm:gap-2">
                <span className="font-sans font-bold text-foreground">Bestand</span>
                <span className="font-bold text-foreground">{positionMetrics.formattedShares} Stk.</span>
                <span className="text-foreground">·</span>
                <span className="font-bold text-foreground">
                    {formatCurrency(positionMetrics.positionValue, displayCurrency, false)}
                </span>
            </div>
            {positionMetrics.totalGain !== null && positionMetrics.totalGainPct !== null && (
                <>
                    <span className="h-4 w-px bg-foreground/30 shrink-0 hidden sm:inline-block" />
                    <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span className={cn(
                            "font-sans font-bold",
                            positionMetrics.totalGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-500"
                        )}>
                            {positionMetrics.totalGain >= 0 ? 'Gewinn' : 'Verlust'}
                        </span>
                        <span className="font-sans font-bold text-foreground">Seit Kauf</span>
                        <span className={cn(
                            "font-bold",
                            positionMetrics.totalGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-500"
                        )}>
                            {positionMetrics.totalGainPct >= 0 ? '+' : ''}{positionMetrics.totalGainPct.toFixed(2)} %
                        </span>
                        <span className={cn(
                            "font-bold",
                            positionMetrics.totalGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-500"
                        )}>
                            {positionMetrics.totalGain >= 0 ? '+' : ''}{formatCurrency(positionMetrics.totalGain, displayCurrency, false)}
                        </span>
                    </div>
                </>
            )}
        </div>
    ) : null;

    const chartContent = (
        <div className={cn(
            "w-full flex flex-col relative transition-all duration-300 select-none",
            isFullscreen
                ? "fixed inset-0 z-[9999] bg-background dark:bg-[#080d1a] pt-[max(env(safe-area-inset-top,0px),0.75rem)] pb-[max(env(safe-area-inset-bottom,0px),0.5rem)] pl-[max(env(safe-area-inset-left,0px),0.75rem)] pr-[max(env(safe-area-inset-right,0px),0.75rem)] landscape:pt-[max(env(safe-area-inset-top,0px),0.35rem)] landscape:pb-[max(env(safe-area-inset-bottom,0px),0.35rem)] landscape:pl-[max(env(safe-area-inset-left,0px),0.65rem)] landscape:pr-[max(env(safe-area-inset-right,0px),0.65rem)] sm:portrait:px-3.5 sm:portrait:pb-3 lg:portrait:px-4 lg:portrait:pb-3 flex flex-col w-screen h-screen overflow-hidden chart-fullscreen-container"
                : "min-h-[320px] landscape:min-h-0 h-auto flex-1 pb-0 landscape:pb-0"
        )}>
            <div className={cn(
                "flex justify-between gap-2 relative w-full",
                isFullscreen
                    ? "flex-col gap-y-1.5 mb-1.5"
                    : "flex-wrap items-center mb-1.5"
            )}>
                {isFullscreen ? (
                    <>
                        {/* Vollbild Zeile 1: Zurück + Logo + Name (+ Kurs ab lg) | Status + Refresh + Verkleinern immer rechts auf Zeile 1 */}
                        <div className="flex items-center justify-between gap-2 w-full min-w-0">
                            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
                                {onReturnToCompare && (
                                    <button
                                        type="button"
                                        onClick={onReturnToCompare}
                                        className={cn(
                                            "h-8 sm:h-9 inline-flex items-center justify-center leading-none rounded-lg border shadow-sm transition-all group active:scale-95 shrink-0 cursor-pointer",
                                            returnToCompareLabel
                                                ? "gap-1.5 px-2.5 py-0 text-xs font-bold bg-sky-500/15 dark:bg-sky-500/20 text-sky-600 dark:text-sky-300 border-sky-500/40 hover:bg-sky-600 hover:text-white hover:border-sky-500 whitespace-nowrap"
                                                : "w-8 sm:w-9 p-0 bg-secondary/90 hover:bg-secondary text-foreground border-foreground/40 hover:border-foreground/75"
                                        )}
                                        title={returnToCompareLabel ? `Zurück zum Vergleich ${returnToCompareLabel}` : 'Zurück'}
                                        aria-label={returnToCompareLabel ? `Zurück zum Vergleich ${returnToCompareLabel}` : 'Zurück'}
                                    >
                                        <ArrowLeft className="size-4 sm:size-4.5 shrink-0 group-hover:-translate-x-0.5 transition-transform" />
                                        {returnToCompareLabel && <span>Zurück zum Vergleich</span>}
                                    </button>
                                )}
                                {stockLogoUrl && (
                                    <button
                                        type="button"
                                        onClick={handleToggleFullscreen}
                                        className="shrink-0 flex items-center justify-center cursor-pointer rounded-lg transition-all hover:opacity-80 active:scale-95"
                                        title="Verkleinern – zurück zur Aktie"
                                        aria-label="Verkleinern"
                                    >
                                        <Logo
                                            url={stockLogoUrl}
                                            alt={stockName || 'Aktie'}
                                            size="size-8 sm:size-9"
                                            fallback={
                                                <span className="text-xs sm:text-sm font-bold">
                                                    {(stockSymbol || stockName || '').slice(0, 2).toUpperCase()}
                                                </span>
                                            }
                                        />
                                    </button>
                                )}
                                {stockName && (
                                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                                        <h4 className="font-black tracking-tight text-foreground drop-shadow-sm truncate text-base sm:text-xl lg:text-lg xl:text-xl max-w-[200px] sm:max-w-[300px] lg:max-w-[240px] xl:max-w-[380px]">
                                            <StockName name={stockName} />
                                        </h4>
                                        {isMarketOpen ? (
                                            <div
                                                className="size-2 md:size-2.5 rounded-full bg-green-500 animate-pulse shadow-[0_0_8px_rgba(34,197,94,0.5)] cursor-help border border-background shrink-0"
                                                title="Markt geöffnet · Live"
                                            />
                                        ) : (
                                            <div
                                                className="size-2 md:size-2.5 rounded-full bg-red-500 cursor-help border border-background shrink-0"
                                                title="Markt geschlossen"
                                            />
                                        )}
                                        {stockSymbol && (
                                            <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider hidden sm:inline shrink-0">
                                                {stockSymbol}
                                            </span>
                                        )}
                                    </div>
                                )}

                                {/* Ab lg (iPad Querformat & Desktop): Kurs + Performance direkt auf Zeile 1 */}
                                <div className="hidden lg:flex items-baseline gap-2 pl-2.5 ml-0.5 border-l border-border/60 shrink-0">
                                    {(effectiveCurrentPrice > 0 || endPrice > 0) && (
                                        <span className="text-lg xl:text-xl font-black tabular-nums text-foreground tracking-tight leading-none whitespace-nowrap">
                                            {formatCurrency(effectiveCurrentPrice > 0 ? effectiveCurrentPrice : endPrice, displayCurrency, false)}
                                        </span>
                                    )}
                                    {effectiveDateStr && (
                                        <span className="text-xs font-semibold text-muted-foreground tabular-nums whitespace-nowrap">
                                            {effectiveDateStr}
                                        </span>
                                    )}
                                    <div className={cn(
                                        "text-sm xl:text-base font-bold inline-flex items-baseline gap-1 tabular-nums leading-none whitespace-nowrap",
                                        isPositive ? "text-green-600 dark:text-green-400" : "text-red-500"
                                    )}>
                                        <span>{performance > 0 ? '+' : ''}{performance.toFixed(2)} %</span>
                                        <span className="ml-0.5 opacity-90">{diffNativeFormatted}</span>
                                        {(selectedRange === '1D' || (selectedRange === 'BUY' && Boolean(positionShares && positionShares > 0))) && (
                                            <span
                                                className="ml-1 text-xs font-semibold text-muted-foreground whitespace-nowrap"
                                                title={selectedRange === '1D' ? 'Veränderung gegenüber dem Schlusskurs des Vortags' : 'Veränderung seit deinem Kaufkurs'}
                                            >
                                                {selectedRange === '1D' ? 'zum Vortag' : 'seit Kauf'}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* Rechts auf Zeile 1: Refresh + Verkleinern (Schlusskurs steht ab lg auf Zeile 2 direkt hinter CHF, damit der Aktienname nie abgeschnitten wird) */}
                            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 z-10">
                                {onRefresh ? (
                                    <button
                                        type="button"
                                        onClick={onRefresh}
                                        disabled={isRefreshing}
                                        className={cn(
                                            "h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg border text-xs font-semibold leading-none py-0 transition-all shadow-sm",
                                            "bg-blue-600 text-white border-blue-700 hover:bg-blue-700 hover:border-blue-800",
                                            "active:scale-95 shrink-0 cursor-pointer",
                                            isRefreshing && "opacity-50 cursor-not-allowed"
                                        )}
                                        title={typeof minutesAgo === 'number' ? `Zuletzt aktualisiert: Vor ${minutesAgo} Min · Klick zum Aktualisieren` : 'Kursdaten aktualisieren'}
                                    >
                                        <RefreshCw className={cn("size-3.5 shrink-0", isRefreshing && "animate-spin")} />
                                        <span className="whitespace-nowrap font-bold">
                                            {isRefreshing ? 'Laden...' : typeof minutesAgo === 'number' ? `${minutesAgo} Min` : 'Laden'}
                                        </span>
                                    </button>
                                ) : null}
                                <button
                                    type="button"
                                    onClick={handleToggleFullscreen}
                                    className="h-7 inline-flex items-center justify-center gap-1.5 px-2 sm:px-2.5 py-0 rounded-lg border text-xs font-bold leading-none transition-all shadow-2xs bg-amber-500/15 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 border-amber-500/40 dark:border-amber-400/50 hover:bg-amber-500 hover:text-white dark:hover:bg-amber-500 dark:hover:text-white hover:border-amber-400 active:scale-95 cursor-pointer shrink-0 whitespace-nowrap"
                                    title="Grossansicht schliessen"
                                >
                                    <Minimize2 className="size-3.5 shrink-0" />
                                    <span className="hidden sm:inline landscape:inline">Verkleinern</span>
                                    <span className="text-xs font-mono opacity-80 hidden xl:inline ml-0.5">Esc</span>
                                </button>
                            </div>
                        </div>

                        {/* Vollbild Zeile 1b (nur Hochformat / < lg): Kurs + Performance + zum Vortag + Schlusskurs IMMER auf 1 Zeile (auch mit Vor-/Nachbörse) */}
                        <div className="flex lg:hidden flex-wrap sm:flex-nowrap items-center justify-between gap-x-2 gap-y-1 w-full min-w-0">
                            <div className="flex flex-wrap items-baseline gap-x-1.5 sm:gap-x-2 gap-y-0.5 min-w-0">
                                {(effectiveCurrentPrice > 0 || endPrice > 0) && (
                                    <span className="text-lg sm:text-xl font-black tabular-nums text-foreground tracking-tight leading-none whitespace-nowrap">
                                        {formatCurrency(effectiveCurrentPrice > 0 ? effectiveCurrentPrice : endPrice, displayCurrency, false)}
                                    </span>
                                )}
                                {effectiveDateStr && (
                                    <span className="text-xs font-semibold text-muted-foreground tabular-nums whitespace-nowrap">
                                        {effectiveDateStr}
                                    </span>
                                )}
                                <div className={cn(
                                    "text-sm sm:text-base font-bold inline-flex items-baseline gap-1 tabular-nums leading-none whitespace-nowrap",
                                    isPositive ? "text-green-600 dark:text-green-400" : "text-red-500"
                                )}>
                                    <span>{performance > 0 ? '+' : ''}{performance.toFixed(2)} %</span>
                                    <span className="ml-0.5 opacity-90">{diffNativeFormatted}</span>
                                    {(selectedRange === '1D' || (selectedRange === 'BUY' && Boolean(positionShares && positionShares > 0))) && (
                                        <span className="ml-1 text-xs font-semibold text-muted-foreground whitespace-nowrap">
                                            {selectedRange === '1D' ? 'zum Vortag' : 'seit Kauf'}
                                        </span>
                                    )}
                                </div>
                            </div>
                            {!isMeasureMode && (
                                <div className="hidden sm:block shrink-0">
                                    <DelayedDataBadge
                                        quoteDate={quoteDate}
                                        lastDataDate={data && data.length > 0 ? new Date(data[data.length - 1].date) : null}
                                        isMarketOpen={isMarketOpen}
                                    />
                                </div>
                            )}
                        </div>

                        {/* Vollbild Zeile 2: sm–md = H/T/CHF + Bestand auf 1 Zeile & EU Tradegate + US Vorbörse gemeinsam darunter; lg = H/T/CHF + Schlusskurs + EU Tradegate & Bestand darunter; ab Desktop (xl) Bestand → H/T/CHF → Schlusskurs → EU Tradegate auf 1 Zeile */}
                        <div className={cn(
                            "flex flex-col sm:flex-row sm:flex-wrap xl:flex-nowrap xl:items-center gap-y-1 sm:gap-x-2 xl:gap-x-3 w-full min-w-0 font-bold text-foreground transition-opacity duration-150 select-none text-xs lg:text-[13px] xl:text-sm",
                            hoveredData && "opacity-0 sm:opacity-100"
                        )}>
                            <div className={cn(
                                "flex flex-wrap items-center gap-x-1.5 lg:gap-x-2 gap-y-1 min-h-[28px] shrink-0 sm:order-1 xl:order-2",
                                !isMeasureMode && positionMetricsElement && "xl:border-l xl:border-border/60 xl:pl-3"
                            )}>
                            <button
                                type="button"
                                data-extremum-btn="true"
                                onClick={() => {
                                    if (isMeasureMode) {
                                        handleExtremumMeasure('high');
                                    } else {
                                        setSelectedExtremum(prev => prev === 'high' ? null : 'high');
                                    }
                                }}
                                className={cn(
                                    "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg transition-all cursor-pointer active:scale-95 border font-bold whitespace-nowrap shrink-0 text-xs lg:text-[13px] xl:text-sm",
                                    isMeasureMode
                                        ? highMeasureIdx >= 0
                                            ? "bg-emerald-600 text-white border-emerald-500 shadow-md ring-2 ring-emerald-400/50"
                                            : "border-blue-400/60 bg-blue-500/10 hover:bg-blue-500/20 text-foreground"
                                        : selectedExtremum === 'high'
                                            ? "bg-emerald-500/20 border-emerald-500 text-foreground shadow-sm"
                                            : "border-transparent hover:bg-muted/60 text-foreground"
                                )}
                                title={
                                    isMeasureMode
                                        ? highMeasureIdx >= 0
                                            ? `Hoch ist Messpunkt ${highMeasureIdx + 1} · Klicken zum Entfernen`
                                            : measurePoints.length === 0
                                                ? "Hoch als 1. Messpunkt wählen"
                                                : "Hoch als 2. Messpunkt wählen"
                                        : "Klicken, um das Hoch im Chart zu markieren"
                                }
                            >
                                <span className={cn("font-extrabold", isMeasureMode && highMeasureIdx >= 0 ? "text-white" : "text-emerald-500 dark:text-emerald-400")}>H:</span>
                                <span className={cn("font-bold tabular-nums", isMeasureMode && highMeasureIdx >= 0 ? "text-white" : "text-foreground")}>
                                    <span className="hidden xl:inline">{formatCurrency(maxPrice, displayCurrency, false)}</span>
                                    <span className="xl:hidden">{new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(maxPrice)}</span>
                                </span>
                                {isMeasureMode && (
                                    <span className={cn(
                                        "text-xs px-1.5 py-0.5 rounded font-bold ml-0.5 leading-none",
                                        highMeasureIdx >= 0 ? "bg-black/30 text-white shadow-sm" : "bg-blue-500/20 text-blue-400 border border-blue-400/40"
                                    )}>
                                        {highMeasureIdx >= 0 ? `P${highMeasureIdx + 1}` : 'Messpunkt'}
                                    </span>
                                )}
                            </button>
                            <button
                                type="button"
                                data-extremum-btn="true"
                                onClick={() => {
                                    if (isMeasureMode) {
                                        handleExtremumMeasure('low');
                                    } else {
                                        setSelectedExtremum(prev => prev === 'low' ? null : 'low');
                                    }
                                }}
                                className={cn(
                                    "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg transition-all cursor-pointer active:scale-95 border font-bold whitespace-nowrap shrink-0 text-xs lg:text-[13px] xl:text-sm",
                                    isMeasureMode
                                        ? lowMeasureIdx >= 0
                                            ? "bg-rose-600 text-white border-rose-500 shadow-md ring-2 ring-rose-400/50"
                                            : "border-blue-400/60 bg-blue-500/10 hover:bg-blue-500/20 text-foreground"
                                        : selectedExtremum === 'low'
                                            ? "bg-rose-500/20 border-rose-500 text-foreground shadow-sm"
                                            : "border-transparent hover:bg-muted/60 text-foreground"
                                )}
                                title={
                                    isMeasureMode
                                        ? lowMeasureIdx >= 0
                                            ? `Tief ist Messpunkt ${lowMeasureIdx + 1} · Klicken zum Entfernen`
                                            : measurePoints.length === 0
                                                ? "Tief als 1. Messpunkt wählen"
                                                : "Tief als 2. Messpunkt wählen"
                                        : "Klicken, um das Tief im Chart zu markieren"
                                }
                            >
                                <span className={cn("font-extrabold", isMeasureMode && lowMeasureIdx >= 0 ? "text-white" : "text-rose-500 dark:text-rose-400")}>T:</span>
                                <span className={cn("font-bold tabular-nums", isMeasureMode && lowMeasureIdx >= 0 ? "text-white" : "text-foreground")}>
                                    <span className="hidden xl:inline">{formatCurrency(minPrice, displayCurrency, false)}</span>
                                    <span className="xl:hidden">{new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minPrice)}</span>
                                </span>
                                {isMeasureMode && (
                                    <span className={cn(
                                        "text-xs px-1.5 py-0.5 rounded font-bold ml-0.5 leading-none",
                                        lowMeasureIdx >= 0 ? "bg-black/30 text-white shadow-sm" : "bg-blue-500/20 text-blue-400 border border-blue-400/40"
                                    )}>
                                        {lowMeasureIdx >= 0 ? `P${lowMeasureIdx + 1}` : 'Messpunkt'}
                                    </span>
                                )}
                            </button>
                            {selectedExtremum && (selectedExtremum === 'high' ? maxPoint : minPoint) && (() => {
                                const pt = (selectedExtremum === 'high' ? maxPoint : minPoint)!;
                                const d = new Date(pt.date);
                                const dateTimeStr = selectedRange === '1D'
                                    ? `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })} • ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
                                    : ['1W', '1M'].includes(selectedRange)
                                        ? `${d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })} • ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
                                        : d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
                                return (
                                    <div className={cn(
                                        "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-xs font-bold shadow-sm animate-in fade-in duration-150 select-none",
                                        selectedExtremum === 'high'
                                            ? "bg-emerald-500/15 border-emerald-500/70 text-emerald-600 dark:text-emerald-400"
                                            : "bg-rose-500/15 border-rose-500/70 text-rose-600 dark:text-rose-400"
                                    )}>
                                        <span className={cn("size-2 rounded-full shrink-0", selectedExtremum === 'high' ? "bg-emerald-500" : "bg-rose-500")} />
                                        <span>{dateTimeStr}</span>
                                    </div>
                                );
                            })()}
                            {canConvert && (
                                <button
                                    type="button"
                                    onClick={() => setShowInCHF(!showInCHF)}
                                    className={cn(
                                        "h-7 inline-flex items-center justify-center px-2 py-0 rounded-md border text-xs font-bold leading-none transition-all shadow-sm whitespace-nowrap cursor-pointer active:scale-95 shrink-0",
                                        showInCHF
                                            ? "bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-700 shadow-sm"
                                            : "bg-emerald-50 dark:bg-emerald-950/25 text-emerald-600 dark:text-emerald-400 border-emerald-400/60 dark:border-emerald-500/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/35 shadow-2xs"
                                    )}
                                    title="Währung in CHF umschalten"
                                >
                                    <span className={cn("text-xs font-black leading-none", showInCHF ? "text-white" : "text-emerald-600 dark:text-emerald-400")}>
                                        CHF
                                    </span>
                                </button>
                            )}
                            {!isMeasureMode && (
                                <div className="inline-flex sm:hidden lg:inline-flex items-center ml-auto lg:ml-0 shrink-0">
                                    <DelayedDataBadge
                                        quoteDate={quoteDate}
                                        lastDataDate={data && data.length > 0 ? new Date(data[data.length - 1].date) : null}
                                        isMarketOpen={isMarketOpen}
                                    />
                                </div>
                            )}
                            </div>
                            {!isMeasureMode && positionMetricsElement && (
                                <div className="flex flex-wrap items-center gap-x-2 min-w-0 sm:order-2 lg:order-3 lg:w-full xl:w-auto xl:order-1">
                                    <span className="hidden sm:inline-block lg:hidden h-4 w-px bg-border shrink-0" />
                                    {positionMetricsElement}
                                </div>
                            )}
                            {/* sm–md (640–1023px): EU Tradegate links & US Vorbörse rechts gemeinsam auf derselben Zeile direkt unter H/T/CHF + Bestand */}
                            {(rightMetaSlot || extendedHoursBadgeElement) && (
                                <div className="hidden sm:flex lg:hidden flex-wrap items-center justify-between gap-x-2 gap-y-1 w-full max-w-full sm:order-3">
                                    {rightMetaSlot && (
                                        <div className="inline-flex items-center max-w-full">
                                            {rightMetaSlot}
                                        </div>
                                    )}
                                    {extendedHoursBadgeElement && (
                                        <div className="inline-flex items-center ml-auto max-w-full">
                                            {extendedHoursBadgeElement}
                                        </div>
                                    )}
                                </div>
                            )}
                            {/* >= lg (iPad Quer + Desktop): EU Tradegate rechts (auf < sm steht EU Tradegate direkt unter US Vorbörse wie im Normalmodus) */}
                            {rightMetaSlot && (
                                <div className="hidden lg:flex flex-wrap items-center justify-end gap-1.5 ml-auto max-w-full lg:order-2 xl:order-3">
                                    {rightMetaSlot}
                                </div>
                            )}
                        </div>
                    </>
                ) : (
                <div className="flex flex-1 min-w-0 flex-col gap-1">
                    {/* Normalansicht: ab Desktop (xl) Zeile 1 = Kurs (+ EU Tradegate auf xl<2xl), Zeile 2 = Bestand links → H/T/CHF → Schlusskurs (+ EU Tradegate rechts ab 2xl) */}
                    <div className="relative flex flex-col lg:flex-row lg:flex-wrap lg:items-center gap-y-1 lg:gap-x-2 xl:gap-x-3 w-full min-w-0">
                        {/* Kurs, Datum, Performance & zum Vortag */}
                        <div className="flex flex-wrap items-center justify-between gap-x-1.5 xl:gap-x-2 gap-y-0.5 shrink-0 xl:w-full xl:order-0">
                            <div className="flex flex-wrap items-baseline gap-x-1.5 xl:gap-x-2 gap-y-0.5 shrink-0">
                            {(effectiveCurrentPrice > 0 || endPrice > 0) && (
                                <span className="font-black tabular-nums text-foreground tracking-tight leading-none text-base sm:text-lg xl:text-xl">
                                    {formatCurrency(effectiveCurrentPrice > 0 ? effectiveCurrentPrice : endPrice, displayCurrency, false)}
                                </span>
                            )}
                            {effectiveDateStr && (
                                <span className="text-xs xl:text-sm font-semibold text-muted-foreground tabular-nums whitespace-nowrap">
                                    {effectiveDateStr}
                                </span>
                            )}
                            <div className={cn(
                                "font-bold flex items-baseline gap-1 tabular-nums leading-none text-sm xl:text-base",
                                isPositive ? "text-green-600 dark:text-green-400" : "text-red-500"
                            )}>
                                <span>{performance > 0 ? '+' : ''}{performance.toFixed(2)} %</span>
                                <span className="ml-0.5 opacity-90 text-sm xl:text-base">{diffNativeFormatted}</span>
                                {(selectedRange === '1D' || (selectedRange === 'BUY' && Boolean(positionShares && positionShares > 0))) && (
                                    <span
                                        className="ml-0.5 xl:ml-1 text-xs font-semibold text-muted-foreground whitespace-nowrap"
                                        title={selectedRange === '1D' ? 'Veränderung gegenüber dem Schlusskurs des Vortags' : 'Veränderung seit deinem Kaufkurs'}
                                    >
                                        {selectedRange === '1D' ? 'zum Vortag' : 'seit Kauf'}
                                    </span>
                                )}
                            </div>
                            </div>
                            {/* Desktop 1440px (xl bis < 2xl): EU Tradegate rechts auf Zeile 1, damit Zeile 2 mit Bestand + H/T/CHF + Schlusskurs nie umbricht */}
                            {rightMetaSlot && (
                                <div className="hidden xl:flex 2xl:hidden items-center justify-end ml-auto shrink-0 max-w-full">
                                    {rightMetaSlot}
                                </div>
                            )}
                        </div>

                        {/* Hoch / Tief (H: und T:), CHF-Umschalter & Schlusskurs (ab xl hinter Bestand auf Zeile 2) */}
                        <div className={cn(
                            "flex flex-wrap items-center gap-x-1.5 lg:gap-x-1.5 xl:gap-x-2 gap-y-1 min-h-[28px] lg:border-l lg:border-border/60 lg:pl-2 xl:pl-3 min-w-0 max-w-full font-bold text-foreground transition-opacity duration-150 select-none text-xs lg:text-[13px] xl:text-sm xl:order-2",
                            (!positionMetricsElement || isMeasureMode) && "xl:border-l-0 xl:pl-0",
                            hoveredData && "opacity-0 sm:opacity-100"
                        )}>
                            {headerActions && (
                                <div className="h-7 inline-flex items-center gap-1.5 sm:gap-2 shrink-0">
                                    {headerActions}
                                </div>
                            )}
                            <button
                                type="button"
                                data-extremum-btn="true"
                                onClick={() => {
                                    if (isMeasureMode) {
                                        handleExtremumMeasure('high');
                                    } else {
                                        setSelectedExtremum(prev => prev === 'high' ? null : 'high');
                                    }
                                }}
                                className={cn(
                                    "inline-flex items-center gap-1 px-1.5 -ml-1.5 lg:ml-0 py-0.5 rounded-lg transition-all cursor-pointer active:scale-95 border font-bold whitespace-nowrap shrink-0 text-xs lg:text-[13px] xl:text-sm",
                                    isMeasureMode
                                        ? highMeasureIdx >= 0
                                            ? "bg-emerald-600 text-white border-emerald-500 shadow-md ring-2 ring-emerald-400/50"
                                            : "border-blue-400/60 bg-blue-500/10 hover:bg-blue-500/20 text-foreground"
                                        : selectedExtremum === 'high'
                                            ? "bg-emerald-500/20 border-emerald-500 text-foreground shadow-sm"
                                            : "border-transparent hover:bg-muted/60 text-foreground"
                                )}
                                title={
                                    isMeasureMode
                                        ? highMeasureIdx >= 0
                                            ? `Hoch ist Messpunkt ${highMeasureIdx + 1} · Klicken zum Entfernen`
                                            : measurePoints.length === 0
                                                ? "Hoch als 1. Messpunkt wählen"
                                                : "Hoch als 2. Messpunkt wählen"
                                        : "Klicken, um das Hoch im Chart zu markieren"
                                }
                            >
                                <span className={cn(
                                    "font-extrabold",
                                    isMeasureMode && highMeasureIdx >= 0 ? "text-white" : "text-emerald-500 dark:text-emerald-400"
                                )}>H:</span>
                                <span className={cn("font-bold tabular-nums", isMeasureMode && highMeasureIdx >= 0 ? "text-white" : "text-foreground")}>
                                    <span className="hidden xl:inline">{formatCurrency(maxPrice, displayCurrency, false)}</span>
                                    <span className="xl:hidden">{new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(maxPrice)}</span>
                                </span>
                                {isMeasureMode && (
                                    <span className={cn(
                                        "text-xs px-1.5 py-0.5 rounded font-bold ml-0.5 leading-none",
                                        highMeasureIdx >= 0
                                            ? "bg-black/30 text-white shadow-sm"
                                            : "bg-blue-500/20 text-blue-400 border border-blue-400/40"
                                    )}>
                                        {highMeasureIdx >= 0 ? `P${highMeasureIdx + 1}` : 'Messpunkt'}
                                    </span>
                                )}
                            </button>
                            <button
                                type="button"
                                data-extremum-btn="true"
                                onClick={() => {
                                    if (isMeasureMode) {
                                        handleExtremumMeasure('low');
                                    } else {
                                        setSelectedExtremum(prev => prev === 'low' ? null : 'low');
                                    }
                                }}
                                className={cn(
                                    "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg transition-all cursor-pointer active:scale-95 border font-bold whitespace-nowrap shrink-0 text-xs lg:text-[13px] xl:text-sm",
                                    isMeasureMode
                                        ? lowMeasureIdx >= 0
                                            ? "bg-rose-600 text-white border-rose-500 shadow-md ring-2 ring-rose-400/50"
                                            : "border-blue-400/60 bg-blue-500/10 hover:bg-blue-500/20 text-foreground"
                                        : selectedExtremum === 'low'
                                            ? "bg-rose-500/20 border-rose-500 text-foreground shadow-sm"
                                            : "border-transparent hover:bg-muted/60 text-foreground"
                                )}
                                title={
                                    isMeasureMode
                                        ? lowMeasureIdx >= 0
                                            ? `Tief ist Messpunkt ${lowMeasureIdx + 1} · Klicken zum Entfernen`
                                            : measurePoints.length === 0
                                                ? "Tief als 1. Messpunkt wählen"
                                                : "Tief als 2. Messpunkt wählen"
                                        : "Klicken, um das Tief im Chart zu markieren"
                                }
                            >
                                <span className={cn(
                                    "font-extrabold",
                                    isMeasureMode && lowMeasureIdx >= 0 ? "text-white" : "text-rose-500 dark:text-rose-400"
                                )}>T:</span>
                                <span className={cn("font-bold tabular-nums", isMeasureMode && lowMeasureIdx >= 0 ? "text-white" : "text-foreground")}>
                                    <span className="hidden xl:inline">{formatCurrency(minPrice, displayCurrency, false)}</span>
                                    <span className="xl:hidden">{new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minPrice)}</span>
                                </span>
                                {isMeasureMode && (
                                    <span className={cn(
                                        "text-xs px-1.5 py-0.5 rounded font-bold ml-0.5 leading-none",
                                        lowMeasureIdx >= 0
                                            ? "bg-black/30 text-white shadow-sm"
                                            : "bg-blue-500/20 text-blue-400 border border-blue-400/40"
                                    )}>
                                        {lowMeasureIdx >= 0 ? `P${lowMeasureIdx + 1}` : 'Messpunkt'}
                                    </span>
                                )}
                            </button>
                            {selectedExtremum && (selectedExtremum === 'high' ? maxPoint : minPoint) && (() => {
                                const pt = (selectedExtremum === 'high' ? maxPoint : minPoint)!;
                                const d = new Date(pt.date);
                                const dateTimeStr = selectedRange === '1D'
                                    ? `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })} • ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
                                    : ['1W', '1M'].includes(selectedRange)
                                        ? `${d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })} • ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
                                        : d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
                                return (
                                    <div className={cn(
                                        "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-xs font-bold shadow-sm animate-in fade-in duration-150 select-none",
                                        selectedExtremum === 'high'
                                            ? "bg-emerald-500/15 border-emerald-500/70 text-emerald-600 dark:text-emerald-400"
                                            : "bg-rose-500/15 border-rose-500/70 text-rose-600 dark:text-rose-400"
                                    )}>
                                        <span className={cn("size-2 rounded-full shrink-0", selectedExtremum === 'high' ? "bg-emerald-500" : "bg-rose-500")} />
                                        <span>{dateTimeStr}</span>
                                    </div>
                                );
                            })()}
                            {canConvert && (
                                <button
                                    type="button"
                                    onClick={() => setShowInCHF(!showInCHF)}
                                    className={cn(
                                        "h-7 inline-flex items-center justify-center px-2 py-0 rounded-md border text-xs font-bold leading-none transition-all shadow-sm whitespace-nowrap cursor-pointer active:scale-95 shrink-0",
                                        showInCHF
                                            ? "bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-700 shadow-sm"
                                            : "bg-emerald-50 dark:bg-emerald-950/25 text-emerald-600 dark:text-emerald-400 border-emerald-400/60 dark:border-emerald-500/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/35 shadow-2xs"
                                    )}
                                    title="Währung in CHF umschalten"
                                >
                                    <span className={cn(
                                        "text-xs font-black leading-none",
                                        showInCHF ? "text-white" : "text-emerald-600 dark:text-emerald-400"
                                    )}>
                                        CHF
                                    </span>
                                </button>
                            )}
                            {!isMeasureMode && (
                                <div className="lg:hidden xl:inline-flex items-center ml-auto xl:ml-0 shrink-0">
                                    <DelayedDataBadge
                                        quoteDate={quoteDate}
                                        lastDataDate={data && data.length > 0 ? new Date(data[data.length - 1].date) : null}
                                        isMarketOpen={isMarketOpen}
                                    />
                                </div>
                            )}
                        </div>

                        {/* Zeile 1 rechts auf iPad Quer (lg bis < xl): Schlusskurs direkt über EU Tradegate */}
                        {!isMeasureMode && (
                            <div className="hidden lg:inline-flex xl:hidden items-center ml-auto shrink-0">
                                <DelayedDataBadge
                                    quoteDate={quoteDate}
                                    lastDataDate={data && data.length > 0 ? new Date(data[data.length - 1].date) : null}
                                    isMarketOpen={isMarketOpen}
                                />
                            </div>
                        )}

                        {/* Zeile 2 (Bestand links; ab xl via xl:contents direkt vor H/T/CHF + Schlusskurs, rechts EU Tradegate) */}
                        {((!isMeasureMode && positionMetricsElement) || extendedHoursBadgeElement || rightMetaSlot) && (
                            <div className={cn(
                                "flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-h-[26px] w-full xl:contents",
                                (isMeasureMode || !positionMetricsElement) && "hidden sm:flex xl:contents"
                            )}>
                                {!isMeasureMode && positionMetricsElement && (
                                    <div className="flex flex-wrap items-center gap-x-2 min-w-0 xl:order-1">
                                        {positionMetricsElement}
                                    </div>
                                )}
                                {/* iPhone Quer (<= 520px): US Vorbörse rechts */}
                                {extendedHoursBadgeElement && (
                                    <div className="hidden [@media(max-height:520px)]:flex items-center justify-end ml-auto max-w-full">
                                        {extendedHoursBadgeElement}
                                    </div>
                                )}
                                {/* iPad Quer (lg) & Desktop 1920 (2xl): EU Tradegate rechts auf Zeile 2 */}
                                {rightMetaSlot && (
                                    <div className="hidden lg:flex xl:hidden 2xl:flex items-center justify-end ml-auto max-w-full 2xl:order-3">
                                        {rightMetaSlot}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* iPad Hoch (640–1023px & height >= 521px): EU Tradegate links & US Vorbörse rechts gemeinsam auf einer Zeile (bricht bei sehr schmalen Fenstern sauber um statt abzuschneiden) */}
                        {(rightMetaSlot || extendedHoursBadgeElement) && (
                            <div className="hidden sm:flex lg:hidden [@media(max-height:520px)]:hidden flex-wrap items-center justify-between gap-x-2 gap-y-1 w-full max-w-full">
                                {rightMetaSlot && (
                                    <div className="inline-flex items-center max-w-full">
                                        {rightMetaSlot}
                                    </div>
                                )}
                                {extendedHoursBadgeElement && (
                                    <div className="inline-flex items-center ml-auto max-w-full">
                                        {extendedHoursBadgeElement}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* iPhone Querformat: EU Tradegate direkt unter US Vorbörse */}
                        {rightMetaSlot && (
                            <div className="hidden sm:flex [@media(min-height:521px)]:hidden items-center justify-end gap-1.5 ml-auto w-full max-w-full">
                                <div ref={iphoneLandscapeEuRef} className="inline-flex items-center">
                                    {rightMetaSlot}
                                </div>
                            </div>
                        )}

                        {/* Mobile-Only Hover Info (Directly over H/T & Price on touch) */}
                        {hoveredData && (
                            <div className="flex sm:hidden justify-between items-center gap-2 text-sm animate-in fade-in duration-150 z-20 bg-card px-3 py-1.5 rounded-xl border border-border shadow-lg absolute inset-x-0 -top-0.5">
                                <div className="flex flex-col items-start leading-tight">
                                    <span className="font-bold text-sm text-foreground whitespace-nowrap">
                                        {(() => {
                                            const d = new Date(hoveredData.date);
                                            const weekday = d.toLocaleDateString('de-DE', { weekday: 'short' });
                                            const dateStr = d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
                                            return `${weekday} ${dateStr}`;
                                        })()}
                                    </span>
                                    <span className="text-xs font-semibold text-foreground">
                                        {new Date(hoveredData.date).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                </div>
                                <div className="h-7 w-px bg-border shrink-0" />
                                {isCompareActive && compareTarget ? (
                                    <>
                                        <div className="flex flex-col items-end leading-tight">
                                            <div className="flex items-center gap-1.5">
                                                <div className={cn("size-2 rounded-full shrink-0 shadow-sm", isPositive ? "bg-green-500" : "bg-red-500")} />
                                                <span className="font-bold text-xs tabular-nums text-foreground whitespace-nowrap">
                                                    {hoveredData.plotValue !== undefined && hoveredData.plotValue !== null
                                                        ? `${hoveredData.plotValue >= 0 ? '+' : ''}${hoveredData.plotValue.toFixed(2)}%`
                                                        : 'Geschlossen'}
                                                </span>
                                            </div>
                                            <span className="text-xs text-muted-foreground truncate max-w-[96px]">
                                                {stockSymbol || 'Kurs'}
                                            </span>
                                        </div>
                                        {hoveredData.comparePlotValue !== undefined && hoveredData.comparePlotValue !== null && (
                                            <>
                                                <div className="h-7 w-px bg-border shrink-0" />
                                                <div className="flex flex-col items-end leading-tight">
                                                    <div className="flex items-center gap-1.5">
                                                        <div className="size-2 rounded-full bg-sky-400 shrink-0 shadow-sm" />
                                                        <span className="font-bold text-xs tabular-nums text-sky-400 whitespace-nowrap">
                                                            {hoveredData.comparePlotValue >= 0 ? '+' : ''}{hoveredData.comparePlotValue.toFixed(2)}%
                                                        </span>
                                                    </div>
                                                    <span className="text-xs text-muted-foreground truncate max-w-[96px]">
                                                        {compareTarget.name}
                                                    </span>
                                                </div>
                                            </>
                                        )}
                                    </>
                                ) : (
                                    <>
                                        <div className="flex flex-col items-end leading-tight">
                                            <div className="flex items-center gap-1.5">
                                                <div className={cn("size-2 rounded-full shrink-0 shadow-sm", isPositive ? "bg-green-500" : "bg-red-500")} />
                                                <span className="font-bold text-sm tabular-nums text-foreground whitespace-nowrap">
                                                    {formatCurrency(hoveredData.value, displayCurrency, false)}
                                                </span>
                                            </div>
                                            <span className="text-xs font-semibold text-foreground">Kurs</span>
                                        </div>
                                        {hoveredData.sma200 && (
                                            <>
                                                <div className="h-8 w-px bg-border shrink-0" />
                                                <div className="flex flex-col items-end leading-snug">
                                                    <div className="flex items-center gap-1.5">
                                                        <div className="size-2 rounded-full bg-amber-500 shadow-sm shrink-0" />
                                                        <span className="font-bold text-xs tabular-nums text-foreground whitespace-nowrap">
                                                            {formatCurrency(hoveredData.sma200, displayCurrency, false)}
                                                        </span>
                                                        {(() => {
                                                            const diff = ((hoveredData.value - hoveredData.sma200) / hoveredData.sma200) * 100;
                                                            return (
                                                                <span className={cn(
                                                                    "font-bold text-xs tabular-nums",
                                                                    diff >= 0 ? "text-green-500" : "text-red-500"
                                                                )}>
                                                                    {diff > 0 ? '+' : ''}{diff.toFixed(2)}%
                                                                </span>
                                                            );
                                                        })()}
                                                    </div>
                                                    <span className="text-xs text-amber-500 font-bold">SMA 200</span>
                                                </div>
                                            </>
                                        )}
                                        {hoveredData.sma50 && (
                                            <>
                                                <div className="h-8 w-px bg-border shrink-0" />
                                                <div className="flex flex-col items-end leading-snug">
                                                    <div className="flex items-center gap-1.5">
                                                        <div className="size-2 rounded-full bg-emerald-400 shadow-sm shrink-0" />
                                                        <span className="font-bold text-xs tabular-nums text-foreground whitespace-nowrap">
                                                            {formatCurrency(hoveredData.sma50, displayCurrency, false)}
                                                        </span>
                                                        {(() => {
                                                            const diff50 = ((hoveredData.value - hoveredData.sma50) / hoveredData.sma50) * 100;
                                                            return (
                                                                <span className={cn(
                                                                    "font-bold text-xs tabular-nums",
                                                                    diff50 >= 0 ? "text-green-500" : "text-red-500"
                                                                )}>
                                                                    {diff50 > 0 ? '+' : ''}{diff50.toFixed(2)}%
                                                                </span>
                                                            );
                                                        })()}
                                                    </div>
                                                    <span className="text-xs text-emerald-400 font-bold">GD 50</span>
                                                </div>
                                            </>
                                        )}
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                </div>
                )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 mb-0 min-h-[30px]">
                {(() => {
                    const toolbarToggleClass = "h-7 inline-flex items-center justify-center py-0 rounded-lg border text-xs font-bold leading-none transition-all shadow-sm whitespace-nowrap cursor-pointer gap-1 px-1.5 2xl:px-2.5";
                    const infoHelpBtnClass = "h-7 w-6 sm:w-7";
                    const renderActionButtons = (variant: 'primary' | 'ipadLandscape') => {
                        if (!onOpenPriceAlerts && !onOpenOrderBook && !onOpenBuyOrder) return null;
                        const isPrimary = variant === 'primary';
                        return (
                            <>
                                {onOpenPriceAlerts && (() => {
                                    const triggeredAlert = effectivePriceAlerts.find(a => a.triggered);
                                    const alertCount = effectivePriceAlerts.length;
                                    return (
                                        <button
                                            type="button"
                                            onClick={onOpenPriceAlerts}
                                            className={cn(
                                                toolbarToggleClass,
                                                isPrimary
                                                    ? "flex-1 lg:flex-initial [@media(max-height:520px)]:flex-initial text-xs [@media(max-height:520px)]:col-start-1 [@media(max-height:520px)]:row-start-2 [@media(max-height:520px)]:justify-self-center [@media(max-height:520px)]:ml-8"
                                                    : "text-xs",
                                                triggeredAlert
                                                    ? (triggeredAlert.direction === 'above'
                                                        ? "bg-emerald-500 hover:bg-emerald-400 text-white border-emerald-500"
                                                        : "bg-rose-500 hover:bg-rose-400 text-white border-rose-500")
                                                    : alertCount > 0
                                                        ? "bg-sky-500/15 hover:bg-sky-500/25 text-sky-600 dark:text-sky-400 border-sky-500/45"
                                                        : "bg-sky-50 dark:bg-sky-900/15 hover:bg-sky-100 dark:hover:bg-sky-900/30 text-sky-700 dark:text-sky-400 border-sky-300 dark:border-sky-500/40"
                                            )}
                                            title="Kursalarm setzen oder bearbeiten"
                                        >
                                            {triggeredAlert ? <BellRing className="size-3.5 shrink-0 animate-bounce" /> : <Bell className="size-3.5 shrink-0" />}
                                            <span className="text-xs font-bold leading-none">Alarm</span>
                                            {alertCount > 0 && (
                                                <span className={cn(
                                                    "px-1.5 py-0.5 rounded-full text-xs font-bold leading-none tabular-nums",
                                                    triggeredAlert ? "bg-white/20 text-white" : "bg-sky-500/20 text-sky-600 dark:text-sky-300"
                                                )}>
                                                    {alertCount}
                                                </span>
                                            )}
                                        </button>
                                    );
                                })()}
                                {onOpenOrderBook && (
                                    <button
                                        type="button"
                                        onClick={onOpenOrderBook}
                                        className={cn(
                                            toolbarToggleClass,
                                            isPrimary
                                                ? "flex-1 lg:flex-initial [@media(max-height:520px)]:flex-initial text-xs [@media(max-height:520px)]:col-start-2 [@media(max-height:520px)]:row-start-2 [@media(max-height:520px)]:justify-self-center bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-500/45"
                                                : "text-xs bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-500/45"
                                        )}
                                        title="Auftragsbuch öffnen"
                                    >
                                        <ClipboardList className="size-3.5 shrink-0" />
                                        <span className="text-xs font-bold leading-normal">Auftragsbuch</span>
                                        {typeof openOrderCount === 'number' && openOrderCount > 0 && (
                                            <span className="px-1.5 py-0.5 rounded-full text-xs font-bold leading-none tabular-nums bg-amber-500/20 text-amber-700 dark:text-amber-300">
                                                {openOrderCount}
                                            </span>
                                        )}
                                    </button>
                                )}
                                {onOpenBuyOrder && (
                                    <button
                                        type="button"
                                        onClick={onOpenBuyOrder}
                                        className={cn(
                                            toolbarToggleClass,
                                            isPrimary
                                                ? "flex-1 lg:flex-initial [@media(max-height:520px)]:flex-initial text-xs [@media(max-height:520px)]:col-start-3 [@media(max-height:520px)]:row-start-2 [@media(max-height:520px)]:justify-self-center bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-500/45"
                                                : "text-xs bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-500/45"
                                        )}
                                        title="Kauf-Auftrag öffnen"
                                    >
                                        <Calculator className="size-3.5 shrink-0" />
                                        <span className="text-xs font-bold leading-normal">Kauf-Auftrag</span>
                                    </button>
                                )}
                            </>
                        );
                    };
                    return (
                        <div className="flex flex-wrap items-center w-full gap-1.5 gap-y-1.5">
                            {/* Group 2 (jetzt oberhalb der Zeitraum-Leiste): Analysis Tools, Valuation Mode & Desktop Hover-/Kurs-Anzeige rechts */}
                            <div
                                style={{
                                    ['--eu-col-w' as string]: `${iphoneEuWidth}px`,
                                    ['--range-bar-w' as string]: `${rangeBarWidth}px`,
                                }}
                                className="relative flex flex-wrap items-center w-full min-w-0 max-w-full gap-1 2xl:gap-1.5 [@media(max-height:520px)]:grid [@media(max-height:520px)]:grid-cols-[auto_1fr_1fr_var(--eu-col-w,388px)] [@media(max-height:520px)]:gap-y-1.5 [@media(max-height:520px)]:gap-x-2 [@media(max-height:520px)]:items-center"
                            >
                                <div className="inline-flex items-center gap-1 shrink-0 [@media(max-height:520px)]:col-start-1 [@media(max-height:520px)]:row-start-1 [@media(max-height:520px)]:justify-self-start">
                                    <button
                                        ref={compareBtnRef}
                                        type="button"
                                        onClick={() => setShowComparePicker(prev => !prev)}
                                        className={cn(
                                            toolbarToggleClass,
                                            "[@media(max-height:520px)]:px-2",
                                            compareTarget
                                                ? "bg-sky-600 hover:bg-sky-500 text-white border-sky-700 ring-1 ring-sky-400/50"
                                                : "bg-sky-50 dark:bg-sky-900/15 text-sky-600 dark:text-sky-400 border-sky-200 dark:border-sky-500/40 hover:bg-sky-100 dark:hover:bg-sky-900/25"
                                        )}
                                        title={compareTarget ? `Vergleich aktiv: ${compareTarget.name} · Klick zum Wechseln` : 'Zweite Linie zum direkten Prozent-Vergleich im Chart einblenden'}
                                    >
                                        {isCompareLoading ? (
                                            <Loader2 className="size-3.5 shrink-0 animate-spin" />
                                        ) : (
                                            <GitCompareArrows className="size-3.5 shrink-0" />
                                        )}
                                        <span className="text-xs font-bold leading-normal hidden sm:inline max-w-[140px] truncate">
                                            {compareTarget ? `vs. ${compareTarget.name}` : 'Vergleichen'}
                                        </span>
                                    </button>
                                    {compareTarget && (
                                        <button
                                            type="button"
                                            onClick={handleClearCompare}
                                            className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-sky-500/50 bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-rose-500/20 hover:text-rose-500 hover:border-rose-500/50 transition-all shadow-sm cursor-pointer shrink-0 leading-none py-0"
                                            title="Vergleich beenden"
                                        >
                                            <X className="size-3.5 shrink-0" />
                                        </button>
                                    )}
                                    <InfoHelp
                                        title="Prozent-Vergleich · Schritt-für-Schritt-Anleitung für Schweizer Anleger"
                                        header={renderCompareQuickFormula}
                                        items={COMPARE_SWISS_GUIDE_ITEMS}
                                        buttonClassName={cn(infoHelpBtnClass, "order-first inline-flex items-center justify-center rounded-lg border border-sky-300 dark:border-sky-500/40 bg-sky-50 dark:bg-sky-900/15 text-sky-600 dark:text-sky-400 hover:bg-sky-100 dark:hover:bg-sky-900/30 transition-all shadow-2xs cursor-pointer shrink-0")}
                                    />
                                </div>
                                <button
                                    onClick={() => {
                                        setIsMeasureMode(prev => {
                                            const next = !prev;
                                            setMeasurePoints([]);
                                            if (next) {
                                                setSelectedExtremum(null);
                                                handleClearCompare();
                                            }
                                            return next;
                                        });
                                    }}
                                    className={cn(
                                        toolbarToggleClass,
                                        "[@media(max-height:520px)]:px-2 [@media(max-height:520px)]:col-start-2 [@media(max-height:520px)]:row-start-1 [@media(max-height:520px)]:justify-self-center",
                                        isMeasureMode
                                            ? "bg-blue-600 hover:bg-blue-500 text-white border-blue-700 ring-1 ring-blue-400/50"
                                            : "bg-blue-50 dark:bg-blue-900/10 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-500/40 hover:bg-blue-100 dark:hover:bg-blue-900/25"
                                    )}
                                    title="Messmodus: Punkte im Chart anklicken oder Hoch (H) / Tief (T) wählen"
                                >
                                    <Ruler className="size-3.5 shrink-0" />
                                    <span className="text-xs font-bold leading-none hidden sm:inline">Messen</span>
                                </button>
                                {onOpenSeasonality && (
                                    <button
                                        type="button"
                                        onClick={onOpenSeasonality}
                                        className={cn(
                                            toolbarToggleClass,
                                            "[@media(max-height:520px)]:px-2 [@media(max-height:520px)]:col-start-3 [@media(max-height:520px)]:row-start-1 [@media(max-height:520px)]:justify-self-center bg-violet-50 dark:bg-violet-500/15 hover:bg-violet-100 dark:hover:bg-violet-500/25 text-violet-700 dark:text-violet-400 border-violet-300 dark:border-violet-500/45"
                                        )}
                                        title="Saisonalitätsanalyse öffnen"
                                    >
                                        <BarChart2 className="size-3.5 shrink-0" />
                                        <span className="text-xs font-bold leading-none hidden sm:inline">Saisonalität</span>
                                    </button>
                                )}
                                <div className="contents [@media(max-height:520px)]:col-start-4 [@media(max-height:520px)]:row-start-1 [@media(max-height:520px)]:flex [@media(max-height:520px)]:items-center [@media(max-height:520px)]:justify-between [@media(max-height:520px)]:w-full">
                                <div className="inline-flex items-center gap-1 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setShowFibonacci(prev => {
                                                const next = !prev;
                                                if (next) {
                                                    handleClearCompare();
                                                    setShowDivFairValue(false);
                                                    if (!isFullscreen) handleToggleFullscreen();
                                                    if (selectedRange !== '1Y' && selectedRange !== '3Y' && selectedRange !== '5Y' && selectedRange !== '10Y') {
                                                        handleRangeChange('1Y');
                                                    }
                                                }
                                                return next;
                                            });
                                        }}
                                        className={cn(
                                            toolbarToggleClass,
                                            "[@media(max-height:520px)]:px-2",
                                            showFibonacci
                                                ? "bg-purple-600 hover:bg-purple-500 text-white border-purple-700 ring-1 ring-purple-400/50"
                                                : "bg-purple-50 dark:bg-purple-900/10 text-purple-600 dark:text-purple-400 border-purple-200 dark:border-purple-500/40 hover:bg-purple-100 dark:hover:bg-purple-900/25"
                                        )}
                                        title="Fibonacci-Retracements im Chart anzeigen (öffnet Großansicht)"
                                    >
                                        <span className="font-serif font-black text-xs leading-none">Φ</span>
                                        <span className="text-xs font-bold leading-none hidden sm:inline">Fibonacci</span>
                                    </button>
                                    <InfoHelp
                                        title="Fibonacci-Anwendung & Goldener Schnitt"
                                        items={FIBONACCI_INFO_ITEMS}
                                        buttonClassName={cn(infoHelpBtnClass, "order-first inline-flex items-center justify-center rounded-lg border border-purple-300 dark:border-purple-500/40 bg-purple-50 dark:bg-purple-900/10 text-purple-600 dark:text-purple-400 hover:bg-purple-100 dark:hover:bg-purple-900/25 transition-all shadow-2xs cursor-pointer shrink-0")}
                                        footer={
                                            <div className="p-3 rounded-lg bg-purple-500/10 border border-purple-500/20 text-xs">
                                                <p className="font-bold text-purple-700 dark:text-purple-300 mb-0.5">
                                                    Praxis-Tipp für dein Portfolio:
                                                </p>
                                                <p className="text-muted-foreground">
                                                    Achte vor allem auf den <strong>1J- und 3J-Goldenen Schnitt</strong> (61.8%). Wenn der Kurs dort ankommt und zugleich dein <strong>Fairer Wert</strong>, <strong>Kauflimit</strong> oder die <strong>200-Tage-Linie</strong> in der Nähe liegen, ist das eine der stärksten Kauf- und Unterstützungszonen überhaupt!
                                                </p>
                                            </div>
                                        }
                                    />
                                </div>
                                {onToggleValuationMode && valuationMode && (
                                    <button
                                        type="button"
                                        onClick={onToggleValuationMode}
                                        className={cn(
                                            toolbarToggleClass,
                                            "[@media(max-height:520px)]:px-2",
                                            valuationMode === 'conservative'
                                                ? "bg-blue-50 dark:bg-blue-900/15 text-blue-600 dark:text-blue-400 border-blue-300 dark:border-blue-500/40 hover:bg-blue-100 dark:hover:bg-blue-900/30"
                                                : valuationMode === 'quality'
                                                    ? "bg-purple-50 dark:bg-purple-900/15 text-purple-600 dark:text-purple-400 border-purple-300 dark:border-purple-500/40 hover:bg-purple-100 dark:hover:bg-purple-900/30"
                                                    : valuationMode === 'risk'
                                                        ? "bg-amber-50 dark:bg-amber-900/15 text-amber-600 dark:text-amber-400 border-amber-300 dark:border-amber-500/40 hover:bg-amber-100 dark:hover:bg-amber-900/30"
                                                        : "bg-pink-50 dark:bg-pink-900/15 text-pink-600 dark:text-pink-400 border-pink-300 dark:border-pink-500/40 hover:bg-pink-100 dark:hover:bg-pink-900/30"
                                        )}
                                        title={
                                            valuationMode === 'conservative'
                                                ? "Sichtweise Sicherheit A: Klick wechselt zu Qualität B"
                                                : valuationMode === 'quality'
                                                    ? "Sichtweise Qualität B: Klick wechselt zu Risiko C"
                                                    : valuationMode === 'risk'
                                                        ? "Sichtweise Risiko C: Klick wechselt zu Manuell"
                                                        : "Sichtweise Manuell: Klick wechselt zu Sicherheit A"
                                        }
                                    >
                                        {valuationMode === 'conservative' && <ShieldCheck className="size-3.5 shrink-0 text-blue-500" />}
                                        {valuationMode === 'quality' && <Sparkles className="size-3.5 shrink-0 text-purple-500" />}
                                        {valuationMode === 'risk' && <TriangleAlert className="size-3.5 shrink-0 text-amber-500" />}
                                        {valuationMode === 'manual' && <Sliders className="size-3.5 shrink-0 text-pink-500" />}
                                        <span className="text-xs font-bold leading-none hidden sm:inline">
                                            {valuationMode === 'conservative'
                                                ? 'Sicherheit A'
                                                : valuationMode === 'quality'
                                                    ? 'Qualität B'
                                                    : valuationMode === 'risk'
                                                        ? 'Risiko C'
                                                        : 'Manuell'}
                                        </span>
                                        <span className="text-xs font-bold leading-normal sm:hidden">
                                            {valuationMode === 'conservative' ? 'A' : valuationMode === 'quality' ? 'B' : valuationMode === 'risk' ? 'C' : 'Manuell'}
                                        </span>
                                    </button>
                                )}
                                <div className="inline-flex flex-row-reverse items-center gap-1 ml-auto sm:ml-0 shrink-0">
                                    {(() => {
                                        const isDivBtnDisabled = isNonDividendInstrument || isBelowMinDivYield || divFvUnavailable;
                                        return (
                                            <button
                                                type="button"
                                                disabled={isDivBtnDisabled}
                                                onClick={() => {
                                                    if (isDivBtnDisabled) return;
                                                    setShowDivFairValue((prev) => {
                                                        const next = !prev;
                                                        if (next) {
                                                            handleClearCompare();
                                                            setShowFibonacci(false);
                                                            setDivFvError(null);
                                                            if (['1D', '1W', '1M', '3M', '6M'].includes(selectedRange)) {
                                                                setDivFvWindowYears(10);
                                                                handleRangeChange('10Y');
                                                            } else if (selectedRange === '5Y') {
                                                                setDivFvWindowYears(5);
                                                            } else if (selectedRange === '10Y') {
                                                                setDivFvWindowYears(10);
                                                            }
                                                        }
                                                        return next;
                                                    });
                                                }}
                                                className={cn(
                                                    toolbarToggleClass,
                                                    "[@media(max-height:520px)]:px-2",
                                                    isDivBtnDisabled
                                                        ? "bg-muted/30 text-muted-foreground/50 border-slate-300/60 dark:border-slate-700/60 opacity-50 cursor-not-allowed shadow-none"
                                                        : showDivFairValue
                                                            ? "bg-violet-500/20 dark:bg-violet-500/25 text-violet-700 dark:text-violet-300 border-violet-400 dark:border-violet-400/70 hover:bg-violet-500/30"
                                                            : "bg-violet-50 dark:bg-violet-900/15 text-violet-600 dark:text-violet-400 border-violet-200 dark:border-violet-500/40 hover:bg-violet-100 dark:hover:bg-violet-900/25"
                                                )}
                                                title={
                                                    isBelowMinDivYield
                                                        ? 'Erst ab 2 % Dividendenrendite sinnvoll – hier das Gewinn-Modell nutzen'
                                                        : isDivBtnDisabled
                                                            ? 'Nur für Dividenden-Aktien und ausschüttende ETFs ab 2 % Rendite verfügbar'
                                                            : showDivFairValue
                                                                ? 'Historische Fairer-Wert-Kurve ausblenden'
                                                                : 'Historische Fairer-Wert-Kurve auf Dividenden-Basis über 10 Jahre einblenden'
                                                }
                                            >
                                                {divFvLoading ? (
                                                    <Loader2 className="size-3.5 shrink-0 animate-spin" />
                                                ) : (
                                                    <TrendingUp className="size-3.5 shrink-0" />
                                                )}
                                                <span className="text-xs font-bold leading-normal">Fairer Wert</span>
                                            </button>
                                        );
                                    })()}
                                    <InfoHelp
                                        title="Fairer Wert · Historische Dividenden-Kurve"
                                        header={buildDividendFairValueGuideHeader({
                                            stockName: stockName || stockSymbol,
                                            currentPrice: effectiveCurrentPrice,
                                            displayCurrency,
                                            divFairValue: divFairValueModel ? divFairValueModel.currentFairValue * conversionRate : null,
                                            epsFairValue: effectiveFairValue ?? null,
                                            epsModeLabel: fvTheme.labelPrefix,
                                            buyLimit: effectiveBuyLimit ?? null,
                                            sellLimit: effectiveSellLimit ?? null,
                                            divYieldPct: divFairValueModel?.currentYieldPct ?? null,
                                            fairYieldPct: divFairValueModel?.fairYieldPct ?? null,
                                            windowYears: divFvWindowYears,
                                            isVolatileDividend: divFairValueModel?.isVolatileDividend,
                                            formatCurrency
                                        })}
                                        items={DIVIDEND_FAIR_VALUE_RICH_GUIDE_ITEMS}
                                        buttonClassName={cn(infoHelpBtnClass, "inline-flex items-center justify-center rounded-lg border border-violet-300 dark:border-violet-500/40 bg-violet-50 dark:bg-violet-900/15 text-violet-600 dark:text-violet-400 hover:bg-violet-100 dark:hover:bg-violet-900/30 transition-all shadow-2xs cursor-pointer shrink-0")}
                                    />
                                </div>
                                </div>
                                {/* Alarm / Auftragsbuch / Kauf-Auftrag: iPhone Hoch volle Breite, iPhone Quer 4-Spalten-Grid, iPad Hoch & schmale Fenster eigene Zeile exakt auf Breite von 1D–SK, iPad Quer & 1440px (lg–xl) auf Zeile 4 neben 1D–Seit Kauf, 2xl inline (Normal & Vollbild einheitlich) */}
                                {(onOpenPriceAlerts || onOpenOrderBook || onOpenBuyOrder) && (
                                    <div className="w-full lg:contents [@media(max-height:520px)]:contents">
                                        <div className="flex lg:hidden 2xl:contents [@media(max-height:520px)]:contents items-center gap-1.5 w-full sm:w-[var(--range-bar-w,384px)]">
                                            {renderActionButtons('primary')}
                                        </div>
                                    </div>
                                )}
                                {/* iPad Quer & Desktop (>= lg, Normal & Vollbild): US Vorbörse rechts auf der Analyse-Zeile direkt unter EU Tradegate */}
                                {extendedHoursBadgeElement && (
                                    <div className="hidden lg:flex items-center justify-end ml-auto shrink-0 max-w-full">
                                        {extendedHoursBadgeElement}
                                    </div>
                                )}
                            </div>

                            {/* Group 1 (direkt über dem Chart): Zeitraum-Leiste 1D–Seit Kauf links + (lg–xl Alarm/Auftragsbuch/Kauf-Auftrag) + Desktop Kurs-/Hover-Pille & Vor-/Nachbörse rechts */}
                            <div className="flex flex-col-reverse sm:flex-row sm:flex-wrap items-center gap-1.5 w-full">
                                <div ref={rangeBarRef} className="flex w-full sm:w-auto bg-muted/50 p-0.5 rounded-lg items-center gap-0.5 overflow-x-auto scroller-none shrink-0">
                                    {(['1D', '1W', '1M', '3M', '6M', '1Y', '3Y', '5Y', '10Y', 'BUY'] as TimeRange[]).map((range) => {
                                        const isBuyDisabled = range === 'BUY' && !(positionShares && positionShares > 0);
                                        return (
                                            <button
                                                key={range}
                                                type="button"
                                                disabled={isBuyDisabled}
                                                onClick={() => {
                                                    if (!isBuyDisabled) handleRangeChange(range);
                                                }}
                                                title={isBuyDisabled ? 'Nur für Titel im eigenen Bestand verfügbar' : undefined}
                                                className={cn(
                                                    "h-7 flex-1 sm:flex-initial inline-flex items-center justify-center py-0 text-xs font-medium leading-none rounded-md border transition-all whitespace-nowrap px-1 sm:px-2.5 2xl:px-3",
                                                    isBuyDisabled
                                                        ? "border-transparent text-muted-foreground/35 opacity-45 cursor-not-allowed select-none"
                                                        : selectedRange === range
                                                            ? "bg-background border-slate-300/80 dark:border-slate-500/50 shadow-sm text-foreground cursor-pointer"
                                                            : "border-transparent text-muted-foreground hover:text-foreground hover:bg-background/70 cursor-pointer"
                                                )}
                                            >
                                                {range === 'BUY' ? <><span className="lg:hidden">SK</span><span className="hidden lg:inline">Seit Kauf</span></> : formatRangeLabel(range)}
                                            </button>
                                        );
                                    })}
                                </div>
                                {/* iPad Quer & Desktop 1440 (lg bis < 2xl, Normal & Vollbild): Alarm, Auftragsbuch & Kauf-Auftrag direkt neben 1D–Seit Kauf */}
                                {(onOpenPriceAlerts || onOpenOrderBook || onOpenBuyOrder) && (
                                    <div className="hidden lg:inline-flex 2xl:hidden items-center gap-1 shrink-0">
                                        {renderActionButtons('ipadLandscape')}
                                    </div>
                                )}
                                {/* Messfeld im Vollbild direkt rechts neben der Zeitraum-Leiste */}
                                {isFullscreen && measureBannerElement}
                                {/* Info-Icon immer VOR dem Vor-/Nachbörse-Button; auf < sm (Normal & Vollbild einheitlich!) steht EU Tradegate direkt unter US Vorbörse neben (i) Vor / Nach; auf Desktop (2xl) steht Di 29.12.26 · ... davor */}
                                {(extendedHoursBadgeElement || rightMetaSlot || ((selectedRange === '1D' || selectedRange === '1W') && onTogglePrePost) || chartInfoSlot || displayData.length > 0) && (
                                    <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center sm:justify-end gap-1 2xl:gap-1.5 w-full sm:w-auto sm:ml-auto shrink-0 max-w-full">
                                        {extendedHoursBadgeElement && rightMetaSlot && (
                                            <div className="flex sm:hidden items-center justify-start w-full max-w-full">
                                                {extendedHoursBadgeElement}
                                            </div>
                                        )}
                                        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-1 2xl:gap-1.5 w-full sm:w-auto shrink-0 max-w-full">
                                            {rightMetaSlot ? (
                                                <div className="flex sm:hidden items-center max-w-full">
                                                    {rightMetaSlot}
                                                </div>
                                            ) : extendedHoursBadgeElement ? (
                                                <div className="flex sm:hidden items-center max-w-full">
                                                    {extendedHoursBadgeElement}
                                                </div>
                                            ) : null}
                                            {/* Desktop Kurs-/Hover-Anzeige direkt auf der Zeile Vor- / Nachbörse (vor (i) Vor- / Nachbörse) */}
                                            {(() => {
                                                const activeInfoPoint: any = hoveredData || (!isCompareActive && displayData.length > 0 ? displayData[displayData.length - 1] : null);
                                                if (!activeInfoPoint || typeof activeInfoPoint.value !== 'number') return null;
                                                return (
                                                    <div className="hidden 2xl:inline-flex items-center gap-2.5 h-7 px-2.5 rounded-lg bg-card/95 dark:bg-slate-900/95 border border-slate-300 dark:border-slate-700/80 shadow-sm text-xs pointer-events-none whitespace-nowrap shrink-0">
                                                        <span className="font-bold text-foreground tabular-nums">
                                                            {(() => {
                                                                const d = new Date(activeInfoPoint.date);
                                                                const weekday = d.toLocaleDateString('de-DE', { weekday: 'short' }).replace(/\.$/, '');
                                                                const dateStr = d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
                                                                const timeStr = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
                                                                return ['1D', '1W', '1M'].includes(selectedRange)
                                                                    ? `${weekday} ${dateStr} · ${timeStr}`
                                                                    : `${weekday} ${dateStr}`;
                                                            })()}
                                                        </span>
                                                        <span className="h-3.5 w-px bg-border shrink-0" />
                                                        {isCompareActive && compareTarget ? (
                                                            <span className="inline-flex items-center gap-2 tabular-nums">
                                                                {activeInfoPoint.plotValue !== undefined && activeInfoPoint.plotValue !== null && (
                                                                    <span className={cn("font-bold", activeInfoPoint.plotValue >= 0 ? "text-green-600 dark:text-green-400" : "text-rose-500")}>
                                                                        {activeInfoPoint.plotValue >= 0 ? '+' : ''}{activeInfoPoint.plotValue.toFixed(2)} % · {formatCurrency(activeInfoPoint.value, displayCurrency, false)}
                                                                    </span>
                                                                )}
                                                                {activeInfoPoint.comparePlotValue !== undefined && activeInfoPoint.comparePlotValue !== null && (
                                                                    <>
                                                                        <span className="text-muted-foreground">vs.</span>
                                                                        <span className="font-bold text-sky-500 dark:text-sky-300">
                                                                            {activeInfoPoint.comparePlotValue >= 0 ? '+' : ''}{activeInfoPoint.comparePlotValue.toFixed(2)} %
                                                                        </span>
                                                                    </>
                                                                )}
                                                            </span>
                                                        ) : (
                                                            <span className="inline-flex items-center gap-2 tabular-nums">
                                                                <span className="inline-flex items-center gap-1.5">
                                                                    <span className={cn(
                                                                        "size-2 rounded-full shrink-0",
                                                                        activeInfoPoint.session === 'pre'
                                                                            ? "bg-amber-500"
                                                                            : activeInfoPoint.session === 'post'
                                                                                ? "bg-indigo-400"
                                                                                : isPositive
                                                                                    ? "bg-green-500"
                                                                                    : "bg-red-500"
                                                                    )} />
                                                                    <span className="font-bold text-foreground">
                                                                        {formatCurrency(activeInfoPoint.value, displayCurrency, false)}
                                                                    </span>
                                                                    <span className={cn(
                                                                        "font-bold",
                                                                        activeInfoPoint.session === 'pre'
                                                                            ? "text-amber-500"
                                                                            : activeInfoPoint.session === 'post'
                                                                                ? "text-indigo-400"
                                                                                : isPositive
                                                                                    ? "text-green-500"
                                                                                    : "text-red-500"
                                                                    )}>
                                                                        {activeInfoPoint.session === 'pre'
                                                                            ? 'Vorbörse'
                                                                            : activeInfoPoint.session === 'post'
                                                                                ? 'Nachbörse'
                                                                                : 'Kurs'}
                                                                    </span>
                                                                </span>
                                                                {!['1D', '1W', '1M'].includes(selectedRange) &&
                                                                    typeof activeInfoPoint.high === 'number' &&
                                                                    typeof activeInfoPoint.low === 'number' &&
                                                                    (Math.abs(activeInfoPoint.high - activeInfoPoint.value) > 0.001 || Math.abs(activeInfoPoint.low - activeInfoPoint.value) > 0.001) && (
                                                                    <>
                                                                        <span className="h-3.5 w-px bg-border shrink-0" />
                                                                        <span className="font-semibold text-foreground">
                                                                            <span className="text-emerald-500 dark:text-emerald-400">H:</span> {formatCurrency(activeInfoPoint.high, displayCurrency, false)}
                                                                            {' · '}
                                                                            <span className="text-rose-500 dark:text-rose-400">T:</span> {formatCurrency(activeInfoPoint.low, displayCurrency, false)}
                                                                        </span>
                                                                    </>
                                                                )}
                                                                {activeInfoPoint.sma50 && (
                                                                    <>
                                                                        <span className="h-3.5 w-px bg-border shrink-0" />
                                                                        <span className="font-semibold text-emerald-500 dark:text-emerald-400">
                                                                            GD 50 · {formatCurrency(activeInfoPoint.sma50, displayCurrency, false)}
                                                                        </span>
                                                                    </>
                                                                )}
                                                                {activeInfoPoint.sma200 && (
                                                                    <>
                                                                        <span className="h-3.5 w-px bg-border shrink-0" />
                                                                        <span className="font-semibold text-amber-500 dark:text-amber-400">
                                                                            GD 200 · {formatCurrency(activeInfoPoint.sma200, displayCurrency, false)}
                                                                        </span>
                                                                    </>
                                                                )}
                                                            </span>
                                                        )}
                                                    </div>
                                                );
                                            })()}
                                            <div className="inline-flex items-center gap-1 2xl:gap-1.5 ml-auto sm:ml-0 shrink-0">
                                                {chartInfoSlot && (
                                                    <div className="inline-flex items-center shrink-0">
                                                        {chartInfoSlot}
                                                    </div>
                                                )}
                                                {(selectedRange === '1D' || selectedRange === '1W') && onTogglePrePost && (
                                                    <button
                                                        type="button"
                                                        onClick={onTogglePrePost}
                                                        aria-pressed={showPrePost}
                                                        className={cn(
                                                            toolbarToggleClass,
                                                            showPrePost
                                                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/60 hover:bg-emerald-500/25"
                                                                : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/45 hover:bg-rose-500/20"
                                                        )}
                                                        title={showPrePost
                                                            ? "Vor- und nachbörsliche Kurse aktiv · Klick zum Ausblenden"
                                                            : "Vor- und nachbörsliche Kurse aus · Klick zum Einblenden"}
                                                    >
                                                        <span className={cn(
                                                            "size-2 rounded-full shrink-0 transition-colors",
                                                            showPrePost
                                                                ? "bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.75)]"
                                                                : "bg-rose-500/90"
                                                        )} />
                                                        <span className="text-xs font-bold leading-none">
                                                            <span className="hidden sm:inline">Vor- / Nachbörse</span>
                                                            <span className="sm:hidden">Vor / Nach</span>
                                                        </span>
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    );
                })()}
            </div>

            {!isFullscreen && measureBannerElement}

            {/* Active Compare Legend Strip */}
            {compareTarget && (
                <div className="mb-2 px-2.5 py-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 dark:bg-sky-950/30 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                        {isCompareActive && compareOverlay.summary && (
                            <span
                                className="text-xs font-semibold text-muted-foreground whitespace-nowrap"
                                title="Beide Linien starten bei 0 %. Die Prozentwerte zeigen die Veränderung seit diesem Startpunkt, nicht zum Vortag."
                            >
                                {selectedRange === '1D' ? 'Seit Eröffnung' : 'Seit Start'}
                            </span>
                        )}
                        <div className="inline-flex items-center gap-1.5 font-bold text-foreground min-w-0">
                            <span className={cn("size-2.5 rounded-full shrink-0", isPositive ? "bg-green-500" : "bg-red-500")} />
                            <span className="truncate max-w-[130px] md:max-w-[230px] 2xl:max-w-[340px] leading-normal">{stockName || stockSymbol || 'Aktueller Titel'}</span>
                            {isCompareActive && compareOverlay.summary && (
                                <span className={cn(
                                    "tabular-nums font-extrabold whitespace-nowrap",
                                    compareOverlay.summary.primaryLastPct >= 0 ? "text-green-600 dark:text-green-400" : "text-rose-500"
                                )}>
                                    {compareOverlay.summary.primaryLastPct >= 0 ? '+' : ''}{compareOverlay.summary.primaryLastPct.toFixed(2)} %
                                </span>
                            )}
                        </div>
                        <span className="text-muted-foreground font-semibold">vs.</span>
                        <div className="inline-flex items-center gap-1.5 font-bold text-sky-600 dark:text-sky-300 min-w-0">
                            {onOpenCompareSymbol ? (
                                <button
                                    type="button"
                                    onClick={() => onOpenCompareSymbol({
                                        symbol: compareTarget.symbol,
                                        name: compareTarget.name,
                                        currency: compareCurrency || compareTarget.currency || 'USD',
                                    })}
                                    className="inline-flex items-center gap-1.5 font-bold text-sky-600 dark:text-sky-300 hover:text-sky-500 dark:hover:text-sky-200 hover:underline underline-offset-2 transition-colors cursor-pointer min-w-0"
                                    title={`${compareTarget.name} · ${compareTarget.symbol} direkt im Chart öffnen`}
                                >
                                    <span className="size-2.5 rounded-full bg-sky-400 shrink-0" />
                                    <span className="truncate max-w-[135px] md:max-w-[230px] 2xl:max-w-[320px] leading-normal">{compareTarget.name}</span>
                                </button>
                            ) : (
                                <>
                                    <span className="size-2.5 rounded-full bg-sky-400 shrink-0" />
                                    <span className="truncate max-w-[135px] md:max-w-[230px] 2xl:max-w-[320px] leading-normal">{compareTarget.name}</span>
                                    <span className="hidden 2xl:inline text-xs font-mono text-muted-foreground shrink-0">{compareTarget.symbol}</span>
                                </>
                            )}
                            {isCompareLoading ? (
                                <span className="inline-flex items-center gap-1 text-muted-foreground font-medium">
                                    <Loader2 className="size-3 animate-spin" />
                                    Lädt…
                                </span>
                            ) : compareError ? (
                                <span className="text-rose-500 font-semibold">{compareError}</span>
                            ) : isCompareActive && compareOverlay.summary ? (
                                <span className="tabular-nums font-extrabold text-sky-600 dark:text-sky-300 whitespace-nowrap">
                                    {compareOverlay.summary.compareLastPct >= 0 ? '+' : ''}{compareOverlay.summary.compareLastPct.toFixed(2)} %
                                </span>
                            ) : null}
                        </div>
                        {isCompareActive && compareOverlay.summary && (
                            <span
                                className="h-7 inline-flex items-center justify-center gap-1 px-2 py-0 rounded-md border border-slate-400/35 bg-slate-500/15 text-foreground dark:text-slate-100 font-bold tabular-nums leading-none whitespace-nowrap"
                                title={`Abstand · ${stockSymbol || stockName || 'Hauptkurve'} minus ${compareTarget.name}: ${compareOverlay.summary.spreadPct >= 0 ? '+' : ''}${compareOverlay.summary.spreadPct.toFixed(2)} %`}
                            >
                                <span className="hidden sm:inline text-muted-foreground font-semibold">Abstand</span>
                                <span className="sm:hidden text-muted-foreground font-semibold">Diff</span>
                                <span>{compareOverlay.summary.spreadPct >= 0 ? '+' : ''}{compareOverlay.summary.spreadPct.toFixed(2)} %</span>
                            </span>
                        )}
                        {onOpenCompareSymbol && (
                            <button
                                type="button"
                                onClick={() => onOpenCompareSymbol({
                                    symbol: compareTarget.symbol,
                                    name: compareTarget.name,
                                    currency: compareCurrency || compareTarget.currency || 'USD',
                                })}
                                className="h-7 inline-flex items-center justify-center gap-1 px-2.5 py-0 rounded-md border border-sky-500/45 bg-sky-500/15 hover:bg-sky-500/25 text-xs font-bold leading-none text-sky-600 dark:text-sky-300 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                                title={`${compareTarget.name} · ${compareTarget.symbol} direkt in der Detailansicht öffnen`}
                            >
                                <span className="font-mono">{compareTarget.symbol}</span>
                                <span className="hidden sm:inline">öffnen</span>
                                <ArrowUpRight className="size-3.5 shrink-0" />
                            </button>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-1.5 w-full sm:w-auto sm:shrink-0 sm:ml-auto min-w-0 max-w-full">
                        {selectedRange === '1D' && isCompareActive && compareOverlay.summary && (
                            <div
                                className="h-7 inline-flex items-center p-0.5 rounded-md border border-border/80 bg-background/70 min-w-0 max-w-full overflow-x-auto overflow-y-hidden scroller-none"
                                title="Zeitachsen-Synchronisierung im 1D-Vergleich umschalten"
                            >
                                <button
                                    type="button"
                                    onClick={() => setCompareTimeMode('sync')}
                                    className={cn(
                                        "h-full inline-flex items-center justify-center px-1 sm:px-1.5 2xl:px-2 py-0 rounded text-xs font-bold leading-none transition-colors cursor-pointer whitespace-nowrap",
                                        compareOverlay.summary.activeTimeMode === 'sync'
                                            ? "bg-sky-600 text-white shadow-sm"
                                            : "text-muted-foreground hover:text-foreground"
                                    )}
                                    title="Echte Schweizer Uhrzeit synchronisiert (ganzer Tag inkl. US-Vorbörse & US-Abend)"
                                >
                                    Zeit-Sync
                                </button>
                                <button
                                    type="button"
                                    disabled={!compareOverlay.summary.hasPre10_1530Overlap}
                                    onClick={() => compareOverlay.summary?.hasPre10_1530Overlap && setCompareTimeMode('pre10_1530')}
                                    className={cn(
                                        "h-full inline-flex items-center justify-center px-1 sm:px-1.5 2xl:px-2 py-0 rounded text-xs font-bold leading-none transition-colors whitespace-nowrap",
                                        !compareOverlay.summary.hasPre10_1530Overlap
                                            ? "opacity-40 cursor-not-allowed text-muted-foreground"
                                            : compareOverlay.summary.activeTimeMode === 'pre10_1530'
                                                ? "bg-sky-600 text-white shadow-sm cursor-pointer"
                                                : "text-muted-foreground hover:text-foreground cursor-pointer"
                                    )}
                                    title={
                                        compareOverlay.summary.hasPre10_1530Overlap
                                            ? "Fokus US-Vorbörse 10:00 bis 15:30 Uhr gegen laufenden Europa-Chart · beide starten um 10:00 Uhr bei 0%"
                                            : "Keine gemeinsamen Kursdaten zwischen 10:00 und 15:30 Uhr verfügbar"
                                    }
                                >
                                    10:00–15:30
                                </button>
                                <button
                                    type="button"
                                    disabled={!compareOverlay.summary.hasUs1530Overlap}
                                    onClick={() => compareOverlay.summary?.hasUs1530Overlap && setCompareTimeMode('us1530')}
                                    className={cn(
                                        "h-full inline-flex items-center justify-center px-1 sm:px-1.5 2xl:px-2 py-0 rounded text-xs font-bold leading-none transition-colors whitespace-nowrap",
                                        !compareOverlay.summary.hasUs1530Overlap
                                            ? "opacity-40 cursor-not-allowed text-muted-foreground"
                                            : compareOverlay.summary.activeTimeMode === 'us1530'
                                                ? "bg-sky-600 text-white shadow-sm cursor-pointer"
                                                : "text-muted-foreground hover:text-foreground cursor-pointer"
                                    )}
                                    title={
                                        compareOverlay.summary.hasUs1530Overlap
                                            ? "Startet exakt um 15:30 Uhr bei 0% · Fokus auf Live-Handel Europa + USA 15:30–17:30 Uhr"
                                            : "Keine gemeinsamen Kursdaten ab 15:30 Uhr verfügbar"
                                    }
                                >
                                    Ab 15:30
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setCompareTimeMode('session')}
                                    className={cn(
                                        "h-full inline-flex items-center justify-center px-1 sm:px-1.5 2xl:px-2 py-0 rounded text-xs font-bold leading-none transition-colors cursor-pointer whitespace-nowrap",
                                        compareOverlay.summary.activeTimeMode === 'session'
                                            ? "bg-sky-600 text-white shadow-sm"
                                            : "text-muted-foreground hover:text-foreground"
                                    )}
                                    title="Zeitachsen-Sync aus · legt beide regulären Börsenstarts links auf 0% übereinander"
                                >
                                    Ohne Sync
                                </button>
                            </div>
                        )}
                        {hasDifferentCompareCurrencies && isCompareActive && compareOverlay.summary && (
                            <button
                                type="button"
                                onClick={() => setNormalizeCompareToCHF((prev) => !prev)}
                                className={cn(
                                    "h-7 inline-flex items-center justify-center gap-1.5 px-2.5 py-0 rounded-md border text-xs font-bold leading-none transition-colors cursor-pointer shrink-0 whitespace-nowrap",
                                    compareOverlay.summary.isFxNormalized
                                        ? "bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border-emerald-500/45"
                                        : "bg-background/80 hover:bg-muted text-muted-foreground hover:text-foreground border-slate-300 dark:border-slate-700/80"
                                )}
                                title={(() => {
                                    const s = compareOverlay.summary!;
                                    if (s.isFxNormalized) {
                                        const fxNotes: string[] = [];
                                        if (s.primaryFxShiftPct !== null) {
                                            fxNotes.push(`${primaryCurNorm} → CHF ${s.primaryFxShiftPct >= 0 ? '+' : ''}${s.primaryFxShiftPct.toFixed(2)} %`);
                                        }
                                        if (s.compareFxShiftPct !== null) {
                                            fxNotes.push(`${compareCurNorm} → CHF ${s.compareFxShiftPct >= 0 ? '+' : ''}${s.compareFxShiftPct.toFixed(2)} %`);
                                        }
                                        return `Beide Kurven mit historischen Wechselkursen in CHF normiert${fxNotes.length > 0 ? ` · ${fxNotes.join(' · ')}` : ''} · Klick für Originalwährung`;
                                    }
                                    return `Zeigt Kurven in Originalwährung · ${primaryCurNorm} vs. ${compareCurNorm} · Klick für faire CHF-Normierung`;
                                })()}
                            >
                                {isCompareFxLoading ? (
                                    <>
                                        <Loader2 className="size-3 animate-spin shrink-0" />
                                        <span>CHF lädt…</span>
                                    </>
                                ) : compareOverlay.summary.isFxNormalized ? (
                                    <span>In CHF normiert</span>
                                ) : (
                                    <span>{primaryCurNorm} vs. {compareCurNorm}</span>
                                )}
                            </button>
                        )}
                        {selectedRange !== '1D' && isCompareActive && compareOverlay.summary && !hasDifferentCompareCurrencies && (
                            <span className="text-xs text-muted-foreground hidden md:inline whitespace-nowrap">
                                Normiert ab Start 0 % · {primaryCurNorm || displayCurrency}
                            </span>
                        )}
                        <InfoHelp
                            title="Prozent-Vergleich · Schritt-für-Schritt-Anleitung für Schweizer Anleger"
                            header={renderCompareQuickFormula}
                            items={COMPARE_SWISS_GUIDE_ITEMS}
                            buttonClassName="h-7 inline-flex items-center justify-center gap-1 px-2 py-0 rounded-md border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-xs font-bold leading-none text-sky-600 dark:text-sky-300 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                            trigger={
                                <>
                                    <HelpCircle className="size-3.5 shrink-0" />
                                    <span className="hidden sm:inline">Anleitung</span>
                                </>
                            }
                        />
                        <button
                            type="button"
                            onClick={handleClearCompare}
                            className="h-7 inline-flex items-center justify-center gap-1 px-2 2xl:px-2.5 py-0 rounded-md border border-border/80 bg-background/80 hover:bg-rose-500/15 hover:text-rose-500 hover:border-rose-500/40 text-xs font-semibold leading-none text-muted-foreground transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                            title="Vergleich ausblenden"
                        >
                            <X className="size-3.5 shrink-0" />
                            <span className="hidden 2xl:inline">Schliessen</span>
                        </button>
                    </div>
                </div>
            )}

            {/* Compact Fairer Wert · Dividende Summary Strip (when active or error) */}
            {(isDivFairValueActive || (showDivFairValue && divFvLoading) || divFvError) && !compareTarget && (
                <div className="mb-1.5 px-2.5 py-1 rounded-lg border border-violet-300/80 dark:border-violet-500/40 bg-violet-50/70 dark:bg-violet-950/20 flex flex-wrap items-center justify-between gap-2 text-xs">
                    {divFvError ? (
                        <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-semibold">
                            <TriangleAlert className="size-3.5 shrink-0" />
                            <span>{divFvError}</span>
                        </div>
                    ) : divFvLoading ? (
                        <div className="flex items-center gap-2 text-violet-700 dark:text-violet-300 font-semibold">
                            <Loader2 className="size-3.5 shrink-0 animate-spin" />
                            <span>Lade 10J-Dividenden-Historie für Fairen Wert...</span>
                        </div>
                    ) : divFairValueModel ? (() => {
                        const fvNow = divFairValueModel.currentFairValue * conversionRate;
                        const gapPct = fvNow > 0 && effectiveCurrentPrice > 0
                            ? ((effectiveCurrentPrice - fvNow) / fvNow) * 100
                            : divFairValueModel.currentGapPct;
                        const isUnder = gapPct <= -5;
                        const isOver = gapPct >= 5;
                        const statusLabel = isUnder
                            ? 'unterbewertet'
                            : isOver
                                ? 'überbewertet'
                                : 'fair bewertet';
                        const fvSpread = evaluateFairValueSpread(fvNow, effectiveFairValue, { isVolatileDividend: divFairValueModel.isVolatileDividend });
                        const entryScore = evaluateDividendEntryScore(effectiveCurrentPrice, fvNow, effectiveFairValue, { isVolatileDividend: divFairValueModel.isVolatileDividend });
                        return (
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                <span className="inline-flex items-center gap-1.5 font-bold text-foreground">
                                    <span className="size-2.5 rounded-full bg-violet-500 shrink-0" />
                                    <span className="text-violet-700 dark:text-violet-300">Fairer Wert · Dividende</span>
                                    <span className="font-mono tabular-nums text-violet-700 dark:text-violet-300">
                                        {formatCurrency(fvNow, displayCurrency, false)}
                                    </span>
                                </span>
                                <span className={cn(
                                    "h-7 px-2.5 py-0 rounded-md border text-xs font-bold tabular-nums whitespace-nowrap inline-flex items-center leading-normal",
                                    isUnder
                                        ? "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/40"
                                        : isOver
                                            ? "bg-rose-100 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-500/40"
                                            : "bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/40"
                                )}>
                                    {gapPct > 0 ? '+' : ''}{gapPct.toFixed(1)} % · {statusLabel}
                                </span>
                                <span className="text-muted-foreground font-medium tabular-nums whitespace-nowrap">
                                    Akt. Div.-Rendite <strong className="text-foreground">{divFairValueModel.currentYieldPct.toFixed(2)} %</strong>
                                    {' '}·{' '}
                                    <span className="font-bold text-violet-700 dark:text-violet-300">
                                        Ø {Math.round(divFairValueModel.calibrationYears)}J {divFairValueModel.fairYieldPct.toFixed(2)} %
                                    </span>
                                </span>
                                {entryScore && (
                                    <div className="relative group/score inline-flex">
                                        <span
                                            className={cn(
                                                "h-7 px-2.5 py-0 rounded-md border text-xs font-bold tabular-nums whitespace-nowrap inline-flex items-center leading-normal cursor-help",
                                                entryScore.tone === 'green'
                                                    ? "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/40"
                                                    : entryScore.tone === 'yellow'
                                                        ? "bg-amber-100 dark:bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-500/40"
                                                        : entryScore.tone === 'red'
                                                            ? "bg-rose-100 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-500/40"
                                                            : "bg-sky-100 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-300 dark:border-sky-500/40"
                                            )}
                                        >
                                            Score {entryScore.score} · {entryScore.label}
                                        </span>
                                        <div className="hidden group-hover/score:block pointer-events-none absolute left-0 top-full mt-1.5 z-50 w-[360px] rounded-xl border border-slate-300 dark:border-slate-700/90 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl p-3 space-y-2.5 text-xs">
                                            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-700/70">
                                                <span className="font-bold text-slate-900 dark:text-white whitespace-nowrap">Gesamt-Score</span>
                                                <span
                                                    className={cn(
                                                        "font-mono font-bold tabular-nums whitespace-nowrap",
                                                        entryScore.tone === 'green'
                                                            ? "text-emerald-700 dark:text-emerald-400"
                                                            : entryScore.tone === 'yellow'
                                                                ? "text-amber-700 dark:text-amber-400"
                                                                : entryScore.tone === 'red'
                                                                    ? "text-rose-700 dark:text-rose-400"
                                                                    : "text-sky-700 dark:text-sky-400"
                                                    )}
                                                >
                                                    {entryScore.score} von 100 Pkt.
                                                </span>
                                            </div>
                                            <div className="space-y-1">
                                                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Zusammensetzung</div>
                                                <div className="grid grid-cols-[1fr_62px_76px] items-center gap-x-2 tabular-nums">
                                                    <span className="text-slate-700 dark:text-slate-300 whitespace-nowrap">Kurs unter Div. Fairer Wert</span>
                                                    <span className="font-mono text-right whitespace-nowrap text-slate-500 dark:text-slate-400">max. 30</span>
                                                    <span className="font-mono font-bold text-right whitespace-nowrap text-slate-900 dark:text-white">+{entryScore.divPoints} Pkt.</span>
                                                </div>
                                                <div className="grid grid-cols-[1fr_62px_76px] items-center gap-x-2 tabular-nums">
                                                    <span className="text-slate-700 dark:text-slate-300 whitespace-nowrap">Kurs unter {fvTheme.labelPrefix}</span>
                                                    <span className="font-mono text-right whitespace-nowrap text-slate-500 dark:text-slate-400">max. 30</span>
                                                    <span className="font-mono font-bold text-right whitespace-nowrap text-slate-900 dark:text-white">+{entryScore.epsPoints} Pkt.</span>
                                                </div>
                                                <div className="grid grid-cols-[1fr_62px_76px] items-center gap-x-2 tabular-nums">
                                                    <span className="text-slate-700 dark:text-slate-300 whitespace-nowrap">Einigkeit beider Modelle</span>
                                                    <span className="font-mono text-right whitespace-nowrap text-slate-500 dark:text-slate-400">max. 40</span>
                                                    <span className="font-mono font-bold text-right whitespace-nowrap text-slate-900 dark:text-white">+{entryScore.trustPoints} Pkt.</span>
                                                </div>
                                                <div className="grid grid-cols-[1fr_62px_76px] items-center gap-x-2 pt-1.5 mt-1 border-t border-slate-200 dark:border-slate-700/70 tabular-nums">
                                                    <span className="font-bold text-slate-900 dark:text-white whitespace-nowrap">{entryScore.label}</span>
                                                    <span className="font-mono text-right whitespace-nowrap text-slate-500 dark:text-slate-400">max. 100</span>
                                                    <span
                                                        className={cn(
                                                            "font-mono font-bold text-right whitespace-nowrap",
                                                            entryScore.tone === 'green'
                                                                ? "text-emerald-700 dark:text-emerald-400"
                                                                : entryScore.tone === 'yellow'
                                                                    ? "text-amber-700 dark:text-amber-400"
                                                                    : entryScore.tone === 'red'
                                                                        ? "text-rose-700 dark:text-rose-400"
                                                                        : "text-sky-700 dark:text-sky-400"
                                                        )}
                                                    >
                                                        = {entryScore.score} Pkt.
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="pt-2 border-t border-slate-200 dark:border-slate-700/70 space-y-1">
                                                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Stufen 0 bis 100</div>
                                                {[
                                                    { range: '0 bis 24', text: 'Teuer · Kein Kauf', cls: 'text-rose-700 dark:text-rose-400', activeBg: 'bg-rose-500/15' },
                                                    { range: '25 bis 49', text: 'Kein Schnäppchen', cls: 'text-amber-700 dark:text-amber-400', activeBg: 'bg-amber-500/15' },
                                                    { range: '50 bis 74', text: 'Prüfen · Halten', cls: 'text-sky-700 dark:text-sky-400', activeBg: 'bg-sky-500/15' },
                                                    { range: '75 bis 100', text: 'Stark · Top-Einstieg', cls: 'text-emerald-700 dark:text-emerald-400', activeBg: 'bg-emerald-500/15' }
                                                ].map((row) => {
                                                    const isCurrent = entryScore.rangeLabel === row.range;
                                                    return (
                                                        <div
                                                            key={row.range}
                                                            className={cn(
                                                                "flex items-center justify-between gap-2 -mx-1.5 px-1.5 py-0.5 rounded tabular-nums",
                                                                isCurrent && cn(row.activeBg, "font-bold")
                                                            )}
                                                        >
                                                            <span className={cn(isCurrent ? "text-slate-900 dark:text-white font-bold" : "text-slate-600 dark:text-slate-400")}>
                                                                {row.text}
                                                            </span>
                                                            <span className={cn("font-mono font-semibold text-right whitespace-nowrap", row.cls)}>{row.range} Pkt.</span>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    </div>
                                )}
                                {fvSpread && effectiveFairValue && (
                                    <div className="relative group/gap inline-flex">
                                        <button
                                            type="button"
                                            onClick={() => setShowFairValueSpreadMeasure(prev => !prev)}
                                            className={cn(
                                                "h-7 px-2.5 py-0 rounded-md border text-xs font-bold tabular-nums whitespace-nowrap inline-flex items-center gap-1 leading-normal transition-all cursor-pointer",
                                                fvSpread.tone === 'green'
                                                    ? "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/40 hover:bg-emerald-200/70 dark:hover:bg-emerald-500/25"
                                                    : fvSpread.tone === 'yellow'
                                                        ? "bg-amber-100 dark:bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-500/40 hover:bg-amber-200/70 dark:hover:bg-amber-500/25"
                                                        : fvSpread.tone === 'red'
                                                            ? "bg-rose-100 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-500/40 hover:bg-rose-200/70 dark:hover:bg-rose-500/25"
                                                            : "bg-sky-100 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-300 dark:border-sky-500/40 hover:bg-sky-200/70 dark:hover:bg-sky-500/25",
                                                !showFairValueSpreadMeasure && "opacity-60"
                                            )}
                                        >
                                            <span>↕ Modell-Gap {fvSpread.diffPct > 0 ? '+' : ''}{fvSpread.diffPct.toFixed(1)} % · {fvSpread.shortLabel}</span>
                                        </button>
                                        <div className="hidden group-hover/gap:block pointer-events-none absolute left-0 top-full mt-1.5 z-50 w-[360px] rounded-xl border border-slate-300 dark:border-slate-700/90 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl p-3 space-y-2.5 text-xs">
                                            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-700/70">
                                                <span className="font-bold text-slate-900 dark:text-white whitespace-nowrap">Modell-Gap</span>
                                                <span
                                                    className={cn(
                                                        "font-mono font-bold tabular-nums whitespace-nowrap",
                                                        fvSpread.tone === 'green'
                                                            ? "text-emerald-700 dark:text-emerald-400"
                                                            : fvSpread.tone === 'yellow'
                                                                ? "text-amber-700 dark:text-amber-400"
                                                                : fvSpread.tone === 'red'
                                                                    ? "text-rose-700 dark:text-rose-400"
                                                                    : "text-sky-700 dark:text-sky-400"
                                                    )}
                                                >
                                                    {fvSpread.shortLabel} · {fvSpread.diffPct > 0 ? '+' : ''}{fvSpread.diffPct.toFixed(1)} %
                                                </span>
                                            </div>
                                            <div className="space-y-1 tabular-nums">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-slate-600 dark:text-slate-400">Div. Fairer Wert</span>
                                                    <span className="font-mono font-bold text-violet-700 dark:text-violet-300">{formatCurrency(fvNow, displayCurrency, false)}</span>
                                                </div>
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-slate-600 dark:text-slate-400">{fvTheme.labelPrefix}</span>
                                                    <span className="font-mono font-bold text-sky-700 dark:text-sky-300">{formatCurrency(effectiveFairValue, displayCurrency, false)}</span>
                                                </div>
                                                <div className="flex items-center justify-between gap-2 pt-1 mt-1 border-t border-slate-200 dark:border-slate-700/70">
                                                    <span className="font-bold text-slate-900 dark:text-white">Abstand</span>
                                                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                                                        {fvSpread.diffAbs > 0 ? '+' : ''}{formatCurrency(fvSpread.diffAbs, displayCurrency, false)}
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="pt-2 border-t border-slate-200 dark:border-slate-700/70 space-y-1">
                                                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Stufen Modell-Gap</div>
                                                {[
                                                    { key: 'green', range: '0 % bis 20 %', text: 'Stimmig · hohe Sicherheit', cls: 'text-emerald-700 dark:text-emerald-400', activeBg: 'bg-emerald-500/15' },
                                                    { key: 'yellow', range: '21 % bis 45 %', text: 'Vorsicht · Gewinn prüfen', cls: 'text-amber-700 dark:text-amber-400', activeBg: 'bg-amber-500/15' },
                                                    { key: 'red', range: 'ab 46 %', text: 'Risiko · grosse Schere', cls: 'text-rose-700 dark:text-rose-400', activeBg: 'bg-rose-500/15' },
                                                    { key: 'blue', range: 'ab -21 %', text: 'Wachstum · höhere Gewinne', cls: 'text-sky-700 dark:text-sky-400', activeBg: 'bg-sky-500/15' }
                                                ].map((row) => {
                                                    const isCurrent = !divFairValueModel.isVolatileDividend && fvSpread.tone === row.key;
                                                    return (
                                                        <div
                                                            key={row.key}
                                                            className={cn(
                                                                "flex items-center justify-between gap-2 -mx-1.5 px-1.5 py-0.5 rounded tabular-nums",
                                                                isCurrent && cn(row.activeBg, "font-bold")
                                                            )}
                                                        >
                                                            <span className={cn(isCurrent ? "text-slate-900 dark:text-white font-bold" : "text-slate-600 dark:text-slate-400")}>
                                                                {row.text}
                                                            </span>
                                                            <span className={cn("font-mono font-semibold text-right whitespace-nowrap", row.cls)}>{row.range}</span>
                                                        </div>
                                                    );
                                                })}
                                                {divFairValueModel.isVolatileDividend && (
                                                    <div className="flex items-center justify-between gap-2 -mx-1.5 px-1.5 py-0.5 rounded bg-amber-500/15 font-bold">
                                                        <span className="text-slate-900 dark:text-white">Stark schwankende Dividende</span>
                                                        <span className="font-mono font-semibold text-right whitespace-nowrap text-amber-700 dark:text-amber-400">Zyklisch</span>
                                                    </div>
                                                )}
                                            </div>
                                            <p className="text-slate-600 dark:text-slate-400 leading-relaxed pt-1 border-t border-slate-200 dark:border-slate-700/70">
                                                Klick schaltet die Mess-Linie im Chart ein oder aus.
                                            </p>
                                        </div>
                                    </div>
                                )}
                            </div>
                        );
                    })() : null}

                    <div className="flex items-center gap-1.5 ml-auto shrink-0">
                        {isDivFairValueActive && (
                            <>
                                <div
                                    className="h-7 inline-flex items-center p-0.5 rounded-md border border-slate-300 dark:border-slate-700/80 bg-background/80 shrink-0"
                                    title="Berechnungsbasis der durchschnittlichen Dividendenrendite zwischen 5 Jahren und 10 Jahren umschalten"
                                >
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setDivFvWindowYears(5);
                                            if (selectedRange !== '5Y') handleRangeChange('5Y');
                                        }}
                                        className={cn(
                                            "h-full inline-flex items-center justify-center px-2 py-0 rounded text-xs font-bold leading-normal transition-colors cursor-pointer whitespace-nowrap",
                                            divFvWindowYears === 5
                                                ? "bg-violet-500/20 text-violet-700 dark:text-violet-300 border border-violet-400/60"
                                                : "text-muted-foreground hover:text-foreground border border-transparent"
                                        )}
                                    >
                                        Ø 5J
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setDivFvWindowYears(10);
                                            if (selectedRange !== '10Y') handleRangeChange('10Y');
                                        }}
                                        className={cn(
                                            "h-full inline-flex items-center justify-center px-2 py-0 rounded text-xs font-bold leading-normal transition-colors cursor-pointer whitespace-nowrap",
                                            divFvWindowYears === 10
                                                ? "bg-violet-500/20 text-violet-700 dark:text-violet-300 border border-violet-400/60"
                                                : "text-muted-foreground hover:text-foreground border border-transparent"
                                        )}
                                    >
                                        Ø 10J
                                    </button>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setShowDivFairValueBand(prev => !prev)}
                                    className={cn(
                                        "h-7 inline-flex items-center justify-center gap-1 px-2.5 py-0 rounded-md border text-xs font-bold leading-normal transition-colors cursor-pointer whitespace-nowrap",
                                        showDivFairValueBand
                                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-400/60 hover:bg-emerald-500/25"
                                            : "bg-background/80 text-muted-foreground border-slate-300 dark:border-slate-700/80 hover:text-foreground"
                                    )}
                                    title="Unterbewertungs- und Überbewertungs-Korridor um ±25 % ein- oder ausblenden"
                                >
                                    <span>±25 %-Band</span>
                                </button>
                            </>
                        )}
                        <button
                            type="button"
                            onClick={() => {
                                setShowDivFairValue(false);
                                setDivFvError(null);
                            }}
                            className="h-7 inline-flex items-center justify-center gap-1 px-2 py-0 rounded-md border border-slate-300 dark:border-slate-700/80 bg-background/80 hover:bg-rose-500/15 hover:text-rose-500 hover:border-rose-500/40 text-xs font-semibold leading-normal text-muted-foreground transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                            title="Fairer Wert ausblenden"
                        >
                            <X className="size-3.5 shrink-0" />
                            <span className="hidden sm:inline">Schliessen</span>
                        </button>
                    </div>
                </div>
            )}

            <div
                ref={chartBoxRef}
                className={cn(
                    "relative w-full min-w-0",
                    isFullscreen
                        ? "flex-1 w-full min-h-0 min-w-0"
                        : ((isCompareActive && compareTarget) || isDivFairValueActive || (showDivFairValue && divFvLoading) || divFvError)
                            ? "h-[310px] sm:h-[460px] md:h-[520px] lg:h-[clamp(290px,calc(100dvh_-_334px),720px)] xl:h-[clamp(305px,calc(100dvh_-_308px),850px)] 2xl:h-[clamp(305px,calc(100dvh_-_284px),850px)] [@media(max-height:520px)]:h-[185px] min-h-[175px]"
                            : positionMetricsElement
                                ? "h-[350px] sm:h-[520px] md:h-[580px] lg:h-[clamp(290px,calc(100dvh_-_306px),740px)] xl:h-[clamp(320px,calc(100dvh_-_280px),850px)] 2xl:h-[clamp(340px,calc(100dvh_-_264px),870px)] [@media(max-height:520px)]:h-[205px] min-h-[185px]"
                                : "h-[350px] sm:h-[520px] md:h-[580px] lg:h-[clamp(300px,calc(100dvh_-_282px),760px)] xl:h-[clamp(340px,calc(100dvh_-_256px),880px)] 2xl:h-[clamp(360px,calc(100dvh_-_234px),900px)] [@media(max-height:520px)]:h-[205px] min-h-[185px]"
                )}
            >
                {/* Tablet & 1440px Dynamic Hover Overlay (< 2xl fallback, top-right inside chart) */}
                {hoveredData && (
                    <div className="hidden sm:flex 2xl:hidden items-center gap-3.5 text-sm z-20 pointer-events-none absolute top-1 right-14 bg-background/85 dark:bg-slate-950/85 backdrop-blur-xs border border-border/60 rounded-lg px-3 py-1 shadow-sm">
                        <div className="flex flex-col items-start leading-tight">
                            <span className="font-bold text-sm text-foreground whitespace-nowrap">
                                {(() => {
                                    const d = new Date(hoveredData.date);
                                    const weekday = d.toLocaleDateString('de-DE', { weekday: 'short' });
                                    const dateStr = d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
                                    return `${weekday} ${dateStr}`;
                                })()}
                            </span>
                            <span className="text-xs font-semibold text-muted-foreground">
                                {new Date(hoveredData.date).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                        </div>
                        <div className="h-7 w-px bg-border" />
                        {isCompareActive && compareTarget ? (
                            <>
                                <div className="flex flex-col items-start leading-tight">
                                    {hoveredData.plotValue !== undefined && hoveredData.plotValue !== null ? (
                                        <>
                                            <div className="flex items-center gap-1.5">
                                                <div className={cn("size-2 rounded-full shrink-0 shadow-sm", isPositive ? "bg-green-500" : "bg-red-500")} />
                                                <span className={cn(
                                                    "font-bold text-sm tabular-nums whitespace-nowrap",
                                                    hoveredData.plotValue >= 0 ? "text-green-600 dark:text-green-400" : "text-rose-500"
                                                )}>
                                                    {hoveredData.plotValue >= 0 ? '+' : ''}{hoveredData.plotValue.toFixed(2)}%
                                                </span>
                                                <span className="text-xs font-semibold tabular-nums text-muted-foreground whitespace-nowrap">
                                                    · {formatCurrency(hoveredData.value, displayCurrency, false)}
                                                </span>
                                            </div>
                                            <span className="text-xs font-semibold text-muted-foreground truncate max-w-[180px]">
                                                {stockSymbol || stockName || 'Kurs'}
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <div className="flex items-center gap-1.5">
                                                <div className="size-2 rounded-full bg-slate-400 shrink-0" />
                                                <span className="font-bold text-xs text-muted-foreground whitespace-nowrap">
                                                    Börsenschluss
                                                </span>
                                            </div>
                                            <span className="text-xs font-semibold text-muted-foreground truncate max-w-[180px]">
                                                {stockSymbol || stockName || 'Kurs'}
                                            </span>
                                        </>
                                    )}
                                </div>
                                {hoveredData.comparePlotValue !== undefined && hoveredData.comparePlotValue !== null && (
                                    <>
                                        <div className="h-7 w-px bg-border" />
                                        <div className="flex flex-col items-start leading-tight">
                                            <div className="flex items-center gap-1.5">
                                                <div className="size-2 rounded-full bg-sky-400 shrink-0 shadow-sm" />
                                                <span className="font-bold text-sm tabular-nums text-sky-500 dark:text-sky-300 whitespace-nowrap">
                                                    {hoveredData.comparePlotValue >= 0 ? '+' : ''}{hoveredData.comparePlotValue.toFixed(2)}%
                                                </span>
                                                {hoveredData.compareRawValue !== undefined && hoveredData.compareRawValue !== null && (
                                                    <span className="text-xs font-semibold tabular-nums text-muted-foreground whitespace-nowrap">
                                                        · {formatCurrency(hoveredData.compareRawValue, compareCurrency, false)}
                                                    </span>
                                                )}
                                            </div>
                                            <span className="text-xs font-semibold text-sky-600 dark:text-sky-400 truncate max-w-[230px]">
                                                {compareTarget.name}
                                                {compareOverlay.summary?.usedSessionFallback && hoveredData.compareDate
                                                    ? ` · ${new Date(hoveredData.compareDate).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
                                                    : hoveredData.compareSession === 'pre'
                                                        ? ' · US-Vorbörse'
                                                        : hoveredData.compareSession === 'post'
                                                            ? ' · US-Nachbörse'
                                                            : ''}
                                            </span>
                                        </div>
                                        {hoveredData.plotValue !== undefined && hoveredData.plotValue !== null && (
                                            <>
                                                <div className="h-7 w-px bg-border" />
                                                <div className="flex flex-col items-start leading-tight">
                                                    {(() => {
                                                        const spread = hoveredData.plotValue - hoveredData.comparePlotValue;
                                                        return (
                                                            <span className="font-bold text-sm tabular-nums whitespace-nowrap text-foreground dark:text-slate-100">
                                                                {spread >= 0 ? '+' : ''}{spread.toFixed(2)}%
                                                            </span>
                                                        );
                                                    })()}
                                                    <span className="text-xs font-semibold text-muted-foreground">Abstand</span>
                                                </div>
                                            </>
                                        )}
                                    </>
                                )}
                            </>
                        ) : (
                            <>
                                <div className="flex flex-col items-start leading-tight">
                                    <div className="flex items-center gap-1.5">
                                        <div className={cn("size-2 rounded-full shrink-0 shadow-sm", isPositive ? "bg-green-500" : "bg-red-500")} />
                                        <span className="font-bold text-sm tabular-nums text-foreground whitespace-nowrap">
                                            {formatCurrency(hoveredData.value, displayCurrency, false)}
                                        </span>
                                    </div>
                                    <span className={cn(
                                        "text-xs font-bold",
                                        hoveredData.session === 'pre'
                                            ? "text-amber-500"
                                            : hoveredData.session === 'post'
                                                ? "text-indigo-400"
                                                : isPositive
                                                    ? "text-green-500"
                                                    : "text-red-500"
                                    )}>
                                        {hoveredData.session === 'pre'
                                            ? 'Kurs · Vorbörse'
                                            : hoveredData.session === 'post'
                                                ? 'Kurs · Nachbörse'
                                                : 'Kurs'}
                                    </span>
                                </div>
                                {!['1D', '1W', '1M'].includes(selectedRange) &&
                                    typeof hoveredData.high === 'number' &&
                                    typeof hoveredData.low === 'number' &&
                                    (Math.abs(hoveredData.high - hoveredData.value) > 0.001 || Math.abs(hoveredData.low - hoveredData.value) > 0.001) && (
                                    <>
                                        <div className="h-7 w-px bg-border" />
                                        <div className="flex flex-col items-start leading-tight tabular-nums text-xs">
                                            <span className="font-bold text-foreground whitespace-nowrap">
                                                <span className="text-emerald-500 dark:text-emerald-400 mr-1">H:</span>
                                                {formatCurrency(hoveredData.high, displayCurrency, false)}
                                            </span>
                                            <span className="font-bold text-foreground whitespace-nowrap">
                                                <span className="text-rose-500 dark:text-rose-400 mr-1">T:</span>
                                                {formatCurrency(hoveredData.low, displayCurrency, false)}
                                            </span>
                                        </div>
                                    </>
                                )}
                                {isDivFairValueActive && hoveredData.divFairValue && hoveredData.divFairValue > 0 && (
                                    <>
                                        <div className="h-7 w-px bg-border" />
                                        <div className="flex flex-col items-start leading-tight">
                                            <div className="flex items-center gap-1.5">
                                                <div className="size-2 rounded-full bg-violet-500 shadow-sm shrink-0" />
                                                <span className="font-bold text-sm tabular-nums text-foreground whitespace-nowrap">
                                                    {formatCurrency(hoveredData.divFairValue, displayCurrency, false)}
                                                </span>
                                                {typeof hoveredData.divGapPct === 'number' && Number.isFinite(hoveredData.divGapPct) && (
                                                    <span className={cn(
                                                        "font-bold text-sm tabular-nums whitespace-nowrap",
                                                        hoveredData.divGapPct <= 0 ? "text-emerald-500" : "text-rose-500"
                                                    )}>
                                                        {hoveredData.divGapPct > 0 ? '+' : ''}{hoveredData.divGapPct.toFixed(1)} %
                                                    </span>
                                                )}
                                            </div>
                                            <span className="text-xs text-violet-500 dark:text-violet-400 font-bold whitespace-nowrap">
                                                Fairer Wert
                                                {typeof hoveredData.divYieldPct === 'number' && hoveredData.divYieldPct > 0
                                                    ? ` · Rendite ${hoveredData.divYieldPct.toFixed(2)} %`
                                                    : ''}
                                            </span>
                                        </div>
                                    </>
                                )}
                                {hoveredData.sma200 && (
                                    <>
                                        <div className="h-7 w-px bg-border" />
                                        <div className="flex flex-col items-start leading-tight">
                                            <div className="flex items-center gap-1.5">
                                                <div className="size-2 rounded-full bg-amber-500 shadow-sm shrink-0" />
                                                <span className="font-bold text-sm tabular-nums text-foreground whitespace-nowrap">
                                                    {formatCurrency(hoveredData.sma200, displayCurrency, false)}
                                                </span>
                                                {(() => {
                                                    const diff = ((hoveredData.value - hoveredData.sma200) / hoveredData.sma200) * 100;
                                                    return (
                                                        <span className={cn(
                                                            "font-bold text-sm tabular-nums",
                                                            diff >= 0 ? "text-green-500" : "text-red-500"
                                                        )}>
                                                            {diff > 0 ? '+' : ''}{diff.toFixed(2)}%
                                                        </span>
                                                    );
                                                })()}
                                            </div>
                                            <span className="text-xs text-amber-500 font-bold">SMA 200</span>
                                        </div>
                                    </>
                                )}
                                {hoveredData.sma50 && (
                                    <>
                                        <div className="h-7 w-px bg-border" />
                                        <div className="flex flex-col items-start leading-tight">
                                            <div className="flex items-center gap-1.5">
                                                <div className="size-2 rounded-full bg-emerald-400 shadow-sm shrink-0" />
                                                <span className="font-bold text-sm tabular-nums text-foreground whitespace-nowrap">
                                                    {formatCurrency(hoveredData.sma50, displayCurrency, false)}
                                                </span>
                                                {(() => {
                                                    const diff50 = ((hoveredData.value - hoveredData.sma50) / hoveredData.sma50) * 100;
                                                    return (
                                                        <span className={cn(
                                                            "font-bold text-sm tabular-nums",
                                                            diff50 >= 0 ? "text-green-500" : "text-red-500"
                                                        )}>
                                                            {diff50 > 0 ? '+' : ''}{diff50.toFixed(2)}%
                                                        </span>
                                                    );
                                                })()}
                                            </div>
                                            <span className="text-xs text-emerald-400 font-bold">GD 50</span>
                                        </div>
                                    </>
                                )}
                            </>
                        )}
                    </div>
                )}
                {hasMounted && (
                    <ResponsiveContainer
                        key={isFullscreen ? 'fullscreen' : 'normal'}
                        width="100%"
                        height="100%"
                        debounce={50}
                        minWidth={1}
                        minHeight={1}
                    >
                        <AreaChart
                            data={chartDisplayData}
                            margin={{
                                top: 6,
                                right: 0,
                                left: 0,
                                bottom: 4
                            }}
                            onMouseMove={(data: any) => {
                                const pt = data?.activePayload?.[0]?.payload
                                    || (data?.activeLabel ? chartDisplayData.find((d: any) => d.date === data.activeLabel) : null);
                                if (pt && typeof pt.value === 'number' && Number.isFinite(pt.value)) {
                                    setHoveredData(pt);
                                } else {
                                    setHoveredData(null);
                                }
                            }}
                            onMouseLeave={() => setHoveredData(null)}
                            onClick={(data: any) => {
                                if (!isMeasureMode) return;
                                const now = Date.now();
                                if (now - lastMeasureClickRef.current < 250) return;
                                lastMeasureClickRef.current = now;

                                let point = data?.activePayload?.[0]?.payload;
                                if (!point && data?.activeLabel) {
                                    point = displayData.find(d => d.date === data.activeLabel)
                                        || chartDisplayData.find((d: any) => d.date === data.activeLabel);
                                }
                                if (point && (typeof point.value !== 'number' || !Number.isFinite(point.value))) {
                                    return;
                                }
                                if (!point && hoveredData) {
                                    point = displayData.find(d => d.date === hoveredData.date)
                                        || chartDisplayData.find(d => d.date === hoveredData.date)
                                        || hoveredData;
                                }

                                if (point && typeof point.value === 'number' && !Number.isNaN(point.value)) {
                                    const isHigh = maxPoint && point.date === maxPoint.date && Math.abs(point.value - maxPoint.extremumValue) < 0.0001;
                                    const isLow = minPoint && point.date === minPoint.date && Math.abs(point.value - minPoint.extremumValue) < 0.0001;
                                    const newPoint: MeasurePoint = {
                                        date: point.date,
                                        value: point.value,
                                        extremumType: isHigh ? 'high' : isLow ? 'low' : undefined,
                                        label: isHigh ? 'Hoch · H' : isLow ? 'Tief · T' : undefined
                                    };
                                    setMeasurePoints(prev => {
                                        if (prev.length >= 2) return [newPoint];
                                        if (prev.length === 1 && prev[0].date === newPoint.date) return prev;
                                        return [...prev, newPoint];
                                    });
                                }
                            }}
                            style={{ cursor: isMeasureMode ? 'crosshair' : 'default' }}
                        >
                            <defs>
                                <linearGradient id="colorValue" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor={isPositive ? "#22c55e" : "#ef4444"} stopOpacity={0.1} />
                                    <stop offset="95%" stopColor={isPositive ? "#22c55e" : "#ef4444"} stopOpacity={0} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" vertical={true} opacity={0.1} />
                            <XAxis
                                dataKey="date"
                                height={22}
                                hide={false}
                                tick={(props: any) => {
                                    const { x, y, payload, index, visibleTicksCount, viewBox } = props;
                                    if (!payload || payload.value === undefined) return <g />;
                                    const label = formatXAxisTick(String(payload.value));
                                    const numX = Number(x) || 0;
                                    const numY = Number(y) || 0;
                                    const chartRight = viewBox && typeof viewBox.x === 'number' && typeof viewBox.width === 'number'
                                        ? viewBox.x + viewBox.width
                                        : Infinity;
                                    const isLeftEdge = index === 0 && numX < 38;
                                    const isRightEdge = visibleTicksCount > 1 && index === visibleTicksCount - 1 && (chartRight - numX) < 34;
                                    const textAnchor = isLeftEdge ? 'start' : isRightEdge ? 'end' : 'middle';
                                    const drawX = isLeftEdge ? Math.max(4, numX - 4) : isRightEdge ? Math.min(chartRight - 2, numX + 4) : numX;
                                    return (
                                        <text
                                            x={drawX}
                                            y={numY}
                                            dy="0.71em"
                                            textAnchor={textAnchor}
                                            fontSize={12}
                                            className="fill-slate-600 dark:fill-slate-200"
                                        >
                                            {label}
                                        </text>
                                    );
                                }}
                                tickLine={{ stroke: '#475569', strokeWidth: 1 }}
                                axisLine={{ stroke: '#475569', strokeWidth: 1 }}
                                padding={{ left: isNarrowPortrait ? 10 : 18, right: 12 }}
                                tickFormatter={formatXAxisTick}
                                ticks={(() => {
                                    if (chartDisplayData.length === 0) return undefined;

                                    const toLocalDayKey = (d: Date) =>
                                        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

                                    const toIsoWeekKey = (d: Date) => {
                                        const tmp = new Date(d.getFullYear(), d.getMonth(), d.getDate());
                                        const dayNum = (tmp.getDay() + 6) % 7; // Mon=0 .. Sun=6
                                        tmp.setDate(tmp.getDate() - dayNum + 3); // Thursday of ISO week
                                        const yearStart = new Date(tmp.getFullYear(), 0, 1);
                                        const weekNo = Math.ceil((((tmp.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
                                        return `${tmp.getFullYear()}-W${String(weekNo).padStart(2, '0')}`;
                                    };

                                    // 1D extended comparison (e.g. VWRA.L 09:05–17:30 + VT 17:30–22:00/02:00):
                                    // guarantee key session boundary timestamps (17:30 Börsenschluss, 22:00 US-Schluss, last point) appear cleanly on X-axis
                                    if (selectedRange === '1D' && isCompareActive && compareOverlay.summary?.primaryCloseDate) {
                                        const keyDates = [
                                            chartDisplayData[0].date,
                                            compareOverlay.summary.primaryCloseDate,
                                            compareOverlay.summary.comparePostStartDate,
                                            chartDisplayData[chartDisplayData.length - 1].date,
                                        ].filter((d): d is string => Boolean(d));

                                        const targetCount = isNarrowPortrait ? 6 : (isFullscreen ? 14 : 9);
                                        const stepIdx = Math.max(1, Math.floor(chartDisplayData.length / targetCount));
                                        const picked = new Set<string>(keyDates);
                                        const minGapMs = (isNarrowPortrait ? 75 : 42) * 60 * 1000;
                                        const keyMs = keyDates.map(d => new Date(d).getTime());

                                        for (let i = stepIdx; i < chartDisplayData.length - 1; i += stepIdx) {
                                            const dStr = chartDisplayData[i].date;
                                            const t = new Date(dStr).getTime();
                                            const tooCloseToKey = keyMs.some(km => Math.abs(t - km) < minGapMs);
                                            if (!tooCloseToKey) {
                                                picked.add(dStr);
                                            }
                                        }

                                        return Array.from(picked).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
                                    }

                                    if (displayData.length === 0) return undefined;

                                    const lastPoint = displayData[displayData.length - 1];
                                    const ensureLastPoint = (list: string[], minDaysDiff = 3) => {
                                        if (!lastPoint || list.length === 0) return list;
                                        const lastDayKey = toLocalDayKey(new Date(lastPoint.date));
                                        const alreadyHasLast = list.some(d => toLocalDayKey(new Date(d)) === lastDayKey);
                                        if (alreadyHasLast) return list;

                                        const lastTickTime = new Date(list[list.length - 1]).getTime();
                                        const diffDays = (new Date(lastPoint.date).getTime() - lastTickTime) / (1000 * 60 * 60 * 24);
                                        if (diffDays >= minDaysDiff) {
                                            return [...list, lastPoint.date];
                                        } else {
                                            const copy = [...list];
                                            copy[copy.length - 1] = lastPoint.date;
                                            return copy;
                                        }
                                    };

                                    // 1W: Every weekday (Mo–Fr) including holidays (e.g. Fr 25.12) & today (e.g. Di 29.12 before US open),
                                    // never creating a fake Saturday tick from Friday US after-hours crossing CET midnight
                                    if (selectedRange === '1W') {
                                        let dayStarts = weeklyCalendarOverlay.dayTicks;
                                        if (!dayStarts || dayStarts.length === 0) {
                                            const regularCandidates = displayData.filter(p => !p.session || p.session === 'regular');
                                            const tickSource = regularCandidates.length > 0 ? regularCandidates : displayData;
                                            const built: { date: string; dayKey: string; dayOfWeek: number; ms: number; isHoliday?: boolean; isTodayPending?: boolean }[] = [];
                                            const seenDays = new Set<string>();
                                            for (const point of tickSource) {
                                                const date = new Date(point.date);
                                                const dayKey = toLocalDayKey(date);
                                                if (!seenDays.has(dayKey)) {
                                                    seenDays.add(dayKey);
                                                    built.push({ date: point.date, dayKey, dayOfWeek: date.getDay(), ms: date.getTime() });
                                                }
                                            }
                                            dayStarts = built;
                                        }
                                        if (isNarrowPortrait && dayStarts.length > 4) {
                                            // Pick 4 cleanly spaced ticks on narrow iPhone portrait (0, ~33%, ~66%, last) so labels never collide
                                            const lastIdx = dayStarts.length - 1;
                                            const idx1 = Math.max(1, Math.round(lastIdx / 3));
                                            const idx2 = Math.min(lastIdx - 1, Math.round((lastIdx * 2) / 3));
                                            const chosen = Array.from(new Set([0, idx1, idx2, lastIdx])).sort((a, b) => a - b);
                                            return chosen.map(i => dayStarts![i].date);
                                        }
                                        const baseTicks = dayStarts.map(d => d.date);
                                        const hasPendingToday = dayStarts.some(d => d.isTodayPending);
                                        const withClosing = (!isNarrowPortrait && lastDayPostStartDate && baseTicks.length > 0)
                                            ? (() => {
                                                const insertIdx = hasPendingToday ? baseTicks.length - 1 : baseTicks.length;
                                                const prevTickDate = baseTicks[insertIdx - 1];
                                                const prevMs = prevTickDate ? new Date(prevTickDate).getTime() : 0;
                                                const postMs = new Date(lastDayPostStartDate).getTime();
                                                if ((postMs - prevMs) < 3 * 60 * 60 * 1000) return baseTicks;
                                                const copy = [...baseTicks];
                                                copy.splice(insertIdx, 0, lastDayPostStartDate);
                                                return copy;
                                            })()
                                            : baseTicks;
                                        return withClosing;
                                    }

                                    // Helper for 1M / 3M: Pick Friday of each week, or last trading day of the week if Friday was a holiday (e.g. Christmas / Good Friday)
                                    const getWeeklyEndTicks = () => {
                                        const weekMap = new Map<string, { firstOfFriday?: string; lastDayFirstCandle: string; lastDayKey: string }>();
                                        const weekOrder: string[] = [];
                                        for (const point of displayData) {
                                            const date = new Date(point.date);
                                            const wKey = toIsoWeekKey(date);
                                            const dKey = toLocalDayKey(date);
                                            let entry = weekMap.get(wKey);
                                            if (!entry) {
                                                entry = { lastDayFirstCandle: point.date, lastDayKey: dKey };
                                                weekMap.set(wKey, entry);
                                                weekOrder.push(wKey);
                                            }
                                            if (date.getDay() === 5 && !entry.firstOfFriday) {
                                                entry.firstOfFriday = point.date;
                                            }
                                            if (dKey !== entry.lastDayKey) {
                                                entry.lastDayKey = dKey;
                                                entry.lastDayFirstCandle = point.date;
                                            }
                                        }
                                        return weekOrder.map(wKey => {
                                            const e = weekMap.get(wKey)!;
                                            return e.firstOfFriday || e.lastDayFirstCandle;
                                        });
                                    };

                                    // 1M: Every Friday (or last trading day of a holiday week) - also BUY if <= 35 days
                                    if (selectedRange === '1M' || (selectedRange === 'BUY' && totalDurationDays <= 35)) {
                                        const ticks = getWeeklyEndTicks();
                                        if (isNarrowPortrait && ticks.length > 5) {
                                            const step = Math.ceil(ticks.length / 4);
                                            const filtered: string[] = [];
                                            for (let i = ticks.length - 1; i >= 0; i -= step) {
                                                filtered.unshift(ticks[i]);
                                            }
                                            return ensureLastPoint(filtered, 2);
                                        }
                                        return ensureLastPoint(ticks, 2);
                                    }

                                    // 3M: Every Friday (or last trading day of a holiday week) - also BUY if 35 < duration <= 120 days
                                    if (selectedRange === '3M' || (selectedRange === 'BUY' && totalDurationDays > 35 && totalDurationDays <= 120)) {
                                        const ticks = getWeeklyEndTicks();
                                        if (isNarrowPortrait && ticks.length > 5) {
                                            const step = Math.ceil(ticks.length / 4);
                                            const filtered: string[] = [];
                                            for (let i = ticks.length - 1; i >= 0; i -= step) {
                                                filtered.unshift(ticks[i]);
                                            }
                                            return ensureLastPoint(filtered, 3);
                                        }
                                        return ensureLastPoint(ticks, 3);
                                    }

                                    // 6M: Bi-weekly Fridays (every 2nd Friday)
                                    if (selectedRange === '6M') {
                                        const ticks: string[] = [];
                                        const seenDays = new Set<string>();
                                        let fridayCount = 0;

                                        // Go through data in REVERSE (newest first)
                                        for (let i = displayData.length - 1; i >= 0; i--) {
                                            const point = displayData[i];
                                            const date = new Date(point.date);
                                            const dayKey = date.toISOString().slice(0, 10);

                                            if (date.getDay() === 5 && !seenDays.has(dayKey)) {
                                                seenDays.add(dayKey);
                                                // Only take every 2nd Friday
                                                if (fridayCount % (isNarrowPortrait ? 5 : 2) === 0) {
                                                    ticks.unshift(point.date); // Add to front to keep order
                                                }
                                                fridayCount++;
                                            }
                                        }
                                        return ensureLastPoint(ticks, 5);
                                    }

                                    // 1Y / 3Y / 5Y / 10Y / BUY: Monthly first-trading-day points
                                    if (['1Y', '3Y', '5Y', '10Y', 'BUY'].includes(selectedRange)) {
                                        const monthlyFirstPoints: string[] = [];
                                        let currentMonth = -1;
                                        for (const point of displayData) {
                                            const d = new Date(point.date);
                                            const m = d.getMonth();
                                            if (m !== currentMonth) {
                                                monthlyFirstPoints.push(point.date);
                                                currentMonth = m;
                                            }
                                        }

                                        if (selectedRange === '1Y' && !isNarrowPortrait) return ensureLastPoint(monthlyFirstPoints, 12);

                                        // For 3Y/5Y/10Y/BUY: Clean monthly/yearly stride, backtracking from the end
                                        const result: string[] = [];
                                        const gap = isNarrowPortrait
                                            ? Math.max(2, Math.ceil(monthlyFirstPoints.length / 5))
                                            : (selectedRange === '10Y' ? 12 : selectedRange === '5Y' ? 4 : 3);
                                        for (let i = monthlyFirstPoints.length - 1; i >= 0; i -= gap) {
                                            result.unshift(monthlyFirstPoints[i]);
                                        }
                                        return ensureLastPoint(result, 15);
                                    }

                                    return undefined;
                                })()}
                                minTickGap={['1W', '1M', '3M', '6M', '1Y', '3Y', '5Y', '10Y', 'BUY'].includes(selectedRange) || (selectedRange === '1D' && isCompareActive && Boolean(compareOverlay.summary?.primaryCloseDate)) ? 0 : 30}
                                interval={['1W', '1M', '3M', '6M', '1Y', '3Y', '5Y', '10Y', 'BUY'].includes(selectedRange) || (selectedRange === '1D' && isCompareActive && Boolean(compareOverlay.summary?.primaryCloseDate)) ? 0 : 'preserveStartEnd'}
                            />
                            <YAxis
                                domain={[activeDomainMin, activeDomainMax]}
                                allowDataOverflow={isDivFairValueActive}
                                ticks={activeYAxisInfo.ticks}
                                hide={false}
                                orientation="right"
                                tick={{ fontSize: 12, fill: '#e2e8f0' }}
                                tickFormatter={(val) => {
                                    if (isCompareActive) {
                                        const hasTwoDecimals = Math.abs((activeYAxisInfo.step * 10) - Math.round(activeYAxisInfo.step * 10)) > 1e-4;
                                        const decimals = activeYAxisInfo.step >= 1
                                            ? (Math.abs(activeYAxisInfo.step - Math.round(activeYAxisInfo.step)) > 1e-4 ? 1 : 0)
                                            : hasTwoDecimals ? 2 : 1;
                                        const sign = val > 0 ? '+' : '';
                                        const formatted = new Intl.NumberFormat('de-CH', {
                                            minimumFractionDigits: decimals,
                                            maximumFractionDigits: decimals,
                                        }).format(val);
                                        return `${sign}${formatted}%`;
                                    }
                                    if (activeYAxisInfo.step >= 1 && (Number.isInteger(val) || Math.abs(val - Math.round(val)) < 1e-4)) {
                                        return new Intl.NumberFormat('de-CH', {
                                            maximumFractionDigits: 0,
                                        }).format(Math.round(val));
                                    }
                                    const decimals = activeYAxisInfo.step >= 1 ? 0 : activeYAxisInfo.step >= 0.1 ? 1 : activeYAxisInfo.step >= 0.01 ? 2 : 3;
                                    return new Intl.NumberFormat('de-CH', {
                                        minimumFractionDigits: decimals,
                                        maximumFractionDigits: decimals,
                                    }).format(val);
                                }}
                                axisLine={false}
                                tickLine={false}
                                width={isCompareActive ? 58 : (activeDomainMax >= 10000 ? 60 : activeDomainMax >= 1000 ? 52 : 46)}
                                mirror={false}
                            />
                            {/* Shaded Feiertag column(s) directly over actual holiday weekdays (e.g. Fr 25.12) in 1W view */}
                            {selectedRange === '1W' && !isCompareActive && holidayBands1W.map((band) => (
                                <ReferenceArea
                                    key={`holiday-band-${band.tickDate}`}
                                    x1={band.start}
                                    x2={band.end}
                                    fill="#64748b"
                                    fillOpacity={0.10}
                                    stroke="#64748b"
                                    strokeOpacity={0.28}
                                    strokeDasharray="3 3"
                                    label={{
                                        value: band.label,
                                        position: 'insideTop',
                                        fill: '#94a3b8',
                                        fontSize: 12,
                                        fontWeight: 600
                                    }}
                                />
                            ))}
                            {/* Zero baseline when normalized % comparison overlay is active */}
                            {isCompareActive && (
                                <ReferenceLine
                                    y={0}
                                    stroke="#64748b"
                                    strokeWidth={1.25}
                                    strokeDasharray="4 4"
                                    strokeOpacity={0.85}
                                />
                            )}
                            {/* Session boundary dividers on extended 1D comparison (e.g. Börsenschluss 17:30 + US-Schluss 22:00 → Nachbörse) */}
                            {isCompareActive && selectedRange === '1D' && compareOverlay.summary?.primaryCloseDate && (() => {
                                const closeDate = compareOverlay.summary.primaryCloseDate!;
                                const closeTimeStr = new Date(closeDate).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
                                const postDate = compareOverlay.summary.comparePostStartDate;
                                const postTimeStr = postDate ? new Date(postDate).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' }) : '';
                                const postIdx = postDate ? chartDisplayData.findIndex(p => p.date === postDate) : -1;
                                const postNearRightEdge = postIdx >= 0 && chartDisplayData.length > 5 && ((chartDisplayData.length - 1 - postIdx) / chartDisplayData.length) < 0.16;
                                return (
                                    <>
                                        <ReferenceLine
                                            x={closeDate}
                                            stroke="#f59e0b"
                                            strokeWidth={1.5}
                                            strokeDasharray="4 3"
                                            strokeOpacity={0.85}
                                            label={(props: any) => {
                                                const { viewBox } = props || {};
                                                if (!viewBox) return <g />;
                                                const { x, y } = viewBox;
                                                return (
                                                    <text
                                                        x={x - 6}
                                                        y={y + 14}
                                                        textAnchor="end"
                                                        fill="#fbbf24"
                                                        fontSize={12}
                                                        fontWeight={700}
                                                    >
                                                        ← Börsenschluss {closeTimeStr}
                                                    </text>
                                                );
                                            }}
                                        />
                                        {postDate && (
                                            <ReferenceLine
                                                x={postDate}
                                                stroke="#818cf8"
                                                strokeWidth={1.5}
                                                strokeDasharray="4 3"
                                                strokeOpacity={0.85}
                                                label={(props: any) => {
                                                    const { viewBox } = props || {};
                                                    if (!viewBox) return <g />;
                                                    const { x, y } = viewBox;
                                                    return (
                                                        <text
                                                            x={postNearRightEdge ? x - 6 : x + 6}
                                                            y={y + 14}
                                                            textAnchor={postNearRightEdge ? 'end' : 'start'}
                                                            fill="#a5b4fc"
                                                            fontSize={12}
                                                            fontWeight={700}
                                                        >
                                                            {postNearRightEdge ? `← US-Schluss ${postTimeStr}` : `US-Schluss ${postTimeStr} · Nachbörse →`}
                                                        </text>
                                                    );
                                                }}
                                            />
                                        )}
                                    </>
                                );
                            })()}
                            {/* Extended Hours Closing Divider on 1W (last trading day regular close -> Nachbörse) */}
                            {selectedRange === '1W' && !isCompareActive && showPrePost && lastDayPostStartDate && (() => {
                                const postIdx = displayData.findIndex(p => p.date === lastDayPostStartDate);
                                const nearRightEdge = postIdx >= 0 && displayData.length > 5 && ((displayData.length - 1 - postIdx) / displayData.length) < 0.18;
                                const closeTimeStr = new Date(lastDayPostStartDate).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
                                const isCompactWidth = isNarrowPortrait || (typeof window !== 'undefined' && window.innerWidth < 900);
                                return (
                                    <ReferenceLine
                                        x={lastDayPostStartDate}
                                        stroke="#818cf8"
                                        strokeDasharray="3 3"
                                        strokeOpacity={0.85}
                                        label={isNarrowPortrait ? undefined : (props: any) => {
                                            const { viewBox } = props || {};
                                            if (!viewBox) return <g />;
                                            const { x, y } = viewBox;
                                            const textLabel = nearRightEdge
                                                ? (isCompactWidth ? `${closeTimeStr} →` : `Schluss ${closeTimeStr} →`)
                                                : (isCompactWidth ? `← ${closeTimeStr}` : `← Schluss ${closeTimeStr} · Nachbörse`);
                                            return (
                                                <text
                                                    x={nearRightEdge ? x - 6 : x + 6}
                                                    y={y + 14}
                                                    textAnchor={nearRightEdge ? 'end' : 'start'}
                                                    fill="#a5b4fc"
                                                    fontSize={12}
                                                    fontWeight={600}
                                                >
                                                    {textLabel}
                                                </text>
                                            );
                                        }}
                                    />
                                );
                            })()}
                            {/* Extended Hours Session Dividers (1D when Vor-/Nachbörse active) */}
                            {selectedRange === '1D' && showPrePost && hasPrePostData && (() => {
                                const firstReg = hasPre ? displayData.find(p => p.session === 'regular') : null;
                                const firstPost = hasPost ? displayData.find(p => p.session === 'post') : null;
                                return (
                                    <>
                                        {firstReg && (
                                            <ReferenceLine
                                                x={firstReg.date}
                                                stroke="#64748b"
                                                strokeDasharray="3 3"
                                                strokeOpacity={0.8}
                                                label={(props: any) => {
                                                    const { viewBox } = props || {};
                                                    if (!viewBox) return <g />;
                                                    const { x, y } = viewBox;
                                                    return (
                                                        <g>
                                                            <text
                                                                x={x - 6}
                                                                y={y + 14}
                                                                textAnchor="end"
                                                                fill="#fbbf24"
                                                                fontSize={12}
                                                                fontWeight={600}
                                                            >
                                                                ← Vorbörse
                                                            </text>
                                                            <text
                                                                x={x + 6}
                                                                y={y + 14}
                                                                textAnchor="start"
                                                                fill="#94a3b8"
                                                                fontSize={12}
                                                                fontWeight={600}
                                                            >
                                                                Handelsstart →
                                                            </text>
                                                        </g>
                                                    );
                                                }}
                                            />
                                        )}
                                        {firstPost && (() => {
                                            const firstPostIdx = displayData.indexOf(firstPost);
                                            const nearRightEdge = firstPostIdx >= 0 && displayData.length > 5 && ((displayData.length - 1 - firstPostIdx) / displayData.length) < 0.14;
                                            return (
                                                <ReferenceLine
                                                    x={firstPost.date}
                                                    stroke="#818cf8"
                                                    strokeDasharray="3 3"
                                                    strokeOpacity={0.85}
                                                    label={(props: any) => {
                                                        const { viewBox } = props || {};
                                                        if (!viewBox) return <g />;
                                                        const { x, y } = viewBox;
                                                        return (
                                                            <text
                                                                x={nearRightEdge ? x - 6 : x + 6}
                                                                y={y + 14}
                                                                textAnchor={nearRightEdge ? 'end' : 'start'}
                                                                fill="#818cf8"
                                                                fontSize={10}
                                                                fontWeight={700}
                                                            >
                                                                Nachbörse →
                                                            </text>
                                                        );
                                                    }}
                                                />
                                            );
                                        })()}
                                    </>
                                );
                            })()}
                            {!isCompareActive && (
                                <>
                            {/* 1. Kaufpreis (Ø Kauf) - Prominent in Weiß (neutral & unabhängig von Bewertung) */}
                            {effectivePurchasePrice && effectivePurchasePrice >= domainMin && effectivePurchasePrice <= domainMax && (() => {
                                const splitRight = isStrategySplitRight(effectivePurchasePrice);
                                return (
                                <ReferenceLine
                                    y={effectivePurchasePrice}
                                    stroke={splitRight ? "transparent" : "#ffffff"}
                                    strokeWidth={2}
                                    strokeDasharray="6 4"
                                    strokeOpacity={splitRight ? 0 : 0.95}
                                    label={(props: any) => {
                                        const { viewBox } = props || {};
                                        if (!viewBox) return <g />;
                                        const { x, y, width } = viewBox;
                                        const rightEdge = x + width - 16;
                                        const yOffset = rightLabelYOffsets.get('purchase') ?? -5;
                                        return (
                                            <g className="select-none pointer-events-none">
                                                {splitRight && (
                                                    <line
                                                        x1={x + width * 0.5 + 2}
                                                        y1={y}
                                                        x2={x + width}
                                                        y2={y}
                                                        stroke="#ffffff"
                                                        strokeWidth={2}
                                                        strokeDasharray="6 4"
                                                        strokeOpacity={0.95}
                                                    />
                                                )}
                                                <text
                                                    x={rightEdge}
                                                    y={y + yOffset}
                                                    textAnchor="end"
                                                    fill="#ffffff"
                                                    stroke="#080d1a"
                                                    strokeWidth={3}
                                                    paintOrder="stroke fill"
                                                    fontSize={12}
                                                    fontWeight={700}
                                                >
                                                    Ø Kauf · {formatCurrency(effectivePurchasePrice, displayCurrency, false)}
                                                </text>
                                            </g>
                                        );
                                    }}
                                />
                                );
                            })()}

                            {/* 2. Kauflimit (Buy Limit) - ausgeblendet während die Dividenden-Fair-Value-Kurve aktiv ist, damit stattdessen Fairer Wert A/B/C im Direktvergleich sichtbar bleibt */}
                            {!isDivFairValueActive && effectiveBuyLimit && effectiveBuyLimit >= domainMin && effectiveBuyLimit <= domainMax && (() => {
                                const splitRight = isStrategySplitRight(effectiveBuyLimit);
                                return (
                                <ReferenceLine
                                    y={effectiveBuyLimit}
                                    stroke={splitRight ? "transparent" : buyLimitTheme.stroke}
                                    strokeWidth={2}
                                    strokeDasharray="5 3"
                                    strokeOpacity={splitRight ? 0 : 0.95}
                                    label={(props: any) => {
                                        const { viewBox } = props || {};
                                        if (!viewBox) return <g />;
                                        const { x, y, width } = viewBox;
                                        const rightEdge = x + width - 16;
                                        const yOffset = rightLabelYOffsets.get('buyLimit') ?? -5;
                                        return (
                                            <g className="select-none pointer-events-none">
                                                {splitRight && (
                                                    <line
                                                        x1={x + width * 0.5 + 2}
                                                        y1={y}
                                                        x2={x + width}
                                                        y2={y}
                                                        stroke={buyLimitTheme.stroke}
                                                        strokeWidth={2}
                                                        strokeDasharray="5 3"
                                                        strokeOpacity={0.95}
                                                    />
                                                )}
                                                <text
                                                    x={rightEdge}
                                                    y={y + yOffset}
                                                    textAnchor="end"
                                                    fill={buyLimitTheme.fill}
                                                    stroke="#080d1a"
                                                    strokeWidth={3}
                                                    paintOrder="stroke fill"
                                                    fontSize={12}
                                                    fontWeight={700}
                                                >
                                                    {buyLimitTheme.labelPrefix} · {formatCurrency(effectiveBuyLimit, displayCurrency, false)}
                                                </text>
                                            </g>
                                        );
                                    }}
                                />
                                );
                            })()}

                            {/* 3. Modell-Kaufpreis (z. B. Kaufpreis Sicherheit A) - ausgeblendet während Div-Fair-Value aktiv ist */}
                            {!isDivFairValueActive && effectiveModelBuyPrice && effectiveModelBuyPrice >= domainMin && effectiveModelBuyPrice <= domainMax && (!effectiveBuyLimit || Math.abs(effectiveModelBuyPrice - effectiveBuyLimit) > 0.05) && (() => {
                                const splitRight = isStrategySplitRight(effectiveModelBuyPrice);
                                return (
                                <ReferenceLine
                                    y={effectiveModelBuyPrice}
                                    stroke={splitRight ? "transparent" : fvTheme.stroke}
                                    strokeWidth={1.8}
                                    strokeDasharray="4 3"
                                    strokeOpacity={splitRight ? 0 : 0.9}
                                    label={(props: any) => {
                                        const { viewBox } = props || {};
                                        if (!viewBox) return <g />;
                                        const { x, y, width } = viewBox;
                                        const rightEdge = x + width - 16;
                                        const yOffset = rightLabelYOffsets.get('modelBuy') ?? -5;
                                        return (
                                            <g className="select-none pointer-events-none">
                                                {splitRight && (
                                                    <line
                                                        x1={x + width * 0.5 + 2}
                                                        y1={y}
                                                        x2={x + width}
                                                        y2={y}
                                                        stroke={fvTheme.stroke}
                                                        strokeWidth={1.8}
                                                        strokeDasharray="4 3"
                                                        strokeOpacity={0.9}
                                                    />
                                                )}
                                                <text
                                                    x={rightEdge}
                                                    y={y + yOffset}
                                                    textAnchor="end"
                                                    fill={fvTheme.fill}
                                                    stroke="#080d1a"
                                                    strokeWidth={3}
                                                    paintOrder="stroke fill"
                                                    fontSize={12}
                                                    fontWeight={700}
                                                >
                                                    {fvTheme.modelBuyLabel} · {formatCurrency(effectiveModelBuyPrice, displayCurrency, false)}
                                                </text>
                                            </g>
                                        );
                                    }}
                                />
                                );
                            })()}

                            {/* 5. Zone 1 · 1. Tranche (Mitte der ersten Kaufzone) - ausgeblendet während Div-Fair-Value aktiv ist */}
                            {!isDivFairValueActive && effectiveZone1Price && effectiveZone1Price >= domainMin && effectiveZone1Price <= domainMax
                                && (!effectiveBuyLimit || Math.abs(effectiveZone1Price - effectiveBuyLimit) > 0.05) && (() => {
                                const splitRight = isStrategySplitRight(effectiveZone1Price);
                                return (
                                <ReferenceLine
                                    y={effectiveZone1Price}
                                    stroke={splitRight ? "transparent" : "#14b8a6"}
                                    strokeWidth={1.8}
                                    strokeDasharray="2 3"
                                    strokeOpacity={splitRight ? 0 : 0.95}
                                    label={(props: any) => {
                                        const { viewBox } = props || {};
                                        if (!viewBox) return <g />;
                                        const { x, y, width } = viewBox;
                                        const rightEdge = x + width - 16;
                                        const yOffset = rightLabelYOffsets.get('zone1') ?? -5;
                                        return (
                                            <g className="select-none pointer-events-none">
                                                {splitRight && (
                                                    <line
                                                        x1={x + width * 0.5 + 2}
                                                        y1={y}
                                                        x2={x + width}
                                                        y2={y}
                                                        stroke="#14b8a6"
                                                        strokeWidth={1.8}
                                                        strokeDasharray="2 3"
                                                        strokeOpacity={0.95}
                                                    />
                                                )}
                                                <text
                                                    x={rightEdge}
                                                    y={y + yOffset}
                                                    textAnchor="end"
                                                    fill="#5eead4"
                                                    stroke="#080d1a"
                                                    strokeWidth={3}
                                                    paintOrder="stroke fill"
                                                    fontSize={12}
                                                    fontWeight={700}
                                                >
                                                    Zone 1 · 1. Tranche · 1J-Fibo · {formatCurrency(effectiveZone1Price, displayCurrency, false)}
                                                </text>
                                            </g>
                                        );
                                    }}
                                />
                                );
                            })()}

                            {/* 4. Fairer Wert (Fair Value) - bleibt auch bei aktiver Dividenden-Kurve als direkter Gewinn-Vergleich sichtbar */}
                            {effectiveFairValue && effectiveFairValue >= domainMin && effectiveFairValue <= domainMax && (() => {
                                const splitRight = isStrategySplitRight(effectiveFairValue);
                                return (
                                <ReferenceLine
                                    y={effectiveFairValue}
                                    stroke={splitRight ? "transparent" : fvTheme.stroke}
                                    strokeWidth={1.8}
                                    strokeDasharray="4 4"
                                    strokeOpacity={splitRight ? 0 : 0.95}
                                    label={(props: any) => {
                                        const { viewBox } = props || {};
                                        if (!viewBox) return <g />;
                                        const { x, y, width } = viewBox;
                                        const rightEdge = x + width - 16;
                                        const yOffset = rightLabelYOffsets.get('fairValue') ?? -5;
                                        return (
                                            <g className="select-none pointer-events-none">
                                                {splitRight && (
                                                    <line
                                                        x1={x + width * 0.5 + 2}
                                                        y1={y}
                                                        x2={x + width}
                                                        y2={y}
                                                        stroke={fvTheme.stroke}
                                                        strokeWidth={1.8}
                                                        strokeDasharray="4 4"
                                                        strokeOpacity={0.95}
                                                    />
                                                )}
                                                <text
                                                    x={rightEdge}
                                                    y={y + yOffset}
                                                    textAnchor="end"
                                                    fill={fvTheme.fill}
                                                    stroke="#080d1a"
                                                    strokeWidth={3}
                                                    paintOrder="stroke fill"
                                                    fontSize={12}
                                                    fontWeight={700}
                                                >
                                                    {fvTheme.labelPrefix} · {formatCurrency(effectiveFairValue, displayCurrency, false)}
                                                </text>
                                            </g>
                                        );
                                    }}
                                />
                                );
                            })()}

                            {/* 5a. Vortags-Schlusskurs Referenzlinie (1D, damit Eröffnungs-Gaps sofort sichtbar sind) */}
                            {selectedRange === '1D' && !isCompareActive && effectivePreviousClose && effectivePreviousClose > 0 && effectivePreviousClose >= domainMin && effectivePreviousClose <= domainMax && (
                                <ReferenceLine
                                    y={effectivePreviousClose}
                                    stroke="#94a3b8"
                                    strokeWidth={1.35}
                                    strokeDasharray="5 4"
                                    strokeOpacity={0.85}
                                    label={(props: any) => {
                                        const { viewBox } = props || {};
                                        if (!viewBox) return <g />;
                                        const { x, y, width } = viewBox;
                                        const rightEdge = x + width - 16;
                                        const yOffset = rightLabelYOffsets.get('prevClose') ?? -5;
                                        return (
                                            <g className="select-none pointer-events-none">
                                                <text
                                                    x={rightEdge}
                                                    y={y + yOffset}
                                                    textAnchor="end"
                                                    fill="#cbd5e1"
                                                    stroke="#080d1a"
                                                    strokeWidth={3}
                                                    paintOrder="stroke fill"
                                                    fontSize={12}
                                                    fontWeight={700}
                                                >
                                                    Vortag · {formatCurrency(effectivePreviousClose, displayCurrency, false)}
                                                </text>
                                            </g>
                                        );
                                    }}
                                />
                            )}

                            {/* 5. Vorbörse / Nachbörse Referenzlinie (1D & 1W wenn Vor-/Nachbörse aktiv – Wert steht sauber oben rechts in der Info-Pille, kein Text auf dem Fadenkreuz) */}
                            {(selectedRange === '1D' || selectedRange === '1W') && showPrePost && effectiveExtendedHours && effectiveExtendedHours.price && effectiveExtendedHours.price >= domainMin && effectiveExtendedHours.price <= domainMax && (
                                <ReferenceLine
                                    y={effectiveExtendedHours.price}
                                    stroke={effectiveExtendedHours.isPre ? "#f59e0b" : "#818cf8"}
                                    strokeWidth={1.8}
                                    strokeDasharray="4 3"
                                    strokeOpacity={0.95}
                                />
                            )}
                            {/* Individual Purchase Markers (Vertical dashed line + blue dot at bottom baseline) */}
                            {selectedRange !== '1D' && purchaseMarkers.map((marker) => (
                                <Fragment key={marker.id}>
                                    <ReferenceLine
                                        x={marker.dateKey}
                                        stroke="#3b82f6"
                                        strokeWidth={1.5}
                                        strokeDasharray="3 3"
                                    />
                                    <ReferenceDot
                                        x={marker.dateKey}
                                        y={domainMin}
                                        r={6}
                                        shape={(props: any) => {
                                            const { cx, cy } = props;
                                            if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
                                            return (
                                                <g
                                                    className="cursor-pointer select-none focus:outline-none"
                                                    style={{ outline: 'none', WebkitTapHighlightColor: 'transparent' }}
                                                    tabIndex={-1}
                                                    onMouseDown={(e) => e.preventDefault()}
                                                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                                >
                                                    <title>{marker.tooltipText}</title>
                                                    {/* Invisible larger hit area for easy hover/tap */}
                                                    <circle cx={cx} cy={cy - 6} r={14} fill="transparent" />
                                                    {/* Outer glow halo */}
                                                    <circle cx={cx} cy={cy - 6} r={8.5} fill="#3b82f6" fillOpacity={0.25} />
                                                    {/* Core dot */}
                                                    <circle cx={cx} cy={cy - 6} r={4.5} fill="#3b82f6" stroke="#ffffff" strokeWidth={2} />
                                                </g>
                                            );
                                        }}
                                    />
                                </Fragment>
                            ))}
                            {effectiveSellLimit && (() => {
                                const splitRight = isStrategySplitRight(effectiveSellLimit);
                                return (
                                <ReferenceLine
                                    y={effectiveSellLimit}
                                    stroke={splitRight ? "transparent" : "#dc2626"}
                                    strokeDasharray="3 3"
                                    strokeOpacity={splitRight ? 0 : 1}
                                    label={(props: any) => {
                                        const { viewBox } = props || {};
                                        if (!viewBox) return <g />;
                                        const { x, y, width } = viewBox;
                                        const rightEdge = x + width - 16;
                                        const yOffset = rightLabelYOffsets.get('sellLimit') ?? -5;
                                        return (
                                            <g className="select-none pointer-events-none">
                                                {splitRight && (
                                                    <line
                                                        x1={x + width * 0.5 + 2}
                                                        y1={y}
                                                        x2={x + width}
                                                        y2={y}
                                                        stroke="#dc2626"
                                                        strokeWidth={1.5}
                                                        strokeDasharray="3 3"
                                                    />
                                                )}
                                                <text
                                                    x={rightEdge}
                                                    y={y + yOffset}
                                                    textAnchor="end"
                                                    fill="#ef4444"
                                                    stroke="#080d1a"
                                                    strokeWidth={3}
                                                    paintOrder="stroke fill"
                                                    fontSize={12}
                                                    fontWeight={700}
                                                >
                                                    Verkaufslimit · {formatCurrency(effectiveSellLimit, displayCurrency, false)}
                                                </text>
                                            </g>
                                        );
                                    }}
                                />
                                );
                            })()}

                            {/* Manuelle Kursalarme (unabhängig vom Kauflimit – eigene Farben & Strich-Punkt-Muster: Steigt über = Smaragdgrün, Fällt unter = Korall-Rose) */}
                            {effectivePriceAlerts.map((alert) => {
                                if (alert.effectivePrice < domainMin || alert.effectivePrice > domainMax) return null;
                                const isAbove = alert.direction === 'above';
                                const strokeColor = isAbove
                                    ? (alert.triggered ? '#22c55e' : '#10b981')
                                    : (alert.triggered ? '#fb7185' : '#f43f5e');
                                const fillColor = isAbove
                                    ? (alert.triggered ? '#4ade80' : '#34d399')
                                    : (alert.triggered ? '#fda4af' : '#fb7185');
                                const dirSymbol = isAbove ? '≥' : '≤';
                                const splitRight = isStrategySplitRight(alert.effectivePrice);
                                const alertStrokeWidth = alert.triggered ? 2.4 : 1.9;
                                return (
                                    <ReferenceLine
                                        key={`price-alert-${alert.id}`}
                                        y={alert.effectivePrice}
                                        stroke={splitRight ? "transparent" : strokeColor}
                                        strokeWidth={alertStrokeWidth}
                                        strokeDasharray="8 3 2 3"
                                        strokeOpacity={splitRight ? 0 : 0.95}
                                        label={(props: any) => {
                                            const { viewBox } = props || {};
                                            if (!viewBox) return <g />;
                                            const { x, y, width } = viewBox;
                                            const rightEdge = x + width - 16;
                                            const yOffset = rightLabelYOffsets.get(`alert:${alert.id}`) ?? -5;
                                            return (
                                                <g className="select-none pointer-events-none">
                                                    {splitRight && (
                                                        <line
                                                            x1={x + width * 0.5 + 2}
                                                            y1={y}
                                                            x2={x + width}
                                                            y2={y}
                                                            stroke={strokeColor}
                                                            strokeWidth={alertStrokeWidth}
                                                            strokeDasharray="8 3 2 3"
                                                            strokeOpacity={0.95}
                                                        />
                                                    )}
                                                    <text
                                                        x={rightEdge}
                                                        y={y + yOffset}
                                                        textAnchor="end"
                                                        fill={fillColor}
                                                        stroke="#080d1a"
                                                        strokeWidth={3}
                                                        paintOrder="stroke fill"
                                                        fontSize={12}
                                                        fontWeight={700}
                                                    >
                                                        {alert.triggered ? 'Alarm ✓ ' : 'Alarm '}{dirSymbol} {formatCurrency(alert.effectivePrice, displayCurrency, false)}
                                                    </text>
                                                </g>
                                            );
                                        }}
                                    />
                                );
                            })}

                            {/* High / Low Extremum Marker (when H: or T: is clicked) */}
                            {selectedExtremum && (() => {
                                const pt = selectedExtremum === 'high' ? maxPoint : minPoint;
                                if (!pt) return null;
                                const color = selectedExtremum === 'high' ? '#10b981' : '#f43f5e';
                                const yVal = pt.extremumValue;
                                const hasIntradayWick = Math.abs(yVal - pt.value) > 0.001;

                                return (
                                    <>
                                        <ReferenceLine
                                            y={yVal}
                                            stroke={color}
                                            strokeWidth={1.5}
                                            strokeDasharray="4 4"
                                            strokeOpacity={0.85}
                                        />
                                        <ReferenceLine
                                            x={pt.date}
                                            stroke={color}
                                            strokeWidth={1.5}
                                            strokeDasharray="4 4"
                                            strokeOpacity={0.85}
                                        />
                                        {hasIntradayWick && (
                                            <ReferenceLine
                                                segment={[{ x: pt.date, y: pt.value }, { x: pt.date, y: yVal }]}
                                                stroke={color}
                                                strokeWidth={2.5}
                                                strokeOpacity={0.95}
                                            />
                                        )}
                                        <ReferenceDot
                                            x={pt.date}
                                            y={yVal}
                                            r={6}
                                            shape={(props: any) => {
                                                const { cx, cy } = props;
                                                if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
                                                return (
                                                    <g
                                                        className="pointer-events-none select-none focus:outline-none"
                                                        style={{ outline: 'none' }}
                                                        tabIndex={-1}
                                                    >
                                                        <circle cx={cx} cy={cy} r={12} fill={color} fillOpacity={0.28} />
                                                        <circle cx={cx} cy={cy} r={6.5} fill={color} stroke="#ffffff" strokeWidth={2.5} />
                                                    </g>
                                                );
                                            }}
                                        />
                                    </>
                                );
                            })()}

                            {/* Measurement Reference Lines & Dots */}
                            {measurePoints.map((p, i) => {
                                const dotColor = p.extremumType === 'high' ? '#10b981' : p.extremumType === 'low' ? '#f43f5e' : '#3b82f6';
                                return (
                                    <Fragment key={`measure-pt-${i}-${p.date}`}>
                                        <ReferenceLine
                                            x={p.date}
                                            stroke={dotColor}
                                            strokeWidth={2}
                                            strokeDasharray={p.extremumType ? '3 3' : undefined}
                                            strokeOpacity={0.9}
                                        />
                                        <ReferenceDot
                                            x={p.date}
                                            y={p.value}
                                            r={6}
                                            shape={(props: any) => {
                                                const { cx, cy } = props;
                                                if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
                                                return (
                                                    <g className="pointer-events-none select-none" style={{ outline: 'none' }} tabIndex={-1}>
                                                        <circle cx={cx} cy={cy} r={12} fill={dotColor} fillOpacity={0.25} />
                                                        <circle cx={cx} cy={cy} r={6} fill={dotColor} stroke="#ffffff" strokeWidth={2} />
                                                    </g>
                                                );
                                            }}
                                        />
                                    </Fragment>
                                );
                            })}
                            {measurement && (
                                <ReferenceLine
                                    y={measurement.p1.value}
                                    stroke={measurement.p1.extremumType === 'high' ? '#10b981' : measurement.p1.extremumType === 'low' ? '#f43f5e' : '#3b82f6'}
                                    strokeDasharray="4 4"
                                    strokeOpacity={0.7}
                                />
                            )}
                            {measurement && (
                                <ReferenceLine
                                    y={measurement.p2.value}
                                    stroke={measurement.p2.extremumType === 'high' ? '#10b981' : measurement.p2.extremumType === 'low' ? '#f43f5e' : '#3b82f6'}
                                    strokeDasharray="4 4"
                                    strokeOpacity={0.7}
                                />
                            )}
                            {/* Fibonacci Retracements (komplett einheitlich fein gepunktet; Split-Linie links bis Mitte bei Überdeckung) */}
                            {fibonacciData && fibonacciData.levels.map((level) => {
                                const splitLeft = isFiboSplitLeft(level.price);
                                const fiboStrokeWidth = 1.2;
                                return (
                                <ReferenceLine
                                    key={`fibo-${level.label}`}
                                    y={level.price}
                                    stroke={splitLeft ? "transparent" : level.color}
                                    strokeDasharray={level.dash}
                                    strokeWidth={fiboStrokeWidth}
                                    strokeOpacity={splitLeft ? 0 : 0.78}
                                    label={(props: any) => {
                                        const { viewBox } = props || {};
                                        if (!viewBox) return <g />;
                                        const { x, y, width } = viewBox;
                                        return (
                                            <g className="select-none pointer-events-none">
                                                {splitLeft && (
                                                    <line
                                                        x1={x}
                                                        y1={y}
                                                        x2={x + width * 0.5 - 2}
                                                        y2={y}
                                                        stroke={level.color}
                                                        strokeWidth={fiboStrokeWidth}
                                                        strokeDasharray={level.dash}
                                                        strokeOpacity={0.78}
                                                    />
                                                )}
                                                <text
                                                    x={x + 6}
                                                    y={y - 5}
                                                    fill={level.color}
                                                    stroke="#080d1a"
                                                    strokeWidth={3.5}
                                                    paintOrder="stroke fill"
                                                    fontSize={12}
                                                    fontWeight={700}
                                                >
                                                    {level.name === 'Φ' ? (
                                                        <>
                                                            Fibo {level.label}
                                                            <tspan dx={6} fontSize={15} fontFamily="Georgia, Cambria, serif" fontWeight={900}>Φ</tspan>
                                                            <tspan dx={4}>· {level.formattedPrice}</tspan>
                                                        </>
                                                    ) : (
                                                        <>Fibo {level.label}{level.name ? ` ${level.name}` : ''} · {level.formattedPrice}</>
                                                    )}
                                                </text>
                                            </g>
                                        );
                                    }}
                                />
                                );
                            })}
                            </>
                            )}
                            <Tooltip
                                content={() => null}
                                cursor={{ stroke: 'var(--primary)', strokeWidth: 1, strokeDasharray: '4 4' }}
                                isAnimationActive={false}
                            />
                            <Area
                                type="monotone"
                                dataKey={isCompareActive ? "plotValue" : "value"}
                                stroke={isPositive ? "#22c55e" : "#ef4444"}
                                strokeWidth={2}
                                fillOpacity={isCompareActive ? 0.5 : 1}
                                fill="url(#colorValue)"
                                isAnimationActive={false}
                            />
                            {/* Normalized Comparison Overlay Line */}
                            {isCompareActive && (
                                <Area
                                    type="monotone"
                                    dataKey="comparePlotValue"
                                    stroke="#38bdf8"
                                    strokeWidth={2.25}
                                    fill="none"
                                    fillOpacity={0}
                                    dot={false}
                                    connectNulls
                                    isAnimationActive={false}
                                    activeDot={{ r: 4.5, fill: '#38bdf8', stroke: '#ffffff', strokeWidth: 1.5 }}
                                />
                            )}
                            {/* GD 50 Line (hidden during normalized % comparison) */}
                            {!isCompareActive && (
                                <Area
                                    type="monotone"
                                    dataKey="sma50"
                                    stroke="#34d399" // Emerald-400
                                    strokeWidth={1.75}
                                    strokeDasharray="2 4"
                                    fill="none"
                                    connectNulls
                                    isAnimationActive={false}
                                    activeDot={{ r: 4, fill: '#34d399' }}
                                />
                            )}
                            {/* SMA 200 Line (hidden during normalized % comparison) */}
                            {!isCompareActive && (
                                <Area
                                    type="monotone"
                                    dataKey="sma200"
                                    stroke="#fbbf24" // Amber-400
                                    strokeWidth={2}
                                    strokeDasharray="5 5"
                                    fill="none"
                                    connectNulls
                                    isAnimationActive={false}
                                    activeDot={{ r: 4, fill: '#fbbf24' }}
                                />
                            )}
                            {/* Historische Fairer-Wert-Kurve auf Dividenden-Basis (Violett) + optionales ±25 %-Band */}
                            {isDivFairValueActive && showDivFairValueBand && (
                                <>
                                    <Area
                                        type="monotone"
                                        dataKey="divFairValueHigh"
                                        stroke="#fb7185"
                                        strokeWidth={1.35}
                                        strokeDasharray="4 4"
                                        strokeOpacity={0.78}
                                        fill="none"
                                        dot={false}
                                        connectNulls
                                        isAnimationActive={false}
                                        activeDot={false}
                                    />
                                    <Area
                                        type="monotone"
                                        dataKey="divFairValueLow"
                                        stroke="#10b981"
                                        strokeWidth={1.35}
                                        strokeDasharray="4 4"
                                        strokeOpacity={0.85}
                                        fill="none"
                                        dot={false}
                                        connectNulls
                                        isAnimationActive={false}
                                        activeDot={false}
                                    />
                                </>
                            )}
                            {isDivFairValueActive && (
                                <Area
                                    type="monotone"
                                    dataKey="divFairValue"
                                    stroke="#a855f7"
                                    strokeWidth={1.75}
                                    fill="none"
                                    dot={false}
                                    connectNulls
                                    isAnimationActive={false}
                                    activeDot={{ r: 4.5, fill: '#a855f7', stroke: '#ffffff', strokeWidth: 1.5 }}
                                />
                            )}
                            {/* End-Point Marker + Labels für Fairer Wert sowie ±25 %-Band */}
                            {isDivFairValueActive && chartDisplayData.length > 0 && (() => {
                                let lastDivPt: any = null;
                                for (let i = chartDisplayData.length - 1; i >= 0; i--) {
                                    const pt: any = chartDisplayData[i];
                                    if (typeof pt?.divFairValue === 'number' && Number.isFinite(pt.divFairValue) && pt.divFairValue > 0) {
                                        lastDivPt = pt;
                                        break;
                                    }
                                }
                                if (!lastDivPt) return null;
                                const fvVal = lastDivPt.divFairValue as number;
                                const highVal = typeof lastDivPt.divFairValueHigh === 'number' ? lastDivPt.divFairValueHigh : null;
                                const lowVal = typeof lastDivPt.divFairValueLow === 'number' ? lastDivPt.divFairValueLow : null;
                                return (
                                    <>
                                        {fvVal >= activeDomainMin && fvVal <= activeDomainMax && (
                                            <ReferenceDot
                                                key={`div-fv-endpoint-${lastDivPt.date}`}
                                                x={lastDivPt.date}
                                                y={fvVal}
                                                r={4.5}
                                                shape={(props: any) => {
                                                    const { cx, cy } = props;
                                                    if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
                                                    const yOff = rightLabelYOffsets.get('divFv') ?? -7;
                                                    return (
                                                        <g className="select-none pointer-events-none">
                                                            <circle cx={cx} cy={cy} r={4.5} fill="#a855f7" stroke="#ffffff" strokeWidth={1.5} />
                                                            <text
                                                                x={cx - 8}
                                                                y={cy + yOff}
                                                                textAnchor="end"
                                                                fill="#c084fc"
                                                                stroke="#080d1a"
                                                                strokeWidth={3.2}
                                                                paintOrder="stroke fill"
                                                                fontSize={12}
                                                                fontWeight={700}
                                                            >
                                                                Div. Fairer Wert · {formatCurrency(fvVal, displayCurrency, false)}
                                                            </text>
                                                        </g>
                                                    );
                                                }}
                                            />
                                        )}
                                        {showDivFairValueBand && highVal && highVal >= activeDomainMin && highVal <= activeDomainMax && (
                                            <ReferenceDot
                                                key={`div-fv-high-${lastDivPt.date}`}
                                                x={lastDivPt.date}
                                                y={highVal}
                                                r={3}
                                                shape={(props: any) => {
                                                    const { cx, cy } = props;
                                                    if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
                                                    const yOff = rightLabelYOffsets.get('divFvHigh') ?? -6;
                                                    return (
                                                        <g className="select-none pointer-events-none">
                                                            <text
                                                                x={cx - 6}
                                                                y={cy + yOff}
                                                                textAnchor="end"
                                                                fill="#fb7185"
                                                                stroke="#080d1a"
                                                                strokeWidth={3}
                                                                paintOrder="stroke fill"
                                                                fontSize={12}
                                                                fontWeight={700}
                                                            >
                                                                +25 % · {formatCurrency(highVal, displayCurrency, false)}
                                                            </text>
                                                        </g>
                                                    );
                                                }}
                                            />
                                        )}
                                        {showDivFairValueBand && lowVal && lowVal >= activeDomainMin && lowVal <= activeDomainMax && (
                                            <ReferenceDot
                                                key={`div-fv-low-${lastDivPt.date}`}
                                                x={lastDivPt.date}
                                                y={lowVal}
                                                r={3}
                                                shape={(props: any) => {
                                                    const { cx, cy } = props;
                                                    if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
                                                    const yOff = rightLabelYOffsets.get('divFvLow') ?? -6;
                                                    return (
                                                        <g className="select-none pointer-events-none">
                                                            <text
                                                                x={cx - 6}
                                                                y={cy + yOff}
                                                                textAnchor="end"
                                                                fill="#34d399"
                                                                stroke="#080d1a"
                                                                strokeWidth={3}
                                                                paintOrder="stroke fill"
                                                                fontSize={12}
                                                                fontWeight={700}
                                                            >
                                                                -25 % · {formatCurrency(lowVal, displayCurrency, false)}
                                                            </text>
                                                        </g>
                                                    );
                                                }}
                                            />
                                        )}
                                        {/* Vertikale Mess-Linie + Abstand-Label zwischen Div. Fairer Wert und Fairer Wert A / B / C */}
                                        {showFairValueSpreadMeasure && effectiveFairValue && effectiveFairValue >= activeDomainMin && effectiveFairValue <= activeDomainMax && fvVal >= activeDomainMin && fvVal <= activeDomainMax && (() => {
                                            const spread = evaluateFairValueSpread(fvVal, effectiveFairValue, { isVolatileDividend: divFairValueModel?.isVolatileDividend });
                                            const domainSpan = activeDomainMax - activeDomainMin;
                                            if (!spread || domainSpan <= 0) return null;
                                            const spreadStroke = spread.tone === 'green'
                                                ? '#10b981'
                                                : spread.tone === 'yellow'
                                                    ? '#f59e0b'
                                                    : spread.tone === 'red'
                                                        ? '#f43f5e'
                                                        : '#38bdf8';
                                            const spreadTextFill = spread.tone === 'green'
                                                ? '#6ee7b7'
                                                : spread.tone === 'yellow'
                                                    ? '#fcd34d'
                                                    : spread.tone === 'red'
                                                        ? '#fda4af'
                                                        : '#7dd3fc';
                                            const relHeight = Math.abs(fvVal - effectiveFairValue) / domainSpan;
                                            // Wähle aus 50 %, 68 %, 32 % der Strecke die Position mit dem grössten Abstand zu allen anderen rechten Linien inkl. Kursalarme
                                            const avoidVals = [
                                                effectivePurchasePrice,
                                                effectiveSellLimit,
                                                lowVal,
                                                highVal,
                                                lastDivPt.value,
                                                ...effectivePriceAlerts.map(a => a.effectivePrice)
                                            ].filter(
                                                (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
                                            );
                                            const candidates = [0.5, 0.7, 0.3];
                                            let bestY = effectiveFairValue + (fvVal - effectiveFairValue) * 0.5;
                                            let bestClearance = -1;
                                            for (const frac of candidates) {
                                                const cyVal = effectiveFairValue + (fvVal - effectiveFairValue) * frac;
                                                const clearance = avoidVals.length > 0
                                                    ? Math.min(...avoidVals.map(av => Math.abs(cyVal - av)))
                                                    : Number.POSITIVE_INFINITY;
                                                if (clearance > bestClearance) {
                                                    bestClearance = clearance;
                                                    bestY = cyVal;
                                                }
                                            }
                                            const hasEnoughSpace = relHeight >= 0.08 && bestClearance >= domainSpan * 0.048;
                                            const signPct = spread.diffPct > 0 ? '+' : '';
                                            const signAbs = spread.diffAbs > 0 ? '+' : '';
                                            const badgeText = `↕ Modell-Gap ${signPct}${spread.diffPct.toFixed(1)} % · ${signAbs}${formatCurrency(spread.diffAbs, displayCurrency, false)}`;
                                            return (
                                                <>
                                                    <ReferenceLine
                                                        segment={[
                                                            { x: lastDivPt.date, y: effectiveFairValue },
                                                            { x: lastDivPt.date, y: fvVal }
                                                        ]}
                                                        stroke={spreadStroke}
                                                        strokeWidth={2}
                                                        strokeDasharray="3 3"
                                                        strokeOpacity={0.95}
                                                    />
                                                    {hasEnoughSpace && (
                                                        <ReferenceDot
                                                            key={`div-fv-spread-${lastDivPt.date}`}
                                                            x={lastDivPt.date}
                                                            y={bestY}
                                                            r={0}
                                                            shape={(props: any) => {
                                                                const { cx, cy } = props;
                                                                if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
                                                                return (
                                                                    <g className="select-none pointer-events-none">
                                                                        <text
                                                                            x={cx - 10}
                                                                            y={cy + 4}
                                                                            textAnchor="end"
                                                                            fill={spreadTextFill}
                                                                            stroke="#080d1a"
                                                                            strokeWidth={3.5}
                                                                            paintOrder="stroke fill"
                                                                            fontSize={12}
                                                                            fontWeight={700}
                                                                        >
                                                                            {badgeText}
                                                                        </text>
                                                                    </g>
                                                                );
                                                            }}
                                                        />
                                                    )}
                                                </>
                                            );
                                        })()}
                                    </>
                                );
                            })()}
                            {/* Live End-Point Dot on current price (like Yahoo Finance) */}
                            {chartDisplayData.length > 0 && (() => {
                                if (isCompareActive && compareOverlay.summary?.primaryLastPoint) {
                                    const pt = compareOverlay.summary.primaryLastPoint;
                                    const liveDotColor = isPositive ? '#22c55e' : '#ef4444';
                                    return (
                                        <ReferenceDot
                                            key={`live-endpoint-${pt.date}-pct`}
                                            x={pt.date}
                                            y={pt.plotValue}
                                            r={5}
                                            shape={(props: any) => {
                                                const { cx, cy } = props;
                                                if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
                                                return (
                                                    <g className="pointer-events-none select-none" style={{ outline: 'none' }} tabIndex={-1}>
                                                        <circle cx={cx} cy={cy} r={8} fill={liveDotColor} fillOpacity={0.25} />
                                                        <circle cx={cx} cy={cy} r={4} fill={liveDotColor} stroke="#ffffff" strokeWidth={1.5} />
                                                    </g>
                                                );
                                            }}
                                        />
                                    );
                                }
                                const lastPoint = displayData[displayData.length - 1];
                                if (!lastPoint || typeof lastPoint.value !== 'number') return null;
                                const isExtendedDuplicateLive = Boolean(
                                    (selectedRange === '1D' || selectedRange === '1W') &&
                                    showPrePost &&
                                    effectiveExtendedHours?.price &&
                                    Math.abs(effectiveExtendedHours.price - lastPoint.value) < 0.015
                                );
                                const liveDotColor = lastPoint.session === 'post' ? '#818cf8' : lastPoint.session === 'pre' ? '#f59e0b' : (!isMarketOpen ? '#ef4444' : (isPositive ? '#22c55e' : '#ef4444'));
                                const liveLabelColor = lastPoint.session === 'post' ? '#a5b4fc' : lastPoint.session === 'pre' ? '#fbbf24' : (liveDotColor === '#22c55e' ? '#4ade80' : '#f87171');
                                return (
                                    <ReferenceDot
                                        key={`live-endpoint-${lastPoint.date}-px`}
                                        x={lastPoint.date}
                                        y={lastPoint.value}
                                        r={5}
                                        shape={(props: any) => {
                                            const { cx, cy } = props;
                                            if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
                                            const rawOff = rightLabelYOffsets.get('livePrice');
                                            const labelY = rawOff !== undefined ? cy + rawOff : (cy < 26 ? cy + 16 : cy - 9);
                                            return (
                                                <g className="pointer-events-none select-none" style={{ outline: 'none' }} tabIndex={-1}>
                                                    <circle cx={cx} cy={cy} r={8} fill={liveDotColor} fillOpacity={0.25} />
                                                    <circle cx={cx} cy={cy} r={4} fill={liveDotColor} stroke="#ffffff" strokeWidth={1.5} />
                                                    {!isExtendedDuplicateLive && (
                                                        <text
                                                            x={cx - 10}
                                                            y={labelY}
                                                            textAnchor="end"
                                                            fill={liveLabelColor}
                                                            stroke="#080d1a"
                                                            strokeWidth={3.2}
                                                            paintOrder="stroke fill"
                                                            fontSize={12}
                                                            fontWeight={700}
                                                        >
                                                            Kurs · {formatCurrency(lastPoint.value, displayCurrency, false)}
                                                        </text>
                                                    )}
                                                </g>
                                            );
                                        }}
                                    />
                                );
                            })()}
                            {/* Live End-Point Dot on comparison overlay */}
                            {isCompareActive && compareOverlay.summary?.lastComparePoint && (
                                <ReferenceDot
                                    key={`compare-endpoint-${compareOverlay.summary.lastComparePoint.date}`}
                                    x={compareOverlay.summary.lastComparePoint.date}
                                    y={compareOverlay.summary.lastComparePoint.comparePlotValue}
                                    r={5}
                                    shape={(props: any) => {
                                        const { cx, cy } = props;
                                        if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
                                        return (
                                            <g className="pointer-events-none select-none" style={{ outline: 'none' }} tabIndex={-1}>
                                                <circle cx={cx} cy={cy} r={8} fill="#38bdf8" fillOpacity={0.25} />
                                                <circle cx={cx} cy={cy} r={4} fill="#38bdf8" stroke="#ffffff" strokeWidth={1.5} />
                                            </g>
                                        );
                                    }}
                                />
                            )}
                        </AreaChart>
                    </ResponsiveContainer>
                )}
            </div>
        </div>
    );

    // Custom app-themed comparison picker popover rendered via portal so overflow-x-auto / fullscreen never clip it
    const comparePickerPortal = (showComparePicker && comparePickerPos && typeof document !== 'undefined') ? createPortal(
        (() => {
            const matchesFilter = (item: CompareTarget) => {
                if (compareFilterTab === 'all') return true;
                if (compareFilterTab === 'commodity') return Boolean(item.isCommodity);
                return item.kind === compareFilterTab;
            };
            const filteredBenchmarks = compareBenchmarks.filter(matchesFilter);
            const filteredPortfolio = comparePortfolioItems.filter(matchesFilter);

            const etfCount = compareBenchmarks.filter(i => i.kind === 'etf').length + comparePortfolioItems.filter(i => i.kind === 'etf').length;
            const stockCount = comparePortfolioItems.filter(i => i.kind === 'stock').length;

            return (
                <div
                    ref={comparePopoverRef}
                    style={{ top: comparePickerPos.top, left: comparePickerPos.left }}
                    className="fixed z-[10050] w-[min(410px,calc(100vw-16px))] bg-card border border-slate-300 dark:border-slate-700/80 rounded-xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
                >
                    <div className="p-2.5 border-b border-slate-200 dark:border-slate-700/80 bg-muted/30 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-foreground">Vergleichs-Titel wählen</span>
                            {compareTarget && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        handleClearCompare();
                                        setShowComparePicker(false);
                                    }}
                                    className="text-xs font-semibold text-rose-500 hover:text-rose-400 cursor-pointer"
                                >
                                    Entfernen
                                </button>
                            )}
                        </div>
                        {/* Vorauswahl-Filter: Alle / Rohstoffe / Indizes / ETFs / Aktien */}
                        <div className="h-7 grid grid-cols-5 gap-0.5 p-0.5 rounded-lg bg-background/80 border border-slate-300 dark:border-slate-700/80">
                            {([
                                { id: 'all', label: 'Alle' },
                                { id: 'commodity', label: 'Rohstoffe' },
                                { id: 'index', label: 'Indizes' },
                                { id: 'etf', label: `ETFs ${etfCount}` },
                                { id: 'stock', label: `Aktien ${stockCount}` },
                            ] as const).map((tab) => (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => setCompareFilterTab(tab.id)}
                                    className={cn(
                                        "h-6 inline-flex items-center justify-center px-1 py-0 rounded-md text-xs font-bold leading-normal transition-colors cursor-pointer whitespace-nowrap",
                                        compareFilterTab === tab.id
                                            ? "bg-sky-600 text-white shadow-sm"
                                            : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                                    )}
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="max-h-[360px] overflow-y-auto p-1.5 space-y-2">
                        {filteredBenchmarks.length > 0 && (
                            <div>
                                <div className="px-2 py-1 text-xs font-semibold text-muted-foreground">
                                    {compareFilterTab === 'commodity'
                                        ? 'Edelmetalle, Minen & Makro'
                                        : compareFilterTab === 'etf'
                                            ? 'Empfohlen · Welt-, Metall- & Minen-ETFs'
                                            : compareFilterTab === 'index'
                                                ? 'Märkte, Indizes & Futures'
                                                : 'Empfohlen · Rohstoffe, Märkte & Indizes'}
                                </div>
                                <div className="space-y-0.5">
                                    {filteredBenchmarks.map((item) => {
                                        const isSelected = compareTarget?.symbol.toUpperCase() === item.symbol.toUpperCase();
                                        return (
                                            <button
                                                key={`bench-${item.symbol}`}
                                                type="button"
                                                onClick={() => handleSelectCompareTarget(item)}
                                                className={cn(
                                                    "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors cursor-pointer",
                                                    isSelected
                                                        ? "bg-sky-500/20 text-sky-600 dark:text-sky-300 font-bold"
                                                        : "hover:bg-muted/70 text-foreground"
                                                )}
                                            >
                                                <div className="min-w-0 flex-1">
                                                    <div className="font-semibold truncate">{item.name}</div>
                                                    <div className="text-xs text-muted-foreground font-mono truncate">{item.symbol}</div>
                                                </div>
                                                <div className="flex items-center gap-1.5 shrink-0">
                                                    {item.badge && (
                                                        <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground text-xs font-medium">
                                                            {item.badge}
                                                        </span>
                                                    )}
                                                    {isSelected && <Check className="size-3.5 text-sky-500 shrink-0" />}
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {filteredPortfolio.length > 0 && (
                            <div>
                                <div className={cn(
                                    "px-2 py-1 text-xs font-semibold text-muted-foreground",
                                    filteredBenchmarks.length > 0 && "border-t border-border/60 pt-2"
                                )}>
                                    {compareFilterTab === 'etf'
                                        ? 'Depot & Watchlist · ETFs'
                                        : compareFilterTab === 'stock'
                                            ? 'Depot & Watchlist · Aktien'
                                            : 'Depot & Watchlist'}
                                </div>
                                <div className="space-y-0.5">
                                    {filteredPortfolio.map((item) => {
                                        const isSelected = compareTarget?.symbol.toUpperCase() === item.symbol.toUpperCase();
                                        return (
                                            <button
                                                key={`port-${item.symbol}`}
                                                type="button"
                                                onClick={() => handleSelectCompareTarget(item)}
                                                className={cn(
                                                    "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors cursor-pointer",
                                                    isSelected
                                                        ? "bg-sky-500/20 text-sky-600 dark:text-sky-300 font-bold"
                                                        : "hover:bg-muted/70 text-foreground"
                                                )}
                                            >
                                                <div className="min-w-0 flex-1">
                                                    <div className="font-semibold truncate">{item.name}</div>
                                                    <div className="text-xs text-muted-foreground font-mono truncate">{item.symbol}</div>
                                                </div>
                                                <div className="flex items-center gap-1.5 shrink-0">
                                                    {item.badge && (
                                                        <span className={cn(
                                                            "px-1.5 py-0.5 rounded text-xs font-medium",
                                                            item.badge === 'Depot'
                                                                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                                                : "bg-muted text-muted-foreground"
                                                        )}>
                                                            {item.badge}
                                                        </span>
                                                    )}
                                                    {isSelected && <Check className="size-3.5 text-sky-500 shrink-0" />}
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {filteredBenchmarks.length === 0 && filteredPortfolio.length === 0 && (
                            <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                                Keine passenden Titel gefunden
                            </div>
                        )}
                    </div>
                </div>
            );
        })(),
        document.body
    ) : null;

    if (isFullscreen && typeof document !== 'undefined') {
        return (
            <>
                <div className="w-full h-[280px] sm:h-[320px] border border-dashed border-border/60 rounded-xl flex flex-col items-center justify-center gap-2.5 text-muted-foreground bg-muted/10 p-4">
                    <div className="flex items-center gap-2 text-primary">
                        <Maximize2 className="size-5" />
                        <span className="text-sm font-bold text-foreground">Chart in Großansicht geöffnet</span>
                    </div>
                    <p className="text-xs text-muted-foreground text-center max-w-sm">
                        {showFibonacci ? 'Fibonacci-Retracements im Vollbild-Modus aktiv.' : 'Großansicht des Kursverlaufs aktiv.'}
                    </p>
                    <button
                        type="button"
                        onClick={handleToggleFullscreen}
                        className="px-3 py-1 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-all shadow-sm cursor-pointer"
                    >
                        Großansicht verkleinern (Esc)
                    </button>
                </div>
                {createPortal(chartContent, document.body)}
                {comparePickerPortal}
            </>
        );
    }

    return (
        <>
            {chartContent}
            {comparePickerPortal}
        </>
    );
}
