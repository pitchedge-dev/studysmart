/**
 * Per-service-per-tier circuit breaker (StudySMART "own AIs", Dec 5).
 *
 * WHY: Gemini goes into overload waves and a dead provider used to eat
 * the whole 50s budget while the rest of the chain waited. The breaker
 * watches every provider-MODEL *per service tier*: after N consecutive
 * failures for that tier, the model is cooled down for that tier only
 * — a quota failure in Guide AI never changes Tutor AI's provider
 * choice, and a cooled-down model is skipped before the route wastes
 * wall-clock on it. Cooling is per MODEL (key = "provider/model",
 * see lib/ai/router.ts modelKeyOf), not per provider: per-model
 * quotas are separate, so a rate-limited model failing while a
 * sibling model on the same provider still serves is a real save.
 * After the cooldown expires the next attempt is a probe: if it
 * succeeds the model is healthy again, if it fails it cools down
 * again.
 *
 * State is in-memory per serverless instance. That is a deliberate
 * limit, not a bug: the shared Supabase cache (see lib/ai/cache.ts)
 * is what protects all instances from identical requests, while the
 * breaker protects each instance from hammering a provider that is
 * already failing for it.
 *
 * HONESTY: this is routing + failure bookkeeping around the existing
 * live provider chains. It is NOT a trained model.
 */

export type BreakerOptions = {
  /** Consecutive failures before cooling down. Default 3. */
  failureThreshold?: number;
  /** Cooldown in ms. Default 60_000. */
  cooldownMs?: number;
};

type ProviderState = {
  consecutiveFailures: number;
  cooledUntilMs: number;
};

/** One breaker instance — one per service, keyed by provider. */
export class CircuitBreaker {
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly states = new Map<string, ProviderState>();

  constructor(options: BreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 3;
    this.cooldownMs = options.cooldownMs ?? 60_000;
  }

  private stateFor(providerKey: string): ProviderState {
    let state = this.states.get(providerKey);
    if (!state) {
      state = { consecutiveFailures: 0, cooledUntilMs: 0 };
      this.states.set(providerKey, state);
    }
    return state;
  }

  /** True when the provider may be tried for this service right now. */
  isAvailable(providerKey: string, nowMs: number = Date.now()): boolean {
    const state = this.states.get(providerKey);
    if (!state) return true;
    return nowMs >= state.cooledUntilMs;
  }

  /** Milliseconds until the provider is tried again (0 when available). */
  cooldownRemainingMs(providerKey: string, nowMs: number = Date.now()): number {
    const state = this.states.get(providerKey);
    if (!state) return 0;
    return Math.max(0, state.cooledUntilMs - nowMs);
  }

  /** Record a successful call: the provider is healthy again. */
  recordSuccess(providerKey: string): void {
    const state = this.stateFor(providerKey);
    state.consecutiveFailures = 0;
    state.cooledUntilMs = 0;
  }

  /**
   * Record a failed call. At the threshold the provider cools down.
   * A failure during a probe (cooldown just expired) cools it down
   * again immediately — a hanging provider does not get a second
   * free attempt in the same wave.
   */
  recordFailure(providerKey: string, nowMs: number = Date.now()): void {
    const state = this.stateFor(providerKey);
    state.consecutiveFailures += 1;
    if (state.consecutiveFailures >= this.failureThreshold) {
      state.cooledUntilMs = nowMs + this.cooldownMs;
    }
  }

  /** How many providers are currently cooled down (for health). */
  cooledDownCount(nowMs: number = Date.now()): number {
    let count = 0;
    for (const state of this.states.values()) {
      if (nowMs < state.cooledUntilMs) count += 1;
    }
    return count;
  }

  /** Test/ops reset — clears all state. */
  reset(): void {
    this.states.clear();
  }
}

/**
 * One breaker per service id. Services never share a breaker, so a
 * failure in service A can never cool a provider down for service B.
 */
const breakers = new Map<string, CircuitBreaker>();

export function breakerForService(serviceId: string): CircuitBreaker {
  let breaker = breakers.get(serviceId);
  if (!breaker) {
    breaker = new CircuitBreaker();
    breakers.set(serviceId, breaker);
  }
  return breaker;
}

/** Test/ops reset — clears every service's breaker. */
export function resetAllBreakers(): void {
  breakers.clear();
}
