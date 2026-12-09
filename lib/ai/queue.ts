/**
 * Per-service FIFO request queue (StudySMART "own AIs", Dec 5).
 *
 * WHY: when 600 students hit the site at once, every request used to
 * fan out to the providers at the same time and the free tiers fell
 * over together. Each AI service now has its own queue with its own
 * concurrency cap, so a spike in Guide AI never starves Tutor AI,
 * and a busy service answers honestly ("you're #3 in line, retry in
 * Ns") instead of failing with a provider error.
 *
 * No request is silently dropped: a request either runs, waits in
 * line, or — only when the line itself is full — is refused with a
 * ServiceBusyError carrying its position and a retry delay, so the
 * client can retry with backoff. State is in-memory per serverless
 * instance; the shared Supabase cache (lib/ai/cache.ts) is what
 * absorbs identical requests across instances.
 */

export class ServiceBusyError extends Error {
  readonly serviceId: string;
  /** Position in line when refused (1 = next to run). */
  readonly position: number;
  /** Suggested wait before retrying, in ms. */
  readonly retryAfterMs: number;

  constructor(serviceId: string, position: number, retryAfterMs: number) {
    super(
      `The ${serviceId} service is busy right now — you are #${position} in line. Please try again in a few seconds.`
    );
    this.name = "ServiceBusyError";
    this.serviceId = serviceId;
    this.position = position;
    this.retryAfterMs = retryAfterMs;
  }
}

export type ServiceQueueOptions = {
  /** Default max requests running at once per service. Default 3. */
  concurrency?: number;
  /** Max requests waiting in line before refusing new ones. Default 25. */
  maxQueue?: number;
  /** Suggested retry delay when the queue is full, in ms. Default 5000. */
  retryAfterMs?: number;
};

type Waiter = {
  resolve: () => void;
  reject: (err: Error) => void;
  enqueuedAtMs: number;
  /** Bounded-wait timer (Wave 26 Job D) — cleared when the slot is granted. */
  timeout?: ReturnType<typeof setTimeout>;
};

type ServiceState = {
  active: number;
  waiting: Waiter[];
  maxActiveSeen: number;
  /** Per-service cap, set on first use (defaults to the queue default). */
  concurrency: number;
};

/** One queue per service id. */
export class ServiceQueue {
  private readonly concurrency: number;
  private readonly maxQueue: number;
  private readonly retryAfterMs: number;
  private readonly states = new Map<string, ServiceState>();

  constructor(options: ServiceQueueOptions = {}) {
    this.concurrency = options.concurrency ?? 3;
    this.maxQueue = options.maxQueue ?? 25;
    this.retryAfterMs = options.retryAfterMs ?? 5_000;
  }

  private stateFor(serviceId: string, concurrency?: number): ServiceState {
    let state = this.states.get(serviceId);
    if (!state) {
      state = {
        active: 0,
        waiting: [],
        maxActiveSeen: 0,
        concurrency: concurrency ?? this.concurrency,
      };
      this.states.set(serviceId, state);
    } else if (
      typeof concurrency === "number" &&
      state.active === 0 &&
      state.waiting.length === 0
    ) {
      // Adopt a new cap only while the service is idle, so a cap
      // change never strands a running request.
      state.concurrency = concurrency;
    }
    return state;
  }

  /** The concurrency cap currently in force for a service. */
  cap(serviceId: string): number {
    return this.stateFor(serviceId).concurrency;
  }

  /** How many requests are waiting in line for this service. */
  depth(serviceId: string): number {
    return this.stateFor(serviceId).waiting.length;
  }

  /** How many requests are running right now for this service. */
  active(serviceId: string): number {
    return this.stateFor(serviceId).active;
  }

  /** Highest concurrency this queue has seen (tests + health). */
  maxActiveSeen(serviceId: string): number {
    return this.stateFor(serviceId).maxActiveSeen;
  }

  /**
   * Run `fn` when a slot frees up for this service. Resolves with
   * fn's value. Throws ServiceBusyError (with position) when the
   * line is full instead of queueing forever.
   */
  async run<T>(
    serviceId: string,
    fn: () => Promise<T>,
    opts?: { concurrency?: number; maxWaitMs?: number }
  ): Promise<T> {
    const slot = await this.acquire(serviceId, opts);
    try {
      return await fn();
    } finally {
      slot.release();
    }
  }

  /**
   * Acquire one concurrency slot for this service. Waits in line
   * when the service is at its cap. The caller MUST call release(),
   * ideally in a finally block — run() does this for you.
   *
   * `maxWaitMs` (Wave 26 Job D) bounds the wait: a caller that
   * cannot usefully wait — the grade-answer route, whose client
   * already gives up after 12s — is refused with a
   * ServiceBusyError instead of sitting in line indefinitely
   * while a saturated service burns the student's wait. The
   * timed-out waiter is removed from the line, so no slot leaks.
   * Omitted (the default) keeps the old unbounded wait for the
   * long routes that need it.
   */
  acquire(
    serviceId: string,
    opts?: { concurrency?: number; maxWaitMs?: number }
  ): Promise<{ release: () => void }> {
    const state = this.stateFor(serviceId, opts?.concurrency);
    if (state.active < state.concurrency) {
      return Promise.resolve(this.takeSlot(serviceId, state));
    }
    if (state.waiting.length >= this.maxQueue) {
      const position = state.waiting.length + 1;
      return Promise.reject(
        new ServiceBusyError(serviceId, position, this.retryAfterMs)
      );
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        resolve: () => {
          if (waiter.timeout !== undefined) clearTimeout(waiter.timeout);
          resolve(this.takeSlot(serviceId, state));
        },
        reject: (err: Error) => {
          if (waiter.timeout !== undefined) clearTimeout(waiter.timeout);
          reject(err);
        },
        enqueuedAtMs: Date.now(),
      };
      if (typeof opts?.maxWaitMs === "number") {
        waiter.timeout = setTimeout(() => {
          const idx = state.waiting.indexOf(waiter);
          if (idx !== -1) state.waiting.splice(idx, 1);
          reject(
            new ServiceBusyError(
              serviceId,
              state.waiting.length + 1,
              this.retryAfterMs
            )
          );
        }, opts.maxWaitMs);
      }
      state.waiting.push(waiter);
    });
  }

  private takeSlot(
    serviceId: string,
    state: ServiceState
  ): { release: () => void } {
    state.active += 1;
    if (state.active > state.maxActiveSeen) {
      state.maxActiveSeen = state.active;
    }
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        state.active = Math.max(0, state.active - 1);
        const next = state.waiting.shift();
        if (next) next.resolve();
      },
    };
  }

  /** Test/ops reset — clears every service's queue (waiting requests are rejected). */
  reset(): void {
    for (const state of this.states.values()) {
      for (const waiter of state.waiting) {
        if (waiter.timeout !== undefined) clearTimeout(waiter.timeout);
        waiter.reject(new Error("Service queue reset."));
      }
    }
    this.states.clear();
  }
}

/** The shared queue all services run through. */
export const serviceQueue = new ServiceQueue();

/** Test/ops reset for the shared queue. */
export function resetServiceQueue(): void {
  serviceQueue.reset();
}
