export interface BrokerFeePreset {
    /** Canonical display name shown in dropdowns */
    name: string;
    /** Lowercase aliases recognized when typing or loading stored positions/orders */
    aliases: string[];
    /** Broker category */
    category: 'bank' | 'broker' | 'crypto';
    /** Percentage courtage / trading fee (home / Swiss exchange) */
    courtagePercent: number;
    /** Optional percentage courtage for foreign exchanges (e.g. LSE / Xetra / US) */
    foreignCourtagePercent?: number;
    /** Minimum courtage in CHF (acts as flat fee when courtagePercent === 0) */
    courtageMin: number;
    /** Typical fixed exchange / real-time / handling fee in CHF */
    exchangeFee: number;
    /** Typical FX currency conversion markup in % (applies to non-CHF securities) */
    fxMarkupPercent: number;
    /** Whether Swiss federal stamp duty (0.075% CH / 0.15% Ausland / 0.65% UK+CH) applies */
    chargesSwissStampDuty: boolean;
    /** Compact tariff label shown in dropdown rows (no parentheses) */
    shortLabel: string;
    /** Short explanatory badge shown when preset is active (no parentheses) */
    detailLabel: string;
    /** Whether to include in default A-Z dropdown list */
    showInDefaultList?: boolean;
}

export interface SimulatorFeesConfig {
    courtagePercent: number;
    courtageMin: number;
    stampDutyPercent: number;
    exchangeFee: number;
    showAdvanced: boolean;
    fxMarkupPercent?: number;
    feeCurrency: 'CHF' | 'NATIVE';
}

/**
 * Standard Online-Trading-Tarife (Schweiz & internationale Broker + Krypto).
 * Werte orientieren sich an den aktuellen E-Banking- / Online-Konditionen
 * (SIX Swiss Exchange bzw. Spot-Trading) und können im Rechner jederzeit
 * manuell überschrieben werden.
 */
