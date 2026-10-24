/** One independent request lane; stale completions cannot replace newer UI state. */
export function createLatestRequest() {
  let sequence = 0;
  let controller: AbortController | undefined;
  return {
    cancel() {
      sequence += 1;
      controller?.abort();
    },
    start() {
      controller?.abort();
      controller = new AbortController();
      const current = ++sequence,
        active = controller;
      return {
        signal: active.signal,
        isCurrent: () => current === sequence && !active.signal.aborted,
      };
    },
  };
}
