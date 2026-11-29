/**
 * Opacus DID Management
 * Handles automatic DID generation, registry, and statistics
 * Integrates with Upstash Redis for persistence and operations tracking
 */

import { randomBytes } from 'crypto';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export interface OpacusDID {
  did: string;
  h3Index: string;
  address: string;
  timestamp: number;
  installPath: string;
}

export interface DIDRegistry {
  dids: Array<OpacusDID & { installTimestamp?: string }>;
  createdAt: number;
  lastUpdated?: number;
}

export class OpacusDIDManager {
  private metadataDir: string;
  private registryFile: string;
  private upstashTracker: any = null;

  constructor(upstashTracker?: any) {
    this.metadataDir = path.join(os.homedir(), '.opacus');
    this.registryFile = path.join(this.metadataDir, 'did-registry.json');
    this.upstashTracker = upstashTracker;
    this.ensureMetadataDir();
  }

  /**
   * Generate a unique Opacus DID
   * Format: did:opacus:h3:{h3Index}:0x{address}
   */
  generateDid(): OpacusDID {
    const h3Index = randomBytes(8).toString('hex');
    const address = randomBytes(10).toString('hex');
    return {
      did: `did:opacus:h3:${h3Index}:0x${address}`,
      h3Index,
      address,
      timestamp: Date.now(),
      installPath: __dirname,
    };
  }

  /**
   * Get current SDK DID from registry
   */
  getCurrentDid(): OpacusDID | null {
    try {
      const registry = this.loadRegistry();
      return registry.dids[registry.dids.length - 1] || null;
    } catch {
      return null;
    }
  }

  /**
   * Get all generated DIDs
   */
  getAllDids(): OpacusDID[] {
    try {
      const registry = this.loadRegistry();
      return registry.dids;
    } catch {
      return [];
    }
  }

  /**
   * Get total DID count
   */
  getTotalDidCount(): number {
    return this.getAllDids().length;
  }

  /**
   * Get registry statistics
   */
  getStatistics(): {
    totalDids: number;
    registryPath: string;
    firstCreatedAt: string;
    lastCreatedAt: string;
  } {
    try {
      const registry = this.loadRegistry();
      const dids = registry.dids;
      
      return {
        totalDids: dids.length,
        registryPath: this.registryFile,
        firstCreatedAt: new Date(registry.createdAt).toISOString(),
        lastCreatedAt: dids.length > 0 ? new Date(dids[dids.length - 1].timestamp).toISOString() : 'N/A',
      };
    } catch {
      return {
        totalDids: 0,
        registryPath: this.registryFile,
        firstCreatedAt: 'N/A',
        lastCreatedAt: 'N/A',
      };
    }
  }

  /**
   * Register a new DID (local + Upstash)
   */
  async registerDid(did?: OpacusDID): Promise<OpacusDID> {
    const newDid = did || this.generateDid();
    const registry = this.loadRegistry();
    
    registry.dids.push({
      ...newDid,
      installTimestamp: new Date().toISOString(),
    });
    registry.lastUpdated = Date.now();
    
    this.saveRegistry(registry);
    
    // Also save to Upstash if available
    if (this.upstashTracker) {
      try {
        const pkgVersion = this.getSDKVersion();
        await this.upstashTracker.registerDID({
          did: newDid.did,
          h3Index: newDid.h3Index,
          address: newDid.address,
          createdAt: newDid.timestamp,
          createdAtISO: new Date(newDid.timestamp).toISOString(),
          sdkVersion: pkgVersion,
          installPath: newDid.installPath,
          metadata: {
            hostname: os.hostname(),
            platform: os.platform(),
            nodeVersion: process.version,
          },
        });
      } catch (e) {
        console.warn('⚠️  Failed to persist DID to Upstash:', (e as Error).message);
      }
    }
    
    return newDid;
  }

  /**
   * Record an operation for this DID
   */
  async recordOperation(operation: {
    type: 'bridge' | 'compute' | 'storage' | 'escrow' | 'payment' | 'identity' | 'custom';
    action: string;
    params: Record<string, any>;
    result?: any;
    status: 'pending' | 'success' | 'failed';
    error?: string;
    costUsdc?: number;
    txHash?: string;
    chainId?: number;
  }): Promise<void> {
    const currentDid = this.getCurrentDid();
    if (!currentDid || !this.upstashTracker) {
      return;
    }

    await this.upstashTracker.recordOperation({
      id: `op_${randomBytes(8).toString('hex')}`,
      did: currentDid.did,
      type: operation.type,
      action: operation.action,
      params: operation.params,
      result: operation.result,
      status: operation.status,
      error: operation.error,
      costUsdc: operation.costUsdc,
      timestamp: Date.now(),
      timestampISO: new Date().toISOString(),
      txHash: operation.txHash,
      chainId: operation.chainId,
    });
  }

  /**
   * Export registry as JSON
   */
  exportRegistry(): string {
    try {
      const registry = this.loadRegistry();
      return JSON.stringify(registry, null, 2);
    } catch {
      return JSON.stringify({ dids: [], error: 'Registry not found' }, null, 2);
    }
  }

  /**
   * Print formatted statistics to console
   */
  printStats(): void {
    const stats = this.getStatistics();
    console.log('\n📋 Opacus DID Registry Statistics:');
    console.log(`   Total DIDs Created: ${stats.totalDids}`);
    console.log(`   Registry Path: ${stats.registryPath}`);
    console.log(`   First DID: ${stats.firstCreatedAt}`);
    console.log(`   Last DID: ${stats.lastCreatedAt}\n`);
  }

  // Private methods

  private ensureMetadataDir(): void {
    if (!fs.existsSync(this.metadataDir)) {
      fs.mkdirSync(this.metadataDir, { recursive: true });
    }
  }

  private loadRegistry(): DIDRegistry {
    try {
      if (fs.existsSync(this.registryFile)) {
        const content = fs.readFileSync(this.registryFile, 'utf8');
        return JSON.parse(content);
      }
    } catch (e) {
      // Continue with empty registry
    }
    return { dids: [], createdAt: Date.now() };
  }

  private saveRegistry(registry: DIDRegistry): void {
    this.ensureMetadataDir();
    fs.writeFileSync(this.registryFile, JSON.stringify(registry, null, 2), 'utf8');
  }

  private getSDKVersion(): string {
    try {
      const pkgPath = path.join(__dirname, '..', 'package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      return pkg.version || '0.0.0';
    } catch {
      return '0.0.0';
    }
  }
}

// Singleton instance
let didManager: OpacusDIDManager | null = null;

export function getDIDManager(upstashTracker?: any): OpacusDIDManager {
  if (!didManager) {
    didManager = new OpacusDIDManager(upstashTracker);
  }
  return didManager;
}

// Auto-init on import (for SDK installations)
export function initializeSDKDID(): void {
  const manager = getDIDManager();
  const current = manager.getCurrentDid();
  
  if (!current) {
    manager.registerDid().catch(e => {
      console.warn('Failed to register DID:', (e as Error).message);
    });
  }
}