export const BROKER_FEE_PRESETS: BrokerFeePreset[] = [
    {
        name: 'Bank Cler',
        aliases: ['bank cler', 'cler', 'zak', 'zak invest'],
        category: 'bank',
        courtagePercent: 0,
        courtageMin: 30,
        exchangeFee: 0,
        fxMarkupPercent: 1.25,
        chargesSwissStampDuty: true,
        shortLabel: 'Fix 30 CHF',
        detailLabel: 'Easy-Trading Fix-Courtage 30.00 CHF',
        showInDefaultList: true
    },
    {
        name: 'Bitvavo',
        aliases: ['bitvavo'],
        category: 'crypto',
        courtagePercent: 0.25,
        courtageMin: 0,
        exchangeFee: 0,
        fxMarkupPercent: 0,
        chargesSwissStampDuty: false,
        shortLabel: '0.25 % Krypto',
        detailLabel: 'Krypto Taker 0.25 % · ohne Stempelsteuer',
        showInDefaultList: true
    },
    {
        name: 'Cash',
        aliases: ['cash', 'cash.ch', 'cash banking', 'cash - bank zweiplus', 'cash bank zweiplus', 'bank zweiplus', 'zweiplus'],
        category: 'bank',
        courtagePercent: 0,
        courtageMin: 29,
        exchangeFee: 0,
        fxMarkupPercent: 0.95,
        chargesSwissStampDuty: true,
        shortLabel: 'Fix 29 CHF',
        detailLabel: 'E-Banking Fix-Courtage 29.00 CHF · alle Volumen',
        showInDefaultList: true
    },
    {
        name: 'Coinbase',
        aliases: ['coinbase', 'coinbase advanced'],
        category: 'crypto',
        courtagePercent: 0.50,
        courtageMin: 0,
        exchangeFee: 0,
        fxMarkupPercent: 0,
        chargesSwissStampDuty: false,
        shortLabel: '0.50 % Krypto',
        detailLabel: 'Coinbase Advanced 0.50 % · ohne Stempelsteuer',
        showInDefaultList: true
    },
    {
        name: 'Credit Suisse',
        aliases: ['credit suisse', 'cs'],
        category: 'bank',
        courtagePercent: 0.75,
        courtageMin: 50,
        exchangeFee: 0,
        fxMarkupPercent: 1.5,
        chargesSwissStampDuty: true,
        shortLabel: '0.75 % · Min. 50 CHF',
        detailLabel: 'Online-Tarif 0.75 % · Min. 50.00 CHF',
        showInDefaultList: false
    },
    {
        name: 'DEGIRO',
        aliases: ['degiro', 'flatex degiro'],
        category: 'broker',
        courtagePercent: 0,
        courtageMin: 5,
        exchangeFee: 1,
        fxMarkupPercent: 0.25,
        chargesSwissStampDuty: false,
        shortLabel: 'Fix 6 CHF',
        detailLabel: 'Fix 5.00 CHF + 1.00 CHF Spesen · ohne CH-Stempel',
        showInDefaultList: true
    },
    {
        name: 'Interactive Brokers',
        aliases: ['interactive brokers', 'ibkr', 'ib'],
        category: 'broker',
        courtagePercent: 0.05,
        courtageMin: 1.5,
        exchangeFee: 0,
        fxMarkupPercent: 0,
        chargesSwissStampDuty: false,
        shortLabel: '0.05 % · Min. 1.50 CHF',
        detailLabel: 'Tiered 0.05 % · Min. 1.50 CHF · ohne CH-Stempel',
        showInDefaultList: true
    },
    {
        name: 'Kraken',
        aliases: ['kraken', 'kraken pro'],
        category: 'crypto',
        courtagePercent: 0.25,
        courtageMin: 0,
        exchangeFee: 0,
        fxMarkupPercent: 0,
        chargesSwissStampDuty: false,
        shortLabel: '0.25 % Krypto',
        detailLabel: 'Kraken Pro Maker 0.25 % · ohne Stempelsteuer',
        showInDefaultList: true
    },
    {
        name: 'Migros Bank',
        aliases: ['migros bank', 'migros'],
        category: 'bank',
        courtagePercent: 0,
        courtageMin: 40,
        exchangeFee: 0,
        fxMarkupPercent: 1.0,
        chargesSwissStampDuty: true,
        shortLabel: 'Fix 40 CHF',
        detailLabel: 'Online-Trading Fix-Courtage 40.00 CHF',
        showInDefaultList: true
    },
    {
        name: 'Neon',
        aliases: ['neon', 'neon invest'],
        category: 'broker',
        courtagePercent: 0.50,
        courtageMin: 1,
        exchangeFee: 0,
        fxMarkupPercent: 0,
        chargesSwissStampDuty: true,
        shortLabel: '0.50 % · Min. 1 CHF',
        detailLabel: 'neon invest 0.50 % CH / ETF · Min. 1.00 CHF',
        showInDefaultList: true
    },
    {
        name: 'PostFinance',
        aliases: ['postfinance', 'postfinance e-trading', 'post finance'],
        category: 'bank',
        courtagePercent: 0.30,
        courtageMin: 20,
        exchangeFee: 0,
        fxMarkupPercent: 0.95,
        chargesSwissStampDuty: true,
        shortLabel: '0.30 % · Min. 20 CHF',
        detailLabel: 'E-Trading ca. 0.30 % · Min. 20.00 CHF',
        showInDefaultList: true
    },
    {
        name: 'Raiffeisen',
        aliases: ['raiffeisen', 'raiffeisenbank'],
        category: 'bank',
        courtagePercent: 0.50,
        foreignCourtagePercent: 0.75,
        courtageMin: 40,
        exchangeFee: 0,
        fxMarkupPercent: 2.0,
        chargesSwissStampDuty: true,
        shortLabel: '0.50 / 0.75 % · Min. 40',
        detailLabel: 'E-Banking 0.50 % CH · 0.75 % Ausland · Min. 40.00 CHF',
        showInDefaultList: true
    },
    {
        name: 'Relai',
        aliases: ['relai'],
        category: 'crypto',
        courtagePercent: 1.0,
        courtageMin: 0,
        exchangeFee: 0,
        fxMarkupPercent: 0,
        chargesSwissStampDuty: false,
        shortLabel: '1.00 % Krypto',
        detailLabel: 'Bitcoin-Gebühr 1.00 % · ohne Stempelsteuer',
        showInDefaultList: true
    },
    {
        name: 'Saxo Bank',
        aliases: ['saxo bank', 'saxo', 'saxo schweiz'],
        category: 'broker',
        courtagePercent: 0.08,
        courtageMin: 3,
        exchangeFee: 0,
        fxMarkupPercent: 0.25,
        chargesSwissStampDuty: true,
        shortLabel: '0.08 % · Min. 3 CHF',
        detailLabel: 'Classic 0.08 % · Min. 3.00 CHF · FX 0.25 %',
        showInDefaultList: true
    },
    {
        name: 'SwissBorg',
        aliases: ['swissborg', 'swiss borg'],
        category: 'crypto',
        courtagePercent: 0.99,
        courtageMin: 0,
        exchangeFee: 0,
        fxMarkupPercent: 0,
        chargesSwissStampDuty: false,
        shortLabel: '0.99 % Krypto',
        detailLabel: 'Standard-Gebühr 0.99 % · ohne Stempelsteuer',
        showInDefaultList: true
    },
    {
        name: 'Swissquote',
        aliases: ['swissquote', 'swissquote bank'],
        category: 'broker',
        courtagePercent: 0.30,
        courtageMin: 29,
        exchangeFee: 0.85,
        fxMarkupPercent: 0.95,
        chargesSwissStampDuty: true,
        shortLabel: '0.30 % · Min. 29 CHF',
        detailLabel: 'Online SIX ab 29.00 CHF + 0.85 CHF Echtzeit',
        showInDefaultList: true
    },
    {
        name: 'Trade Republic',
        aliases: ['trade republic', 'traderepublic'],
        category: 'broker',
        courtagePercent: 0,
        courtageMin: 0,
        exchangeFee: 1,
        fxMarkupPercent: 0,
        chargesSwissStampDuty: false,
        shortLabel: 'Fix 1 CHF',
        detailLabel: 'Fremdkostenpauschale 1.00 CHF · ohne CH-Stempel',
        showInDefaultList: true
    },
    {
        name: 'UBS',
        aliases: ['ubs', 'ubs key4', 'ubs switzerland'],
        category: 'bank',
        courtagePercent: 0.90,
        courtageMin: 40,
        exchangeFee: 0,
        fxMarkupPercent: 1.5,
        chargesSwissStampDuty: true,
        shortLabel: '0.90 % · Min. 40 CHF',
        detailLabel: 'E-Banking 0.90 % · Min. 40.00 CHF',
        showInDefaultList: true
    },
    {
        name: 'VZ Depotbank',
        aliases: ['vz depotbank', 'vz', 'vz finanzportal', 'vermögenszentrum'],
        category: 'bank',
        courtagePercent: 0.39,
        courtageMin: 39,
        exchangeFee: 0,
        fxMarkupPercent: 0.95,
        chargesSwissStampDuty: true,
        shortLabel: '0.39 % · Min. 39 CHF',
        detailLabel: 'Online-Tarif 0.39 % · Min. 39.00 CHF',
        showInDefaultList: true
    },
    {
        name: 'Yuh',
        aliases: ['yuh'],
        category: 'broker',
        courtagePercent: 0.50,
        courtageMin: 1,
        exchangeFee: 0,
        fxMarkupPercent: 0.95,
        chargesSwissStampDuty: true,
        shortLabel: '0.50 % · Min. 1 CHF',
        detailLabel: 'Pauschal 0.50 % · Min. 1.00 CHF · FX 0.95 %',
        showInDefaultList: true
    },
    {
        name: 'Zürcher Kantonalbank',
        aliases: ['zürcher kantonalbank', 'zkb', 'zuercher kantonalbank'],
        category: 'bank',
        courtagePercent: 0.50,
        courtageMin: 50,
        exchangeFee: 0,
        fxMarkupPercent: 1.25,
        chargesSwissStampDuty: true,
        shortLabel: '0.50 % · Min. 50 CHF',
        detailLabel: 'E-Banking 0.50 % · Min. 50.00 CHF',
        showInDefaultList: true
    }
];

