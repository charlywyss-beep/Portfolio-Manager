import { useState, useEffect, useMemo, useCallback, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Activity,
    ArrowUpRight,
    BarChart2,
    ChevronDown,
    ChevronUp,
    Flame,
    Info,
    LineChart,
    RefreshCw,
    Scale,
    TrendingDown,
    TrendingUp
} from 'lucide-react';
import {
    Area,
    AreaChart,
    CartesianGrid,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis
} from 'recharts';
import { cn } from '../utils';
import { InfoHelp, type InfoHelpItem } from './InfoHelp';
import { BottomingPhaseCard } from './BottomingPhaseCard';
import {
    loadPreciousMetalsAmpel,
    sliceAmpelSeriesByRange,
    type AmpelColor,
    type AmpelId,
    type AmpelRange,
    type AmpelSignalResult,
    type MetalMode,
    type PreciousMetalsAmpelSnapshot
} from '../utils/preciousMetalsAmpel';

interface PreciousMetalsAmpelCardProps {
    variant?: 'embedded' | 'full';
    returnTab?: string;
    onOpenFullTab?: () => void;
    refreshSignal?: number;
}

interface AmpelAutoRefreshConfig {
    intervalMs: number | null;
    shortLabel: string;
}

function getAmpelAutoRefreshConfig(now: Date = new Date()): AmpelAutoRefreshConfig {
    const day = now.getDay(); // 0 = So, 6 = Sa
    if (day === 0 || day === 6) {
        return {
            intervalMs: null,
            shortLabel: 'Wochenend-Pause'
        };
    }
    const totalMinutes = now.getHours() * 60 + now.getMinutes();
    // US-Hauptbörse 15:30 bis 22:15 Uhr MEZ/MESZ: alle 15 Min.
    if (totalMinutes >= 15 * 60 + 30 && totalMinutes <= 22 * 60 + 15) {
        return {
            intervalMs: 15 * 60 * 1000,
            shortLabel: 'Auto 15 Min.'
        };
    }
    // Übrige Werktagszeit: alle 60 Min.
    return {
        intervalMs: 60 * 60 * 1000,
        shortLabel: 'Auto 60 Min.'
    };
}

const TOOLBAR_BTN_BASE =
    'h-7 inline-flex items-center justify-center gap-1.5 px-2.5 rounded-lg border text-xs font-semibold leading-normal py-0 transition-all whitespace-nowrap shrink-0 cursor-pointer';

const TOOLBAR_BTN_INACTIVE =
    'bg-white hover:bg-slate-100 text-slate-700 border-slate-300 shadow-2xs dark:bg-background/80 dark:hover:bg-muted dark:text-foreground dark:border-slate-700/80';

const TOOLBAR_BTN_ACTIVE =
    'bg-blue-100/90 text-blue-900 border-blue-400 shadow-2xs dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/40';

function GuideCode({ children }: { children: string }) {
    return (
        <code className="inline-block px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 border border-slate-300 dark:border-slate-700/80 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap leading-normal">
            {children}
        </code>
    );
}

function GuideTag({ color, label }: { color: 'green' | 'yellow' | 'red' | 'blue' | 'teal' | 'purple'; label: string }) {
    const cls =
        color === 'green'
            ? 'bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/35'
            : color === 'yellow'
                ? 'bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35'
                : color === 'red'
                    ? 'bg-rose-100 text-rose-900 border-rose-400 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/35'
                    : color === 'teal'
                        ? 'bg-teal-100 text-teal-900 border-teal-400 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/35'
                        : color === 'purple'
                            ? 'bg-purple-100 text-purple-900 border-purple-400 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/35'
                            : 'bg-sky-100 text-sky-900 border-sky-400 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/35';
    return (
        <span className={cn('inline-flex items-center px-1.5 py-0.5 rounded-md border text-xs font-bold leading-normal whitespace-nowrap', cls)}>
            {label}
        </span>
    );
}

function GuideBullet({ label, children }: { label?: string; children: ReactNode }) {
    return (
        <li className="flex items-start gap-2.5">
            <span className="size-1.5 rounded-full bg-blue-500 shrink-0 mt-2" />
            <div className="min-w-0 flex-1 text-slate-700 dark:text-slate-300 leading-relaxed">
                {label && <strong className="text-slate-900 dark:text-white">{label}: </strong>}
                {children}
            </div>
        </li>
    );
}

function GuideCard({
    title,
    right,
    accentClass,
    children
}: {
    title?: string;
    right?: ReactNode;
    accentClass?: string;
    children: ReactNode;
}) {
    return (
        <div
            className={cn(
                'rounded-lg border border-slate-300 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/50 p-3 space-y-1.5',
                accentClass && cn('border-l-4', accentClass)
            )}
        >
            {(title || right) && (
                <div className="flex items-center justify-between gap-2 flex-wrap">
                    {title && <span className="font-bold text-slate-900 dark:text-white">{title}</span>}
                    {right}
                </div>
            )}
            {children}
        </div>
    );
}

