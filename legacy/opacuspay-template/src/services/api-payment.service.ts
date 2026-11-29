/**
 * api-payment.service.ts
 *
 * OpacusPay Escrow V2 — External LLM/API Payment Service
 *
 * Supports: OpenAI, Anthropic, Google Gemini, xAI Grok, HuggingFace, Perplexity
 *
 * Flow per call:
 *   1. Sovereign Vault balance check → graceful degradation if low
 *   2. Escrow V2 lock (deliveryCondition: 'api-success-proof')
 *   3. External API call via provider handler
 *   4. Proof generation (response hash + task hash)
 *   5. Escrow auto-release on success, auto-refund on failure
 */

export type SupportedProvider = 'openai' | 'anthropic' | 'gemini' | 'xai' | 'huggingface' | 'perplexity';

export interface ProviderConfig {
  envKey: string;
  defaultModel: string;
  fallbackModel: string;
  /** USDC per 1,000 tokens (rough estimate) */
  pricePerKTokens: number;
  endpoint: string;
  protocol: 'openai' | 'anthropic' | 'gemini' | 'hf';
}

export const PROVIDER_CONFIGS: Record<SupportedProvider, ProviderConfig> = {
  openai: {
    envKey: 'OPENAI_API_KEY',
    defaultModel: 'gpt-4o-mini',
    fallbackModel: 'gpt-3.5-turbo',
    pricePerKTokens: 0.000150,
    endpoint: 'https://api.openai.com/v1/chat/completions',
    protocol: 'openai',
  },
  anthropic: {
    envKey: 'ANTHROPIC_API_KEY',
    defaultModel: 'claude-3-5-haiku-20241022',
    fallbackModel: 'claude-3-haiku-20240307',
    pricePerKTokens: 0.000250,
    endpoint: 'https://api.anthropic.com/v1/messages',
    protocol: 'anthropic',
  },
  gemini: {
    envKey: 'GEMINI_API_KEY',
    defaultModel: 'gemini-2.0-flash',
    fallbackModel: 'gemini-1.5-flash-8b',
    pricePerKTokens: 0.000075,
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
    protocol: 'gemini',
  },
  xai: {
    envKey: 'XAI_API_KEY',
    defaultModel: 'grok-2-1212',
    fallbackModel: 'grok-beta',
    pricePerKTokens: 0.002000,
    endpoint: 'https://api.x.ai/v1/chat/completions',
    protocol: 'openai',
  },
  huggingface: {
    envKey: 'HUGGINGFACE_API_KEY',
    defaultModel: 'mistralai/Mistral-7B-Instruct-v0.3',
    fallbackModel: 'HuggingFaceH4/zephyr-7b-beta',
    pricePerKTokens: 0.000010,
    endpoint: 'https://api-inference.huggingface.co/models',
    protocol: 'hf',
  },
  perplexity: {
    envKey: 'PERPLEXITY_API_KEY',
    defaultModel: 'sonar-pro',
    fallbackModel: 'sonar',
    pricePerKTokens: 0.001000,
    endpoint: 'https://api.perplexity.ai/chat/completions',
    protocol: 'openai',
  },
};

export interface LlmCallResult {
  text: string;
  usage: { prompt_tokens?: number; completion_tokens?: number; input_tokens?: number; output_tokens?: number; total_tokens?: number };
  model: string;
  simulated?: boolean;
}

export interface EscrowRecord {
  id: string;
  amountUsdc: number;
  status: 'locked' | 'settled' | 'refunded' | 'error';
  purpose: string;
  provider: string;
  model: string;
  taskId: string;
  deliveryCondition: string;
  proof?: string;
  settledAt?: string;
  refundedAt?: string;
  error?: string;
  createdAt: string;
}

export interface ApiPaymentResult {
  ok: boolean;
  taskId: string;
  provider: SupportedProvider;
  model: string;
  status: 'settled' | 'locked' | 'refunded';
  response: LlmCallResult | null;
  proof: string | null;
  escrow: Pick<EscrowRecord, 'id' | 'status' | 'deliveryCondition'>;
  cost: { estimated: number; actual: number; currency: 'USDC' };
  fuelLow: boolean;
  degraded: boolean;
  degradedReason: string | null;
  simulatedKeys: boolean;
  escrowFlow: string;
  message: string;
}

export interface ApiPaymentDeps {
  /** Get total USDC spent and estimated vault balance for a user scope */
  getVaultBalance: (userScope: string) => Promise<number>;
  /** Lock escrow record */
  lockEscrow: (record: EscrowRecord) => Promise<void>;
  /** Update escrow record (release or refund) */
  updateEscrow: (id: string, patch: Partial<EscrowRecord>) => Promise<void>;
  /** Log task record */
  logTask: (task: Record<string, unknown>) => void;
  /** Collect Opacus fee */
  collectFee: (userScope: string, amount: number, type: string, meta: Record<string, unknown>) => void;
  /** Generate a crypto-grade proof hash string */
  generateProof: (input: string) => string;
  /** Generate a unique ID */
  nextId: (prefix: string) => string;
}

