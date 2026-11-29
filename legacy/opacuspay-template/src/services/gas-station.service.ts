/**
 * GasStationService — Gasless facilitator for Base, 0G, and Solana.
 *
 * Architecture:
 *  - Each chain has a dedicated facilitator wallet funded with native gas tokens.
 *  - When a user's execution wallet doesn't have enough gas, the facilitator tops it up.
 *  - The gas cost (converted to USDC at real-time prices) is deducted from the user's
 *    Kinetic Ledger. A flat 1% platform fee is also taken on every sponsored operation.
 *  - Treasury collects USDC off-chain (ledger credits); actual on-chain settlement
 *    is done by the platform separately.
 *
 * Env vars required per chain:
 *   OPACUS_FACILITATOR_BASE_KEY   — EVM private key (hex) for Base gas wallet
 *   OPACUS_FACILITATOR_OG_KEY     — EVM private key (hex) for 0G gas wallet (can == base)
 *   OPACUS_FACILITATOR_SOL_KEY    — Solana base58 private key for SOL fee wallet
 *   OPACUS_GASLESS_ENABLED        — 'true' to enable (default: true)
 *   OPACUS_PLATFORM_FEE_BPS       — basis points, default 100 (= 1%)
 *   OPACUS_GAS_TOPUP_WEI_BASE     — wei to send on Base (default 0.0007 ETH)
 *   OPACUS_GAS_TOPUP_WEI_OG       — wei to send on 0G (default 0.0007 native)
 */

import { ethers } from 'ethers';

// ── Constants ──────────────────────────────────────────────────────────────
/** Minimum native balance (wei) below which we top up the execution wallet */
const DEFAULT_TOPUP_THRESHOLD_WEI = ethers.parseEther('0.00005');
/** Amount of native token to send as gas top-up */
const DEFAULT_TOPUP_AMOUNT_WEI_BASE = ethers.parseEther('0.0007');   // ~$1.8 at $2600 ETH
const DEFAULT_TOPUP_AMOUNT_WEI_OG   = ethers.parseEther('0.0007');   // ~$0.0007 symbolic (0G very cheap)

/** Approximate USD value of one Wei of native gas so we can bill users in USDC */
const NATIVE_USD_APPROX: Record<string, number> = {
  base:   2600, // Base ETH price approx ($)
  '0g':   0.0001, // 0G native token extremely cheap
  solana: 150,  // SOL approx ($)
};

/** Lamports per SOL */
const LAMPORTS_PER_SOL = 1_000_000_000;
/** SOL fee wallet needs: ~5000 lamports per tx; reserve SOL_TOPUP_LAMPORTS for user */
const SOL_TOPUP_LAMPORTS = 10_000; // ~$0.0000015 — negligible

export interface SponsorResult {
  sponsored: boolean;
  chain: string;
  recipientAddress: string;
  topupNativeWei?: bigint;
  topupNativeFormatted?: string;
  gasCostUsdc: number;      // cost of this sponsorship in USDC
  txHash: string | null;
  facilitatorAddress: string | null;
  error?: string;
}

export interface GasStationConfig {
  baseRpcUrl: string;
  ogRpcUrl: string;
  solanaRpcUrl?: string;
  facilitatorBaseKey?: string;
  facilitatorOgKey?: string;
  facilitatorSolKey?: string;
  topupThresholdWei?: bigint;
  topupAmountWeiBase?: bigint;
  topupAmountWeiOg?: bigint;
  platformFeeBps?: number;   // default 100 = 1%
  enabled?: boolean;
}

export class GasStationService {
  private facilitatorBase?: ethers.Wallet;
  private facilitatorOg?: ethers.Wallet;
  // Solana handled dynamically (no @solana/web3.js dep — use HTTP API directly)
  private facilitatorSolKey?: string;

  private topupThreshold: bigint;
  private topupBase: bigint;
  private topupOg: bigint;

  readonly platformFeeBps: number;
  readonly enabled: boolean;

