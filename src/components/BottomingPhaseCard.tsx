import { useState } from 'react';
import {
    Activity,
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Circle,
    Clock,
    HelpCircle,
    TriangleAlert
} from 'lucide-react';
import { cn } from '../utils';
import { InfoHelp, type InfoHelpItem } from './InfoHelp';
import { useCurrencyFormatter } from '../utils/currency';
import type { BottomingAnalysisResult, BottomingRegime, CheckStatus } from '../utils/bottomingAnalysis';

interface BottomingPhaseCardProps {
    analysis: BottomingAnalysisResult | null;
    currency: string;
    loading?: boolean;
    variant?: 'full' | 'compact';
    className?: string;
}

const PHASE_STEPS: { step: 1 | 2 | 3 | 4 | 5; label: string; shortLabel: string }[] = [
    { step: 1, label: '1 · Abwärtstrend', shortLabel: '1 · Tief' },
    { step: 2, label: '2 · Stabilisierung', shortLabel: '2 · Basis' },
    { step: 3, label: '3 · Bodenbildung', shortLabel: '3 · Boden' },
    { step: 4, label: '4 · Trendbruch', shortLabel: '4 · SMA 200' },
    { step: 5, label: '5 · Trendwende', shortLabel: '5 · Kreuz' }
];

const BOTTOMING_INFO_ITEMS: InfoHelpItem[] = [
    {
        term: 'Phase 1 · Abwärtstrend & Ausverkauf',
        text: 'Der Kurs liegt unter fallendem GD 50 und fallendem SMA 200 und markiert neue Tiefs. Eine erste Gegenbewegung von wenigen Tagen ist noch kein Boden – häufig folgt ein weiterer Test nach unten.'
    },
    {
        term: 'Phase 2 · Stabilisierung · Zeitfaktor',
        text: 'Das Tief hält mindestens 2 bis 3 Wochen ohne tieferes Tief, und der Kurs löst sich spürbar nach oben (Aktien ab +5 %, Krypto ab +8 %). Der akute Verkaufsdruck lässt nach, aber der übergeordnete Trend zeigt noch abwärts.'
    },
    {
        term: 'Phase 3 · Bodenbildung · Höheres Tief & GD 50',
        text: 'Nach einer ersten Erholung setzt der Kurs noch einmal zurück, fällt aber nicht mehr unter das erste Tief (höheres Tief oder Doppel-Tief / W-Formation) und erobert den GD 50 zurück. Ab hier gilt eine Bodenbildung als technisch belastbar.'
    },
    {
        term: 'Phase 4 · Trendbruch · Über 200-Tage-Linie',
        text: 'Der Kurs schliesst nachhaltig (mind. 3 Handelstage) über dem SMA 200, während der GD 50 bereits ansteigt. Der alte Abwärtstrend ist gebrochen.'
    },
    {
        term: 'Phase 5 · Bestätigte Trendwende · Goldenes Kreuz',
        text: 'Der GD 50 kreuzt den SMA 200 von unten nach oben. Besonders zuverlässig ist das Signal, wenn die 200-Tage-Linie selbst bereits abflacht oder mit nach oben dreht.'
    },
    {
        term: 'Typische Zeitdauer einer echten Bodenbildung',
        text: 'Echte Böden entstehen selten an einem einzigen Tag: Bei Aktien und ETFs dauert eine tragfähige Basis meist 4 bis 12 Wochen, bei Rohstoffen und Krypto häufig 2 bis 6 Monate mit mehreren Tests der Tiefzone.'
    },
    {
        term: 'Fehlsignale & Strohfeuer erkennen',
        text: 'Ein steiler +10 %-Sprung in 3 Tagen unter einem steil fallenden GD 50 ist oft nur eine Bärenmarktrallye. Warte für grössere Nachkäufe auf Zeitdauer + höheres Tief + Rückeroberung des GD 50.'
    }
];

