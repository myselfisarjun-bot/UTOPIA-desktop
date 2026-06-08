export const createInFlightRequestDedupe = () => {
  const pending = new Map();

  return {
    run(key, requestFn) {
      if (!key) return requestFn();
      if (pending.has(key)) return pending.get(key);

      const promise = Promise.resolve()
        .then(requestFn)
        .finally(() => {
          pending.delete(key);
        });

      pending.set(key, promise);
      return promise;
    },
    getStatus() {
      return { pending: pending.size };
    },
  };
};

export const createTtlRequestCache = ({ ttlMs, now = Date.now } = {}) => {
  const entries = new Map();
  const safeTtlMs = Math.max(0, Number(ttlMs) || 0);

  return {
    async run(key, requestFn) {
      if (!key || safeTtlMs === 0) return requestFn();

      const cached = entries.get(key);
      if (cached && now() - cached.timestamp < safeTtlMs) {
        return cached.data;
      }
      if (cached) entries.delete(key);

      const data = await requestFn();
      entries.set(key, { data, timestamp: now() });
      return data;
    },
    delete(key) {
      entries.delete(key);
    },
    clear() {
      entries.clear();
    },
    getStatus() {
      return { entries: entries.size, ttlMs: safeTtlMs };
    },
  };
};

export const createSerialRequestQueue = () => {
  let tail = Promise.resolve();
  let active = 0;
  let queued = 0;

  return {
    run(requestFn) {
      queued += 1;

      const task = tail
        .catch(() => undefined)
        .then(async () => {
          queued -= 1;
          active += 1;

          try {
            return await requestFn();
          } finally {
            active -= 1;
          }
        });

      tail = task.catch(() => undefined);
      return task;
    },
    getStatus() {
      return { active, queued };
    },
  };
};