  constructor(private config: GasStationConfig) {
    this.enabled = config.enabled ?? true;
    this.platformFeeBps = config.platformFeeBps ?? 100; // 1%
    this.topupThreshold = config.topupThresholdWei ?? DEFAULT_TOPUP_THRESHOLD_WEI;
    this.topupBase = config.topupAmountWeiBase ?? DEFAULT_TOPUP_AMOUNT_WEI_BASE;
    this.topupOg   = config.topupAmountWeiOg   ?? DEFAULT_TOPUP_AMOUNT_WEI_OG;

    if (config.facilitatorBaseKey) {
      try {
        const baseProvider = new ethers.JsonRpcProvider(config.baseRpcUrl);
        this.facilitatorBase = new ethers.Wallet(config.facilitatorBaseKey, baseProvider);
      } catch (e) {
        console.warn('⛽ GasStation: invalid OPACUS_FACILITATOR_BASE_KEY — gas sponsorship on Base disabled');
      }
    }

    if (config.facilitatorOgKey) {
      try {
        const ogProvider = new ethers.JsonRpcProvider(config.ogRpcUrl);
        this.facilitatorOg = new ethers.Wallet(config.facilitatorOgKey, ogProvider);
      } catch (e) {
        console.warn('⛽ GasStation: invalid OPACUS_FACILITATOR_OG_KEY — gas sponsorship on 0G disabled');
      }
    }

    if (config.facilitatorSolKey) {
      this.facilitatorSolKey = config.facilitatorSolKey;
    }
  }

  // ── Addresses ──────────────────────────────────────────────────────────

  getFacilitatorAddresses(): { base: string | null; og: string | null; solana: string | null } {
    return {
      base:   this.facilitatorBase?.address ?? null,
      og:     this.facilitatorOg?.address ?? null,
      solana: this.facilitatorSolKey ? this._solPubkeyFromSecretBase58(this.facilitatorSolKey) : null,
    };
  }

  // ── Platform fee helpers ───────────────────────────────────────────────

  /**
   * Calculate the platform fee (USDC) for a given operation amount.
   * @param operationAmountUsdc  Face value of the user's operation in USDC.
   * @returns { feeUsdc } — amount to debit from the user's Kinetic Ledger.
   */
  calculatePlatformFee(operationAmountUsdc: number): { feeUsdc: number } {
    const feeUsdc = Math.round(operationAmountUsdc * this.platformFeeBps) / 10000;
    return { feeUsdc: Math.max(feeUsdc, 0.001) }; // minimum 0.001 USDC
  }

  // ── Base gas sponsorship ───────────────────────────────────────────────

  /**
   * Ensure the execution wallet has enough gas on Base.
   * If not, top it up from the facilitator wallet.
   * Returns cost in USDC so the caller can debit the user's ledger.
   */
  async ensureBaseGas(executionWalletAddress: string): Promise<SponsorResult> {
    const facilitatorAddress = this.facilitatorBase?.address ?? null;
    const base: SponsorResult = {
      sponsored: false,
      chain: 'base',
      recipientAddress: executionWalletAddress,
      gasCostUsdc: 0,
      txHash: null,
      facilitatorAddress,
    };

    if (!this.enabled || !this.facilitatorBase) {
      return { ...base, error: 'Gas station disabled or no Base facilitator key set.' };
    }

    const provider = this.facilitatorBase.provider as ethers.JsonRpcProvider;
    const balance = await provider.getBalance(executionWalletAddress);
    if (balance >= this.topupThreshold) {
      return base; // already has enough gas
    }

    // Check facilitator has enough
    const facilitatorBalance = await provider.getBalance(this.facilitatorBase.address);
    const needed = this.topupBase;
    // Estimate gas cost of the top-up tx itself (21000 gas * baseFee)
    const feeData = await provider.getFeeData();
    const gasFee = 21000n * (feeData.maxFeePerGas ?? feeData.gasPrice ?? 1000000000n);
    if (facilitatorBalance < needed + gasFee) {
      return {
        ...base,
        error: `Facilitator Base wallet (${this.facilitatorBase.address}) needs more ETH. Balance: ${ethers.formatEther(facilitatorBalance)} ETH`,
      };
    }

    try {
      const tx = await this.facilitatorBase.sendTransaction({
        to: executionWalletAddress,
        value: needed,
      });
      const receipt = await tx.wait();
      const gasCostUsdc = this._weiToUsdc(needed, 'base');
      return {
        ...base,
        sponsored: true,
        topupNativeWei: needed,
        topupNativeFormatted: ethers.formatEther(needed),
        gasCostUsdc,
        txHash: tx.hash,
      };
    } catch (err: any) {
      return { ...base, error: `Base gas top-up failed: ${err?.message}` };
    }
  }

  // ── 0G gas sponsorship ─────────────────────────────────────────────────

