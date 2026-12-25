// Local demo only. Leave existing dead-letter messages in place.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const amqp = require('amqplib');
async function check() {
  const conn = await amqp.connect(process.env.RABBITMQ_URL);
  try {
    const channel = await conn.createConfirmChannel();
    const dead = 'order.notifications.dlq';
    assert.equal((await channel.checkQueue(dead)).messageCount, 0, 'Run with an empty demo DLQ');
    const jobId = 'retry-check-' + randomUUID();
    // Missing order data makes each delivery fail deterministically.
    channel.sendToQueue('order.notifications', Buffer.from(JSON.stringify({ jobId, attempt: 1 })));
    await channel.waitForConfirms();
    for (let i = 0; i < 60; i++) {
      const message = await channel.get(dead);
      if (message) {
        const result = JSON.parse(message.content.toString());
        if (result.jobId !== jobId) {
          channel.nack(message, false, true);
          throw Error('Another job reached the DLQ before the probe');
        }
        channel.ack(message);
        assert.equal(result.attempt, 4);
        assert.equal(result.error, 'Invalid job');
        console.log('PASS: RabbitMQ delivered the job through both retry queues and then the DLQ.');
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('Timed out waiting for dead-letter delivery');
  } finally { await conn.close(); }
}
check().catch(err => { console.error(err.message); process.exitCode = 1; });
