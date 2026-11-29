/**
 * PaymentIntent ve Opacus Pay Adapter
 * Opacus Protocol uyumlu ödeme ve kanal işlemleri
 */

import { ethers } from 'ethers';

// OpacusPay Contract ABIs
const ESCROW_V2_ABI = [
  'function addRelayer() payable',
  'function getRelayerInfo(address relayer) view returns (tuple(uint256 bond, bool authorized, uint256 totalDatagrams, uint256 successCount, uint256 reputationScore, uint256 discountPercentage))',
  'function lockPayment(bytes32 escrowId, address payee, uint256 amount, bytes32 datagramHash, uint256 nonce) payable',
  'function getPayment(bytes32 escrowId) view returns (tuple(address payer, address payee, uint256 amount, bytes32 datagramHash, uint256 nonce, uint256 timestamp, bool settled))',
  'function settlePayment(bytes32 escrowId, bytes memory datagramPayload)',
  'function startStreamingSession(bytes32 sessionId, address payee, uint256 maxDatagrams, uint256 pricePerDatagram) payable',
  'function getSession(bytes32 sessionId) view returns (tuple(address payer, address payee, uint256 maxDatagrams, uint256 datagramsDelivered, uint256 pricePerDatagram, uint256 totalLocked, uint256 startTime, bool active))',
  'function addDatagramToSession(bytes32 sessionId, bytes32 datagramHash)',
  'function closeStreamingSession(bytes32 sessionId, bool useZKBatch)',
  'function settleWithZKProof(bytes32[] calldata escrowIds, bytes calldata zkProof)',
  'function updateRelayerReputation(address relayer, bool success, uint256 datagramsDelivered)',
  'function calculateDiscountedCost(address relayer, uint256 originalCost) view returns (uint256)',
  'function bytesPerMicroPayment() view returns (uint256)',
  'function nonces(address) view returns (uint256)',
];

const ERC20_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function mint(address to, uint256 amount) returns (bool)',
  'function decimals() view returns (uint8)',
];

export interface PaymentIntent {
  from: string;                  // Payer DID
  to: string;                    // Payee DID
  amount: string;                // En küçük birim (wei, gwei, satoshi)
  asset: AssetIdentifier;
  conditionType?: "immediate" | "escrow" | "streaming";
  escrowConditions?: EscrowCondition[];
  streamDuration?: number;
  purpose: string;
  relatedEventId?: string;
  expiresAt: number;
}

export interface AssetIdentifier {
  chainId: number;
  contractAddress?: string;
  symbol: string;
  decimals: number;
}

export interface EscrowCondition {
  type: "time" | "event" | "signature" | "oracle";
  parameter: any;
  required: boolean;
}

export interface PaymentChannel {
  id: string;
  participants: [string, string];
  asset: AssetIdentifier;
  totalDeposited: string;
  currentBalance: string;
  nonce: number;
  openedAt: number;
  expiresAt: number;
  status: "open" | "closing" | "closed";
}

export interface PaymentChannelUpdate {
  channelId: string;
  nonce: number;
  newBalance: string;
  payerSignature: string;
  payeeSignature?: string;
}

/**
 * OpacusPay Manager - Agent'ların mikro ödemelerini yönetir
 */
export class PaymentManager {
  private provider: ethers.JsonRpcProvider;
  private wallet: ethers.Wallet;
  private escrowContract: ethers.Contract;
  private usdcContract: ethers.Contract;
  private usedNonceKeys = new Set<string>();
  private usedDatagramHashes = new Set<string>();
  private settledEscrowIds = new Set<string>();

  constructor(config: {
    rpcUrl: string;
    escrowContract: string;
    usdcContract: string;
    privateKey?: string;
  }) {
    this.provider = new ethers.JsonRpcProvider(config.rpcUrl);
    this.wallet = config.privateKey
      ? new ethers.Wallet(config.privateKey, this.provider)
      : new ethers.Wallet(ethers.hexlify(ethers.randomBytes(32)), this.provider);

    this.escrowContract = new ethers.Contract(config.escrowContract, ESCROW_V2_ABI, this.wallet);
    this.usdcContract = new ethers.Contract(config.usdcContract, ERC20_ABI, this.wallet);
  }

  /**
   * USDC bakiyesini kontrol et
   */
  async getUSDCBalance(): Promise<bigint> {
    return await this.usdcContract.balanceOf(this.wallet.address);
  }