const normalizeBrokerName = (value?: string | null): string =>
    (value || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Look up a broker fee preset by name or alias (case-insensitive). */
export const findBrokerFeePreset = (brokerName?: string | null): BrokerFeePreset | null => {
    const normalized = normalizeBrokerName(brokerName);
    if (!normalized) return null;
    for (const preset of BROKER_FEE_PRESETS) {
        if (normalizeBrokerName(preset.name) === normalized) return preset;
        if (preset.aliases.some(alias => alias === normalized)) return preset;
    }
    return null;
};

/** Returns true if the broker is a dedicated crypto platform. */
export const isCryptoBrokerName = (brokerName?: string | null): boolean => {
    const preset = findBrokerFeePreset(brokerName);
    return preset?.category === 'crypto';
};

/**
 * Default broker list sorted strictly alphabetically (A-Z, de-CH).
 */
export const DEFAULT_BROKER_LIST: string[] = BROKER_FEE_PRESETS
    .filter(p => p.showInDefaultList !== false)
    .map(p => p.name)
    .sort((a, b) => a.localeCompare(b, 'de-CH', { sensitivity: 'base' }));

/**
 * Merge default brokers with custom user brokers from positions/orders/simulations,
 * deduplicated case-insensitively and sorted alphabetically A-Z (de-CH).
 */
export const buildSortedBrokerList = (extraBrokers: Array<string | undefined | null> = []): string[] => {
    const byKey = new Map<string, string>();
    for (const name of DEFAULT_BROKER_LIST) {
        byKey.set(normalizeBrokerName(name), name);
    }
    for (const raw of extraBrokers) {
        const trimmed = (raw || '').trim();
        if (!trimmed) continue;
        const key = normalizeBrokerName(trimmed);
        // If it matches a canonical preset alias (e.g. "cash" -> "Cash"), keep canonical casing unless custom
        const preset = findBrokerFeePreset(trimmed);
        if (preset && preset.showInDefaultList !== false) {
            const canonicalKey = normalizeBrokerName(preset.name);
            if (!byKey.has(canonicalKey)) {
                byKey.set(canonicalKey, preset.name);
            }
            continue;
        }
        if (!byKey.has(key)) {
            byKey.set(key, trimmed);
        }
    }
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, 'de-CH', { sensitivity: 'base' }));
};

