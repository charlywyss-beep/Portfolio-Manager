const EARNINGS_TICKER_MAP = {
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

function mapToZacksTicker(sym) {
    const upper = sym.toUpperCase();
    if (EARNINGS_TICKER_MAP[upper]) return EARNINGS_TICKER_MAP[upper];
    if (/^[A-Z]{1,5}-[A-Z]$/.test(upper)) return upper.replace('-', '.');
    return upper;
}

function parseZacksDate(entry) {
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
}

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
    if (req.method === 'OPTIONS') {
        res.status(200).end();
        return;
    }

    const symbolsParam = String(req.query?.symbols || req.query?.symbol || '');
    const rawSymbols = symbolsParam.split(',').map(s => s.trim()).filter(Boolean);
    if (rawSymbols.length === 0) {
        res.status(200).json({ earnings: {} });
        return;
    }

    const zacksToOriginals = new Map();
    for (const orig of rawSymbols) {
        const zt = mapToZacksTicker(orig);
        if (/\.[A-Z]{2,3}$/.test(zt)) continue;
        if (!zacksToOriginals.has(zt)) zacksToOriginals.set(zt, []);
        zacksToOriginals.get(zt).push(orig);
    }

    const uniqueZacks = Array.from(zacksToOriginals.keys());
    const earnings = {};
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
            const data = await r.json();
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
            // ignore chunk error
        }
    }

    res.status(200).json({ earnings });
}
