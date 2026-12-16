export const DOCUMENT_WAIT_MS = 30_000;

/** Thrown to a call that waited `DOCUMENT_WAIT_MS` behind another call on the same document. */
export class DocumentBusyError extends Error {
  constructor() {
    super(
      'Another change to this document is still saving. Try again in a moment.'
    );
    this.name = 'DocumentBusyError';
  }
}

interface DocumentQueue {
  tail: Promise<void>;
  calls: number;
}

// A string rule, because this module runs where `node:path` may not load:
// `.` and empty segments drop out and `..` removes the segment before it.
export const documentKeyOf = (collection: string, path: string): string => {
  const segments: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }
  return JSON.stringify([collection, segments.join('/')]);
};

/**
 * Runs `run` after every earlier call with the same key has finished (D6). A
 * call that gives up after `DOCUMENT_WAIT_MS` stays in the chain, so a later
 * call still waits for the call that is running.
 */
export const createDocumentQueue = () => {
  const queues = new Map<string, DocumentQueue>();
  return async <T>(key: string, run: () => Promise<T>): Promise<T> => {
    const queue = queues.get(key) ?? { tail: Promise.resolve(), calls: 0 };
    queues.set(key, queue);
    queue.calls += 1;
    const previous = queue.tail;
    let gaveUp = false;
    const result = previous.then(() => {
      if (gaveUp) throw new DocumentBusyError();
      return run();
    });
    queue.tail = result.then(
      () => undefined,
      () => undefined
    );
    void queue.tail.then(() => {
      queue.calls -= 1;
      if (queue.calls === 0 && queues.get(key) === queue) queues.delete(key);
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = await Promise.race([
      previous.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), DOCUMENT_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    if (!started) {
      gaveUp = true;
      throw new DocumentBusyError();
    }
    return result;
  };
};