/**
 * Apply a broker's fee tariff onto the simulator fees config.
 * Returns null if the broker name has no known preset.
 */
export const applyBrokerFeePreset = (
    brokerName: string | undefined | null,
    currentFees: SimulatorFeesConfig,
    options: {
        isCrypto: boolean;
        defaultStampDuty: number;
        isForeignExchange?: boolean;
    }
): SimulatorFeesConfig | null => {
    const preset = findBrokerFeePreset(brokerName);
    if (!preset) return null;

    if (options.isCrypto) {
        // For spot crypto, never charge Swiss stamp duty or bank minimum fees
        const cryptoPct = preset.category === 'crypto' ? preset.courtagePercent : 0.25;
        return {
            ...currentFees,
            courtagePercent: cryptoPct,
            courtageMin: 0,
            stampDutyPercent: 0,
            exchangeFee: 0,
            fxMarkupPercent: 0,
            feeCurrency: 'CHF'
        };
    }

    const isForeign = options.isForeignExchange ?? (options.defaultStampDuty > 0.075);
    const resolvedCourtagePercent = (isForeign && preset.foreignCourtagePercent !== undefined)
        ? preset.foreignCourtagePercent
        : preset.courtagePercent;
    const nextStamp = preset.chargesSwissStampDuty ? options.defaultStampDuty : 0;
    return {
        ...currentFees,
        courtagePercent: resolvedCourtagePercent,
        courtageMin: preset.courtageMin,
        exchangeFee: preset.exchangeFee,
        fxMarkupPercent: preset.fxMarkupPercent,
        stampDutyPercent: nextStamp,
        feeCurrency: 'CHF'
    };
};

