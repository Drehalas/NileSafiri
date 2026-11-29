import { LicenseManager, type LicenseConfig, type PlanName } from '../licensing.js';

export interface KernelLicense {
  tier: PlanName;
  valid: boolean;
  checkedAt: number;
}

export interface LicenseValidationResult {
  ok: boolean;
  tier: PlanName;
  enabled: boolean;
  reason?: string;
}

export function validateKernelLicense(config: LicenseConfig = {}): LicenseValidationResult {
  const manager = new LicenseManager(config);
  const valid = manager.verifyApiKey();
  const tier = manager.getPlan().name;
  return {
    ok: valid,
    tier,
    enabled: valid && tier !== 'free',
    reason: valid ? undefined : 'Invalid or missing Opacus API key',
  };
}

export function isKernelEnabled(config: LicenseConfig = {}): boolean {
  return validateKernelLicense(config).enabled;
}

export function getKernelTier(config: LicenseConfig = {}): PlanName {
  return new LicenseManager(config).getPlan().name;
}