  async ensure0gGas(executionWalletAddress: string): Promise<SponsorResult> {
    const facilitatorAddress = this.facilitatorOg?.address ?? null;
    const base: SponsorResult = {
      sponsored: false,
      chain: '0g',
      recipientAddress: executionWalletAddress,
      gasCostUsdc: 0,
      txHash: null,
      facilitatorAddress,
    };

    if (!this.enabled || !this.facilitatorOg) {
      return { ...base, error: 'Gas station disabled or no 0G facilitator key set.' };
    }

    const provider = this.facilitatorOg.provider as ethers.JsonRpcProvider;
    const balance = await provider.getBalance(executionWalletAddress);
    if (balance >= this.topupThreshold) {
      return base;
    }

    const facilitatorBalance = await provider.getBalance(this.facilitatorOg.address);
    const needed = this.topupOg;
    const feeData = await provider.getFeeData();
    const gasFee = 21000n * (feeData.maxFeePerGas ?? feeData.gasPrice ?? 1000000000n);
    if (facilitatorBalance < needed + gasFee) {
      return {
        ...base,
        error: `Facilitator 0G wallet (${this.facilitatorOg.address}) needs more 0G native. Balance: ${ethers.formatEther(facilitatorBalance)}`,
      };
    }

    try {
      const tx = await this.facilitatorOg.sendTransaction({
        to: executionWalletAddress,
        value: needed,
      });
      await tx.wait();
      const gasCostUsdc = this._weiToUsdc(needed, '0g');
      return {
        ...base,
        sponsored: true,
        topupNativeWei: needed,
        topupNativeFormatted: ethers.formatEther(needed),
        gasCostUsdc,
        txHash: tx.hash,
      };
    } catch (err: any) {
      return { ...base, error: `0G gas top-up failed: ${err?.message}` };
    }
  }

  // ── Solana SOL sponsorship ─────────────────────────────────────────────
  //
  //  We use the Solana JSON-RPC directly (no @solana/web3.js dependency)
  //  to stay lightweight. Top-up amount is SOL_TOPUP_LAMPORTS lamports.

  async ensureSolGas(solanaWalletAddress: string): Promise<SponsorResult> {
    const base: SponsorResult = {
      sponsored: false,
      chain: 'solana',
      recipientAddress: solanaWalletAddress,
      gasCostUsdc: 0,
      txHash: null,
      facilitatorAddress: this.facilitatorSolKey ? this._solPubkeyFromSecretBase58(this.facilitatorSolKey) : null,
    };

    if (!this.enabled || !this.facilitatorSolKey) {
      return { ...base, error: 'Gas station disabled or no Solana facilitator key set.' };
    }

    const rpc = this.config.solanaRpcUrl || 'https://api.mainnet-beta.solana.com';

    // Check balance
    const balanceResp = await this._solRpc(rpc, 'getBalance', [solanaWalletAddress]);
    const lamports: number = balanceResp?.result?.value ?? 0;
    const SOL_THRESHOLD = 5_000; // 0.000005 SOL — enough for ~2 txs
    if (lamports >= SOL_THRESHOLD) {
      return base;
    }

    // Transfer SOL_TOPUP_LAMPORTS from facilitator to execution wallet
    try {
      const txHash = await this._solTransfer(rpc, this.facilitatorSolKey, solanaWalletAddress, SOL_TOPUP_LAMPORTS);
      const gasCostUsdc = (SOL_TOPUP_LAMPORTS / LAMPORTS_PER_SOL) * NATIVE_USD_APPROX['solana'];
      return {
        ...base,
        sponsored: true,
        topupNativeFormatted: `${SOL_TOPUP_LAMPORTS} lamports`,
        gasCostUsdc,
        txHash,
        facilitatorAddress: base.facilitatorAddress,
      };
    } catch (err: any) {
      return { ...base, error: `Solana SOL top-up failed: ${err?.message}` };
    }
  }

  // ── High-level: sponsor gas for any chain ────────────────────────────

  async ensureGas(chain: 'base' | '0g' | 'solana', executionWalletAddress: string): Promise<SponsorResult> {
    if (chain === 'base')   return this.ensureBaseGas(executionWalletAddress);
    if (chain === '0g')     return this.ensure0gGas(executionWalletAddress);
    if (chain === 'solana') return this.ensureSolGas(executionWalletAddress);
    return {
      sponsored: false, chain, recipientAddress: executionWalletAddress,
      gasCostUsdc: 0, txHash: null, facilitatorAddress: null,
      error: `Unsupported chain: ${chain}`,
    };
  }

