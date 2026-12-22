import { ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { cn } from '../utils';

interface LandscapeBackButtonProps {
    onClick?: () => void;
    className?: string;
    title?: string;
}

/**
 * Einheitlicher Zurück-Button (nur Pfeil) für den Seiten-Header.
 */
export function LandscapeBackButton({ onClick, className, title = 'Zurück' }: LandscapeBackButtonProps = {}) {
    const navigate = useNavigate();

    return (
        <button
            type="button"
            onClick={onClick || (() => (window.history.length > 1 ? navigate(-1) : navigate('/')))}
            className={cn(
                "flex items-center justify-center size-[38px] sm:size-12 rounded-xl border border-foreground/40 hover:border-foreground/75 bg-card text-foreground hover:bg-accent transition-all shadow-sm shrink-0 active:scale-95 group cursor-pointer",
                className
            )}
            title={title}
            aria-label={title}
        >
            <ArrowLeft className="size-5 sm:size-6 transition-transform group-hover:-translate-x-0.5" />
        </button>
    );
}
