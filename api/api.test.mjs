import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import healthHandler from './health.mjs';
import evaluateHandler from './evaluate.mjs';

function createMockRes() {
  const headers = {};
  let body = '';
  return {
    statusCode: 200,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    end(chunk = '') {
      body += chunk;
    },
    json() {
      return JSON.parse(body);
    },
  };
}

describe('Vercel serverless API (/api/health & /api/evaluate)', () => {
  it('GET /api/health returns service status and SOW scenario keys', () => {
    const res = createMockRes();
    healthHandler({ method: 'GET', url: '/api/health' }, res);
    assert.equal(res.statusCode, 200);
    const data = res.json();
    assert.equal(data.ok, true);
    assert.ok(data.scenarios.includes('escrow_0142_partial'));
  });

  it('GET /api/evaluate?scenario=escrow_0142_partial returns signed 900/300 partial verdict', async () => {
    const res = createMockRes();
    await evaluateHandler(
      { method: 'GET', url: '/api/evaluate?scenario=escrow_0142_partial' },
      res,
    );
    assert.equal(res.statusCode, 200);
    const data = res.json();
    assert.equal(data.ok, true);
    assert.equal(data.verdict.decision, 'partial_release');
    assert.equal(data.verdict.sellerAmount, 900);
    assert.equal(data.verdict.buyerRefundAmount, 300);
    assert.equal(data.verdict.ed25519Signature.length, 128);
  });

  it('POST /api/evaluate evaluates custom escrow payload', async () => {
    const res = createMockRes();
    await evaluateHandler(
      {
        method: 'POST',
        url: '/api/evaluate',
        body: {
          escrowId: '0200',
          corridor: 'Germany → Kenya',
          asset: 'EURC',
          totalAmount: 600,
          deadlineLabel: '15 Dec 2026',
          deliveryConditions: 'Delivered in Nairobi',
          evidence: [
            {
              id: 'ev-1',
              fileName: 'Invoice.pdf',
              kind: 'invoice',
              parsedStatus: 'Parsed',
              extractedFacts: { orderedUnits: 10, unitPrice: 60 },
            },
            {
              id: 'ev-2',
              fileName: 'Shipping-doc.pdf',
              kind: 'shipping_doc',
              parsedStatus: 'Parsed',
              extractedFacts: { deliveredUnits: 10, destinationCity: 'Nairobi' },
            },
          ],
        },
      },
      res,
    );
    assert.equal(res.statusCode, 200);
    const data = res.json();
    assert.equal(data.verdict.decision, 'release');
    assert.equal(data.verdict.sellerAmount, 600);
  });
});