  // ── Diagnostics ───────────────────────────────────────────────────────

  async getFacilitatorBalances(): Promise<Record<string, string>> {
    const result: Record<string, string> = {};
    if (this.facilitatorBase) {
      try {
        const b = await (this.facilitatorBase.provider as ethers.JsonRpcProvider).getBalance(this.facilitatorBase.address);
        result['base_eth'] = `${ethers.formatEther(b)} ETH (${this.facilitatorBase.address})`;
      } catch { result['base_eth'] = 'error'; }
    } else {
      result['base_eth'] = 'not_configured';
    }
    if (this.facilitatorOg) {
      try {
        const b = await (this.facilitatorOg.provider as ethers.JsonRpcProvider).getBalance(this.facilitatorOg.address);
        result['og_native'] = `${ethers.formatEther(b)} 0G (${this.facilitatorOg.address})`;
      } catch { result['og_native'] = 'error'; }
    } else {
      result['og_native'] = 'not_configured';
    }
    if (this.facilitatorSolKey) {
      const rpc = this.config.solanaRpcUrl || 'https://api.mainnet-beta.solana.com';
      const pub = this._solPubkeyFromSecretBase58(this.facilitatorSolKey);
      try {
        const resp = await this._solRpc(rpc, 'getBalance', [pub]);
        const lamports = resp?.result?.value ?? 0;
        result['solana_sol'] = `${(lamports / LAMPORTS_PER_SOL).toFixed(6)} SOL (${pub})`;
      } catch { result['solana_sol'] = 'error'; }
    } else {
      result['solana_sol'] = 'not_configured';
    }
    return result;
  }

  // ── Private helpers ───────────────────────────────────────────────────

  private _weiToUsdc(wei: bigint, chain: string): number {
    const usdPerToken = NATIVE_USD_APPROX[chain] ?? 1;
    const eth = Number(wei) / 1e18;
    return Math.round(eth * usdPerToken * 10000) / 10000;
  }

  /** Derive Solana public key from a base58-encoded secret key (64-byte keypair). */
  private _solPubkeyFromSecretBase58(base58Key: string): string {
    try {
      const bytes = this._base58Decode(base58Key);
      // Solana keypair: first 32 bytes = secret seed, last 32 bytes = public key
      if (bytes.length === 64) {
        return this._base58Encode(bytes.slice(32));
      }
      // If only 32 bytes (seed), derive public key via ed25519
      // Fallback: return hex for diagnostics
      return '0x' + Buffer.from(bytes).toString('hex').slice(0, 44);
    } catch {
      return 'invalid_solana_key';
    }
  }

