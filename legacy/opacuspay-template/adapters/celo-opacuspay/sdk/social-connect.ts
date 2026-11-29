/**
 * SocialConnect Phone-to-Address Resolver
 * 
 * Uses Celo's ODIS (Oblivious Decentralized Identifier Service) and
 * FederatedAttestations contract to map phone numbers → wallet addresses.
 * 
 * This is how MiniPay users send money to contacts by phone number.
 * OpacusPay integrates this to enable P2P payments within the mobile app.
 */

import { createPublicClient, http } from 'viem';
import { celo } from 'viem/chains';
import { CELO_MAINNET } from '../config/celo-constants.js';

// FederatedAttestations ABI (minimal for lookupAttestations)
const FEDERATED_ATTESTATIONS_ABI = [
  {
    name: 'lookupAttestations',
    type: 'function',
    stateMutability: 'view',
    inputs: [
      { name: 'identifier', type: 'bytes32' },
      { name: 'trustedIssuers', type: 'address[]' },
    ],
    outputs: [
      { name: 'countsPerIssuer', type: 'uint256[]' },
      { name: 'accounts', type: 'address[]' },
      { name: 'signers', type: 'address[]' },
      { name: 'issuedOns', type: 'uint64[]' },
      { name: 'publishedOns', type: 'uint64[]' },
    ],
  },
] as const;

export interface PhoneLookupResult {
  phoneNumber: string;
  addresses: string[];
  issuer: string;
  timestamp: number;
}

export class SocialConnectResolver {
  private publicClient;
  private issuerAddress: `0x${string}`;

  constructor(
    issuerAddress: `0x${string}`,
    rpcUrl?: string
  ) {
    this.issuerAddress = issuerAddress;
    this.publicClient = createPublicClient({
      chain: celo,
      transport: http(rpcUrl || CELO_MAINNET.rpcUrl),
    });
  }

  /**
   * Look up addresses associated with a phone number via FederatedAttestations.
   * 
   * NOTE: In production, you must first derive the obfuscated identifier through
   * ODIS (@celo/identity). This simplified version shows the contract call pattern.
   * Full ODIS integration requires an issuer's DEK private key and ODIS quota.
   */
  async lookupByObfuscatedId(
    obfuscatedIdentifier: `0x${string}`
  ): Promise<PhoneLookupResult> {
    try {
      const result = await this.publicClient.readContract({
        address: CELO_MAINNET.contracts.federatedAttestations,
        abi: FEDERATED_ATTESTATIONS_ABI,
        functionName: 'lookupAttestations',
        args: [obfuscatedIdentifier, [this.issuerAddress]],
      });

      const [, accounts] = result;

      return {
        phoneNumber: '[obfuscated]',
        addresses: accounts as string[],
        issuer: this.issuerAddress,
        timestamp: Date.now(),
      };
    } catch (err: any) {
      console.error('[SocialConnect] Lookup failed:', err.message);
      return {
        phoneNumber: '[obfuscated]',
        addresses: [],
        issuer: this.issuerAddress,
        timestamp: Date.now(),
      };
    }
  }

  /**
   * Validate a phone number format (E.164)
   */
  static isValidPhoneNumber(phone: string): boolean {
    return /^\+[1-9]\d{1,14}$/.test(phone);
  }

  /**
   * Format a phone number for display
   */
  static formatPhone(phone: string): string {
    if (phone.length <= 4) return phone;
    return phone.slice(0, 4) + '***' + phone.slice(-2);
  }
}
