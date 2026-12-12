import type { ReactNode } from 'react';
import { cn } from '../utils';
import type { InfoHelpItem } from './InfoHelp';
import { evaluateFairValueSpread, evaluateDividendEntryScore } from '../utils/dividendFairValue';

function GuideCode({ children }: { children: ReactNode }) {
    return (
        <code className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            {children}
        </code>
    );
}

function GuideTag({
    color,
    label
}: {
    color: 'green' | 'yellow' | 'red' | 'blue' | 'purple';
    label: string;
}) {
    const cls = color === 'green'
        ? 'bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/35'
        : color === 'yellow'
            ? 'bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35'
            : color === 'red'
                ? 'bg-rose-100 text-rose-900 border-rose-400 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/35'
                : color === 'purple'
                    ? 'bg-violet-100 text-violet-900 border-violet-400 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/35'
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
            <span className="size-1.5 rounded-full bg-violet-500 shrink-0 mt-2" />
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

export interface DividendFairValueGuideContext {
    stockName?: string;
    currentPrice?: number;
    displayCurrency: string;
    divFairValue?: number | null;
    epsFairValue?: number | null;
    epsModeLabel?: string;
    buyLimit?: number | null;
    sellLimit?: number | null;
    divYieldPct?: number | null;
    fairYieldPct?: number | null;
    windowYears: 5 | 10;
    isVolatileDividend?: boolean;
    formatCurrency: (val: number, curr: string, showCHF?: boolean) => string;
}

export function buildDividendFairValueGuideHeader(ctx: DividendFairValueGuideContext): ReactNode {
    const hasLiveDiv = Boolean(ctx.divFairValue && ctx.divFairValue > 0 && ctx.currentPrice && ctx.currentPrice > 0);
    if (!hasLiveDiv || !ctx.divFairValue || !ctx.currentPrice) return null;

    const divGapPct = ((ctx.currentPrice - ctx.divFairValue) / ctx.divFairValue) * 100;
    const hasEps = Boolean(ctx.epsFairValue && ctx.epsFairValue > 0);
    const epsGapPct = hasEps && ctx.epsFairValue
        ? ((ctx.currentPrice - ctx.epsFairValue) / ctx.epsFairValue) * 100
        : null;

    let liveAssessment = '';
    let liveAccent = 'border-l-violet-500 dark:border-l-violet-400';
    let liveBadge: { color: 'green' | 'yellow' | 'red' | 'blue' | 'purple'; label: string } = {
        color: 'purple',
        label: 'Einordnung'
    };

    if (ctx.isVolatileDividend) {
        liveAssessment = 'Achtung Zykliker: Die Dividende dieses Titels schwankte in den letzten Jahren extrem – z. B. durch Sonder- oder Rohstoff-Boom-Ausschüttungen. Die historische Dividenden-Kurve ist daher nur eingeschränkt nutzbar; orientiere dich hier klar am Gewinn-Modell Fairer Wert A.';
        liveAccent = 'border-l-amber-500 dark:border-l-amber-400';
        liveBadge = { color: 'yellow', label: 'Zyklische Dividende' };
    } else if (divGapPct <= -25 && epsGapPct !== null && epsGapPct <= -5) {
        liveAssessment = 'Beide Modelle zeigen eine klare Unterbewertung – die Dividenden-Kurve zeigt das langfristige Aufholpotenzial, und auch auf heutiger Gewinn-Basis liegt der Kurs unter dem Fairen Wert. Prüfe nun GD 50, Free Cashflow und eine Limit-Order in 2 bis 3 Tranchen.';
        liveAccent = 'border-l-emerald-500 dark:border-l-emerald-400';
        liveBadge = { color: 'green', label: 'Doppelt günstig' };
    } else if (divGapPct <= -20 && epsGapPct !== null && epsGapPct > -5) {
        liveAssessment = 'Typischer Turnaround- oder Gegenwind-Fall: Historisch auf Dividenden-Basis stark verbilligt, auf heutiger Gewinn-Basis aber noch nicht spottbillig. Niemals blind dem hohen historischen Wert hinterherkaufen – zuerst Gewinn, Free Cashflow und GD 50 abwarten oder tief am Kauflimit arbeiten.';
        liveAccent = 'border-l-amber-500 dark:border-l-amber-400';
        liveBadge = { color: 'yellow', label: 'Turnaround prüfen' };
    } else if (divGapPct >= 25) {
        liveAssessment = 'Der Kurs liegt deutlich über dem historischen Dividenden-Korridor. Für Neukäufe aktuell zu teuer – bestehende Position laufen lassen oder bei Übergewicht Teilgewinne am Verkaufslimit prüfen.';
        liveAccent = 'border-l-rose-500 dark:border-l-rose-400';
        liveBadge = { color: 'red', label: 'Historisch teuer' };
    } else if (divGapPct <= -10) {
        liveAssessment = 'Der Kurs notiert moderat unter dem historischen Dividenden-Schnitt. Guter Bereich zum Beobachten, für den Abgleich mit dem aktuellen Fairen Wert und für gestaffelte Limit-Orders bei Rücksetzern.';
        liveAccent = 'border-l-emerald-500 dark:border-l-emerald-400';
        liveBadge = { color: 'green', label: 'Leicht unterbewertet' };
    } else {
        liveAssessment = 'Der Kurs bewegt sich nah an seinem historischen Dividenden-Schnitt. Solide Haltezone – Dividende vereinnahmen und auf klare Rücksetzer Richtung -25 %-Linie warten.';
        liveAccent = 'border-l-sky-500 dark:border-l-sky-400';
        liveBadge = { color: 'blue', label: 'Fairer Bereich' };
    }

    const epsLabel = ctx.epsModeLabel || 'Fairer Wert A';
    const spread = evaluateFairValueSpread(ctx.divFairValue, ctx.epsFairValue, { isVolatileDividend: ctx.isVolatileDividend });
    const entryScore = evaluateDividendEntryScore(ctx.currentPrice, ctx.divFairValue, ctx.epsFairValue, { isVolatileDividend: ctx.isVolatileDividend });

    return (
        <GuideCard
            title={`Aktueller Praxis-Check · ${ctx.stockName || 'Aktueller Titel'}`}
            right={
                entryScore ? (
                    <GuideTag color={entryScore.tone} label={`Score ${entryScore.score} / 100 · ${entryScore.label}`} />
                ) : (
                    <GuideTag color={liveBadge.color} label={liveBadge.label} />
                )
            }
            accentClass={liveAccent}
        >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5 text-xs">
                <div className="rounded-md border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-950/50 px-2.5 py-2 flex items-center justify-between gap-2">
                    <span className="text-slate-600 dark:text-slate-400 font-medium">Aktueller Kurs</span>
                    <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                        {ctx.formatCurrency(ctx.currentPrice, ctx.displayCurrency, false)}
                    </span>
                </div>
                <div className="rounded-md border border-violet-300 dark:border-violet-500/40 bg-violet-50/70 dark:bg-violet-950/30 px-2.5 py-2 flex items-center justify-between gap-2">
                    <span className="text-violet-800 dark:text-violet-300 font-semibold">
                        Div. Fairer Wert · Ø {ctx.windowYears}J
                    </span>
                    <span className="font-mono font-bold tabular-nums text-violet-800 dark:text-violet-200 whitespace-nowrap">
                        {ctx.formatCurrency(ctx.divFairValue, ctx.displayCurrency, false)} · {divGapPct > 0 ? '+' : ''}{divGapPct.toFixed(1)} %
                    </span>
                </div>
                {hasEps && ctx.epsFairValue && epsGapPct !== null && (
                    <div className="rounded-md border border-sky-300 dark:border-sky-500/40 bg-sky-50/70 dark:bg-sky-950/30 px-2.5 py-2 flex items-center justify-between gap-2">
                        <span className="text-sky-800 dark:text-sky-300 font-semibold">{epsLabel} · Gewinn</span>
                        <span className="font-mono font-bold tabular-nums text-sky-800 dark:text-sky-200 whitespace-nowrap">
                            {ctx.formatCurrency(ctx.epsFairValue, ctx.displayCurrency, false)} · {epsGapPct > 0 ? '+' : ''}{epsGapPct.toFixed(1)} %
                        </span>
                    </div>
                )}
                {spread ? (
                    <div className={cn(
                        "rounded-md border px-2.5 py-2 flex items-center justify-between gap-2",
                        spread.tone === 'green'
                            ? "border-emerald-300 dark:border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200"
                            : spread.tone === 'yellow'
                                ? "border-amber-300 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200"
                                : spread.tone === 'red'
                                    ? "border-rose-300 dark:border-rose-500/40 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200"
                                    : "border-sky-300 dark:border-sky-500/40 bg-sky-50/70 dark:bg-sky-950/30 text-sky-900 dark:text-sky-200"
                    )}>
                        <span className="font-semibold">Modell-Gap · {spread.shortLabel}</span>
                        <span className="font-mono font-bold tabular-nums whitespace-nowrap">
                            {spread.diffPct > 0 ? '+' : ''}{spread.diffPct.toFixed(1)} % · {spread.diffAbs > 0 ? '+' : ''}{ctx.formatCurrency(spread.diffAbs, ctx.displayCurrency, false)}
                        </span>
                    </div>
                ) : ctx.buyLimit && ctx.buyLimit > 0 ? (
                    <div className="rounded-md border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-950/50 px-2.5 py-2 flex items-center justify-between gap-2">
                        <span className="text-slate-600 dark:text-slate-400 font-medium">Aktives Kauflimit</span>
                        <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                            {ctx.formatCurrency(ctx.buyLimit, ctx.displayCurrency, false)}
                        </span>
                    </div>
                ) : null}
            </div>
            {entryScore && (
                <div className="text-xs text-slate-600 dark:text-slate-400 pt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>
                        <strong className="text-slate-900 dark:text-white">Punkte-Aufbau:</strong>
                        {' '}<strong className="text-slate-900 dark:text-white">+{entryScore.divPoints}</strong> Kurs unter Div. Fairer Wert
                        {' '}· <strong className="text-slate-900 dark:text-white">+{entryScore.epsPoints}</strong> Kurs unter {epsLabel}
                        {' '}· <strong className="text-slate-900 dark:text-white">+{entryScore.trustPoints}</strong> Einigkeit beider Modelle
                        {' '}= <strong className="text-slate-900 dark:text-white">{entryScore.score} Pkt.</strong>
                    </span>
                </div>
            )}
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed pt-1">
                {entryScore ? entryScore.summary : liveAssessment}
            </p>
        </GuideCard>
    );
}

export const DIVIDEND_FAIR_VALUE_RICH_GUIDE_ITEMS: InfoHelpItem[] = [
    {
        id: 'dfv-step-1',
        term: 'Schritt 1 · Kurven & Linien im Chart richtig lesen',
        text: (
            <div className="space-y-2.5 text-sm">
                <GuideCard title="Jede Linie hat genau eine Aufgabe">
                    <ul className="space-y-1.5">
                        <GuideBullet label="Durchgezogene violette Kurve · Fairer Wert">
                            Zeigt den historischen Fairen Wert auf Basis der laufenden Dividende ab <GuideCode>2 %</GuideCode> Dividendenrendite. Läuft der Kurs darunter, ist die Aktie günstiger als im historischen Schnitt – läuft er darüber, bezahlt der Markt einen Aufschlag.
                        </GuideBullet>
                        <GuideBullet label="Grüne gestrichelte Linie unten · -25 %">
                            Markiert die historische Unterbewertungs- und Kaufzone ab <GuideCode>-25 %</GuideCode> unter dem Fairen Wert.
                        </GuideBullet>
                        <GuideBullet label="Rote gestrichelte Linie oben · +25 %">
                            Markiert eine deutliche Überbewertung ab <GuideCode>+25 %</GuideCode> über dem Fairen Wert – hier eher nicht neu einsteigen und bei Bedarf Teilgewinne prüfen.
                        </GuideBullet>
                        <GuideBullet label="Gelb GD 200 & Smaragd GD 50">
                            Bleiben bewusst sichtbar, damit du fundamentale Unterbewertung und technische Bodenbildung direkt in einem Bild siehst.
                        </GuideBullet>
                    </ul>
                </GuideCard>
            </div>
        )
    },
    {
        id: 'dfv-step-2',
        term: 'Schritt 2 · Zusammenspiel mit dem aktuellen Fairen Wert A / B / C',
        text: (
            <div className="space-y-2.5 text-sm">
                <GuideCard title="Zwei verschiedene Blickwinkel – beide zusammen sind Gold wert">
                    <ul className="space-y-1.5">
                        <GuideBullet label="Fairer Wert · Dividende · Violett">
                            Misst die <strong className="text-slate-900 dark:text-white">historische Normalisierung</strong>. Zeigt dir das langfristige Erholungs-Potenzial, falls das Unternehmen stabil bleibt und die Dividende weiter zahlt.
                        </GuideBullet>
                        <GuideBullet label="Aktueller Fairer Wert A / B / C · Gewinn-Modell">
                            Misst die <strong className="text-slate-900 dark:text-white">heutige Ertragskraft</strong> über Gewinn je Aktie, Wachstum und KGV – nüchtern und ohne Schönfärberei.
                        </GuideBullet>
                    </ul>
                </GuideCard>
                <GuideCard title="Score-Skala 0 bis 100 · Je höher, desto besser der Einstieg">
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        Der <strong className="text-slate-900 dark:text-white">Score bis 100 Punkte</strong> addiert drei klare Bausteine: bis <GuideCode>30 Pkt.</GuideCode> wenn der Kurs unter dem <strong className="text-slate-900 dark:text-white">Div. Fairen Wert</strong> liegt, bis <GuideCode>30 Pkt.</GuideCode> wenn der Kurs unter <strong className="text-slate-900 dark:text-white">Fairer Wert A</strong> liegt, plus bis <GuideCode>40 Pkt.</GuideCode> wenn sich beide Modelle einig sind.
                    </p>
                    <div className="space-y-1.5 pt-1 text-xs">
                        <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 py-1 border-b border-slate-200 dark:border-slate-700/60">
                            <div className="flex items-center gap-2 sm:w-52 shrink-0 whitespace-nowrap">
                                <GuideTag color="red" label="0 bis 24 Pkt." />
                                <span className="font-bold text-slate-900 dark:text-white">Teuer · Kein Kauf</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                                Kurs liegt über beiden Fairen Werten oder extrem schlechtes Chance-Risiko-Verhältnis → nicht einsteigen, bei Übergewicht Teilgewinne am <GuideCode>Verkaufslimit</GuideCode> prüfen.
                            </span>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 py-1 border-b border-slate-200 dark:border-slate-700/60">
                            <div className="flex items-center gap-2 sm:w-52 shrink-0 whitespace-nowrap">
                                <GuideTag color="yellow" label="25 bis 49 Pkt." />
                                <span className="font-bold text-slate-900 dark:text-white">Kein Schnäppchen</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                                Vorsicht bei Neukäufen: Der Rabatt auf heutiger Gewinn-Basis ist bereits gelaufen oder der Modell-Gap ist sehr hoch → Bestand laufen lassen, für Neukauf auf Rücksetzer warten.
                            </span>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 py-1 border-b border-slate-200 dark:border-slate-700/60">
                            <div className="flex items-center gap-2 sm:w-52 shrink-0 whitespace-nowrap">
                                <GuideTag color="blue" label="50 bis 74 Pkt." />
                                <span className="font-bold text-slate-900 dark:text-white">Prüfen · Halten</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                                Mittelfeld: Entweder solide Halte-Zone oder günstiger Turnaround mit spürbarem Modell-Gap → Bestand ruhig halten, vor Neukauf Gewinn, Free Cashflow und <GuideCode>GD 50</GuideCode> prüfen.
                            </span>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 py-1">
                            <div className="flex items-center gap-2 sm:w-52 shrink-0 whitespace-nowrap">
                                <GuideTag color="green" label="75 bis 100 Pkt." />
                                <span className="font-bold text-slate-900 dark:text-white">Stark · Top-Einstieg</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                                Kurs liegt klar unter beiden Fairen Werten und beide Modelle sind sich einig → Einstieg in 2 bis 3 Limit-Tranchen prüfen.
                            </span>
                        </div>
                    </div>
                </GuideCard>
                <GuideCard title="Faustregel · Modell-Gap · Abstand zwischen beiden Fairen Werten">
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        Je höher der positive <strong className="text-slate-900 dark:text-white">Modell-Gap</strong>, desto stärker weichen historische Dividenden-Kurve und heutige Ertragskraft voneinander ab – und desto höher ist das Risiko.
                    </p>
                    <div className="space-y-1.5 pt-1 text-xs">
                        <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 py-1 border-b border-slate-200 dark:border-slate-700/60">
                            <div className="flex items-center gap-2 sm:w-56 shrink-0 whitespace-nowrap">
                                <GuideTag color="green" label="0 % bis 20 %" />
                                <span className="font-bold text-slate-900 dark:text-white">Stimmig · 40 Pkt.</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                                Historische Dividende und heutige Gewinne liegen nah beieinander – egal ob leicht im Plus oder Minus, hohe Aussagekraft für beide Linien.
                            </span>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 py-1 border-b border-slate-200 dark:border-slate-700/60">
                            <div className="flex items-center gap-2 sm:w-56 shrink-0 whitespace-nowrap">
                                <GuideTag color="yellow" label="21 % bis 45 %" />
                                <span className="font-bold text-slate-900 dark:text-white">Vorsicht · 25 Pkt.</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                                Dividenden-Kurve ist optimistischer als aktuelle Gewinne – Wachstum, Margen und Free Cashflow im Tab <GuideCode>Fairer Wert</GuideCode> gegenprüfen.
                            </span>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 py-1 border-b border-slate-200 dark:border-slate-700/60">
                            <div className="flex items-center gap-2 sm:w-56 shrink-0 whitespace-nowrap">
                                <GuideTag color="red" label="ab 46 %" />
                                <span className="font-bold text-slate-900 dark:text-white">Risiko · 0–10 Pkt.</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                                Grosse Modell-Abweichung – der Markt preist Gegenwind oder Dividenden-Risiko ein. Die violette Kurve ist kein Kurzfrist-Ziel; immer am strengeren <GuideCode>Fairer Wert A</GuideCode> und <GuideCode>GD 50</GuideCode> orientieren.
                            </span>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 py-1">
                            <div className="flex items-center gap-2 sm:w-56 shrink-0 whitespace-nowrap">
                                <GuideTag color="blue" label="ab -21 %" />
                                <span className="font-bold text-slate-900 dark:text-white">Wachstum · 40 Pkt.</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                                Der heutige Gewinn-Wert <GuideCode>Fairer Wert A</GuideCode> liegt deutlich über der Dividenden-Kurve – typisch für stark wachsende Firmen mit kleiner Ausschüttung, kein Risiko-Signal.
                            </span>
                        </div>
                    </div>
                </GuideCard>
                <GuideCard title="Wichtigste Sicherheits-Regel">
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Wird eine Dividende gekürzt oder gestrichen, bricht der Dividenden-Fair-Value sofort stark ein oder fällt auf <GuideCode>0</GuideCode>. Hohe Abschläge deshalb niemals blind kaufen, sondern immer die Dividenden-Deckung prüfen. Klicke in der violetten Leiste auf das <GuideCode>Modell-Gap</GuideCode>-Feld, um die Mess-Linie zwischen beiden Fairen Werten im Chart ein- oder auszublenden.
                    </p>
                </GuideCard>
            </div>
        )
    },
    {
        id: 'dfv-step-3',
        term: 'Schritt 3 · In 30 Sekunden prüfen: Ø 10J, Ø 5J & Trend',
        text: (
            <div className="space-y-2.5 text-sm">
                <GuideCard title="Dein fester Prüf-Ablauf vor jeder Order">
                    <ul className="space-y-1.5">
                        <GuideBullet label="1 · Mit Ø 10J starten">
                            Prüfe den langen Zyklus: Pendelte die Aktie früher sauber um die violette Kurve, und ist der aktuelle Abschlag historisch selten?
                        </GuideBullet>
                        <GuideBullet label="2 · Auf Ø 5J umschalten">
                            Strengerer Gegen-Check auf die jüngsten 5 Jahre. Ist der Kurs selbst unter <GuideCode>Ø 5J</GuideCode> noch klar günstig, ist das Signal deutlich robuster.
                        </GuideBullet>
                        <GuideBullet label="3 · GD 50 & GD 200 prüfen">
                            Fallen <GuideCode>GD 50</GuideCode> und <GuideCode>GD 200</GuideCode> noch steil und liegt der Kurs darunter, nicht alles auf einmal kaufen – entweder erst über <GuideCode>GD 50</GuideCode> aufstocken oder tief am <GuideCode>Kauflimit A</GuideCode> in 2 bis 3 Tranchen arbeiten.
                        </GuideBullet>
                    </ul>
                </GuideCard>
            </div>
        )
    },
    {
        id: 'dfv-step-4',
        term: 'Schritt 4 · Entscheidungshilfe für Order & Depot',
        text: (
            <div className="space-y-2 text-sm">
                <GuideCard accentClass="border-l-emerald-500 dark:border-l-emerald-400">
                    <div className="flex flex-col sm:flex-row sm:items-baseline gap-1.5 sm:gap-3">
                        <div className="flex items-center gap-2 sm:w-52 shrink-0 whitespace-nowrap">
                            <GuideTag color="green" label="Kaufzone" />
                            <span className="font-bold text-slate-900 dark:text-white">Doppelt günstig</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed flex-1">
                            Kurs unter <GuideCode>-25 %</GuideCode>-Linie und unter <GuideCode>Fairer Wert A</GuideCode>, Dividende solide gedeckt → Einstieg per Limit-Order in 2 bis 3 Tranchen planen.
                        </p>
                    </div>
                </GuideCard>

                <GuideCard accentClass="border-l-amber-500 dark:border-l-amber-400">
                    <div className="flex flex-col sm:flex-row sm:items-baseline gap-1.5 sm:gap-3">
                        <div className="flex items-center gap-2 sm:w-52 shrink-0 whitespace-nowrap">
                            <GuideTag color="yellow" label="Vorsicht" />
                            <span className="font-bold text-slate-900 dark:text-white">Turnaround-Fall</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed flex-1">
                            Kurs weit unter violetter Kurve, aber <GuideCode>Fairer Wert A</GuideCode> nah am Kurs oder <GuideCode>GD 50</GuideCode> fallend → Zuerst Ursache und Cashflow prüfen, nur kleine Tranche am <GuideCode>Kauflimit A</GuideCode> oder Stabilisierung über <GuideCode>GD 50</GuideCode> abwarten.
                        </p>
                    </div>
                </GuideCard>

                <GuideCard accentClass="border-l-sky-500 dark:border-l-sky-400">
                    <div className="flex flex-col sm:flex-row sm:items-baseline gap-1.5 sm:gap-3">
                        <div className="flex items-center gap-2 sm:w-52 shrink-0 whitespace-nowrap">
                            <GuideTag color="blue" label="Halten" />
                            <span className="font-bold text-slate-900 dark:text-white">Fairer Korridor</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed flex-1">
                            Kurs läuft innerhalb des <GuideCode>±25 %-Bands</GuideCode> um die violette Kurve → Bestehende Position ruhig halten, Dividende kassieren und bei Rücksetzern neu prüfen.
                        </p>
                    </div>
                </GuideCard>

                <GuideCard accentClass="border-l-rose-500 dark:border-l-rose-400">
                    <div className="flex flex-col sm:flex-row sm:items-baseline gap-1.5 sm:gap-3">
                        <div className="flex items-center gap-2 sm:w-52 shrink-0 whitespace-nowrap">
                            <GuideTag color="red" label="Teuer" />
                            <span className="font-bold text-slate-900 dark:text-white">Überbewertung</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed flex-1">
                            Kurs deutlich über <GuideCode>+25 %</GuideCode>-Linie und über <GuideCode>Fairer Wert A</GuideCode> → Nicht neu kaufen, bei Übergewicht Teilgewinn am <GuideCode>Verkaufslimit</GuideCode> prüfen.
                        </p>
                    </div>
                </GuideCard>
            </div>
        )
    }
];
