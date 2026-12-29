// Share background capacity across search charts without putting log rows or
// metadata requests behind full-range aggregations. This is per browser only.
const MAX_ACTIVE_ANALYTICS = 2;
type Queue = { active: number; pending: Array<() => void> };
const queues = new Map<string | undefined, Queue>();

export function runSearchAnalytics<T>(
  connection: string | undefined,
  signal: AbortSignal,
  task: () => Promise<T>,
): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  const queue = queues.get(connection) ?? { active: 0, pending: [] };
  queues.set(connection, queue);

  return new Promise<T>((resolve, reject) => {
    const drain = () => {
      while (queue.active < MAX_ACTIVE_ANALYTICS && queue.pending.length) {
        queue.pending.shift()?.();
      }
      if (queue.active === 0 && queue.pending.length === 0) {
        queues.delete(connection);
      }
    };
    const cancelQueued = () => {
      const index = queue.pending.indexOf(start);
      if (index !== -1) queue.pending.splice(index, 1);
      signal.removeEventListener('abort', cancelQueued);
      reject(signal.reason);
      drain();
    };
    const start = () => {
      signal.removeEventListener('abort', cancelQueued);
      queue.active++;
      Promise.resolve()
        .then(() => {
          if (signal.aborted) throw signal.reason;
          return task();
        })
        .then(resolve, reject)
        .finally(() => {
          queue.active--;
          drain();
        });
    };
    queue.pending.push(start);
    signal.addEventListener('abort', cancelQueued, { once: true });
    drain();
  });
}