/**
 * Compute estimated CHF transaction fees for a given CHF volume and broker/fees config
 * (used e.g. when reactivating an order in the OrderBookModal).
 */
export const calculateOrderFeesCHF = (
    volumeCHF: number,
    options: {
        broker?: string;
        feesConfig?: {
            courtagePercent?: number;
            courtageMin?: number;
            stampDutyPercent?: number;
            exchangeFee?: number;
        };
        isCrypto?: boolean;
        defaultStampDuty?: number;
        forceBrokerPreset?: boolean;
    }
): { totalFeesCHF: number; feesConfig?: { courtagePercent: number; courtageMin: number; stampDutyPercent: number; exchangeFee: number } } | null => {
    if (!Number.isFinite(volumeCHF) || volumeCHF <= 0) return null;
    const preset = findBrokerFeePreset(options.broker);
    const existing = options.forceBrokerPreset ? undefined : options.feesConfig;

    let courtagePercent = existing?.courtagePercent ?? 0;
    let courtageMin = existing?.courtageMin ?? 0;
    let stampDutyPercent = existing?.stampDutyPercent ?? (options.defaultStampDuty ?? 0.075);
    let exchangeFee = existing?.exchangeFee ?? 0;

    // If order had stale 0-min fees on a known non-crypto broker (e.g. Cash before automatic tariff),
    // or user explicitly changed broker in Auftragsbuch -> Bearbeiten, apply the broker preset cleanly
    if (preset && !options.isCrypto && preset.category !== 'crypto') {
        const looksUnconfigured = Boolean(options.forceBrokerPreset) || !existing || (preset.courtageMin > 0 && (existing.courtageMin || 0) === 0);
        if (looksUnconfigured) {
            const isForeign = (options.defaultStampDuty ?? 0.075) > 0.075;
            courtagePercent = (isForeign && preset.foreignCourtagePercent !== undefined)
                ? preset.foreignCourtagePercent
                : preset.courtagePercent;
            courtageMin = preset.courtageMin;
            exchangeFee = preset.exchangeFee;
            stampDutyPercent = preset.chargesSwissStampDuty
                ? (existing?.stampDutyPercent && existing.stampDutyPercent > 0 ? existing.stampDutyPercent : (options.defaultStampDuty ?? 0.075))
                : 0;
        }
    } else if ((!existing || options.forceBrokerPreset) && preset && options.isCrypto) {
        courtagePercent = preset.category === 'crypto' ? preset.courtagePercent : 0.25;
        courtageMin = 0;
        stampDutyPercent = 0;
        exchangeFee = 0;
    } else if (!existing && !preset) {
        return null;
    }

    const calcCourtage = Math.max(volumeCHF * (courtagePercent / 100), courtageMin);
    const calcStamp = volumeCHF * (stampDutyPercent / 100);
    const totalFeesCHF = Number((calcCourtage + calcStamp + exchangeFee).toFixed(2));
    return {
        totalFeesCHF,
        feesConfig: {
            courtagePercent,
            courtageMin,
            stampDutyPercent,
            exchangeFee
        }
    };
};
