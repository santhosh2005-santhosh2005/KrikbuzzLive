'use strict';

const EventEmitter = require('node:events');

/**
 * Pluggable Pub/Sub layer for G1 multi-instance WebSocket scaling.
 * - Uses Redis Pub/Sub when REDIS_URL is provided and reachable.
 * - Falls back cleanly to in-process EventEmitter otherwise.
 */
async function createPubSub({ redisUrl, instanceId = 'local' } = {}) {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);

  let mode = 'memory';
  let pubClient = null;
  let subClient = null;
  const subscribedChannels = new Set();

  if (redisUrl) {
    try {
      const { createClient } = require('redis');
      pubClient = createClient({ url: redisUrl });
      subClient = createClient({ url: redisUrl });

      pubClient.on('error', (err) => {
        console.warn(`[pubsub] Redis pub error: ${err.message}`);
      });
      subClient.on('error', (err) => {
        console.warn(`[pubsub] Redis sub error: ${err.message}`);
      });

      await Promise.all([pubClient.connect(), subClient.connect()]);
      mode = 'redis';
      console.log(`[pubsub] Connected to Redis at ${redisUrl} (instance=${instanceId})`);
    } catch (err) {
      console.warn(`[pubsub] Redis unavailable (${err.message}); falling back to in-memory pub/sub.`);
      try {
        if (pubClient?.isOpen) await pubClient.disconnect();
        if (subClient?.isOpen) await subClient.disconnect();
      } catch (_) {}
      pubClient = null;
      subClient = null;
      mode = 'memory';
    }
  }

  async function publish(channel, payload) {
    const raw = JSON.stringify({ ...payload, _origin: instanceId });
    if (mode === 'redis' && pubClient) {
      await pubClient.publish(channel, raw);
    } else {
      emitter.emit(channel, payload);
    }
  }

  async function subscribe(channel, handler) {
    if (mode === 'redis' && subClient) {
      if (!subscribedChannels.has(channel)) {
        subscribedChannels.add(channel);
        await subClient.subscribe(channel, (message) => {
          try {
            const parsed = JSON.parse(message);
            emitter.emit(channel, parsed);
          } catch (err) {
            console.warn(`[pubsub] Invalid JSON on ${channel}: ${err.message}`);
          }
        });
      }
    }
    emitter.on(channel, handler);
    return () => emitter.off(channel, handler);
  }

  async function close() {
    emitter.removeAllListeners();
    if (mode === 'redis') {
      try {
        if (subClient?.isOpen) await subClient.quit();
        if (pubClient?.isOpen) await pubClient.quit();
      } catch (_) {}
    }
  }

  return {
    get mode() {
      return mode;
    },
    publish,
    subscribe,
    close,
  };
}

module.exports = { createPubSub };
