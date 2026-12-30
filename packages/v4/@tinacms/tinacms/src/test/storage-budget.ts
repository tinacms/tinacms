import { onTestFinished, vi } from 'vitest';

/** The characters in storage, keys included. */
export const usedStorage = () =>
  Object.keys({ ...localStorage }).reduce(
    (sum, key) => sum + key.length + (localStorage.getItem(key)?.length ?? 0),
    0
  );

/** happy-dom has no quota, so `setItem` throws over a character budget, for one test. */
export const limitStorage = () => {
  let budget = Number.POSITIVE_INFINITY;
  const real = localStorage.setItem.bind(localStorage);
  const write = vi
    .spyOn(localStorage, 'setItem')
    .mockImplementation((key, value) => {
      const old = localStorage.getItem(key);
      const freed = old === null ? 0 : key.length + old.length;
      if (usedStorage() - freed + key.length + value.length > budget) {
        throw new Error('quota');
      }
      real(key, value);
    });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  onTestFinished(() => {
    write.mockRestore();
    warn.mockRestore();
  });
  return {
    write,
    /** Leaves room for `spare` more characters. */
    fill: (spare = 0) => {
      budget = usedStorage() + spare;
    },
    free: () => {
      budget = Number.POSITIVE_INFINITY;
    },
  };
};