  /**
   * Per-datagram ödeme yap (x402-style)
   */
  async payForDatagram(
    payee: string,
    amount: bigint,
    datagramHash: string,
    nonce: number
  ): Promise<string> {
    this.assertNonceFresh(payee, nonce);
    this.assertDatagramFresh(datagramHash);

    const escrowId = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        ['address', 'address', 'uint256', 'bytes32', 'uint256'],
        [this.wallet.address, payee, amount, datagramHash, nonce]
      )
    );

    if (await this.isSettled(escrowId)) {
      throw new Error(`Escrow already settled: ${escrowId}`);
    }

    // Önce USDC'yi approve et
    const approveTx = await this.usdcContract.approve(this.escrowContract.target, amount);
    await approveTx.wait();

    // Ödemeyi kilitle
    const lockTx = await this.escrowContract.lockPayment(
      escrowId,
      payee,
      amount,
      datagramHash,
      nonce,
      { gasLimit: 200000 }
    );

    const receipt = await lockTx.wait();
    console.log(`💰 Payment locked: ${ethers.formatUnits(amount, 6)} USDC for datagram ${datagramHash}`);

    this.usedNonceKeys.add(this.buildNonceKey(payee, nonce));
    this.usedDatagramHashes.add(datagramHash.toLowerCase());

    return escrowId;
  }

  /**
   * Streaming session başlat
   */
  async startStreamingSession(
    payee: string,
    maxDatagrams: number,
    pricePerDatagram: bigint
  ): Promise<string> {
    const sessionId = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        ['address', 'address', 'uint256', 'uint256', 'uint256'],
        [this.wallet.address, payee, maxDatagrams, pricePerDatagram, Date.now()]
      )
    );

    const totalAmount = pricePerDatagram * BigInt(maxDatagrams);

    // USDC'yi approve et
    const approveTx = await this.usdcContract.approve(this.escrowContract.target, totalAmount);
    await approveTx.wait();

    // Session başlat
    const startTx = await this.escrowContract.startStreamingSession(
      sessionId,
      payee,
      maxDatagrams,
      pricePerDatagram,
      { gasLimit: 250000 }
    );

    const receipt = await startTx.wait();
    console.log(`🎬 Streaming session started: ${maxDatagrams} datagrams @ ${ethers.formatUnits(pricePerDatagram, 6)} USDC each`);

    return sessionId;
  }

  /**
   * Streaming session'a datagram ekle
   */
  async addDatagramToSession(sessionId: string, datagramHash: string): Promise<void> {
    const addTx = await this.escrowContract.addDatagramToSession(sessionId, datagramHash);
    await addTx.wait();
    console.log(`📄 Datagram added to session: ${datagramHash}`);
  }

  /**
   * Streaming session'ı kapat
   */
  async closeStreamingSession(sessionId: string, useZKBatch: boolean = false): Promise<void> {
    const closeTx = await this.escrowContract.closeStreamingSession(sessionId, useZKBatch);
    await closeTx.wait();
    console.log(`🔒 Streaming session closed: ${sessionId}`);
  }

  /**
   * Ödemeyi settle et (datagram teslim edildikten sonra)
   */
  async settlePayment(escrowId: string, datagramPayload: string): Promise<void> {
    if (this.settledEscrowIds.has(escrowId.toLowerCase())) {
      throw new Error(`Already settled (cached): ${escrowId}`);
    }

    if (await this.isSettled(escrowId)) {
      this.settledEscrowIds.add(escrowId.toLowerCase());
      throw new Error(`Already settled (on-chain): ${escrowId}`);
    }

    const settleTx = await this.escrowContract.settlePayment(escrowId, datagramPayload);
    await settleTx.wait();
    this.settledEscrowIds.add(escrowId.toLowerCase());
    console.log(`✅ Payment settled: ${escrowId}`);
  }

  async isSettled(escrowId: string): Promise<boolean> {
    const lower = escrowId.toLowerCase();
    if (this.settledEscrowIds.has(lower)) return true;

    try {
      const payment = await this.escrowContract.getPayment(escrowId);
      const settled = Boolean(payment?.settled ?? payment?.[6]);
      if (settled) this.settledEscrowIds.add(lower);
      return settled;
    } catch {
      return false;
    }
  }

  async getNextNonce(): Promise<number> {
    try {
      const nonce = await this.escrowContract.nonces(this.wallet.address);
      return Number(nonce);
    } catch {
      return 0;
    }
  }

  private buildNonceKey(payee: string, nonce: number): string {
    return `${this.wallet.address.toLowerCase()}:${payee.toLowerCase()}:${nonce}`;
  }

  private assertNonceFresh(payee: string, nonce: number): void {
    const key = this.buildNonceKey(payee, nonce);
    if (this.usedNonceKeys.has(key)) {
      throw new Error(`Replay protection: nonce already used (${nonce}) for ${payee}`);
    }
  }

  private assertDatagramFresh(datagramHash: string): void {
    const normalized = datagramHash.toLowerCase();
    if (this.usedDatagramHashes.has(normalized)) {
      throw new Error(`Replay protection: datagram hash already used (${datagramHash})`);
    }
  }

  /**
   * Relayer olarak kayıt ol
   */
  async registerAsRelayer(bondAmount: bigint): Promise<void> {
    const registerTx = await this.escrowContract.addRelayer({ value: bondAmount });
    await registerTx.wait();
    console.log(`🎯 Registered as relayer with ${ethers.formatEther(bondAmount)} A0GI bond`);
  }

  /**
   * Relayer bilgilerini al
   */
  async getRelayerInfo(relayerAddress: string): Promise<any> {
    return await this.escrowContract.getRelayerInfo(relayerAddress);
  }

  /**
   * ZK Proof ile birden fazla ödemeyi settle et
   */
  async settleWithZKProof(escrowIds: string[], zkProof: string): Promise<void> {
    const settleTx = await this.escrowContract.settleWithZKProof(escrowIds, zkProof);
    await settleTx.wait();
    console.log(`🔐 Settled ${escrowIds.length} payments with ZK proof`);
  }

  /**
   * Relayer reputation güncelle
   */
  async updateRelayerReputation(relayerAddress: string, success: boolean, datagramsDelivered: number): Promise<void> {
    const updateTx = await this.escrowContract.updateRelayerReputation(relayerAddress, success, datagramsDelivered);
    await updateTx.wait();
    console.log(`📊 Updated relayer reputation: ${relayerAddress}, success: ${success}`);
  }

  /**
   * Relayer'ın indirimli maliyetini hesapla
   */
  async calculateDiscountedCost(relayerAddress: string, originalCost: bigint): Promise<bigint> {
    return await this.escrowContract.calculateDiscountedCost(relayerAddress, originalCost);
  }

  /**
   * Mikro ödeme başına byte sayısını al
   */
  async getBytesPerMicroPayment(): Promise<bigint> {
    return await this.escrowContract.bytesPerMicroPayment();
  }

  /**
   * Mock USDC mint (test için)
   */
  async mintUSDC(to: string, amount: bigint): Promise<void> {
    try {
      const mintTx = await this.usdcContract.mint(to, amount);
      await mintTx.wait();
      console.log(`💰 Minted ${ethers.formatUnits(amount, 6)} USDC to ${to}`);
    } catch (error) {
      console.log(`⚠️ Mint failed, trying transfer instead: ${error instanceof Error ? error.message : String(error)}`);
      // Mint başarısız olursa transfer dene
      const transferTx = await this.usdcContract.transfer(to, amount);
      await transferTx.wait();
      console.log(`💸 Transferred ${ethers.formatUnits(amount, 6)} USDC to ${to}`);
    }
  }

  /**
   * USDC transfer
   */
  async transferUSDC(to: string, amount: bigint): Promise<void> {
    const transferTx = await this.usdcContract.transfer(to, amount);
    await transferTx.wait();
    console.log(`💸 Transferred ${ethers.formatUnits(amount, 6)} USDC to ${to}`);
  }
}

