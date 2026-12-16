import { useState, useMemo, useEffect, useCallback, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Bell, BellRing, Check, ChevronDown, ChevronUp, GripHorizontal, Pencil, Plus, Trash2, TrendingDown, TrendingUp, X } from 'lucide-react';
import { usePortfolio } from '../context/PortfolioContext';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { fetchStockQuotes } from '../services/yahoo-finance';
import { formatCurrency } from '../utils/currency';
import { cn } from '../utils';
import { Logo } from './Logo';
import { StockName } from './StockName';
import { InfoHelp } from './InfoHelp';
import { analyzeBottomingPhase, getDailyHistoryForBottoming, type BottomingAnalysisResult } from '../utils/bottomingAnalysis';
import { StockPickerSelect, buildStockPickerItems, type StockPickerItem } from './StockPickerSelect';
import {
    MARKET_ALERT_ASSETS,
    MARKET_PRICE_ALERTS_EVENT,
    addMarketPriceAlert,
    deleteMarketPriceAlert,
    getMarketPriceAlertsForSymbol,
    loadCachedMarketOverviewQuotes,
    loadMarketPriceAlerts,
    normalizeAlertSymbol,
    updateMarketPriceAlert,
    type MarketAlertAsset
} from '../utils/marketPriceAlerts';
import type { Stock, StockPriceAlert } from '../types';

export function isPriceAlertTriggered(alert: StockPriceAlert, currentPrice?: number | null): boolean {
    if (!currentPrice || !Number.isFinite(currentPrice) || currentPrice <= 0) return false;
    if (!alert.targetPrice || !Number.isFinite(alert.targetPrice) || alert.targetPrice <= 0) return false;
    return alert.direction === 'above'
        ? currentPrice >= alert.targetPrice
        : currentPrice <= alert.targetPrice;
}

/**
 * Prozentuale Distanz vom aktuellen Kurs zum Zielkurs.
 * Negativ = Zielkurs liegt unter aktuellem Kurs (z. B. -6.8 %), Positiv = darüber.
 */
export function getPriceAlertDistancePct(alert: StockPriceAlert, currentPrice?: number | null): number | null {
    if (!currentPrice || !Number.isFinite(currentPrice) || currentPrice <= 0) return null;
    if (!alert.targetPrice || !Number.isFinite(alert.targetPrice) || alert.targetPrice <= 0) return null;
    return ((alert.targetPrice - currentPrice) / currentPrice) * 100;
}

function getShortStockName(name?: string, fallbackSymbol?: string): string {
    const cleaned = (name || '').replace(/\\n|\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) return fallbackSymbol || '';
    let short = cleaned
        .replace(/,?\s*\b(UCITS\s+ETF.*|ETF.*)$/i, '')
        .replace(/,?\s*\b(Incorporated|Corporation|Company|Limited|Holdings|Holding|Group|Platforms|Communications|Technologies|Technology)\b\.?$/i, '')
        .replace(/,?\s*\b(Inc|Corp|Ltd|Co|PLC|AG|SE|SA|S\.A|N\.V|NV)\b\.?$/i, '')
        .replace(/[,\s]+$/, '')
        .trim();
    if (!short) short = cleaned;
    if (short.length > 20) {
        const words = short.split(' ');
        if (words.length >= 2 && (words[0].length + words[1].length + 1) <= 20) {
            short = `${words[0]} ${words[1]}`;
        } else {
            short = words[0];
        }
    }
    return short;
}

