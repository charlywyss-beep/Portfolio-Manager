import { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Bell, BellRing, Calendar, ChevronDown, ChevronUp, FileText, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { usePortfolio } from '../context/PortfolioContext';
import { fetchEarningsDates } from '../services/yahoo-finance';
import { isEtfAsset } from '../utils/fairValue';
import { cn } from '../utils';
import { Logo } from './Logo';
import { StockName } from './StockName';
import { StockPickerSelect, buildStockPickerItems } from './StockPickerSelect';
import type { Stock, StockImportantEvent } from '../types';

export const EVENT_TITLE_PRESETS = ['Quartalszahlen', 'Hauptversammlung', 'Kapitalmarkttag'] as const;

export function getDaysUntilEvent(isoDate: string): number | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
    if (!match) return null;
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    const target = new Date(y, m - 1, d);
    if (isNaN(target.getTime())) return null;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((target.getTime() - today.getTime()) / 86400000);
}

export function formatEventDateCH(isoDate: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
    if (!match) return isoDate;
    return `${match[3]}.${match[2]}.${match[1]}`;
}

export function formatEventCountdown(days: number): string {
    if (days === 0) return 'Heute';
    if (days === 1) return 'Morgen';
    if (days > 1) return `in ${days} Tagen`;
    return 'Vorbei';
}

