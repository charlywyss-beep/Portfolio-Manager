import { useState, useRef, useEffect, useMemo } from 'react';
import { ChevronDown, X, Check } from 'lucide-react';
import { cn } from '../utils';
import { findBrokerFeePreset } from '../utils/brokerFees';

interface BrokerComboboxProps {
    id?: string;
    value: string;
    options: string[];
    onChange: (value: string) => void;
    placeholder?: string;
    showTariffHint?: boolean;
    dropdownAlign?: 'left' | 'right';
    dropdownClassName?: string;
    className?: string;
    inputClassName?: string;
}

/**
 * Searchable, alphabetically sorted Broker / Bank combobox with Dark & Light mode styling.
 * Shows each recognized broker's automatic tariff right-aligned when showTariffHint is enabled,
 * while still allowing any custom broker name to be typed freely.
 */
export function BrokerCombobox({
    id,
    value,
    options,
    onChange,
    placeholder = 'Bank oder Broker wählen...',
    showTariffHint = true,
    dropdownAlign = 'right',
    dropdownClassName,
    className,
    inputClassName
}: BrokerComboboxProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [openUpward, setOpenUpward] = useState(false);
    const [isTypingFilter, setIsTypingFilter] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    const updateDropdownDirection = () => {
        if (!containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        setOpenUpward(spaceBelow < 260 && spaceAbove > spaceBelow);
    };

    useEffect(() => {
        if (!isOpen) return;
        const handleClickOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setIsOpen(false);
                setIsTypingFilter(false);
            }
        };
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setIsOpen(false);
                setIsTypingFilter(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isOpen]);

    const filteredOptions = useMemo(() => {
        // When user opens dropdown via click/chevron without typing, show the complete A-Z list
        const query = isTypingFilter ? value.trim().toLowerCase() : '';
        if (!query) return options;
        return options.filter(opt => {
            if (opt.toLowerCase().includes(query)) return true;
            const preset = findBrokerFeePreset(opt);
            return preset ? preset.aliases.some(a => a.includes(query)) : false;
        });
    }, [options, value, isTypingFilter]);

    const handleOpen = () => {
        updateDropdownDirection();
        setIsOpen(true);
    };

    const handleSelect = (selected: string) => {
        onChange(selected);
        setIsOpen(false);
        setIsTypingFilter(false);
    };

    return (
        <div ref={containerRef} className={cn('relative', className)}>
            <input
                ref={inputRef}
                id={id}
                type="text"
                autoComplete="off"
                value={value}
                onFocus={handleOpen}
                onClick={handleOpen}
                onChange={(e) => {
                    onChange(e.target.value);
                    setIsTypingFilter(true);
                    if (!isOpen) {
                        updateDropdownDirection();
                        setIsOpen(true);
                    }
                }}
                placeholder={placeholder}
                className={cn(
                    'w-full h-8 px-2.5 pr-12 text-xs rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900/90 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary transition-colors',
                    inputClassName
                )}
            />
            <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                {value && (
                    <button
                        type="button"
                        onClick={() => {
                            onChange('');
                            setIsTypingFilter(false);
                            inputRef.current?.focus();
                        }}
                        className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors cursor-pointer"
                        title="Broker leeren"
                    >
                        <X className="size-3.5" />
                    </button>
                )}
                <button
                    type="button"
                    onClick={() => {
                        if (isOpen) {
                            setIsOpen(false);
                            setIsTypingFilter(false);
                        } else {
                            setIsTypingFilter(false);
                            handleOpen();
                            inputRef.current?.focus();
                        }
                    }}
                    className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors cursor-pointer"
                    title="Broker-Liste öffnen"
                >
                    <ChevronDown className={cn('size-3.5 transition-transform', isOpen && 'rotate-180')} />
                </button>
            </div>

            {isOpen && (
                <div
                    className={cn(
                        'absolute z-50 min-w-full sm:min-w-[330px] rounded-xl border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 shadow-xl overflow-hidden',
                        dropdownAlign === 'right' ? 'right-0' : 'left-0',
                        openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
                        dropdownClassName
                    )}
                >
                    <div className="max-h-64 overflow-y-auto py-1 dark:[color-scheme:dark]">
                        {filteredOptions.length === 0 ? (
                            <div className="px-3 py-2 text-xs text-muted-foreground">
                                Eigener Broker: <span className="font-semibold text-foreground">{value}</span>
                            </div>
                        ) : (
                            filteredOptions.map((opt) => {
                                const preset = showTariffHint ? findBrokerFeePreset(opt) : null;
                                const isSelected = value.trim().toLowerCase() === opt.trim().toLowerCase();
                                return (
                                    <button
                                        key={opt}
                                        type="button"
                                        onMouseDown={(e) => {
                                            e.preventDefault();
                                            handleSelect(opt);
                                        }}
                                        className={cn(
                                            'w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer',
                                            isSelected
                                                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                                                : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                                        )}
                                    >
                                        <span className="flex items-center gap-1.5 min-w-0">
                                            <Check className={cn('size-3.5 shrink-0', isSelected ? 'opacity-100 text-blue-600 dark:text-blue-400' : 'opacity-0')} />
                                            <span className="truncate">{opt}</span>
                                        </span>
                                        {preset && (
                                            <span className={cn(
                                                'text-xs font-mono tabular-nums whitespace-nowrap shrink-0',
                                                isSelected
                                                    ? 'text-blue-600 dark:text-blue-300'
                                                    : 'text-slate-500 dark:text-slate-400'
                                            )}>
                                                {preset.shortLabel}
                                            </span>
                                        )}
                                    </button>
                                );
                            })
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
