// Exchange rates context for live currency conversion
import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { fetchStockQuote } from '../services/yahoo-finance';

interface ExchangeRates {
    [key: string]: number;
}

interface ExchangeRateContextType {
    rates: ExchangeRates;
    lastUpdated: Date | null;
    isLoading: boolean;
    refreshRates: () => Promise<void>;
}

const ExchangeRateContext = createContext<ExchangeRateContextType | undefined>(undefined);

// Broad daily base for all currencies + fallback
const API_URL = 'https://open.er-api.com/v6/latest/CHF';
// Core currencies overlaid with live intraday Yahoo Finance quotes (e.g. USDCHF=X -> 1 USD in CHF)
const YAHOO_FX_CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK', 'JPY'] as const;

export function ExchangeRateProvider({ children }: { children: ReactNode }) {
    const [rates, setRates] = useState<ExchangeRates>({
        CHF: 1.0,
        USD: 1.12,  // 1 CHF = ~1.12 USD (from=CHF format)
        EUR: 1.06,  // 1 CHF = ~1.06 EUR
        GBP: 0.90,  // 1 CHF = ~0.90 GBP
    });
    const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const isMountedRef = useRef(true);

    const fetchRates = useCallback(async () => {
        const fetchLiveYahooFx = async (baseRates: ExchangeRates): Promise<ExchangeRates> => {
            const nextRates: ExchangeRates = { ...baseRates, CHF: 1.0 };
            const results = await Promise.allSettled(
                YAHOO_FX_CURRENCIES.map(async (code) => {
                    const quote = await fetchStockQuote(`${code}CHF=X`);
                    return { code, quote };
                })
            );

            for (const res of results) {
                if (res.status !== 'fulfilled') continue;
                const { code, quote } = res.value;
                const chfPerUnit = quote && !quote.error ? quote.price : undefined;
                if (typeof chfPerUnit !== 'number' || !Number.isFinite(chfPerUnit) || chfPerUnit <= 0) continue;

                // Convert "1 Foreign = Y CHF" into "1 CHF = (1 / Y) Foreign"
                const invertedRate = 1 / chfPerUnit;
                const refRate = baseRates[code];
                // Sanity check: ignore corrupt quotes deviating > 25 % from base rate
                if (refRate && refRate > 0) {
                    const ratio = invertedRate / refRate;
                    if (ratio < 0.75 || ratio > 1.25) continue;
                }
                nextRates[code] = invertedRate;
            }

            if (nextRates.GBP) {
                nextRates.GBp = nextRates.GBP;
            }
            return nextRates;
        };

        let baseRates: ExchangeRates = { CHF: 1.0 };
        try {
            const response = await fetch(API_URL);
            const data = await response.json();
            if (data?.rates) {
                baseRates = {
                    CHF: 1.0,
                    ...data.rates,
                };
            }
        } catch (error) {
            console.error('Failed to fetch base exchange rates:', error);
        }

        try {
            const merged = await fetchLiveYahooFx(baseRates);
            if (!isMountedRef.current) return;
            setRates((prev) => ({
                ...prev,
                ...merged,
                CHF: 1.0,
            }));
            setLastUpdated(new Date());
            setIsLoading(false);
        } catch (error) {
            console.error('Failed to fetch live Yahoo FX rates:', error);
            if (!isMountedRef.current) return;
            if (Object.keys(baseRates).length > 1) {
                setRates((prev) => ({ ...prev, ...baseRates, CHF: 1.0 }));
                setLastUpdated(new Date());
            }
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        isMountedRef.current = true;
        fetchRates();

        // Refresh live FX rates every 15 minutes
        const interval = setInterval(fetchRates, 15 * 60 * 1000);

        return () => {
            isMountedRef.current = false;
            clearInterval(interval);
        };
    }, [fetchRates]);

    return (
        <ExchangeRateContext.Provider value={{ rates, lastUpdated, isLoading, refreshRates: fetchRates }}>
            {children}
        </ExchangeRateContext.Provider>
    );
}

export function useExchangeRates() {
    const context = useContext(ExchangeRateContext);
    if (!context) {
        throw new Error('useExchangeRates must be used within ExchangeRateProvider');
    }
    return context;
}