const AMPEL_INFO_ITEMS: InfoHelpItem[] = [
    {
        id: 'ampel-step-1',
        term: 'Schritt 1 · Grundidee: Warum 4 Ampeln statt Bauchgefühl?',
        text: (
            <div className="space-y-2.5 text-sm">
                <GuideCard title="Objektives System statt Gefühl">
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Niemand erwischt zuverlässig genau das allertiefste Tief. Wer nach einem starken Kurssturz blind kauft,
                        greift oft ins fallende Messer – wer aus Angst nur zusieht, verpasst die eigentliche Rallye.
                    </p>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Das 4-Ampel-System ersetzt Bauchgefühl durch <strong className="text-slate-900 dark:text-white">vier messbare Fakten</strong>:
                        zwei Makro-Treiber für US-Dollar und US-Zinsen sowie zwei Markt-Signale über die relative Stärke der grossen Minen und der Junior-Minen.
                    </p>
                </GuideCard>

                <GuideCard title="Wichtiger Unterschied · Physisch vs. Minen">
                    <ul className="space-y-1.5">
                        <GuideBullet label="Physisches Gold & Silber">
                            Etwa ein physischer ETF wie <GuideCode>ZSIL.SW</GuideCode> oder Barren – eignet sich auch zum langfristigen Halten.
                        </GuideBullet>
                        <GuideBullet label="Gold- & Silberminen">
                            ETFs wie <GuideCode>GDX</GuideCode> <GuideCode>GDXJ</GuideCode> <GuideCode>SIL</GuideCode> <GuideCode>SILJ</GuideCode> sind
                            stark zyklisch mit hohem Hebel auf die Gewinnmarge – sie gehören gezielt in Phasen mit Rückenwind.
                        </GuideBullet>
                    </ul>
                </GuideCard>
            </div>
        )
    },
    {
        id: 'ampel-step-2',
        term: 'Schritt 2 · Die 4 Ampeln einfach erklärt · Fallend = Gut',
        text: (
            <div className="space-y-2.5 text-sm">
                <GuideCard title="1 · US-Dollar" right={<GuideCode>DXY</GuideCode>}>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Der US-Dollar ist der wichtigste globale Liquiditätsmesser. Steigt er über seinen <GuideCode>GD 50</GuideCode>,
                        werden Edelmetalle weltweit teurer – das bremst Gold und Silber.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                        <GuideTag color="green" label="Grün" />
                        <span className="text-slate-700 dark:text-slate-300">Dollar fällt unter <GuideCode>GD 50</GuideCode></span>
                        <span className="text-slate-400">·</span>
                        <GuideTag color="red" label="Rot" />
                        <span className="text-slate-700 dark:text-slate-300">Dollar steigt über <GuideCode>GD 50</GuideCode></span>
                    </div>
                </GuideCard>

                <GuideCard title="2 · US 10J Zinsen" right={<GuideCode>^TNX</GuideCode>}>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Gold und Silber zahlen keine Dividende und keine Zinsen. Liegen sichere US-Staatsanleihen
                        bei <GuideCode>4.5 % bis 5 %</GuideCode>, sind sie echte Konkurrenz für Edelmetalle.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                        <GuideTag color="green" label="Grün" />
                        <span className="text-slate-700 dark:text-slate-300">Unter <GuideCode>4.65 %</GuideCode> &amp; <GuideCode>GD 50</GuideCode></span>
                        <span className="text-slate-400">·</span>
                        <GuideTag color="yellow" label="Gelb" />
                        <span className="text-slate-700 dark:text-slate-300">Erste fallende Hochs</span>
                    </div>
                </GuideCard>

                <GuideCard
                    title="3 · Metall vs. Grosse Minen"
                    right={
                        <div className="flex items-center gap-1.5">
                            <GuideCode>GLD / GDX</GuideCode>
                            <GuideCode>SLV / SIL</GuideCode>
                        </div>
                    }
                >
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Wichtig ist die Richtung: Oben steht das Metall, unten die Minen. <strong className="text-slate-900 dark:text-white">Fällt das Ratio</strong>,
                        laufen die Minen stärker als Gold oder Silber selbst – historisch oft der früheste Vorläufer einer neuen Aufwärtswelle.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                        <GuideTag color="green" label="Grün" />
                        <span className="text-slate-700 dark:text-slate-300">Ratio fällt · Minen stärker</span>
                        <span className="text-slate-400">·</span>
                        <GuideTag color="red" label="Rot" />
                        <span className="text-slate-700 dark:text-slate-300">Ratio steigt · Minen schwächer</span>
                    </div>
                </GuideCard>

                <GuideCard
                    title="4 · Grosse vs. Junior-Minen"
                    right={
                        <div className="flex items-center gap-1.5">
                            <GuideCode>GDX / GDXJ</GuideCode>
                            <GuideCode>SIL / SILJ</GuideCode>
                        </div>
                    }
                >
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Grosse Konzerne wie <GuideCode>GDX</GuideCode> oder <GuideCode>SIL</GuideCode> liefern Substanz,
                        kleinere Junior-Minen wie <GuideCode>GDXJ</GuideCode> oder <GuideCode>SILJ</GuideCode> bieten im echten Bullenmarkt den stärksten Hebel.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                        <GuideTag color="green" label="Grün" />
                        <span className="text-slate-700 dark:text-slate-300">Ratio fällt · Juniors führen</span>
                        <span className="text-slate-400">·</span>
                        <GuideTag color="red" label="Rot" />
                        <span className="text-slate-700 dark:text-slate-300">Juniors hinken hinterher</span>
                    </div>
                </GuideCard>
            </div>
        )
    },
    {
        id: 'ampel-step-3',
        term: 'Schritt 3 · Den 2-Fenster-Split-Chart richtig lesen',
        text: (
            <div className="space-y-2.5 text-sm">
                <GuideCard title="Synchroner Doppel-Chart per Klick">
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Ein Klick auf eine der <strong className="text-slate-900 dark:text-white">4 Ampel-Kacheln</strong> oder auf eine{' '}
                        <strong className="text-slate-900 dark:text-white">Trigger-Marke</strong> unten rechts lädt links automatisch den passenden Doppel-Chart:
                    </p>
                    <ul className="space-y-1.5 pt-0.5">
                        <GuideBullet label="Oberes Fenster">
                            Zeigt den Treiber <GuideCode>DXY</GuideCode> oder <GuideCode>US 10J</GuideCode> bzw. das Ratio{' '}
                            <GuideCode>GLD / GDX</GuideCode> <GuideCode>SLV / SIL</GuideCode> <GuideCode>GDX / GDXJ</GuideCode> <GuideCode>SIL / SILJ</GuideCode>.
                        </GuideBullet>
                        <GuideBullet label="Unteres Fenster">
                            Zeigt im exakt gleichen Zeitraum den Preis von Gold, Silber oder dem passenden Minen-ETF.
                        </GuideBullet>
                        <GuideBullet label="Synchrones Fadenkreuz">
                            Fährst du mit der Maus über eine Kurve, laufen beide Fenster gleichzeitig mit – so erkennst du sofort,
                            wie Gold oder Silber auf Dollar- und Zinswenden reagiert haben.
                        </GuideBullet>
                        <GuideBullet label="Gelbe Linie GD 50 & Zeiträume">
                            Die gestrichelte <GuideCode>GD 50</GuideCode>-Linie dient als Trend-Grenze. Mit{' '}
                            <GuideCode>3 M</GuideCode> <GuideCode>6 M</GuideCode> <GuideCode>1 J</GuideCode> <GuideCode>3 J</GuideCode> wechselst du
                            zwischen Nahaufnahme und mehrjährigem Zyklus; <GuideCode>Detail-Chart</GuideCode> öffnet die grosse Einzelansicht.
                        </GuideBullet>
                    </ul>
                </GuideCard>
            </div>
        )
    },
    {
        id: 'ampel-step-4',
        term: 'Schritt 4 · Gold / Silber Ratio & Live-Kurse rechts nutzen',
        text: (
            <div className="space-y-2.5 text-sm">
                <GuideCard title="Gold / Silber Ratio · Bewertung & Richtung">
                    <ul className="space-y-1.5">
                        <GuideBullet label="Bewertung">
                            Zeigt, wie viele Unzen Silber man für eine Unze Gold bekommt. Ein Wert über <GuideCode>80</GuideCode> bedeutet,
                            dass Silber im historischen Vergleich günstig gegenüber Gold ist.
                        </GuideBullet>
                        <GuideBullet label="Richtung beim Timing">
                            Steigt das Ratio im <GuideCode>1 M</GuideCode>-Vergleich noch stark mit <GuideCode>+</GuideCode> an,
                            trifft ein Abverkauf Silber aktuell härter als Gold. Erst wenn das Ratio wieder mit <GuideCode>-</GuideCode> fällt,
                            übernimmt Silber die Führung.
                        </GuideBullet>
                    </ul>
                </GuideCard>

                <GuideCard title="Live-Kurse rechts · Spot, Minen & Juniors">
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Zeigen <GuideCode>Spot</GuideCode>, <GuideCode>Grosse Minen</GuideCode> und <GuideCode>Juniors</GuideCode> direkt untereinander
                        mit <GuideCode>1 M</GuideCode>-Verlauf und Tagesänderung <GuideCode>1 T</GuideCode>. Ein Klick auf den Namen öffnet den{' '}
                        <strong className="text-slate-900 dark:text-white">Detail-Chart</strong>, das Balken-Symbol rechts öffnet die{' '}
                        <strong className="text-slate-900 dark:text-white">10-Jahres-Saisonalität</strong>.
                    </p>
                </GuideCard>
            </div>
        )
    },
    {
        id: 'ampel-step-5',
        term: 'Schritt 5 · Charttechnik-Timing: Die 5 Phasen der Bodenbildung',
        text: (
            <div className="space-y-2.5 text-sm">
                <GuideCard title="Makro-Wetter vs. Chart-Timing">
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Die 4 Ampeln zeigen das <strong className="text-slate-900 dark:text-white">Makro-Wetter</strong>, die Karte{' '}
                        <strong className="text-slate-900 dark:text-white">Bodenbildung &amp; Trendwende</strong> zeigt das{' '}
                        <strong className="text-slate-900 dark:text-white">Timing im Chart</strong>. Über die zwei Buttons oben rechts wechselst du
                        zwischen Spot und Minen; über <GuideCode>1/5 Details</GuideCode> klappst du alle fünf technischen Prüfpunkte einzeln auf.
                    </p>
                </GuideCard>

                <div className="space-y-1.5">
                    {[
                        { color: 'red' as const, badge: 'Phase 1 · Abwärtstrend', text: <>Kurs markiert neue Tiefs unter fallendem <GuideCode>GD 50</GuideCode> und <GuideCode>SMA 200</GuideCode> – noch kein Boden.</> },
                        { color: 'yellow' as const, badge: 'Phase 2 · Stabilisierung', text: <>Das Tief hält mind. 2 Wochen mit spürbarer Erholung ab <GuideCode>+5 %</GuideCode>, liegt aber noch unter fallendem <GuideCode>GD 50</GuideCode> – Vorsicht vor Strohfeuern und erneutem Tief-Test.</> },
                        { color: 'blue' as const, badge: 'Phase 3 · Bodenbildung', text: <>Höheres Tief als W-Formation oder Ausbruch über den <GuideCode>GD 50</GuideCode> – erste technisch belastbare Basis.</> },
                        { color: 'teal' as const, badge: 'Phase 4 · Trendbruch', text: <>Kurs hält sich nachhaltig über der 200-Tage-Linie <GuideCode>SMA 200</GuideCode>.</> },
                        { color: 'green' as const, badge: 'Phase 5 · Trendwende', text: <>Goldenes Kreuz – der <GuideCode>GD 50</GuideCode> kreuzt den <GuideCode>SMA 200</GuideCode> nach oben als bestätigter Aufwärtstrend.</> },
                    ].map(row => (
                        <div
                            key={row.badge}
                            className="flex flex-col sm:flex-row sm:items-start gap-2 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/50 px-3 py-2"
                        >
                            <div className="sm:w-[170px] shrink-0">
                                <GuideTag color={row.color} label={row.badge} />
                            </div>
                            <div className="min-w-0 flex-1 text-slate-700 dark:text-slate-300 leading-snug">
                                {row.text}
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        )
    },
    {
        id: 'ampel-step-6',
        term: 'Schritt 6 · Trigger-Marken für Grün & Kursalarme nutzen',
        text: (
            <div className="space-y-2.5 text-sm">
                <GuideCard title="Schwellenwerte & Kursalarm-Praxis">
                    <ul className="space-y-1.5">
                        <GuideBullet label="Exakte Schwellen auf einen Blick">
                            Die Karte <strong className="text-slate-900 dark:text-white">Trigger-Marken für Grün</strong> unten rechts zeigt für jede Ampel den konkreten Wert,
                            ab dem das Signal auf Grün dreht – etwa <GuideCode>US-Dollar</GuideCode> unter <GuideCode>GD 50</GuideCode>,{' '}
                            <GuideCode>US 10J Zinsen</GuideCode> unter <GuideCode>4.65 %</GuideCode> oder das Ratio unter <GuideCode>GD 50</GuideCode>.
                        </GuideBullet>
                        <GuideBullet label="Direkt in den Chart springen">
                            Ein Klick auf eine Trigger-Zeile lädt links sofort den dazugehörigen Split-Chart.
                        </GuideBullet>
                        <GuideBullet label="Kursalarm statt Dauerbeobachtung">
                            Übernimm die wichtigste Marke als <strong className="text-slate-900 dark:text-white">Kursalarm</strong> in der linken Sidebar – zum Beispiel{' '}
                            <GuideCode>DX-Y.NYB</GuideCode> unter den aktuellen <GuideCode>GD 50</GuideCode>. Die App meldet sich dann automatisch, sobald eine Ampel dreht.
                        </GuideBullet>
                    </ul>
                </GuideCard>
            </div>
        )
    },
    {
        id: 'ampel-step-7',
        term: 'Schritt 7 · Klare Entscheidungsregel: Wann Order aufgeben – und wann NICHT?',
        text: (
            <div className="space-y-2.5 text-sm">
                <GuideCard
                    title="1 · KEIN Auftrag · Hände stillhalten"
                    right={<GuideTag color="red" label="0 Grün · Abwarten" />}
                    accentClass="border-l-rose-600 dark:border-l-rose-500"
                >
                    <ul className="space-y-1.5">
                        <GuideBullet>
                            <strong className="text-slate-900 dark:text-white">0 Ampeln Grün</strong> bei <GuideCode>3 bis 4 Rot</GuideCode> und
                            Bodenbildung noch in <strong className="text-slate-900 dark:text-white">Phase 1 · Abwärtstrend</strong>.
                        </GuideBullet>
                        <GuideBullet label="Strohfeuer-Falle">
                            Springt der Kurs 2 bis 3 Tage steil hoch, während <GuideCode>GD 50</GuideCode> weiter fällt und der US-Dollar auf Rot steht,
                            <strong className="text-slate-900 dark:text-white"> nicht</strong> per „Jetzt ausführen“ hinterherlaufen.
                        </GuideBullet>
                    </ul>
                </GuideCard>

                <GuideCard
                    title="2 · Defensiver Abstauber-Auftrag"
                    right={<GuideTag color="yellow" label="1. Tranche · 20–30 %" />}
                    accentClass="border-l-amber-600 dark:border-l-amber-500"
                >
                    <ul className="space-y-1.5">
                        <GuideBullet>
                            Mindestens <strong className="text-slate-900 dark:text-white">1 Ampel Grün + 1 Gelb</strong> als Frühphase und
                            Bodenbildung ab <strong className="text-slate-900 dark:text-white">Phase 2 · Stabilisierung</strong>.
                        </GuideBullet>
                        <GuideBullet label="Geeignet für">
                            Nur physisches Gold oder Silber wie <GuideCode>ZSIL.SW</GuideCode> – noch nicht für riskante Junior-Minen.
                        </GuideBullet>
                        <GuideBullet label="Ausführung">
                            Tiefe <strong className="text-slate-900 dark:text-white">Limit-Order</strong> nahe dem Korrektur-Tief mit 1 bis 2 Wochen Gültigkeit.
                            Läuft sie ab, das Limit nicht nach oben ziehen.
                        </GuideBullet>
                    </ul>
                </GuideCard>

                <GuideCard
                    title="3 · Echter Kauf-Auslöser · Haupt-Order"
                    right={<GuideTag color="blue" label="2. Tranche · 35–40 %" />}
                    accentClass="border-l-blue-600 dark:border-l-blue-500"
                >
                    <ul className="space-y-1.5">
                        <GuideBullet>
                            <strong className="text-slate-900 dark:text-white">Mindestens 2 Ampeln Grün</strong> – besonders stark, sobald der US-Dollar
                            unter <GuideCode>GD 50</GuideCode> fällt oder die Zinsen unter <GuideCode>4.65 %</GuideCode> und <GuideCode>GD 50</GuideCode> drehen.
                        </GuideBullet>
                        <GuideBullet>
                            Bodenbildung mindestens <strong className="text-slate-900 dark:text-white">Phase 2 bis 3</strong> mit höherem Tief oder Ausbruch über <GuideCode>GD 50</GuideCode>.
                        </GuideBullet>
                        <GuideBullet label="Ausführung">
                            Aktive <strong className="text-slate-900 dark:text-white">Limit-Order</strong> bei Rücksetzern – geeignet für physisches Metall
                            sowie erste Positionen in grossen Minen wie <GuideCode>GDX</GuideCode> oder <GuideCode>SIL</GuideCode>.
                        </GuideBullet>
                    </ul>
                </GuideCard>

                <GuideCard
                    title="4 · Volle Freigabe & Junior-Minen"
                    right={<GuideTag color="green" label="3. Tranche · 30–40 %" />}
                    accentClass="border-l-emerald-600 dark:border-l-emerald-500"
                >
                    <ul className="space-y-1.5">
                        <GuideBullet>
                            <strong className="text-slate-900 dark:text-white">3 oder 4 Ampeln Grün</strong> inklusive Junior-Minen auf Grün
                            und Charttechnik <strong className="text-slate-900 dark:text-white">ab Phase 3</strong> – also Bodenbildung, Trendbruch oder Trendwende über <GuideCode>GD 50</GuideCode> und <GuideCode>SMA 200</GuideCode>.
                        </GuideBullet>
                    </ul>
                </GuideCard>

                <GuideCard
                    title="5 · Wann bei Minen wieder verkaufen oder reduzieren?"
                    right={<GuideTag color="purple" label="Gewinne sichern · Verkauf" />}
                    accentClass="border-l-purple-600 dark:border-l-purple-500"
                >
                    <ul className="space-y-1.5">
                        <GuideBullet label="Physisches Gold & Silber">
                            Kannst du auch über schwächere Marktphasen hinweg langfristig im Depot halten.
                        </GuideBullet>
                        <GuideBullet label="Zyklische Minen">
                            Kippen die Ampeln nach einer starken Rallye zurück auf <strong className="text-slate-900 dark:text-white">2 oder 3 Rot</strong>,
                            weil der US-Dollar wieder über <GuideCode>GD 50</GuideCode> steigt und Minen oder Juniors zurückfallen, rechtzeitig Teilgewinne mitnehmen oder ein Verkaufs-Limit setzen.
                        </GuideBullet>
                    </ul>
                </GuideCard>
            </div>
        )
    }
];

const renderAmpelQuickGuide = (scrollToItem: (id: string) => void) => (
    <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-500/10 border border-sky-300 dark:border-sky-500/30">
        <div className="flex items-center justify-between gap-2 mb-2.5">
            <p className="font-bold text-sm text-sky-900 dark:text-sky-300">
                Schritt-für-Schritt-Anleitung · In 7 Schritten zum klaren Auftrag
            </p>
            <span className="text-xs text-sky-700 dark:text-sky-300/80 hidden sm:inline">
                Klick springt direkt zur Erklärung
            </span>
        </div>
        <ol className="space-y-1.5 text-xs sm:text-sm leading-snug text-slate-700 dark:text-muted-foreground">
            {[
                {
                    id: 'ampel-step-1',
                    num: 1,
                    title: 'Gold oder Silber wählen & Gesamt-Ampel ablesen',
                    desc: 'Oben rechts Metall wählen – die farbige Pille zeigt sofort Gegenwind, Frühphase oder Rückenwind.'
                },
                {
                    id: 'ampel-step-2',
                    num: 2,
                    title: 'Die 4 Ampeln prüfen · Fallend = Gut',
                    desc: 'US-Dollar, US 10J Zinsen, Metall / Minen und Junior-Minen – unter dem GD 50 dreht das Signal auf Grün.'
                },
                {
                    id: 'ampel-step-3',
                    num: 3,
                    title: 'Split-Chart per Klick gegenprüfen · Oben Treiber, unten Kurs',
                    desc: 'Klick auf eine Ampel zeigt links beide Kurven synchron übereinander inkl. gelber GD 50 Trend-Linie.'
                },
                {
                    id: 'ampel-step-4',
                    num: 4,
                    title: 'Gold / Silber Ratio & Live-Kurse abgleichen',
                    desc: 'Ratio über 80 = Silber günstig, aber erst ein fallendes Ratio startet den Schub. Klick öffnet Chart oder Saisonalität.'
                },
                {
                    id: 'ampel-step-5',
                    num: 5,
                    title: 'Charttechnik-Timing prüfen · Phase 1 bis 5',
                    desc: 'Rechts die Bodenbildung für Spot & Minen vergleichen: Phase 2 ist erst Stabilisierung, ab Phase 3 entsteht ein belastbarer Boden.'
                },
                {
                    id: 'ampel-step-6',
                    num: 6,
                    title: 'Trigger-Marken ablesen & Kursalarm setzen',
                    desc: 'Unten rechts stehen die exakten Schwellen für Grün – ideal als Alarm für Dollar oder Zinsen.'
                },
                {
                    id: 'ampel-step-7',
                    num: 7,
                    title: 'Order-Auslöser: Wann Auftrag stellen – und wann NICHT?',
                    desc: 'Klare Ja-/Nein-Regel: 0 Grün = warten, 1 Grün = höchstens kleines Abstauber-Limit, ab 2 Grün = Haupt-Order, 3–4 Grün = volle Grösse.'
                }
            ].map(step => (
                <li key={step.id}>
                    <button
                        type="button"
                        onClick={() => scrollToItem(step.id)}
                        className="w-full text-left flex items-start gap-2.5 p-1.5 -mx-1.5 rounded-lg hover:bg-sky-200/60 dark:hover:bg-sky-500/15 transition-colors cursor-pointer group"
                        title={`Zur ausführlichen Erklärung von Schritt ${step.num} springen`}
                    >
                        <span className="size-5 rounded-full bg-sky-600 group-hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center shrink-0 mt-0.5 transition-colors">
                            {step.num}
                        </span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="font-bold text-slate-900 dark:text-foreground group-hover:text-sky-700 dark:group-hover:text-sky-300 transition-colors">
                                {step.title}
                            </div>
                            <div className="text-xs text-slate-600 dark:text-muted-foreground">
                                {step.desc}
                            </div>
                        </div>
                        <span className="text-xs font-semibold text-sky-700/75 dark:text-sky-300/70 group-hover:text-sky-600 shrink-0 mt-0.5">↓</span>
                    </button>
                </li>
            ))}
        </ol>
    </div>
);

const AMPEL_INFO_FOOTER = (
    <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-300 dark:border-slate-700/80 p-3 text-xs space-y-2">
        <div className="font-bold text-slate-900 dark:text-white">
            Entscheidungshilfe · 4 Ampeln + Bodenbildung
        </div>
        <div className="space-y-1.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 rounded-md border border-slate-300 dark:border-slate-700/80 border-l-4 border-l-rose-600 dark:border-l-rose-500 bg-white dark:bg-slate-950/50 px-3 py-1.5">
                <span className="font-bold text-rose-800 dark:text-rose-400 sm:w-[300px] shrink-0 whitespace-nowrap">
                    0 Ampeln Grün · Phase 1 Abwärtstrend
                </span>
                <span className="text-slate-700 dark:text-slate-300 min-w-0 flex-1">
                    Kein Auftrag · Cash halten und bestehende Limits nicht erhöhen
                </span>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 rounded-md border border-slate-300 dark:border-slate-700/80 border-l-4 border-l-amber-600 dark:border-l-amber-500 bg-white dark:bg-slate-950/50 px-3 py-1.5">
                <span className="font-bold text-amber-800 dark:text-amber-400 sm:w-[300px] shrink-0 whitespace-nowrap">
                    1 Ampel Grün + 1 Gelb · ab Phase 2
                </span>
                <span className="text-slate-700 dark:text-slate-300 min-w-0 flex-1">
                    Kleine 1. Tranche 20–30 % · tiefes Limit, nur physisches Metall
                </span>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 rounded-md border border-slate-300 dark:border-slate-700/80 border-l-4 border-l-blue-600 dark:border-l-blue-500 bg-white dark:bg-slate-950/50 px-3 py-1.5">
                <span className="font-bold text-blue-800 dark:text-blue-400 sm:w-[300px] shrink-0 whitespace-nowrap">
                    2 Ampeln Grün · ab Phase 2 oder 3
                </span>
                <span className="text-slate-700 dark:text-slate-300 min-w-0 flex-1">
                    Haupt-Order 35–40 % · Limit bei Rücksetzer, Metall &amp; grosse Minen
                </span>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 rounded-md border border-slate-300 dark:border-slate-700/80 border-l-4 border-l-emerald-600 dark:border-l-emerald-500 bg-white dark:bg-slate-950/50 px-3 py-1.5">
                <span className="font-bold text-emerald-800 dark:text-emerald-400 sm:w-[300px] shrink-0 whitespace-nowrap">
                    3 oder 4 Ampeln Grün · ab Phase 3
                </span>
                <span className="text-slate-700 dark:text-slate-300 min-w-0 flex-1">
                    Volle Grösse &amp; Junior-Minen freigegeben · Aufwärtstrend laufen lassen
                </span>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 rounded-md border border-slate-300 dark:border-slate-700/80 border-l-4 border-l-purple-600 dark:border-l-purple-500 bg-white dark:bg-slate-950/50 px-3 py-1.5">
                <span className="font-bold text-purple-800 dark:text-purple-400 sm:w-[300px] shrink-0 whitespace-nowrap">
                    2 oder 3 Ampeln Rot · Rückfall nach Rallye
                </span>
                <span className="text-slate-700 dark:text-slate-300 min-w-0 flex-1">
                    Bei Minen Teilgewinne sichern oder Verkaufs-Limit setzen · Metall halten
                </span>
            </div>
        </div>
    </div>
);

function formatChNumber(val: number | null | undefined, decimals = 2): string {
    if (val === null || val === undefined || !Number.isFinite(val)) return '–';
    return val.toLocaleString('de-CH', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
    });
}

function formatWithUnit(val: number | null | undefined, unit: string, decimals = 2): string {
    const formatted = formatChNumber(val, decimals);
    if (formatted === '–') return '–';
    return unit ? `${formatted} ${unit}` : formatted;
}

function formatSignedPct(val: number | null | undefined, decimals = 1): string {
    if (val === null || val === undefined || !Number.isFinite(val)) return '–';
    return `${val >= 0 ? '+' : ''}${formatChNumber(val, decimals)} %`;
}

function formatShortTime(iso: string): string {
    try {
        const d = new Date(iso);
        const day = d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' });
        const time = d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
        return `${day} ${time}`;
    } catch {
        return '';
    }
}

function getColorClasses(color: AmpelColor) {
    if (color === 'green') {
        return {
            badge: 'bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/35',
            borderAccent: 'border-l-emerald-600 dark:border-l-emerald-500',
            text: 'text-emerald-800 dark:text-emerald-400',
            dotBg: 'bg-emerald-600 dark:bg-emerald-500',
            stroke: '#059669'
        };
    }
    if (color === 'yellow') {
        return {
            badge: 'bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35',
            borderAccent: 'border-l-amber-600 dark:border-l-amber-500',
            text: 'text-amber-800 dark:text-amber-400',
            dotBg: 'bg-amber-500',
            stroke: '#d97706'
        };
    }
    return {
        badge: 'bg-rose-100 text-rose-900 border-rose-400 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/35',
        borderAccent: 'border-l-rose-600 dark:border-l-rose-500',
        text: 'text-rose-800 dark:text-rose-400',
        dotBg: 'bg-rose-600 dark:bg-rose-500',
        stroke: '#e11d48'
    };
}

function TrafficLightHousing({ color }: { color: AmpelColor }) {
    const inactiveDot = 'bg-slate-400/70 dark:bg-slate-500/75 border border-slate-300/40 dark:border-slate-400/35';
    return (
        <div
            className="flex flex-col items-center justify-center gap-1.5 px-1.5 py-2 rounded-xl bg-slate-800 dark:bg-slate-950 border border-slate-600 dark:border-slate-700/80 shadow-inner shrink-0"
            aria-label={`Ampelstatus ${color === 'green' ? 'Grün' : color === 'yellow' ? 'Gelb' : 'Rot'}`}
        >
            <span
                className={cn(
                    'size-3 rounded-full transition-all',
                    color === 'red'
                        ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.85)] ring-1 ring-rose-300/70'
                        : inactiveDot
                )}
            />
            <span
                className={cn(
                    'size-3 rounded-full transition-all',
                    color === 'yellow'
                        ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)] ring-1 ring-amber-200/80'
                        : inactiveDot
                )}
            />
            <span
                className={cn(
                    'size-3 rounded-full transition-all',
                    color === 'green'
                        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)] ring-1 ring-emerald-200/80'
                        : inactiveDot
                )}
            />
        </div>
    );
}