function getRegimeTheme(regime: BottomingRegime) {
    switch (regime) {
        case 'downtrend':
            return {
                badge: 'bg-rose-100 text-rose-900 border-rose-400 dark:bg-rose-500/15 dark:text-rose-400 dark:border-rose-500/35',
                stepActive: 'bg-rose-600 text-white border-rose-700 dark:border-rose-500 shadow-xs',
                stepDone: 'bg-rose-500/20 text-rose-800 dark:text-rose-300 border-rose-500/30',
                accentBorder: 'border-l-rose-600 dark:border-l-rose-500'
            };
        case 'stabilizing':
            return {
                badge: 'bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/35',
                stepActive: 'bg-amber-600 text-white border-amber-700 dark:border-amber-500 shadow-xs',
                stepDone: 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/30',
                accentBorder: 'border-l-amber-600 dark:border-l-amber-500'
            };
        case 'bottoming':
            return {
                badge: 'bg-sky-100 text-sky-900 border-sky-400 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-500/35',
                stepActive: 'bg-sky-600 text-white border-sky-700 dark:border-sky-500 shadow-xs',
                stepDone: 'bg-sky-500/20 text-sky-800 dark:text-sky-300 border-sky-500/30',
                accentBorder: 'border-l-sky-600 dark:border-l-sky-500'
            };
        case 'breakout':
            return {
                badge: 'bg-teal-100 text-teal-900 border-teal-400 dark:bg-teal-500/15 dark:text-teal-400 dark:border-teal-500/35',
                stepActive: 'bg-teal-600 text-white border-teal-700 dark:border-teal-500 shadow-xs',
                stepDone: 'bg-teal-500/20 text-teal-800 dark:text-teal-300 border-teal-500/30',
                accentBorder: 'border-l-teal-600 dark:border-l-teal-500'
            };
        case 'uptrend_pullback':
            return {
                badge: 'bg-blue-100 text-blue-900 border-blue-400 dark:bg-blue-500/15 dark:text-blue-400 dark:border-blue-500/35',
                stepActive: 'bg-blue-600 text-white border-blue-700 dark:border-blue-500 shadow-xs',
                stepDone: 'bg-blue-500/20 text-blue-800 dark:text-blue-300 border-blue-500/30',
                accentBorder: 'border-l-blue-600 dark:border-l-blue-500'
            };
        case 'confirmed_reversal':
        case 'uptrend':
        default:
            return {
                badge: 'bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/35',
                stepActive: 'bg-emerald-600 text-white border-emerald-700 dark:border-emerald-500 shadow-xs',
                stepDone: 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/30',
                accentBorder: 'border-l-emerald-600 dark:border-l-emerald-500'
            };
    }
}

function StatusIcon({ status }: { status: CheckStatus }) {
    if (status === 'pass') {
        return <CheckCircle2 className="size-4 text-emerald-500 shrink-0 mt-0.5" />;
    }
    if (status === 'partial') {
        return <Clock className="size-4 text-amber-500 shrink-0 mt-0.5" />;
    }
    return <Circle className="size-4 text-muted-foreground/50 shrink-0 mt-0.5" />;
}

function slopeLabel(slope: 'rising' | 'flat' | 'falling'): string {
    if (slope === 'rising') return 'steigend';
    if (slope === 'falling') return 'fallend';
    return 'abflachend';
}

