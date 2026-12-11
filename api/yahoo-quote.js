import YahooFinance from 'yahoo-finance2';

const yahooFinance = new YahooFinance();

export default async function handler(req, res) {
    // Enable CORS for your frontend
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    // Handle preflight
    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const { symbol } = req.query;

    if (!symbol) {
        return res.status(400).json({ error: 'Missing symbol parameter' });
    }

    try {
        console.log('[Vercel Quote Proxy] Fetching quote for:', symbol);

        // MAP: European tickers often lack deep fundamentals (like Cash Flow) on Yahoo Finance.
        // We map them to their primary US ADRs/Tickers ONLY for the quoteSummary fetch.
        const PRIMARY_TICKER_MAP = {
            'R6C0.DE': 'SHEL',
            'SHEL.L': 'SHEL',
            'SHEL.AS': 'SHEL',
            'NOVOB.CO': 'NVO',
            'NESN.SW': 'NSRGY',
            'ROG.SW': 'RHHBY',
            'NOVN.SW': 'NVS',
            'ASML.AS': 'ASML',
            'SAP.DE': 'SAP',
            'SIE.DE': 'SIEGY',
            'ALV.DE': 'ALV', // Allianz doesn't have a huge US one but ALV is primary
            'MUV2.DE': 'MURGY'
        };
        const fundamentalSymbol = PRIMARY_TICKER_MAP[symbol] || symbol;

        // Fetch robust data using yahoo-finance2
        // Use local symbol for quoteSummary so EPS/PE match local share ratio & currency
        const [quoteSummary, quoteBasic] = await Promise.all([
            yahooFinance.quoteSummary(symbol, {
                modules: ['price', 'summaryDetail', 'defaultKeyStatistics', 'summaryProfile', 'topHoldings', 'fundProfile', 'assetProfile', 'financialData', 'earningsTrend', 'calendarEvents']
            }).catch(() => null),
            yahooFinance.quote(symbol).catch(() => null)
        ]);

        // HELPER: Scraper Fallback for UCITS ETFs (VWRA.L etc.)
        const fetchEtfHoldingsScraper = async (symbol) => {
            try {
                console.log(`[Vercel Scraper] Attempting HTML fallback for ${symbol}...`);
                const url = `https://finance.yahoo.com/quote/${symbol}/holdings`;
                const response = await fetch(url, {
                    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' }
                });
                if (!response.ok) return null;
                const html = await response.text();

                // Find the JSON data blob in the HTML
                const jsonMatch = html.match(/root\.App\.main\s*=\s*({.*?});/s) || html.match(/context\s*=\s*({.*?});/s);
                if (!jsonMatch) return null;

                const data = JSON.parse(jsonMatch[1]);
                const store = data.context?.dispatcher?.stores?.QuoteSummaryStore;
                if (!store || !store.topHoldings) return null;

                console.log(`[Vercel Scraper] Success! Extracted topHoldings from HTML for ${symbol}`);
                return store.topHoldings;
            } catch (e) {
                console.warn(`[Vercel Scraper] Failed for ${symbol}:`, e.message);
                return null;
            }
        };

        // HELPER: Scraper Fallback for KCV (when API is blocked by 429)
        // UPDATE: Yahoo Finance SSR HTML changed. Replacing with Timeseries API which requires no crumb!
        const fetchCashflowTimeseries = async (sym) => {
            try {
                console.log(`[Vercel Timeseries] Attempting Cashflow fetch for ${sym}...`);
                const tsUrl = `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${sym}?period1=1492524108&period2=1912524108&type=trailingOperatingCashFlow,annualOperatingCashFlow`;
                const response = await fetch(tsUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
                if (!response.ok) return null;
                const data = await response.json();
                
                const result = data?.timeseries?.result?.[0];
                if (!result) return null;
                
                // Try trailing first, fallback to annual
                let flowArray = result.trailingOperatingCashFlow || result.annualOperatingCashFlow;
                if (flowArray && flowArray.length > 0) {
                    // Get the most recent one (last element usually)
                    const lastData = flowArray[flowArray.length - 1];
                    const val = lastData?.reportedValue?.raw;
                    if (val) return val;
                }
                return null;
            } catch (e) {
                console.warn(`[Vercel Timeseries] KCV failed for ${sym}:`, e.message);
                return null;
            }
        };

        // FALLBACK: If API returns no holdings, try scraper
        if (quoteSummary && (!quoteSummary.topHoldings || (!quoteSummary.topHoldings.sectorWeightings && !quoteSummary.topHoldings.regionalExposure))) {
            const scrapedHoldings = await fetchEtfHoldingsScraper(symbol);
            if (scrapedHoldings) {
                quoteSummary.topHoldings = scrapedHoldings;
            }
        }

        // We fetch `quoteFundamental` (US ticker equivalent) just to GUARANTEE we have a Market Cap!
        // quoteSummary is often 429'd on Vercel. quote() is much less likely to be 429'd.
        const quoteFundamental = (fundamentalSymbol !== symbol) ? await yahooFinance.quote(fundamentalSymbol).catch(() => null) : quoteBasic;

        if (!quoteSummary && !quoteBasic) {
            throw new Error('No data found');
        }

        // Helper to get value from either source
        const getRawVal = (obj) => typeof obj === 'object' && obj !== null && 'raw' in obj ? obj.raw : obj;

        // Run KCV logic
        let kcvValue = null;
        let operatingCashflow = 0;
        let kcvMarketCap = getRawVal(quoteSummary?.summaryDetail?.marketCap) || getRawVal(quoteBasic?.marketCap);
        
        if (quoteSummary?.financialData?.operatingCashflow) {
            operatingCashflow = getRawVal(quoteSummary.financialData.operatingCashflow);
        } else {
            operatingCashflow = await fetchCashflowTimeseries(symbol);
            if (!operatingCashflow && fundamentalSymbol !== symbol) {
                operatingCashflow = await fetchCashflowTimeseries(fundamentalSymbol);
                kcvMarketCap = getRawVal(quoteFundamental?.marketCap) || kcvMarketCap;
            }
        }
        
        if (operatingCashflow && kcvMarketCap && operatingCashflow > 0) {
            kcvValue = kcvMarketCap / operatingCashflow;
        }

        // Deep Property Retriever
        const getVal = (path, subPath) => {
            if (quoteBasic && quoteBasic[path] !== undefined && quoteBasic[path] !== null) return quoteBasic[path];
            if (quoteSummary) {
                // Handle nested paths for quoteSummary modules
                if (subPath && quoteSummary[path] && quoteSummary[path][subPath] !== undefined) return quoteSummary[path][subPath];
                if (!subPath && quoteSummary[path] !== undefined) return quoteSummary[path];
            }
            return null;
        };

        const finalMarketPrice = quoteBasic?.regularMarketPrice || quoteSummary?.price?.regularMarketPrice;
        const trailingPEVal = getRawVal(quoteBasic?.trailingPE) || getRawVal(quoteSummary?.summaryDetail?.trailingPE) || null;
        const forwardPEVal = getRawVal(quoteBasic?.forwardPE) || getRawVal(quoteSummary?.summaryDetail?.forwardPE) || getRawVal(quoteSummary?.defaultKeyStatistics?.forwardPE) || null;
        const rawTrailingEps = getRawVal(quoteBasic?.epsTrailingTwelveMonths) ?? getRawVal(quoteSummary?.defaultKeyStatistics?.trailingEps) ?? null;
        const rawForwardEps = getRawVal(quoteBasic?.epsForward) || getRawVal(quoteSummary?.defaultKeyStatistics?.forwardEps) || getRawVal(quoteBasic?.epsCurrentYear) || (finalMarketPrice && forwardPEVal && forwardPEVal > 0 ? finalMarketPrice / forwardPEVal : null);

        let bestEps = rawTrailingEps;
        let epsSource = 'TTM';
        if (!bestEps || bestEps <= 0 || (rawForwardEps && rawForwardEps > 0 && bestEps < rawForwardEps * 0.88)) {
            if (rawForwardEps && rawForwardEps > 0) {
                bestEps = rawForwardEps;
                epsSource = 'Forward / Bereinigt';
            } else if (finalMarketPrice && kcvValue && kcvValue > 0) {
                bestEps = (finalMarketPrice / kcvValue) * 0.75;
                epsSource = 'Cashflow-Schätzung';
            }
        }

        // Currency fix: Yahoo reports EPS in the company's reporting currency (financialCurrency),
        // which can differ from the trading currency (e.g. Logitech: EPS in USD, LOGN.SW quoted in CHF).
        // Convert EPS into the quote currency so that price / EPS and the Fair Value are consistent.
        let rawTrailingEpsOut = rawTrailingEps;
        let rawForwardEpsOut = rawForwardEps;
        let trailingPEOut = trailingPEVal;
        let forwardPEOut = forwardPEVal;
        let epsConverted = false;
        try {
            const normCur = (c) => {
                const u = String(c || '').trim();
                if (u === 'GBp' || u === 'GBX') return 'GBP';
                if (u === 'ILA') return 'ILS';
                return u.toUpperCase();
            };
            const quoteCur = quoteBasic?.currency || quoteSummary?.price?.currency;
            const finCur = quoteBasic?.financialCurrency || quoteSummary?.financialData?.financialCurrency;
            const qc = normCur(quoteCur);
            const fc = normCur(finCur);
            if (qc && fc && qc !== fc && bestEps && bestEps > 0) {
                const fx = await yahooFinance.quote(`${fc}${qc}=X`).catch(() => null);
                const rate = fx?.regularMarketPrice;
                if (rate && rate > 0 && isFinite(rate)) {
                    // Pence quotes: EPS must be expressed in pence as well (price is in GBp)
                    const subunit = (quoteCur === 'GBp' || quoteCur === 'GBX' || quoteCur === 'ILA') ? 100 : 1;
                    const factor = rate * subunit;
                    bestEps = bestEps * factor;
                    if (rawTrailingEpsOut) rawTrailingEpsOut = rawTrailingEpsOut * factor;
                    if (rawForwardEpsOut) rawForwardEpsOut = rawForwardEpsOut * factor;
                    // Yahoo's P/E can be a mixed-currency ratio; recompute from converted EPS
                    if (finalMarketPrice && bestEps > 0) trailingPEOut = finalMarketPrice / bestEps;
                    if (finalMarketPrice && rawForwardEpsOut && rawForwardEpsOut > 0) forwardPEOut = finalMarketPrice / rawForwardEpsOut;
                    epsSource = `${epsSource} (${fc}→${qc})`;
                    epsConverted = true;
                }
            }
        } catch (_) {}

        // Safety net: if no FX conversion happened but EPS is wildly inconsistent with Yahoo's own
        // trailing P/E (which is expressed in the trading currency), trust price / P/E instead.
        // Catches ADRs such as TSM (EPS in TWD, price in USD) when financialCurrency/FX is unavailable.
        try {
            const symIsLondon = String(symbol || '').toUpperCase().endsWith('.L');
            if (!epsConverted && !symIsLondon && epsSource === 'TTM' && finalMarketPrice && bestEps && bestEps > 0
                && trailingPEVal && trailingPEVal > 0 && trailingPEVal < 200) {
                const impliedEps = finalMarketPrice / trailingPEVal;
                const ratio = bestEps / impliedEps;
                if (ratio > 1.6 || ratio < 0.625) {
                    bestEps = impliedEps;
                    rawTrailingEpsOut = impliedEps;
                    epsSource = 'TTM (aus KGV)';
                }
            }
        } catch (_) {}

        let growthRate5Y = null;
        const trends = quoteSummary?.earningsTrend?.trend || [];
        const fiveYearTrend = trends.find((t) => t.period === '+5y' || t.period === '5y');
        if (fiveYearTrend?.growth) {
            growthRate5Y = getRawVal(fiveYearTrend.growth);
        }

        let extractedSector = quoteSummary?.summaryProfile?.sector || quoteSummary?.assetProfile?.sector || quoteBasic?.sector || null;
        let extractedIndustry = quoteSummary?.summaryProfile?.industry || quoteSummary?.assetProfile?.industry || quoteBasic?.industry || null;
        if (!extractedSector && fundamentalSymbol !== symbol) {
            try {
                const fundProfile = await yahooFinance.quoteSummary(fundamentalSymbol, { modules: ['summaryProfile', 'assetProfile'] }).catch(() => null);
                if (fundProfile?.summaryProfile?.sector || fundProfile?.assetProfile?.sector) {
                    extractedSector = fundProfile.summaryProfile?.sector || fundProfile.assetProfile?.sector;
                    extractedIndustry = fundProfile.summaryProfile?.industry || fundProfile.assetProfile?.industry;
                }
            } catch (_) {}
        }

        // Prioritize quoteBasic for price data as it's often more reliable for international stocks
        const quote = {
            symbol: symbol,
            longName: quoteBasic?.longName || quoteSummary?.price?.longName,
            shortName: quoteBasic?.shortName || quoteSummary?.price?.shortName,
            displayName: quoteBasic?.displayName || quoteBasic?.longName,
            regularMarketPrice: finalMarketPrice,
            // Try ALL sources for Open
            regularMarketOpen: quoteBasic?.regularMarketOpen || quoteSummary?.price?.regularMarketOpen || quoteSummary?.summaryDetail?.open,
            // Try ALL sources for Prev Close
            regularMarketPreviousClose: quoteBasic?.regularMarketPreviousClose || quoteSummary?.price?.regularMarketPreviousClose || quoteSummary?.summaryDetail?.previousClose,
            marketState: quoteBasic?.marketState || quoteSummary?.price?.marketState || null,
            preMarketPrice: quoteBasic?.preMarketPrice ?? quoteSummary?.price?.preMarketPrice ?? null,
            preMarketChangePercent: quoteBasic?.preMarketChangePercent ?? quoteSummary?.price?.preMarketChangePercent ?? null,
            postMarketPrice: quoteBasic?.postMarketPrice ?? quoteSummary?.price?.postMarketPrice ?? null,
            postMarketChangePercent: quoteBasic?.postMarketChangePercent ?? quoteSummary?.price?.postMarketChangePercent ?? null,
            preMarketTime: quoteBasic?.preMarketTime instanceof Date ? Math.floor(quoteBasic.preMarketTime.getTime() / 1000) : (typeof quoteBasic?.preMarketTime === 'number' ? quoteBasic.preMarketTime : null),
            postMarketTime: quoteBasic?.postMarketTime instanceof Date ? Math.floor(quoteBasic.postMarketTime.getTime() / 1000) : (typeof quoteBasic?.postMarketTime === 'number' ? quoteBasic.postMarketTime : null),
            currency: quoteBasic?.currency || quoteSummary?.price?.currency,

            regularMarketTime: (quoteBasic?.regularMarketTime || quoteSummary?.price?.regularMarketTime) ?
                new Date((quoteBasic?.regularMarketTime || quoteSummary?.price?.regularMarketTime)).getTime() / 1000 : null,

            trailingPE: trailingPEOut,
            forwardPE: forwardPEOut,
            eps: bestEps,
            epsTrailingTwelveMonths: bestEps,
            rawTrailingEps: rawTrailingEpsOut,
            forwardEps: rawForwardEpsOut,
            epsSource,
            growthRate: growthRate5Y,
            dividendRate: quoteSummary?.summaryDetail?.dividendRate
                ?? quoteSummary?.summaryDetail?.trailingAnnualDividendRate
                ?? quoteBasic?.trailingAnnualDividendRate
                ?? null,
            dividendYield: (() => {
                // quoteSummary liefert Dezimalbrüche (z.B. 0.0009 = 0.09%, 0.035 = 3.5%) -> immer * 100
                const rawDiv = quoteSummary?.summaryDetail?.dividendYield
                    ?? quoteSummary?.summaryDetail?.trailingAnnualDividendYield
                    ?? quoteSummary?.defaultKeyStatistics?.trailingAnnualDividendYield;
                if (rawDiv !== null && rawDiv !== undefined && rawDiv > 0) {
                    return rawDiv * 100;
                }
                // quoteBasic.dividendYield ist bei yahoo-finance2 bereits in Prozent (z.B. 0.09 = 0.09% bei MU) -> nicht * 100!
                const basicDiv = quoteBasic?.dividendYield;
                if (basicDiv !== null && basicDiv !== undefined && basicDiv > 0) {
                    return basicDiv;
                }
                const basicTrailing = quoteBasic?.trailingAnnualDividendYield;
                if (basicTrailing !== null && basicTrailing !== undefined && basicTrailing > 0) {
                    return basicTrailing * 100;
                }
                const divRate = quoteSummary?.summaryDetail?.dividendRate
                    ?? quoteSummary?.summaryDetail?.trailingAnnualDividendRate
                    ?? quoteBasic?.trailingAnnualDividendRate;
                const qCur = quoteBasic?.currency || quoteSummary?.price?.currency;
                const isSubunit = qCur === 'GBp' || qCur === 'GBX' || qCur === 'ILA';
                if (!isSubunit && divRate && divRate > 0 && finalMarketPrice > 0) {
                    return (divRate / finalMarketPrice) * 100;
                }
                return null;
            })(),
            exDividendDate: (() => {
                const v = quoteSummary?.calendarEvents?.exDividendDate ?? quoteSummary?.summaryDetail?.exDividendDate ?? quoteBasic?.exDividendDate;
                if (v instanceof Date) return Math.floor(v.getTime() / 1000);
                if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? Math.floor(v / 1000) : Math.floor(v);
                if (typeof v === 'string' && !isNaN(Date.parse(v))) return Math.floor(Date.parse(v) / 1000);
                return null;
            })(),
            dividendPayDate: (() => {
                const v = quoteSummary?.calendarEvents?.dividendDate ?? quoteBasic?.dividendDate;
                if (v instanceof Date) return Math.floor(v.getTime() / 1000);
                if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? Math.floor(v / 1000) : Math.floor(v);
                if (typeof v === 'string' && !isNaN(Date.parse(v))) return Math.floor(Date.parse(v) / 1000);
                return null;
            })(),
            earningsDate: (() => {
                const calArr = quoteSummary?.calendarEvents?.earnings?.earningsDate;
                const firstCal = Array.isArray(calArr) && calArr.length > 0 ? calArr[0] : calArr;
                const v = firstCal ?? quoteBasic?.earningsTimestamp ?? quoteBasic?.earningsTimestampStart ?? quoteFundamental?.earningsTimestamp ?? quoteFundamental?.earningsTimestampStart;
                if (v instanceof Date) return Math.floor(v.getTime() / 1000);
                if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? Math.floor(v / 1000) : Math.floor(v);
                if (typeof v === 'string' && !isNaN(Date.parse(v))) return Math.floor(Date.parse(v) / 1000);
                return null;
            })(),
            country: quoteSummary?.summaryProfile?.country || quoteSummary?.assetProfile?.country || null,
            sector: extractedSector,
            industry: extractedIndustry,
            kcv: kcvValue,
            fiftyDayAverage: getRawVal(quoteBasic?.fiftyDayAverage) || getRawVal(quoteSummary?.summaryDetail?.fiftyDayAverage) || null,
            twoHundredDayAverage: getRawVal(quoteBasic?.twoHundredDayAverage) || getRawVal(quoteSummary?.summaryDetail?.twoHundredDayAverage) || null,
            fiftyTwoWeekHigh: getRawVal(quoteBasic?.fiftyTwoWeekHigh) || getRawVal(quoteSummary?.summaryDetail?.fiftyTwoWeekHigh) || null,
            fiftyTwoWeekLow: getRawVal(quoteBasic?.fiftyTwoWeekLow) || getRawVal(quoteSummary?.summaryDetail?.fiftyTwoWeekLow) || null,
            // ETF Allocation Data (NEW)
            sectorWeights: (() => {
                const sw = quoteSummary?.topHoldings?.sectorWeightings || quoteSummary?.topHoldings?.equityHoldings?.sectorWeightings;
                if (!sw) return null;
                const acc = {};
                if (Array.isArray(sw)) {
                    sw.forEach(item => {
                        const keys = Object.keys(item);
                        if (keys.length > 0) acc[keys[0]] = item[keys[0]] * 100;
                    });
                } else if (typeof sw === 'object') {
                    Object.entries(sw).forEach(([k, v]) => {
                        if (typeof v === 'number') acc[k] = v * 100;
                    });
                }
                return Object.keys(acc).length > 0 ? acc : null;
            })(),
            countryWeights: (() => {
                const re = quoteSummary?.topHoldings?.regionalExposure || quoteSummary?.topHoldings?.equityHoldings?.regionalExposure;
                if (!re) return null;
                const acc = {};
                if (Array.isArray(re)) {
                    re.forEach(item => {
                        const keys = Object.keys(item);
                        if (keys.length > 0) acc[keys[0]] = item[keys[0]] * 100;
                    });
                } else if (typeof re === 'object') {
                    Object.entries(re).forEach(([k, v]) => {
                        if (typeof v === 'number') acc[k] = v * 100;
                    });
                }
                return Object.keys(acc).length > 0 ? acc : null;
            })(),
            topHoldings: (() => {
                const raw = quoteSummary?.topHoldings?.holdings;
                if (!Array.isArray(raw) || raw.length === 0) return null;
                const parsed = raw
                    .map(h => {
                        const pct = getRawVal(h?.holdingPercent);
                        const weight = typeof pct === 'number' && Number.isFinite(pct) ? parseFloat((pct * 100).toFixed(2)) : 0;
                        const name = String(h?.holdingName || h?.symbol || '').trim();
                        const hSym = String(h?.symbol || '').trim();
                        if (!name || weight <= 0) return null;
                        return { symbol: hSym, name, weight };
                    })
                    .filter(Boolean)
                    .slice(0, 10);
                return parsed.length > 0 ? parsed : null;
            })()
        };

        const responseData = {
            quoteResponse: {
                result: [quote],
                error: null
            }
        };

        console.log('[Vercel Quote Proxy] Success');
        return res.status(200).json(responseData);
    } catch (error) {
        console.error('[Vercel Quote Proxy] Error:', error.message || error);
        // Fallback or error response
        return res.status(200).json({
            quoteResponse: {
                result: [],
                error: error.message || 'Failed to fetch data'
            }
        });
    }
}