interface SplitTooltipProps {
    active?: boolean;
    payload?: any[];
    label?: string;
    seriesLabel: string;
    unit: string;
    decimals: number;
    valueKey: 'topValue' | 'bottomValue';
    smaKey: 'topSma50' | 'bottomSma50';
    showSma: boolean;
}

function SplitChartTooltip({
    active,
    payload,
    label,
    seriesLabel,
    unit,
    decimals,
    valueKey,
    smaKey,
    showSma
}: SplitTooltipProps) {
    if (!active || !payload || payload.length === 0) return null;
    const row = payload[0]?.payload;
    if (!row) return null;

    const val = row[valueKey];
    const smaVal = row[smaKey];
    let dateStr = label || '';
    try {
        dateStr = new Date(row.date).toLocaleDateString('de-CH', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric'
        });
    } catch {
        // fallback to raw label
    }

    return (
        <div className="bg-white/95 dark:bg-card/95 backdrop-blur-md border border-slate-300 dark:border-slate-700/80 rounded-xl px-3 py-2 shadow-xl text-xs">
            <div className="font-bold text-slate-900 dark:text-foreground mb-1 tabular-nums">{dateStr}</div>
            <div className="flex items-center justify-between gap-4">
                <span className="text-slate-600 dark:text-muted-foreground">{seriesLabel}</span>
                <span className="font-bold text-slate-900 dark:text-foreground tabular-nums text-right">
                    {formatWithUnit(val, unit, decimals)}
                </span>
            </div>
            {showSma && typeof smaVal === 'number' && Number.isFinite(smaVal) && (
                <div className="flex items-center justify-between gap-4 mt-0.5">
                    <span className="text-amber-700 dark:text-amber-400">GD 50</span>
                    <span className="font-semibold text-amber-700 dark:text-amber-400 tabular-nums text-right">
                        {formatWithUnit(smaVal, unit, decimals)}
                    </span>
                </div>
            )}
        </div>
    );
}

