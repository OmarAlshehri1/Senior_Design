// Polling observes durable jobs; it never creates, confirms or restarts them.
function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });
}
export async function followCompanyImport({ client, batchId, sourceId, signal, onProgress, onConnection,
  wait = pause }) {
  for (;;) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    let value;
    try {
      value = await client.get(`/company-imports/${batchId}/progress`, { query: { source_id: sourceId }, signal });
    } catch (error) {
      if (signal?.aborted || error?.code === 'REQUEST_ABORTED' || error?.name === 'AbortError') throw error;
      // Authentication and authorization failures require recovery, never endless polling.
      if ([401, 403, 404].includes(error?.status)) throw error;
      onConnection?.(false);
      await wait(4000, signal);
      continue;
    }
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    onConnection?.(true);
    onProgress?.(value);
    if (value.confirmed && value.pending === 0) return value;
    await wait(2000, signal);
  }
}
