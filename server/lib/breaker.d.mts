export interface BreakerOptions {
  threshold?: number;
  cooldownMs?: number;
  now?: () => number;
}

export interface Breaker {
  allow(): boolean;
  success(): void;
  failure(): void;
  readonly state: 'closed' | 'open' | 'half-open';
  readonly failures: number;
}

export declare function createBreaker(options?: BreakerOptions): Breaker;
