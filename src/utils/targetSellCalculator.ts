import { convertToCHF } from './currency';
import { isSpotCryptoSymbol } from './market';
import { isLikelyEtf } from './stockMetadata';
import { applyBrokerFeePreset, findBrokerFeePreset, type SimulatorFeesConfig } from './brokerFees';

export const TARGET_SELL_TRANSFER_KEY = 'finanz_rechner_target_sell_transfer';

export interface TargetSellFees {
    courtagePercent: number;
    courtageMin: number;
    stampDutyPercent: number;
    exchangeFee: number;
    fxMarkupPercent?: number;
    feeCurrency: 'CHF' | 'NATIVE';
}

export interface TargetSellTransferPayload {
    ts: number;
    stockId: string;
    positionId: string;
    name: string;
    symbol: string;
    isin: string;
    currency: string; // Normalized display currency: CHF, EUR, USD, GBP
    rawCurrency: string;
    type: 'stock' | 'etf' | 'metal' | 'crypto';
    distributionPolicy: 'distributing' | 'accumulating';
    frequency?: 'annually' | 'semi-annually' | 'quarterly' | 'monthly';
    shares: number;
    buyPrice: number;
    sellPrice?: number;
    action?: 'buy' | 'buyMore' | 'sell' | 'partialSell';
    dividendPerShare: number; // Annual gross dividend per share in display currency
    taxRate: number; // Withholding tax % (e.g. 26.375, 15, 0)
    broker?: string;
    onlyIfTargetMode?: boolean;
    purchaseId?: string;
    useLatestPurchase?: boolean;
    fees: TargetSellFees;
}

export interface TradeLegCHFResult {
    volumeNative: number;
    volumeCHF: number;
    feesCHF: number;
    netCHF: number;
    baseRateToCHF: number;
    effectiveRateToCHF: number;
}

export interface TargetSellSolution {
    investTotalCHF: number;
    buyVolumeCHF: number;
    buyFeesCHF: number;
    sellVolumeCHF: number;
    sellFeesCHF: number;
    totalFeesCHF: number;
    targetSellPrice: number;
    priceGainPct: number;
    netProceedsCHF: number;
    dividendsReceivedCHF: number;
    dividendsGrossCHF: number;
    totalEndValueCHF: number;
    netProfitCHF: number;
    actualReturnPct: number;
    coveredByDividendOnly: boolean;
    buyEffectiveRateToCHF: number;
    sellEffectiveRateToCHF: number;
    fxImpactCHF: number;
    breakEvenPrice: number;
}

export const isForeignExchangeForAsset = (asset: {
    currency?: string;
    symbol?: string;
} | null | undefined): boolean => {
    if (!asset) return false;
    const sym = (asset.symbol || '').toUpperCase().trim();
    const curr = (asset.currency || '').toUpperCase().trim();
    if (sym.endsWith('.SW') || sym.endsWith('.VX') || sym.endsWith('.S')) return false;
    if (sym.includes('.')) return true;
    return curr !== '' && curr !== 'CHF';
};

export const getStampDutyPercentForAsset = (asset: {
    currency?: string;
    symbol?: string;
    isin?: string;
    name?: string;
    type?: string;
} | null | undefined): number => {
    if (!asset) return 0.075;
    if (isSpotCryptoSymbol(asset.symbol || '')) return 0;
    const curr = (asset.currency || '').toUpperCase();
    const sym = (asset.symbol || '').toUpperCase();
    const isin = (asset.isin || '').toUpperCase();
    const isEtf = asset.type?.toLowerCase() === 'etf' || isLikelyEtf({
        symbol: asset.symbol || '',
        name: asset.name || '',
        type: (asset.type === 'etf' || asset.type === 'stock') ? asset.type : undefined,
        isin: asset.isin
    });
    // UK Stamp Duty (0.50 % UK + 0.15 % CH = 0.65 %) gilt nur für echte UK-Aktien (ISIN GB...),
    // NICHT für ETFs (z. B. irische UCITS-ETFs wie VWRA.L mit ISIN IE...)
    const hasNonUkIsin = isin.length >= 2 && !isin.startsWith('GB');
    const isUKShare = !isEtf && !hasNonUkIsin && (isin.startsWith('GB') || curr === 'GBP' || sym.endsWith('.L'));
    if (isUKShare) return 0.65;
    // Schweizer Umsatzabgabe richtet sich nach dem Emittenten-Domizil (ISIN):
    // CH / LI = 0.075 % Inland, alle anderen ISINs (z. B. IE..., LU..., US...) = 0.15 % Ausland (auch an der SIX in CHF)
    if (isin.length >= 2) {
        if (isin.startsWith('CH') || isin.startsWith('LI')) return 0.075;
        return 0.15;
    }
    if (curr !== 'CHF' && curr !== '') return 0.15;
    return 0.075;
};

