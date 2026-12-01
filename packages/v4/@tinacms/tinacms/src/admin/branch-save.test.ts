import { describe, expect, it, vi } from 'vitest';
import type { TinaRuntime } from '../editor/context';
import { toFormId, useFormStore } from '../form/form-store';
import { startBranchSave, useBranchSaveStore } from './branch-save';

const formId = toFormId('content/posts/hello.mdx');

const request = {
  formId,
  path: 'content/posts/hello.mdx',
  collection: 'post',
  document: 'Hello',
  name: 'docs/hello-edits',
  from: 'main',
  route: 'protected',
} as const;

const runtimeWith = (saveToNewBranch: () => Promise<never>) =>
  ({
    store: {
      getState: () => ({
        branch: {
          switchTo: () => {},
          list: [],
          protected: [],
          saveToNewBranch,
        },
      }),
    },
    schema: { collections: [] },
  }) as unknown as TinaRuntime;

describe('startBranchSave', () => {
  it.each([
    [
      'a save',
      () =>
        useFormStore
          .getState()
          .setSavePhase(toFormId('content/posts/other.mdx'), {
            phase: 'saving',
          }),
    ],
    ['Save All', () => useFormStore.getState().startSaveAll(2)],
  ])('refuses to start while %s runs', async (_name, run) => {
    const action = vi.fn(() => new Promise<never>(() => {}));
    run();
    await startBranchSave(runtimeWith(action), request);
    expect(useBranchSaveStore.getState().record).toBeNull();
    expect(action).not.toHaveBeenCalled();
  });
});
