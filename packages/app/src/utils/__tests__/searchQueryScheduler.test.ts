import { runSearchAnalytics } from '@/utils/searchQueryScheduler';

function deferred() {
  let resolve!: (value: string) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('search analytics scheduling', () => {
  it('shares two slots across panels, preserves FIFO and releases failed slots', async () => {
    const first = deferred();
    const second = deferred();
    const third = deferred();
    const start = jest.fn();
    const signal = new AbortController().signal;
    const a = runSearchAnalytics('slots', signal, () => {
      start('a');
      return first.promise;
    });
    const b = runSearchAnalytics('slots', signal, () => {
      start('b');
      return second.promise;
    });
    const c = runSearchAnalytics('slots', signal, () => {
      start('c');
      return third.promise;
    });
    const failed = expect(a).rejects.toThrow('failed');
    await tick();
    expect(start.mock.calls).toEqual([['a'], ['b']]);
    first.reject(new Error('failed'));
    await failed;
    await tick();
    expect(start.mock.calls).toEqual([['a'], ['b'], ['c']]);
    second.resolve('b');
    third.resolve('c');
    await expect(Promise.all([b, c])).resolves.toEqual(['b', 'c']);
  });

  it('removes a superseded queued request without cancelling another panel', async () => {
    const first = deferred();
    const second = deferred();
    const active = new AbortController();
    const obsolete = new AbortController();
    const a = runSearchAnalytics('cancel', active.signal, () => first.promise);
    const b = runSearchAnalytics('cancel', active.signal, () => second.promise);
    const queued = jest.fn(async () => 'obsolete');
    const c = runSearchAnalytics('cancel', obsolete.signal, queued);
    const cancelled = expect(c).rejects.toMatchObject({ name: 'AbortError' });
    obsolete.abort();
    await cancelled;
    expect(active.signal.aborted).toBe(false);
    first.resolve('a');
    second.resolve('b');
    await Promise.all([a, b]);
    await tick();
    expect(queued).not.toHaveBeenCalled();
    await expect(
      runSearchAnalytics('cancel', active.signal, async () => 'new'),
    ).resolves.toBe('new');
  });

  it('does not dispatch pre-aborted work or work aborted before its microtask starts', async () => {
    const aborted = new AbortController();
    aborted.abort();
    const task = jest.fn(async () => 'unused');
    await expect(
      runSearchAnalytics('pre', aborted.signal, task),
    ).rejects.toMatchObject({ name: 'AbortError' });
    const controller = new AbortController();
    const result = runSearchAnalytics('pre', controller.signal, task);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(task).not.toHaveBeenCalled();
  });

  it('does not serialize a different connection behind a busy connection', async () => {
    const first = deferred();
    const second = deferred();
    const signal = new AbortController().signal;
    const a = runSearchAnalytics('one', signal, () => first.promise);
    const b = runSearchAnalytics('one', signal, () => second.promise);
    await expect(
      runSearchAnalytics('two', signal, async () => 'independent'),
    ).resolves.toBe('independent');
    first.resolve('a');
    second.resolve('b');
    await Promise.all([a, b]);
  });

  it('releases a slot after a synchronous task error', async () => {
    const signal = new AbortController().signal;
    await expect(
      runSearchAnalytics('sync', signal, () => {
        throw new Error('sync failure');
      }),
    ).rejects.toThrow('sync failure');
    await expect(
      runSearchAnalytics('sync', signal, async () => 'ok'),
    ).resolves.toBe('ok');
  });
});
