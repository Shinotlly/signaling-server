const { Queue, Worker } = require('bullmq');
const config = require('../config');
const logger = require('../logger');

// Write-Behind pattern: the socket layer delivers to the recipient first
// and returns immediately; the DB write happens asynchronously here so
// Postgres latency never sits on the real-time delivery path.
const connection = {
  host: config.redis.host,
  port: config.redis.port,
  password: config.redis.password,
};

const messageQueue = new Queue('signal-messages', { connection });

async function enqueuePersist(payload) {
  // Fire-and-forget from the caller's perspective; failures are retried
  // by BullMQ's backoff, not by the socket handler.
  await messageQueue.add('persist-message', payload, {
    attempts: 5,
    backoff: { type: 'exponential', delay: 1000 },
    removeOnComplete: 1000,
    removeOnFail: 5000,
  });
}

// The worker (can also run as a separate process/deployment) drains the
// queue and performs the actual Postgres write.
function startWorker(persistFn) {
  const worker = new Worker(
    'signal-messages',
    async (job) => persistFn(job.data),
    { connection, concurrency: 20 }
  );

  worker.on('failed', (job, err) =>
    logger.error({ jobId: job?.id, err }, 'message persistence failed after retries')
  );

  return worker;
}

module.exports = { messageQueue, enqueuePersist, startWorker };
