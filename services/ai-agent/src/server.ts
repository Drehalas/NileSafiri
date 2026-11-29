import { createServer } from 'node:http';
import { SOW_ESCROW_SCENARIOS, evaluateEscrowEvidence } from './index.js';
import type { EscrowEvaluationInput } from './types.js';

const PORT = Number(process.env.AI_AGENT_PORT ?? 4020);

const server = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'nilesafiri-ai-agent', scenarios: Object.keys(SOW_ESCROW_SCENARIOS) }));
    return;
  }

  if (req.method === 'POST' && req.url === '/evaluate') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
    });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body) as EscrowEvaluationInput;
        const verdict = evaluateEscrowEvidence(payload);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, verdict }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Invalid payload' }));
      }
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'Not found' }));
});

server.listen(PORT, () => {
  console.log(`NileSafiri AI Escrow Agent listening on http://localhost:${PORT}`);
});