  /** Minimal Solana JSON-RPC call */
  private async _solRpc(rpc: string, method: string, params: any[]): Promise<any> {
    const resp = await fetch(rpc, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    if (!resp.ok) throw new Error(`Solana RPC ${method} HTTP ${resp.status}`);
    return resp.json();
  }

  /**
   * Send SOL from facilitator to recipient using Solana raw transaction.
   * Uses SystemProgram.transfer instruction encoded manually.
   */
  private async _solTransfer(rpc: string, fromSecretBase58: string, toAddress: string, lamports: number): Promise<string> {
    // Get latest blockhash
    const bhResp = await this._solRpc(rpc, 'getLatestBlockhash', [{ commitment: 'confirmed' }]);
    const blockhash: string = bhResp?.result?.value?.blockhash;
    if (!blockhash) throw new Error('Could not fetch Solana blockhash');

    const fromBytes = this._base58Decode(fromSecretBase58);
    const fromPubkey = fromBytes.slice(32); // last 32 bytes = public key
    const toPubkey = this._base58Decode(toAddress);

    // Build SystemProgram.transfer transaction manually
    const tx = this._buildSolTransferTx(fromPubkey, toPubkey, lamports, blockhash);
    const signature = this._ed25519Sign(fromBytes.slice(0, 32), tx.message);
    const signedTx = this._assembleSolTx(tx.message, signature, fromPubkey);

    const sendResp = await this._solRpc(rpc, 'sendTransaction', [
      Buffer.from(signedTx).toString('base64'),
      { encoding: 'base64', preflightCommitment: 'confirmed' },
    ]);
    if (sendResp?.error) throw new Error(`Solana sendTransaction: ${JSON.stringify(sendResp.error)}`);
    return sendResp?.result ?? 'unknown_sig';
  }

  // ── Minimal Solana transaction assembly (no @solana/web3.js) ──────────
  // Reference: https://docs.solana.com/developing/programming-model/transactions

  private _buildSolTransferTx(
    fromPubkey: Uint8Array,
    toPubkey: Uint8Array,
    lamports: number,
    blockhash: string,
  ): { message: Uint8Array } {
    const systemProgram = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

    // Accounts: [from (signer+writable), to (writable), SystemProgram]
    const numAccounts = 3;
    const accountKeys = new Uint8Array(numAccounts * 32);
    accountKeys.set(fromPubkey, 0);
    accountKeys.set(toPubkey, 32);
    accountKeys.set(systemProgram, 64);

    // Instruction: [programIdx=2, accounts=[0,1], data=transfer(lamports)]
    const instrData = new Uint8Array(12);
    // SystemProgram.transfer instruction index = 2 (little-endian u32)
    instrData[0] = 2; instrData[1] = 0; instrData[2] = 0; instrData[3] = 0;
    // lamports as u64 little-endian
    const lv = BigInt(lamports);
    for (let i = 0; i < 8; i++) instrData[4 + i] = Number((lv >> BigInt(8 * i)) & 0xFFn);

    // Message header: numRequiredSignatures=1, numReadonlySignedAccounts=0, numReadonlyUnsignedAccounts=1
    const header = new Uint8Array([1, 0, 1]);
    const blockhashBytes = this._base58Decode(blockhash);

    // Assemble message: header + compact-array(accounts) + recentBlockhash + compact-array(instructions)
    const buf: number[] = [];
    buf.push(...header);
    // compact-u16 for account count
    buf.push(...this._compactU16(numAccounts));
    buf.push(...accountKeys);
    buf.push(...blockhashBytes);
    // 1 instruction
    buf.push(...this._compactU16(1));
    buf.push(2);                         // programIdIndex = 2 (SystemProgram)
    buf.push(...this._compactU16(2));    // 2 account indices
    buf.push(0, 1);                      // from=0, to=1
    buf.push(...this._compactU16(instrData.length));
    buf.push(...instrData);

    return { message: new Uint8Array(buf) };
  }

  private _assembleSolTx(message: Uint8Array, signature: Uint8Array, _signerPubkey: Uint8Array): Uint8Array {
    // 1 signature
    const buf: number[] = [...this._compactU16(1), ...signature, ...message];
    return new Uint8Array(buf);
  }

  private _ed25519Sign(secretSeed: Uint8Array, message: Uint8Array): Uint8Array {
    // Minimal Ed25519 is complex without a library. We use Node.js crypto.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { createPrivateKey, sign } = require('crypto') as typeof import('crypto');
    // Node.js Ed25519: needs 32-byte seed as pkcs8
    const pkcs8Prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
    const der = Buffer.concat([pkcs8Prefix, Buffer.from(secretSeed)]);
    const privKey = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    return new Uint8Array(sign(null, Buffer.from(message), privKey));
  }

  private _compactU16(n: number): number[] {
    // Solana compact-u16 encoding
    if (n <= 0x7f) return [n];
    if (n <= 0x3fff) return [(n & 0x7f) | 0x80, n >> 7];
    return [(n & 0x7f) | 0x80, ((n >> 7) & 0x7f) | 0x80, n >> 14];
  }

  // ── Base58 helpers ────────────────────────────────────────────────────

  private _base58Decode(str: string): Uint8Array {
    const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const BASE = BigInt(58);
    let n = 0n;
    for (const c of str) {
      const idx = ALPHABET.indexOf(c);
      if (idx < 0) throw new Error(`Invalid base58 char: ${c}`);
      n = n * BASE + BigInt(idx);
    }
    // convert to bytes
    const bytes: number[] = [];
    while (n > 0n) {
      bytes.unshift(Number(n & 0xFFn));
      n >>= 8n;
    }
    // leading '1's = leading zero bytes
    for (const c of str) {
      if (c === '1') bytes.unshift(0);
      else break;
    }
    return new Uint8Array(bytes);
  }

  private _base58Encode(bytes: Uint8Array): string {
    const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let n = 0n;
    for (const b of bytes) n = n * 256n + BigInt(b);
    let result = '';
    while (n > 0n) {
      result = ALPHABET[Number(n % 58n)] + result;
      n = n / 58n;
    }
    for (const b of bytes) {
      if (b === 0) result = '1' + result;
      else break;
    }
    return result;
  }
}