function parsePriceInput(raw: string): number {
    const normalized = raw.replace(/'/g, '').replace(/\s/g, '').replace(',', '.');
    const num = Number(normalized);
    return Number.isFinite(num) && num > 0 ? num : NaN;
}

function isCryptoOrMetalSymbol(symbol?: string): boolean {
    const s = normalizeAlertSymbol(symbol || '');
    return /^(BTC|ETH|SOL)-(CHF|USD|EUR)$/.test(s) || ['GC=F', 'SI=F', 'PL=F', 'PA=F', 'HG=F'].includes(s);
}

const ALERT_NOTE_PRESETS = [
    { label: 'Nachkauf prüfen', cls: 'border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-violet-700 dark:text-violet-400' },
    { label: 'Stabilisierung prüfen', cls: 'border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400' },
    { label: 'Bodenbildung prüfen', cls: 'border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-400' },
    { label: 'Gewinn sichern', cls: 'border-emerald-500/45 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-400 font-semibold' }
] as const;

function getRegimeBadgeClass(regime: string): string {
    if (regime === 'downtrend') {
        return 'bg-rose-100 text-rose-900 border-rose-400 dark:bg-rose-500/15 dark:text-rose-400 dark:border-rose-500/35';
    }
    if (regime === 'stabilizing') {
        return 'bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/35';
    }
    if (regime === 'bottoming') {
        return 'bg-sky-100 text-sky-900 border-sky-400 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-500/35';
    }
    if (regime === 'breakout') {
        return 'bg-indigo-100 text-indigo-900 border-indigo-400 dark:bg-indigo-500/15 dark:text-indigo-400 dark:border-indigo-500/35';
    }
    return 'bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/35';
}

function getAlertNoteBadgeInfo(note?: string): { label: string; cls: string; isPresetOnly: boolean } | null {
    if (!note) return null;
    const trimmed = note.trim();
    const lower = trimmed.toLowerCase();
    const isPresetOnly = ALERT_NOTE_PRESETS.some(p => p.label.toLowerCase() === lower);
    if (lower.includes('stabilisier')) {
        return {
            label: 'Ziel: Stabilisierung',
            cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/40',
            isPresetOnly
        };
    }
    if (lower.includes('bodenbild') || lower.includes('gd 50')) {
        return {
            label: 'Ziel: Bodenbildung',
            cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-400 border-sky-500/40',
            isPresetOnly
        };
    }
    if (lower.includes('nachkauf') || lower.includes('zone 2')) {
        return {
            label: 'Ziel: Nachkauf',
            cls: 'bg-violet-500/15 text-violet-700 dark:text-violet-400 border-violet-500/40',
            isPresetOnly
        };
    }
    if (lower.includes('gewinn')) {
        return {
            label: 'Ziel: Gewinn sichern',
            cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/40',
            isPresetOnly
        };
    }
    return null;
}

interface StockPriceAlertModalProps {
    isOpen: boolean;
    onClose: () => void;
    stock: Stock;
    zone2MidPrice?: number;
    /** +5 % Erholung über Korrektur-Tief (Phase 2 · Stabilisierung) */
    stabilizationPrice?: number;
    /** GD 50 (Bodenbildung / Trendwende-Schwelle) */
    sma50Price?: number;
    /** Aktuelle Trend-Phase aus Bodenbildungs-Analyse (z. B. 1 · Abwärtstrend) */
    currentPhase?: {
        phase: 1 | 2 | 3 | 4 | 5;
        label: string;
        regime: string;
    };
    /** true für virtuelle Titel aus der Marktübersicht (z. B. SI=F, GC=F, BTC-CHF) */
    isVirtual?: boolean;
}

/**
 * Kompaktes Kursalarm-Fenster direkt für eine einzelne Aktie / einen ETF / Krypto / Edelmetall.
 */
export function StockPriceAlertModal({ isOpen, onClose, stock, zone2MidPrice, stabilizationPrice, sma50Price, currentPhase, isVirtual = false }: StockPriceAlertModalProps) {
    const { updateStock } = usePortfolio();
    const [direction, setDirection] = useState<'below' | 'above'>('below');
    const [priceInput, setPriceInput] = useState('');
    const [note, setNote] = useState('');
    const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [hasMoved, setHasMoved] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    const dialogRef = useRef<HTMLDivElement | null>(null);
    const [virtualAlerts, setVirtualAlerts] = useState<StockPriceAlert[]>(() =>
        getMarketPriceAlertsForSymbol(stock.symbol)
    );

    useEffect(() => {
        if (!isOpen) {
            setOffset({ x: 0, y: 0 });
            setHasMoved(false);
            setIsDragging(false);
        }
    }, [isOpen]);

    const handleHeaderPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        const targetEl = e.target as HTMLElement | null;
        if (targetEl?.closest('button, a, input, select, textarea')) return;

        e.preventDefault();
        const startX = e.clientX;
        const startY = e.clientY;
        const origX = offset.x;
        const origY = offset.y;
        const rect = dialogRef.current?.getBoundingClientRect();
        const dialogW = rect?.width || 576;
        const dialogH = rect?.height || 460;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const minX = 120 - (vw + dialogW) / 2;
        const maxX = (vw + dialogW) / 2 - 120;
        const minY = 8 - (vh - dialogH) / 2;
        const maxY = (vh - 56) - (vh - dialogH) / 2;

        setIsDragging(true);

        const handleMove = (ev: PointerEvent) => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                setHasMoved(true);
            }
            const nextX = Math.min(maxX, Math.max(minX, origX + dx));
            const nextY = Math.min(maxY, Math.max(minY, origY + dy));
            setOffset({ x: nextX, y: nextY });
        };

        const handleUp = () => {
            setIsDragging(false);
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
            window.removeEventListener('pointercancel', handleUp);
        };

        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleUp);
        window.addEventListener('pointercancel', handleUp);
    };

    const handleResetPosition = () => {
        setOffset({ x: 0, y: 0 });
        setHasMoved(false);
    };

    useEffect(() => {
        const sync = () => setVirtualAlerts(getMarketPriceAlertsForSymbol(stock.symbol));
        sync();
        window.addEventListener(MARKET_PRICE_ALERTS_EVENT, sync);
        return () => window.removeEventListener(MARKET_PRICE_ALERTS_EVENT, sync);
    }, [stock.symbol, isOpen]);

    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [isOpen, onClose]);

    if (!isOpen || typeof document === 'undefined') return null;

    const currentPrice = stock.currentPrice || 0;
    const currencyCode = stock.currency === 'GBp' ? 'GBP' : stock.currency;
    const parsedPrice = parsePriceInput(priceInput);
    const hasValidPrice = Number.isFinite(parsedPrice) && parsedPrice > 0;
    const previewDistPct = hasValidPrice && currentPrice > 0
        ? ((parsedPrice - currentPrice) / currentPrice) * 100
        : null;
    const previewTriggered = hasValidPrice && currentPrice > 0
        ? (direction === 'above' ? currentPrice >= parsedPrice : currentPrice <= parsedPrice)
        : false;

    const ctxAlerts = isVirtual ? [] : (stock.priceAlerts || []);
    const alerts = (() => {
        if (virtualAlerts.length === 0) return ctxAlerts;
        if (ctxAlerts.length === 0) return virtualAlerts;
        const seen = new Set(ctxAlerts.map(a => a.id));
        return [...ctxAlerts, ...virtualAlerts.filter(a => !seen.has(a.id))];
    })();

    const handleAdd = (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        if (!hasValidPrice) return;
        const rounded = Math.round(parsedPrice * 10000) / 10000;
        const newAlert: StockPriceAlert = {
            id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            targetPrice: rounded,
            direction,
            ...(note.trim() ? { note: note.trim() } : {}),
            createdAt: new Date().toISOString()
        };
        if (isVirtual) {
            setVirtualAlerts(addMarketPriceAlert(stock.symbol, newAlert));
        } else {
            updateStock(stock.id, { priceAlerts: [...ctxAlerts, newAlert] });
        }
        setPriceInput('');
        setNote('');
    };

    const handleDelete = (alertId: string) => {
        if (virtualAlerts.some(a => a.id === alertId)) {
            setVirtualAlerts(deleteMarketPriceAlert(stock.symbol, alertId));
        }
        if (!isVirtual && ctxAlerts.some(a => a.id === alertId)) {
            const next = ctxAlerts.filter(a => a.id !== alertId);
            updateStock(stock.id, { priceAlerts: next.length > 0 ? next : undefined });
        }
    };

    const applyPercentPreset = (pct: number) => {
        if (currentPrice <= 0) return;
        const target = currentPrice * (1 + pct / 100);
        setDirection(pct < 0 ? 'below' : 'above');
        setPriceInput(target.toFixed(target >= 1000 ? 0 : target >= 10 ? 2 : 3));
    };

    return createPortal(
        <div
            className="fixed inset-0 z-[100000] bg-transparent pointer-events-none flex items-center justify-center p-3 sm:p-5"
        >
            <div
                ref={dialogRef}
                style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
                className="pointer-events-auto w-full max-w-[calc(100vw-1.5rem)] sm:max-w-xl max-h-[90dvh] bg-card border border-slate-300 dark:border-slate-700/80 ring-1 ring-slate-400/35 dark:ring-slate-600/60 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header (verschiebbar) */}
                <div
                    onPointerDown={handleHeaderPointerDown}
                    onDoubleClick={handleResetPosition}
                    title="Kopfzeile mit Maus ziehen zum Verschieben · Doppelklick zentriert"
                    className={cn(
                        "px-4 sm:px-5 py-3.5 border-b border-border flex items-center justify-between gap-3 shrink-0 select-none touch-none",
                        isDragging ? "cursor-grabbing" : "cursor-grab"
                    )}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <GripHorizontal className="size-4 text-muted-foreground/70 shrink-0 hidden sm:block" />
                        <div className="size-9 rounded-xl bg-sky-500/15 border border-sky-500/35 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                            <Bell className="size-4.5" />
                        </div>
                        <div className="min-w-0">
                            <h3 className="text-base font-bold text-foreground truncate">
                                Kursalarm · {getShortStockName(stock.name, stock.symbol)}
                            </h3>
                            <div className="flex items-center flex-wrap gap-2 mt-0.5">
                                <p className="text-xs text-foreground/90 tabular-nums">
                                    Aktueller Kurs: <span className="font-semibold text-foreground">{formatCurrency(currentPrice, stock.currency, false)}</span>
                                </p>
                                {currentPhase && (() => {
                                    const phaseCls = currentPhase.regime === 'downtrend'
                                        ? 'bg-rose-100 text-rose-900 border-rose-400 dark:bg-rose-500/15 dark:text-rose-400 dark:border-rose-500/35'
                                        : currentPhase.regime === 'stabilizing'
                                            ? 'bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/35'
                                            : currentPhase.regime === 'bottoming'
                                                ? 'bg-sky-100 text-sky-900 border-sky-400 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-500/35'
                                                : currentPhase.regime === 'breakout'
                                                    ? 'bg-indigo-100 text-indigo-900 border-indigo-400 dark:bg-indigo-500/15 dark:text-indigo-400 dark:border-indigo-500/35'
                                                    : 'bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/35';
                                    return (
                                        <span className={cn(
                                            "inline-flex items-center px-2 py-0.5 rounded-md border text-xs font-semibold whitespace-nowrap",
                                            phaseCls
                                        )}>
                                            {currentPhase.label}
                                        </span>
                                    );
                                })()}
                            </div>
                        </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                        {hasMoved && (
                            <button
                                type="button"
                                onClick={handleResetPosition}
                                className="h-7 px-2.5 py-0 inline-flex items-center justify-center leading-normal rounded-lg border border-slate-300 dark:border-slate-700/80 text-xs font-semibold bg-slate-100 hover:bg-slate-200/80 dark:bg-muted dark:hover:bg-muted/70 text-foreground shrink-0 cursor-pointer transition-colors whitespace-nowrap"
                                title="Fenster wieder mittig zentrieren"
                            >
                                Zentrieren
                            </button>
                        )}
                        <InfoHelp
                            title="Kursalarm"
                            compact
                            items={[
                                {
                                    term: 'Stabilisierung · Gelb',
                                    text: 'Korrektur-Tief + 5 % bei Aktien & ETFs – zeigt die erste spürbare Erholung weg vom Tiefpunkt.'
                                },
                                {
                                    term: 'Bodenbildung · Blau',
                                    text: 'Aktueller 50-Tage-Durchschnitt · GD 50 – erst darüber gilt der Boden als technisch stabil.'
                                },
                                {
                                    term: 'Nachkauf · Violett',
                                    text: 'Mitte deiner tieferen Kaufzone · Fällt unter ≤ – meldet günstige Rücksetzer zum Nachkaufen.'
                                },
                                {
                                    term: 'Prozent-Buttons · -5 % · -10 % · +5 %',
                                    text: 'Direkt ab aktuellem Kurs gerechnet: Minus setzt «Fällt unter ≤», Plus setzt «Steigt über ≥».'
                                },
                                {
                                    term: 'Kursalarm vs. Kauflimit',
                                    text: 'Meldet dich nur per Hinweis in Sidebar & Chart – löst keinen Kauf aus und ändert kein Kauflimit.'
                                }
                            ]}
                        />
                        <button
                            type="button"
                            onClick={onClose}
                            className="h-7 w-7 inline-flex items-center justify-center rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
                            aria-label="Schliessen"
                        >
                            <X className="size-4" />
                        </button>
                    </div>
                </div>

                {/* Form */}
                <form onSubmit={handleAdd} className="px-4 sm:px-5 py-4 border-b border-border/70 bg-muted/20 space-y-3 shrink-0">
                    {/* Direction Toggle + Quick Presets */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-1 bg-background/80 p-0.5 rounded-lg border border-border">
                            <button
                                type="button"
                                onClick={() => setDirection('below')}
                                className={cn(
                                    "h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1 leading-none rounded-md text-xs font-semibold transition-colors cursor-pointer",
                                    direction === 'below'
                                        ? "bg-rose-500 text-white shadow-xs"
                                        : "text-muted-foreground hover:text-foreground"
                                )}
                            >
                                <TrendingDown className="size-3.5 shrink-0" />
                                <span>Fällt unter ≤</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setDirection('above')}
                                className={cn(
                                    "h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1 leading-none rounded-md text-xs font-semibold transition-colors cursor-pointer",
                                    direction === 'above'
                                        ? "bg-emerald-600 text-white shadow-xs"
                                        : "text-muted-foreground hover:text-foreground"
                                )}
                            >
                                <TrendingUp className="size-3.5 shrink-0" />
                                <span>Steigt über ≥</span>
                            </button>
                        </div>

                        <div className="flex items-center gap-1 flex-wrap">
                            {[-5, -10, 5].map(pct => (
                                <button
                                    key={pct}
                                    type="button"
                                    onClick={() => applyPercentPreset(pct)}
                                    className="h-7 px-2 py-0 inline-flex items-center justify-center leading-none rounded-md border border-slate-300 dark:border-slate-700/80 bg-background/80 hover:bg-muted text-xs font-mono font-semibold text-foreground transition-colors cursor-pointer tabular-nums"
                                >
                                    {pct > 0 ? `+${pct} %` : `${pct} %`}
                                </button>
                            ))}
                            {zone2MidPrice && zone2MidPrice > 0 && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setDirection('below');
                                        setPriceInput(zone2MidPrice.toFixed(zone2MidPrice >= 1000 ? 0 : 2));
                                        setNote('Nachkauf prüfen');
                                    }}
                                    className="h-7 px-2.5 py-0 inline-flex items-center justify-center leading-none rounded-md border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-xs font-semibold text-violet-700 dark:text-violet-400 transition-colors cursor-pointer whitespace-nowrap"
                                    title={`Tieferer Nachkaufkurs · ${formatCurrency(zone2MidPrice, stock.currency, false)}`}
                                >
                                    Nachkauf
                                </button>
                            )}
                            {stabilizationPrice && stabilizationPrice > 0 && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setDirection('above');
                                        setPriceInput(stabilizationPrice.toFixed(stabilizationPrice >= 1000 ? 0 : 2));
                                        setNote('Stabilisierung prüfen');
                                    }}
                                    className="h-7 px-2.5 py-0 inline-flex items-center justify-center leading-none rounded-md border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-semibold text-amber-700 dark:text-amber-400 transition-colors cursor-pointer whitespace-nowrap"
                                    title={`Erste Erholung ab ${formatCurrency(stabilizationPrice, stock.currency, false)} · +5 % über Tief`}
                                >
                                    Stabilisierung
                                </button>
                            )}
                            {sma50Price && sma50Price > 0 && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setDirection(sma50Price >= currentPrice ? 'above' : 'below');
                                        setPriceInput(sma50Price.toFixed(sma50Price >= 1000 ? 0 : 2));
                                        setNote('Bodenbildung prüfen');
                                    }}
                                    className="h-7 px-2.5 py-0 inline-flex items-center justify-center leading-none rounded-md border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-xs font-semibold text-sky-700 dark:text-sky-400 transition-colors cursor-pointer whitespace-nowrap"
                                    title={`Rückkehr über 50-Tage-Linie · ${formatCurrency(sma50Price, stock.currency, false)}`}
                                >
                                    Bodenbildung
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Target Price + Submit */}
                    <div className="flex items-center gap-2">
                        <div className="relative flex-1 min-w-0">
                            <input
                                type="text"
                                inputMode="decimal"
                                value={priceInput}
                                onChange={(e) => setPriceInput(e.target.value)}
                                placeholder={`Zielkurs z. B. ${currentPrice > 0 ? (currentPrice * 0.93).toFixed(currentPrice >= 1000 ? 0 : 2) : '12.95'}`}
                                className="w-full h-9 pl-3 pr-14 rounded-lg border border-input bg-background text-foreground text-sm font-mono font-semibold tabular-nums text-right focus:outline-none focus:ring-2 focus:ring-sky-500/50"
                                autoFocus
                            />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-foreground/85 pointer-events-none">
                                {currencyCode}
                            </span>
                        </div>
                        <button
                            type="submit"
                            disabled={!hasValidPrice}
                            className="h-9 px-3.5 py-0 inline-flex items-center justify-center gap-1.5 leading-none rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                            <Plus className="size-3.5 shrink-0" />
                            <span>Alarm setzen</span>
                        </button>
                    </div>

                    {/* Live Preview Distance */}
                    {previewDistPct !== null && (
                        <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-foreground/90">Abstand zum aktuellen Kurs</span>
                            <span className={cn(
                                "font-mono font-bold tabular-nums",
                                previewTriggered
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : direction === 'above'
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-rose-600 dark:text-rose-400"
                            )}>
                                {previewTriggered
                                    ? 'Bedingung bereits erfüllt'
                                    : `${previewDistPct > 0 ? '+' : ''}${previewDistPct.toFixed(1)} %`}
                            </span>
                        </div>
                    )}

                    {/* Optional Note (2 Zeilen) + Quick Chips */}
                    <div className="space-y-1.5">
                        <textarea
                            rows={2}
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                            placeholder="Optionale Notiz · z. B. Stabilisierung prüfen..."
                            className="w-full px-3 py-1.5 rounded-lg border border-input bg-background text-foreground text-xs leading-snug resize-none focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                        />
                        <div className="flex items-center gap-1.5 flex-wrap">
                            {ALERT_NOTE_PRESETS.map(preset => (
                                <button
                                    key={preset.label}
                                    type="button"
                                    onClick={() => setNote(preset.label)}
                                    className={cn(
                                        "h-7 px-2.5 py-0 inline-flex items-center justify-center leading-none rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                                        preset.cls
                                    )}
                                >
                                    {preset.label}
                                </button>
                            ))}
                        </div>
                    </div>
                </form>

                {/* Active Alerts List for this Stock */}
                <div className="p-4 sm:p-5 overflow-y-auto space-y-2 flex-1 min-h-0">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold uppercase tracking-wider text-foreground/90">
                            Aktive Alarme für {stock.symbol}
                        </span>
                        <span className="text-xs font-mono text-foreground/90 tabular-nums">
                            {alerts.length}
                        </span>
                    </div>

                    {alerts.length === 0 ? (
                        <p className="text-xs text-foreground/85 py-4 text-center">
                            Noch kein Kursalarm gesetzt. Dein Kauflimit bleibt von Kursalarmen völlig unberührt.
                        </p>
                    ) : (
                        <div className="space-y-2">
                            {alerts.map(alert => {
                                const triggered = isPriceAlertTriggered(alert, currentPrice);
                                const distPct = getPriceAlertDistancePct(alert, currentPrice);
                                return (
                                    <div
                                        key={alert.id}
                                        className={cn(
                                            "p-2.5 rounded-xl border flex items-center justify-between gap-3",
                                            triggered
                                                ? (alert.direction === 'above'
                                                    ? "bg-emerald-500/15 border-emerald-500/60"
                                                    : "bg-rose-500/15 border-rose-500/60")
                                                : "bg-muted/25 border-border/80"
                                        )}
                                    >
                                        <div className="min-w-0 flex-1 space-y-0.5">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className={cn(
                                                    "h-6 px-2 py-0 inline-flex items-center justify-center gap-1 leading-none rounded-md border text-xs font-bold whitespace-nowrap",
                                                    triggered
                                                        ? (alert.direction === 'above'
                                                            ? "bg-emerald-500 text-white border-emerald-500"
                                                            : "bg-rose-500 text-white border-rose-500")
                                                        : alert.direction === 'below'
                                                            ? "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/35"
                                                            : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/35"
                                                )}>
                                                    {alert.direction === 'below' ? 'Fällt unter ≤' : 'Steigt über ≥'}
                                                </span>
                                                {triggered ? (
                                                    <span className={cn(
                                                        "text-xs font-bold",
                                                        alert.direction === 'above' ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                                    )}>
                                                        Alarm erreicht
                                                    </span>
                                                ) : distPct !== null ? (
                                                    <span className={cn(
                                                        "text-xs font-mono font-semibold tabular-nums",
                                                        alert.direction === 'above' ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                                    )}>
                                                        Noch {distPct > 0 ? '+' : ''}{distPct.toFixed(1)} %
                                                    </span>
                                                ) : null}
                                            </div>
                                            {alert.note && (() => {
                                                const lower = alert.note.toLowerCase();
                                                const noteBadgeCls = lower.includes('stabilisier')
                                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/40'
                                                    : (lower.includes('bodenbild') || lower.includes('gd 50'))
                                                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-400 border-sky-500/40'
                                                        : (lower.includes('nachkauf') || lower.includes('zone 2'))
                                                            ? 'bg-violet-500/15 text-violet-700 dark:text-violet-400 border-violet-500/40'
                                                            : lower.includes('gewinn')
                                                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/40'
                                                                : null;
                                                if (noteBadgeCls) {
                                                    return (
                                                        <div className="pt-1">
                                                            <span
                                                                className={cn(
                                                                    "inline-flex items-center px-2 py-0.5 rounded-md border text-xs font-semibold leading-normal",
                                                                    noteBadgeCls
                                                                )}
                                                                title={alert.note}
                                                            >
                                                                {alert.note}
                                                            </span>
                                                        </div>
                                                    );
                                                }
                                                return (
                                                    <p className="text-xs text-foreground leading-snug line-clamp-2 break-words pt-0.5" title={alert.note}>
                                                        {alert.note}
                                                    </p>
                                                );
                                            })()}
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                            <span className="font-mono font-bold text-sm text-foreground tabular-nums whitespace-nowrap text-right">
                                                {formatCurrency(alert.targetPrice, stock.currency, false)}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(alert.id)}
                                                className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                                                title="Alarm löschen"
                                                aria-label="Alarm löschen"
                                            >
                                                <Trash2 className="size-3.5" />
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}

interface FlattenedPriceAlert {
    stock: Stock;
    alert: StockPriceAlert;
    triggered: boolean;
    distancePct: number | null;
    isMarketAsset: boolean;
}

type AlertFilterTab = 'all' | 'triggered' | 'waiting';
type AlertSortMode = 'grouped' | 'distance' | 'name';

interface PriceAlertWidgetProps {
    onNavigate?: () => void;
}

/**
 * Sidebar-Warnmelder + globale Kursalarm-Übersicht für Aktien, ETFs, Krypto, Gold & Silber.
 */
export function PriceAlertWidget({ onNavigate }: PriceAlertWidgetProps) {
    const { stocks, positions, watchlists, updateStock, refreshTick } = usePortfolio();
    const { rates } = useExchangeRates();
    const navigate = useNavigate();

    const [isOpen, setIsOpen] = useState(false);
    const [isAddFormOpen, setIsAddFormOpen] = useState(false);
    const [activeFilter, setActiveFilter] = useState<AlertFilterTab>('all');
    const [sortMode, setSortMode] = useState<AlertSortMode>('grouped');
    const [selectedStockId, setSelectedStockId] = useState('');
    const [direction, setDirection] = useState<'below' | 'above'>('below');
    const [priceInput, setPriceInput] = useState('');
    const [note, setNote] = useState('');
    const [editingKey, setEditingKey] = useState<string | null>(null);
    const [editPrice, setEditPrice] = useState('');
    const [editNote, setEditNote] = useState('');

    // Separate Kursalarme für Krypto & Edelmetalle (und sonstige virtuelle Markt-Symbole)
    const [marketAlertsMap, setMarketAlertsMap] = useState<Record<string, StockPriceAlert[]>>(() => loadMarketPriceAlerts());
    // Live-Kurse für Krypto & Edelmetalle (BTC, ETH, SOL, Gold, Silber)
    const [marketQuotes, setMarketQuotes] = useState<Record<string, number>>(() => loadCachedMarketOverviewQuotes());

    useEffect(() => {
        const sync = () => setMarketAlertsMap(loadMarketPriceAlerts());
        window.addEventListener(MARKET_PRICE_ALERTS_EVENT, sync);
        return () => window.removeEventListener(MARKET_PRICE_ALERTS_EVENT, sync);
    }, []);

    useEffect(() => {
        if (isOpen) {
            setIsAddFormOpen(false);
        }
    }, [isOpen]);

    const hasAnyMarketAlerts = useMemo(
        () => Object.values(marketAlertsMap).some(list => list.length > 0),
        [marketAlertsMap]
    );

    const refreshMarketQuotes = useCallback(() => {
        const baseSymbols = MARKET_ALERT_ASSETS.map(a => a.quoteSymbol);
        const extraSymbols = Object.keys(marketAlertsMap).map(sym => {
            const matched = MARKET_ALERT_ASSETS.find(a => a.symbol === sym);
            return matched ? matched.quoteSymbol : sym;
        });
        const uniqueSymbols = Array.from(new Set([...baseSymbols, ...extraSymbols])).filter(Boolean);
        if (uniqueSymbols.length === 0) return;

        fetchStockQuotes(uniqueSymbols)
            .then((res) => {
                if (!res) return;
                setMarketQuotes(prev => {
                    const next = { ...prev };
                    let changed = false;
                    Object.entries(res).forEach(([sym, q]) => {
                        if (q && typeof q.price === 'number' && Number.isFinite(q.price) && q.price > 0) {
                            const key = normalizeAlertSymbol(sym);
                            if (next[key] !== q.price) {
                                next[key] = q.price;
                                changed = true;
                            }
                        }
                    });
                    return changed ? next : prev;
                });
            })
            .catch(() => {});
    }, [marketAlertsMap]);

    // Live-Kurse laden beim Öffnen des Modals, wenn Markt-Alarme existieren oder beim globalen Refresh
    useEffect(() => {
        if (isOpen || hasAnyMarketAlerts) {
            refreshMarketQuotes();
        }
    }, [isOpen, hasAnyMarketAlerts, refreshTick, refreshMarketQuotes]);

    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setIsOpen(false);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen]);

    const getMarketAssetLivePrice = useCallback((asset: MarketAlertAsset): number => {
        const directPrice = marketQuotes[normalizeAlertSymbol(asset.symbol)];
        if (directPrice && directPrice > 0 && !asset.convertUsdToChf) {
            return directPrice;
        }
        const rawQuote = marketQuotes[normalizeAlertSymbol(asset.quoteSymbol)] || 0;
        if (rawQuote > 0) {
            if (asset.convertUsdToChf) {
                const usdPerChf = rates.USD || 1;
                return usdPerChf > 0 ? rawQuote / usdPerChf : rawQuote;
            }
            return rawQuote;
        }
        return directPrice || 0;
    }, [marketQuotes, rates.USD]);

    const buildVirtualMarketStock = useCallback((asset: MarketAlertAsset): Stock => {
        const livePrice = getMarketAssetLivePrice(asset);
        return {
            id: asset.id,
            name: asset.name,
            symbol: asset.symbol,
            isin: '',
            sector: asset.sector,
            currentPrice: livePrice,
            previousClose: livePrice,
            currency: asset.currency,
            dividendYield: 0,
            dividendAmount: 0,
            dividendFrequency: 'none',
            distributionPolicy: 'accumulating',
            type: 'stock'
        };
    }, [getMarketAssetLivePrice]);

    const pickerItems = useMemo<StockPickerItem[]>(() => {
        const baseItems = buildStockPickerItems({ stocks, positions, watchlists }).map(item =>
            isCryptoOrMetalSymbol(item.stock.symbol)
                ? { ...item, category: 'crypto_metal' as const }
                : item
        );
        const existingSymbols = new Set(baseItems.map(i => normalizeAlertSymbol(i.stock.symbol)));

        const marketItems: StockPickerItem[] = MARKET_ALERT_ASSETS
            .filter(asset => !existingSymbols.has(normalizeAlertSymbol(asset.symbol)))
            .map(asset => ({
                value: asset.id,
                stock: buildVirtualMarketStock(asset),
                subtitle: asset.subtitle,
                group: 'Krypto & Edelmetalle',
                category: 'crypto_metal'
            }));

        return [...baseItems, ...marketItems];
    }, [stocks, positions, watchlists, buildVirtualMarketStock]);

    const selectedStock = useMemo(
        () => stocks.find(s => s.id === selectedStockId) || null,
        [stocks, selectedStockId]
    );

    const selectedMarketAsset = useMemo(
        () => MARKET_ALERT_ASSETS.find(a => a.id === selectedStockId) || null,
        [selectedStockId]
    );

    const selectedMarketStock = useMemo(
        () => (selectedMarketAsset ? buildVirtualMarketStock(selectedMarketAsset) : null),
        [selectedMarketAsset, buildVirtualMarketStock]
    );

    const activeSelectedDisplayStock = selectedStock || selectedMarketStock;

    const allAlerts = useMemo<FlattenedPriceAlert[]>(() => {
        const list: FlattenedPriceAlert[] = [];
        const coveredSymbols = new Set<string>();

        for (const stock of stocks) {
            const stockAlerts = stock.priceAlerts || [];
            if (stockAlerts.length > 0) {
                coveredSymbols.add(normalizeAlertSymbol(stock.symbol));
            }
            for (const alert of stockAlerts) {
                list.push({
                    stock,
                    alert,
                    triggered: isPriceAlertTriggered(alert, stock.currentPrice),
                    distancePct: getPriceAlertDistancePct(alert, stock.currentPrice),
                    isMarketAsset: false
                });
            }
        }

        // Krypto-, Gold-, Silber- und sonstige Markt-Alarme einbinden
        for (const [sym, alerts] of Object.entries(marketAlertsMap)) {
            if (!alerts || alerts.length === 0) continue;
            const normSym = normalizeAlertSymbol(sym);
            const knownAsset = MARKET_ALERT_ASSETS.find(a => normalizeAlertSymbol(a.symbol) === normSym);
            const fallbackStockInCtx = stocks.find(s => normalizeAlertSymbol(s.symbol) === normSym);
            const virtualStock: Stock = knownAsset
                ? buildVirtualMarketStock(knownAsset)
                : fallbackStockInCtx
                    ? fallbackStockInCtx
                    : {
                        id: `market:${normSym}`,
                        symbol: normSym,
                        name: normSym,
                        sector: 'Markt',
                        currentPrice: marketQuotes[normSym] || 0,
                        previousClose: marketQuotes[normSym] || 0,
                        currency: normSym.endsWith('-CHF') || normSym.endsWith('.SW') ? 'CHF' : 'USD',
                        type: 'stock'
                    };

            for (const alert of alerts) {
                list.push({
                    stock: virtualStock,
                    alert,
                    triggered: isPriceAlertTriggered(alert, virtualStock.currentPrice),
                    distancePct: getPriceAlertDistancePct(alert, virtualStock.currentPrice),
                    isMarketAsset: true
                });
            }
        }

        void coveredSymbols;

        // Hilfswerte pro Titel für Gruppierung (kleinster Abstand & ob irgendein Alarm des Titels ausgelöst ist)
        const groupBestAbs = new Map<string, number>();
        const groupHasTriggered = new Map<string, boolean>();
        for (const item of list) {
            const gKey = normalizeAlertSymbol(item.stock.symbol) || item.stock.id;
            const absDist = item.distancePct !== null ? Math.abs(item.distancePct) : 9999;
            const prevBest = groupBestAbs.get(gKey);
            if (prevBest === undefined || absDist < prevBest) {
                groupBestAbs.set(gKey, absDist);
            }
            if (item.triggered) {
                groupHasTriggered.set(gKey, true);
            }
        }

        return list.sort((a, b) => {
            if (sortMode === 'distance') {
                if (a.triggered !== b.triggered) return a.triggered ? -1 : 1;
                const absA = a.distancePct !== null ? Math.abs(a.distancePct) : 9999;
                const absB = b.distancePct !== null ? Math.abs(b.distancePct) : 9999;
                if (absA !== absB) return absA - absB;
                return a.stock.name.localeCompare(b.stock.name, 'de', { sensitivity: 'base' });
            }

            const gKeyA = normalizeAlertSymbol(a.stock.symbol) || a.stock.id;
            const gKeyB = normalizeAlertSymbol(b.stock.symbol) || b.stock.id;

            if (sortMode === 'name') {
                if (gKeyA !== gKeyB) {
                    return a.stock.name.localeCompare(b.stock.name, 'de', { sensitivity: 'base' });
                }
                if (a.triggered !== b.triggered) return a.triggered ? -1 : 1;
                const absA = a.distancePct !== null ? Math.abs(a.distancePct) : 9999;
                const absB = b.distancePct !== null ? Math.abs(b.distancePct) : 9999;
                return absA - absB;
            }

            // Standard ('grouped'): Alle Alarme desselben Titels direkt untereinander;
            // Titel-Gruppen sortiert nach ausgelöst -> kleinster Abstand zum nächsten Alarm
            if (gKeyA !== gKeyB) {
                const trigA = Boolean(groupHasTriggered.get(gKeyA));
                const trigB = Boolean(groupHasTriggered.get(gKeyB));
                if (trigA !== trigB) return trigA ? -1 : 1;
                const bestA = groupBestAbs.get(gKeyA) ?? 9999;
                const bestB = groupBestAbs.get(gKeyB) ?? 9999;
                if (bestA !== bestB) return bestA - bestB;
                return a.stock.name.localeCompare(b.stock.name, 'de', { sensitivity: 'base' });
            }

            // Innerhalb desselben Titels: Ausgelöste zuerst, dann nächster Abstand zuerst
            if (a.triggered !== b.triggered) return a.triggered ? -1 : 1;
            const absA = a.distancePct !== null ? Math.abs(a.distancePct) : 9999;
            const absB = b.distancePct !== null ? Math.abs(b.distancePct) : 9999;
            return absA - absB;
        });
    }, [stocks, marketAlertsMap, marketQuotes, buildVirtualMarketStock, sortMode]);

    const triggeredAlerts = useMemo(() => allAlerts.filter(a => a.triggered), [allAlerts]);
    const waitingAlerts = useMemo(() => allAlerts.filter(a => !a.triggered), [allAlerts]);

    const [phaseBySymbol, setPhaseBySymbol] = useState<Record<string, BottomingAnalysisResult>>({});
    useEffect(() => {
        if (!isOpen || allAlerts.length === 0) return;
        let cancelled = false;

        const uniqueStocks = new Map<string, { symbol: string; currency: string; currentPrice: number }>();
        for (const item of allAlerts) {
            const sym = (item.stock.symbol || '').trim();
            if (!sym || uniqueStocks.has(sym)) continue;
            uniqueStocks.set(sym, {
                symbol: sym,
                currency: item.stock.currency || 'USD',
                currentPrice: item.stock.currentPrice || 0
            });
        }

        Promise.all(
            Array.from(uniqueStocks.values()).map(async ({ symbol, currency, currentPrice }) => {
                try {
                    const pts = await getDailyHistoryForBottoming(symbol);
                    if (!pts || pts.length < 30) return null;
                    const liveVal = currency === 'GBp' && currentPrice > 25 ? currentPrice / 100 : currentPrice;
                    const res = analyzeBottomingPhase(pts, symbol, currency, liveVal);
                    return { symbol, res };
                } catch {
                    return null;
                }
            })
        ).then((results) => {
            if (cancelled) return;
            const next: Record<string, BottomingAnalysisResult> = {};
            for (const r of results) {
                if (r?.res) next[r.symbol] = r.res;
            }
            if (Object.keys(next).length > 0) {
                setPhaseBySymbol((prev) => ({ ...prev, ...next }));
            }
        });

        return () => {
            cancelled = true;
        };
    }, [isOpen, allAlerts]);

    const visibleAlerts = useMemo(() => {
        if (activeFilter === 'triggered') return triggeredAlerts;
        if (activeFilter === 'waiting') return waitingAlerts;
        return allAlerts;
    }, [allAlerts, triggeredAlerts, waitingAlerts, activeFilter]);

    const parsedPrice = parsePriceInput(priceInput);
    const hasValidPrice = Boolean(activeSelectedDisplayStock) && Number.isFinite(parsedPrice) && parsedPrice > 0;

    const handleAddAlert = (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        if (!activeSelectedDisplayStock || !hasValidPrice) return;
        const rounded = Math.round(parsedPrice * 10000) / 10000;
        const newAlert: StockPriceAlert = {
            id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            targetPrice: rounded,
            direction,
            ...(note.trim() ? { note: note.trim() } : {}),
            createdAt: new Date().toISOString()
        };
        if (selectedStock) {
            const existing = selectedStock.priceAlerts || [];
            updateStock(selectedStock.id, { priceAlerts: [...existing, newAlert] });
        } else if (selectedMarketAsset) {
            addMarketPriceAlert(selectedMarketAsset.symbol, newAlert);
        }
        setPriceInput('');
        setNote('');
    };

    const handleDeleteAlert = (item: FlattenedPriceAlert) => {
        if (item.isMarketAsset) {
            deleteMarketPriceAlert(item.stock.symbol, item.alert.id);
        } else {
            const next = (item.stock.priceAlerts || []).filter(a => a.id !== item.alert.id);
            updateStock(item.stock.id, { priceAlerts: next.length > 0 ? next : undefined });
        }
    };

    const handleStartEdit = (item: FlattenedPriceAlert) => {
        setEditingKey(`${item.stock.id}-${item.alert.id}`);
        setEditPrice(String(item.alert.targetPrice));
        setEditNote(item.alert.note || '');
    };

    const handleSaveEdit = (item: FlattenedPriceAlert) => {
        const parsed = parsePriceInput(editPrice);
        if (!Number.isFinite(parsed) || parsed <= 0) return;
        const rounded = Math.round(parsed * 10000) / 10000;
        const trimmedNote = editNote.trim();
        if (item.isMarketAsset) {
            updateMarketPriceAlert(item.stock.symbol, item.alert.id, {
                targetPrice: rounded,
                note: trimmedNote
            });
        } else {
            const next = (item.stock.priceAlerts || []).map(a => {
                if (a.id !== item.alert.id) return a;
                const updated: StockPriceAlert = { ...a, targetPrice: rounded };
                if (trimmedNote) {
                    updated.note = trimmedNote;
                } else {
                    delete updated.note;
                }
                return updated;
            });
            updateStock(item.stock.id, { priceAlerts: next });
        }
        setEditingKey(null);
    };

    const handleOpenStock = (item: FlattenedPriceAlert) => {
        setIsOpen(false);
        if (onNavigate) onNavigate();
        if (item.isMarketAsset) {
            const params = new URLSearchParams({
                name: item.stock.name,
                currency: item.stock.currency
            });
            navigate(`/stock/${encodeURIComponent(item.stock.symbol)}?${params.toString()}`);
        } else {
            navigate(`/stock/${item.stock.id}`);
        }
    };

    const hasTriggered = triggeredAlerts.length > 0;
    const closestWaiting = waitingAlerts[0] || null;

    return (
        <>
            {hasTriggered ? (
                <button
                    type="button"
                    onClick={() => setIsOpen(true)}
                    className={cn(
                        "w-full text-left px-3 py-1.5 xl:px-3.5 xl:py-3 rounded-xl border transition-colors cursor-pointer group",
                        triggeredAlerts[0].alert.direction === 'above'
                            ? "border-emerald-500/90 bg-emerald-500/15 hover:bg-emerald-500/25"
                            : "border-rose-500/90 bg-rose-500/15 hover:bg-rose-500/25"
                    )}
                    title="Ausgelöste Kursalarme anzeigen"
                >
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <BellRing className={cn(
                                "size-4 xl:size-5 shrink-0 animate-bounce",
                                triggeredAlerts[0].alert.direction === 'above'
                                    ? "text-emerald-500 dark:text-emerald-400"
                                    : "text-rose-500 dark:text-rose-400"
                            )} />
                            <span className={cn(
                                "text-sm xl:text-base font-bold truncate",
                                triggeredAlerts[0].alert.direction === 'above'
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-rose-600 dark:text-rose-400"
                            )}>
                                {triggeredAlerts.length === 1
                                    ? 'Kursalarm erreicht'
                                    : `${triggeredAlerts.length} Kursalarme erreicht`}
                            </span>
                        </div>
                        <span className={cn(
                            "size-2.5 rounded-full animate-pulse shrink-0",
                            triggeredAlerts[0].alert.direction === 'above' ? "bg-emerald-500" : "bg-rose-500"
                        )} />
                    </div>
                    <div className="mt-1 text-xs xl:text-sm font-medium text-foreground dark:text-white truncate tabular-nums">
                        {getShortStockName(triggeredAlerts[0].stock.name, triggeredAlerts[0].stock.symbol)} {triggeredAlerts[0].alert.direction === 'below' ? '≤' : '≥'} {formatCurrency(triggeredAlerts[0].alert.targetPrice, triggeredAlerts[0].stock.currency, false)}
                        {triggeredAlerts.length > 1 ? ` · +${triggeredAlerts.length - 1}` : ''}
                    </div>
                </button>
            ) : closestWaiting ? (
                <button
                    type="button"
                    onClick={() => setIsOpen(true)}
                    className="w-full text-left px-3 py-1.5 xl:px-3.5 xl:py-3 rounded-xl border border-sky-500/45 bg-sky-500/8 hover:bg-sky-500/14 transition-colors cursor-pointer"
                    title="Aktive Kursalarme anzeigen oder neuen Kursalarm setzen"
                >
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <Bell className="size-4 xl:size-5 text-sky-500 dark:text-sky-400 shrink-0" />
                            <span className="text-sm xl:text-base font-bold text-foreground dark:text-white truncate">
                                Kursalarme
                            </span>
                        </div>
                        <span className="h-6 min-w-[24px] px-1.5 inline-flex items-center justify-center rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400 text-xs xl:text-sm font-bold leading-none tabular-nums">
                            {allAlerts.length}
                        </span>
                    </div>
                    <div className="mt-1 text-xs xl:text-sm font-medium text-muted-foreground truncate tabular-nums">
                        {getShortStockName(closestWaiting.stock.name, closestWaiting.stock.symbol)} {closestWaiting.alert.direction === 'below' ? '≤' : '≥'} {formatCurrency(closestWaiting.alert.targetPrice, closestWaiting.stock.currency, false)}
                        {closestWaiting.distancePct !== null ? ` · ${closestWaiting.distancePct > 0 ? '+' : ''}${closestWaiting.distancePct.toFixed(1)} %` : ''}
                    </div>
                </button>
            ) : (
                <button
                    type="button"
                    onClick={() => setIsOpen(true)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 xl:px-3.5 xl:py-3 rounded-xl border border-slate-300 dark:border-slate-600/80 bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    title="Kursalarme öffnen und neuen Alarm setzen"
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <Bell className="size-4 xl:size-5 shrink-0" />
                        <span className="text-sm xl:text-base font-bold truncate">Kursalarme</span>
                    </div>
                    <Plus className="size-4 shrink-0 opacity-70" />
                </button>
            )}

            {isOpen && typeof document !== 'undefined' && createPortal(
                <div
                    className="fixed inset-0 z-[99999] bg-black/65 backdrop-blur-[2px] flex items-center justify-center pt-[max(env(safe-area-inset-top,0px),3.5rem)] pb-[max(env(safe-area-inset-bottom,0px),0.75rem)] pl-[max(env(safe-area-inset-left,0px),0.375rem)] pr-[max(env(safe-area-inset-right,0px),0.375rem)] max-lg:landscape:pt-1.5 max-lg:landscape:pb-[max(env(safe-area-inset-bottom,0px),0.35rem)] max-lg:landscape:pl-[max(env(safe-area-inset-left,0px),0.5rem)] max-lg:landscape:pr-[max(env(safe-area-inset-right,0px),0.5rem)] lg:p-6 overflow-hidden overscroll-none"
                    onClick={() => setIsOpen(false)}
                >
                    <div
                        className="w-full max-w-3xl lg:max-w-4xl h-full lg:h-[90dvh] lg:max-h-[960px] bg-card border border-border rounded-2xl shadow-2xl flex flex-col overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Modal Header */}
                        <div className="px-3.5 sm:px-5 py-2.5 sm:py-4 max-lg:landscape:px-3 max-lg:landscape:py-1.5 border-b border-border flex items-center justify-between gap-2 sm:gap-3 shrink-0">
                            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                                <div className={cn(
                                    "size-8 sm:size-9 max-lg:landscape:size-7 rounded-xl max-lg:landscape:rounded-lg flex items-center justify-center shrink-0 border",
                                    hasTriggered
                                        ? "bg-rose-500/20 text-rose-500 border-rose-500/50"
                                        : "bg-sky-500/15 text-sky-500 border-sky-500/35"
                                )}>
                                    {hasTriggered ? <BellRing className="size-4 sm:size-5" /> : <Bell className="size-4 sm:size-5" />}
                                </div>
                                <div className="min-w-0">
                                    <h2 className="text-base max-lg:landscape:text-sm font-bold text-foreground truncate">Kursalarm-Warnmelder</h2>
                                    <p className="hidden sm:block max-lg:landscape:hidden text-xs text-foreground/85 truncate">
                                        Aktien, ETFs, Krypto, Gold &amp; Silber – unabhängig vom Kauflimit, direkt im Chart
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsOpen(false)}
                                className="h-8 w-8 inline-flex items-center justify-center rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
                                aria-label="Schliessen"
                            >
                                <X className="size-5" />
                            </button>
                        </div>

                        {/* Einklappbares Eingabe-Formular (beim Öffnen eingeklappt) */}
                        <div className="border-b border-border/70 bg-muted/20 shrink-0">
                            <button
                                type="button"
                                onClick={() => setIsAddFormOpen(prev => !prev)}
                                className="w-full px-3.5 sm:px-5 py-2.5 max-lg:landscape:px-3 max-lg:landscape:py-1.5 flex items-center justify-between gap-2 text-left hover:bg-muted/40 transition-colors cursor-pointer"
                            >
                                <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                                    <span className="h-6 w-6 rounded-md bg-sky-500/15 border border-sky-500/35 text-sky-600 dark:text-sky-400 inline-flex items-center justify-center shrink-0">
                                        <Plus className="size-3.5" />
                                    </span>
                                    <span>Neuen Kursalarm setzen</span>
                                </span>
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground/90 shrink-0">
                                    <span>{isAddFormOpen ? 'Einklappen' : 'Öffnen'}</span>
                                    {isAddFormOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                                </span>
                            </button>

                            {isAddFormOpen && (
                                <form onSubmit={handleAddAlert} className="px-3.5 sm:px-5 pb-3.5 pt-1 space-y-2.5">
                                    <div className="flex items-center justify-end gap-2 flex-wrap">
                                        <div className="inline-flex items-center gap-1 bg-background/80 p-0.5 rounded-lg border border-border">
                                            <button
                                                type="button"
                                                onClick={() => setDirection('below')}
                                                className={cn(
                                                    "h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1 leading-normal rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap",
                                                    direction === 'below'
                                                        ? "bg-rose-500 text-white"
                                                        : "text-muted-foreground hover:text-foreground"
                                                )}
                                            >
                                                <TrendingDown className="size-3.5 shrink-0" />
                                                <span>Fällt unter ≤</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setDirection('above')}
                                                className={cn(
                                                    "h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1 leading-normal rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap",
                                                    direction === 'above'
                                                        ? "bg-emerald-600 text-white"
                                                        : "text-muted-foreground hover:text-foreground"
                                                )}
                                            >
                                                <TrendingUp className="size-3.5 shrink-0" />
                                                <span>Steigt über ≥</span>
                                            </button>
                                        </div>
                                    </div>
                                    {/* Zeile 1: Volle Breite für den Titel-Picker */}
                                    <div className="w-full">
                                        <StockPickerSelect
                                            value={selectedStockId}
                                            onChange={setSelectedStockId}
                                            items={pickerItems}
                                            placeholder="Aktie / ETF / Krypto / Metall wählen"
                                            ariaLabel="Titel für Kursalarm wählen"
                                            className="w-full"
                                        />
                                    </div>
                                    {/* Zeile 2: Zielkurs + Setzen */}
                                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                                        <div className="sm:col-span-9 relative">
                                            <input
                                                type="text"
                                                inputMode="decimal"
                                                value={priceInput}
                                                onChange={(e) => setPriceInput(e.target.value)}
                                                placeholder={
                                                    activeSelectedDisplayStock && activeSelectedDisplayStock.currentPrice > 0
                                                        ? `Zielkurs · Aktuell ${activeSelectedDisplayStock.currentPrice.toFixed(activeSelectedDisplayStock.currentPrice >= 1000 ? 0 : 2)}`
                                                        : 'Zielkurs eingeben'
                                                }
                                                className="w-full h-9 pl-3 pr-14 rounded-lg border border-input bg-background text-foreground text-xs font-mono font-semibold tabular-nums text-right"
                                                aria-label="Zielkurs"
                                            />
                                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-foreground/85 pointer-events-none">
                                                {activeSelectedDisplayStock
                                                    ? (activeSelectedDisplayStock.currency === 'GBp' ? 'GBP' : activeSelectedDisplayStock.currency)
                                                    : ''}
                                            </span>
                                        </div>
                                        <button
                                            type="submit"
                                            disabled={!hasValidPrice}
                                            className="sm:col-span-3 h-9 px-3 py-0 inline-flex items-center justify-center gap-1 leading-normal rounded-lg bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-45 disabled:cursor-not-allowed text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                                        >
                                            <Plus className="size-3.5 shrink-0" />
                                            <span>Alarm setzen</span>
                                        </button>
                                    </div>
                                    {/* Zeile 3: Zweizeilige Notiz + Schnell-Buttons */}
                                    <div className="space-y-1.5">
                                        <textarea
                                            rows={2}
                                            value={note}
                                            onChange={(e) => setNote(e.target.value)}
                                            placeholder="Optionale Notiz · z. B. Stabilisierung prüfen..."
                                            className="w-full px-3 py-1.5 rounded-lg border border-input bg-background text-foreground text-xs leading-snug resize-none"
                                            aria-label="Optionale Notiz zum Kursalarm"
                                        />
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            {ALERT_NOTE_PRESETS.map(preset => (
                                                <button
                                                    key={preset.label}
                                                    type="button"
                                                    onClick={() => setNote(preset.label)}
                                                    className={cn(
                                                        "h-7 px-2.5 py-0 inline-flex items-center justify-center leading-none rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                                                        preset.cls
                                                    )}
                                                >
                                                    {preset.label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </form>
                            )}
                        </div>

                        {/* Filter- & Sortier-Leiste (einheitliche Höhe h-7) */}
                        <div className="px-3.5 sm:px-5 py-2 sm:py-2.5 max-lg:landscape:px-3 max-lg:landscape:py-1.5 border-b border-border/70 flex items-center justify-between gap-2 flex-wrap shrink-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                                {([
                                    { id: 'all', label: 'Alle', count: allAlerts.length },
                                    { id: 'triggered', label: 'Erreicht', count: triggeredAlerts.length },
                                    { id: 'waiting', label: 'Aktiv', count: waitingAlerts.length }
                                ] as const).map(tab => (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => setActiveFilter(tab.id)}
                                        className={cn(
                                            "h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1.5 leading-normal rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                                            activeFilter === tab.id
                                                ? "bg-primary text-primary-foreground border-primary"
                                                : "bg-muted/30 border-slate-300 dark:border-slate-700/80 text-foreground/90 hover:text-foreground hover:bg-muted/60"
                                        )}
                                    >
                                        <span>{tab.label}</span>
                                        <span className="font-mono font-bold tabular-nums opacity-85">{tab.count}</span>
                                    </button>
                                ))}
                            </div>
                            <div className="flex items-center gap-1 flex-wrap">
                                {([
                                    { id: 'grouped', label: 'Pro Titel', title: 'Alle Alarme eines Titels direkt untereinander nach kleinstem Abstand' },
                                    { id: 'distance', label: 'Abstand %', title: 'Streng nach kleinstem Prozent-Abstand zum Zielkurs' },
                                    { id: 'name', label: 'A–Z', title: 'Alphabetisch nach Titel gruppiert' }
                                ] as const).map(opt => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        onClick={() => setSortMode(opt.id)}
                                        title={opt.title}
                                        className={cn(
                                            "h-7 px-2.5 py-0 inline-flex items-center justify-center leading-normal rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                                            sortMode === opt.id
                                                ? "bg-sky-500/20 text-sky-600 dark:text-sky-400 border-sky-500/45 font-semibold"
                                                : "bg-muted/20 border-slate-300 dark:border-slate-700/80 text-foreground/90 hover:text-foreground hover:bg-muted/50"
                                        )}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Alert List */}
                        <div className="p-3 sm:p-5 max-lg:landscape:p-2.5 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y flex-1 min-h-0 space-y-2">
                            {visibleAlerts.length === 0 ? (
                                <div className="py-10 text-center text-sm text-foreground/85">
                                    {allAlerts.length === 0
                                        ? 'Noch keine Kursalarme aktiv. Oben auf „Neuen Kursalarm setzen“ tippen.'
                                        : 'Keine Kursalarme in dieser Ansicht.'}
                                </div>
                            ) : (
                                visibleAlerts.map(item => {
                                    const rowKey = `${item.stock.id}-${item.alert.id}`;
                                    const isEditing = editingKey === rowKey;
                                    const noteBadge = getAlertNoteBadgeInfo(item.alert.note);
                                    const livePhase = phaseBySymbol[(item.stock.symbol || '').trim()];
                                    return (
                                        <div
                                            key={rowKey}
                                            onClick={() => { if (!isEditing) handleOpenStock(item); }}
                                            className={cn(
                                                "w-full min-w-0 overflow-hidden p-3 rounded-xl border transition-colors space-y-2",
                                                !isEditing && "cursor-pointer",
                                                item.triggered
                                                    ? (item.alert.direction === 'above'
                                                        ? "bg-emerald-500/15 border-emerald-500/60 hover:bg-emerald-500/20"
                                                        : "bg-rose-500/15 border-rose-500/60 hover:bg-rose-500/20")
                                                    : "bg-muted/20 border-slate-300/80 dark:border-slate-700/80 hover:bg-muted/45"
                                            )}
                                        >
                                            {/* Zeile 1: Logo + Titel/Symbol links · Zielkurs rechts */}
                                            <div className="flex items-center justify-between gap-2.5 min-w-0">
                                                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                                    <Logo
                                                        url={item.stock.logoUrl}
                                                        alt={item.stock.name}
                                                        fallback={item.stock.symbol.slice(0, 2)}
                                                        size="size-8"
                                                        className="shrink-0"
                                                    />
                                                    <div className="min-w-0 flex-1">
                                                        <div className="font-bold text-sm text-foreground truncate leading-tight">
                                                            <StockName name={item.stock.name} />
                                                        </div>
                                                        <div className="flex items-center gap-2 flex-wrap mt-1">
                                                            <span className="text-xs font-mono text-foreground/85 uppercase truncate">
                                                                {item.stock.symbol}
                                                            </span>
                                                            {livePhase && (
                                                                <span
                                                                    className={cn(
                                                                        "h-6 px-2 py-0 inline-flex items-center justify-center rounded-md border text-xs font-semibold leading-normal whitespace-nowrap",
                                                                        getRegimeBadgeClass(livePhase.regime)
                                                                    )}
                                                                    title={`Aktuelle Trend-Phase: ${livePhase.phaseShortLabel}`}
                                                                >
                                                                    {livePhase.phaseShortLabel}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="flex items-end gap-3 shrink-0">
                                                    {noteBadge && (
                                                        <span className={cn(
                                                            "h-6 px-2.5 py-0 inline-flex items-center justify-center rounded-md border text-xs font-semibold leading-normal whitespace-nowrap",
                                                            noteBadge.cls
                                                        )}>
                                                            {noteBadge.label}
                                                        </span>
                                                    )}
                                                    <div className="w-[112px] text-right shrink-0">
                                                        <div className="text-xs text-foreground/85 leading-none mb-1">Kurs Ziel</div>
                                                        <div className="font-mono font-bold text-sm text-foreground tabular-nums whitespace-nowrap h-6 inline-flex items-center justify-end">
                                                            {formatCurrency(item.alert.targetPrice, item.stock.currency, false)}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Zeile 2: Status-Pill, Kurs & Abstand links · Bearbeiten & Löschen rechts */}
                                            <div className="flex items-center justify-between gap-2 flex-wrap pt-1.5 border-t border-border/40 text-xs">
                                                <div className="flex items-center gap-2 flex-wrap min-w-0">
                                                    <span className={cn(
                                                        "h-6 px-2 py-0 inline-flex items-center justify-center rounded border font-bold leading-normal whitespace-nowrap",
                                                        item.triggered
                                                            ? (item.alert.direction === 'above'
                                                                ? "bg-emerald-500 text-white border-emerald-500"
                                                                : "bg-rose-500 text-white border-rose-500")
                                                            : item.alert.direction === 'below'
                                                                ? "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/35"
                                                                : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/35"
                                                    )}>
                                                        {item.triggered
                                                            ? 'Alarm erreicht'
                                                            : item.alert.direction === 'below'
                                                                ? 'Fällt unter ≤'
                                                                : 'Steigt über ≥'}
                                                    </span>
                                                    <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
                                                        <span className="text-xs text-foreground/85">Kurs</span>
                                                        <span className="font-mono font-bold text-sm text-foreground tabular-nums">
                                                            {item.stock.currentPrice > 0 ? formatCurrency(item.stock.currentPrice, item.stock.currency, false) : '–'}
                                                        </span>
                                                    </span>
                                                </div>

                                                <div className="flex items-center gap-3 shrink-0 ml-auto">
                                                    {!item.triggered && item.distancePct !== null && (
                                                        <span className={cn(
                                                            "font-mono font-semibold tabular-nums whitespace-nowrap text-right",
                                                            item.alert.direction === 'above'
                                                                ? "text-emerald-600 dark:text-emerald-400"
                                                                : "text-rose-600 dark:text-rose-400"
                                                        )}>
                                                            Noch {item.distancePct > 0 ? '+' : ''}{item.distancePct.toFixed(1)} %
                                                        </span>
                                                    )}
                                                    <div className="w-[112px] flex items-center justify-end gap-1 shrink-0">
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                if (isEditing) {
                                                                    setEditingKey(null);
                                                                } else {
                                                                    handleStartEdit(item);
                                                                }
                                                            }}
                                                            className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-foreground/80 hover:text-primary hover:bg-primary/10 transition-colors cursor-pointer"
                                                            title="Zielkurs & Notiz bearbeiten"
                                                            aria-label="Zielkurs und Notiz bearbeiten"
                                                        >
                                                            <Pencil className="size-3.5" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handleDeleteAlert(item);
                                                            }}
                                                            className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-foreground/80 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                                                            title="Alarm löschen"
                                                            aria-label="Alarm löschen"
                                                        >
                                                            <Trash2 className="size-4" />
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>

                                            {isEditing ? (
                                                <div
                                                    className="pt-2 border-t border-border/40 space-y-2"
                                                    onClick={(e) => e.stopPropagation()}
                                                >
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <input
                                                            type="text"
                                                            inputMode="decimal"
                                                            value={editPrice}
                                                            onChange={(e) => setEditPrice(e.target.value)}
                                                            className="w-32 h-7 px-2 rounded-md border border-input bg-background text-foreground text-xs font-mono font-semibold tabular-nums text-right"
                                                            aria-label="Zielkurs bearbeiten"
                                                        />
                                                        <span className="text-xs font-bold text-foreground/90">
                                                            {item.stock.currency === 'GBp' ? 'GBP' : item.stock.currency}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleSaveEdit(item)}
                                                            className="h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1 leading-normal rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                                                        >
                                                            <Check className="size-3.5 shrink-0" />
                                                            <span>OK</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => setEditingKey(null)}
                                                            className="h-7 px-2 py-0 inline-flex items-center justify-center leading-normal rounded-md border border-slate-300 dark:border-slate-700/80 bg-muted/40 hover:bg-muted text-xs text-foreground cursor-pointer"
                                                        >
                                                            Abbrechen
                                                        </button>
                                                    </div>
                                                    <textarea
                                                        rows={2}
                                                        value={editNote}
                                                        onChange={(e) => setEditNote(e.target.value)}
                                                        placeholder="Notiz bearbeiten..."
                                                        className="w-full px-2.5 py-1.5 rounded-md border border-input bg-background text-foreground text-xs leading-snug resize-none"
                                                        aria-label="Notiz bearbeiten"
                                                    />
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        {ALERT_NOTE_PRESETS.map(preset => (
                                                            <button
                                                                key={preset.label}
                                                                type="button"
                                                                onClick={() => setEditNote(preset.label)}
                                                                className={cn(
                                                                    "h-7 px-2.5 py-0 inline-flex items-center justify-center leading-none rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                                                                    preset.cls
                                                                )}
                                                            >
                                                                {preset.label}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            ) : item.alert.note && !noteBadge?.isPresetOnly ? (
                                                <p
                                                    className="text-xs text-foreground leading-snug line-clamp-2 break-words"
                                                    title={item.alert.note}
                                                >
                                                    {item.alert.note}
                                                </p>
                                            ) : null}
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </>
    );
}
