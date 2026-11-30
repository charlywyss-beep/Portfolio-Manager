import { cn } from '../utils';

export type StockTypeFilterValue = 'all' | 'stock' | 'etf';

/** true, wenn der Titel zur gewählten Vorauswahl passt */
export const matchesStockType = (stock: { type?: string }, filter: StockTypeFilterValue) => {
    if (filter === 'all') return true;
    const isEtf = stock.type === 'etf';
    return filter === 'etf' ? isEtf : !isEtf;
};

/** Aktien zuerst, dann ETFs, innerhalb davon A–Z */
export const sortStocksByTypeThenName = <T extends { type?: string; name?: string; symbol?: string }>(a: T, b: T) => {
    const aEtf = a.type === 'etf';
    const bEtf = b.type === 'etf';
    if (aEtf !== bEtf) return aEtf ? 1 : -1;
    return (a.name || a.symbol || '').trim().localeCompare((b.name || b.symbol || '').trim(), 'de', { sensitivity: 'base', numeric: true });
};

interface StockTypeFilterProps {
    value: StockTypeFilterValue;
    onChange: (value: StockTypeFilterValue) => void;
    counts?: { all: number; stock: number; etf: number };
    className?: string;
}

const OPTIONS: { id: StockTypeFilterValue; label: string }[] = [
    { id: 'all', label: 'Alle' },
    { id: 'stock', label: 'Aktien' },
    { id: 'etf', label: 'ETFs' }
];

export function StockTypeFilter({ value, onChange, counts, className }: StockTypeFilterProps) {
    return (
        <div className={cn("flex items-center gap-1.5 px-3 py-2 border-b border-border bg-card", className)}>
            <span className="text-xs font-semibold text-muted-foreground mr-1">Vorauswahl</span>
            {OPTIONS.map(opt => (
                <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange(opt.id)}
                    className={cn(
                        "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-none transition-colors cursor-pointer whitespace-nowrap",
                        value === opt.id
                            ? "bg-blue-600 text-white border-blue-500"
                            : "bg-white hover:bg-slate-50 border-slate-300 dark:bg-slate-900/80 dark:hover:bg-slate-800 dark:border-slate-600/75 text-foreground"
                    )}
                >
                    <span>{opt.label}</span>
                    {counts && (
                        <span className={cn("tabular-nums", value === opt.id ? "text-white/80" : "text-muted-foreground")}>
                            {counts[opt.id]}
                        </span>
                    )}
                </button>
            ))}
        </div>
    );
}