function getShortStockName(name?: string, fallbackSymbol?: string): string {
    const cleaned = (name || '').replace(/\\n|\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) return fallbackSymbol || '';
    let short = cleaned
        .replace(/,?\s*\b(UCITS\s+ETF.*|ETF.*)$/i, '')
        .replace(/,?\s*\b(Incorporated|Corporation|Company|Limited|Holdings|Holding|Group|Platforms|Communications|Technologies|Technology)\b\.?$/i, '')
        .replace(/,?\s*\b(Inc|Corp|Ltd|Co|PLC|AG|SE|SA|S\.A|N\.V|NV)\b\.?$/i, '')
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

function isEventUrgent(item: FlattenedEvent): boolean {
    return item.daysUntil >= 0 && item.daysUntil <= 3;
}

function isEventSoon(item: FlattenedEvent): boolean {
    if (item.category === 'ex') return false;
    return item.daysUntil >= 4 && item.daysUntil <= 7;
}

interface FlattenedEvent {
    stock: Stock;
    event: StockImportantEvent;
    daysUntil: number;
    category: 'earnings' | 'manual' | 'ex';
    source: 'yahoo' | 'manual' | 'dividend';
}

type EventFilterTab = 'all' | 'earnings' | 'manual' | 'ex';

function toIsoDay(raw?: string): string | null {
    if (!raw) return null;
    const trimmed = raw.trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    const dt = new Date(trimmed);
    if (isNaN(dt.getTime())) return null;
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

const CATEGORY_PRIORITY: Record<FlattenedEvent['category'], number> = {
    earnings: 0,
    manual: 1,
    ex: 2
};

interface EventAlertWidgetProps {
    onNavigate?: () => void;
}

export function EventAlertWidget({ onNavigate }: EventAlertWidgetProps) {
    const { stocks, positions, watchlists, updateStock } = usePortfolio();
    const navigate = useNavigate();

    const [isOpen, setIsOpen] = useState(false);
    const [isAddFormOpen, setIsAddFormOpen] = useState(false);
    const [activeFilter, setActiveFilter] = useState<EventFilterTab>('all');
    const [selectedStockId, setSelectedStockId] = useState('');
    const [newDate, setNewDate] = useState('');
    const [newTitle, setNewTitle] = useState('Quartalszahlen');
    const [newNote, setNewNote] = useState('');
    const [isLoadingYahoo, setIsLoadingYahoo] = useState(false);
    const [yahooProgress, setYahooProgress] = useState<{ done: number; total: number } | null>(null);
    const [yahooStatus, setYahooStatus] = useState<string | null>(null);

    useEffect(() => {
        if (isOpen) {
            setIsAddFormOpen(false);
        }
    }, [isOpen]);

    // Aktualisiere Tagesabstand automatisch um Mitternacht / alle 10 Minuten
    const [dayTick, setDayTick] = useState(0);
    useEffect(() => {
        const timer = window.setInterval(() => setDayTick(t => t + 1), 10 * 60 * 1000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setIsOpen(false);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen]);

    const pickerItems = useMemo(
        () => buildStockPickerItems({ stocks, positions, watchlists }),
        [stocks, positions, watchlists]
    );

    const { urgentEvents, upcomingEvents, upcomingImportantCount, pastEvents, filterCounts } = useMemo(() => {
        void dayTick;
        const all: FlattenedEvent[] = [];
        for (const stock of stocks) {
            const manualEvents = stock.importantEvents || [];
            let hasManualEarnings = false;

            for (const event of manualEvents) {
                const daysUntil = getDaysUntilEvent(event.date);
                if (daysUntil === null) continue;
                const isEarnings = /quartal/i.test(event.title);
                if (isEarnings) hasManualEarnings = true;
                all.push({
                    stock,
                    event,
                    daysUntil,
                    category: isEarnings ? 'earnings' : 'manual',
                    source: 'manual'
                });
            }

            // Automatischer Yahoo-Quartalszahlen-Termin (sofern nicht ausgeblendet und nicht manuell überschrieben)
            if (stock.earningsDate && stock.earningsDate !== stock.earningsDateDismissed && !hasManualEarnings) {
                const daysUntil = getDaysUntilEvent(stock.earningsDate);
                if (daysUntil !== null) {
                    all.push({
                        stock,
                        event: {
                            id: `yahoo-earnings-${stock.earningsDate}`,
                            date: stock.earningsDate,
                            title: 'Quartalszahlen'
                        },
                        daysUntil,
                        category: 'earnings',
                        source: 'yahoo'
                    });
                }
            }

            // Nächster anstehender Ex-Tag (nur heute oder künftig, löst keinen roten Blink-Alarm aus)
            const exCandidates: string[] = [];
            if (Array.isArray(stock.dividendDates)) {
                for (const p of stock.dividendDates) {
                    const iso = toIsoDay(p?.exDate);
                    if (iso) exCandidates.push(iso);
                }
            }
            const singleEx = toIsoDay(stock.dividendExDate);
            if (singleEx) exCandidates.push(singleEx);

            let bestExIso: string | null = null;
            let bestExDays = Infinity;
            for (const iso of exCandidates) {
                const d = getDaysUntilEvent(iso);
                if (d !== null && d >= 0 && d < bestExDays) {
                    bestExDays = d;
                    bestExIso = iso;
                }
            }
            if (bestExIso !== null) {
                all.push({
                    stock,
                    event: {
                        id: `ex-${bestExIso}`,
                        date: bestExIso,
                        title: 'Ex-Tag'
                    },
                    daysUntil: bestExDays,
                    category: 'ex',
                    source: 'dividend'
                });
            }
        }

        all.sort((a, b) =>
            a.event.date.localeCompare(b.event.date) ||
            CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category] ||
            a.stock.name.localeCompare(b.stock.name, 'de')
        );

        const upcoming = all.filter(item => item.daysUntil >= 0);
        const urgent = upcoming.filter(isEventUrgent);
        const past = all.filter(item => item.daysUntil < 0 && item.source !== 'dividend').reverse();

        const counts = {
            all: upcoming.length,
            earnings: upcoming.filter(item => item.category === 'earnings').length,
            manual: upcoming.filter(item => item.category === 'manual').length,
            ex: upcoming.filter(item => item.category === 'ex').length
        };

        return {
            urgentEvents: urgent,
            upcomingEvents: upcoming,
            upcomingImportantCount: counts.earnings + counts.manual,
            pastEvents: past,
            filterCounts: counts
        };
    }, [stocks, dayTick]);

    const filteredUpcomingEvents = useMemo(() => {
        if (activeFilter === 'all') return upcomingEvents;
        return upcomingEvents.filter(item => item.category === activeFilter);
    }, [upcomingEvents, activeFilter]);

    const handleAddEvent = () => {
        if (!selectedStockId || !newDate) return;
        const stock = stocks.find(s => s.id === selectedStockId);
        if (!stock) return;
        const title = newTitle.trim() || 'Quartalszahlen';
        const note = newNote.trim() || undefined;
        const id = typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const nextEvents = [...(stock.importantEvents || []), { id, date: newDate, title, ...(note ? { note } : {}) }];
        updateStock(stock.id, { importantEvents: nextEvents });
        setNewDate('');
        setNewTitle('Quartalszahlen');
        setNewNote('');
    };

    const handleDeleteEvent = (item: FlattenedEvent) => {
        if (item.source === 'dividend') return;
        if (item.source === 'yahoo') {
            updateStock(item.stock.id, { earningsDateDismissed: item.event.date });
            return;
        }
        const nextEvents = (item.stock.importantEvents || []).filter(e => e.id !== item.event.id);
        updateStock(item.stock.id, { importantEvents: nextEvents.length > 0 ? nextEvents : undefined });
    };

    const handleClearPastEvents = () => {
        const manualByStock = new Map<string, Set<string>>();
        const yahooDismissByStock = new Map<string, string>();
        for (const item of pastEvents) {
            if (item.source === 'yahoo') {
                yahooDismissByStock.set(item.stock.id, item.event.date);
            } else if (item.source === 'manual') {
                if (!manualByStock.has(item.stock.id)) manualByStock.set(item.stock.id, new Set());
                manualByStock.get(item.stock.id)!.add(item.event.id);
            }
        }
        const affectedIds = new Set<string>([...manualByStock.keys(), ...yahooDismissByStock.keys()]);
        affectedIds.forEach((stockId) => {
            const stock = stocks.find(s => s.id === stockId);
            if (!stock) return;
            const updates: Partial<Stock> = {};
            const ids = manualByStock.get(stockId);
            if (ids) {
                const nextEvents = (stock.importantEvents || []).filter(e => !ids.has(e.id));
                updates.importantEvents = nextEvents.length > 0 ? nextEvents : undefined;
            }
            const dismissed = yahooDismissByStock.get(stockId);
            if (dismissed) {
                updates.earningsDateDismissed = dismissed;
            }
            updateStock(stock.id, updates);
        });
    };

    const handleLoadAllYahooEarnings = async () => {
        if (isLoadingYahoo) return;
        const targets = stocks.filter(s => {
            const sym = (s.symbol || '').trim();
            if (!sym || sym.startsWith('^') || sym.includes('=')) return false;
            if (isEtfAsset(s)) return false;
            return true;
        });
        if (targets.length === 0) {
            setYahooStatus('Keine Einzelaktien gefunden');
            return;
        }
        setIsLoadingYahoo(true);
        setYahooStatus(null);
        setYahooProgress({ done: 0, total: targets.length });

        const CHUNK_SIZE = 30;
        let done = 0;
        let found = 0;

        try {
            for (let i = 0; i < targets.length; i += CHUNK_SIZE) {
                const chunk = targets.slice(i, i + CHUNK_SIZE);
                try {
                    const earningsMap = await fetchEarningsDates(chunk.map(s => s.symbol));
                    for (const stock of chunk) {
                        const iso = earningsMap[stock.symbol] || earningsMap[stock.symbol.toUpperCase()];
                        if (iso) {
                            found++;
                            if (iso !== stock.earningsDate) {
                                updateStock(stock.id, { earningsDate: iso });
                            }
                        }
                    }
                } catch {
                    // Einzelnen Chunk bei Netzwerkfehler überspringen
                }
                done = Math.min(targets.length, i + chunk.length);
                setYahooProgress({ done, total: targets.length });
            }
            setYahooStatus(`${found} Quartalszahlen geladen`);
        } finally {
            setIsLoadingYahoo(false);
            setYahooProgress(null);
        }
    };

    const handleOpenStock = (stockId: string) => {
        setIsOpen(false);
        onNavigate?.();
        navigate(`/stock/${stockId}`);
    };

    const isUrgent = urgentEvents.length > 0;
    const nextUpcoming = useMemo(
        () => upcomingEvents.find(item => item.category === 'earnings' || item.category === 'manual') || upcomingEvents[0] || null,
        [upcomingEvents]
    );
    const sidebarBadgeCount = upcomingImportantCount > 0 ? upcomingImportantCount : upcomingEvents.length;

    const urgentHeadline = (() => {
        if (urgentEvents.length === 0) return '';
        const minDays = Math.min(...urgentEvents.map(e => e.daysUntil));
        if (urgentEvents.length === 1) {
            if (minDays === 0) return 'Termin heute';
            if (minDays === 1) return 'Termin morgen';
            return `Termin in ${minDays} Tagen`;
        }
        if (minDays === 0) return `${urgentEvents.length} Termine · Heute`;
        if (minDays === 1) return `${urgentEvents.length} Termine · Morgen`;
        return `${urgentEvents.length} Termine · in ${minDays} Tagen`;
    })();

    return (
        <>
            {isUrgent ? (
                <button
                    type="button"
                    onClick={() => setIsOpen(true)}
                    className="w-full text-left px-3 py-1.5 xl:px-3.5 xl:py-3 rounded-xl border border-red-500/80 animate-slow-red-blink transition-colors cursor-pointer group"
                    title="Dringende Termine in den nächsten 3 Tagen · Klick für Übersicht"
                >
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <BellRing className="size-4 xl:size-5 text-red-500 dark:text-red-400 shrink-0" />
                            <span className="text-sm xl:text-base font-bold text-red-600 dark:text-red-400 truncate">
                                {urgentHeadline}
                            </span>
                        </div>
                        <span className="size-2.5 rounded-full bg-red-500 shrink-0" />
                    </div>
                    <div className="mt-1 text-xs xl:text-sm font-medium text-foreground dark:text-white truncate">
                        {getShortStockName(urgentEvents[0].stock.name, urgentEvents[0].stock.symbol)} · {urgentEvents[0].event.title}
                        {urgentEvents.length > 1 ? ` · +${urgentEvents.length - 1}` : ''}
                    </div>
                </button>
            ) : nextUpcoming ? (
                <button
                    type="button"
                    onClick={() => setIsOpen(true)}
                    className="w-full text-left px-3 py-1.5 xl:px-3.5 xl:py-3 rounded-xl border border-border/80 bg-muted/40 hover:bg-muted/70 transition-colors cursor-pointer"
                    title="Anstehende Termine anzeigen oder neuen Termin eintragen"
                >
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <Bell className="size-4 xl:size-5 text-blue-500 dark:text-blue-400 shrink-0" />
                            <span className="text-sm xl:text-base font-bold text-foreground dark:text-white truncate">
                                Termine
                            </span>
                        </div>
                        <span className="h-6 min-w-[24px] px-1.5 inline-flex items-center justify-center rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400 text-xs xl:text-sm font-bold leading-none tabular-nums">
                            {sidebarBadgeCount}
                        </span>
                    </div>
                    <div className="mt-1 text-xs xl:text-sm font-medium text-muted-foreground truncate">
                        {formatEventDateCH(nextUpcoming.event.date).slice(0, 6)} · {getShortStockName(nextUpcoming.stock.name, nextUpcoming.stock.symbol)} {nextUpcoming.event.title}
                    </div>
                </button>
            ) : (
                <button
                    type="button"
                    onClick={() => setIsOpen(true)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 xl:px-3.5 xl:py-3 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/50 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    title="Termin-Warnmelder öffnen und wichtige Termine eintragen"
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <Calendar className="size-4 xl:size-5 shrink-0" />
                        <span className="text-sm xl:text-base font-bold truncate">Termine</span>
                    </div>
                    <Plus className="size-4 shrink-0 opacity-70" />
                </button>
            )}

            {isOpen && typeof document !== 'undefined' && createPortal(
                <div
                    className="fixed inset-0 z-[99999] bg-black/65 backdrop-blur-[2px] flex items-center justify-center pt-[max(env(safe-area-inset-top,0px),3.5rem)] pb-[max(env(safe-area-inset-bottom,0px),0.75rem)] pl-[max(env(safe-area-inset-left,0px),0.375rem)] pr-[max(env(safe-area-inset-right,0px),0.375rem)] max-lg:landscape:pt-2 max-lg:landscape:pb-[max(env(safe-area-inset-bottom,0px),0.5rem)] max-lg:landscape:pl-[max(calc(env(safe-area-inset-left,0px)+0.5rem),3.75rem)] max-lg:landscape:pr-[max(calc(env(safe-area-inset-right,0px)+0.5rem),3.75rem)] lg:p-6 overflow-hidden overscroll-none"
                    onClick={() => setIsOpen(false)}
                >
                    <div
                        className="w-full max-w-2xl h-full lg:h-[88vh] lg:max-h-[900px] bg-card border border-border rounded-2xl shadow-2xl flex flex-col overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Modal Header */}
                        <div className="px-3.5 sm:px-5 py-2.5 sm:py-4 max-lg:landscape:px-3 max-lg:landscape:py-1.5 border-b border-border flex items-center justify-between gap-2 sm:gap-3 shrink-0">
                            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                                <div className={cn(
                                    "size-8 sm:size-9 max-lg:landscape:size-7 rounded-xl max-lg:landscape:rounded-lg flex items-center justify-center shrink-0",
                                    isUrgent
                                        ? "bg-red-500/20 text-red-500 border border-red-500/40"
                                        : "bg-blue-500/15 text-blue-500 border border-blue-500/30"
                                )}>
                                    {isUrgent ? <BellRing className="size-4 sm:size-5" /> : <Calendar className="size-4 sm:size-5" />}
                                </div>
                                <div className="min-w-0">
                                    <h2 className="text-base max-lg:landscape:text-sm font-bold text-foreground truncate">Termin-Warnmelder</h2>
                                    <p className="hidden sm:block max-lg:landscape:hidden text-xs text-muted-foreground truncate">
                                        {yahooStatus || 'Rot blinkend: ab 3 Tagen vorher · Orange: HV & Quartalszahlen 4–7 Tage vorher'}
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                                <button
                                    type="button"
                                    onClick={handleLoadAllYahooEarnings}
                                    disabled={isLoadingYahoo}
                                    className="h-8 max-lg:landscape:h-7 px-2.5 sm:px-3 py-0 inline-flex items-center justify-center gap-1.5 leading-normal rounded-lg border border-blue-500/40 bg-blue-500/15 hover:bg-blue-500/25 disabled:opacity-65 text-blue-600 dark:text-blue-400 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                                    title="Quartalszahlen-Termine für alle Einzelaktien automatisch abrufen"
                                >
                                    <RefreshCw className={cn("size-3.5 shrink-0", isLoadingYahoo && "animate-spin")} />
                                    <span className="tabular-nums">
                                        {isLoadingYahoo && yahooProgress
                                            ? `${yahooProgress.done} / ${yahooProgress.total}`
                                            : (
                                                <>
                                                    <span className="sm:hidden">Laden</span>
                                                    <span className="hidden sm:inline">Termine laden</span>
                                                </>
                                            )}
                                    </span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsOpen(false)}
                                    className="h-8 w-8 inline-flex items-center justify-center rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
                                    aria-label="Schliessen"
                                >
                                    <X className="size-5" />
                                </button>
                            </div>
                        </div>

                        {/* Einklappbares Eingabe-Formular (beim Öffnen eingeklappt) */}
                        <div className="border-b border-border/70 bg-muted/20 shrink-0">
                            <button
                                type="button"
                                onClick={() => setIsAddFormOpen(prev => !prev)}
                                className="w-full px-3.5 sm:px-5 py-2.5 max-lg:landscape:px-3 max-lg:landscape:py-1.5 flex items-center justify-between gap-2 text-left hover:bg-muted/40 transition-colors cursor-pointer"
                            >
                                <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                                    <span className="h-6 w-6 rounded-md bg-blue-500/15 border border-blue-500/35 text-blue-600 dark:text-blue-400 inline-flex items-center justify-center shrink-0">
                                        <Plus className="size-3.5" />
                                    </span>
                                    <span>Neuen Termin eintragen</span>
                                </span>
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground shrink-0">
                                    <span>{isAddFormOpen ? 'Einklappen' : 'Öffnen'}</span>
                                    {isAddFormOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                                </span>
                            </button>

                            {isAddFormOpen && (
                                <div className="px-3.5 sm:px-5 pb-3.5 pt-1 space-y-2.5">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                        {EVENT_TITLE_PRESETS.map(preset => (
                                            <button
                                                key={preset}
                                                type="button"
                                                onClick={() => setNewTitle(preset)}
                                                className={cn(
                                                    "h-7 px-2.5 py-0 inline-flex items-center justify-center leading-normal rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                                                    newTitle === preset
                                                        ? "bg-primary/15 border-primary/50 text-primary"
                                                        : "bg-background/80 border-border text-muted-foreground hover:text-foreground"
                                                )}
                                            >
                                                {preset}
                                            </button>
                                        ))}
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                                        <div className="sm:col-span-5">
                                            <StockPickerSelect
                                                value={selectedStockId}
                                                onChange={setSelectedStockId}
                                                items={pickerItems}
                                                placeholder="Aktie / ETF wählen"
                                                ariaLabel="Aktie oder ETF für Termin wählen"
                                                className="w-full"
                                            />
                                        </div>
                                        <input
                                            type="date"
                                            value={newDate}
                                            onChange={(e) => setNewDate(e.target.value)}
                                            className="sm:col-span-3 h-8 px-2.5 py-0 rounded-lg border border-input bg-background text-foreground text-xs font-mono"
                                            aria-label="Termin-Datum"
                                        />
                                        <input
                                            type="text"
                                            value={newTitle}
                                            onChange={(e) => setNewTitle(e.target.value)}
                                            placeholder="z. B. Quartalszahlen"
                                            className="sm:col-span-2 h-8 px-2.5 py-0 rounded-lg border border-input bg-background text-foreground text-xs"
                                            aria-label="Termin-Bezeichnung"
                                        />
                                        <button
                                            type="button"
                                            onClick={handleAddEvent}
                                            disabled={!selectedStockId || !newDate}
                                            className="sm:col-span-2 h-8 px-3 py-0 inline-flex items-center justify-center gap-1 leading-normal rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-45 disabled:cursor-not-allowed text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                                        >
                                            <Plus className="size-3.5 shrink-0" />
                                            <span>Speichern</span>
                                        </button>
                                    </div>
                                    <input
                                        type="text"
                                        value={newNote}
                                        onChange={(e) => setNewNote(e.target.value)}
                                        placeholder="Optionale Notiz zum Termin..."
                                        className="w-full h-8 px-2.5 py-0 rounded-lg border border-input bg-background text-foreground text-xs"
                                        aria-label="Optionale Notiz zum Termin"
                                    />
                                </div>
                            )}
                        </div>

                        {/* Filter-Leiste: 2x2 Grid auf iPhone, einzeilig ab sm */}
                        <div className="px-3.5 sm:px-5 py-2 sm:py-2.5 max-lg:landscape:px-3 max-lg:landscape:py-1.5 border-b border-border/70 grid grid-cols-2 sm:flex sm:items-center gap-1.5 shrink-0">
                            {([
                                { id: 'all', label: 'Alle', count: filterCounts.all },
                                { id: 'earnings', label: 'Quartalszahlen', count: filterCounts.earnings },
                                { id: 'manual', label: 'Manuell', count: filterCounts.manual },
                                { id: 'ex', label: 'Ex-Tage', count: filterCounts.ex }
                            ] as const).map(tab => (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => setActiveFilter(tab.id)}
                                    className={cn(
                                        "h-7 px-2.5 py-0 inline-flex items-center justify-center gap-1.5 leading-normal rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                                        activeFilter === tab.id
                                            ? "bg-primary text-primary-foreground border-primary"
                                            : "bg-muted/30 border-border text-muted-foreground hover:text-foreground hover:bg-muted/60"
                                    )}
                                >
                                    <span>{tab.label}</span>
                                    <span className={cn(
                                        "tabular-nums font-bold",
                                        activeFilter === tab.id ? "text-primary-foreground/90" : "text-foreground/75"
                                    )}>
                                        {tab.count}
                                    </span>
                                </button>
                            ))}
                        </div>

                        {/* Event List */}
                        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y px-3 sm:px-5 py-3 sm:py-4 max-lg:landscape:p-2.5 space-y-2">
                            {filteredUpcomingEvents.length === 0 ? (
                                <div className="py-8 text-center space-y-1.5">
                                    <Calendar className="size-8 mx-auto text-muted-foreground/50" />
                                    <p className="text-sm font-medium text-foreground">Keine anstehenden Termine</p>
                                    <p className="text-xs text-muted-foreground">
                                        Tippe oben auf „Neuen Termin eintragen“ oder lade Termine über „Termine laden“.
                                    </p>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    {filteredUpcomingEvents.map((item) => {
                                        const { stock, event, daysUntil, source } = item;
                                        const urgent = isEventUrgent(item);
                                        const soon = !urgent && isEventSoon(item);
                                        return (
                                            <div
                                                key={`${stock.id}-${event.id}`}
                                                onClick={() => handleOpenStock(stock.id)}
                                                className={cn(
                                                    "w-full min-w-0 overflow-hidden p-3 rounded-xl border flex items-center justify-between gap-2.5 transition-colors cursor-pointer",
                                                    urgent
                                                        ? "bg-red-500/12 border-red-500/50 hover:bg-red-500/20"
                                                        : soon
                                                            ? "bg-amber-500/8 border-amber-500/35 hover:bg-amber-500/15"
                                                            : "bg-muted/25 border-slate-300/80 dark:border-slate-700/80 hover:bg-muted/50"
                                                )}
                                            >
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <Logo
                                                        url={stock.logoUrl}
                                                        alt={stock.name}
                                                        size="size-8"
                                                        fallback={<span className="text-xs font-bold">{stock.symbol.slice(0, 2)}</span>}
                                                    />
                                                    <div className="min-w-0">
                                                        <div className="flex items-center gap-2 min-w-0">
                                                            <span className="text-sm font-semibold text-foreground truncate">
                                                                <StockName name={stock.name} />
                                                            </span>
                                                            <span className="text-xs font-mono text-muted-foreground shrink-0">
                                                                {stock.symbol}
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                                                            <span className="text-xs text-foreground/85 truncate">
                                                                {event.title}
                                                            </span>
                                                            {source === 'yahoo' && (
                                                                <span className="h-5 px-1.5 py-0 inline-flex items-center justify-center leading-none rounded border border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-medium shrink-0">
                                                                    Yahoo
                                                                </span>
                                                            )}
                                                            {event.note && (
                                                                <span
                                                                    className="h-5 w-5 inline-flex items-center justify-center rounded bg-purple-500/15 text-purple-600 dark:text-purple-400 shrink-0"
                                                                    title={`Notiz: ${event.note}`}
                                                                >
                                                                    <FileText className="size-3" />
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="flex items-center gap-2 shrink-0">
                                                    <div className="text-right">
                                                        <div className="text-xs font-mono font-semibold text-foreground tabular-nums">
                                                            {formatEventDateCH(event.date)}
                                                        </div>
                                                        <div className={cn(
                                                            "text-xs font-bold tabular-nums",
                                                            urgent
                                                                ? "text-red-500 dark:text-red-400"
                                                                : soon
                                                                    ? "text-amber-600 dark:text-amber-400"
                                                                    : "text-muted-foreground"
                                                        )}>
                                                            {formatEventCountdown(daysUntil)}
                                                        </div>
                                                    </div>
                                                    {source !== 'dividend' && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handleDeleteEvent(item);
                                                            }}
                                                            className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                                                            title={source === 'yahoo' ? 'Yahoo-Termin ausblenden' : 'Termin löschen'}
                                                            aria-label={source === 'yahoo' ? 'Yahoo-Termin ausblenden' : 'Termin löschen'}
                                                        >
                                                            <Trash2 className="size-3.5" />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {pastEvents.length > 0 && (
                                <div className="pt-3 border-t border-border/60 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-semibold text-muted-foreground">
                                            Vergangene Termine · {pastEvents.length}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={handleClearPastEvents}
                                            className="h-7 px-2.5 py-0 inline-flex items-center justify-center leading-none rounded-md border border-border bg-muted/40 hover:bg-muted text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                                        >
                                            Alle abgelaufenen entfernen
                                        </button>
                                    </div>
                                    <div className="space-y-1.5">
                                        {pastEvents.map((item) => (
                                            <div
                                                key={`${item.stock.id}-${item.event.id}`}
                                                onClick={() => handleOpenStock(item.stock.id)}
                                                className="px-3 py-2 rounded-lg border border-red-500/30 bg-red-500/5 hover:bg-red-500/10 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
                                            >
                                                <div className="min-w-0 flex items-center gap-1.5">
                                                    <div className="truncate">
                                                        <span className="font-semibold text-foreground">{getShortStockName(item.stock.name, item.stock.symbol)}</span>
                                                        <span className="text-muted-foreground mx-1.5">·</span>
                                                        <span className="text-muted-foreground">{item.event.title}</span>
                                                    </div>
                                                    {item.event.note && (
                                                        <span
                                                            className="h-5 w-5 inline-flex items-center justify-center rounded bg-purple-500/15 text-purple-600 dark:text-purple-400 shrink-0"
                                                            title={`Notiz: ${item.event.note}`}
                                                        >
                                                            <FileText className="size-3" />
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-2 shrink-0">
                                                    <div className="text-right">
                                                        <div className="text-xs font-mono font-semibold text-red-500 dark:text-red-400 tabular-nums">
                                                            {formatEventDateCH(item.event.date)}
                                                        </div>
                                                        <div className="text-xs font-bold text-red-500 dark:text-red-400">
                                                            Vorbei
                                                        </div>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleDeleteEvent(item);
                                                        }}
                                                        className="h-6 w-6 inline-flex items-center justify-center rounded text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                                                        title={item.source === 'yahoo' ? 'Yahoo-Termin ausblenden' : 'Termin löschen'}
                                                        aria-label={item.source === 'yahoo' ? 'Yahoo-Termin ausblenden' : 'Termin löschen'}
                                                    >
                                                        <Trash2 className="size-3.5" />
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </>
    );
}
