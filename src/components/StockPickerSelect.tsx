import { useState, useRef, useEffect, useMemo } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { cn } from '../utils';
import type { Stock, Position, Watchlist } from '../types';

export interface StockPickerItem {
    value: string;
    stock: Stock;
    subtitle?: string;
    group: string;
    category?: 'stock' | 'etf' | 'crypto_metal';
}

interface BuildStockPickerItemsArgs {
    stocks: Stock[];
    positions: Position[];
    watchlists: Watchlist[];
    /** Wert für Titel im Bestand (Standard: stock.id) */
    ownedValue?: (stock: Stock, position: Position) => string;
    /** Wert für Titel aus Watchlists ohne Bestand (Standard: stock.id) */
    watchValue?: (stock: Stock) => string;
}

const isEtf = (s: Stock) => s.type === 'etf';
const byName = (a: Stock, b: Stock) => a.name.localeCompare(b.name, 'de');
// Aktien zuerst, dann ETFs, jeweils A–Z
const byTypeThenName = (a: Stock, b: Stock) => {
    if (isEtf(a) !== isEtf(b)) return isEtf(a) ? 1 : -1;
    return byName(a, b);
};

/**
 * Einheitliche Reihenfolge wie in Kauf / Verkauf und Fairer Wert:
 * 1. Deine Bestände, getrennt in Aktien und ETFs
 * 2. Watchlists (je Liste, nur Titel ohne Bestand, Aktien vor ETFs)
 */
export function buildStockPickerItems({
    stocks,
    positions,
    watchlists,
    ownedValue,
    watchValue
}: BuildStockPickerItemsArgs): StockPickerItem[] {
    const items: StockPickerItem[] = [];
    const used = new Set<string>();

    const ownedPositionByStock = new Map<string, Position>();
    positions.forEach(p => {
        if (p.shares > 0 && !ownedPositionByStock.has(p.stockId)) {
            ownedPositionByStock.set(p.stockId, p);
        }
    });

    stocks
        .filter(s => ownedPositionByStock.has(s.id))
        .sort(byTypeThenName)
        .forEach(stock => {
            const position = ownedPositionByStock.get(stock.id)!;
            used.add(stock.id);
            items.push({
                value: ownedValue ? ownedValue(stock, position) : stock.id,
                stock,
                subtitle: `Im Portfolio · ${position.shares.toLocaleString('de-CH')} Stk.`,
                group: isEtf(stock) ? 'Deine Bestände · ETFs' : 'Deine Bestände · Aktien'
            });
        });

    watchlists.forEach(list => {
        stocks
            .filter(s => list.stockIds.includes(s.id) && !used.has(s.id))
            .sort(byTypeThenName)
            .forEach(stock => {
                used.add(stock.id);
                items.push({
                    value: watchValue ? watchValue(stock) : stock.id,
                    stock,
                    subtitle: 'Beobachtet',
                    group: `Watchlist · ${list.name}`
                });
            });
    });

    return items;
}

interface StockPickerSelectProps {
    value: string;
    onChange: (value: string) => void;
    items: StockPickerItem[];
    placeholder: string;
    ariaLabel: string;
    className?: string;
}

