import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';

export type PlanName = 'free' | 'pro' | 'enterprise';

export interface PlanLimits {
  name: PlanName;
  monthlyMessages: number | 'unlimited';
  monthlyBytes: number | 'unlimited';
}

export interface LicenseConfig {
  apiKey?: string;
  persistUsagePath?: string; // optional JSON file to persist usage counters
  defaultPlan?: PlanName; // default when apiKey not provided or unverified
}

export interface UsageRecord {
  monthKey: string; // YYYY-MM
  messages: number;
  bytes: number;
}

const DEFAULT_LIMITS: Record<PlanName, PlanLimits> = {
  free: { name: 'free', monthlyMessages: 1000, monthlyBytes: 50 * 1024 * 1024 }, // 50 MB
  pro: { name: 'pro', monthlyMessages: 100_000, monthlyBytes: 10 * 1024 * 1024 * 1024 }, // 10 GB
  enterprise: { name: 'enterprise', monthlyMessages: 'unlimited', monthlyBytes: 'unlimited' }
};

function currentMonthKey(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function resolvePersistPath(p?: string): string | undefined {
  if (!p) return undefined;
  const abs = path.isAbsolute(p) ? p : path.join(process.cwd(), p);
  const dir = path.dirname(abs);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return abs;
}

export class LicenseManager {
  private config: LicenseConfig;
  private plan: PlanLimits;
  private usage: UsageRecord;
  private persistPath?: string;

  constructor(config: LicenseConfig = {}) {
    this.config = config;
    this.plan = this.resolvePlan(config.apiKey, config.defaultPlan);
    this.persistPath = resolvePersistPath(config.persistUsagePath || process.env.OPACUS_USAGE_PATH);
    this.usage = this.loadUsage();
  }

  getPlan(): PlanLimits {
    return this.plan;
  }

  verifyApiKey(): boolean {
    const key = this.config.apiKey || process.env.OPACUS_API_KEY || '';
    if (!key) return false;

    // 1. Prefix check: must start with opacus_{plan}_
    const prefixMatch = key.match(/^opacus_(free|pro|ent)_(.+)$/i);
    if (!prefixMatch) return false;

    const body = prefixMatch[2];

    // 2. Format check: body must be alphanumeric + hyphens, min 16 chars
    if (body.length < 16 || !/^[a-zA-Z0-9\-]+$/.test(body)) return false;

    // 3. Checksum: last 4 chars must match a simple hash of the preceding portion
    if (body.length >= 20) {
      const payload = body.slice(0, -4);
      const checksum = body.slice(-4);
      let hash = 0;
      for (let i = 0; i < payload.length; i++) {
        hash = ((hash << 5) - hash + payload.charCodeAt(i)) | 0;
      }
      const expected = Math.abs(hash).toString(36).slice(0, 4).padStart(4, '0');
      if (checksum !== expected) return false;
    }

    return true;
  }

  private resolvePlan(apiKey?: string, fallback?: PlanName): PlanLimits {
    const key = apiKey || process.env.OPACUS_API_KEY || '';
    if (/^opacus_pro_/i.test(key)) return DEFAULT_LIMITS.pro;
    if (/^opacus_ent_/i.test(key)) return DEFAULT_LIMITS.enterprise;
    if (/^opacus_free_/i.test(key)) return DEFAULT_LIMITS.free;
    const df = fallback || (process.env.OPACUS_DEFAULT_PLAN as PlanName) || 'free';
    return DEFAULT_LIMITS[df] || DEFAULT_LIMITS.free;
  }

  private loadUsage(): UsageRecord {
    try {
      if (this.persistPath && existsSync(this.persistPath)) {
        const raw = JSON.parse(readFileSync(this.persistPath, 'utf-8')) as UsageRecord;
        // Reset if month changed
        if (raw.monthKey === currentMonthKey()) return raw;
      }
    } catch {}
    return { monthKey: currentMonthKey(), messages: 0, bytes: 0 };
  }

  private saveUsage() {
    if (!this.persistPath) return;
    try {
      writeFileSync(this.persistPath, JSON.stringify(this.usage, null, 2));
    } catch {}
  }

  resetIfNewMonth() {
    const mk = currentMonthKey();
    if (this.usage.monthKey !== mk) {
      this.usage = { monthKey: mk, messages: 0, bytes: 0 };
      this.saveUsage();
    }
  }

  canConsume(deltaMessages: number, deltaBytes: number): { ok: boolean; reason?: string } {
    this.resetIfNewMonth();
    const { monthlyMessages, monthlyBytes, name } = this.plan;

    if (monthlyMessages !== 'unlimited') {
      if (this.usage.messages + deltaMessages > monthlyMessages) {
        return { ok: false, reason: `Plan '${name}' message limit exceeded` };
      }
    }
    if (monthlyBytes !== 'unlimited') {
      if (this.usage.bytes + deltaBytes > monthlyBytes) {
        return { ok: false, reason: `Plan '${name}' byte limit exceeded` };
      }
    }
    return { ok: true };
  }

  record(deltaMessages: number, deltaBytes: number) {
    this.resetIfNewMonth();
    this.usage.messages += deltaMessages;
    this.usage.bytes += deltaBytes;
    this.saveUsage();
  }
}
