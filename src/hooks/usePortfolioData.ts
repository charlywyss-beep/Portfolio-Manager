import { useMemo, useEffect } from 'react';
import { usePortfolio } from '../context/PortfolioContext';
import { useExchangeRates } from '../context/ExchangeRateContext';
import { convertToCHF } from '../utils/currency';
import { isLikelyEtf } from '../utils/stockMetadata';
import { hasMarketOpenedToday, isAnyStockMarketActiveToday, isSpotCryptoSymbol } from '../utils/market';
import { saveYesterdaySnapshot, getLocalDateKey, type PositionDailySnapshot } from '../utils/dailyPerformanceSnapshot';

// Helper to get frequency multiplication factor
const getFrequencyFactor = (freq?: string) => {
    switch (freq) {
        case 'monthly': return 12;
        case 'quarterly': return 4;
        case 'semi-annually': return 2;
        case 'annually': return 1;
        default: return 1;
    }
};

export function usePortfolioData() {
    const { positions: rawPositions, stocks, watchlists, fixedDeposits } = usePortfolio();
    const { rates } = useExchangeRates();

    const positions = useMemo(() => {
        const heldStocks = rawPositions
            .map((pos) => stocks.find((s) => s.id === pos.stockId))
            .filter((s): s is NonNullable<typeof s> => !!s)
            .map((s) => ({ symbol: s.symbol, currency: s.currency }));

        const isAnyActiveToday = isAnyStockMarketActiveToday(
            heldStocks.length > 0 ? heldStocks : stocks.map((s) => ({ symbol: s.symbol, currency: s.currency }))
        );

        return rawPositions.map((pos) => {
            const stock = stocks.find((s) => s.id === pos.stockId);
            if (!stock) return null;

            const currentValue = pos.shares * stock.currentPrice;
            const costBasis = pos.shares * pos.buyPriceAvg;
            const gainLoss = currentValue - costBasis;
            const gainLossPercent = (gainLoss / costBasis) * 100;

            // Calculate Daily Gain with Heuristic for Unit Mismatch
            let prevClose = stock.previousClose || stock.currentPrice;

            // Heuristic Logic (Duplicate of previous totals logic, moved here)
            const isGBP = stock.currency === 'GBP' || stock.currency === 'GBp';
            let looksLikeUnitMismatch = false;

            if (stock.currentPrice > 0 && prevClose > 0) {
                const ratio = prevClose / stock.currentPrice;
                // Check 1: Factor ~100 Mismatch
                if (isGBP && (ratio > 50 && ratio < 150)) {
                    prevClose = prevClose / 100;
                    looksLikeUnitMismatch = true;
                } else if (isGBP && (ratio < 0.02 && ratio > 0.005)) {
                    prevClose = prevClose * 100;
                    looksLikeUnitMismatch = true;
                }
                // Check 2: Impossible Loss (> 90%)
                if (!looksLikeUnitMismatch) {
                    const dropPercent = (stock.currentPrice - prevClose) / prevClose;
                    if (dropPercent < -0.90) {
                        const adjustedPrev = prevClose / 100;
                        const adjustedDrop = (stock.currentPrice - adjustedPrev) / adjustedPrev;
                        if (Math.abs(adjustedDrop) < 0.20) {
                            prevClose = adjustedPrev;
                        }
                    }
                }
            }

            let dailyGain = 0;
            let dailyGainPercent = 0;
            const hasOpenedToday = hasMarketOpenedToday(stock.symbol, stock.currency);
            const isCryptoAsset = stock.type?.toLowerCase() === 'crypto' || isSpotCryptoSymbol(stock.symbol);
            const todayDateKey = getLocalDateKey(new Date());
            const quoteDateObj = stock.lastQuoteDate ? new Date(stock.lastQuoteDate) : null;
            const hasFreshTodayQuote = isCryptoAsset || (
                quoteDateObj !== null &&
                !isNaN(quoteDateObj.getTime()) &&
                getLocalDateKey(quoteDateObj) === todayDateKey
            );
            const isAwaitingTodayQuote = isAnyActiveToday && hasOpenedToday && !hasFreshTodayQuote;

            // When trading has begun today (isAnyActiveToday === true), ONLY stocks whose market has opened today
            // AND whose Yahoo quote is actually dated today contribute to today's live daily performance.
            // This prevents yesterday's (or pre-holiday) closing moves from leaking into today during early-morning
            // Yahoo delay (09:00–09:20) or on regional exchange holidays (e.g. UK Bank Holiday).
            // If NO market has opened today yet (e.g. early morning 00:00–09:00 without crypto or weekends), show yesterday's closing results.
            if (!isAnyActiveToday || (hasOpenedToday && hasFreshTodayQuote)) {
                const dailyChangePerShare = stock.currentPrice - prevClose;
                dailyGain = dailyChangePerShare * pos.shares;
                dailyGainPercent = prevClose > 0 ? (dailyChangePerShare / prevClose) * 100 : 0;
            }

            return {
                ...pos,
                stock,
                currentValue,
                costBasis,
                gainLoss,
                gainLossPercent,
                dailyGain, // Exported for Detail View
                dailyGainPercent,
                hasMarketOpenedToday: hasOpenedToday,
                isAwaitingTodayQuote
            };
        }).filter((p): p is NonNullable<typeof p> => p !== null);
    }, [rawPositions, stocks]);

    const totals = useMemo(() => {
        // Separate Stock vs ETF
        const isCryptoPos = (p: any) => p.stock?.type?.toLowerCase() === 'crypto' || isSpotCryptoSymbol(p.stock?.symbol || '');
        const isEtfPos = (p: any) => !isCryptoPos(p) && (p.stock?.type?.toLowerCase() === 'etf' || isLikelyEtf(p.stock));
        const cryptoPositions = positions.filter(isCryptoPos);
        const stockPositions = positions.filter(p => !isCryptoPos(p) && !isEtfPos(p));
        const etfPositions = positions.filter(isEtfPos);

        const totalValueStockOnly = stockPositions.reduce((sum, p) => sum + convertToCHF(p.currentValue, p.stock.currency, rates), 0);
        const totalValueEtf = etfPositions.reduce((sum, p) => sum + convertToCHF(p.currentValue, p.stock.currency, rates), 0);
        const totalValueCrypto = cryptoPositions.reduce((sum, p) => sum + convertToCHF(p.currentValue, p.stock.currency, rates), 0);

        const totalCostStockOnly = stockPositions.reduce((sum, p) => {
            const entryFxRate = p.averageEntryFxRate ?? 1;
            return sum + (p.costBasis * entryFxRate);
        }, 0);
        const stockGain = totalValueStockOnly - totalCostStockOnly;
        const stockGainPercent = totalCostStockOnly > 0 ? (stockGain / totalCostStockOnly) * 100 : 0;

        const totalCostEtf = etfPositions.reduce((sum, p) => {
            const entryFxRate = p.averageEntryFxRate ?? 1;
            return sum + (p.costBasis * entryFxRate);
        }, 0);
        const etfGain = totalValueEtf - totalCostEtf;
        const etfGainPercent = totalCostEtf > 0 ? (etfGain / totalCostEtf) * 100 : 0;

        const totalCostCrypto = cryptoPositions.reduce((sum, p) => {
            const entryFxRate = p.averageEntryFxRate ?? 1;
            return sum + (p.costBasis * entryFxRate);
        }, 0);
        const cryptoGain = totalValueCrypto - totalCostCrypto;
        const cryptoGainPercent = totalCostCrypto > 0 ? (cryptoGain / totalCostCrypto) * 100 : 0;

        const totalValueStock = positions.reduce((sum, p) => sum + convertToCHF(p.currentValue, p.stock.currency, rates), 0);

        // Cost Basis: Use Historical FX Rate (averageEntryFxRate)
        const totalCostStock = positions.reduce((sum, p) => {
            const entryFxRate = p.averageEntryFxRate ?? 1; // Fallback to 1.0 if missing

            // Normalization is now handled centrally at the API edge or during data entry.
            return sum + (p.costBasis * entryFxRate);
        }, 0);

        const totalGainLossStock = totalValueStock - totalCostStock;

        // Fixed Deposits Totals


        const totalValueVorsorge = fixedDeposits?.reduce((sum, fd) => {
            if (fd.accountType === 'vorsorge') {
                return sum + convertToCHF(fd.amount, fd.currency, rates);
            }
            return sum;
        }, 0) || 0;

        const totalValueBank = fixedDeposits?.reduce((sum, fd) => {
            if (fd.accountType !== 'vorsorge') { // Default to bank if undefined
                return sum + convertToCHF(fd.amount, fd.currency, rates);
            }
            return sum;
        }, 0) || 0;

        const totalValueFixed = totalValueBank + totalValueVorsorge;


        const totalInterestFixed = fixedDeposits?.reduce((sum, fd) => {
            const interest = fd.amount * (fd.interestRate / 100);
            return sum + convertToCHF(interest, fd.currency, rates);
        }, 0) || 0;

        const totalValue = totalValueStock + totalValueFixed;
        const totalCost = totalCostStock + totalValueFixed; // Treat FD amount as cost basis
        const totalGainLoss = totalGainLossStock; // FDs don't have capital gains in this simple model, only interest
        const totalGainLossPercent = totalCost > 0 ? (totalGainLoss / totalCost) * 100 : 0;

        // Calculate projected yearly dividends (Converted to CHF)
        const projectedYearlyDividends = positions.reduce((sum, p) => {
            let dividendValue = 0;
            if (p.stock.dividendAmount) {
                // Annualize based on frequency
                const factor = getFrequencyFactor(p.stock.dividendFrequency);
                dividendValue = p.stock.dividendAmount * p.shares * factor;
            } else if (p.stock.dividendYield) {
                dividendValue = p.currentValue * (p.stock.dividendYield / 100);
            }
            // Convert dividend value to CHF
            // Note: dividendCurrency might differ from stock currency, but fallback to stock currency
            const currency = p.stock.dividendCurrency || p.stock.currency;
            return sum + convertToCHF(dividendValue, currency, rates);
        }, 0);

        const totalProjectedIncome = projectedYearlyDividends + totalInterestFixed;

        // NEW: Calculate Daily Performance (Sum of (Price - PrevClose) * Shares)
        // Now using pre-calculated position.dailyGain
        const totalDailyGainForStocks = positions.reduce((sum, p) => {
            return sum + convertToCHF(p.dailyGain, p.stock.currency, rates);
        }, 0);

        // Daily Gain Percent = Daily Gain / (Total Value - Daily Gain) * 100
        // (Total Value - Daily Gain) approximates the "Previous Close Value" of the portfolio
        const previousTotalValueStock = totalValueStock - totalDailyGainForStocks;
        const totalDailyGainPercent = previousTotalValueStock > 0
            ? (totalDailyGainForStocks / previousTotalValueStock) * 100
            : 0;


        return {
            totalValue,
            totalCost,
            gainLoss: totalGainLoss,
            gainLossPercent: totalGainLossPercent,
            projectedYearlyDividends,
            totalProjectedIncome, // Combined Dividends + Interest
            totalValueStock,
            totalCostStock,
            totalValueFixed,
            totalValueBank,      // NEW
            totalValueVorsorge,  // NEW
            totalInterestFixed,
            stockValue: totalValueStockOnly,
            stockCost: totalCostStockOnly,
            stockGain,
            stockGainPercent,
            etfCost: totalCostEtf,
            etfGain,
            etfGainPercent,
            etfValue: totalValueEtf,
            cryptoValue: totalValueCrypto,
            cryptoCost: totalCostCrypto,
            cryptoGain,
            cryptoGainPercent,
            cashValue: totalValueBank,
            vorsorgeValue: totalValueVorsorge, // Also exposing this if needed explicitly
            dailyGain: totalDailyGainForStocks, // NEW
            dailyGainPercent: totalDailyGainPercent, // NEW
            isAnyMarketActiveToday: positions.some(p => p.hasMarketOpenedToday)
        };
    }, [positions, rates, fixedDeposits]);

    // Calculate upcoming dividends from stock dividend data
    const upcomingDividends = useMemo(() => {
        const today = new Date();
        today.setHours(0, 0, 0, 0); // Normalize to start of day

        return positions
            .flatMap(p => {
                let dates: { payDate: string; exDate?: string }[] = [];

                // If we have explicit multiple dates (e.g. quarterly)
                if (p.stock.dividendDates && p.stock.dividendDates.length > 0) {
                    dates = p.stock.dividendDates
                        .filter(d => d.payDate); // Only those with payDate
                }
                // Fallback to legacy single date
                else if (p.stock.dividendPayDate) {
                    dates = [{
                        payDate: p.stock.dividendPayDate,
                        exDate: p.stock.dividendExDate
                    }];
                }

                // Filter for FUTURE dates only and sort
                const futureDates = dates
                    .filter(d => new Date(d.payDate) >= today)
                    .sort((a, b) => new Date(a.payDate).getTime() - new Date(b.payDate).getTime());

                // Return ALL future upcoming dividends within a reasonable horizon (e.g. 2 years) to allow UI filtering
                if (futureDates.length > 0) {
                    return futureDates.map(date => ({
                        stock: p.stock,
                        payDate: date.payDate,
                        exDate: date.exDate,
                        amount: p.stock.dividendAmount ? p.stock.dividendAmount * p.shares : 0,
                        currency: p.stock.dividendCurrency || p.stock.currency
                    }));
                }

                return [];
            })
            // Flatter the array of arrays
            // .flatMap is already used above, but need to ensure it's flattening correctly if map returns array
            // Actually the structure above was returning `[{...}]` for single. Now it returns `[{...}, {...}]`.
            // flatMap handles this perfectly.
            .sort((a, b) => new Date(a.payDate).getTime() - new Date(b.payDate).getTime());
    }, [positions]);


    // NEW: Calculate Bank Risk (Deposit Protection > 100k)
    const bankRisks = useMemo(() => {
        if (!fixedDeposits) return [];

        const bankTotals: Record<string, number> = {};

        fixedDeposits.forEach(fd => {
            // Skip Vorsorge (separate protection scheme) and small amounts
            if (fd.accountType === 'vorsorge') return;

            // Normalize bank name to group correctly (simple normalization)
            const bankName = fd.bankName.trim();
            if (!bankTotals[bankName]) bankTotals[bankName] = 0;

            // Convert to CHF for consistent limit check
            bankTotals[bankName] += convertToCHF(fd.amount, fd.currency, rates);
        });

        // Filter for > 100k (Esisuisse Limit)
        return Object.entries(bankTotals)
            .filter(([_, total]) => total > 100000)
            .map(([bankName, total]) => ({
                bankName,
                total,
                excess: total - 100000
            }));
    }, [usePortfolio().fixedDeposits, rates]);

    // NEW: Calculate upcoming watchlist opportunities (Ex-Date relative)
    const upcomingWatchlistDividends = useMemo(() => {
        // Fix: watchlist is now an array of Watchlist objects.
        // We aggregate ALL stock IDs from ALL watchlists to show opportunities across the board,
        // OR we could just show the active one.
        // For "Dashboard" purposes (where this hook is used), showing opportunities from ALL lists is better.
        const allWatchlistStockIds = new Set(watchlists.flatMap(w => w.stockIds));

        const watchlistStocks = stocks.filter(s => allWatchlistStockIds.has(s.id));
        const today = new Date();
        const futureLimit = new Date();
        futureLimit.setDate(today.getDate() + 365); // Look ahead 1 year (filtering happens in UI)

        return watchlistStocks
            .map(stock => {
                let upcomingDates: string[] = [];

                // Check quarterly dates
                if (stock.dividendDates && stock.dividendDates.length > 0) {
                    // Find ALL upcoming Ex-Dates within the next year
                    upcomingDates = stock.dividendDates
                        .filter(d => d.exDate && new Date(d.exDate) >= today && new Date(d.exDate) <= futureLimit)
                        .map(d => d.exDate)
                        .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
                }
                // Fallback to single date
                else if (stock.dividendExDate) {
                    if (new Date(stock.dividendExDate) >= today && new Date(stock.dividendExDate) <= futureLimit) {
                        upcomingDates = [stock.dividendExDate];
                    }
                }

                if (upcomingDates.length > 0) {
                    return {
                        stock,
                        exDates: upcomingDates // Return array of dates
                    };
                }
                return null;
            })
            .filter((item): item is NonNullable<typeof item> => item !== null)
            .sort((a, b) => new Date(a.exDates[0]).getTime() - new Date(b.exDates[0]).getTime()); // Sort by earliest date
    }, [stocks, watchlists]);

    // Continually save/update today's snapshot so that whenever the user closes the app (even before 22:00),
    // today's latest session results are safely stored in history for tomorrow's 'yesterday' view!
    useEffect(() => {
        if (positions.length === 0) return;

        const now = new Date();
        const dateKey = getLocalDateKey(now);
        const displayDate = now.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' });
        const fullDate = now.toLocaleDateString('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });

        const posRecord: Record<string, PositionDailySnapshot> = {};
        positions.forEach(p => {
            const item: PositionDailySnapshot = {
                stockId: p.stock.id,
                symbol: p.stock.symbol,
                name: p.stock.name,
                currency: p.stock.currency,
                currentPrice: p.stock.currentPrice,
                dailyGain: p.dailyGain,
                dailyGainPercent: p.dailyGainPercent,
                dailyGainCHF: convertToCHF(p.dailyGain, p.stock.currency, rates)
            };
            posRecord[p.stock.id] = item;
            if (p.stock.symbol) {
                posRecord[p.stock.symbol] = item;
            }
        });

        saveYesterdaySnapshot({
            dateKey,
            displayDate,
            fullDate,
            totalDailyGainCHF: totals.dailyGain,
            totalDailyGainPercent: totals.dailyGainPercent,
            positions: posRecord,
            savedAt: Date.now()
        });
    }, [positions, totals.dailyGain, totals.dailyGainPercent, rates]);

    return {
        positions,
        totals,
        upcomingDividends,
        upcomingWatchlistDividends,
        bankRisks
    };
}