export const resolveTargetFeesForAsset = (params: {
    broker?: string | null;
    asset?: {
        currency?: string;
        symbol?: string;
        isin?: string;
        name?: string;
        type?: string;
    } | null;
    fallbackFees: SimulatorFeesConfig;
    isCrypto?: boolean;
}): { fees: TargetSellFees; brokerLabel: string } => {
    const { broker, asset, fallbackFees } = params;
    const isCrypto = params.isCrypto ?? (asset ? isSpotCryptoSymbol(asset.symbol || '') : false);
    const defaultStampDuty = isCrypto ? 0 : getStampDutyPercentForAsset(asset);
    const isForeignExchange = isForeignExchangeForAsset(asset);
    const preset = findBrokerFeePreset(broker);

    if (preset) {
        const applied = applyBrokerFeePreset(preset.name, fallbackFees, {
            isCrypto,
            defaultStampDuty,
            isForeignExchange
        });
        if (applied) {
            return {
                brokerLabel: preset.name,
                fees: {
                    courtagePercent: applied.courtagePercent,
                    courtageMin: applied.courtageMin,
                    stampDutyPercent: applied.stampDutyPercent,
                    exchangeFee: applied.exchangeFee,
                    fxMarkupPercent: applied.fxMarkupPercent || 0,
                    feeCurrency: applied.feeCurrency || 'CHF'
                }
            };
        }
    }

    if (isCrypto) {
        return {
            brokerLabel: (broker || '').trim() || 'Krypto',
            fees: {
                courtagePercent: 0.25,
                courtageMin: 0,
                stampDutyPercent: 0,
                exchangeFee: 0,
                fxMarkupPercent: 0,
                feeCurrency: 'CHF'
            }
        };
    }

    return {
        brokerLabel: (broker || '').trim(),
        fees: {
            courtagePercent: fallbackFees.courtagePercent,
            courtageMin: fallbackFees.courtageMin,
            stampDutyPercent: defaultStampDuty,
            exchangeFee: fallbackFees.exchangeFee,
            fxMarkupPercent: fallbackFees.fxMarkupPercent || 0,
            feeCurrency: fallbackFees.feeCurrency || 'CHF'
        }
    };
};

export const formatFeeSummaryShort = (
    fees: TargetSellFees,
    brokerLabel?: string,
    currency = 'CHF'
): string => {
    const feeCur = fees.feeCurrency === 'NATIVE' ? currency : 'CHF';
    const parts: string[] = [];
    if (brokerLabel) parts.push(brokerLabel);
    if (fees.courtagePercent > 0) {
        parts.push(`${fees.courtagePercent} %`);
    } else if (fees.courtageMin > 0) {
        parts.push(`Fix ${fees.courtageMin} ${feeCur}`);
    } else if (fees.exchangeFee > 0) {
        parts.push(`Fix ${fees.exchangeFee} ${feeCur}`);
    }
    if (fees.stampDutyPercent > 0) {
        parts.push(`${fees.stampDutyPercent} %`);
    }
    return parts.join(' · ') || '0 CHF';
};

