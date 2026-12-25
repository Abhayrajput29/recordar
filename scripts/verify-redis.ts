import 'dotenv/config';
import IORedis from 'ioredis';
import { Queue, UnrecoverableError, Worker } from 'bullmq';

/**
 * Live Redis & BullMQ integration verification suite (isolated temp queue).
 * Tests:
 * 1. Redis connectivity (PING)
 * 2. Delayed job scheduling & execution timing
 * 3. Duplicate jobId prevention
 * 4. Job cancellation while queued
 * 5. Worker restart / persistent job recovery
 * 6. Retry on transient error (attempt 1 fails -> attempt 2 succeeds)
 * 7. UnrecoverableError stops retrying immediately
 */
async function main(): Promise<void> {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    console.error('BLOCKED: REDIS_URL is not set.');
    process.exit(2);
  }

  const queueName = `recordar-verify-${Date.now()}`;
  const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  const queue = new Queue(queueName, { connection });
  const results: Array<{ check: string; status: 'PASS' | 'FAIL'; detail?: string }> = [];

  const check = (name: string, ok: boolean, detail?: string) => {
    results.push({ check: name, status: ok ? 'PASS' : 'FAIL', detail });
    if (!ok) {
      throw new Error(`Redis/BullMQ check failed: ${name} (${detail ?? ''})`);
    }
  };

  try {
    // 1. Redis PING
    const pong = await connection.ping();
    check('redis_ping', pong === 'PONG', pong);

    // 2. Duplicate jobId deduplication
    const j1 = await queue.add('dedupe', { kind: 'dedupe' }, { jobId: 'dup-fixed-id', delay: 60_000 });
    const j2 = await queue.add('dedupe', { kind: 'dedupe' }, { jobId: 'dup-fixed-id', delay: 60_000 });
    const delayedBefore = await queue.getDelayedCount();
    check('duplicate_job_id_prevented', j1.id === j2.id && delayedBefore === 1, `delayed=${delayedBefore}`);

    // 3. Cancel queued job
    await j1.remove();
    const afterCancel = await queue.getDelayedCount();
    check('cancel_queued_job', afterCancel === 0, `delayed=${afterCancel}`);

    // 4. Enqueue while worker is DOWN (simulates worker restart / persistence)
    const enqueueAt = Date.now();
    await queue.add('delayed-test', { kind: 'delayed' }, { jobId: 'delayed-1', delay: 200 });
    await queue.add(
      'retry-test',
      { kind: 'retry' },
      { jobId: 'retry-1', attempts: 3, backoff: { type: 'fixed', delay: 100 } }
    );
    await queue.add(
      'unrecoverable-test',
      { kind: 'unrecoverable' },
      { jobId: 'unrec-1', attempts: 3, backoff: { type: 'fixed', delay: 100 } }
    );

    const processed: Record<string, number> = {};
    let delayedLatencyMs = 0;

    // Wait briefly to prove jobs persist in Redis with no active worker
    await new Promise((r) => setTimeout(r, 120));

    // Start worker (simulates restart recovery)
    const worker = new Worker(
      queueName,
      async (job) => {
        processed[job.data.kind] = (processed[job.data.kind] ?? 0) + 1;
        if (job.data.kind === 'delayed') {
          delayedLatencyMs = Date.now() - enqueueAt;
          return 'ok';
        }
        if (job.data.kind === 'retry' && job.attemptsMade === 0) {
          throw new Error('Simulated transient 503 error');
        }
        if (job.data.kind === 'unrecoverable') {
          throw new UnrecoverableError('Simulated permanent 400 error');
        }
        return 'ok';
      },
      { connection, concurrency: 3 }
    );

    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (
          processed.delayed === 1 &&
          processed.retry === 2 &&
          processed.unrecoverable === 1
        ) {
          clearInterval(timer);
          resolve();
        }
      }, 50);
      setTimeout(() => {
        clearInterval(timer);
        resolve();
      }, 5000);
    });

    await worker.close();

    check(
      'delayed_job_timing_and_recovery',
      processed.delayed === 1 && delayedLatencyMs >= 180,
      `runs=${processed.delayed}, latencyMs=${delayedLatencyMs}`
    );
    check(
      'transient_error_retried_and_succeeded',
      processed.retry === 2,
      `attempts=${processed.retry}`
    );
    check(
      'unrecoverable_error_not_retried',
      processed.unrecoverable === 1,
      `attempts=${processed.unrecoverable}`
    );

    console.log(
      JSON.stringify(
        { totalChecks: results.length, passed: results.filter((r) => r.status === 'PASS').length, results },
        null,
        2
      )
    );
  } finally {
    await queue.obliterate({ force: true }).catch(() => undefined);
    await queue.close();
    await connection.quit();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
