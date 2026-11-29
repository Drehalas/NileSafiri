export interface KineticLedgerRecord {
  userId: string;
  usdcBalance: number;
  totalCredited: number;
  totalDebited: number;
  lastUpdated: number;
}

export interface LedgerMutationMeta {
  source: 'deposit-listener' | 'task-settlement' | 'manual-adjustment';
  txHash?: string;
  taskId?: string;
  note?: string;
}

export interface KineticLedgerDeps {
  userId: string;
  getRecord: () => KineticLedgerRecord | null;
  setRecord: (next: KineticLedgerRecord) => void;
  appendLedgerEvent?: (event: any) => void;
}

export class KineticLedgerService {
  private static userLocks: Map<string, Promise<any>> = new Map();

  constructor(private readonly deps: KineticLedgerDeps) {}

  private current(): KineticLedgerRecord {
    const existing = this.deps.getRecord();
    if (existing) return existing;
    const base: KineticLedgerRecord = {
      userId: this.deps.userId,
      usdcBalance: 0,
      totalCredited: 0,
      totalDebited: 0,
      lastUpdated: Date.now(),
    };
    this.deps.setRecord(base);
    return base;
  }

  private async withUserLock<T>(fn: () => Promise<T>): Promise<T> {
    const key = this.deps.userId;
    const previous = KineticLedgerService.userLocks.get(key) || Promise.resolve();
    const next = previous.catch(() => undefined).then(fn);
    KineticLedgerService.userLocks.set(key, next.finally(() => {
      if (KineticLedgerService.userLocks.get(key) === next) {
        KineticLedgerService.userLocks.delete(key);
      }
    }));
    return next;
  }

  getBalance(): number {
    return Number(this.current().usdcBalance || 0);
  }

  async credit(amountUsdc: number, meta: LedgerMutationMeta): Promise<KineticLedgerRecord> {
    return this.withUserLock(async () => {
      const amount = Number(amountUsdc || 0);
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Ledger credit amount must be greater than zero');
      const curr = this.current();
      const next: KineticLedgerRecord = {
        ...curr,
        usdcBalance: Number((curr.usdcBalance + amount).toFixed(6)),
        totalCredited: Number((curr.totalCredited + amount).toFixed(6)),
        lastUpdated: Date.now(),
      };
      this.deps.setRecord(next);
      if (this.deps.appendLedgerEvent) {
        this.deps.appendLedgerEvent({ type: 'credit', amountUsdc: amount, userId: this.deps.userId, meta, at: Date.now() });
      }
      return next;
    });
  }

  async debit(amountUsdc: number, meta: LedgerMutationMeta): Promise<KineticLedgerRecord> {
    return this.withUserLock(async () => {
      const amount = Number(amountUsdc || 0);
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Ledger debit amount must be greater than zero');
      const curr = this.current();
      if ((curr.usdcBalance + 1e-9) < amount) throw new Error('ESCROW_INSUFFICIENT: ledger balance is insufficient');
      const next: KineticLedgerRecord = {
        ...curr,
        usdcBalance: Number((curr.usdcBalance - amount).toFixed(6)),
        totalDebited: Number((curr.totalDebited + amount).toFixed(6)),
        lastUpdated: Date.now(),
      };
      this.deps.setRecord(next);
      if (this.deps.appendLedgerEvent) {
        this.deps.appendLedgerEvent({ type: 'debit', amountUsdc: amount, userId: this.deps.userId, meta, at: Date.now() });
      }
      return next;
    });
  }
}
