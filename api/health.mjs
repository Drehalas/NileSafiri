import { SOW_ESCROW_SCENARIOS } from '@nilesafiri/ai-agent';

export default function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(
    JSON.stringify({
      ok: true,
      service: 'nilesafiri-pay-testnet',
      network: process.env.STELLAR_NETWORK ?? 'TESTNET',
      scenarios: Object.keys(SOW_ESCROW_SCENARIOS),
      timestamp: new Date().toISOString(),
    }),
  );
}