export function PreciousMetalsAmpelCard({
    variant = 'embedded',
    returnTab = 'commodities',
    onOpenFullTab,
    refreshSignal = 0
}: PreciousMetalsAmpelCardProps) {
    const navigate = useNavigate();
    const isFull = variant === 'full';

    const [metal, setMetal] = useState<MetalMode>(() => {
        try {
            const saved = localStorage.getItem('portfolio_precious_metals_ampel_metal');
            if (saved === 'gold' || saved === 'silver') return saved;
        } catch {
            // ignore
        }
        return 'gold';
    });

    const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
        if (isFull) return false;
        try {
            return localStorage.getItem('portfolio_precious_metals_ampel_collapsed') === 'true';
        } catch {
            return false;
        }
    });

    const [selectedAmpelId, setSelectedAmpelId] = useState<AmpelId>('dollar');
    const [showSplitChart, setShowSplitChart] = useState<boolean>(isFull);
    const [showBottoming, setShowBottoming] = useState<boolean>(isFull);
    const [bottomingTarget, setBottomingTarget] = useState<'metal' | 'miners'>('metal');
    const [chartRange, setChartRange] = useState<AmpelRange>('1Y');
    const [showSma50, setShowSma50] = useState<boolean>(true);

    const [snapshot, setSnapshot] = useState<PreciousMetalsAmpelSnapshot | null>(null);
    const [loading, setLoading] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);

    const handleMetalChange = (next: MetalMode) => {
        setMetal(next);
        try {
            localStorage.setItem('portfolio_precious_metals_ampel_metal', next);
        } catch {
            // ignore
        }
    };

    const toggleCollapsed = () => {
        if (isFull) return;
        setIsCollapsed(prev => {
            const next = !prev;
            try {
                localStorage.setItem('portfolio_precious_metals_ampel_collapsed', String(next));
            } catch {
                // ignore
            }
            return next;
        });
    };

    const [autoRefreshLabel, setAutoRefreshLabel] = useState<string>(() => getAmpelAutoRefreshConfig().shortLabel);
    const lastFetchedAtRef = useRef<number>(0);

    const fetchAmpel = useCallback(async (targetMetal: MetalMode, forceRefresh = false) => {
        setLoading(true);
        setError(null);
        try {
            const res = await loadPreciousMetalsAmpel(targetMetal, { forceRefresh });
            if (res.signals.length === 0) {
                setError('Marktdaten für die Edelmetall-Ampel konnten aktuell nicht geladen werden.');
            }
            lastFetchedAtRef.current = Date.now();
            setAutoRefreshLabel(getAmpelAutoRefreshConfig().shortLabel);
            setSnapshot(res);
        } catch {
            setError('Fehler beim Laden der Edelmetall-Ampel.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchAmpel(metal, false);
    }, [metal, fetchAmpel]);

    // Externe Aktualisierung über Haupt-Button der Marktübersicht
    const prevRefreshSignalRef = useRef<number>(refreshSignal);
    useEffect(() => {
        if (refreshSignal > 0 && refreshSignal !== prevRefreshSignalRef.current) {
            prevRefreshSignalRef.current = refreshSignal;
            fetchAmpel(metal, true);
        }
    }, [refreshSignal, metal, fetchAmpel]);

    // Phasenabhängiger Auto-Refresh: 15 Min. US-Zeit, 60 Min. übrige Werktagszeit, Pause am Wochenende
    useEffect(() => {
        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        let cancelled = false;

        const scheduleNext = () => {
            if (cancelled) return;
            const cfg = getAmpelAutoRefreshConfig();
            setAutoRefreshLabel(cfg.shortLabel);
            // Am Wochenende alle 30 Min. nur lokal prüfen, ob bereits Montag ist – ohne Yahoo abzufragen
            const delayMs = cfg.intervalMs ?? 30 * 60 * 1000;
            timeoutId = setTimeout(() => {
                if (cancelled) return;
                const currentCfg = getAmpelAutoRefreshConfig();
                setAutoRefreshLabel(currentCfg.shortLabel);
                if (currentCfg.intervalMs !== null && document.visibilityState === 'visible') {
                    fetchAmpel(metal, true);
                }
                scheduleNext();
            }, delayMs);
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState !== 'visible') return;
            const cfg = getAmpelAutoRefreshConfig();
            setAutoRefreshLabel(cfg.shortLabel);
            if (cfg.intervalMs !== null && Date.now() - lastFetchedAtRef.current >= cfg.intervalMs) {
                fetchAmpel(metal, true);
            }
        };

        scheduleNext();
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
            cancelled = true;
            if (timeoutId) clearTimeout(timeoutId);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [metal, fetchAmpel]);

    const activeSignal: AmpelSignalResult | null = useMemo(() => {
        if (!snapshot || snapshot.signals.length === 0) return null;
        return snapshot.signals.find(s => s.id === selectedAmpelId) || snapshot.signals[0];
    }, [snapshot, selectedAmpelId]);

    const visibleSeries = useMemo(() => {
        if (!activeSignal) return [];
        return sliceAmpelSeriesByRange(activeSignal.series, chartRange);
    }, [activeSignal, chartRange]);

    const formatXAxisTick = useCallback((isoDate: string) => {
        try {
            const d = new Date(isoDate);
            if (chartRange === '3Y') {
                return d.toLocaleDateString('de-CH', { month: '2-digit', year: '2-digit' });
            }
            return d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' });
        } catch {
            return '';
        }
    }, [chartRange]);

    const openStockDetail = (symbol: string, label: string, currency = 'USD') => {
        navigate(
            `/stock/${encodeURIComponent(symbol)}?from=market-overview&tab=${encodeURIComponent(returnTab)}&name=${encodeURIComponent(label)}&currency=${encodeURIComponent(currency)}`
        );
    };

    const openSeasonality = (symbol: string) => {
        navigate(`/seasonality/${encodeURIComponent(symbol)}`);
    };

    const overallTheme = snapshot ? getColorClasses(snapshot.overallColor) : getColorClasses('yellow');
    const metalLabel = metal === 'gold' ? 'Gold' : 'Silber';
    const bottomSeriesColor = metal === 'gold' ? '#d97706' : '#0284c7';

    const handleCardSelect = (id: AmpelId) => {
        if (selectedAmpelId === id && showSplitChart && !isFull) {
            setShowSplitChart(false);
            return;
        }
        setSelectedAmpelId(id);
        setShowSplitChart(true);
    };

    const splitChartElement = activeSignal && visibleSeries.length > 0 ? (
        <div className={cn(
            'rounded-xl border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-950/60 shadow-xs flex flex-col',
            isFull ? 'p-3 gap-2 h-full' : 'p-3 sm:p-4 gap-3'
        )}>
            {/* Split-Chart Toolbar */}
            <div className="space-y-1 pb-2 border-b border-slate-200 dark:border-slate-700/70 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span className="text-sm font-bold text-slate-900 dark:text-foreground whitespace-nowrap">
                            Split-Chart · {activeSignal.title}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-blue-100/90 border border-blue-300 text-xs font-semibold text-blue-900 dark:bg-blue-500/10 dark:border-blue-500/30 dark:text-blue-300 whitespace-nowrap">
                            {activeSignal.directionHint}
                        </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        {(['3M', '6M', '1Y', '3Y'] as AmpelRange[]).map(r => (
                            <button
                                key={r}
                                type="button"
                                onClick={() => setChartRange(r)}
                                className={cn(
                                    TOOLBAR_BTN_BASE,
                                    chartRange === r ? TOOLBAR_BTN_ACTIVE : TOOLBAR_BTN_INACTIVE
                                )}
                            >
                                {r === '3M' ? '3 M' : r === '6M' ? '6 M' : r === '1Y' ? '1 J' : '3 J'}
                            </button>
                        ))}

                        <button
                            type="button"
                            onClick={() => setShowSma50(prev => !prev)}
                            className={cn(
                                TOOLBAR_BTN_BASE,
                                showSma50
                                    ? 'bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40'
                                    : TOOLBAR_BTN_INACTIVE
                            )}
                            title="50-Tage-Durchschnitt im Split-Chart ein- oder ausblenden"
                        >
                            GD 50
                        </button>

                        <button
                            type="button"
                            onClick={() =>
                                openStockDetail(
                                    activeSignal.bottomSymbol,
                                    activeSignal.bottomDisplayLabel,
                                    activeSignal.bottomUnit || 'USD'
                                )
                            }
                            className={cn(TOOLBAR_BTN_BASE, TOOLBAR_BTN_INACTIVE)}
                            title={`${activeSignal.bottomDisplayLabel} im grossen Detail-Chart öffnen`}
                        >
                            <span>Detail-Chart</span>
                            <ArrowUpRight className="size-3.5 shrink-0" />
                        </button>
                    </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-muted-foreground leading-snug">
                    {activeSignal.detail}
                </p>
            </div>

            {/* TOP PANE: Driver / Ratio */}
            <div className="flex-1 min-h-0 flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2 px-1 text-xs shrink-0">
                    <span className="font-bold text-slate-900 dark:text-foreground">
                        Oben · {activeSignal.topDisplayLabel}
                    </span>
                    <div className="flex items-center gap-3 tabular-nums">
                        {showSma50 && activeSignal.sma50 !== null && (
                            <span className="text-amber-700 dark:text-amber-400 font-semibold">
                                GD 50 {formatWithUnit(activeSignal.sma50, activeSignal.topUnit, activeSignal.topDecimals)}
                            </span>
                        )}
                        <span className="font-bold text-slate-900 dark:text-foreground">
                            {formatWithUnit(activeSignal.currentValue, activeSignal.topUnit, activeSignal.topDecimals)}
                        </span>
                    </div>
                </div>

                <div className={cn('w-full', isFull ? 'flex-1 min-h-[200px]' : 'h-[175px]')}>
                    <ResponsiveContainer width="100%" height="100%">
                        <AreaChart
                            data={visibleSeries}
                            syncId="precious-metals-ampel-sync"
                            margin={{ top: 6, right: 12, left: 2, bottom: 2 }}
                        >
                            <defs>
                                <linearGradient id="ampelTopFill" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.28} />
                                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-slate-300/70 dark:text-border/50" />
                            <XAxis dataKey="date" hide />
                            <YAxis
                                domain={['auto', 'auto']}
                                width={66}
                                tick={{ fontSize: 12, fill: 'currentColor' }}
                                className="text-slate-600 dark:text-muted-foreground"
                                tickFormatter={(v: number) => formatChNumber(v, activeSignal.topDecimals)}
                            />
                            <Tooltip
                                content={
                                    <SplitChartTooltip
                                        seriesLabel={activeSignal.topDisplayLabel}
                                        unit={activeSignal.topUnit}
                                        decimals={activeSignal.topDecimals}
                                        valueKey="topValue"
                                        smaKey="topSma50"
                                        showSma={showSma50}
                                    />
                                }
                            />
                            <Area
                                type="monotone"
                                dataKey="topValue"
                                stroke="#2563eb"
                                strokeWidth={2}
                                fill="url(#ampelTopFill)"
                                isAnimationActive={false}
                            />
                            {showSma50 && (
                                <Area
                                    type="monotone"
                                    dataKey="topSma50"
                                    stroke="#f59e0b"
                                    strokeWidth={1.6}
                                    strokeDasharray="4 3"
                                    fill="none"
                                    dot={false}
                                    activeDot={false}
                                    connectNulls
                                    isAnimationActive={false}
                                />
                            )}
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            </div>

            {/* BOTTOM PANE: Gold / Silber or Miners Benchmark */}
            <div className="flex-1 min-h-0 flex flex-col gap-1 pt-1.5 border-t border-slate-200 dark:border-slate-700/70">
                <div className="flex items-center justify-between gap-2 px-1 text-xs shrink-0">
                    <span className="font-bold text-slate-900 dark:text-foreground">
                        Unten · {activeSignal.bottomDisplayLabel}
                    </span>
                    <span className="font-bold text-slate-900 dark:text-foreground tabular-nums">
                        {formatWithUnit(
                            visibleSeries[visibleSeries.length - 1]?.bottomValue,
                            activeSignal.bottomUnit,
                            activeSignal.bottomDecimals
                        )}
                    </span>
                </div>

                <div className={cn('w-full', isFull ? 'flex-1 min-h-[212px]' : 'h-[175px]')}>
                    <ResponsiveContainer width="100%" height="100%">
                        <AreaChart
                            data={visibleSeries}
                            syncId="precious-metals-ampel-sync"
                            margin={{ top: 6, right: 12, left: 2, bottom: 4 }}
                        >
                            <defs>
                                <linearGradient id="ampelBottomFill" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor={bottomSeriesColor} stopOpacity={0.28} />
                                    <stop offset="95%" stopColor={bottomSeriesColor} stopOpacity={0.02} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-slate-300/70 dark:text-border/50" />
                            <XAxis
                                dataKey="date"
                                tick={{ fontSize: 12, fill: 'currentColor' }}
                                className="text-slate-600 dark:text-muted-foreground"
                                tickFormatter={formatXAxisTick}
                                minTickGap={42}
                            />
                            <YAxis
                                domain={['auto', 'auto']}
                                width={66}
                                tick={{ fontSize: 12, fill: 'currentColor' }}
                                className="text-slate-600 dark:text-muted-foreground"
                                tickFormatter={(v: number) => formatChNumber(v, activeSignal.bottomDecimals)}
                            />
                            <Tooltip
                                content={
                                    <SplitChartTooltip
                                        seriesLabel={activeSignal.bottomDisplayLabel}
                                        unit={activeSignal.bottomUnit}
                                        decimals={activeSignal.bottomDecimals}
                                        valueKey="bottomValue"
                                        smaKey="bottomSma50"
                                        showSma={showSma50}
                                    />
                                }
                            />
                            <Area
                                type="monotone"
                                dataKey="bottomValue"
                                stroke={bottomSeriesColor}
                                strokeWidth={2}
                                fill="url(#ampelBottomFill)"
                                isAnimationActive={false}
                            />
                            {showSma50 && (
                                <Area
                                    type="monotone"
                                    dataKey="bottomSma50"
                                    stroke="#f59e0b"
                                    strokeWidth={1.6}
                                    strokeDasharray="4 3"
                                    fill="none"
                                    dot={false}
                                    activeDot={false}
                                    connectNulls
                                    isAnimationActive={false}
                                />
                            )}
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            </div>
        </div>
    ) : null;

    const selectedBottoming =
        bottomingTarget === 'miners'
            ? (snapshot?.minersBottoming || snapshot?.metalBottoming || null)
            : (snapshot?.metalBottoming || snapshot?.minersBottoming || null);

    return (
        <div className={cn(
            'bg-slate-200/75 dark:bg-card/80 border border-slate-300 dark:border-slate-700/80 rounded-2xl shadow-sm backdrop-blur-sm transition-all',
            isFull ? 'p-2.5' : 'p-3'
        )}>
            {/* HEADER BAR */}
            <div
                className={cn(
                    'flex flex-wrap items-center justify-between gap-2',
                    !isFull && 'cursor-pointer select-none'
                )}
                onClick={!isFull ? toggleCollapsed : undefined}
            >
                <div className="flex items-center gap-2.5 min-w-0">
                    <div
                        className={cn(
                            'size-8 rounded-xl flex items-center justify-center shrink-0 border shadow-2xs',
                            metal === 'gold'
                                ? 'bg-amber-100 text-amber-800 border-amber-400/80 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30'
                                : 'bg-sky-100 text-sky-800 border-sky-400/80 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-500/30'
                        )}
                    >
                        <Flame className="size-4" />
                    </div>

                    <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-foreground tracking-tight leading-tight">
                                Edelmetall-Ampel · {metalLabel} / Minen
                            </h2>

                            {snapshot && (
                                <span
                                    className="h-7 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900/80 text-xs font-bold leading-normal inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap"
                                >
                                    <span className={cn('size-2 rounded-full shrink-0', overallTheme.dotBg)} />
                                    <span className="inline-flex items-center gap-1">
                                        <span className="text-emerald-700 dark:text-emerald-400">{snapshot.counts.green} Grün</span>
                                        <span className="text-slate-400 dark:text-slate-500">·</span>
                                        <span className="text-amber-600 dark:text-amber-400">{snapshot.counts.yellow} Gelb</span>
                                        <span className="text-slate-400 dark:text-slate-500">·</span>
                                        <span className="text-rose-700 dark:text-rose-400">{snapshot.counts.red} Rot</span>
                                    </span>
                                </span>
                            )}

                            {isFull && snapshot?.goldSilverRatio && (
                                <span className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700/80 text-xs font-semibold text-slate-800 dark:text-foreground inline-flex items-center gap-1.5 tabular-nums">
                                    <Scale className="size-3.5 text-slate-500 dark:text-muted-foreground" />
                                    <span>Gold / Silber Ratio {formatChNumber(snapshot.goldSilverRatio.current, 1)}</span>
                                    {snapshot.goldSilverRatio.change1MPct !== null && (
                                        <span
                                            className={cn(
                                                snapshot.goldSilverRatio.change1MPct <= 0
                                                    ? 'text-emerald-700 dark:text-emerald-400'
                                                    : 'text-rose-700 dark:text-rose-400'
                                            )}
                                        >
                                            1 M {formatSignedPct(snapshot.goldSilverRatio.change1MPct, 1)}
                                        </span>
                                    )}
                                </span>
                            )}

                            <div onClick={e => e.stopPropagation()}>
                                <InfoHelp
                                    title="Edelmetall-Ampel – Schritt-für-Schritt-Anleitung"
                                    header={renderAmpelQuickGuide}
                                    items={AMPEL_INFO_ITEMS}
                                    footer={AMPEL_INFO_FOOTER}
                                    buttonClassName={cn(TOOLBAR_BTN_BASE, TOOLBAR_BTN_INACTIVE)}
                                    trigger={
                                        <>
                                            <Info className="size-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                                            <span>Info &amp; Anleitung</span>
                                        </>
                                    }
                                />
                            </div>

                            {isFull && snapshot?.fetchedAt && (
                                <span className="text-xs text-slate-600 dark:text-muted-foreground hidden xl:inline tabular-nums">
                                    Stand {formatShortTime(snapshot.fetchedAt)} · {autoRefreshLabel}
                                </span>
                            )}
                        </div>

                        {!isFull && (
                            <p className="text-xs text-slate-600 dark:text-muted-foreground mt-0.5 truncate">
                                4-Ampel-System für Dollar, US 10J Zinsen, Minen-Stärke &amp; Junior-Hebel
                                {snapshot?.fetchedAt ? ` · Stand ${formatShortTime(snapshot.fetchedAt)} · ${autoRefreshLabel}` : ''}
                            </p>
                        )}
                    </div>
                </div>

                {/* RIGHT TOOLBAR (strictly uniform h-7 bordered buttons) */}
                <div
                    className="flex items-center gap-1.5 flex-wrap shrink-0"
                    onClick={e => e.stopPropagation()}
                >
                    <button
                        type="button"
                        onClick={() => handleMetalChange('gold')}
                        className={cn(
                            TOOLBAR_BTN_BASE,
                            metal === 'gold'
                                ? 'bg-amber-100 text-amber-950 border-amber-400 shadow-2xs dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/45'
                                : TOOLBAR_BTN_INACTIVE
                        )}
                    >
                        Gold
                    </button>
                    <button
                        type="button"
                        onClick={() => handleMetalChange('silver')}
                        className={cn(
                            TOOLBAR_BTN_BASE,
                            metal === 'silver'
                                ? 'bg-sky-100 text-sky-950 border-sky-400 shadow-2xs dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/45'
                                : TOOLBAR_BTN_INACTIVE
                        )}
                    >
                        Silber
                    </button>

                    <button
                        type="button"
                        onClick={() => fetchAmpel(metal, true)}
                        disabled={loading}
                        className={cn(TOOLBAR_BTN_BASE, TOOLBAR_BTN_INACTIVE, loading && 'opacity-60')}
                        title="Ampel-Daten neu von Yahoo Finance laden"
                    >
                        <RefreshCw className={cn('size-3.5 shrink-0', loading && 'animate-spin text-blue-500')} />
                        <span className="hidden sm:inline">Aktualisieren</span>
                    </button>

                    {!isFull && onOpenFullTab && (
                        <button
                            type="button"
                            onClick={onOpenFullTab}
                            className={cn(TOOLBAR_BTN_BASE, TOOLBAR_BTN_INACTIVE)}
                            title="Vollansicht mit Split-Chart und Bodenbildung öffnen"
                        >
                            <LineChart className="size-3.5 shrink-0" />
                            <span className="hidden md:inline">Vollansicht</span>
                        </button>
                    )}

                    {!isFull && (
                        <button
                            type="button"
                            onClick={toggleCollapsed}
                            className={cn(TOOLBAR_BTN_BASE, TOOLBAR_BTN_INACTIVE, 'px-2')}
                            aria-label={isCollapsed ? 'Edelmetall-Ampel ausklappen' : 'Edelmetall-Ampel einklappen'}
                            title={isCollapsed ? 'Ausklappen' : 'Einklappen'}
                        >
                            {isCollapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
                        </button>
                    )}
                </div>
            </div>

            {/* BODY */}
            {!isCollapsed && (
                <div className={cn(
                    'border-t border-slate-300 dark:border-slate-700/70',
                    isFull ? 'mt-2.5 pt-2.5 space-y-2.5' : 'mt-3 pt-3 space-y-3'
                )}>
                    {/* LOADING STATE (first load) */}
                    {loading && !snapshot && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                            {[1, 2, 3, 4].map(n => (
                                <div
                                    key={n}
                                    className="rounded-xl border border-border bg-muted/30 p-3.5 h-[132px] animate-pulse flex flex-col justify-between"
                                >
                                    <div className="h-4 w-28 rounded bg-muted" />
                                    <div className="h-6 w-24 rounded bg-muted" />
                                    <div className="h-3.5 w-full rounded bg-muted" />
                                </div>
                            ))}
                        </div>
                    )}

                    {/* ERROR STATE */}
                    {error && !snapshot && (
                        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 flex items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300">
                            <span>{error}</span>
                            <button
                                type="button"
                                onClick={() => fetchAmpel(metal, true)}
                                className={cn(TOOLBAR_BTN_BASE, 'border-rose-500/40 bg-background/80 text-rose-700 dark:text-rose-300')}
                            >
                                Erneut laden
                            </button>
                        </div>
                    )}

                    {snapshot && snapshot.signals.length > 0 && (
                        <>
                            {/* EMBEDDED MODE ONLY: OVERALL VERDICT STRIP */}
                            {!isFull && (
                            <div
                                className={cn(
                                    'rounded-xl border border-slate-300 dark:border-slate-700/80 border-l-4 bg-white dark:bg-slate-900/50 px-3.5 py-2.5 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-2.5',
                                    overallTheme.borderAccent
                                )}
                            >
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className={cn('text-sm font-bold', overallTheme.text)}>
                                            {snapshot.overallTitle}
                                        </span>
                                        {snapshot.goldSilverRatio && (
                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700/80 text-xs font-semibold text-slate-800 dark:text-foreground tabular-nums">
                                                <Scale className="size-3.5 text-slate-500 dark:text-muted-foreground" />
                                                <span>Gold / Silber Ratio {formatChNumber(snapshot.goldSilverRatio.current, 1)}</span>
                                                {snapshot.goldSilverRatio.change1MPct !== null && (
                                                    <span
                                                        className={cn(
                                                            'ml-1',
                                                            snapshot.goldSilverRatio.change1MPct <= 0
                                                                ? 'text-emerald-700 dark:text-emerald-400'
                                                                : 'text-rose-700 dark:text-rose-400'
                                                        )}
                                                    >
                                                        1 M {formatSignedPct(snapshot.goldSilverRatio.change1MPct, 1)}
                                                    </span>
                                                )}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-slate-600 dark:text-muted-foreground mt-1 leading-relaxed">
                                        {snapshot.overallSummary}
                                    </p>
                                </div>

                                {/* RIGHT ACTION BUTTONS (uniform h-7) */}
                                <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => setShowSplitChart(prev => !prev)}
                                        className={cn(
                                            TOOLBAR_BTN_BASE,
                                            showSplitChart ? TOOLBAR_BTN_ACTIVE : TOOLBAR_BTN_INACTIVE
                                        )}
                                    >
                                        <LineChart className="size-3.5 shrink-0" />
                                        <span>{showSplitChart ? 'Split-Chart ausblenden' : 'Split-Chart anzeigen'}</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setShowBottoming(prev => !prev)}
                                        className={cn(
                                            TOOLBAR_BTN_BASE,
                                            showBottoming ? TOOLBAR_BTN_ACTIVE : TOOLBAR_BTN_INACTIVE
                                        )}
                                    >
                                        <Activity className="size-3.5 shrink-0" />
                                        <span>Bodenbildung</span>
                                    </button>
                                </div>
                            </div>
                            )}

                            {/* 4 AMPEL CARDS GRID */}
                            <div className={cn('grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4', isFull ? 'gap-2.5' : 'gap-3')}>
                                {snapshot.signals.map(sig => {
                                    const theme = getColorClasses(sig.color);
                                    const isSelected = (isFull || showSplitChart) && activeSignal?.id === sig.id;
                                    const isRatioSignal = sig.id === 'metal_vs_miners' || sig.id === 'majors_vs_juniors';

                                    return (
                                        <div
                                            key={sig.id}
                                            role="button"
                                            tabIndex={0}
                                            onClick={() => handleCardSelect(sig.id)}
                                            onKeyDown={e => {
                                                if (e.key === 'Enter' || e.key === ' ') {
                                                    e.preventDefault();
                                                    handleCardSelect(sig.id);
                                                }
                                            }}
                                            className={cn(
                                                'rounded-xl border transition-all flex gap-3 text-left cursor-pointer select-none bg-slate-50 dark:bg-[#162136] hover:border-blue-500/70',
                                                isFull ? 'p-2.5' : 'p-3',
                                                isSelected
                                                    ? 'border-blue-600 dark:border-blue-500/60 ring-2 ring-blue-500/25 shadow-sm'
                                                    : 'border-slate-300 dark:border-slate-700/80 shadow-xs'
                                            )}
                                            title="Klicken für synchronisierten 2-Fenster-Split-Chart"
                                        >
                                            <TrafficLightHousing color={sig.color} />

                                            <div className="min-w-0 flex-1 flex flex-col justify-between gap-1.5">
                                                {/* Title + Status Pill */}
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-sm font-bold text-slate-900 dark:text-foreground truncate">
                                                        {sig.title}
                                                    </span>
                                                    <span
                                                        className={cn(
                                                            'px-2 py-0.5 rounded-md border text-xs font-bold leading-normal shrink-0',
                                                            theme.badge
                                                        )}
                                                    >
                                                        {sig.colorLabel}
                                                    </span>
                                                </div>

                                                {/* Symbol & Value Row (right-aligned value) */}
                                                <div className="flex items-baseline justify-between gap-2">
                                                    <span className="text-xs font-medium text-slate-600 dark:text-muted-foreground truncate">
                                                        {sig.topDisplayLabel}
                                                    </span>
                                                    <span className="text-base font-extrabold text-slate-900 dark:text-foreground tabular-nums text-right shrink-0">
                                                        {formatWithUnit(sig.currentValue, sig.topUnit, sig.topDecimals)}
                                                    </span>
                                                </div>

                                                {/* Compact Metric Row */}
                                                <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-muted-foreground tabular-nums">
                                                    <span>
                                                        1 M{' '}
                                                        <strong
                                                            className={cn(
                                                                'font-semibold',
                                                                (sig.change1MPct ?? 0) <= 0
                                                                    ? 'text-emerald-700 dark:text-emerald-400'
                                                                    : 'text-rose-700 dark:text-rose-400'
                                                            )}
                                                        >
                                                            {formatSignedPct(sig.change1MPct, 1)}
                                                        </strong>
                                                    </span>
                                                    <span className="text-right">
                                                        {isRatioSignal && sig.relativeOutperf1MPct !== undefined && sig.relativeOutperf1MPct !== null ? (
                                                            <>
                                                                Rel.{' '}
                                                                <strong
                                                                    className={cn(
                                                                        'font-semibold',
                                                                        sig.relativeOutperf1MPct >= 0
                                                                            ? 'text-emerald-700 dark:text-emerald-400'
                                                                            : 'text-rose-700 dark:text-rose-400'
                                                                    )}
                                                                >
                                                                    {formatSignedPct(sig.relativeOutperf1MPct, 1)}
                                                                </strong>
                                                            </>
                                                        ) : (
                                                            <>
                                                                GD 50{' '}
                                                                <strong className="font-semibold text-slate-800 dark:text-foreground/85">
                                                                    {formatSignedPct(sig.distSma50Pct, 1)}
                                                                </strong>
                                                            </>
                                                        )}
                                                    </span>
                                                </div>

                                                {/* 2-line German Diagnosis */}
                                                <p className="text-xs text-slate-600 dark:text-muted-foreground leading-snug line-clamp-2 pt-1.5 border-t border-slate-200 dark:border-slate-700/70">
                                                    {sig.headline}
                                                </p>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* FULL MODE: 100%-ZOOM 2-COLUMN COCKPIT (Links: Split-Chart · Rechts: Fazit + Kurse + Bodenbildung) */}
                            {isFull ? (
                                <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.34fr)_minmax(0,1fr)] gap-2.5 items-stretch">
                                    {/* LEFT: Synchronized 2-Pane Split Chart */}
                                    <div className="min-w-0">
                                        {splitChartElement}
                                    </div>

                                    {/* RIGHT: Verdict + Live Tickers + Compact Timing Switcher */}
                                    <div className="min-w-0 flex flex-col gap-2.5 justify-between">
                                        {/* Compact Verdict + 3 Live Ticker Rows */}
                                        <div
                                            className={cn(
                                                'rounded-xl border border-slate-300 dark:border-slate-700/80 border-l-4 bg-white dark:bg-[#162136] p-3 shadow-xs space-y-2',
                                                overallTheme.borderAccent
                                            )}
                                        >
                                            <div>
                                                <div className={cn('text-sm font-bold leading-snug', overallTheme.text)}>
                                                    {snapshot.overallTitle}
                                                </div>
                                                <p className="text-xs text-slate-600 dark:text-muted-foreground mt-0.5 leading-snug">
                                                    {snapshot.overallSummary}
                                                </p>
                                            </div>

                                            {(snapshot.spotQuote || snapshot.minersQuote || snapshot.juniorsQuote) && (
                                                <div className="pt-2 border-t border-slate-200 dark:border-slate-700/70 divide-y divide-slate-200/80 dark:divide-slate-700/60">
                                                    {[snapshot.spotQuote, snapshot.minersQuote, snapshot.juniorsQuote]
                                                        .filter((q): q is NonNullable<typeof q> => q !== null)
                                                        .map(q => {
                                                            const isUp1M = (q.change1MPct ?? 0) >= 0;
                                                            return (
                                                                <div
                                                                    key={q.symbol}
                                                                    className="py-1.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                                                                >
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => openStockDetail(q.symbol, q.label, q.currency)}
                                                                        className="min-w-0 flex items-center gap-1.5 text-left group cursor-pointer"
                                                                        title={`${q.label} im Detail-Chart öffnen`}
                                                                    >
                                                                        <span className="text-xs font-bold text-slate-900 dark:text-foreground group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                                                                            {q.label}
                                                                        </span>
                                                                        <ArrowUpRight className="size-3.5 text-slate-500 dark:text-muted-foreground group-hover:text-blue-500 shrink-0" />
                                                                    </button>

                                                                    <div className="flex items-center gap-3 shrink-0 tabular-nums">
                                                                        <span
                                                                            className={cn(
                                                                                'inline-flex items-center gap-0.5 text-xs font-semibold',
                                                                                isUp1M
                                                                                    ? 'text-emerald-700 dark:text-emerald-400'
                                                                                    : 'text-rose-700 dark:text-rose-400'
                                                                            )}
                                                                        >
                                                                            <span className="text-slate-500 dark:text-muted-foreground font-normal mr-0.5">1 M</span>
                                                                            {formatSignedPct(q.change1MPct, 1)}
                                                                        </span>
                                                                        {q.change1DPct !== null && (
                                                                            <span
                                                                                className={cn(
                                                                                    'hidden sm:inline text-xs font-semibold w-[74px] text-right',
                                                                                    q.change1DPct >= 0
                                                                                        ? 'text-emerald-700 dark:text-emerald-400'
                                                                                        : 'text-rose-700 dark:text-rose-400'
                                                                                )}
                                                                            >
                                                                                1 T {formatSignedPct(q.change1DPct, 1)}
                                                                            </span>
                                                                        )}
                                                                        <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-foreground w-[92px] text-right">
                                                                            {formatChNumber(q.price, 2)} {q.currency}
                                                                        </span>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => openSeasonality(q.symbol)}
                                                                            className={cn(
                                                                                TOOLBAR_BTN_BASE,
                                                                                'px-2 bg-gradient-to-br from-violet-500/15 to-purple-500/20 hover:from-violet-500/25 hover:to-purple-500/30 text-violet-700 dark:text-violet-400 border-violet-300 dark:border-violet-500/40 shadow-2xs'
                                                                            )}
                                                                            title={`Saisonalität für ${q.label} öffnen`}
                                                                        >
                                                                            <BarChart2 className="size-3.5" />
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                </div>
                                            )}
                                        </div>

                                        {/* Charttechnik-Timing Switcher (Metal / Miners) + Compact Bottoming Card */}
                                        {selectedBottoming && (
                                            <div className="space-y-1.5">
                                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                                    <span className="text-xs font-bold text-slate-700 dark:text-muted-foreground px-0.5">
                                                        Charttechnik-Timing
                                                    </span>
                                                    <div className="flex items-center gap-1.5">
                                                        {snapshot.metalBottoming && (
                                                            <button
                                                                type="button"
                                                                onClick={() => setBottomingTarget('metal')}
                                                                className={cn(
                                                                    TOOLBAR_BTN_BASE,
                                                                    bottomingTarget === 'metal' ? TOOLBAR_BTN_ACTIVE : TOOLBAR_BTN_INACTIVE
                                                                )}
                                                            >
                                                                <span>{snapshot.spotQuote?.label || `${metalLabel} Spot`}</span>
                                                                <span className="opacity-80">· Phase {snapshot.metalBottoming.phase}</span>
                                                            </button>
                                                        )}
                                                        {snapshot.minersBottoming && (
                                                            <button
                                                                type="button"
                                                                onClick={() => setBottomingTarget('miners')}
                                                                className={cn(
                                                                    TOOLBAR_BTN_BASE,
                                                                    bottomingTarget === 'miners' ? TOOLBAR_BTN_ACTIVE : TOOLBAR_BTN_INACTIVE
                                                                )}
                                                            >
                                                                <span>{snapshot.minersQuote?.label || (metal === 'gold' ? 'Goldminen GDX' : 'Silberminen SIL')}</span>
                                                                <span className="opacity-80">· Phase {snapshot.minersBottoming.phase}</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                                <BottomingPhaseCard
                                                    analysis={selectedBottoming}
                                                    currency="USD"
                                                    variant="compact"
                                                />
                                            </div>
                                        )}

                                        {/* Compact Trigger Levels Card (Wann drehen die Ampeln auf Grün?) */}
                                        <div className="rounded-xl border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-[#162136] p-3 shadow-xs space-y-2">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-xs font-bold text-slate-900 dark:text-foreground">
                                                    Trigger-Marken für Grün
                                                </span>
                                                <span className="text-xs text-slate-600 dark:text-muted-foreground">
                                                    Schwellen für Signalwechsel
                                                </span>
                                            </div>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                                {snapshot.signals.map(sig => {
                                                    const t = getColorClasses(sig.color);
                                                    const smaText = sig.sma50 !== null
                                                        ? formatWithUnit(sig.sma50, sig.topUnit, sig.topDecimals)
                                                        : '–';
                                                    let triggerText = `Unter GD 50 · ${smaText}`;
                                                    if (sig.color === 'green') {
                                                        triggerText = `Aktiv · unter GD 50 ${smaText}`;
                                                    } else if (sig.id === 'yields') {
                                                        triggerText = sig.currentValue >= 4.65
                                                            ? `Unter 4.65 % · GD 50 ${smaText}`
                                                            : `Unter GD 50 · ${smaText}`;
                                                    }
                                                    return (
                                                        <button
                                                            key={sig.id}
                                                            type="button"
                                                            onClick={() => setSelectedAmpelId(sig.id)}
                                                            className={cn(
                                                                'rounded-lg border px-2.5 py-1.5 text-left transition-all cursor-pointer flex items-center justify-between gap-2',
                                                                activeSignal?.id === sig.id
                                                                    ? 'bg-blue-50/80 dark:bg-blue-500/10 border-blue-400 dark:border-blue-500/50'
                                                                    : 'bg-slate-50 dark:bg-slate-900/50 border-slate-300 dark:border-slate-700/80 hover:border-blue-400/70'
                                                            )}
                                                        >
                                                            <div className="flex items-center gap-1.5 min-w-0">
                                                                <span className={cn('size-2 rounded-full shrink-0', t.dotBg)} />
                                                                <span className="text-xs font-semibold text-slate-900 dark:text-foreground truncate">
                                                                    {sig.shortTitle}
                                                                </span>
                                                            </div>
                                                            <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap shrink-0">
                                                                {triggerText}
                                                            </span>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <>
                                    {/* EMBEDDED MODE: COMPACT LIVE TICKER BAR */}
                                    {(snapshot.spotQuote || snapshot.minersQuote || snapshot.juniorsQuote) && (
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                            {[snapshot.spotQuote, snapshot.minersQuote, snapshot.juniorsQuote]
                                                .filter((q): q is NonNullable<typeof q> => q !== null)
                                                .map(q => {
                                                    const isUp1M = (q.change1MPct ?? 0) >= 0;
                                                    return (
                                                        <div
                                                            key={q.symbol}
                                                            className="rounded-xl border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900/45 px-3 py-2 shadow-2xs flex items-center justify-between gap-2"
                                                        >
                                                            <button
                                                                type="button"
                                                                onClick={() => openStockDetail(q.symbol, q.label, q.currency)}
                                                                className="min-w-0 text-left group cursor-pointer"
                                                                title={`${q.label} im Detail-Chart öffnen`}
                                                            >
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className="text-xs font-bold text-slate-900 dark:text-foreground group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                                                                        {q.label}
                                                                    </span>
                                                                    <ArrowUpRight className="size-3.5 text-slate-500 dark:text-muted-foreground group-hover:text-blue-500 shrink-0" />
                                                                </div>
                                                                <div className="text-xs text-slate-600 dark:text-muted-foreground tabular-nums mt-0.5 flex items-center gap-2">
                                                                    <span>1 M</span>
                                                                    <span
                                                                        className={cn(
                                                                            'inline-flex items-center gap-0.5 font-semibold',
                                                                            isUp1M
                                                                                ? 'text-emerald-700 dark:text-emerald-400'
                                                                                : 'text-rose-700 dark:text-rose-400'
                                                                        )}
                                                                    >
                                                                        {isUp1M ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
                                                                        {formatSignedPct(q.change1MPct, 1)}
                                                                    </span>
                                                                </div>
                                                            </button>

                                                            <div className="flex items-center gap-2 shrink-0">
                                                                <div className="text-right">
                                                                    <div className="text-sm font-extrabold text-slate-900 dark:text-foreground tabular-nums">
                                                                        {formatChNumber(q.price, 2)} {q.currency}
                                                                    </div>
                                                                    {q.change1DPct !== null && (
                                                                        <div
                                                                            className={cn(
                                                                                'text-xs font-semibold tabular-nums',
                                                                                q.change1DPct >= 0
                                                                                    ? 'text-emerald-700 dark:text-emerald-400'
                                                                                    : 'text-rose-700 dark:text-rose-400'
                                                                            )}
                                                                        >
                                                                            1 T {formatSignedPct(q.change1DPct, 2)}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => openSeasonality(q.symbol)}
                                                                    className={cn(
                                                                        TOOLBAR_BTN_BASE,
                                                                        'px-2 bg-gradient-to-br from-violet-500/15 to-purple-500/20 hover:from-violet-500/25 hover:to-purple-500/30 text-violet-700 dark:text-violet-400 border-violet-300 dark:border-violet-500/40 shadow-2xs'
                                                                    )}
                                                                    title={`Saisonalität für ${q.label} öffnen`}
                                                                >
                                                                    <BarChart2 className="size-3.5" />
                                                                </button>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                        </div>
                                    )}

                                    {showSplitChart && splitChartElement}

                                    {showBottoming && (snapshot.metalBottoming || snapshot.minersBottoming) && (
                                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                                            {snapshot.metalBottoming && (
                                                <div className="space-y-1.5">
                                                    <div className="text-xs font-bold text-slate-700 dark:text-muted-foreground px-1">
                                                        Charttechnik-Timing · {snapshot.spotQuote?.label || `${metalLabel} Spot`}
                                                    </div>
                                                    <BottomingPhaseCard
                                                        analysis={snapshot.metalBottoming}
                                                        currency="USD"
                                                        variant="compact"
                                                    />
                                                </div>
                                            )}
                                            {snapshot.minersBottoming && (
                                                <div className="space-y-1.5">
                                                    <div className="text-xs font-bold text-slate-700 dark:text-muted-foreground px-1">
                                                        Charttechnik-Timing · {snapshot.minersQuote?.label || (metal === 'gold' ? 'Goldminen GDX' : 'Silberminen SIL')}
                                                    </div>
                                                    <BottomingPhaseCard
                                                        analysis={snapshot.minersBottoming}
                                                        currency="USD"
                                                        variant="compact"
                                                    />
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </>
                            )}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
