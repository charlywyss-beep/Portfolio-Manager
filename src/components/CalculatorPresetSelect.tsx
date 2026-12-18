import { useState, useRef, useEffect, useMemo } from 'react';
import { ChevronDown, Search, Check, X } from 'lucide-react';
import { cn } from '../utils';

export interface PresetSelectOption {
    value: string;
    label: string;
    sublabel?: string;
    meta?: string;
    group?: string;
    /** Kategorie für die optionale Vorauswahl (z. B. 'stock', 'etf', 'deposit') */
    category?: string;
}

export interface PresetCategoryFilter {
    id: string;
    label: string;
}

interface CalculatorPresetSelectProps {
    value: string;
    onChange: (value: string) => void;
    options: PresetSelectOption[];
    placeholder: string;
    ariaLabel: string;
    className?: string;
    menuClassName?: string;
    /** Optionale Vorauswahl-Buttons über der Liste (Alle wird automatisch ergänzt) */
    categoryFilters?: PresetCategoryFilter[];
}

export function CalculatorPresetSelect({
    value,
    onChange,
    options,
    placeholder,
    ariaLabel,
    className,
    menuClassName,
    categoryFilters
}: CalculatorPresetSelectProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [categoryFilter, setCategoryFilter] = useState<string>('all');
    const [openUpward, setOpenUpward] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const selectedOption = useMemo(
        () => options.find(o => o.value === value) || null,
        [options, value]
    );

    const showSearch = options.length >= 7;
    const hasCategoryFilters = Boolean(categoryFilters && categoryFilters.length > 0);

    const categoryCounts = useMemo(() => {
        const counts: Record<string, number> = { all: options.length };
        (categoryFilters || []).forEach(f => {
            counts[f.id] = options.filter(o => o.category === f.id).length;
        });
        return counts;
    }, [options, categoryFilters]);

    // Close on click outside or Escape
    useEffect(() => {
        if (!isOpen) return;
        const handleClickOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setIsOpen(false);
            }
        };
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isOpen]);

    // Focus search input when opening
    useEffect(() => {
        if (isOpen && showSearch) {
            const timer = window.setTimeout(() => searchInputRef.current?.focus(), 20);
            return () => window.clearTimeout(timer);
        }
        if (!isOpen) {
            setQuery('');
        }
    }, [isOpen, showSearch]);

    const handleToggle = () => {
        if (!isOpen && containerRef.current) {
            const rect = containerRef.current.getBoundingClientRect();
            const spaceBelow = window.innerHeight - rect.bottom;
            const spaceAbove = rect.top;
            setOpenUpward(spaceBelow < 260 && spaceAbove > spaceBelow);
        }
        setIsOpen(prev => !prev);
    };

    const filteredOptions = useMemo(() => {
        const q = query.trim().toLowerCase();
        const byCategory = categoryFilter === 'all'
            ? options
            : options.filter(o => o.category === categoryFilter);
        if (!q) return byCategory;
        return byCategory.filter(o =>
            o.label.toLowerCase().includes(q) ||
            (o.sublabel && o.sublabel.toLowerCase().includes(q)) ||
            (o.meta && o.meta.toLowerCase().includes(q)) ||
            (o.group && o.group.toLowerCase().includes(q))
        );
    }, [options, query, categoryFilter]);

    // Group options while preserving order
    const groupedOptions = useMemo(() => {
        const groups: { name: string | null; items: PresetSelectOption[] }[] = [];
        filteredOptions.forEach(opt => {
            const groupName = opt.group || null;
            const last = groups[groups.length - 1];
            if (last && last.name === groupName) {
                last.items.push(opt);
            } else {
                groups.push({ name: groupName, items: [opt] });
            }
        });
        return groups;
    }, [filteredOptions]);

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
                    selectedOption ? "text-foreground font-medium" : "text-foreground/85"
                )}
            >
                <span className="truncate min-w-0 flex-1">
                    {selectedOption ? (
                        <span className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate">{selectedOption.label}</span>
                            {selectedOption.sublabel && (
                                <span className="text-xs font-mono text-foreground/85 shrink-0">
                                    {selectedOption.sublabel}
                                </span>
                            )}
                        </span>
                    ) : (
                        placeholder
                    )}
                </span>
                <span className="flex items-center gap-1 shrink-0">
                    {selectedOption && (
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
                        openUpward
                            ? "bottom-full mb-1.5 slide-in-from-bottom-1"
                            : "top-full mt-1.5 slide-in-from-top-1",
                        menuClassName
                    )}
                >
                    {showSearch && (
                        <div className="relative border-b border-slate-200 dark:border-slate-700/80 bg-muted/25 dark:bg-slate-800/60">
                            <Search className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                                ref={searchInputRef}
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Suchen..."
                                className="w-full h-8 pl-8 pr-7 text-xs bg-transparent text-foreground placeholder:text-muted-foreground focus:outline-none"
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
                    )}

                    {hasCategoryFilters && (
                        <div className="flex items-center gap-1.5 px-2.5 py-2 border-b border-slate-200 dark:border-slate-700/80 bg-muted/15 dark:bg-slate-800/40 flex-wrap">
                            {[{ id: 'all', label: 'Alle' }, ...(categoryFilters || [])].map(f => (
                                <button
                                    key={f.id}
                                    type="button"
                                    onClick={() => setCategoryFilter(f.id)}
                                    className={cn(
                                        "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-none transition-colors cursor-pointer whitespace-nowrap",
                                        categoryFilter === f.id
                                            ? "bg-blue-600 text-white border-blue-500"
                                            : "bg-white hover:bg-slate-50 border-slate-300 dark:bg-slate-900/80 dark:hover:bg-slate-800 dark:border-slate-600/75 text-foreground"
                                    )}
                                >
                                    <span>{f.label}</span>
                                    <span className={cn("tabular-nums", categoryFilter === f.id ? "text-white/80" : "text-muted-foreground")}>
                                        {categoryCounts[f.id] ?? 0}
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}

                    <div className="max-h-80 overflow-y-auto py-1">
                        {filteredOptions.length === 0 ? (
                            <div className="px-3 py-4 text-xs text-muted-foreground text-center">
                                Keine Einträge gefunden
                            </div>
                        ) : (
                            groupedOptions.map((grp, grpIdx) => (
                                <div key={grp.name || `group-${grpIdx}`}>
                                    {grp.name && (
                                        <div className="px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-muted-foreground bg-muted/30 border-y border-border/40 first:border-t-0">
                                            {grp.name}
                                        </div>
                                    )}
                                    {grp.items.map(opt => {
                                        const isSelected = opt.value === value;
                                        return (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                onClick={() => {
                                                    onChange(opt.value);
                                                    setIsOpen(false);
                                                }}
                                                title={opt.label}
                                                className={cn(
                                                    "w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer",
                                                    isSelected
                                                        ? "bg-primary/15 text-primary font-semibold"
                                                        : "text-foreground hover:bg-accent/70"
                                                )}
                                            >
                                                <div className="min-w-0 flex-1">
                                                    <div className="truncate font-semibold leading-snug">{opt.label}</div>
                                                    {opt.sublabel && (
                                                        <div className={cn(
                                                            "text-xs font-mono truncate leading-tight mt-0.5",
                                                            isSelected ? "text-primary/80" : "text-muted-foreground"
                                                        )}>
                                                            {opt.sublabel}
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-1.5 shrink-0">
                                                    {opt.meta && (
                                                        <span className={cn(
                                                            "text-xs font-mono tabular-nums",
                                                            isSelected ? "text-primary" : "text-muted-foreground"
                                                        )}>
                                                            {opt.meta}
                                                        </span>
                                                    )}
                                                    {isSelected && <Check className="size-3.5 text-primary shrink-0" />}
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
