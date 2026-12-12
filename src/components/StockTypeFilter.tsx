import { cn } from '../utils';
import { isPreciousMetalAsset, isSpotCryptoSymbol } from '../utils/market';

export type StockTypeFilterValue = 'all' | 'stock' | 'etf' | 'metal' | 'crypto';

/** true, wenn der Titel zur gewählten Vorauswahl passt */
export const matchesStockType = (
    stock: { type?: string; symbol?: string; name?: string; sector?: string },
    filter: StockTypeFilterValue
) => {
    if (filter === 'all') return true;
    const isMetal = isPreciousMetalAsset(stock);
    const isCrypto = !isMetal && isSpotCryptoSymbol(stock.symbol || '');
    if (filter === 'metal') return isMetal;
    if (filter === 'crypto') return isCrypto;
    const isEtf = stock.type === 'etf';
    if (filter === 'etf') return isEtf && !isMetal && !isCrypto;
    return !isEtf && !isMetal && !isCrypto;
};

/** Aktien zuerst, dann ETFs, dann Gold / Silber, dann Krypto, innerhalb davon A–Z */
export const sortStocksByTypeThenName = <T extends { type?: string; name?: string; symbol?: string; sector?: string }>(a: T, b: T) => {
    const rank = (item: T) => (
        isPreciousMetalAsset(item) ? 2 : isSpotCryptoSymbol(item.symbol || '') ? 3 : item.type === 'etf' ? 1 : 0
    );
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    return (a.name || a.symbol || '').trim().localeCompare((b.name || b.symbol || '').trim(), 'de', { sensitivity: 'base', numeric: true });
};

interface StockTypeFilterProps {
    value: StockTypeFilterValue;
    onChange: (value: StockTypeFilterValue) => void;
    counts?: { all: number; stock: number; etf: number; metal?: number; crypto?: number };
    className?: string;
}

const OPTIONS: { id: StockTypeFilterValue; label: string }[] = [
    { id: 'all', label: 'Alle' },
    { id: 'stock', label: 'Aktien' },
    { id: 'etf', label: 'ETFs' },
    { id: 'metal', label: 'Gold / Silber' },
    { id: 'crypto', label: 'Krypto' }
];

export function StockTypeFilter({ value, onChange, counts, className }: StockTypeFilterProps) {
    return (
        <div className={cn("flex items-center gap-1.5 px-3 py-2 border-b border-border bg-card flex-wrap", className)}>
            <span className="text-xs font-semibold text-muted-foreground mr-1">Vorauswahl</span>
            {OPTIONS.map(opt => {
                const countVal = counts
                    ? (opt.id === 'metal' ? (counts.metal ?? 0) : opt.id === 'crypto' ? (counts.crypto ?? 0) : counts[opt.id])
                    : undefined;
                return (
                    <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange(opt.id)}
                        className={cn(
                            "h-7 px-2.5 py-0 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 leading-normal transition-colors cursor-pointer whitespace-nowrap",
                            value === opt.id
                                ? (opt.id === 'metal'
                                    ? "bg-yellow-600 text-white border-yellow-500"
                                    : opt.id === 'crypto'
                                        ? "bg-amber-600 text-white border-amber-500"
                                        : "bg-blue-600 text-white border-blue-500")
                                : "bg-white hover:bg-slate-50 border-slate-300 dark:bg-slate-900/80 dark:hover:bg-slate-800 dark:border-slate-600/75 text-foreground"
                        )}
                    >
                        <span>{opt.label}</span>
                        {countVal !== undefined && (
                            <span className={cn("tabular-nums", value === opt.id ? "text-white/85" : "text-muted-foreground")}>
                                {countVal}
                            </span>
                        )}
                    </button>
                );
            })}
        </div>
    );
}
