import { useEffect, useRef } from 'react';

interface UseAutoRefreshOptions {
    onRefresh: () => void;
    intervalMs?: number; // Default: 5 minutes
    enabled?: boolean; // Default: true
    lastRefreshAt?: Date | null;
}

const MAX_STALE_MS = 60 * 60 * 1000; // Spätestens nach 60 Min immer automatisch aktualisieren (auch ausserhalb Börsenzeiten / 24/7 Krypto)

/**
 * Auto-refresh hook:
 * - During weekday trading hours (Mon-Fri 09:00-22:00): refreshes every `intervalMs` (default 5 min).
 * - Outside trading hours / weekends / on app resume: ALWAYS refreshes when data is older than 60 min (`MAX_STALE_MS`).
 */
export function useAutoRefresh({
    onRefresh,
    intervalMs = 5 * 60 * 1000, // 5 minutes
    enabled = true,
    lastRefreshAt = null
}: UseAutoRefreshOptions) {
    const intervalRef = useRef<number | null>(null);
    const onRefreshRef = useRef(onRefresh);
    const lastRefreshTimeRef = useRef<number>(lastRefreshAt ? lastRefreshAt.getTime() : 0);

    // Update ref when onRefresh changes
    useEffect(() => {
        onRefreshRef.current = onRefresh;
    }, [onRefresh]);

    // Sync internal timestamp accurately whenever lastRefreshAt changes (including older timestamps restored from Cloud Sync)
    useEffect(() => {
        if (lastRefreshAt) {
            lastRefreshTimeRef.current = lastRefreshAt.getTime();
        }
    }, [lastRefreshAt]);

    useEffect(() => {
        if (!enabled) return;

        const isTradingHours = () => {
            const now = new Date();
            const day = now.getDay();
            // Skip Saturday (6) & Sunday (0)
            if (day === 0 || day === 6) return false;
            const hours = now.getHours();
            // Trading hours: 09:00-22:00 (covers SIX, LSE, NYSE, NASDAQ)
            return hours >= 9 && hours < 22;
        };

        const checkAndRefresh = () => {
            if (document.hidden) return;
            const lastTs = lastRefreshTimeRef.current;
            if (!lastTs) return;
            const elapsed = Date.now() - lastTs;
            const threshold = isTradingHours() ? intervalMs : MAX_STALE_MS;
            if (elapsed >= threshold) {
                lastRefreshTimeRef.current = Date.now();
                onRefreshRef.current();
            }
        };

        const handleWake = () => {
            if (!document.hidden) {
                checkAndRefresh();
            }
        };

        // Kurz nach Start / Cloud-Sync prüfen, falls der letzte Refresh schon >= 60 Min (bzw. >= 5 Min zu Börsenzeiten) her ist
        const initialTimer = window.setTimeout(checkAndRefresh, 2500);

        // Check every 30s so background throttling or manual refreshes never cause drift
        intervalRef.current = window.setInterval(checkAndRefresh, 30 * 1000);

        // Listen for visibility & focus changes (iOS Safari PWA resume)
        document.addEventListener('visibilitychange', handleWake);
        window.addEventListener('focus', handleWake);

        // Cleanup
        return () => {
            window.clearTimeout(initialTimer);
            if (intervalRef.current) {
                clearInterval(intervalRef.current);
            }
            document.removeEventListener('visibilitychange', handleWake);
            window.removeEventListener('focus', handleWake);
        };
    }, [intervalMs, enabled]);
}