export function BottomingPhaseCard({
    analysis,
    currency,
    loading = false,
    variant = 'full',
    className
}: BottomingPhaseCardProps) {
    const [isExpanded, setIsExpanded] = useState(false);
    const { formatCurrency } = useCurrencyFormatter();
    const displayCurrency = currency === 'GBp' ? 'GBP' : (currency || 'CHF');

    if (loading && !analysis) {
        return (
            <div className={cn(
                "bg-card border border-border rounded-xl px-4 py-3 text-xs text-muted-foreground flex items-center gap-2",
                className
            )}>
                <Activity className="size-4 text-blue-500 animate-pulse shrink-0" />
                <span>Analysiere Bodenbildung &amp; Trendwende aus 1J-Tagesdaten…</span>
            </div>
        );
    }

    if (!analysis) return null;

    const theme = getRegimeTheme(analysis.regime);
    const isCompact = variant === 'compact';

    const infoTriggerButton = (
        <InfoHelp
            title="Bodenbildung & Trendwende – Ablauf & Interpretation"
            items={BOTTOMING_INFO_ITEMS}
            buttonClassName="h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1 leading-normal rounded-lg border border-slate-300 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-900/55 hover:bg-slate-200/80 dark:hover:bg-slate-800/80 text-slate-800 dark:text-foreground text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            trigger={
                <>
                    <HelpCircle className="size-3.5 text-blue-500 shrink-0" />
                    <span>Ablauf</span>
                </>
            }
            footer={
                <div className="p-3 rounded-lg bg-blue-500/10 border border-blue-500/25 text-xs space-y-1">
                    <p className="font-bold text-blue-600 dark:text-blue-400">
                        Praxis-Faustregel für deinen Einstieg:
                    </p>
                    <p className="text-muted-foreground leading-relaxed">
                        <strong>Phase 1–2:</strong> Nur geduldige, kleine erste Limit-Tranchen an starken Unterstützungen.<br />
                        <strong>Phase 3:</strong> Erste belastbare Bodenbildung – gute Zone für reguläre Nachkauf-Tranchen.<br />
                        <strong>Phase 4–5:</strong> Trendwende bestätigt – Aufwärtstrend laufen lassen und Rücksetzer nutzen.
                    </p>
                </div>
            }
        />
    );

    const lowDateFormatted = (() => {
        const parts = analysis.lowDate.split('-');
        return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0].slice(2)}` : analysis.lowDate;
    })();

    return (
        <div
            className={cn(
                "bg-white dark:bg-[#162136] border border-slate-300 dark:border-slate-700/80 border-l-4 rounded-xl shadow-xs transition-all break-words",
                theme.accentBorder,
                isCompact ? "p-3.5 space-y-2.5" : "p-4 md:p-5 space-y-3",
                className
            )}
        >
            {/* Header Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <div className="flex items-center gap-1.5">
                        <Activity className="size-4 text-blue-500 shrink-0" />
                        <h3 className={cn("font-bold text-foreground whitespace-nowrap", isCompact ? "text-xs sm:text-sm" : "text-sm md:text-base")}>
                            Bodenbildung &amp; Trendwende
                        </h3>
                    </div>
                    <span
                        className={cn(
                            "h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1.5 leading-normal rounded-lg border text-xs font-bold whitespace-nowrap",
                            theme.badge
                        )}
                    >
                        <span className="opacity-80 font-semibold">Aktuell:</span>
                        <span>{analysis.phaseShortLabel}</span>
                    </span>
                    {!isCompact && (
                        <span className="h-7 px-2.5 py-0 inline-flex items-center leading-normal rounded-lg bg-muted/40 dark:bg-slate-900/55 border border-border dark:border-slate-700/80 text-xs text-muted-foreground whitespace-nowrap">
                            Basis: 1J-Tageskurse
                        </span>
                    )}
                    {!isCompact && (
                        <span className="hidden xl:inline-flex h-7 px-2.5 py-0 items-center leading-normal rounded-lg bg-muted/40 dark:bg-slate-900/55 border border-border dark:border-slate-700/80 text-xs text-muted-foreground whitespace-nowrap">
                            {analysis.typicalDurationLabel}
                        </span>
                    )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                    {infoTriggerButton}
                    <button
                        type="button"
                        onClick={() => setIsExpanded(prev => !prev)}
                        className="h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1 leading-normal rounded-lg border border-slate-300 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-900/55 hover:bg-slate-200/80 dark:hover:bg-slate-800/80 text-slate-800 dark:text-foreground text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        title="Alle 5 technischen Prüfpunkte im Detail anzeigen"
                    >
                        <span className="font-mono tabular-nums">{analysis.passedCount}/5</span>
                        <span>Details</span>
                        {isExpanded ? <ChevronUp className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0" />}
                    </button>
                </div>
            </div>

            {/* 5-Phase Visual Progress Bar */}
            <div className="flex flex-wrap items-center gap-1.5 w-full">
                {PHASE_STEPS.map(item => {
                    const isActive = item.step === analysis.phase;
                    const isCompleted = item.step < analysis.phase;
                    return (
                        <div
                            key={item.step}
                            className={cn(
                                "h-7 px-3 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-normal whitespace-nowrap transition-all",
                                isActive
                                    ? cn("flex-auto shrink-0 ring-1 ring-white/25", theme.stepActive)
                                    : isCompleted
                                        ? "flex-auto bg-slate-200/85 dark:bg-slate-800/80 text-slate-800 dark:text-foreground border-slate-300 dark:border-slate-600/80"
                                        : "flex-auto bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700/80"
                            )}
                            title={
                                isActive
                                    ? `Aktuelle Phase: ${item.label}`
                                    : isCompleted
                                        ? `Bereits durchlaufen: ${item.label}`
                                        : `Noch offen: ${item.label}`
                            }
                        >
                            {isCompleted && (
                                <Check className="size-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            )}
                            {isActive ? (
                                <span className="leading-normal">{item.label}</span>
                            ) : isCompact ? (
                                <>
                                    <span className="hidden 2xl:inline leading-normal">{item.label}</span>
                                    <span className="hidden sm:inline 2xl:hidden leading-normal">{item.shortLabel}</span>
                                    <span className="sm:hidden font-mono font-bold leading-normal">{item.step}</span>
                                </>
                            ) : (
                                <>
                                    <span className="hidden lg:inline leading-normal">{item.label}</span>
                                    <span className="hidden sm:inline lg:hidden leading-normal">{item.shortLabel}</span>
                                    <span className="sm:hidden font-mono font-bold leading-normal">{item.step}</span>
                                </>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Live Key Metrics Row (Kurzfristig 1W / 1M + Tief + GD 50 + SMA 200) */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                {(analysis.change1WPct !== null || analysis.change1MPct !== null) && (
                    <div className="inline-flex items-center gap-2 whitespace-nowrap">
                        {analysis.change1WPct !== null && (
                            <span className="inline-flex items-center gap-1">
                                <span className="text-slate-600 dark:text-muted-foreground">1W:</span>
                                <span className={cn(
                                    "font-mono font-bold tabular-nums",
                                    analysis.change1WPct >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"
                                )}>
                                    {analysis.change1WPct >= 0 ? '+' : ''}{analysis.change1WPct.toFixed(1)} %
                                </span>
                            </span>
                        )}
                        {analysis.change1MPct !== null && (
                            <span className="inline-flex items-center gap-1">
                                <span className="text-slate-600 dark:text-muted-foreground">1M:</span>
                                <span className={cn(
                                    "font-mono font-bold tabular-nums",
                                    analysis.change1MPct >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"
                                )}>
                                    {analysis.change1MPct >= 0 ? '+' : ''}{analysis.change1MPct.toFixed(1)} %
                                </span>
                            </span>
                        )}
                    </div>
                )}

                <div className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    <span className="text-slate-600 dark:text-muted-foreground">Korrektur-Tief:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-foreground tabular-nums">
                        {formatCurrency(analysis.lowPrice, displayCurrency, false)}
                    </span>
                    <span className="text-slate-600 dark:text-muted-foreground">
                        {analysis.daysSinceLow === 0
                            ? 'heute'
                            : `vor ${analysis.daysSinceLow === 1 ? '1 Tag' : `${analysis.daysSinceLow} Tagen`} · ${lowDateFormatted}`}
                    </span>
                </div>

                <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span className="text-slate-600 dark:text-muted-foreground">Erholung:</span>
                    <span className={cn(
                        "font-mono font-bold tabular-nums",
                        analysis.reboundFromLowPct >= (analysis.isCrypto ? 8 : 5)
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-slate-900 dark:text-foreground"
                    )}>
                        +{analysis.reboundFromLowPct.toFixed(1)} %
                    </span>
                </div>

                {analysis.sma50 !== null && analysis.distSma50Pct !== null && (
                    <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span className="text-slate-600 dark:text-muted-foreground">GD 50:</span>
                        <span className={cn(
                            "font-mono font-bold tabular-nums",
                            analysis.distSma50Pct >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"
                        )}>
                            {analysis.distSma50Pct >= 0 ? '+' : ''}{analysis.distSma50Pct.toFixed(1)} %
                        </span>
                        <span className="text-slate-600 dark:text-muted-foreground">· {slopeLabel(analysis.sma50Slope)}</span>
                    </div>
                )}

                {analysis.sma200 !== null && analysis.distSma200Pct !== null && (
                    <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span className="text-slate-600 dark:text-muted-foreground">SMA 200:</span>
                        <span className={cn(
                            "font-mono font-bold tabular-nums",
                            analysis.distSma200Pct >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"
                        )}>
                            {analysis.distSma200Pct >= 0 ? '+' : ''}{analysis.distSma200Pct.toFixed(1)} %
                        </span>
                        <span className="text-slate-600 dark:text-muted-foreground">· {slopeLabel(analysis.sma200Slope)}</span>
                    </div>
                )}
            </div>

            {/* Interpretation & Next Trigger */}
            <div className="space-y-1 text-xs leading-relaxed">
                <p className="text-slate-900 dark:text-foreground font-medium">{analysis.headline}</p>
                <p className="text-slate-600 dark:text-muted-foreground">{analysis.nextTrigger}</p>
                {analysis.warning && (
                    <div className="mt-1.5 p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-300 flex items-start gap-2">
                        <TriangleAlert className="size-4 text-amber-600 dark:text-amber-500 shrink-0 mt-0.5" />
                        <span>{analysis.warning}</span>
                    </div>
                )}
            </div>

            {/* Expandable 5 Technical Checks */}
            {isExpanded && (
                <div className={cn(
                    "pt-2.5 border-t border-border/60 grid gap-2",
                    isCompact ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-5"
                )}>
                    {analysis.checks.map(check => (
                        <div
                            key={check.id}
                            className={cn(
                                "p-2.5 rounded-lg border text-xs space-y-1",
                                check.status === 'pass'
                                    ? "bg-emerald-500/8 border-emerald-500/30"
                                    : check.status === 'partial'
                                        ? "bg-amber-500/8 border-amber-500/30"
                                        : "bg-muted/25 dark:bg-slate-900/50 border-border dark:border-slate-700/80"
                            )}
                        >
                            <div className="flex items-start gap-1.5">
                                <StatusIcon status={check.status} />
                                <div className="min-w-0 flex-1">
                                    <div className="font-bold text-foreground leading-snug">{check.label}</div>
                                    <div className="font-mono text-xs text-foreground/90 mt-0.5 tabular-nums">
                                        {check.summary}
                                    </div>
                                </div>
                            </div>
                            <p className="text-xs text-muted-foreground leading-snug">
                                {check.detail}
                            </p>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