// Opacus Pay Adapter (placeholder)
export async function sendPayment(intent: PaymentIntent): Promise<string> {
  // Burada opacus pay API'sine çağrı yapılacak
  // Gerçek USDC/ETH ödemesi için entegrasyon
  // Şimdilik mock tx hash dönüyor
  return `0xmocktx${Date.now()}`;
}

export async function openPaymentChannel(
  payer: string,
  payee: string,
  asset: AssetIdentifier,
  amount: string,
  durationHours: number
): Promise<PaymentChannel> {
  // Opacus pay ile kanal açma
  return {
    id: `channel-${Date.now()}`,
    participants: [payer, payee],
    asset,
    totalDeposited: amount,
    currentBalance: amount,
    nonce: 0,
    openedAt: Date.now(),
    expiresAt: Date.now() + durationHours * 3600 * 1000,
    status: "open"
  };
}

export async function updateChannel(
  channelId: string,
  amount: string,
  payerKey: string
): Promise<PaymentChannelUpdate> {
  // Opacus pay ile kanal güncelleme
  return {
    channelId,
    nonce: Math.floor(Math.random() * 10000),
    newBalance: amount,
    payerSignature: `0xmocksig${Date.now()}`
  };
}

export async function closeChannel(
  channelId: string,
  finalUpdate: PaymentChannelUpdate
): Promise<string> {
  // Opacus pay ile kanal kapama
  return `0xmockclose${Date.now()}`;
}
