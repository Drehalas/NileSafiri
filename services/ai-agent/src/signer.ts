import type { SignedAiVerdict } from './types.js';

export interface Ed25519AttestorKeyPair {
  publicKeyHex: string;
  signVerdict: (verdict: SignedAiVerdict) => Promise<string>;
  verifyVerdict: (verdict: SignedAiVerdict, signatureHex: string) => Promise<boolean>;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Generate an ephemeral WebCrypto Ed25519 attestor keypair (supported natively in Node 20+ and browsers)
 * to cryptographically sign and verify AI verdict hashes without ever holding user funds.
 */
export async function createEd25519AttestorSigner(): Promise<Ed25519AttestorKeyPair> {
  const keyPair = (await globalThis.crypto.subtle.generateKey(
    { name: 'Ed25519' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;

  const rawPub = new Uint8Array(
    await globalThis.crypto.subtle.exportKey('raw', keyPair.publicKey),
  );

  return {
    publicKeyHex: bytesToHex(rawPub),
    async signVerdict(verdict: SignedAiVerdict): Promise<string> {
      const msg = new TextEncoder().encode(verdict.verdictHash);
      const sig = await globalThis.crypto.subtle.sign('Ed25519', keyPair.privateKey, msg);
      return bytesToHex(new Uint8Array(sig));
    },
    async verifyVerdict(verdict: SignedAiVerdict, signatureHex: string): Promise<boolean> {
      const msg = new TextEncoder().encode(verdict.verdictHash);
      const sigBytes = hexToBytes(signatureHex);
      return globalThis.crypto.subtle.verify(
        'Ed25519',
        keyPair.publicKey,
        sigBytes as BufferSource,
        msg,
      );
    },
  };
}
