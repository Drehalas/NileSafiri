import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  NileSafiriWalletConnector,
  SorobanEscrowClient,
  authenticateSep10Stub,
  buildSep7PaymentLink,
  generatePaymentQrMatrix,
  getCorridorQuote,
  initiateSep24InteractiveFlowStub,
  submitDirectPayment,
} from './index.js';

describe('@nilesafiri/sdk', () => {
  it('computes Europe -> Türkiye -> Kenya corridor quote matching SOW rate (~147 KES/EUR)', () => {
    const quote = getCorridorQuote({
      sourceAsset: 'EURC',
      destinationAsset: 'KES',
      sendAmount: 500,
    });
    assert.equal(quote.routeDisplay, 'EUR → TRY → KES');
    assert.equal(quote.exchangeRate, 147);
    assert.equal(quote.estimatedReceiveAmount, 73500);
    assert.equal(quote.networkFeeXlm, '0.00001');
  });

  it('builds valid SEP-0007 payment links and 21x21 QR matrix', () => {
    const uri = buildSep7PaymentLink({
      destination: 'GDQ7NILESAFIRIRECIPIENT00000000000000000000000000000K3LM',
      amount: 500,
      assetCode: 'EURC',
      memo: 'Invoice-0142',
    });
    assert.ok(uri.startsWith('web+stellar:pay?'));
    assert.ok(uri.includes('asset_code=EURC'));

    const qr = generatePaymentQrMatrix(uri);
    assert.equal(qr.length, 21);
    assert.equal(qr[0].length, 21);
    assert.equal(qr[0][0], true);
  });

  it('connects wallet and builds Soroban partial_release & create_escrow descriptors', async () => {
    const connector = new NileSafiriWalletConnector('TESTNET');
    const wallet = await connector.connect('freighter');
    assert.equal(wallet.shortAddress, 'GBX4...7QZ2');

    const client = new SorobanEscrowClient();
    const createTx = client.buildCreateEscrowInvocation({
      buyer: wallet.publicKey,
      seller: 'GCKSELLER0000000000000000000000000000000000000000000W9PA',
      asset: 'USDC',
      amount: 1200,
      deadlineIso: '2026-11-30T00:00:00Z',
      deliveryConditions: 'Goods delivered in Kampala with signed receipt',
    });
    assert.equal(createTx.method, 'create_escrow');
    assert.equal(createTx.args.amount, 12_000_000_000);

    const partialTx = client.buildPartialReleaseInvocation({
      escrowId: 142,
      attestor: 'GAT7NILESAFIRIATTESTOR0000000000000000000000000000002XQ1',
      sellerAmount: 900,
      verdictHash: 'a'.repeat(64),
    });
    assert.equal(partialTx.method, 'partial_release');
    assert.equal(partialTx.args.seller_amount, 9_000_000_000);
  });

  it('supports direct payment submission and SEP-10/24 anchor stubs', async () => {
    const payment = await submitDirectPayment({
      sender: 'GBX4...7QZ2',
      recipient: 'GDQ...K3LM',
      sourceAsset: 'EURC',
      destinationAsset: 'KES',
      sendAmount: 500,
    });
    assert.equal(payment.mode, 'direct');
    assert.ok(payment.explorerUrl.includes('stellar.expert/explorer/testnet/tx/'));

    const auth = await authenticateSep10Stub({ account: 'GBX4...7QZ2' });
    const sep24 = await initiateSep24InteractiveFlowStub({
      type: 'withdraw',
      assetCode: 'KES',
      amount: 73500,
      jwtToken: auth.jwtToken,
    });
    assert.equal(sep24.type, 'withdraw');
    assert.ok(sep24.interactiveUrl.includes('transaction_id='));
  });
});
