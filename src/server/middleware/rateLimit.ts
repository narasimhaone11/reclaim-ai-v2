import { AppHttpError } from './errorHandler.ts';

interface WindowState {
  timestamps: number[];
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, WindowState>();

  public checkAndConsume(
    key: string,
    maxRequests: number,
    windowMs: number,
    message = 'Too many attempts. Please wait a moment and try again.',
    nowMs = Date.now(),
  ): void {
    const cutoff = nowMs - windowMs;
    const state = this.buckets.get(key) ?? { timestamps: [] };
    state.timestamps = state.timestamps.filter((ts) => ts > cutoff);

    if (state.timestamps.length >= maxRequests) {
      this.buckets.set(key, state);
      throw new AppHttpError(429, 'RATE_LIMITED', message);
    }

    state.timestamps.push(nowMs);
    this.buckets.set(key, state);

    if (this.buckets.size > 5000) {
      for (const [k, v] of this.buckets.entries()) {
        if (v.timestamps.every((ts) => ts <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }
  }

  public clearAll(): void {
    this.buckets.clear();
  }
}

export const defaultRateLimiter = new SlidingWindowRateLimiter();