function solvePriceForNetProceedsCHF(params: {
    requiredNetProceedsCHF: number;
    shares: number;
    buyPrice: number;
    currency: string;
    rates: Record<string, number>;
    fees: TargetSellFees;
}): number {
    const { requiredNetProceedsCHF, shares, buyPrice, currency, rates, fees } = params;
    if (requiredNetProceedsCHF <= 0) return 0;
    let lo = 0;
    let hi = Math.max(buyPrice * 2, 10);
    let guard = 0;
    while (
        calcTradeLegCHF({ side: 'sell', shares, price: hi, currency, rates, fees }).netCHF < requiredNetProceedsCHF &&
        guard < 60
    ) {
        hi *= 2;
        guard += 1;
    }
    for (let i = 0; i < 64; i++) {
        const mid = (lo + hi) / 2;
        const midNet = calcTradeLegCHF({ side: 'sell', shares, price: mid, currency, rates, fees }).netCHF;
        if (midNet < requiredNetProceedsCHF) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    return hi;
}

export function calcTradeLegCHF(params: {
    side: 'buy' | 'sell';
    shares: number;
    price: number;
    currency: string;
    rates: Record<string, number>;
    fees: TargetSellFees;
    fxRateOverride?: number;
}): TradeLegCHFResult {
    const { side, shares, price, currency, rates, fees, fxRateOverride } = params;
    const displayCurrency = currency === 'GBp' ? 'GBP' : (currency || 'CHF');
    const safeShares = Math.max(0, Number.isFinite(shares) ? shares : 0);
    const safePrice = Math.max(0, Number.isFinite(price) ? price : 0);
    const volumeNative = safeShares * safePrice;

    const hasFxOverride = displayCurrency !== 'CHF' && typeof fxRateOverride === 'number' && Number.isFinite(fxRateOverride) && fxRateOverride > 0;
    const baseRateToCHF = displayCurrency === 'CHF'
        ? 1
        : hasFxOverride
            ? fxRateOverride
            : convertToCHF(1, displayCurrency, rates);
    const fxMarkup = Math.max(0, fees.fxMarkupPercent || 0) / 100;
    const effectiveRateToCHF = displayCurrency === 'CHF'
        ? 1
        : hasFxOverride
            ? fxRateOverride
            : side === 'buy'
                ? baseRateToCHF * (1 + fxMarkup)
                : baseRateToCHF * (1 - fxMarkup);

    const volumeCHF = volumeNative * effectiveRateToCHF;

    const courtagePct = Math.max(0, fees.courtagePercent || 0) / 100;
    const courtageMin = Math.max(0, fees.courtageMin || 0);
    const stampPct = Math.max(0, fees.stampDutyPercent || 0) / 100;
    const exchangeFee = Math.max(0, fees.exchangeFee || 0);

    let feesCHF = 0;
    if (safeShares > 0 && safePrice > 0) {
        if (fees.feeCurrency === 'NATIVE' && displayCurrency !== 'CHF') {
            const courtageNative = Math.max(volumeNative * courtagePct, courtageMin);
            const stampNative = volumeNative * stampPct;
            const totalFeesNative = courtageNative + stampNative + exchangeFee;
            feesCHF = totalFeesNative * baseRateToCHF;
        } else {
            const courtageCHF = Math.max(volumeCHF * courtagePct, courtageMin);
            const stampCHF = volumeCHF * stampPct;
            feesCHF = courtageCHF + stampCHF + exchangeFee;
        }
    }

    const netCHF = side === 'buy' ? volumeCHF + feesCHF : volumeCHF - feesCHF;

    return {
        volumeNative,
        volumeCHF,
        feesCHF,
        netCHF,
        baseRateToCHF,
        effectiveRateToCHF
    };
}

export function solveTargetSellPrice(params: {
    shares: number;
    buyPrice: number;
    currency: string;
    rates: Record<string, number>;
    fees: TargetSellFees;
    targetReturnPct: number;
    annualDividendCHFNet: number;
    annualDividendCHFGross: number;
    includeDividend: boolean;
    dividendYears: number;
    buyFxRate?: number;
}): TargetSellSolution | null {
    const {
        shares,
        buyPrice,
        currency,
        rates,
        fees,
        targetReturnPct,
        annualDividendCHFNet,
        annualDividendCHFGross,
        includeDividend,
        dividendYears,
        buyFxRate
    } = params;

    if (!(shares > 0) || !(buyPrice > 0) || !Number.isFinite(targetReturnPct)) {
        return null;
    }

    const buyLeg = calcTradeLegCHF({
        side: 'buy',
        shares,
        price: buyPrice,
        currency,
        rates,
        fees,
        fxRateOverride: buyFxRate
    });

    const investTotalCHF = buyLeg.netCHF;
    if (!(investTotalCHF > 0)) return null;

    const years = includeDividend ? Math.max(0, dividendYears) : 0;
    const dividendsReceivedCHF = includeDividend ? Math.max(0, annualDividendCHFNet) * years : 0;
    const dividendsGrossCHF = includeDividend ? Math.max(0, annualDividendCHFGross) * years : 0;

    const targetTotalEndValueCHF = investTotalCHF * (1 + targetReturnPct / 100);
    const requiredNetProceedsCHF = targetTotalEndValueCHF - dividendsReceivedCHF;

    let targetSellPrice = 0;
    let coveredByDividendOnly = false;

    if (requiredNetProceedsCHF <= 0) {
        coveredByDividendOnly = true;
        targetSellPrice = 0;
    } else {
        targetSellPrice = solvePriceForNetProceedsCHF({
            requiredNetProceedsCHF,
            shares,
            buyPrice,
            currency,
            rates,
            fees
        });
    }

    const breakEvenPrice = solvePriceForNetProceedsCHF({
        requiredNetProceedsCHF: investTotalCHF - dividendsReceivedCHF,
        shares,
        buyPrice,
        currency,
        rates,
        fees
    });

    const sellLeg = calcTradeLegCHF({
        side: 'sell',
        shares,
        price: targetSellPrice,
        currency,
        rates,
        fees
    });

    const totalFeesCHF = buyLeg.feesCHF + sellLeg.feesCHF;
    const totalEndValueCHF = sellLeg.netCHF + dividendsReceivedCHF;
    const netProfitCHF = totalEndValueCHF - investTotalCHF;
    const actualReturnPct = investTotalCHF > 0 ? (netProfitCHF / investTotalCHF) * 100 : 0;
    const priceGainPct = buyPrice > 0 ? ((targetSellPrice - buyPrice) / buyPrice) * 100 : 0;
    const fxImpactCHF = buyLeg.volumeNative * (sellLeg.effectiveRateToCHF - buyLeg.effectiveRateToCHF);

    return {
        investTotalCHF,
        buyVolumeCHF: buyLeg.volumeCHF,
        buyFeesCHF: buyLeg.feesCHF,
        sellVolumeCHF: sellLeg.volumeCHF,
        sellFeesCHF: sellLeg.feesCHF,
        totalFeesCHF,
        targetSellPrice,
        priceGainPct,
        netProceedsCHF: sellLeg.netCHF,
        dividendsReceivedCHF,
        dividendsGrossCHF,
        totalEndValueCHF,
        netProfitCHF,
        actualReturnPct,
        coveredByDividendOnly,
        buyEffectiveRateToCHF: buyLeg.effectiveRateToCHF,
        sellEffectiveRateToCHF: sellLeg.effectiveRateToCHF,
        fxImpactCHF,
        breakEvenPrice
    };
}

export function evaluateTargetSellAtPrice(params: {
    shares: number;
    buyPrice: number;
    sellPrice: number;
    currency: string;
    rates: Record<string, number>;
    fees: TargetSellFees;
    annualDividendCHFNet: number;
    annualDividendCHFGross: number;
    includeDividend: boolean;
    dividendYears: number;
    buyFxRate?: number;
}): TargetSellSolution | null {
    const {
        shares,
        buyPrice,
        sellPrice,
        currency,
        rates,
        fees,
        annualDividendCHFNet,
        annualDividendCHFGross,
        includeDividend,
        dividendYears,
        buyFxRate
    } = params;

    if (!(shares > 0) || !(buyPrice > 0) || !(sellPrice > 0) || !Number.isFinite(sellPrice)) {
        return null;
    }

    const buyLeg = calcTradeLegCHF({
        side: 'buy',
        shares,
        price: buyPrice,
        currency,
        rates,
        fees,
        fxRateOverride: buyFxRate
    });
    const investTotalCHF = buyLeg.netCHF;
    if (!(investTotalCHF > 0)) return null;

    const sellLeg = calcTradeLegCHF({
        side: 'sell',
        shares,
        price: sellPrice,
        currency,
        rates,
        fees
    });

    const years = includeDividend ? Math.max(0, dividendYears) : 0;
    const dividendsReceivedCHF = includeDividend ? Math.max(0, annualDividendCHFNet) * years : 0;
    const dividendsGrossCHF = includeDividend ? Math.max(0, annualDividendCHFGross) * years : 0;

    const breakEvenPrice = solvePriceForNetProceedsCHF({
        requiredNetProceedsCHF: investTotalCHF - dividendsReceivedCHF,
        shares,
        buyPrice,
        currency,
        rates,
        fees
    });

    const totalFeesCHF = buyLeg.feesCHF + sellLeg.feesCHF;
    const totalEndValueCHF = sellLeg.netCHF + dividendsReceivedCHF;
    const netProfitCHF = totalEndValueCHF - investTotalCHF;
    const actualReturnPct = investTotalCHF > 0 ? (netProfitCHF / investTotalCHF) * 100 : 0;
    const priceGainPct = buyPrice > 0 ? ((sellPrice - buyPrice) / buyPrice) * 100 : 0;
    const fxImpactCHF = buyLeg.volumeNative * (sellLeg.effectiveRateToCHF - buyLeg.effectiveRateToCHF);

    return {
        investTotalCHF,
        buyVolumeCHF: buyLeg.volumeCHF,
        buyFeesCHF: buyLeg.feesCHF,
        sellVolumeCHF: sellLeg.volumeCHF,
        sellFeesCHF: sellLeg.feesCHF,
        totalFeesCHF,
        targetSellPrice: sellPrice,
        priceGainPct,
        netProceedsCHF: sellLeg.netCHF,
        dividendsReceivedCHF,
        dividendsGrossCHF,
        totalEndValueCHF,
        netProfitCHF,
        actualReturnPct,
        coveredByDividendOnly: false,
        buyEffectiveRateToCHF: buyLeg.effectiveRateToCHF,
        sellEffectiveRateToCHF: sellLeg.effectiveRateToCHF,
        fxImpactCHF,
        breakEvenPrice
    };
}
