import { useState, useEffect, useRef, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Info, GripHorizontal } from 'lucide-react';

export interface InfoHelpItem {
    id?: string;
    term: string;
    text: string | ReactNode;
}

function renderInlineCode(text: string, keyPrefix: string) {
    const codeParts = text.split(/(`[^`]+`)/g);
    if (codeParts.length === 1) return text;
    return codeParts.map((cp, cIdx) => {
        if (cp.startsWith('`') && cp.endsWith('`') && cp.length > 2) {
            return (
                <code
                    key={`${keyPrefix}-c-${cIdx}`}
                    className={`px-1.5 py-0.5 rounded bg-muted/90 border border-slate-300 dark:border-slate-700/80 font-mono text-xs font-semibold text-foreground dark:text-slate-100 ${cp.length <= 32 ? 'whitespace-nowrap' : 'break-words'}`}
                >
                    {cp.slice(1, -1)}
                </code>
            );
        }
        return cp;
    });
}

function renderFormattedHelpText(rawText: string) {
    if (!rawText) return null;
    const parts = rawText.split(/(\*\*.*?\*\*)/g);
    return parts.map((part, idx) => {
        if (part.startsWith('**') && part.endsWith('**')) {
            return (
                <span key={idx} className="font-bold text-foreground dark:text-white">
                    {renderInlineCode(part.slice(2, -2), `b-${idx}`)}
                </span>
            );
        }

        // Also check if non-bold text contains "• Vorteil 1 ...:" patterns
        const vorteilParts = part.split(/((?:^|\n)\s*•?\s*Vorteil\s*\d+[^:\n]*:?)/gi);
        if (vorteilParts.length > 1) {
            return vorteilParts.map((vp, vIdx) => {
                if (/^\s*•?\s*Vorteil\s*\d+/i.test(vp.trim())) {
                    return (
                        <span key={vIdx} className="font-bold text-foreground dark:text-white">
                            {renderInlineCode(vp, `v-${idx}-${vIdx}`)}
                        </span>
                    );
                }
                return renderInlineCode(vp, `t-${idx}-${vIdx}`);
            });
        }

        return renderInlineCode(part, `p-${idx}`);
    });
}

interface InfoHelpProps {
    /** Titel im Erklärungsfenster, z. B. "Kursverlauf" */
    title: string;
    /** Begriffe mit Erklärung */
    items: InfoHelpItem[];
    /** Optionaler hervorgehobener Kopfbereich ganz oben (z. B. Kurzformel; kann Funktion mit scrollToItem sein) */
    header?: ReactNode | ((scrollToItem: (id: string) => void) => ReactNode);
    /** Optionaler Zusatzbereich am Ende (z. B. Hinweise) */
    footer?: ReactNode;
    /** Optionaler benutzerdefinierter Trigger-Button (z. B. Badge oder Icon) */
    trigger?: ReactNode;
    /** Optionale Klassen für den Button */
    buttonClassName?: string;
    /** Kompakte Breite (~660 px) ohne Schmal/Breit-Umschalter für kurze Erklärungen */
    compact?: boolean;
}

/**
 * Kleines Info-Symbol (ⓘ), das ein Erklärungsfenster öffnet.
 * Die Klicks werden gestoppt, damit umliegende klickbare Kacheln nicht ausgelöst werden.
 */
export function InfoHelp({ title, items, header, footer, trigger, buttonClassName, compact = false }: InfoHelpProps) {
    const [open, setOpen] = useState(false);
    const [highlightedId, setHighlightedId] = useState<string | null>(null);
    const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [hasMoved, setHasMoved] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    const [isCompactWidth, setIsCompactWidth] = useState(false);
    const modalRef = useRef<HTMLDivElement | null>(null);
    const dialogRef = useRef<HTMLDivElement | null>(null);
    const highlightTimerRef = useRef<number | null>(null);

    const scrollToItem = (id: string) => {
        const container = modalRef.current;
        if (!container) return;
        const target = container.querySelector<HTMLElement>(`[data-help-id="${id}"]`);
        if (!target) return;
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setHighlightedId(id);
        if (highlightTimerRef.current) {
            window.clearTimeout(highlightTimerRef.current);
        }
        highlightTimerRef.current = window.setTimeout(() => {
            setHighlightedId((prev) => (prev === id ? null : prev));
        }, 2200);
    };

    useEffect(() => {
        return () => {
            if (highlightTimerRef.current) {
                window.clearTimeout(highlightTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (!open) {
            setHighlightedId(null);
            setOffset({ x: 0, y: 0 });
            setHasMoved(false);
            setIsDragging(false);
            setIsCompactWidth(false);
            return;
        }
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                setOpen(false);
            }
        };
        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [open]);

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
        const dialogW = rect?.width || 640;
        const dialogH = rect?.height || 420;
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

    const scrollToTop = () => {
        modalRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const resolvedHeader = typeof header === 'function' ? header(scrollToItem) : header;
    const hasJumpNav = typeof header === 'function';

    return (
        <>
            <button
                type="button"
                onClick={(ev) => { ev.stopPropagation(); setOpen(true); }}
                className={buttonClassName || "p-0.5 rounded-full text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors shrink-0"}
                title={`Erklärung: ${title}`}
                aria-label={`Erklärung: ${title}`}
            >
                {trigger || <Info className="size-4 md:size-[18px]" />}
            </button>
            {open && createPortal(
                <div
                    className={
                        hasMoved
                            ? "fixed inset-0 z-[100000] flex items-center justify-center bg-transparent pointer-events-none p-2 sm:p-3 transition-colors"
                            : "fixed inset-0 z-[100000] flex items-center justify-center bg-black/60 p-2 sm:p-3 transition-colors"
                    }
                    onClick={hasMoved ? undefined : (ev) => { ev.stopPropagation(); setOpen(false); }}
                >
                    <div
                        ref={dialogRef}
                        style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
                        className={`pointer-events-auto bg-card text-foreground border border-slate-300 dark:border-slate-700/80 rounded-xl shadow-2xl w-full max-w-[calc(100vw-1rem)] ${
                            isCompactWidth
                                ? 'sm:max-w-md'
                                : (compact ? 'sm:max-w-[660px]' : 'sm:max-w-2xl md:max-w-3xl lg:max-w-4xl')
                        } max-h-[94dvh] flex flex-col overflow-hidden cursor-default break-words ${
                            hasMoved ? 'ring-1 ring-slate-400/40 dark:ring-slate-600/60' : ''
                        }`}
                        onClick={(ev) => ev.stopPropagation()}
                    >
                        <div
                            onPointerDown={handleHeaderPointerDown}
                            onDoubleClick={handleResetPosition}
                            title="Kopfzeile mit Maus ziehen zum Verschieben · Doppelklick zentriert"
                            className={`flex items-center justify-between gap-2.5 px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-700/70 shrink-0 bg-card select-none touch-none ${
                                isDragging ? 'cursor-grabbing' : 'cursor-grab'
                            }`}
                        >
                            <h4 className="font-bold text-base sm:text-lg flex items-center gap-2 leading-snug min-w-0 break-words">
                                <GripHorizontal className="size-4 text-muted-foreground/70 shrink-0 hidden sm:block" />
                                <Info className="size-5 text-blue-500 shrink-0" />
                                <span className="min-w-0 break-words">Erklärung: {title}</span>
                            </h4>
                            <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setIsCompactWidth((prev) => !prev)}
                                    className="hidden sm:inline-flex h-7 px-2.5 py-0 items-center justify-center leading-normal rounded-lg border border-slate-300 dark:border-slate-700/80 text-xs font-semibold bg-slate-100 hover:bg-slate-200/80 dark:bg-muted dark:hover:bg-muted/70 text-foreground shrink-0 cursor-pointer transition-colors whitespace-nowrap"
                                    title={isCompactWidth ? 'Auf volle Breite umschalten' : 'Schmaler stellen, um den Chart daneben frei zu sehen'}
                                >
                                    {isCompactWidth ? 'Breit' : 'Schmal'}
                                </button>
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
                                <button
                                    type="button"
                                    onClick={() => setOpen(false)}
                                    className="h-7 px-3 py-0 inline-flex items-center justify-center leading-normal rounded-lg border border-slate-300 dark:border-slate-700/80 text-xs font-semibold bg-slate-100 hover:bg-slate-200/80 dark:bg-muted dark:hover:bg-muted/70 text-foreground shrink-0 cursor-pointer transition-colors whitespace-nowrap"
                                >
                                    Schliessen
                                </button>
                            </div>
                        </div>
                        <div
                            ref={modalRef}
                            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 sm:px-5 py-3.5"
                        >
                        {resolvedHeader && <div className="mb-3.5 min-w-0 break-words">{resolvedHeader}</div>}
                        <dl className="space-y-3.5 text-sm min-w-0">
                            {items.map((it) => {
                                const isHighlighted = Boolean(it.id && highlightedId === it.id);
                                return (
                                    <div
                                        key={it.term}
                                        data-help-id={it.id}
                                        className={
                                            isHighlighted
                                                ? "scroll-mt-3 pt-3 first:pt-2 border-t first:border-t-0 border-slate-200 dark:border-slate-700/70 rounded-xl bg-sky-500/15 ring-1 ring-sky-500/50 px-3 pb-3 -mx-2 sm:-mx-3 transition-all duration-300"
                                                : "scroll-mt-3 pt-3 first:pt-0 border-t first:border-t-0 border-slate-200 dark:border-slate-700/70 transition-all duration-300"
                                        }
                                    >
                                        <dt className="font-bold text-foreground mb-2 flex items-center justify-between gap-2 min-w-0">
                                            <span className="min-w-0 break-words">{it.term}</span>
                                            {hasJumpNav && it.id && (
                                                <button
                                                    type="button"
                                                    onClick={scrollToTop}
                                                    className="text-xs font-semibold text-sky-600/80 dark:text-sky-400/80 hover:text-sky-500 shrink-0 cursor-pointer"
                                                    title="Zurück zur Übersicht oben"
                                                >
                                                    ↑ Oben
                                                </button>
                                            )}
                                        </dt>
                                        <dd className="text-muted-foreground leading-relaxed whitespace-pre-line break-words [overflow-wrap:anywhere]">
                                            {typeof it.text === 'string' ? renderFormattedHelpText(it.text) : it.text}
                                        </dd>
                                    </div>
                                );
                            })}
                        </dl>
                        {footer && <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-700/70 text-sm text-muted-foreground break-words [overflow-wrap:anywhere]">{footer}</div>}
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </>
    );
}
