import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/

export default defineConfig({
  plugins: [react(), {
    name: 'yahoo-finance-proxy',
    configureServer(server) {
      server.middlewares.use('/api/yahoo-quote', async (req, res, _next) => {
        try {
          const url = new URL(req.url!, `http://${req.headers.host}`);
          const symbolParam = url.searchParams.get('symbol');

          if (!symbolParam) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Symbol required' }));
            return;
          }


          // DYNAMIC IMPORT for yahoo-finance2 to avoid build-time issues if possible, 
          // but top-level import is better if it works. 
          // Based on test script, we need explicit instantiation.
          const { default: YahooFinance } = await import('yahoo-finance2');
          const yahooFinance = new YahooFinance();
          // yahooFinance.suppressLogger(); // helper removed or different in this version

          // MAP: European tickers often lack deep fundamentals on Yahoo Finance.
          const PRIMARY_TICKER_MAP: Record<string, string> = {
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
            'ALV.DE': 'ALV',
            'MUV2.DE': 'MURGY'
          };

          // HELPER: Fetch KCV & Normalized EPS from Timeseries (No Crumb Needed)
          const fetchCashflowTimeseries = async (sym: string) => {
            try {
              const tsUrl = `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${sym}?period1=1492524108&period2=1912524108&type=trailingOperatingCashFlow,annualOperatingCashFlow,trailingMarketCap,trailingNormalizedDilutedEPS,annualNormalizedDilutedEPS,trailingDilutedEPS,annualDilutedEPS`;
              const response = await fetch(tsUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
              if (!response.ok) return { flow: null, cap: null, normalizedEps: null, dilutedEps: null };
              const data: any = await response.json();
              const tsResults = data?.timeseries?.result || [];
              
              let flow = null;
              let cap = null;
              let normalizedEps = null;
              let dilutedEps = null;

              const mcItem = tsResults.find((r: any) => r.meta?.type?.[0] === 'trailingMarketCap');
              if (mcItem && mcItem.trailingMarketCap?.length > 0) {
                 cap = mcItem.trailingMarketCap[mcItem.trailingMarketCap.length - 1]?.reportedValue?.raw || null;
              }

              const cfItem = tsResults.find((r: any) => r.meta?.type?.[0] === 'trailingOperatingCashFlow' || r.meta?.type?.[0] === 'annualOperatingCashFlow');
              if (cfItem) {
                 const flowArr = cfItem.trailingOperatingCashFlow || cfItem.annualOperatingCashFlow;
                 if (flowArr && flowArr.length > 0) {
                    flow = flowArr[flowArr.length - 1]?.reportedValue?.raw || null;
                 }
              }

              const normEpsItem = tsResults.find((r: any) => r.meta?.type?.[0] === 'trailingNormalizedDilutedEPS' || r.meta?.type?.[0] === 'annualNormalizedDilutedEPS');
              if (normEpsItem) {
                 const arr = normEpsItem.trailingNormalizedDilutedEPS || normEpsItem.annualNormalizedDilutedEPS;
                 if (arr && arr.length > 0) {
                    normalizedEps = arr[arr.length - 1]?.reportedValue?.raw || null;
                 }
              }

              const dilEpsItem = tsResults.find((r: any) => r.meta?.type?.[0] === 'trailingDilutedEPS' || r.meta?.type?.[0] === 'annualDilutedEPS');
              if (dilEpsItem) {
                 const arr = dilEpsItem.trailingDilutedEPS || dilEpsItem.annualDilutedEPS;
                 if (arr && arr.length > 0) {
                    dilutedEps = arr[arr.length - 1]?.reportedValue?.raw || null;
                 }
              }

              return { flow, cap, normalizedEps, dilutedEps };
            } catch (e) {
              return { flow: null, cap: null, normalizedEps: null, dilutedEps: null };
            }
          };

          // HELPER: Process Single Symbol
          const processSymbol = async (sym: string) => {
            try {
              const fundamentalSymbol = PRIMARY_TICKER_MAP[sym] || sym;

              // Always fetch quoteSummary on the actual symbol `sym` so EPS/PE/Dividend match local share currency & ratio!
              const [result, quoteBasic, quoteFundamental] = await Promise.all([
                 yahooFinance.quoteSummary(sym, {
                    modules: ['price', 'summaryDetail', 'defaultKeyStatistics', 'summaryProfile', 'topHoldings', 'financialData', 'earningsTrend', 'calendarEvents']
                 }).catch(() => null),
                 yahooFinance.quote(sym).catch(() => null),
                 (fundamentalSymbol !== sym) ? yahooFinance.quote(fundamentalSymbol).catch(() => null) : null
              ]);
              
              const tsLocal = await fetchCashflowTimeseries(sym);
              const tsFallback = (fundamentalSymbol !== sym && (!tsLocal.flow || !tsLocal.cap))
                  ? await fetchCashflowTimeseries(fundamentalSymbol)
                  : tsLocal;

              if (!result && !quoteBasic) {
                   // BULLETPROOF FALLBACK for totally crumb-blocked IPs (1Y daily closes also yield exact GD50 & GD200!)
                   try {
                       const chartUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${sym}?interval=1d&range=1y&events=div`;
                       const chartRes = await fetch(chartUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }});
                       if (!chartRes.ok) return { symbol: sym, error: 'Completely blocked' };
                       const chartData: any = await chartRes.json();
                       const chartResult0 = chartData.chart?.result?.[0];
                       const chartMeta = chartResult0?.meta;
                       
                       if (!chartMeta) return { symbol: sym, error: 'No chart data' };

                       const rawDailyCloses: any[] = chartResult0?.indicators?.quote?.[0]?.close || [];
                       const rawDailyOpens: any[] = chartResult0?.indicators?.quote?.[0]?.open || [];
                       const validCloses = rawDailyCloses.filter((v): v is number => typeof v === 'number' && isFinite(v) && v > 0);
                       const avgTail = (arr: number[], n: number) => {
                           const slice = arr.slice(-n);
                           return slice.length > 0 ? slice.reduce((acc, v) => acc + v, 0) / slice.length : null;
                       };
                       const calcSma50 = validCloses.length >= 20 ? avgTail(validCloses, 50) : null;
                       const calcSma200 = validCloses.length >= 100 ? avgTail(validCloses, 200) : null;
                       const rawDivEvents = Object.values(chartResult0?.events?.dividends || {}) as { date?: number; amount?: number }[];
                       const cutoffSec = Math.floor(Date.now() / 1000) - 366 * 86400;
                       const recentDivs = rawDivEvents.filter(d => typeof d.amount === 'number' && isFinite(d.amount) && d.amount > 0 && (!d.date || d.date >= cutoffSec));
                       const calcDivRate = recentDivs.length > 0
                           ? parseFloat(recentDivs.reduce((sum, d) => sum + (d.amount || 0), 0).toFixed(4))
                           : null;
                       const calcDivYield = calcDivRate && chartMeta.regularMarketPrice > 0
                           ? parseFloat(((calcDivRate / chartMeta.regularMarketPrice) * 100).toFixed(2))
                           : null;
                       let prevCloseSafe = chartMeta.previousClose
                           ?? (validCloses.length >= 2 ? validCloses[validCloses.length - 2] : chartMeta.regularMarketPrice);
                       const lastValidOpen = [...rawDailyOpens].reverse().find((v): v is number => typeof v === 'number' && isFinite(v) && v > 0);
                       let openSafe = chartMeta.regularMarketOpen ?? lastValidOpen ?? prevCloseSafe;
                       
                        // Pre-Market / After-Hours & exakter Vortag (1d-Chart) - kein Crumb noetig
                        const ext: { state: string | null; prePrice: number | null; prePct: number | null; postPrice: number | null; postPct: number | null; preTime: number | null; postTime: number | null } =
                            { state: null, prePrice: null, prePct: null, postPrice: null, postPct: null, preTime: null, postTime: null };
                        try {
                            const exRes = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?interval=5m&range=1d&includePrePost=true`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
                            if (exRes.ok) {
                                const exData: any = await exRes.json();
                                const r0 = exData.chart?.result?.[0];
                                const prevFrom1d = r0?.meta?.regularMarketPreviousClose ?? r0?.meta?.chartPreviousClose ?? r0?.meta?.previousClose;
                                if (typeof prevFrom1d === 'number' && isFinite(prevFrom1d) && prevFrom1d > 0) {
                                    prevCloseSafe = prevFrom1d;
                                }
                                if (typeof r0?.meta?.regularMarketOpen === 'number' && isFinite(r0.meta.regularMarketOpen) && r0.meta.regularMarketOpen > 0) {
                                    openSafe = r0.meta.regularMarketOpen;
                                }
                                const tp = r0?.meta?.currentTradingPeriod;
                                const ts: number[] = r0?.timestamp || [];
                                const closes: (number | null)[] = r0?.indicators?.quote?.[0]?.close || [];
                                if (tp?.regular) {
                                    const nowSec = Math.floor(Date.now() / 1000);
                                    const inP = (per: any, t: number) => !!per && t >= per.start && t < per.end;
                                    ext.state = inP(tp.pre, nowSec) ? 'PRE' : inP(tp.regular, nowSec) ? 'REGULAR' : inP(tp.post, nowSec) ? 'POST' : 'CLOSED';
                                    // Kerzen koennen vom Vortag stammen (z.B. vor Pre-Market): Perioden um ganze Tage verschieben
                                    const refPer = tp.pre || tp.regular;
                                    const dayShift = ts.length ? Math.max(0, Math.round((refPer.start - ts[0]) / 86400)) * 86400 : 0;
                                    const lastIn = (per: any): { px: number; t: number } | null => {
                                        if (!per) return null;
                                        for (let i = ts.length - 1; i >= 0; i--) {
                                            if (ts[i] >= per.start - dayShift && ts[i] < per.end - dayShift && typeof closes[i] === 'number') return { px: closes[i] as number, t: ts[i] };
                                        }
                                        return null;
                                    };
                                    const regPx = chartMeta.regularMarketPrice;
                                    const pct = (v: number | null) => (v && regPx) ? (v / regPx - 1) * 100 : null;
                                    if (ext.state === 'PRE') {
                                        const lp = lastIn(tp.pre); ext.prePrice = lp ? lp.px : null; ext.preTime = lp ? lp.t : null;
                                        ext.prePct = pct(ext.prePrice);
                                    } else if (ext.state === 'POST' || ext.state === 'CLOSED') {
                                        const lq = lastIn(tp.post); ext.postPrice = lq ? lq.px : null; ext.postTime = lq ? lq.t : null;
                                        ext.postPct = pct(ext.postPrice);
                                    }
                                }
                            }
                        } catch (_) { /* Indikation optional */ }

                       let kcvValue = null;
                       if (tsFallback.cap && tsFallback.flow && tsFallback.flow > 0) {
                           kcvValue = tsFallback.cap / tsFallback.flow;
                       }
                       const fallbackEps = (tsLocal.normalizedEps && tsLocal.normalizedEps > 0)
                           ? tsLocal.normalizedEps
                           : (tsLocal.dilutedEps && tsLocal.dilutedEps > 0 ? tsLocal.dilutedEps : null);
                       
                       return {
                           symbol: sym,
                           longName: chartMeta.longName || sym,
                           shortName: chartMeta.shortName || sym,
                           displayName: chartMeta.longName || sym,
                           regularMarketPrice: chartMeta.regularMarketPrice,
                           currency: chartMeta.currency,
                           regularMarketTime: chartMeta.regularMarketTime,
                            marketState: ext.state,
                            preMarketPrice: ext.prePrice,
                            preMarketChangePercent: ext.prePct,
                            postMarketPrice: ext.postPrice,
                            postMarketChangePercent: ext.postPct,
                            preMarketTime: ext.preTime,
                            postMarketTime: ext.postTime,
                           trailingPE: (chartMeta.regularMarketPrice && fallbackEps) ? (chartMeta.regularMarketPrice / fallbackEps) : null,
                           forwardPE: null,
                           eps: fallbackEps,
                           forwardEps: tsLocal.normalizedEps || null,
                           dividendRate: calcDivRate,
                           dividendYield: calcDivYield,
                           kcv: kcvValue,
                           fiftyDayAverage: calcSma50,
                           twoHundredDayAverage: calcSma200,
                           fiftyTwoWeekHigh: chartMeta.fiftyTwoWeekHigh ?? (validCloses.length > 0 ? Math.max(...validCloses) : null),
                           fiftyTwoWeekLow: chartMeta.fiftyTwoWeekLow ?? (validCloses.length > 0 ? Math.min(...validCloses) : null),
                           regularMarketOpen: openSafe,
                           regularMarketPreviousClose: prevCloseSafe,
                           country: null,
                           sectorWeights: null,
                           countryWeights: null,
                           topHoldings: null
                       };
                   } catch (e) {
                       return { symbol: sym, error: 'Completely blocked' };
                   }
              }

              // Map to existing structure
              // Cast to any to avoid TS strictness on partial returns
              const price: any = result?.price || {};
              const summaryDetail: any = result?.summaryDetail || {};
              const defaultKeyStatistics: any = result?.defaultKeyStatistics || {};
              const summaryProfile: any = result?.summaryProfile || {};
              const financialData: any = result?.financialData || {};
              const earningsTrend: any = result?.earningsTrend || {};
              const calendarEvents: any = result?.calendarEvents || {};
              const toUnixSec = (v: any): number | null => {
                  const raw = typeof v === 'object' && v !== null && 'raw' in v ? v.raw : v;
                  if (raw instanceof Date) return Math.floor(raw.getTime() / 1000);
                  if (typeof raw === 'number' && Number.isFinite(raw)) return raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
                  if (typeof raw === 'string' && !isNaN(Date.parse(raw))) return Math.floor(Date.parse(raw) / 1000);
                  return null;
              };

              const currency = price.currency || quoteBasic?.currency;
              const rawPrice = price.regularMarketPrice || quoteBasic?.regularMarketPrice;

              // Helper to get raw value safely
              const getRawVal = (obj: any) => typeof obj === 'object' && obj !== null && 'raw' in obj ? obj.raw : obj;

              let kcvValue = null;
              let operatingCashflow = getRawVal(financialData.operatingCashflow) || tsFallback.flow;
              const marketCap = getRawVal(summaryDetail.marketCap) || getRawVal(quoteFundamental?.marketCap) || tsFallback.cap || getRawVal(quoteBasic?.marketCap);
              
              if (operatingCashflow && marketCap && operatingCashflow > 0) {
                  kcvValue = marketCap / operatingCashflow;
              }

              // Use quoteBasic for price if available (more reliable for intl)
              const activePrice = quoteBasic || price;
              const finalMarketPrice = activePrice.regularMarketPrice || rawPrice;

              const trailingPEVal = getRawVal(quoteBasic?.trailingPE) || getRawVal(summaryDetail.trailingPE) || getRawVal(defaultKeyStatistics.trailingPE) || null;
              const forwardPEVal = getRawVal(quoteBasic?.forwardPE) || getRawVal(summaryDetail.forwardPE) || getRawVal(defaultKeyStatistics.forwardPE) || getRawVal(financialData.forwardPE) || null;

              const rawTrailingEps = getRawVal(quoteBasic?.epsTrailingTwelveMonths) ?? getRawVal(defaultKeyStatistics.trailingEps) ?? tsLocal.dilutedEps ?? null;
              const rawForwardEps = getRawVal(quoteBasic?.epsForward)
                  || getRawVal(defaultKeyStatistics.forwardEps)
                  || getRawVal((quoteBasic as any)?.epsCurrentYear)
                  || tsLocal.normalizedEps
                  || (finalMarketPrice && forwardPEVal && forwardPEVal > 0 ? finalMarketPrice / forwardPEVal : null);

              // Smart EPS selection: if trailing EPS is missing, <= 0, or depressed by > 12% vs forward/normalized EPS (e.g. one-time restructuring/write-offs like Nestlé or Kraft Heinz), use forward/normalized EPS
              let bestEps = rawTrailingEps;
              let epsSource = 'TTM';
              if (!bestEps || bestEps <= 0 || (rawForwardEps && rawForwardEps > 0 && bestEps < rawForwardEps * 0.88)) {
                  if (rawForwardEps && rawForwardEps > 0) {
                      bestEps = rawForwardEps;
                      epsSource = 'Forward / Bereinigt';
                  } else if (tsLocal.normalizedEps && tsLocal.normalizedEps > 0) {
                      bestEps = tsLocal.normalizedEps;
                      epsSource = 'Bereinigt (Norm.)';
                  } else if (finalMarketPrice && kcvValue && kcvValue > 0) {
                      bestEps = (finalMarketPrice / kcvValue) * 0.75;
                      epsSource = 'Cashflow-Schätzung';
                  }
              }

              // Extract 5Y Growth Rate if available
              let growthRate5Y: number | null = null;
              const trends = earningsTrend?.trend || [];
              const fiveYearTrend = trends.find((t: any) => t.period === '+5y' || t.period === '5y');
              if (fiveYearTrend?.growth) {
                  growthRate5Y = getRawVal(fiveYearTrend.growth);
              }
              if (growthRate5Y === null || growthRate5Y === undefined) {
                  const nextYearTrend = trends.find((t: any) => t.period === '+1y');
                  const earningsGrowth = getRawVal(financialData.earningsGrowth);
                  const revenueGrowth = getRawVal(financialData.revenueGrowth);
                  if (nextYearTrend?.growth && getRawVal(nextYearTrend.growth)) {
                      growthRate5Y = getRawVal(nextYearTrend.growth);
                  } else if (earningsGrowth && earningsGrowth > -0.2 && earningsGrowth < 0.5) {
                      growthRate5Y = earningsGrowth;
                  } else if (revenueGrowth && revenueGrowth > -0.1 && revenueGrowth < 0.4) {
                      growthRate5Y = revenueGrowth;
                  }
              }

              return {
                symbol: sym,
                longName: activePrice.longName || price.longName,
                shortName: activePrice.shortName || price.shortName,
                displayName: activePrice.displayName || activePrice.longName || price.longName,

                regularMarketPrice: finalMarketPrice,
                currency: activePrice.currency || currency,

                regularMarketTime: ((v: any) => v instanceof Date ? Math.floor(v.getTime() / 1000) : (typeof v === 'number' ? v : (typeof v === 'string' && !isNaN(Date.parse(v)) ? Math.floor(Date.parse(v) / 1000) : Math.floor(Date.now() / 1000))))(activePrice.regularMarketTime || price.regularMarketTime),
                marketState: activePrice.marketState || price.marketState || null,

                trailingPE: trailingPEVal,
                forwardPE: forwardPEVal,
                eps: bestEps,
                rawTrailingEps,
                forwardEps: rawForwardEps,
                epsSource,
                growthRate: growthRate5Y,
                dividendRate: getRawVal(summaryDetail.dividendRate) || getRawVal(summaryDetail.trailingAnnualDividendRate) || getRawVal((quoteBasic as any)?.trailingAnnualDividendRate) || null,
                dividendYield: (() => {
                  const sd = getRawVal(summaryDetail.dividendYield);
                  if (sd !== null && sd !== undefined && sd > 0) return sd * 100;
                  const qb = getRawVal(quoteBasic?.dividendYield);
                  if (qb !== null && qb !== undefined && qb > 0) return qb;
                  const ty = getRawVal(summaryDetail.trailingAnnualDividendYield) || getRawVal((quoteBasic as any)?.trailingAnnualDividendYield);
                  if (ty !== null && ty !== undefined && ty > 0) return ty < 0.5 ? ty * 100 : ty;
                  const dr = getRawVal(summaryDetail.dividendRate) || getRawVal(summaryDetail.trailingAnnualDividendRate) || getRawVal((quoteBasic as any)?.trailingAnnualDividendRate);
                  const qCur = activePrice.currency || currency;
                  const isSubunit = qCur === 'GBp' || qCur === 'GBX' || qCur === 'ILA';
                  if (!isSubunit && dr && dr > 0 && finalMarketPrice > 0) return (dr / finalMarketPrice) * 100;
                  return null;
                })(),
                exDividendDate: toUnixSec(calendarEvents.exDividendDate) ?? toUnixSec(summaryDetail.exDividendDate) ?? toUnixSec(quoteBasic?.exDividendDate) ?? null,
                dividendPayDate: toUnixSec(calendarEvents.dividendDate) ?? toUnixSec((quoteBasic as any)?.dividendDate) ?? null,
                earningsDate: (() => {
                  const calArr = calendarEvents?.earnings?.earningsDate;
                  const firstCal = Array.isArray(calArr) && calArr.length > 0 ? calArr[0] : calArr;
                  return (
                    toUnixSec(firstCal) ??
                    toUnixSec((quoteBasic as any)?.earningsTimestamp) ??
                    toUnixSec((quoteBasic as any)?.earningsTimestampStart) ??
                    toUnixSec((quoteFundamental as any)?.earningsTimestamp) ??
                    toUnixSec((quoteFundamental as any)?.earningsTimestampStart) ??
                    null
                  );
                })(),
                kcv: kcvValue,
                fiftyDayAverage: getRawVal(quoteBasic?.fiftyDayAverage) || getRawVal(summaryDetail.fiftyDayAverage) || null,
                twoHundredDayAverage: getRawVal(quoteBasic?.twoHundredDayAverage) || getRawVal(summaryDetail.twoHundredDayAverage) || null,
                fiftyTwoWeekHigh: getRawVal(quoteBasic?.fiftyTwoWeekHigh) || getRawVal(summaryDetail.fiftyTwoWeekHigh) || null,
                fiftyTwoWeekLow: getRawVal(quoteBasic?.fiftyTwoWeekLow) || getRawVal(summaryDetail.fiftyTwoWeekLow) || null,

                regularMarketOpen: getRawVal(quoteBasic?.regularMarketOpen) || getRawVal(summaryDetail.open) || null,
                regularMarketPreviousClose: getRawVal(quoteBasic?.regularMarketPreviousClose) || getRawVal(price.regularMarketPreviousClose) || getRawVal(summaryDetail.previousClose) || null,
                preMarketPrice: getRawVal(quoteBasic?.preMarketPrice) ?? getRawVal(price.preMarketPrice) ?? null,
                preMarketChangePercent: getRawVal(quoteBasic?.preMarketChangePercent) ?? getRawVal(price.preMarketChangePercent) ?? null,
                postMarketPrice: getRawVal(quoteBasic?.postMarketPrice) ?? getRawVal(price.postMarketPrice) ?? null,
                postMarketChangePercent: getRawVal(quoteBasic?.postMarketChangePercent) ?? getRawVal(price.postMarketChangePercent) ?? null,
                preMarketTime: ((v: any) => v instanceof Date ? Math.floor(v.getTime() / 1000) : (typeof v === 'number' ? v : null))(quoteBasic?.preMarketTime),
                postMarketTime: ((v: any) => v instanceof Date ? Math.floor(v.getTime() / 1000) : (typeof v === 'number' ? v : null))(quoteBasic?.postMarketTime),

                country: summaryProfile.country || null,
                sector: summaryProfile.sector || null,
                industry: summaryProfile.industry || null,
                sectorWeights: (() => {
                  const sw: any = (result as any)?.topHoldings?.sectorWeightings || (result as any)?.topHoldings?.equityHoldings?.sectorWeightings;
                  if (!sw) return null;
                  const acc: Record<string, number> = {};
                  if (Array.isArray(sw)) {
                    sw.forEach((item: any) => {
                      const keys = Object.keys(item || {});
                      if (keys.length > 0 && typeof item[keys[0]] === 'number') acc[keys[0]] = item[keys[0]] * 100;
                    });
                  } else if (typeof sw === 'object') {
                    Object.entries(sw).forEach(([k, v]) => {
                      if (typeof v === 'number') acc[k] = v * 100;
                    });
                  }
                  return Object.keys(acc).length > 0 ? acc : null;
                })(),
                countryWeights: (() => {
                  const re: any = (result as any)?.topHoldings?.regionalExposure || (result as any)?.topHoldings?.equityHoldings?.regionalExposure;
                  if (!re) return null;
                  const acc: Record<string, number> = {};
                  if (Array.isArray(re)) {
                    re.forEach((item: any) => {
                      const keys = Object.keys(item || {});
                      if (keys.length > 0 && typeof item[keys[0]] === 'number') acc[keys[0]] = item[keys[0]] * 100;
                    });
                  } else if (typeof re === 'object') {
                    Object.entries(re).forEach(([k, v]) => {
                      if (typeof v === 'number') acc[k] = v * 100;
                    });
                  }
                  return Object.keys(acc).length > 0 ? acc : null;
                })(),
                topHoldings: (() => {
                  const raw = (result as any)?.topHoldings?.holdings;
                  if (!Array.isArray(raw) || raw.length === 0) return null;
                  const parsed = raw
                    .map((h: any) => {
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

            } catch (e: any) {
              console.log(`[Yahoo Middleware] Failed to fetch ${sym}: ${e.message}`);
              return { symbol: sym, error: e.message };
            }
          };

          const symbols = symbolParam.split(',');
          // console.log(`[Yahoo Middleware] Processing ${symbols.length} symbols: ${symbols.join(', ')}`);

          const results = await Promise.all(symbols.map(s => processSymbol(s.trim())));

          const responseData = {
            quoteResponse: {
              result: results.filter(r => !r.error),
              error: null
            }
          };

          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(responseData));
        } catch (error: any) {
          console.error('[Yahoo Middleware] Error:', error.message);
          res.statusCode = 200;
          res.end(JSON.stringify({ quoteResponse: { result: [], error: error.message } }));
        }
      });

      // Earnings-Dates Middleware (Zacks Batch-Feed — kein Yahoo-Crumb, kein 429, blitzschnell)
      server.middlewares.use('/api/earnings-dates', async (req, res, _next) => {
        try {
          const url = new URL(req.url!, `http://${req.headers.host}`);
          const symbolsParam = url.searchParams.get('symbols') || url.searchParams.get('symbol') || '';
          const rawSymbols = symbolsParam.split(',').map(s => s.trim()).filter(Boolean);
          if (rawSymbols.length === 0) {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ earnings: {} }));
            return;
          }

          const EARNINGS_TICKER_MAP: Record<string, string> = {
            'NOVN.SW': 'NVS',
            'ABBN.SW': 'ABBNY',
            'UBSG.SW': 'UBS',
            'NESN.SW': 'NSRGY',
            'ROG.SW': 'RHHBY',
            'ZURN.SW': 'ZURVY',
            'SREN.SW': 'SSREY',
            'SCMN.SW': 'SCMWY',
            'ASML.AS': 'ASML',
            'SAP.DE': 'SAP',
            'SIE.DE': 'SIEGY',
            'ALV.DE': 'ALIZY',
            'MUV2.DE': 'MURGY',
            'DTE.DE': 'DTEGY',
            'BAS.DE': 'BASFY',
            'R6C0.DE': 'SHEL',
            'SHEL.L': 'SHEL',
            'SHEL.AS': 'SHEL',
            'NOVOB.CO': 'NVO',
            'NOVO-B.CO': 'NVO',
            'ABEA.DE': 'GOOG',
            'ABEC.DE': 'GOOG',
            'PBR-A': 'PBR',
            'BRK-B': 'BRK.B',
            'BRK-A': 'BRK.A',
            'BF-B': 'BF.B',
            'BATS.L': 'BTI',
            'ULVR.L': 'UL',
            'AZN.L': 'AZN',
            'GSK.L': 'GSK',
            'RIO.L': 'RIO',
            'BP.L': 'BP',
            'TTE.PA': 'TTE',
            'MC.PA': 'LVMUY',
            'OR.PA': 'LRLCY',
            'SAN.PA': 'SNY',
            'AI.PA': 'AIQUY'
          };

          const mapToZacksTicker = (sym: string): string => {
            const upper = sym.toUpperCase();
            if (EARNINGS_TICKER_MAP[upper]) return EARNINGS_TICKER_MAP[upper];
            // US-Aktien mit Bindestrich-Klasse (z. B. BRK-B -> BRK.B)
            if (/^[A-Z]{1,5}-[A-Z]$/.test(upper)) return upper.replace('-', '.');
            return upper;
          };

          const parseZacksDate = (entry: any): string | null => {
            if (!entry || typeof entry !== 'object') return null;
            const confirmed = typeof entry.confirmed_reporting_date === 'string' ? entry.confirmed_reporting_date.trim() : '';
            const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(confirmed);
            if (mdy) {
              const iso = `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
              const ms = Date.parse(`${iso}T12:00:00Z`);
              if (Number.isFinite(ms) && ms >= Date.now() - 14 * 86400000) return iso;
            }
            const expRaw = entry.expected_reporting_date;
            const expNum = typeof expRaw === 'number' ? expRaw : Number(expRaw);
            if (Number.isFinite(expNum) && expNum > 1e8) {
              const ms = expNum > 1e12 ? expNum : expNum * 1000;
              if (ms >= Date.now() - 14 * 86400000) {
                return new Date(ms).toISOString().slice(0, 10);
              }
            }
            return null;
          };

          // Original-Symbole nach Zacks-Ticker gruppieren
          const zacksToOriginals = new Map<string, string[]>();
          for (const orig of rawSymbols) {
            const zt = mapToZacksTicker(orig);
            // Nur US-/ADR-Ticker (ohne ausländisches Börsen-Suffix wie .SW/.DE/.L) an Zacks schicken
            if (/\.[A-Z]{2,3}$/.test(zt)) continue;
            if (!zacksToOriginals.has(zt)) zacksToOriginals.set(zt, []);
            zacksToOriginals.get(zt)!.push(orig);
          }

          const uniqueZacks = Array.from(zacksToOriginals.keys());
          const earnings: Record<string, string> = {};
          const CHUNK = 30;
          const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
            'Accept': 'application/json'
          };

          for (let i = 0; i < uniqueZacks.length; i += CHUNK) {
            const batch = uniqueZacks.slice(i, i + CHUNK);
            try {
              const r = await fetch(`https://quote-feed.zacks.com/index?t=${encodeURIComponent(batch.join(','))}`, { headers });
              if (!r.ok) continue;
              const data: any = await r.json();
              for (const zt of batch) {
                const entry = data?.[zt] || data?.[zt.toUpperCase()];
                const iso = parseZacksDate(entry);
                if (iso) {
                  for (const orig of zacksToOriginals.get(zt) || []) {
                    earnings[orig] = iso;
                  }
                }
              }
            } catch {
              // Batch-Fehler still ignorieren
            }
          }

          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ earnings }));
        } catch (error: any) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ earnings: {}, error: error.message }));
        }
      });

      // Search Middleware using yahoo-finance2
      server.middlewares.use('/api/yahoo-search', async (req, res, _next) => {
        try {
          const url = new URL(req.url!, `http://${req.headers.host}`);
          const query = url.searchParams.get('query');
          if (!query) { res.statusCode = 400; res.end(JSON.stringify({ error: 'Query required' })); return; }

          const { default: YahooFinance } = await import('yahoo-finance2');
          const yahooFinance = new YahooFinance();
          // yahooFinance.suppressLogger();

          const result = await yahooFinance.search(query);

          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(result));
        } catch (error: any) {
          res.statusCode = 200;
          res.end(JSON.stringify({ quotes: [], error: error.message }));
        }
      });

      // Dividends Middleware (Mirroring Vercel Function behavior)
      server.middlewares.use('/api/yahoo-dividends', async (req, res, _next) => {
        try {
          const url = new URL(req.url!, `http://${req.headers.host}`);
          const symbol = url.searchParams.get('symbol');
          const period = url.searchParams.get('period') || '10y';

          if (!symbol) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Symbol required' }));
            return;
          }

          // Direct Yahoo API fetch via Node's global fetch
          const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=${period}&interval=1d&events=div`;
          const response = await fetch(yahooUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            }
          });

          if (!response.ok) {
            res.statusCode = response.status;
            res.end(JSON.stringify({ error: `Yahoo API error: ${response.status}` }));
            return;
          }

          const data: any = await response.json();
          const result = data.chart?.result?.[0];
          const rawDividends = result?.events?.dividends || {};
          const dividends = Object.values(rawDividends).map((d: any) => ({
            date: new Date(d.date * 1000).toISOString(),
            amount: d.amount
          }));

          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ dividends }));
        } catch (error: any) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: error.message }));
        }
      });

      // Finance / Chart Middleware for Seasonality & History
      server.middlewares.use('/api/yahoo-finance', async (req, res, _next) => {
        try {
          const url = new URL(req.url!, `http://${req.headers.host}`);
          const symbol = url.searchParams.get('symbol');
          const range = url.searchParams.get('range') || url.searchParams.get('period') || '10y';
          const interval = url.searchParams.get('interval') || '1mo';
          const events = url.searchParams.get('events') || 'div';
          const includePrePost = url.searchParams.get('includePrePost') === 'true' ? '&includePrePost=true' : '';

          if (!symbol) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Symbol required' }));
            return;
          }

          const encodedSymbol = encodeURIComponent(symbol);
          const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedSymbol}?range=${range}&interval=${interval}&events=${events}${includePrePost}`;
          let response = await fetch(yahooUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Accept': 'application/json'
            }
          });

          if (!response.ok) {
            const yahooUrl2 = `https://query2.finance.yahoo.com/v8/finance/chart/${encodedSymbol}?range=${range}&interval=${interval}&events=${events}${includePrePost}`;
            response = await fetch(yahooUrl2, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'application/json'
              }
            });
          }

          if (!response.ok) {
            res.statusCode = response.status;
            res.end(JSON.stringify({ error: `Yahoo API error: ${response.status}` }));
            return;
          }

          const data = await response.json();
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(data));
        } catch (error: any) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: error.message }));
        }
      });

      // DivvyDiary API Proxy (forwards user's X-API-Key to api.divvydiary.com)
      server.middlewares.use('/api/divvydiary', async (req, res, _next) => {
        try {
          const url = new URL(req.url!, `http://${req.headers.host}`);
          const isin = (url.searchParams.get('isin') || '').trim().toUpperCase();
          const apiKeyHeader = req.headers['x-api-key'];
          const apiKey = (Array.isArray(apiKeyHeader) ? apiKeyHeader[0] : apiKeyHeader || '').trim();

          if (!isin) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'ISIN required' }));
            return;
          }
          if (!apiKey) {
            res.statusCode = 401;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'X-API-Key header required' }));
            return;
          }

          const targetUrl = `https://api.divvydiary.com/symbols/${encodeURIComponent(isin)}`;
          const upstream = await fetch(targetUrl, {
            headers: {
              'X-API-Key': apiKey,
              'Accept': 'application/json',
              'User-Agent': 'PortfolioManager/1.0'
            }
          });

          const text = await upstream.text();
          res.statusCode = upstream.status;
          res.setHeader('Content-Type', 'application/json');
          res.end(text);
        } catch (error: any) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: error.message || 'DivvyDiary request failed' }));
        }
      });
    }
  }],
  base: './',
  build: { outDir: 'docs' },
  server: {
    proxy: {
      '/api/yahoo-finance': {
        target: 'https://query1.finance.yahoo.com',
        changeOrigin: true,
        rewrite: (path) => {
          const url = new URL(path, 'http://localhost');
          const symbol = url.searchParams.get('symbol');
          const period = url.searchParams.get('period');
          const interval = url.searchParams.get('interval');
          const includePrePost = url.searchParams.get('includePrePost');
          return `/v8/finance/chart/${symbol}?range=${period}&interval=${interval}${includePrePost ? `&includePrePost=${includePrePost}` : ''}`;
        },
        // Error handling for proxy?
        configure: (proxy, _options) => {
          proxy.on('error', (err, _req, _res) => {
            console.log('proxy error', err);
          });
        }
      },
      // ... Keep other proxies if needed, but Middleware handles Quote/Search now.
      '/api/yahoo-quote-summary': {
        target: 'https://query1.finance.yahoo.com',
        changeOrigin: true,
        rewrite: (path) => {
          const url = new URL(path, 'http://localhost');
          const s = url.searchParams.get('symbol');
          const m = url.searchParams.get('modules');
          return `/v10/finance/quoteSummary/${s}?modules=${m}`;
        }
      },
      // Frankfurter Exchange Rate API Proxy (CORS bypass)
      '/api/frankfurter': {
        target: 'https://api.frankfurter.app',
        changeOrigin: true,
        rewrite: (path) => path.replace('/api/frankfurter', ''),
      }
    },
  },
})
