/**
 * Rate limiter token-bucket em memória (por chave: usuário+ferramenta).
 * Em produção multi-instância, substituir por Redis/Upstash mantendo a mesma interface.
 */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; updated: number }>();

  constructor(private readonly capacity: number, private readonly refillPerSecond: number, private readonly now = () => Date.now()) {}

  take(key: string, cost = 1): { ok: boolean; retryAfterMs: number } {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.capacity, updated: t };
    b.tokens = Math.min(this.capacity, b.tokens + ((t - b.updated) / 1000) * this.refillPerSecond);
    b.updated = t;
    if (b.tokens >= cost) {
      b.tokens -= cost;
      this.buckets.set(key, b);
      return { ok: true, retryAfterMs: 0 };
    }
    this.buckets.set(key, b);
    return { ok: false, retryAfterMs: Math.ceil(((cost - b.tokens) / this.refillPerSecond) * 1000) };
  }
}
