/**
 * Tests for the per-service FIFO queue (lib/ai/queue.ts).
 * Run: npx tsc lib/ai/queue.test.ts --outDir .test-out --module
 *        commonjs --target es2020 --esModuleInterop --skipLibCheck
 *        && node .test-out/lib/ai/queue.test.js; rm -rf .test-out
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { ServiceQueue, ServiceBusyError } from "./queue";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // Concurrency cap: with cap 2, five tasks never run more than 2 at once.
  const queue = new ServiceQueue({ concurrency: 2, maxQueue: 10 });
  let running = 0;
  let maxRunning = 0;
  const order: number[] = [];
  const tasks = [1, 2, 3, 4, 5].map((n) =>
    queue.run("guide-generation:complex", async () => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      order.push(n);
      await sleep(10);
      running -= 1;
      return n;
    })
  );
  const results = await Promise.all(tasks);
  assert.deepEqual(results, [1, 2, 3, 4, 5]);
  assert.ok(maxRunning <= 2, `max concurrent was ${maxRunning}, cap is 2`);
  assert.equal(queue.maxActiveSeen("guide-generation:complex"), 2);

  // FIFO: tasks start in submission order.
  assert.deepEqual(order, [1, 2, 3, 4, 5]);

  // A full queue refuses honestly with a position — never silently drops.
  const small = new ServiceQueue({ concurrency: 1, maxQueue: 1 });
  const first = small.run("tutor-chat:complex", async () => {
    await sleep(50);
    return "first";
  });
  const second = small.run("tutor-chat:complex", async () => "second");
  let busy: ServiceBusyError | null = null;
  try {
    await small.run("tutor-chat:complex", async () => "third");
  } catch (err) {
    busy = err as ServiceBusyError;
  }
  assert.ok(busy instanceof ServiceBusyError, "expected ServiceBusyError");
  assert.equal(busy.serviceId, "tutor-chat:complex");
  assert.ok(busy.position >= 1, "busy error must carry a queue position");
  assert.ok(busy.retryAfterMs > 0, "busy error must carry a retry delay");
  assert.equal(await first, "first");
  assert.equal(await second, "second");

  // Queues are per service: a busy Guide AI does not block Tutor AI.
  const mixed = new ServiceQueue({ concurrency: 1, maxQueue: 0 });
  const blocker = mixed.run("guide-generation:complex", async () => {
    await sleep(30);
    return "guide";
  });
  const tutorResult = await mixed.run("tutor-chat:complex", async () => "tutor");
  assert.equal(tutorResult, "tutor");
  assert.equal(await blocker, "guide");

  // A failing task releases its slot: the next waiter still runs
  // (FIFO under failure — a provider error must not wedge the queue).
  const failQueue = new ServiceQueue({ concurrency: 1, maxQueue: 5 });
  let threw = false;
  try {
    await failQueue.run("check-lines:complex", async () => {
      throw new Error("provider down");
    });
  } catch {
    threw = true;
  }
  assert.equal(threw, true);
  assert.equal(failQueue.active("check-lines:complex"), 0);
  assert.equal(
    await failQueue.run("check-lines:complex", async () => "recovered"),
    "recovered",
    "slot must be free for the next request after a failure"
  );

  // Depth reporting tracks the line.
  const depthQueue = new ServiceQueue({ concurrency: 1, maxQueue: 5 });
  const hold = depthQueue.run("music:complex", async () => {
    await sleep(40);
    return "hold";
  });
  const waiting = depthQueue.run("music:complex", async () => "waited");
  await sleep(5);
  assert.equal(depthQueue.depth("music:complex"), 1);
  assert.equal(depthQueue.active("music:complex"), 1);
  assert.equal(await hold, "hold");
  assert.equal(await waiting, "waited");
  assert.equal(depthQueue.depth("music:complex"), 0);

  // Wave 26 Job D — bounded wait: a caller that cannot usefully
  // wait (the grade-answer route, client cap 12s) is refused with
  // a ServiceBusyError instead of sitting in line indefinitely,
  // and the timed-out waiter leaves the line so no slot leaks.
  const busyQueue = new ServiceQueue({ concurrency: 1, maxQueue: 5 });
  const holder = busyQueue.run("tutor-chat:easy", async () => {
    await sleep(200);
    return "holder";
  });
  await sleep(5);
  const start = Date.now();
  let timedOut: unknown = null;
  try {
    await busyQueue.acquire("tutor-chat:easy", { maxWaitMs: 50 });
  } catch (err) {
    timedOut = err;
  }
  const waitedMs = Date.now() - start;
  assert.ok(timedOut instanceof ServiceBusyError);
  assert.ok(
    waitedMs < 150,
    `bounded wait refused in ~${waitedMs}ms, not after the 200ms holder`
  );
  assert.equal(busyQueue.depth("tutor-chat:easy"), 0);
  assert.equal(busyQueue.active("tutor-chat:easy"), 1);
  assert.equal(await holder, "holder");
  assert.equal(busyQueue.active("tutor-chat:easy"), 0);
  // The next request after the refusal still gets a slot.
  assert.equal(
    await busyQueue.run("tutor-chat:easy", async () => "after"),
    "after"
  );

  // A waiter granted BEFORE its deadline still runs — the timer
  // must not reject a request that already got its slot.
  const quickQueue = new ServiceQueue({ concurrency: 1, maxQueue: 5 });
  const quickHold = quickQueue.run("tutor-chat:easy", async () => {
    await sleep(20);
    return "quick-hold";
  });
  const quickWait = quickQueue.acquire("tutor-chat:easy", {
    maxWaitMs: 500,
  });
  const quickSlot = await quickWait;
  assert.equal(quickQueue.depth("tutor-chat:easy"), 0);
  quickSlot.release();
  assert.equal(await quickHold, "quick-hold");
  assert.equal(quickQueue.active("tutor-chat:easy"), 0);

  console.log("queue.test.ts: all assertions passed");
}

void main();
