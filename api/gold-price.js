// Vercel Serverless Function: Real-time Gold Price Endpoint with multi-source fallback
// Returns today's Antam & UBS gold prices (per gram) in IDR
//
// Antam price must match the official Antam Logam Mulia price, because most
// users hold Antam bars and check logammulia.com. The Galeri24/Pegadaian feed
// only carries the Galeri 24 brand price plus a Pegadaian-counter Antam price,
// both different from official. So Antam is read first from feeds that mirror
// the official Logam Mulia price (hargaemas-com, then hargaemas-net), and the
// Galeri24 feed is used for UBS and as Antam fallback only.

const API_BASE = 'https://logam-mulia-api.iamutaki.workers.dev/api/prices';

async function fetchJson(url, timeoutMs) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'FinanceTrackingApp/1.0',
        Accept: 'application/json',
      },
    }).catch(() => null);
    if (!response || !response.ok) return null;
    return await response.json().catch(() => null);
  } finally {
    clearTimeout(timeoutId);
  }
}

function itemsOf(json) {
  return Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
}

// Official Antam price from a mirror feed: 1 gram row whose type mentions
// ANTAM, preferring a row that also carries a real buyback price.
function parseOfficialAntam(json) {
  let best = null;
  for (const item of itemsOf(json)) {
    const rawType = (item.materialType || item.title || item.name || item.brand || '')
      .toString()
      .toUpperCase();
    const weight = Number(item.weight) || 0;
    const sellPrice = Number(item.sellPrice || item.price || item.buy || item.harga || 0);
    const buybackPrice = Number(
      item.buybackPrice || item.buyback || item.sell || item.harga_buyback || 0
    );
    if (weight !== 1 || !rawType.includes('ANTAM') || sellPrice <= 2000000) continue;
    const candidate = {
      buy: sellPrice,
      sell: buybackPrice > 1000000 ? buybackPrice : Math.round(sellPrice * 0.89),
      hasBuyback: buybackPrice > 1000000,
    };
    if (!best || (candidate.hasBuyback && !best.hasBuyback)) best = candidate;
  }
  return best;
}

// Galeri24 feed: UBS price, plus Antam fallback ranked
// ANTAM exact > ANTAM NON PEGADAIAN > GALERI 24 brand.
function parseGaleri24(json) {
  let ubs = null;
  const antamByRank = [null, null, null];
  for (const item of itemsOf(json)) {
    const rawType = (item.materialType || item.title || item.name || item.brand || '')
      .toString()
      .toUpperCase();
    const weight = Number(item.weight) || 0;
    const sellPrice = Number(item.sellPrice || item.price || item.buy || item.harga || 0);
    const buybackPrice = Number(
      item.buybackPrice || item.buyback || item.sell || item.harga_buyback || 0
    );
    if (weight !== 1 || sellPrice <= 1000000) continue;
    const price = {
      buy: sellPrice,
      sell: buybackPrice > 1000000 ? buybackPrice : Math.round(sellPrice * 0.924),
    };
    if (rawType.includes('UBS')) ubs = price;
    else if (rawType === 'ANTAM') antamByRank[0] = price;
    else if (rawType.includes('ANTAM')) antamByRank[1] = antamByRank[1] || price;
    else if (rawType.includes('GALERI 24')) antamByRank[2] = antamByRank[2] || price;
  }
  return { ubs, antam: antamByRank.find(Boolean) || null };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=7200');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const defaultFallback = {
    antam: { buy: 2580000, sell: 2386000 },
    ubs: { buy: 2536000, sell: 2343000 },
    source: 'market-reference',
    last_updated: new Date().toISOString(),
  };

  try {
    const [hargaemasCom, hargaemasNet, galeri24] = await Promise.all([
      fetchJson(`${API_BASE}/hargaemas-com`, 4000),
      fetchJson(`${API_BASE}/hargaemas-net`, 4000),
      fetchJson(`${API_BASE}/galeri24`, 4000),
    ]);

    const officialAntam =
      parseOfficialAntam(hargaemasCom) || parseOfficialAntam(hargaemasNet);
    const galeri = parseGaleri24(galeri24);
    const antam = officialAntam || galeri.antam;
    const ubs = galeri.ubs;

    if (antam || ubs) {
      return res.status(200).json({
        antam: antam ? { buy: antam.buy, sell: antam.sell } : defaultFallback.antam,
        ubs: ubs
          ? { buy: ubs.buy, sell: ubs.sell }
          : antam
            ? { buy: Math.round(antam.buy * 0.982), sell: Math.round(antam.sell * 0.982) }
            : defaultFallback.ubs,
        source: officialAntam ? 'antam-official' : 'public-api',
        last_updated: new Date().toISOString(),
      });
    }
  } catch (err) {
    console.warn('Error fetching live gold price in serverless function:', err);
  }

  return res.status(200).json(defaultFallback);
}
