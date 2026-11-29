import {
  SOW_ESCROW_SCENARIOS,
  createEd25519AttestorSigner,
  evaluateEscrowEvidence,
} from '@nilesafiri/ai-agent';

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string' && req.body.trim().length > 0) {
    return JSON.parse(req.body);
  }
  let raw = '';
  for await (const chunk of req) {
    raw += chunk.toString();
  }
  return raw.trim().length > 0 ? JSON.parse(raw) : {};
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  // GET /api/evaluate?scenario=escrow_0142_partial returns a live signed SOW scenario verdict
  if (req.method === 'GET') {
    const url = new URL(req.url ?? '/api/evaluate', 'http://localhost');
    const key = url.searchParams.get('scenario') ?? 'escrow_0142_partial';
    const scenario = SOW_ESCROW_SCENARIOS[key];
    if (!scenario) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, error: `Unknown scenario: ${key}` }));
      return;
    }

    const verdict = evaluateEscrowEvidence(scenario);
    const signer = await createEd25519AttestorSigner();
    const ed25519Signature = await signer.signVerdict(verdict);

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        ok: true,
        scenario: key,
        verdict: {
          ...verdict,
          ed25519PublicKey: signer.publicKeyHex,
          ed25519Signature,
        },
      }),
    );
    return;
  }

  if (req.method === 'POST') {
    try {
      const payload = await readJsonBody(req);
      if (!payload || !payload.escrowId || typeof payload.totalAmount !== 'number') {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(
          JSON.stringify({
            ok: false,
            error: 'Missing required fields: escrowId and numeric totalAmount',
          }),
        );
        return;
      }

      const verdict = evaluateEscrowEvidence(payload);
      const signer = await createEd25519AttestorSigner();
      const ed25519Signature = await signer.signVerdict(verdict);

      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          ok: true,
          verdict: {
            ...verdict,
            ed25519PublicKey: signer.publicKeyHex,
            ed25519Signature,
          },
        }),
      );
      return;
    } catch (err) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : 'Invalid JSON request body',
        }),
      );
      return;
    }
  }

  res.statusCode = 405;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
}
