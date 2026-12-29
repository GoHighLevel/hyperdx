import {
  getMetadata as _getMetadata,
  Metadata,
} from '@hyperdx/common-utils/dist/core/metadata';

import { getClickhouseClient } from '@/clickhouse';

import { DEFAULT_QUERY_TIMEOUT } from './defaults';

// TODO: Get rid of this function and convert to singleton
export const getMetadata = () =>
  _getMetadata(getClickhouseClient({ queryTimeout: DEFAULT_QUERY_TIMEOUT }));

/** Metadata preparation must not keep a cancelled search alive or block it indefinitely. */
export async function withMetadataRequest<T>(
  metadata: Metadata,
  signal: AbortSignal,
  operation: (scopedMetadata: Metadata) => Promise<T>,
) {
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  const deadline = setTimeout(
    () => controller.abort(new Error('Search metadata preparation timed out')),
    DEFAULT_QUERY_TIMEOUT * 1000,
  );
  const client = getClickhouseClient({
    queryTimeout: DEFAULT_QUERY_TIMEOUT,
    requestTimeout: DEFAULT_QUERY_TIMEOUT * 1000,
    abortSignal: controller.signal,
    isolateMetadataRequests: true,
  });
  let rejectAbort!: (reason: unknown) => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  const onAbort = () => rejectAbort(controller.signal.reason);
  controller.signal.addEventListener('abort', onAbort, { once: true });
  try {
    controller.signal.throwIfAborted();
    const result = await Promise.race([
      operation(metadata.withClient(client, controller.signal)),
      aborted,
    ]);
    controller.signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener('abort', cancel);
    controller.signal.removeEventListener('abort', onAbort);
    controller.abort();
    void client
      .close()
      .catch(error => console.warn('Unable to close metadata client', error));
  }
}
