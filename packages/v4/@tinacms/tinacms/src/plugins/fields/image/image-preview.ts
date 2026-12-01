import { useEffect, useRef, useState } from 'react';

const RETRY_DELAYS_MS = [500, 1000, 2000];

const withRetry = (url: string, attempt: number): string =>
  attempt === 0
    ? url
    : `${url}${url.includes('?') ? '&' : '?'}retry=${attempt}`;

export const PREVIEW_SIZE = { width: 400, height: 400 };

// A network failure says nothing about the file, so it is not gone. `Accept`
// keeps a dev server from answering with its HTML page.
const isGone = async (url: string): Promise<boolean> => {
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      headers: { Accept: 'image/*' },
      cache: 'no-store',
    });
    return response.status === 404 || response.status === 410;
  } catch {
    return false;
  }
};

interface Failure {
  path: string;
  count: number;
  gone?: boolean;
}

/**
 * `askServer` marks an image missing only when its server answers that the
 * file is gone. Without it, an image is missing when every retry fails.
 */
export function useImagePreview(
  path: string | null,
  resolveUrl: (path: string, size: typeof PREVIEW_SIZE) => string,
  {
    resetKey,
    askServer = false,
  }: { resetKey?: number; askServer?: boolean } = {}
) {
  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

  useEffect(() => () => clearTimeout(retryTimer.current), []);

  useEffect(() => {
    clearTimeout(retryTimer.current);
    setFailure(null);
  }, [resetKey]);

  const current = path !== null && failure?.path === path ? failure : null;
  const failures = current?.count ?? 0;
  const url = path === null ? null : resolveUrl(path, PREVIEW_SIZE);
  const src = url === null ? null : withRetry(url, failures);
  const failed = failures > RETRY_DELAYS_MS.length;

  const onError = () => {
    if (path === null || url === null) return;
    const next: Failure = { path, count: failures + 1 };
    const delay = RETRY_DELAYS_MS[failures];
    if (delay !== undefined) {
      retryTimer.current = setTimeout(() => setFailure(next), delay);
      return;
    }
    setFailure(next);
    if (!askServer) return;
    void isGone(url).then((gone) =>
      setFailure((latest) => (latest === next ? { ...next, gone } : latest))
    );
  };

  return {
    src,
    loaded: src !== null && loadedSrc === src,
    /** Every load failed, whatever the cause. */
    failed,
    missing: failed && (!askServer || current?.gone === true),
    onLoad: () => setLoadedSrc(src),
    onError,
  };
}
