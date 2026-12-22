import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import type { Position, Stock } from '../types';
import { MOCK_POSITIONS, MOCK_STOCKS } from '../data/mockData';
import { fetchStockQuotes, fetchStockPricePrecise, fetchStockHistory, fetchSmartDividendSchedule } from '../services/yahoo-finance';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { estimateMarketState, isSpotCryptoSymbol } from '../utils/market';
import { processMonthlyContributions } from '../utils/vorsorge';
import { translateSector } from '../utils/sectorTranslation';
import { resolveStockCountry, resolveStockSector, normalizeCountry, enrichStockMetadata } from '../utils/stockMetadata';
import { isEtfAsset, sanitizeTechnicalLevels } from '../utils/fairValue';

interface PortfolioContextType {
    positions: Position[];
    stocks: Stock[];
    fixedDeposits: import('../types').FixedDeposit[];
    addPosition: (position: Omit<Position, 'id'>) => void;
    deletePosition: (id: string) => void;
    updatePosition: (id: string, updates: Partial<Position>) => void;
    addStock: (stock: Omit<Stock, 'id'>) => string;
    updateStock: (id: string, updates: Partial<Stock>) => void;
    updateStockPrice: (stockId: string, newPrice: number, newPreviousClose?: number, lastQuoteDate?: string, force?: boolean) => void;
    updateStockDividendYield: (stockId: string, dividendYield: number) => void;
    updateStockDividend: (stockId: string, dividendData: Partial<Pick<Stock, 'dividendYield' | 'dividendAmount' | 'dividendCurrency' | 'dividendExDate' | 'dividendPayDate' | 'dividendDates' | 'dividendFrequency' | 'withholdingTaxRate'>>) => void;
    addFixedDeposit: (deposit: Omit<import('../types').FixedDeposit, 'id'>) => void;
    deleteFixedDeposit: (id: string) => void;
    updateFixedDeposit: (id: string, updates: Partial<import('../types').FixedDeposit>) => void;
    history: import('../types').PortfolioHistoryEntry[];
    addHistoryEntry: (entry: Omit<import('../types').PortfolioHistoryEntry, 'id'>) => void;
    deleteHistoryEntry: (id: string) => void;
    updateHistoryEntry: (id: string, updates: Partial<import('../types').PortfolioHistoryEntry>) => void;
    importData: (data: { positions?: Position[], stocks?: Stock[], fixedDeposits?: any[], history?: any[], watchlists?: import('../types').Watchlist[], watchlist?: string[], mortgageData?: import('../types').MortgageData, simulatorState?: any, marketOverviewItems?: any, marketOverviewQuotes?: any, [key: string]: any }) => boolean;
    exportCurrentData: () => any;
    watchlists: import('../types').Watchlist[];
    addToWatchlist: (stockId: string, watchlistId?: string) => void;
    removeFromWatchlist: (stockId: string, watchlistId: string) => void;
    createWatchlist: (name: string) => void;
    deleteWatchlist: (id: string) => void;
    renameWatchlist: (id: string, name: string) => void;
    updateWatchlistQuickLink: (id: string, quickLink: string) => void;
    addQuickLink: (stockId: string, url: string, label?: string) => void;
    removeQuickLink: (stockId: string, linkId: string) => void;
    addFairValueQuickLink: (stockId: string, url: string, label?: string) => void;
    removeFairValueQuickLink: (stockId: string, linkId: string) => void;


    // Simulator Persistence
    simulations: import('../types').SavedSimulation[];
    addSimulation: (sim: Omit<import('../types').SavedSimulation, 'id' | 'createdAt'>) => string;
    deleteSimulation: (id: string) => void;
    clearSimulations: () => void;

    // Auftragsbuch (Order Book)
    orderBook: import('../types').OrderBookEntry[];
    addOrderBookEntry: (entry: Omit<import('../types').OrderBookEntry, 'id' | 'createdAt' | 'status'>) => string;
    updateOrderBookEntry: (id: string, updates: Partial<import('../types').OrderBookEntry>) => void;
    deleteOrderBookEntry: (id: string) => void;
    clearOrderBook: () => void;
    executeOrderBookEntry: (id: string, params?: import('../types').ExecuteOrderParams) => boolean;

    simulatorState: {
        shares: number;
        price: number;
        buyPrice?: number;
        sellPrice?: number;
        dividend: number;
        selectedStockId: string;
        simName: string;
        simSymbol: string;
        simIsin: string;
        simCurrency: string;
        simType: 'stock' | 'etf' | 'metal' | 'crypto';
        simSector: string;
        simValor: string;
        simBroker?: string;
        simFrequency?: 'annually' | 'semi-annually' | 'quarterly' | 'monthly';
        simDistributionPolicy?: 'distributing' | 'accumulating';
        mode: 'buy' | 'sell';
        fees: {
            courtagePercent: number;
            courtageMin: number;
            stampDutyPercent: number;
            exchangeFee: number;
            showAdvanced: boolean;
            fxMarkupPercent?: number; // New FX Margin
            feeCurrency: 'CHF' | 'NATIVE'; // New: Fee Currency Toggle
        }
    };
    updateSimulatorState: (newState: Partial<PortfolioContextType['simulatorState']>) => void;
    finnhubApiKey: string;
    setFinnhubApiKey: (key: string) => void;

    // Mortgage Persistence
    mortgageData: import('../types').MortgageData;
    updateMortgageData: (data: Partial<import('../types').MortgageData>) => void;
    // Global Refresh
    lastGlobalRefresh: Date | null;
    refreshTick: number; // Synchronized timer tick
    isGlobalRefreshing: boolean;
    refreshAllPrices: (force?: boolean, skipThrottleUpdate?: boolean) => Promise<void>;
}

const defaultSimulatorState: PortfolioContextType['simulatorState'] = {
    shares: 1,
    price: 90.50,
    buyPrice: 90.50,
    sellPrice: 90.50,
    dividend: 3.05,
    selectedStockId: '',
    simName: '',
    simSymbol: '',
    simIsin: '',
    simCurrency: 'CHF',
    simType: 'stock',
    simSector: '',
    simValor: '',
    simBroker: '',
    simFrequency: 'annually' as const,
    simDistributionPolicy: 'distributing' as 'distributing' | 'accumulating' | undefined,
    mode: 'buy',
    fees: {
        courtagePercent: 0.5,
        courtageMin: 40,
        stampDutyPercent: 0.075,
        exchangeFee: 2.00,
        showAdvanced: true,
        fxMarkupPercent: 1.5,
        feeCurrency: 'CHF'
    }
};

const PortfolioContext = createContext<PortfolioContextType | undefined>(undefined);

// Helper to safely parse JSON from localStorage
const safeJSONParse = <T,>(key: string, defaultValue: T): T => {
    try {
        const stored = localStorage.getItem(key);
        if (!stored || stored === 'undefined' || stored === 'null') return defaultValue;
        const parsed = JSON.parse(stored);
        return parsed ?? defaultValue;
    } catch (e) {
        console.error(`Failed to parse ${key}`, e);
        return defaultValue;
    }
};

// Helper to load simulator default
const getInitialSimulatorState = (): PortfolioContextType['simulatorState'] => {
    const parsed = safeJSONParse('portfolio_simulator_state', null as any);
    if (parsed) {
        // Merge with default to ensure new fields (like fees) exist
        return {
            ...defaultSimulatorState,
            ...parsed,
            fees: { ...defaultSimulatorState.fees, ...parsed.fees }
        };
    }
    return defaultSimulatorState;
};

// Self-heal legacy 100x-inflated dividendYield (e.g. MU 0.09% wrongly multiplied to 9.00% by old < 0.1 heuristic)
const healCorruptedDividendYield = (s: Stock): Stock => {
    if (!s.dividendYield || s.dividendYield <= 0 || !s.dividendAmount || s.dividendAmount <= 0 || !s.currentPrice || s.currentPrice <= 0) {
        return s;
    }
    if (s.dividendFrequency === 'none') return s;
    if (s.dividendCurrency && s.dividendCurrency !== s.currency) return s;
    const freqFactor = s.dividendFrequency === 'monthly' ? 12
        : s.dividendFrequency === 'quarterly' ? 4
        : s.dividendFrequency === 'semi-annually' ? 2
        : 1;
    const mathYield = ((s.dividendAmount * freqFactor) / s.currentPrice) * 100;
    if (mathYield > 0 && mathYield < 0.5) {
        const ratio = s.dividendYield / mathYield;
        if (ratio > 60 && ratio < 140) {
            return { ...s, dividendYield: parseFloat(mathYield.toFixed(2)) };
        }
    }
    return s;
};

