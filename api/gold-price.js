// Vercel Serverless Function: Real-time Gold Price Endpoint with multi-source fallback
// Returns today's Antam & UBS gold prices (per gram) in IDR

export default async function handler(req, res) {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Baseline standard fallback data (Actual current market price in IDR/gram)
  const defaultFallback = {
    antam: {
      buy: 2580000,
      sell: 2386000, // buyback
    },
    ubs: {
      buy: 2536000,
      sell: 2343000, // buyback
    },
    source: 'market-reference',
    last_updated: new Date().toISOString(),
  };

  try {
    // Real brand prices: Antam from harga-emas.net feed (butik Antam 1g),
    // UBS from Galeri24 feed (UBS row). Galeri 24 brand price is only a
    // last fallback and must never be labelled Antam when a real Antam
    // row exists.
    const fetchJson = async (url) => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4500);
      try {
        const r = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 FinanceTrackingApp/1.0', Accept: 'application/json' },
        }).catch(() => null);
        if (!r || !r.ok) return [];
        const json = await r.json();
        return Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
      } finally {
        clearTimeout(timeoutId);
      }
    };

    const [antamItems, galeriItems] = await Promise.all([
      fetchJson('https://logam-mulia-api.iamutaki.workers.dev/api/prices/hargaemas-net'),
      fetchJson('https://logam-mulia-api.iamutaki.workers.dev/api/prices/galeri24'),
    ]);

    let antamBuy = 0, antamSell = 0;       // real Antam row
    let antamAltBuy = 0, antamAltSell = 0; // ANTAM NON PEGADAIAN row
    let galeriBuy = 0, galeriSell = 0;     // Galeri 24 brand, last fallback
    let ubsBuy = 0, ubsSell = 0;

    for (const item of [...antamItems, ...galeriItems]) {
      const rawType = (item.materialType || item.title || item.name || item.brand || '').toString().toUpperCase();
      const weight = Number(item.weight) || 0;
      const sellPrice = Number(item.sellPrice || item.price || item.buy || item.harga || 0);
      const buybackPrice = Number(item.buybackPrice || item.buyback || item.sell || item.harga_buyback || 0);
      if (weight !== 1 || sellPrice <= 1000000) continue;
      if (rawType.includes('UBS')) {
        ubsBuy = sellPrice;
        ubsSell = buybackPrice || Math.round(sellPrice * 0.924);
      } else if (rawType.includes('ANTAM') && rawType.includes('NON PEGADAIAN')) {
        antamAltBuy = sellPrice;
        antamAltSell = buybackPrice || Math.round(sellPrice * 0.924);
      } else if (rawType.includes('ANTAM')) {
        if (antamBuy === 0) {
          antamBuy = sellPrice;
          antamSell = buybackPrice || Math.round(sellPrice * 0.924);
        }
      } else if (rawType.includes('GALERI 24')) {
        galeriBuy = sellPrice;
        galeriSell = buybackPrice || Math.round(sellPrice * 0.924);
      }
    }

    const finalAntamBuy = antamBuy || antamAltBuy || galeriBuy;
    const finalAntamSell = antamSell || antamAltSell || galeriSell;

    if (finalAntamBuy > 2000000 || ubsBuy > 2000000) {
      return res.status(200).json({
        antam: {
          buy: finalAntamBuy || defaultFallback.antam.buy,
          sell: finalAntamSell || defaultFallback.antam.sell,
        },
        ubs: {
          buy: ubsBuy || defaultFallback.ubs.buy,
          sell: ubsSell || defaultFallback.ubs.sell,
        },
        source: antamBuy ? 'antam-live' : 'public-api',
        last_updated: new Date().toISOString(),
      });
    }
  } catch (err) {
    console.warn('Error fetching live gold price in serverless function:', err);
  }

  // 2. Safe Fallback Return
  return res.status(200).json(defaultFallback);
}