const formatPrice = (stock: Stock) => {
    const isPence = stock.currency === 'GBp';
    const price = isPence ? stock.currentPrice / 100 : stock.currentPrice;
    const currency = isPence ? 'GBP' : (stock.currency || 'CHF');
    if (!Number.isFinite(price) || price <= 0) return '–';
    return `${price.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
};

export function StockPickerSelect({
    value,
    onChange,
    items,
    placeholder,
    ariaLabel,
    className
}: StockPickerSelectProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [openUpward, setOpenUpward] = useState(false);
    const [typeFilter, setTypeFilter] = useState<'all' | 'stock' | 'etf' | 'crypto_metal'>('all');
    const containerRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const selectedItem = useMemo(() => items.find(i => i.value === value) || null, [items, value]);

    useEffect(() => {
        if (!isOpen) return;
        const handleClickOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setIsOpen(false);
            }
        };
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setIsOpen(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isOpen]);

    useEffect(() => {
        if (isOpen) {
            const timer = window.setTimeout(() => searchInputRef.current?.focus(), 20);
            return () => window.clearTimeout(timer);
        }
        setQuery('');
    }, [isOpen]);

    const handleToggle = () => {
        if (!isOpen && containerRef.current) {
            const rect = containerRef.current.getBoundingClientRect();
            const spaceBelow = window.innerHeight - rect.bottom;
            const spaceAbove = rect.top;
            setOpenUpward(spaceBelow < 360 && spaceAbove > spaceBelow);
        }
        setIsOpen(prev => !prev);
    };

    const getItemCategory = (item: StockPickerItem): 'stock' | 'etf' | 'crypto_metal' =>
        item.category || (isEtf(item.stock) ? 'etf' : 'stock');

    const groups = useMemo(() => {
        const q = query.trim().toLowerCase();
        const filtered = items.filter(i => {
            const cat = getItemCategory(i);
            if (typeFilter !== 'all' && cat !== typeFilter) return false;
            if (!q) return true;
            return (
                i.stock.name.toLowerCase().includes(q) ||
                i.stock.symbol.toLowerCase().includes(q) ||
                Boolean(i.stock.isin && i.stock.isin.toLowerCase().includes(q))
            );
        });
        const result: { name: string; items: StockPickerItem[] }[] = [];
        filtered.forEach(item => {
            const last = result[result.length - 1];
            if (last && last.name === item.group) {
                last.items.push(item);
            } else {
                result.push({ name: item.group, items: [item] });
            }
        });
        return result;
    }, [items, query, typeFilter]);

    const typeCounts = useMemo(() => ({
        all: items.length,
        stock: items.filter(i => getItemCategory(i) === 'stock').length,
        etf: items.filter(i => getItemCategory(i) === 'etf').length,
        crypto_metal: items.filter(i => getItemCategory(i) === 'crypto_metal').length
    }), [items]);

    return (
        <div ref={containerRef} className={cn("relative flex-1 min-w-0", className)}>
            <button
                type="button"
                onClick={handleToggle}
                aria-label={ariaLabel}
                aria-expanded={isOpen}
                className={cn(
                    "w-full h-8 px-2.5 text-xs rounded-lg border transition-colors flex items-center justify-between gap-2 cursor-pointer text-left shadow-xs",
                    isOpen
                        ? "bg-white dark:bg-slate-900 border-primary ring-2 ring-primary/20"
                        : "bg-white hover:bg-slate-50 border-slate-300 hover:border-slate-400 dark:bg-slate-900/85 dark:hover:bg-slate-800/95 dark:border-slate-500/75 dark:hover:border-blue-400/70",
                    selectedItem ? "text-foreground font-medium" : "text-foreground/85"
                )}
            >
                <span className="truncate min-w-0 flex-1">
                    {selectedItem ? (
                        <span className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate">{selectedItem.stock.name}</span>
                            <span className="text-xs font-mono text-foreground/85 shrink-0">
                                {selectedItem.stock.symbol}
                            </span>
                        </span>
                    ) : (
                        placeholder
                    )}
                </span>
                <span className="flex items-center gap-1 shrink-0">
                    {selectedItem && (
                        <span
                            role="button"
                            tabIndex={-1}
                            onClick={(e) => {
                                e.stopPropagation();
                                onChange('');
                            }}
                            title="Titel entfernen & Felder leeren"
                            className="p-0.5 rounded text-foreground/80 hover:text-foreground hover:bg-muted transition-colors"
                        >
                            <X className="size-3" />
                        </span>
                    )}
                    <ChevronDown
                        className={cn(
                            "size-3.5 text-slate-600 dark:text-slate-300 transition-transform duration-150",
                            isOpen && "rotate-180 text-foreground"
                        )}
                    />
                </span>
            </button>

            {isOpen && (
                <div
                    className={cn(
                        "absolute left-0 right-0 z-50 rounded-xl border border-slate-300 dark:border-slate-600/85 bg-card dark:bg-slate-900 text-foreground shadow-2xl overflow-hidden animate-in fade-in duration-150",
                        openUpward ? "bottom-full mb-1.5" : "top-full mt-1.5"
                    )}
                >
                    <div className="relative border-b border-slate-200 dark:border-slate-700/80 bg-muted/25 dark:bg-slate-800/60">
                        <Search className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                            ref={searchInputRef}
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Name oder Symbol suchen..."
                            className="w-full h-9 pl-8 pr-7 text-xs bg-transparent text-foreground placeholder:text-muted-foreground focus:outline-none"
                        />
                        {query && (
                            <button
                                type="button"
                                onClick={() => setQuery('')}
                                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-muted-foreground hover:text-foreground"
                                aria-label="Suche leeren"
                            >
                                <X className="size-3" />
                            </button>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2 border-b border-slate-200 dark:border-slate-700/80 bg-muted/15 dark:bg-slate-800/40">
                        {([
                            { id: 'all' as const, label: 'Alle' },
                            { id: 'stock' as const, label: 'Aktien' },
                            { id: 'etf' as const, label: 'ETFs' },
                            ...(typeCounts.crypto_metal > 0 ? [{ id: 'crypto_metal' as const, label: 'Krypto & Metalle' }] : [])
                        ]).map(opt => (
                            <button
                                key={opt.id}
                                type="button"
                                onClick={() => setTypeFilter(opt.id)}
                                className={cn(
                                    "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-none transition-colors cursor-pointer whitespace-nowrap",
                                    typeFilter === opt.id
                                        ? "bg-blue-600 text-white border-blue-500"
                                        : "bg-white hover:bg-slate-50 border-slate-300 dark:bg-slate-900/80 dark:hover:bg-slate-800 dark:border-slate-600/75 text-foreground"
                                )}
                            >
                                <span>{opt.label}</span>
                                <span className={cn("tabular-nums", typeFilter === opt.id ? "text-white/80" : "text-muted-foreground")}>
                                    {typeCounts[opt.id]}
                                </span>
                            </button>
                        ))}
                    </div>

                    <div className="max-h-[45dvh] sm:max-h-96 overflow-y-auto divide-y divide-border">
                        {groups.length === 0 ? (
                            <div className="px-3 py-6 text-xs text-muted-foreground text-center">
                                Keine Treffer in Beständen und Watchlists
                            </div>
                        ) : (
                            groups.map(group => (
                                <div key={group.name}>
                                    <div className="px-3 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center justify-between bg-muted/50">
                                        <span className="truncate">
                                            {group.name.endsWith('ETFs')
                                                ? <>{group.name.slice(0, -1)}<span className="lowercase">s</span></>
                                                : group.name}
                                        </span>
                                        <span className="bg-primary/10 text-primary px-1.5 py-0.5 rounded-full shrink-0">
                                            {group.items.length}
                                        </span>
                                    </div>
                                    {group.items.map(item => {
                                        const isSelected = item.value === value;
                                        return (
                                            <button
                                                key={item.value}
                                                type="button"
                                                onClick={() => {
                                                    onChange(item.value);
                                                    setIsOpen(false);
                                                }}
                                                className={cn(
                                                    "w-full p-2.5 transition-colors text-left flex items-center gap-3 cursor-pointer",
                                                    isSelected ? "bg-primary/15" : "hover:bg-muted"
                                                )}
                                            >
                                                {item.stock.logoUrl ? (
                                                    <div className="size-9 rounded-lg p-1 bg-white border border-border flex items-center justify-center overflow-hidden shrink-0">
                                                        <img
                                                            src={item.stock.logoUrl}
                                                            alt={item.stock.name}
                                                            className="w-full h-full object-contain"
                                                        />
                                                    </div>
                                                ) : (
                                                    <div className="size-9 rounded-lg bg-primary/10 flex items-center justify-center text-primary font-bold border border-primary/20 shrink-0 text-xs">
                                                        {item.stock.symbol.slice(0, 2)}
                                                    </div>
                                                )}
                                                <div className="flex-1 min-w-0">
                                                    <div className="font-semibold text-sm flex items-center gap-2 truncate">
                                                        <span className="truncate">{item.stock.name}</span>
                                                        {item.stock.type === 'etf' && (
                                                            <span className="shrink-0 text-xs bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-1.5 py-0.5 rounded">
                                                                ETF
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="text-xs text-muted-foreground flex items-center gap-2 min-w-0">
                                                        <span className="font-mono shrink-0">{item.stock.symbol}</span>
                                                        {item.subtitle && (
                                                            <>
                                                                <span className="text-muted-foreground/30">•</span>
                                                                <span className="font-medium text-primary/70 truncate">{item.subtitle}</span>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                                <div className="text-right shrink-0 font-medium text-sm tabular-nums">
                                                    {formatPrice(item.stock)}
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            ))
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
