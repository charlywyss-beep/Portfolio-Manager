import type { Currency, StockPriceAlert } from '../types';

export const MARKET_PRICE_ALERTS_STORAGE_KEY = 'portfolio_market_price_alerts';
export const MARKET_PRICE_ALERTS_EVENT = 'portfolio-market-price-alerts-changed';

export interface MarketAlertAsset {
    id: string; // e.g. 'market:BTC-CHF'
    symbol: string; // e.g. 'BTC-CHF'
    quoteSymbol: string; // Yahoo quote symbol (e.g. 'BTC-USD')
    name: string;
    currency: Currency;
    convertUsdToChf?: boolean;
    subtitle: string;
    sector: string;
}

export const MARKET_ALERT_ASSETS: MarketAlertAsset[] = [
    {
        id: 'market:BTC-CHF',
        symbol: 'BTC-CHF',
        quoteSymbol: 'BTC-USD',
        name: 'Bitcoin (CHF)',
        currency: 'CHF',
        convertUsdToChf: true,
        subtitle: 'Krypto · Spot CHF',
        sector: 'Krypto'
    },
    {
        id: 'market:BTC-USD',
        symbol: 'BTC-USD',
        quoteSymbol: 'BTC-USD',
        name: 'Bitcoin (USD)',
        currency: 'USD',
        subtitle: 'Krypto · Spot USD',
        sector: 'Krypto'
    },
    {
        id: 'market:ETH-CHF',
        symbol: 'ETH-CHF',
        quoteSymbol: 'ETH-USD',
        name: 'Ethereum (CHF)',
        currency: 'CHF',
        convertUsdToChf: true,
        subtitle: 'Krypto · Spot CHF',
        sector: 'Krypto'
    },
    {
        id: 'market:ETH-USD',
        symbol: 'ETH-USD',
        quoteSymbol: 'ETH-USD',
        name: 'Ethereum (USD)',
        currency: 'USD',
        subtitle: 'Krypto · Spot USD',
        sector: 'Krypto'
    },
    {
        id: 'market:SOL-USD',
        symbol: 'SOL-USD',
        quoteSymbol: 'SOL-USD',
        name: 'Solana (USD)',
        currency: 'USD',
        subtitle: 'Krypto · Spot USD',
        sector: 'Krypto'
    },
    {
        id: 'market:GC=F',
        symbol: 'GC=F',
        quoteSymbol: 'GC=F',
        name: 'Goldpreis (Spot)',
        currency: 'USD',
        subtitle: 'Edelmetall · Spot USD',
        sector: 'Edelmetalle'
    },
    {
        id: 'market:SI=F',
        symbol: 'SI=F',
        quoteSymbol: 'SI=F',
        name: 'Silberpreis (Spot)',
        currency: 'USD',
        subtitle: 'Edelmetall · Spot USD',
        sector: 'Edelmetalle'
    }
];

export function normalizeAlertSymbol(symbol: string): string {
    return (symbol || '').trim().toUpperCase();
}

export function loadMarketPriceAlerts(): Record<string, StockPriceAlert[]> {
    try {
        const raw = localStorage.getItem(MARKET_PRICE_ALERTS_STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return {};
        const clean: Record<string, StockPriceAlert[]> = {};
        for (const [key, val] of Object.entries(parsed)) {
            if (Array.isArray(val) && val.length > 0) {
                clean[normalizeAlertSymbol(key)] = val as StockPriceAlert[];
            }
        }
        return clean;
    } catch {
        return {};
    }
}

export function saveMarketPriceAlerts(map: Record<string, StockPriceAlert[]>): void {
    try {
        const clean: Record<string, StockPriceAlert[]> = {};
        for (const [key, val] of Object.entries(map)) {
            if (Array.isArray(val) && val.length > 0) {
                clean[normalizeAlertSymbol(key)] = val;
            }
        }
        localStorage.setItem(MARKET_PRICE_ALERTS_STORAGE_KEY, JSON.stringify(clean));
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event(MARKET_PRICE_ALERTS_EVENT));
        }
    } catch (err) {
        console.error('[marketPriceAlerts] Failed to persist market alerts:', err);
    }
}

export function getMarketPriceAlertsForSymbol(symbol: string): StockPriceAlert[] {
    const key = normalizeAlertSymbol(symbol);
    if (!key) return [];
    const all = loadMarketPriceAlerts();
    return all[key] || [];
}

export function addMarketPriceAlert(symbol: string, alert: StockPriceAlert): StockPriceAlert[] {
    const key = normalizeAlertSymbol(symbol);
    if (!key) return [];
    const all = loadMarketPriceAlerts();
    const nextList = [...(all[key] || []), alert];
    all[key] = nextList;
    saveMarketPriceAlerts(all);
    return nextList;
}

export function deleteMarketPriceAlert(symbol: string, alertId: string): StockPriceAlert[] {
    const key = normalizeAlertSymbol(symbol);
    if (!key) return [];
    const all = loadMarketPriceAlerts();
    const nextList = (all[key] || []).filter(a => a.id !== alertId);
    if (nextList.length > 0) {
        all[key] = nextList;
    } else {
        delete all[key];
    }
    saveMarketPriceAlerts(all);
    return nextList;
}

export function updateMarketPriceAlert(symbol: string, alertId: string, patch: Partial<Pick<StockPriceAlert, 'targetPrice' | 'direction' | 'note'>>): StockPriceAlert[] {
    const key = normalizeAlertSymbol(symbol);
    if (!key) return [];
    const all = loadMarketPriceAlerts();
    const nextList = (all[key] || []).map(a => {
        if (a.id !== alertId) return a;
        const updated: StockPriceAlert = { ...a, ...patch };
        if (patch.note !== undefined && !patch.note.trim()) {
            delete updated.note;
        }
        return updated;
    });
    if (nextList.length > 0) {
        all[key] = nextList;
    }
    saveMarketPriceAlerts(all);
    return nextList;
}

/**
 * Liest zwischengespeicherte Live-Kurse aus der Marktübersicht, damit Krypto/Gold/Silber
 * im Kursalarm-Picker sofort Preise anzeigen (noch bevor der frische Yahoo-Abruf zurückkommt).
 */
export function loadCachedMarketOverviewQuotes(): Record<string, number> {
    try {
        const raw = localStorage.getItem('portfolio_market_overview_quotes');
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return {};
        const prices: Record<string, number> = {};
        for (const [sym, q] of Object.entries(parsed)) {
            const p = (q as { price?: number } | null)?.price;
            if (typeof p === 'number' && Number.isFinite(p) && p > 0) {
                prices[normalizeAlertSymbol(sym)] = p;
            }
        }
        return prices;
    } catch {
        return {};
    }
}