export class ApiPaymentService {
  constructor(private readonly deps: ApiPaymentDeps) {}

  /** Estimate USDC cost for ~700 tokens at provider rate, or return fixed amount */
  estimateCost(provider: SupportedProvider, overrideCost?: number): number {
    if (overrideCost && overrideCost > 0) return overrideCost;
    const cfg = PROVIDER_CONFIGS[provider];
    return parseFloat((700 * cfg.pricePerKTokens).toFixed(6));
  }

  /** Call the external LLM API. Returns { text, usage, model, simulated? }. */
  async callLLM(provider: SupportedProvider, model: string, prompt: string, maxTokens: number): Promise<LlmCallResult> {
    const cfg = PROVIDER_CONFIGS[provider];
    const apiKey = process.env[cfg.envKey] || '';
    const mt = Math.max(1, Math.min(maxTokens, 1024));

    if (!apiKey) {
      return {
        simulated: true,
        text: `[Opacus Simulation — set ${cfg.envKey} for real calls] Model: ${model}. Prompt: ${prompt.slice(0, 80)}...`,
        usage: { prompt_tokens: Math.ceil(prompt.length / 4), completion_tokens: mt, total_tokens: Math.ceil(prompt.length / 4) + mt },
        model,
      };
    }

    if (cfg.protocol === 'openai') {
      const resp = await fetch(cfg.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], max_tokens: mt }),
      });
      const data: any = await resp.json();
      if (!resp.ok) throw new Error(`${provider} API error ${resp.status}: ${data?.error?.message ?? JSON.stringify(data).slice(0, 120)}`);
      return { text: data.choices?.[0]?.message?.content ?? '', usage: data.usage ?? {}, model: data.model ?? model };
    }

    if (cfg.protocol === 'anthropic') {
      const resp = await fetch(cfg.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: mt, messages: [{ role: 'user', content: prompt }] }),
      });
      const data: any = await resp.json();
      if (!resp.ok) throw new Error(`Anthropic API error ${resp.status}: ${data?.error?.message ?? JSON.stringify(data).slice(0, 120)}`);
      return { text: data.content?.[0]?.text ?? '', usage: data.usage ?? {}, model: data.model ?? model };
    }

    if (cfg.protocol === 'gemini') {
      const resp = await fetch(`${cfg.endpoint}/${model}:generateContent?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: mt } }),
      });
      const data: any = await resp.json();
      if (!resp.ok) throw new Error(`Gemini API error ${resp.status}: ${data?.error?.message ?? JSON.stringify(data).slice(0, 120)}`);
      const meta = data.usageMetadata ?? {};
      return {
        text: data.candidates?.[0]?.content?.parts?.[0]?.text ?? '',
        usage: { prompt_tokens: meta.promptTokenCount ?? 0, completion_tokens: meta.candidatesTokenCount ?? 0, total_tokens: meta.totalTokenCount ?? 0 },
        model,
      };
    }

    if (cfg.protocol === 'hf') {
      const resp = await fetch(`${cfg.endpoint}/${model}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ inputs: prompt, parameters: { max_new_tokens: mt, return_full_text: false } }),
      });
      const data: any = await resp.json();
      if (!resp.ok) throw new Error(`HuggingFace API error ${resp.status}: ${data?.error ?? JSON.stringify(data).slice(0, 120)}`);
      const text = Array.isArray(data) ? (data[0]?.generated_text ?? '') : (data?.generated_text ?? '');
      return { text, usage: { total_tokens: Math.ceil(prompt.length / 4) + mt }, model };
    }

    throw new Error(`Unsupported protocol: ${cfg.protocol}`);
  }

  /**
   * Full payment flow:
   * balance check → escrow lock → API call → proof → escrow release/refund
   */
  async payForAPIUsage(opts: {
    provider: SupportedProvider;
    estimatedCost?: number;
    prompt?: string;
    model?: string;
    taskId?: string;
    maxTokens?: number;
    userScope: string;
    executionFeeRate: number;
    tierId: string;
  }): Promise<ApiPaymentResult> {
    const cfg = PROVIDER_CONFIGS[opts.provider];
    const hasKey = !!(process.env[cfg.envKey] || '');
    const taskId = opts.taskId ?? this.deps.nextId('apitask');
    const prompt = opts.prompt ?? '';
    const maxTokens = Math.max(1, Math.min(opts.maxTokens ?? 150, 1024));

    // ─ Cost estimation
    let estimatedCost = this.estimateCost(opts.provider, opts.estimatedCost);

    // ─ Vault balance check + graceful degradation
    let vaultBalance = 0;
    try { vaultBalance = await this.deps.getVaultBalance(opts.userScope); } catch (_) { /* non-blocking */ }
    const fuelLow = vaultBalance > 0 && vaultBalance < estimatedCost && estimatedCost > 0.01;
    let actualModel = opts.model ?? cfg.defaultModel;
    let degraded = false;
    if (fuelLow) {
      actualModel = cfg.fallbackModel;
      estimatedCost = parseFloat((estimatedCost * 0.3).toFixed(6));
      degraded = true;
    }

    // ─ Step 1: Escrow V2 lock
    const escrowId = this.deps.nextId('escrow');
    const escrow: EscrowRecord = {
      id: escrowId, amountUsdc: estimatedCost, status: 'locked',
      purpose: 'api-usage', provider: opts.provider, model: actualModel,
      taskId, deliveryCondition: 'api-success-proof', createdAt: new Date().toISOString(),
    };
    await this.deps.lockEscrow(escrow);

    // ─ Step 2: API call
    let response: LlmCallResult | null = null;
    let proofHash: string | null = null;
    let actualCost = estimatedCost;
    let status: 'settled' | 'locked' | 'refunded' = prompt ? 'locked' : 'locked';
    let apiError: string | null = null;

    if (prompt) {
      try {
        const llmResult = await this.callLLM(opts.provider, actualModel, prompt, maxTokens);

        // ─ Step 3: Proof generation
        const responseHash = this.deps.generateProof(llmResult.text.slice(0, 500) + ':' + taskId);
        proofHash = this.deps.generateProof(`api-success-proof:${opts.provider}:${taskId}:${responseHash}`);

        // Actual cost from token usage
        const totalTokens = (llmResult.usage.total_tokens ?? 0) ||
          ((llmResult.usage.prompt_tokens ?? llmResult.usage.input_tokens ?? 0) +
           (llmResult.usage.completion_tokens ?? llmResult.usage.output_tokens ?? 0));
        actualCost = totalTokens > 0 ? parseFloat((totalTokens * cfg.pricePerKTokens / 1000).toFixed(6)) : estimatedCost;
        actualCost = Math.max(actualCost, 0.000001);
        response = { ...llmResult, model: llmResult.model ?? actualModel };

        // ─ Step 4: Escrow auto-release
        await this.deps.updateEscrow(escrowId, { status: 'settled', proof: proofHash, settledAt: new Date().toISOString(), amountUsdc: actualCost });
        status = 'settled';

        // ─ Collect Opacus fee
        const opacusFee = parseFloat((actualCost * opts.executionFeeRate).toFixed(6));
        this.deps.collectFee(opts.userScope, opacusFee, 'api_usage', { taskId, provider: opts.provider, model: actualModel, tierId: opts.tierId });
      } catch (err) {
        // ─ Step 5: Auto-refund on failure
        await this.deps.updateEscrow(escrowId, { status: 'refunded', refundedAt: new Date().toISOString(), error: String((err as Error).message ?? err).slice(0, 200) });
        status = 'refunded';
        apiError = String((err as Error).message ?? err).slice(0, 300);
      }
    }

    // ─ Log task
    this.deps.logTask({ id: taskId, type: 'api_usage', kineticTask: true, status: status === 'settled' ? 'completed' : status, provider: opts.provider, model: actualModel, prompt: prompt.slice(0, 200) || '(no prompt)', amountUsdc: actualCost, proof: proofHash, userScope: opts.userScope, createdAt: new Date().toISOString() });

    if (apiError) {
      throw new Error(apiError);
    }

    return {
      ok: true, taskId, provider: opts.provider, model: actualModel, status,
      response,
      proof: proofHash,
      escrow: { id: escrowId, status: escrow.status, deliveryCondition: 'api-success-proof' },
      cost: { estimated: estimatedCost, actual: actualCost, currency: 'USDC' },
      fuelLow, degraded,
      degradedReason: degraded ? `Low vault balance — using fallback model ${actualModel}` : null,
      simulatedKeys: !hasKey,
      escrowFlow: 'Escrow locked → API called → proof generated → escrow auto-released',
      message: status === 'settled'
        ? `${opts.provider} (${actualModel}) responded. Escrow settled. Cost: ${actualCost} USDC.${degraded ? ` [Degraded: ${actualModel}]` : ''}${response?.simulated ? ` [Simulation — set ${cfg.envKey}]` : ''}`
        : `Escrow locked for ${opts.provider} (${actualModel}). Provide a prompt to call the API.`,
    };
  }
}
