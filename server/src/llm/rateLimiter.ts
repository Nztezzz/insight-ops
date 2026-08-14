/** Simple token-bucket rate limiter to avoid excessive repeated LLM calls (Requirement 4.6). */
export class TokenBucketRateLimiter {
  private tokens: number;
  private lastRefill: number;

  constructor(private readonly maxTokens: number, private readonly refillPerMs: number) {
    this.tokens = maxTokens;
    this.lastRefill = Date.now();
  }

  /** Returns true if a call is allowed right now (and consumes a token). */
  tryAcquire(): boolean {
    this.refill();
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefill;
    if (elapsed <= 0) return;
    this.tokens = Math.min(this.maxTokens, this.tokens + elapsed * this.refillPerMs);
    this.lastRefill = now;
  }
}