export function PortfolioProvider({ children }: { children: ReactNode }) {
    const [positions, setPositions] = useState<Position[]>(() =>
        safeJSONParse('portfolio_positions', MOCK_POSITIONS)
    );

    const [stocks, setStocks] = useState<Stock[]>(() => {
        const loaded = safeJSONParse('portfolio_stocks', MOCK_STOCKS);
        // Data Sanitation: Auto-enrich country and sector, remove 'Simuliert', ensure Swiss (.SW) stocks default to CHF, heal 100x-corrupted low yields, and align duplicate same-symbol limits
        if (loaded && Array.isArray(loaded)) {
            const cleaned = loaded.map((s: Stock) => healCorruptedDividendYield(enrichStockMetadata(s)));
            const bestSellBySymCur = new Map<string, { sellLimit: number; sellLimitType?: Stock['sellLimitType'] }>();
            cleaned.forEach((s: Stock) => {
                if (!s.symbol || !s.sellLimit || s.sellLimit <= 0) return;
                const key = `${s.symbol.trim().toUpperCase()}::${(s.currency || '').toUpperCase()}`;
                if (!bestSellBySymCur.has(key)) {
                    bestSellBySymCur.set(key, {
                        sellLimit: s.sellLimit,
                        sellLimitType: s.sellLimitType || s.fairValueParams?.sellLimitType
                    });
                }
            });
            return cleaned.map((s: Stock) => {
                if (s.sellLimit && s.sellLimit > 0) return s;
                if (!s.symbol) return s;
                const key = `${s.symbol.trim().toUpperCase()}::${(s.currency || '').toUpperCase()}`;
                const donor = bestSellBySymCur.get(key);
                if (!donor) return s;
                return {
                    ...s,
                    sellLimit: donor.sellLimit,
                    sellLimitType: donor.sellLimitType
                };
            });
        }
        return loaded;
    });

    const [fixedDeposits, setFixedDeposits] = useState<import('../types').FixedDeposit[]>(() =>
        safeJSONParse('portfolio_fixed_deposits', [])
    );

    // Watchlist State (Multi-List Support v3.13.0) - Synchronous init so Watchlist sub-tabs never reset on mount
    const [watchlists, setWatchlists] = useState<import('../types').Watchlist[]>(() => {
        const savedWatchlists = localStorage.getItem('portfolio_watchlists');
        if (savedWatchlists) {
            try {
                return JSON.parse(savedWatchlists);
            } catch (e) {
                console.error("Failed to parse watchlists", e);
                return [];
            }
        }
        // Migration: Check for old single watchlist
        const oldWatchlist = localStorage.getItem('portfolio_watchlist');
        let migratedIds: string[] = [];
        if (oldWatchlist) {
            try {
                migratedIds = JSON.parse(oldWatchlist);
            } catch {
                migratedIds = [];
            }
        }
        return [
            { id: 'wl_default', name: 'Merkliste', stockIds: migratedIds, isDefault: true },
            { id: 'wl_ch', name: 'Schweiz', stockIds: [], isDefault: false },
            { id: 'wl_div', name: 'Dividenden', stockIds: [], isDefault: false },
            { id: 'wl_growth', name: 'Wachstums Aktien', stockIds: [], isDefault: false },
        ];
    });

    const [finnhubApiKey, setFinnhubApiKey] = useState<string>(() => {
        const stored = localStorage.getItem('portfolio_finnhub_api_key');
        return stored || 'd4uufa9r01qnm7pobnt0d4uufa9r01qnm7pobntg';
    });

    useEffect(() => {
        localStorage.setItem('portfolio_positions', JSON.stringify(positions));
    }, [positions]);

    // Auto-heal positions where stock currency is CHF but FX rate was wrongly set to non-1.0
    useEffect(() => {
        setPositions(prev => {
            let changed = false;
            const updated = prev.map(pos => {
                const stock = stocks.find(s => s.id === pos.stockId);
                if (stock && stock.currency === 'CHF') {
                    const hasNonOneFx = pos.averageEntryFxRate !== 1.0 || (pos.purchases && pos.purchases.some(p => p.fxRate !== 1.0));
                    if (hasNonOneFx) {
                        changed = true;
                        return {
                            ...pos,
                            averageEntryFxRate: 1.0,
                            purchases: pos.purchases?.map(p => ({ ...p, fxRate: 1.0 }))
                        };
                    }
                }
                return pos;
            });
            return changed ? updated : prev;
        });
    }, [stocks]);

    // Auto-process monthly Säule 3a contributions on app load
    useEffect(() => {
        const processedDeposits = processMonthlyContributions(fixedDeposits);
        // Only update if something changed
        if (JSON.stringify(processedDeposits) !== JSON.stringify(fixedDeposits)) {
            setFixedDeposits(processedDeposits);
        }
    }, []); // Run only once on mount

    // Global Refresh State
    const [lastGlobalRefresh, setLastGlobalRefresh] = useState<Date | null>(() => {
        const saved = localStorage.getItem('portfolio_last_refresh');
        return saved ? new Date(saved) : null;
    });

    const [isGlobalRefreshing, setIsGlobalRefreshing] = useState(false);
    const lastCheckedAtRef = useRef<number>(lastGlobalRefresh ? lastGlobalRefresh.getTime() : 0);

    // Synchronized Timer Tick (v3.12.70)
    const [refreshTick, setRefreshTick] = useState(0);
    useEffect(() => {
        const timer = setInterval(() => {
            setRefreshTick(prev => prev + 1);
        }, 60000); // 1 minute
        return () => clearInterval(timer);
    }, []);

    useEffect(() => {
        if (lastGlobalRefresh) {
            localStorage.setItem('portfolio_last_refresh', lastGlobalRefresh.toISOString());
        }
    }, [lastGlobalRefresh]);

    useEffect(() => {
        localStorage.setItem('portfolio_finnhub_api_key', finnhubApiKey);
    }, [finnhubApiKey]);

    // Auto-migrate old invalid key to new valid key if found
    useEffect(() => {
        if (finnhubApiKey === 'd4u68uhr01qu53ud2c80d4u68uhr01qu53ud2c8g') {
            setFinnhubApiKey('d4uufa9r01qnm7pobnt0d4uufa9r01qnm7pobntg');
        }
    }, [finnhubApiKey]);

    useEffect(() => {
        localStorage.setItem('portfolio_stocks', JSON.stringify(stocks));
    }, [stocks]);

    useEffect(() => {
        localStorage.setItem('portfolio_fixed_deposits', JSON.stringify(fixedDeposits));
    }, [fixedDeposits]);

    useEffect(() => {
        if (watchlists.length > 0) {
            localStorage.setItem('portfolio_watchlists', JSON.stringify(watchlists));
        }
    }, [watchlists]);




    const addStock = (stockData: Omit<Stock, 'id'>) => {
        const newId = `stock_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        const newStock: Stock = {
            ...stockData,
            id: newId,
        };
        setStocks(prev => [...prev, newStock]);
        return newId;
    };

    const addPosition = (position: Omit<Position, 'id'>) => {
        setPositions((prev) => {
            const existingPosition = prev.find(p => p.stockId === position.stockId);

            // Construct new purchase entry from the incoming addition
            const newPurchaseEntry: import('../types').Purchase = {
                id: crypto.randomUUID(),
                date: position.buyDate || new Date().toISOString().split('T')[0],
                shares: position.shares,
                price: position.buyPriceAvg,
                fxRate: position.averageEntryFxRate || 1
            };

            // Incoming purchases (if any exist, e.g. from bulk import or migration)
            // If the incoming position HAS a history array, use that instead of creating a single entry
            const incomingPurchases = position.purchases && position.purchases.length > 0
                ? position.purchases
                : [newPurchaseEntry];

            if (existingPosition) {
                // Merge with existing position (Calculate weighted average price AND FX rate)
                const totalShares = existingPosition.shares + position.shares;
                const oldCostNative = existingPosition.shares * existingPosition.buyPriceAvg;
                const newCostNative = position.shares * position.buyPriceAvg;
                const totalCostNative = oldCostNative + newCostNative;

                const newAvgPrice = totalShares > 0 ? totalCostNative / totalShares : 0;

                // Weighted FX Rate Calculation
                // If old position doesn't have FX rate, assume 1.0 (best guess fallback) until corrected
                const oldFx = existingPosition.averageEntryFxRate || 1;
                const newFx = position.averageEntryFxRate || 1;

                const totalCostCHF = (oldCostNative * oldFx) + (newCostNative * newFx);
                const newAvgFx = totalCostNative > 0 ? totalCostCHF / totalCostNative : 1.0;

                // Merge History
                const existingPurchases = existingPosition.purchases || [];
                // If existing position has no history (legacy data), create a synthetic entry for the "rest"
                let mergedPurchases = [...existingPurchases];
                if (existingPurchases.length === 0 && existingPosition.shares > 0) {
                    mergedPurchases.push({
                        id: crypto.randomUUID(),
                        date: existingPosition.buyDate || new Date().toISOString().split('T')[0],
                        shares: existingPosition.shares,
                        price: existingPosition.buyPriceAvg,
                        fxRate: existingPosition.averageEntryFxRate || 1
                    });
                }
                mergedPurchases = [...mergedPurchases, ...incomingPurchases];


                return prev.map(p => p.id === existingPosition.id
                    ? {
                        ...p,
                        shares: totalShares,
                        buyPriceAvg: newAvgPrice,
                        averageEntryFxRate: newAvgFx,
                        purchases: mergedPurchases,
                        ...(position.broker ? { broker: position.broker } : {})
                    }
                    : p
                );
            }

            // Create new position
            const newPosition: Position = {
                ...position,
                id: `pos_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
                // Ensure new position gets the FX rate (or 1 as default if somehow missing)
                averageEntryFxRate: position.averageEntryFxRate || 1,
                purchases: incomingPurchases
            };
            return [...prev, newPosition];
        });
    };

    const deletePosition = (id: string) => {
        setPositions((prev) => prev.filter((p) => p.id !== id));
    };

    const updatePosition = (id: string, updates: Partial<Position>) => {
        setPositions((prev) =>
            prev.map((p) => (p.id === id ? { ...p, ...updates } : p))
        );
    };

    // Fixed Deposit Actions
    const addFixedDeposit = (deposit: Omit<import('../types').FixedDeposit, 'id'>) => {
        const newDeposit = {
            ...deposit,
            id: `fd_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        };
        setFixedDeposits((prev) => [...prev, newDeposit]);
    };

    const deleteFixedDeposit = (id: string) => {
        setFixedDeposits((prev) => prev.filter((fd) => fd.id !== id));
    };

    const updateFixedDeposit = (id: string, updates: Partial<import('../types').FixedDeposit>) => {
        setFixedDeposits((prev) =>
            prev.map((fd) => (fd.id === id ? { ...fd, ...updates } : fd))
        );
    };

    // History Actions
    const [history, setHistory] = useState<import('../types').PortfolioHistoryEntry[]>(() => {
        const stored = localStorage.getItem('portfolio_history');
        // Sort by date descending by default
        const parsed = stored ? JSON.parse(stored) : [];
        return parsed.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());
    });

    useEffect(() => {
        localStorage.setItem('portfolio_history', JSON.stringify(history));
    }, [history]);

    const addHistoryEntry = (entry: Omit<import('../types').PortfolioHistoryEntry, 'id'>) => {
        const newEntry = {
            ...entry,
            id: `hist_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        };
        setHistory((prev) => {
            const updated = [...prev, newEntry];
            return updated.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        });
    };

    const deleteHistoryEntry = (id: string) => {
        setHistory((prev) => prev.filter((h) => h.id !== id));
    };

    const updateHistoryEntry = (id: string, updates: Partial<import('../types').PortfolioHistoryEntry>) => {
        setHistory((prev) => {
            const updated = prev.map((h) => (h.id === id ? { ...h, ...updates } : h));
            return updated.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        });
    };


    const addToWatchlist = (stockId: string, watchlistId?: string) => {
        setWatchlists(prev => {
            // Default to first list (Merkliste) if no ID provided
            const targetId = watchlistId || prev[0]?.id;
            if (!targetId) return prev;

            return prev.map(wl => {
                if (wl.id === targetId) {
                    if (wl.stockIds.includes(stockId)) return wl;
                    return { ...wl, stockIds: [...wl.stockIds, stockId] };
                }
                return wl;
            });
        });
    };

    const removeFromWatchlist = (stockId: string, watchlistId: string) => {
        setWatchlists(prev => {
            return prev.map(wl => {
                if (wl.id === watchlistId) {
                    return { ...wl, stockIds: wl.stockIds.filter(id => id !== stockId) };
                }
                return wl;
            });
        });
    };

    const createWatchlist = (name: string) => {
        const newWl: import('../types').Watchlist = {
            id: `wl_${Date.now()}`,
            name,
            stockIds: []
        };
        setWatchlists(prev => [...prev, newWl]);
    };

    const deleteWatchlist = (id: string) => {
        setWatchlists(prev => prev.filter(wl => wl.id !== id));
    };

    const renameWatchlist = (id: string, name: string) => {
        setWatchlists(prev => prev.map(wl => wl.id === id ? { ...wl, name } : wl));
    };

    const updateWatchlistQuickLink = (id: string, quickLink: string) => {
        const cleaned = quickLink.trim();
        setWatchlists(prev => prev.map(wl => wl.id === id ? { ...wl, quickLink: cleaned || undefined } : wl));
    };

    const addQuickLink = (stockId: string, url: string, label?: string) => {
        setStocks(prev => prev.map(stock => {
            if (stock.id === stockId) {
                const newLink: import('../types').QuickLink = {
                    id: crypto.randomUUID(),
                    url,
                    label,
                    createdAt: new Date().toISOString()
                };
                return {
                    ...stock,
                    quickLinks: [...(stock.quickLinks || []), newLink]
                };
            }
            return stock;
        }));
    };

    const removeQuickLink = (stockId: string, linkId: string) => {
        setStocks(prev => prev.map(stock => {
            if (stock.id === stockId && stock.quickLinks) {
                return {
                    ...stock,
                    quickLinks: stock.quickLinks.filter(link => link.id !== linkId)
                };
            }
            return stock;
        }));
    };

    const addFairValueQuickLink = (stockId: string, url: string, label?: string) => {
        setStocks(prev => prev.map(stock => {
            if (stock.id === stockId) {
                const newLink: import('../types').QuickLink = {
                    id: crypto.randomUUID(),
                    url,
                    label,
                    createdAt: new Date().toISOString()
                };
                return {
                    ...stock,
                    fairValueQuickLinks: [...(stock.fairValueQuickLinks || []), newLink]
                };
            }
            return stock;
        }));
    };

    const removeFairValueQuickLink = (stockId: string, linkId: string) => {
        setStocks(prev => prev.map(stock => {
            if (stock.id === stockId && stock.fairValueQuickLinks) {
                return {
                    ...stock,
                    fairValueQuickLinks: stock.fairValueQuickLinks.filter(link => link.id !== linkId)
                };
            }
            return stock;
        }));
    };

    const updateStock = (id: string, updates: Partial<Stock>) => {
        setStocks(prev => {
            const trimmedId = String(id).trim();
            const upperId = trimmedId.toUpperCase();
            // Always match exact stock ID first so e.g. id="rio" (RIO.L) never collides with an earlier symbol="RIO"
            let index = prev.findIndex(s => String(s.id).trim() === trimmedId);
            if (index === -1) {
                index = prev.findIndex(s =>
                    (s.symbol && s.symbol.toUpperCase() === upperId) ||
                    (s.isin && s.isin.toUpperCase() === upperId)
                );
            }
            if (index === -1) return prev;

            const stock = prev[index];
            const hasChanges = Object.entries(updates).some(([key, value]) => {
                return (stock as any)[key] !== value;
            });

            if (!hasChanges) return prev;

            const newStocks = [...prev];
            newStocks[index] = { ...stock, ...updates };
            try {
                localStorage.setItem('portfolio_stocks', JSON.stringify(newStocks));
            } catch (err) {
                console.error('[PortfolioContext] Failed to write portfolio_stocks to localStorage:', err);
            }
            return newStocks;
        });

        if (updates.currency === 'CHF') {
            setPositions(prev => prev.map(p => {
                if (p.stockId === id) {
                    return {
                        ...p,
                        averageEntryFxRate: 1.0,
                        purchases: p.purchases?.map(purch => ({ ...purch, fxRate: 1.0 }))
                    };
                }
                return p;
            }));
        }
    };

    const updateStockPrice = (id: string, newPrice: number, newPreviousClose?: number, lastQuoteDate?: string, force: boolean = false) => {
        setStocks(prev => {
            const trimmedId = String(id).trim();
            const upperId = trimmedId.toUpperCase();
            let index = prev.findIndex(s => String(s.id).trim() === trimmedId);
            if (index === -1) {
                index = prev.findIndex(s =>
                    (s.symbol && s.symbol.toUpperCase() === upperId) ||
                    (s.isin && s.isin.toUpperCase() === upperId)
                );
            }
            if (index === -1) return prev;

            const s = prev[index];

            // PROTECTION: If new data is older than existing data, skip update (unless forced by authoritative regular-session sync).
            if (!force && s.lastQuoteDate && lastQuoteDate) {
                const existingDate = new Date(s.lastQuoteDate);
                const newDate = new Date(lastQuoteDate);
                if (newDate.getTime() < existingDate.getTime() - 60000) {
                    return prev;
                }
            }

            // Check for actual changes
            const hasPriceChange = Math.abs(s.currentPrice - newPrice) > 0.0001;
            const hasPrevCloseChange = newPreviousClose !== undefined && newPreviousClose !== null && Math.abs((s.previousClose || 0) - newPreviousClose) > 0.0001;
            const hasDateChange = lastQuoteDate && s.lastQuoteDate !== lastQuoteDate;

            if (!hasPriceChange && !hasPrevCloseChange && !hasDateChange) {
                return prev;
            }

            const newStocks = [...prev];
            newStocks[index] = {
                ...s,
                currentPrice: newPrice,
                previousClose: (newPreviousClose !== undefined && newPreviousClose !== null) ? newPreviousClose : s.previousClose,
                lastQuoteDate: lastQuoteDate || s.lastQuoteDate
            };
            return newStocks;
        });
    };

    // Helper to update multiple stocks at once (batch update)
    const updateStockPricesBatch = (
        updates: Record<string, { price: number, previousClose?: number, marketTime?: Date, marketState?: string | null }>,
        forceUpdate: boolean = false
    ) => {
        // Create an uppercase mapping for case-insensitive lookup
        const upperUpdates: Record<string, any> = {};
        Object.entries(updates).forEach(([sym, val]) => {
            upperUpdates[sym.toUpperCase()] = val;
        });

        console.log(`[Batch Update] Processing updates for ${Object.keys(upperUpdates).length} symbols...`, { forceUpdate });

        setStocks(prev => prev.map(s => {
            if (!s.symbol) return s;

            // Normalize lookup to uppercase
            const update = upperUpdates[s.symbol.toUpperCase()];

            if (update) {
                // PROTECTION: If we already have a newer quote (e.g. from Realtime Chart), DO NOT overwrite with older batch data
                // unless forceUpdate is set (e.g. manual refresh / 1D Deep Chart Sync) or stored quote was poisoned by Pre/Post price.
                if (!forceUpdate && s.lastQuoteDate && update.marketTime) {
                    const existingDate = new Date(s.lastQuoteDate);
                    const newDate = new Date(update.marketTime);
                    const isPoisonedByExtended = (s.postMarketPrice && Math.abs(s.currentPrice - s.postMarketPrice) < 0.01 && Math.abs(update.price - s.postMarketPrice) > 0.01)
                        || (s.preMarketPrice && Math.abs(s.currentPrice - s.preMarketPrice) < 0.01 && Math.abs(update.price - s.preMarketPrice) > 0.01);
                    if (!isPoisonedByExtended && newDate.getTime() < existingDate.getTime()) {
                        const hasNewTech =
                            (update.fiftyDayAverage && !s.fiftyDayAverage) ||
                            (update.twoHundredDayAverage && !s.twoHundredDayAverage) ||
                            (update.fiftyTwoWeekHigh && !s.fiftyTwoWeekHigh) ||
                            (update.fiftyTwoWeekLow && !s.fiftyTwoWeekLow) ||
                            (update.earningsDate && update.earningsDate !== s.earningsDate);
                        if (!hasNewTech) return s;
                        return {
                            ...s,
                            fiftyDayAverage: update.fiftyDayAverage || s.fiftyDayAverage,
                            twoHundredDayAverage: update.twoHundredDayAverage || s.twoHundredDayAverage,
                            fiftyTwoWeekHigh: update.fiftyTwoWeekHigh || s.fiftyTwoWeekHigh,
                            fiftyTwoWeekLow: update.fiftyTwoWeekLow || s.fiftyTwoWeekLow,
                            earningsDate: update.earningsDate || s.earningsDate
                        };
                    }
                }

                // Fallback Logic: If API returns null/undefined for marketState, estimate it locally
                let finalMarketState = update.marketState;
                if (!finalMarketState) {
                    finalMarketState = estimateMarketState(s.symbol, s.currency);
                }

                const shouldPopulateSector = (!s.sector || s.sector === 'Simuliert') && update.sector;
                const currentSector = shouldPopulateSector
                    ? update.sector
                    : (s.sector ? translateSector(s.sector) : s.sector);

                const finalCountry = (!s.country || s.country === 'Unbekannt') ? resolveStockCountry(s) : normalizeCountry(s.country);
                const finalSector = (!currentSector || currentSector === 'Andere') ? resolveStockSector(s) : currentSector;
                const nextDividendYield = s.distributionPolicy === 'accumulating'
                    ? 0
                    : (update.dividendYield !== undefined
                        ? (update.dividendYield !== null ? parseFloat(update.dividendYield.toFixed(2)) : undefined)
                        : s.dividendYield);

                const cleanTech = sanitizeTechnicalLevels({
                    currentPrice: update.price,
                    isEtf: isEtfAsset(s),
                    fiftyDayAverage: update.fiftyDayAverage ?? s.fiftyDayAverage,
                    twoHundredDayAverage: update.twoHundredDayAverage ?? s.twoHundredDayAverage,
                    fiftyTwoWeekHigh: update.fiftyTwoWeekHigh ?? s.fiftyTwoWeekHigh,
                    fiftyTwoWeekLow: update.fiftyTwoWeekLow ?? s.fiftyTwoWeekLow
                });

                return healCorruptedDividendYield({
                    ...s,
                    currentPrice: update.price,
                    previousClose: (update.previousClose !== undefined && update.previousClose !== null && update.previousClose > 0) ? update.previousClose : s.previousClose,
                    lastQuoteDate: update.marketTime ? update.marketTime.toISOString() : s.lastQuoteDate,
                    marketState: finalMarketState as any,
                    trailingPE: update.trailingPE !== undefined ? update.trailingPE : s.trailingPE,
                    forwardPE: update.forwardPE !== undefined ? update.forwardPE : s.forwardPE,
                    eps: update.eps !== undefined ? update.eps : s.eps,
                    dividendYield: nextDividendYield,
                    fiftyDayAverage: cleanTech.gd50 ?? undefined,
                    twoHundredDayAverage: cleanTech.gd200 ?? undefined,
                    fiftyTwoWeekHigh: cleanTech.high52 ?? undefined,
                    fiftyTwoWeekLow: cleanTech.low52 ?? undefined,
                    earningsDate: update.earningsDate || s.earningsDate,
                    sector: finalSector,
                    country: finalCountry !== 'Unbekannt' ? finalCountry : s.country
                });
            } else {
                // Helpful log for debugging why a stock won't update
                // console.warn(`[Batch Update] No data found for ${s.symbol} in batch results.`);
            }
            return s;
        }));
    };

    const refreshAllPrices = useCallback(async (force: boolean = false, skipThrottleUpdate: boolean = false) => {
        if (isGlobalRefreshing) return;

        // Throttle: If last check was less than 2 minutes ago, and this is NOT a forced refresh, skip.
        if (!force && lastCheckedAtRef.current > 0) {
            const timeSinceLastCheck = Date.now() - lastCheckedAtRef.current;
            if (timeSinceLastCheck < 2 * 60 * 1000) { // 2 minutes cooldown
                console.log("Global Refresh: Throttled (Last check was recent). Skipping.");
                return;
            }
        }

        setIsGlobalRefreshing(true);
        console.log("Global Refresh: Starting...", { force, skipThrottleUpdate });

        // Snapshot current prices & previousClose to detect real updates
        const prevPriceMap = new Map<string, number>();
        const prevCloseMap = new Map<string, number>();
        stocks.forEach(s => {
            if (s.symbol) {
                prevPriceMap.set(s.symbol.toUpperCase(), s.currentPrice || 0);
                prevCloseMap.set(s.symbol.toUpperCase(), s.previousClose || 0);
            }
        });
        let hasAnyPriceChange = false;
        let hasAnyResponse = false;
        const detectPriceChange = (batch: Record<string, { price?: number | null; previousClose?: number | null }>) => {
            for (const [sym, val] of Object.entries(batch)) {
                if (typeof val?.price === 'number' && val.price > 0) {
                    hasAnyResponse = true;
                    const key = sym.toUpperCase();
                    const prevPrice = prevPriceMap.get(key);
                    if (prevPrice !== undefined && Math.abs(val.price - prevPrice) > 0.0001) {
                        hasAnyPriceChange = true;
                        prevPriceMap.set(key, val.price);
                    }
                    if (typeof val.previousClose === 'number' && val.previousClose > 0) {
                        const oldPrevClose = prevCloseMap.get(key);
                        if (oldPrevClose !== undefined && Math.abs(val.previousClose - oldPrevClose) > 0.0001) {
                            hasAnyPriceChange = true;
                            prevCloseMap.set(key, val.previousClose);
                        }
                    }
                }
            }
        };

        try {
            const symbols = stocks.map(s => s.symbol).filter(Boolean);
            if (symbols.length === 0) {
                setIsGlobalRefreshing(false);
                return;
            }

            // 1. Instant Batch Quotes for all portfolio symbols (1 single fast network call)
            console.log(`[Global Refresh] Batch Quotes fetching for ${symbols.length} assets...`);
            const updates = await fetchStockQuotes(symbols);
            if (updates && Object.keys(updates).length > 0) {
                detectPriceChange(updates);
                updateStockPricesBatch(updates, force);
            }

            // 1b. Backfill GD50 / GD200 / 52W-High-Low via 1Y chart history for any stocks still missing GD200
            // (crucial on static GitHub Pages hosting or when Yahoo quoteBasic omits moving averages)
            const missingSmaSymbols = stocks
                .filter(s => {
                    if (!s.symbol) return false;
                    const u = updates?.[s.symbol] || updates?.[s.symbol.toUpperCase()];
                    const refPrice = (u && u.price > 0 ? u.price : s.currentPrice) || 0;
                    const clean = sanitizeTechnicalLevels({
                        currentPrice: refPrice,
                        isEtf: isEtfAsset(s),
                        fiftyDayAverage: u?.fiftyDayAverage ?? s.fiftyDayAverage,
                        twoHundredDayAverage: u?.twoHundredDayAverage ?? s.twoHundredDayAverage,
                        fiftyTwoWeekHigh: u?.fiftyTwoWeekHigh ?? s.fiftyTwoWeekHigh,
                        fiftyTwoWeekLow: u?.fiftyTwoWeekLow ?? s.fiftyTwoWeekLow
                    });
                    const hasValidTech = Boolean(clean.gd200 && clean.high52 && clean.low52);
                    return !hasValidTech;
                })
                .map(s => s.symbol);

            if (missingSmaSymbols.length > 0 && (force || missingSmaSymbols.length >= Math.ceil(symbols.length * 0.5))) {
                const uniqueMissing = Array.from(new Set(missingSmaSymbols));
                const techUpdates: Record<string, any> = {};
                const techChunkSize = 6;
                for (let i = 0; i < uniqueMissing.length; i += techChunkSize) {
                    const chunk = uniqueMissing.slice(i, i + techChunkSize);
                    const chunkRes = await Promise.all(chunk.map(async (sym) => {
                        try {
                            const hist = await fetchStockHistory(sym, '1Y');
                            const vals = (hist.data || []).map(p => p.value).filter(v => typeof v === 'number' && isFinite(v) && v > 0);
                            if (vals.length < 20) return null;
                            const avgTail = (arr: number[], n: number) => {
                                const sl = arr.slice(-n);
                                return sl.length > 0 ? sl.reduce((a, b) => a + b, 0) / sl.length : null;
                            };
                            const sma50 = avgTail(vals, 50);
                            const sma200 = vals.length >= 100 ? avgTail(vals, 200) : null;
                            const high52 = Math.max(...vals);
                            const low52 = Math.min(...vals);
                            const latestPrice = hist.regularMarketPrice || vals[vals.length - 1];
                            return {
                                sym,
                                data: {
                                    price: latestPrice,
                                    fiftyDayAverage: sma50,
                                    twoHundredDayAverage: sma200,
                                    fiftyTwoWeekHigh: high52,
                                    fiftyTwoWeekLow: low52
                                }
                            };
                        } catch {
                            return null;
                        }
                    }));
                    chunkRes.forEach(item => {
                        if (item?.data) {
                            techUpdates[item.sym] = item.data;
                        }
                    });
                }
                if (Object.keys(techUpdates).length > 0) {
                    updateStockPricesBatch(techUpdates);
                }
            }

            // 2. If manual/forced refresh, also perform Deep Chart Sync (with 1W weekend/holiday fallback)
            if (force) {
                console.log(`[Global Refresh] Multi-Price Deep Sync starting for ${symbols.length} assets...`);
                const chunkSize = 5;
                const results: Record<string, any> = {};

                for (let i = 0; i < symbols.length; i += chunkSize) {
                    const chunk = symbols.slice(i, i + chunkSize);
                    const chunkResults = await Promise.all(chunk.map(async (sym) => {
                        const priceData = await fetchStockPricePrecise(sym);
                        return { sym, data: priceData };
                    }));

                    chunkResults.forEach(res => {
                        if (res.data.price !== null) {
                            results[res.sym] = {
                                price: res.data.price,
                                previousClose: res.data.previousClose,
                                marketTime: res.data.marketTime,
                            };
                        }
                    });
                }
                if (Object.keys(results).length > 0) {
                    detectPriceChange(results);
                    // Deep Chart Sync (1D chart) ist dieselbe Quelle wie StockDetail -> immer mit forceUpdate=true anwenden,
                    // damit exakter Vortag (previousClose) & Live-Kurs nicht durch minimale Zeitstempel-Differenzen blockiert werden.
                    updateStockPricesBatch(results, true);
                }
            }

        } catch (e) {
            console.error("Global Refresh Failed", e);
        } finally {
            if (!skipThrottleUpdate) {
                lastCheckedAtRef.current = Date.now();
                // Bei manuellem Klick (force) oder tatsächlicher Kurs-/Vortags-Änderung Zeitstempel sofort auf "0 Min" setzen
                if (hasAnyPriceChange || (force && hasAnyResponse) || !lastGlobalRefresh) {
                    setLastGlobalRefresh(new Date());
                }
                // Force an immediate refresh tick to update all labels simultaneously
                setRefreshTick(prev => prev + 1);
            }
            setIsGlobalRefreshing(false);
        }
    }, [stocks, isGlobalRefreshing, lastGlobalRefresh]);

    // Auto-refresh every 5 minutes (Global, Mon-Fri 09:00-22:00)
    useAutoRefresh({
        onRefresh: () => refreshAllPrices(false),
        intervalMs: 5 * 60 * 1000,
        enabled: true,
        lastRefreshAt: lastGlobalRefresh
    });

    // One-time safe migration: convert unowned US / foreign-listed Watchlist ETFs to SIX (.SW) UCITS tickers
    const [needsPostMigrationRefresh, setNeedsPostMigrationRefresh] = useState(false);

    useEffect(() => {
        const MIGRATION_KEY = 'portfolio_migration_etf_sw_v1';
        try {
            if (localStorage.getItem(MIGRATION_KEY) === 'done') return;
        } catch {
            return;
        }

        const ownedIds = new Set(positions.filter(p => p.shares > 0).map(p => String(p.stockId)));

        const SW_ETF_MIGRATION_MAP: Record<string, {
            symbol: string;
            name: string;
            isin: string;
            currency: 'CHF' | 'USD';
            currentPrice: number;
            distributionPolicy: 'distributing' | 'accumulating';
            dividendYield?: number;
            dividendFrequency?: 'quarterly' | 'none';
            resetPriceTargets: boolean;
        }> = {
            'VOO': {
                symbol: 'VUSA.SW',
                name: 'Vanguard S&P 500 UCITS ETF',
                isin: 'IE00B3XXRP09',
                currency: 'CHF',
                currentPrice: 112.40,
                distributionPolicy: 'distributing',
                dividendYield: 1.2,
                dividendFrequency: 'quarterly',
                resetPriceTargets: true,
            },
            'QQQ': {
                symbol: 'EQQQ.SW',
                name: 'Invesco EQQQ Nasdaq-100 UCITS ETF',
                isin: 'IE0032077012',
                currency: 'USD',
                currentPrice: 628.00,
                distributionPolicy: 'distributing',
                dividendYield: 0.55,
                dividendFrequency: 'quarterly',
                resetPriceTargets: true,
            },
            'SCHD': {
                symbol: 'FUSD.SW',
                name: 'Fidelity US Quality Income UCITS ETF',
                isin: 'IE00BYXVGX24',
                currency: 'USD',
                currentPrice: 13.05,
                distributionPolicy: 'distributing',
                dividendYield: 2.3,
                dividendFrequency: 'quarterly',
                resetPriceTargets: true,
            },
            'SWDA.L': {
                symbol: 'SWDA.SW',
                name: 'iShares Core MSCI World UCITS ETF',
                isin: 'IE00B4L5Y983',
                currency: 'USD',
                currentPrice: 134.82,
                distributionPolicy: 'accumulating',
                dividendFrequency: 'none',
                resetPriceTargets: false,
            },
            'IWDA.L': {
                symbol: 'SWDA.SW',
                name: 'iShares Core MSCI World UCITS ETF',
                isin: 'IE00B4L5Y983',
                currency: 'USD',
                currentPrice: 134.82,
                distributionPolicy: 'accumulating',
                dividendFrequency: 'none',
                resetPriceTargets: false,
            },
            'IWDA.AS': {
                symbol: 'SWDA.SW',
                name: 'iShares Core MSCI World UCITS ETF',
                isin: 'IE00B4L5Y983',
                currency: 'USD',
                currentPrice: 134.82,
                distributionPolicy: 'accumulating',
                dividendFrequency: 'none',
                resetPriceTargets: false,
            },
            'TDIV.AS': {
                symbol: 'TDIV.SW',
                name: 'VanEck Morningstar Developed Markets Dividend Leaders',
                isin: 'NL0011683594',
                currency: 'CHF',
                currentPrice: 50.62,
                distributionPolicy: 'distributing',
                dividendYield: 3.3,
                dividendFrequency: 'quarterly',
                resetPriceTargets: true,
            },
        };

        const existingBySymbol = new Map<string, Stock>();
        stocks.forEach(s => {
            if (s.symbol) existingBySymbol.set(s.symbol.trim().toUpperCase(), s);
        });

        const idReplacements = new Map<string, string>();
        const idsToDelete = new Set<string>();
        let changed = false;

        const nextStocks: Stock[] = [];
        stocks.forEach(stock => {
            const symUpper = (stock.symbol || '').trim().toUpperCase();
            const isOwned = ownedIds.has(String(stock.id));

            // Never touch held portfolio positions (e.g. VWRA.L in Depot)
            if (isOwned) {
                nextStocks.push(stock);
                return;
            }

            // Deduplicate unowned VHYL.AS into existing VHYL.SW
            if (symUpper === 'VHYL.AS') {
                const vhylSw = existingBySymbol.get('VHYL.SW');
                if (vhylSw) {
                    idReplacements.set(stock.id, vhylSw.id);
                    idsToDelete.add(stock.id);
                    changed = true;
                    return;
                }
            }

            const mapping = SW_ETF_MIGRATION_MAP[symUpper];
            if (!mapping) {
                nextStocks.push(stock);
                return;
            }

            // If target .SW symbol already exists, redirect watchlist references instead of duplicating
            const existingTarget = existingBySymbol.get(mapping.symbol.toUpperCase());
            if (existingTarget && existingTarget.id !== stock.id) {
                idReplacements.set(stock.id, existingTarget.id);
                idsToDelete.add(stock.id);
                changed = true;
                return;
            }

            changed = true;
            const migrated: Stock = enrichStockMetadata({
                ...stock,
                symbol: mapping.symbol,
                name: mapping.name,
                isin: mapping.isin,
                currency: mapping.currency,
                type: 'etf',
                currentPrice: mapping.currentPrice,
                previousClose: mapping.currentPrice,
                distributionPolicy: mapping.distributionPolicy,
                dividendFrequency: mapping.dividendFrequency ?? stock.dividendFrequency,
                dividendYield: mapping.distributionPolicy === 'accumulating' ? 0 : (mapping.dividendYield ?? stock.dividendYield),
                dividendAmount: mapping.distributionPolicy === 'accumulating' ? 0 : undefined,
                dividendCurrency: mapping.currency,
                fairValue: undefined,
                fairValueParams: undefined,
                ...(mapping.resetPriceTargets ? { targetPrice: undefined, targetPriceType: undefined, sellLimit: undefined } : {}),
            });
            existingBySymbol.set(mapping.symbol.toUpperCase(), migrated);
            nextStocks.push(migrated);
        });

        try {
            localStorage.setItem(MIGRATION_KEY, 'done');
        } catch {}

        if (changed) {
            setStocks(nextStocks);
            if (idReplacements.size > 0 || idsToDelete.size > 0) {
                setWatchlists(prev =>
                    prev.map(wl => {
                        const updatedIds: string[] = [];
                        wl.stockIds.forEach(id => {
                            const mappedId = idReplacements.get(id) ?? id;
                            if (!idsToDelete.has(mappedId) && !updatedIds.includes(mappedId)) {
                                updatedIds.push(mappedId);
                            }
                        });
                        return { ...wl, stockIds: updatedIds };
                    })
                );
            }
            setNeedsPostMigrationRefresh(true);
        }
    }, []); // Run once on mount

    useEffect(() => {
        if (!needsPostMigrationRefresh) return;
        setNeedsPostMigrationRefresh(false);
        refreshAllPrices(true, true);
    }, [needsPostMigrationRefresh, refreshAllPrices]);

    const updateStockDividendYield = (stockId: string, dividendYield: number) => {
        const trimmedId = String(stockId).trim();
        const upperId = trimmedId.toUpperCase();
        setStocks((prev) =>
            prev.map((s) =>
                (String(s.id) === trimmedId || (s.symbol && s.symbol.toUpperCase() === upperId) || (s.isin && s.isin.toUpperCase() === upperId))
                    ? { ...s, dividendYield }
                    : s
            )
        );
    };

    const updateStockDividend = (stockId: string, dividendData: Partial<Pick<Stock, 'dividendYield' | 'dividendAmount' | 'dividendCurrency' | 'dividendExDate' | 'dividendPayDate' | 'dividendDates' | 'dividendFrequency' | 'withholdingTaxRate'>>) => {
        const trimmedId = String(stockId).trim();
        const upperId = trimmedId.toUpperCase();
        setStocks((prev) =>
            prev.map((s) =>
                (String(s.id) === trimmedId || (s.symbol && s.symbol.toUpperCase() === upperId) || (s.isin && s.isin.toUpperCase() === upperId))
                    ? { ...s, ...dividendData }
                    : s
            )
        );
    };

    // Automatische Hintergrund-Aktualisierung fehlender / abgelaufener Dividenden-Termine (1x täglich, schonend in 2er-Batches)
    const autoDivSyncInFlightRef = useRef(false);
    const autoDivCheckedIdsRef = useRef<Set<string>>(new Set());
    useEffect(() => {
        if (autoDivSyncInFlightRef.current || stocks.length === 0) return;

        const AUTO_DIV_KEY = 'portfolio_auto_div_dates_last_run';
        const ONE_DAY_MS = 24 * 60 * 60 * 1000;
        const lastRunRaw = (() => {
            try { return Number(localStorage.getItem(AUTO_DIV_KEY) || '0'); } catch { return 0; }
        })();
        const isDailyDue = !Number.isFinite(lastRunRaw) || (Date.now() - lastRunRaw) >= ONE_DAY_MS;

        const todayIso = new Date().toISOString().slice(0, 10);
        const trackedIds = new Set<string>();
        for (const p of positions) {
            if (p.shares > 0) trackedIds.add(String(p.stockId));
        }
        for (const wl of watchlists) {
            for (const sid of (wl.stockIds || [])) trackedIds.add(String(sid));
        }

        const hasFutureExDate = (s: Stock): boolean => {
            if (s.dividendDates && s.dividendDates.length > 0) {
                if (s.dividendDates.some(d => d.exDate && d.exDate >= todayIso)) return true;
            }
            if (s.dividendExDate && s.dividendExDate >= todayIso) return true;
            return false;
        };

        const hasAnyExDate = (s: Stock): boolean => {
            return Boolean(
                (s.dividendDates && s.dividendDates.some(d => Boolean(d.exDate))) ||
                s.dividendExDate
            );
        };

        const candidates = stocks.filter((s) => {
            if (!s.symbol || !trackedIds.has(String(s.id))) return false;
            if (autoDivCheckedIdsRef.current.has(String(s.id))) return false;
            if (isSpotCryptoSymbol(s.symbol)) return false;
            if (s.distributionPolicy === 'accumulating') return false;
            if (s.dividendFrequency === 'none') return false;
            const paysDividend = (typeof s.dividendYield === 'number' && s.dividendYield > 0)
                || (typeof s.dividendAmount === 'number' && s.dividendAmount > 0);
            if (!paysDividend) return false;
            if (hasFutureExDate(s)) return false;
            // Komplett fehlende Termine sofort nachladen; abgelaufene Termine 1x pro 24h auffrischen
            return !hasAnyExDate(s) || isDailyDue;
        });

        if (candidates.length === 0) return;

        let cancelled = false;
        const timer = setTimeout(async () => {
            if (cancelled || autoDivSyncInFlightRef.current) return;
            autoDivSyncInFlightRef.current = true;
            try {
                const batchSize = 2;
                for (let i = 0; i < candidates.length; i += batchSize) {
                    if (cancelled) break;
                    const chunk = candidates.slice(i, i + batchSize);
                    await Promise.all(chunk.map(async (stock) => {
                        autoDivCheckedIdsRef.current.add(String(stock.id));
                        try {
                            const existingPairs = (stock.dividendDates && stock.dividendDates.length > 0)
                                ? stock.dividendDates
                                : (stock.dividendExDate || stock.dividendPayDate
                                    ? [{ exDate: stock.dividendExDate, payDate: stock.dividendPayDate }]
                                    : []);

                            const lockedFreq = (stock.dividendFrequency && stock.dividendFrequency !== 'none')
                                ? stock.dividendFrequency
                                : undefined;

                            const res = await fetchSmartDividendSchedule(stock.symbol, {
                                isin: stock.isin,
                                isEtf: stock.type === 'etf',
                                currentFrequency: stock.dividendFrequency,
                                forceFrequency: lockedFreq,
                                existingDates: existingPairs
                            });

                            if (cancelled || res.error || res.slots.length === 0) return;

                            const effectiveFreq = lockedFreq || res.frequency;
                            const isMulti = effectiveFreq === 'quarterly' || effectiveFreq === 'semi-annually';
                            const newDates = isMulti
                                ? res.slots.map(slot => ({ exDate: slot.exDate, payDate: slot.payDate }))
                                : undefined;
                            const firstSlot = res.slots[0];

                            updateStockDividend(stock.id, {
                                dividendYield: stock.dividendYield,
                                dividendAmount: stock.dividendAmount,
                                dividendCurrency: stock.dividendCurrency,
                                dividendExDate: firstSlot?.exDate,
                                dividendPayDate: firstSlot?.payDate,
                                dividendDates: newDates,
                                dividendFrequency: effectiveFreq,
                                withholdingTaxRate: stock.withholdingTaxRate
                            });
                        } catch {
                            // Still fail silently in background
                        }
                    }));

                    if (i + batchSize < candidates.length && !cancelled) {
                        await new Promise(resolve => setTimeout(resolve, 300));
                    }
                }
                if (isDailyDue && !cancelled) {
                    try { localStorage.setItem(AUTO_DIV_KEY, String(Date.now())); } catch { /* ignore */ }
                }
            } finally {
                autoDivSyncInFlightRef.current = false;
            }
        }, 4000);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [stocks, positions, watchlists]);

    const [mortgageData, setMortgageData] = useState<import('../types').MortgageData>(() => {
        try {
            const stored = localStorage.getItem('portfolio_mortgage_data_v2');
            return stored ? JSON.parse(stored) : {
                propertyValue: 1000000,
                maintenanceRate: 0.7,
                yearlyAmortization: 10000,
                tranches: [
                    { id: '1', name: 'Festhypothek 5 Jahre', amount: 400000, rate: 1.5 },
                    { id: '2', name: 'SARON Indikativ', amount: 200000, rate: 2.1 },
                ]
            };
        } catch (e) {
            console.error("Failed to load mortgage data:", e);
            return {
                propertyValue: 1000000,
                maintenanceRate: 0.7,
                yearlyAmortization: 10000,
                tranches: [
                    { id: '1', name: 'Festhypothek 5 Jahre', amount: 400000, rate: 1.5 },
                    { id: '2', name: 'SARON Indikativ', amount: 200000, rate: 2.1 },
                ],
                budgetItems: []
            };
        }
    });

    useEffect(() => {
        try {
            localStorage.setItem('portfolio_mortgage_data_v2', JSON.stringify(mortgageData));
        } catch (e) {
            console.error("Failed to save mortgage data:", e);
        }
    }, [mortgageData]);

    const updateMortgageData = (newData: Partial<import('../types').MortgageData>) => {
        setMortgageData(prev => ({ ...prev, ...newData }));
    };

    const importData = (data: {
        positions?: Position[];
        stocks?: Stock[];
        fixedDeposits?: any[];
        history?: any[];
        watchlist?: string[];
        watchlists?: import('../types').Watchlist[];
        mortgageData?: import('../types').MortgageData;
        simulatorState?: any;
        marketOverviewItems?: any;
        marketOverviewQuotes?: any;
        [key: string]: any;
    }) => {
        try {
            if (data.positions) {
                setPositions(data.positions);
                localStorage.setItem('portfolio_positions', JSON.stringify(data.positions));
            }
            if (data.stocks) {
                setStocks(data.stocks.map((s: Stock) => enrichStockMetadata(s)));
                localStorage.setItem('portfolio_stocks', JSON.stringify(data.stocks));
            }
            if (data.fixedDeposits) {
                setFixedDeposits(data.fixedDeposits);
                localStorage.setItem('portfolio_fixed_deposits', JSON.stringify(data.fixedDeposits));
            }
            if (data.history) {
                setHistory(data.history);
                localStorage.setItem('portfolio_history', JSON.stringify(data.history));
            }
            if (data.watchlists) {
                setWatchlists(data.watchlists);
                localStorage.setItem('portfolio_watchlists', JSON.stringify(data.watchlists));
            } else if (data.watchlist) {
                const initialLists: import('../types').Watchlist[] = [
                    { id: 'wl_default', name: 'Merkliste', stockIds: data.watchlist, isDefault: true },
                    { id: 'wl_ch', name: 'Schweiz', stockIds: [], isDefault: false },
                    { id: 'wl_div', name: 'Dividenden', stockIds: [], isDefault: false },
                    { id: 'wl_growth', name: 'Wachstums Aktien', stockIds: [], isDefault: false },
                ];
                setWatchlists(initialLists);
                localStorage.setItem('portfolio_watchlists', JSON.stringify(initialLists));
            }
            if (data.mortgageData) {
                setMortgageData(data.mortgageData);
                localStorage.setItem('portfolio_mortgage_data_v2', JSON.stringify(data.mortgageData));
            }
            if (data.simulatorState) {
                setSimulatorState(data.simulatorState);
                localStorage.setItem('portfolio_simulator_state', JSON.stringify(data.simulatorState));
            }
            if (data.marketOverviewItems) {
                localStorage.setItem('portfolio_market_overview_items', JSON.stringify(data.marketOverviewItems));
            }
            if (data.marketOverviewQuotes) {
                localStorage.setItem('portfolio_market_overview_quotes', JSON.stringify(data.marketOverviewQuotes));
            }
            if (data.simulations) {
                setSimulations(data.simulations);
                localStorage.setItem('portfolio_simulations', JSON.stringify(data.simulations));
            }
            if (data.orderBook) {
                setOrderBook(data.orderBook);
                localStorage.setItem('portfolio_order_book', JSON.stringify(data.orderBook));
            }
            if (data.yesterdayClosingSnapshot) {
                localStorage.setItem('portfolio_yesterday_closing_snapshot', JSON.stringify(data.yesterdayClosingSnapshot));
            }
            if (data.closingSnapshotsHistory) {
                localStorage.setItem('portfolio_closing_snapshots_history', JSON.stringify(data.closingSnapshotsHistory));
            }
            if (data.marketPriceAlerts) {
                localStorage.setItem('portfolio_market_price_alerts', JSON.stringify(data.marketPriceAlerts));
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new Event('portfolio-market-price-alerts-changed'));
                }
            }
            return true;
        } catch (e) {
            console.error("Import failed", e);
            return false;
        }
    };

    const [simulations, setSimulations] = useState<import('../types').SavedSimulation[]>(() => {
        try {
            const raw = localStorage.getItem('portfolio_simulations');
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    });

    useEffect(() => {
        localStorage.setItem('portfolio_simulations', JSON.stringify(simulations));
    }, [simulations]);

    const addSimulation = (sim: Omit<import('../types').SavedSimulation, 'id' | 'createdAt'>) => {
        const newSim: import('../types').SavedSimulation = {
            ...sim,
            id: `sim_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
            createdAt: new Date().toISOString()
        };
        setSimulations(prev => [newSim, ...prev]);
        return newSim.id;
    };

    const deleteSimulation = (id: string) => {
        setSimulations(prev => prev.filter(s => s.id !== id));
    };

    const clearSimulations = () => {
        setSimulations([]);
    };

    const [orderBook, setOrderBook] = useState<import('../types').OrderBookEntry[]>(() => {
        try {
            const raw = localStorage.getItem('portfolio_order_book');
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    });

    useEffect(() => {
        localStorage.setItem('portfolio_order_book', JSON.stringify(orderBook));
    }, [orderBook]);

    const addOrderBookEntry = (entry: Omit<import('../types').OrderBookEntry, 'id' | 'createdAt' | 'status'>) => {
        const newEntry: import('../types').OrderBookEntry = {
            ...entry,
            id: `order_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
            createdAt: new Date().toISOString(),
            status: 'open'
        };
        setOrderBook(prev => [newEntry, ...prev]);
        return newEntry.id;
    };

    const updateOrderBookEntry = (id: string, updates: Partial<import('../types').OrderBookEntry>) => {
        setOrderBook(prev => prev.map(o => o.id === id ? { ...o, ...updates } : o));
    };

    const deleteOrderBookEntry = (id: string) => {
        setOrderBook(prev => prev.filter(o => o.id !== id));
    };

    const clearOrderBook = () => {
        setOrderBook([]);
    };

    const executeOrderBookEntry = (id: string, params?: import('../types').ExecuteOrderParams) => {
        const entry = orderBook.find(o => o.id === id);
        if (!entry) return false;

        const actualPrice = params?.executedPrice ?? entry.limitPrice;
        const actualShares = params?.shares ?? entry.shares;
        const actualDate = params?.executedDate || new Date().toISOString().split('T')[0];
        const actualBroker = params?.broker !== undefined ? params.broker : (entry.executedBroker || entry.broker || '');
        const isAlreadyExecuted = entry.status === 'executed';

        if (entry.mode === 'buy') {
            const isCryptoOrder = isSpotCryptoSymbol(entry.stockSymbol || '');
            let targetStockId = entry.stockId;
            if (!targetStockId || targetStockId === 'new') {
                const existing = stocks.find(s => s.symbol === entry.stockSymbol || (entry.stockIsin && s.isin === entry.stockIsin));
                if (existing) {
                    targetStockId = existing.id;
                    if (isCryptoOrder && existing.type !== 'crypto') {
                        updateStock(existing.id, { type: 'crypto' });
                    }
                } else {
                    targetStockId = addStock({
                        symbol: entry.stockSymbol,
                        name: entry.stockName,
                        isin: entry.stockIsin,
                        currency: (entry.currency as any) || 'CHF',
                        type: isCryptoOrder ? 'crypto' : 'stock',
                        currentPrice: actualPrice,
                        previousClose: actualPrice,
                        sector: isCryptoOrder ? 'Krypto' : '',
                        dividendAmount: isCryptoOrder ? 0 : (entry.dividendPerShare || 0),
                        dividendYield: isCryptoOrder ? 0 : (actualPrice > 0 && entry.dividendPerShare ? (entry.dividendPerShare / actualPrice) * 100 : 0),
                        dividendFrequency: isCryptoOrder ? 'none' : (entry.dividendFrequency || 'annually')
                    });
                }
            } else if (isCryptoOrder) {
                const existing = stocks.find(s => s.id === targetStockId);
                if (existing && existing.type !== 'crypto') {
                    updateStock(existing.id, { type: 'crypto' });
                }
            }

            // Calculation of effective buy price (all-in) and fxRate
            let effectivePrice = params?.effectiveBuyPrice ?? actualPrice;
            let effectiveFxRate = params?.fxRate ?? 1;

            if (params?.totalAmountCHF !== undefined && params.totalAmountCHF > 0) {
                if (entry.currency === 'CHF') {
                    effectivePrice = params.totalAmountCHF / actualShares;
                    effectiveFxRate = 1;
                } else {
                    // Currency is foreign (e.g. USD)
                    if (params.fxRate && params.fxRate > 0) {
                        effectiveFxRate = params.fxRate;
                        if (!params.effectiveBuyPrice) {
                            effectivePrice = (params.totalAmountCHF / params.fxRate) / actualShares;
                        }
                    } else if (params.effectiveBuyPrice && params.effectiveBuyPrice > 0) {
                        effectivePrice = params.effectiveBuyPrice;
                        effectiveFxRate = params.totalAmountCHF / (actualShares * params.effectiveBuyPrice);
                    }
                }
            } else if (!params?.effectiveBuyPrice) {
                // Default calculation from entry
                const volumeNative = actualShares * actualPrice;
                const feesCHF = params?.feesCHF ?? entry.totalFeesCHF ?? 0;
                let volumeCHF = volumeNative;
                if (entry.currency && entry.currency !== 'CHF') {
                    if (entry.volumeNative > 0 && entry.volumeCHF > 0) {
                        volumeCHF = volumeNative * (entry.volumeCHF / entry.volumeNative);
                        effectiveFxRate = entry.volumeCHF / entry.volumeNative;
                    }
                }
                if (volumeCHF > 0 && feesCHF > 0) {
                    const feeRatio = feesCHF / volumeCHF;
                    effectivePrice = actualPrice * (1 + feeRatio);
                }
            }

            if (isAlreadyExecuted) {
                // Update existing position instead of adding duplicate
                const existingPos = positions.find(p => p.stockId === targetStockId);
                if (existingPos) {
                    updatePosition(existingPos.id, {
                        broker: actualBroker,
                        buyPriceAvg: effectivePrice,
                        averageEntryFxRate: effectiveFxRate,
                        shares: actualShares,
                        buyDate: actualDate
                    });
                }
            } else {
                addPosition({
                    stockId: targetStockId,
                    shares: actualShares,
                    buyPriceAvg: effectivePrice,
                    averageEntryFxRate: effectiveFxRate,
                    buyDate: actualDate,
                    broker: actualBroker
                });
            }
        } else if (entry.mode === 'sell') {
            const position = positions.find(p => p.stockId === entry.stockId || (entry.stockSymbol && stocks.find(s => s.id === p.stockId)?.symbol === entry.stockSymbol));
            if (position) {
                const remainingShares = position.shares - actualShares;
                if (remainingShares <= 0) {
                    deletePosition(position.id);
                } else {
                    updatePosition(position.id, { shares: remainingShares });
                }
            }
        }

        updateOrderBookEntry(id, {
            status: 'executed',
            executedAt: new Date(actualDate).toISOString(),
            executedPrice: actualPrice,
            executedShares: actualShares,
            executedTotalCHF: params?.totalAmountCHF,
            executedFxRate: params?.fxRate,
            executedBroker: actualBroker
        });
        return true;
    };

    const [simulatorState, setSimulatorState] = useState<PortfolioContextType['simulatorState']>(getInitialSimulatorState);

    useEffect(() => {
        localStorage.setItem('portfolio_simulator_state', JSON.stringify(simulatorState));
    }, [simulatorState]);

    const updateSimulatorState = (newState: Partial<PortfolioContextType['simulatorState']>) => {
        setSimulatorState(prev => ({
            ...prev,
            ...newState,
            fees: {
                ...prev.fees,
                ...(newState.fees || {})
            }
        }));
    };

    const exportCurrentData = useCallback(() => {
        return {
            version: '1.0',
            exportedAt: new Date().toISOString(),
            positions,
            stocks,
            fixedDeposits,
            history,
            watchlists,
            mortgageData,
            simulatorState,
            simulations,
            orderBook,
            marketOverviewItems: (() => {
                try {
                    const raw = localStorage.getItem('portfolio_market_overview_items');
                    return raw ? JSON.parse(raw) : null;
                } catch { return null; }
            })(),
            marketOverviewQuotes: (() => {
                try {
                    const raw = localStorage.getItem('portfolio_market_overview_quotes');
                    return raw ? JSON.parse(raw) : null;
                } catch { return null; }
            })(),
            yesterdayClosingSnapshot: (() => {
                try {
                    const raw = localStorage.getItem('portfolio_yesterday_closing_snapshot');
                    return raw ? JSON.parse(raw) : null;
                } catch { return null; }
            })(),
            closingSnapshotsHistory: (() => {
                try {
                    const raw = localStorage.getItem('portfolio_closing_snapshots_history');
                    return raw ? JSON.parse(raw) : null;
                } catch { return null; }
            })(),
            marketPriceAlerts: (() => {
                try {
                    const raw = localStorage.getItem('portfolio_market_price_alerts');
                    return raw ? JSON.parse(raw) : null;
                } catch { return null; }
            })()
        };
    }, [positions, stocks, fixedDeposits, history, watchlists, mortgageData, simulatorState, simulations, orderBook]);

    return (
        <PortfolioContext.Provider
            value={{
                positions,
                stocks,
                fixedDeposits,
                addPosition,
                deletePosition,
                updatePosition,
                addStock,
                updateStock,
                updateStockPrice,
                updateStockDividendYield,
                updateStockDividend,
                addFixedDeposit,
                deleteFixedDeposit,
                updateFixedDeposit,
                history,
                addHistoryEntry,
                deleteHistoryEntry,
                updateHistoryEntry,
                importData,
                exportCurrentData,
                watchlists,
                addToWatchlist,
                removeFromWatchlist,
                createWatchlist,
                deleteWatchlist,
                renameWatchlist,
                updateWatchlistQuickLink,
                addQuickLink,
                removeQuickLink,
                addFairValueQuickLink,
                removeFairValueQuickLink,
                finnhubApiKey,
                setFinnhubApiKey,
                simulatorState,
                updateSimulatorState,
                mortgageData,
                updateMortgageData,
                lastGlobalRefresh,
                refreshTick,
                isGlobalRefreshing,
                refreshAllPrices,
                simulations,
                addSimulation,
                deleteSimulation,
                clearSimulations,
                orderBook,
                addOrderBookEntry,
                updateOrderBookEntry,
                deleteOrderBookEntry,
                clearOrderBook,
                executeOrderBookEntry
            }}
        >
            {children}
        </PortfolioContext.Provider>
    );
}

export function usePortfolio() {
    const context = useContext(PortfolioContext);
    if (!context) {
        throw new Error('usePortfolio must be used within PortfolioProvider');
    }
    return context;
}
