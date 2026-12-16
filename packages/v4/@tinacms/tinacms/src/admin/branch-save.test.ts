import { describe, expect, it, vi } from 'vitest';
import { toUserId } from '../core/auth/contract';
import type { TinaRuntime } from '../editor/context';
import { toFormId, useFormStore } from '../form/form-store';
import {
  closeBranchSave,
  dropStaleBranchRequests,
  startBranchSave,
  useBranchSaveStore,
} from './branch-save';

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
    await startBranchSave(runtimeWith(action), request, async () => false);
    expect(useBranchSaveStore.getState().record).toBeNull();
    expect(action).not.toHaveBeenCalled();
  });
});

describe('one-shot requests', () => {
  const other = toFormId('content/posts/other.mdx');
  const holdRequests = () =>
    useBranchSaveStore.setState({
      reopen: {
        formId,
        name: 'docs/hello-edits',
        names: [],
        route: 'protected',
        branch: 'main',
      },
      saveAgain: formId,
    });

  it('drop when the editor opens another document, and stay for the one they name', () => {
    holdRequests();
    dropStaleBranchRequests(formId);
    expect(useBranchSaveStore.getState()).toMatchObject({ saveAgain: formId });
    expect(useBranchSaveStore.getState().reopen).not.toBeNull();
    dropStaleBranchRequests(other);
    expect(useBranchSaveStore.getState()).toMatchObject({
      reopen: null,
      saveAgain: null,
    });
  });

  it('drop when a held card closes', () => {
    useBranchSaveStore.setState({
      record: {
        ...request,
        run: 1,
        startedOn: 'main',
        startedAt: 0,
        step: 3,
        state: 'failed',
        failure: { step: 3, text: 'x', retry: { kind: 'save' } },
      },
    });
    holdRequests();
    closeBranchSave();
    expect(useBranchSaveStore.getState()).toMatchObject({
      record: null,
      reopen: null,
      saveAgain: null,
    });
  });

  it('drop with the held card when the signed-in user changes', () => {
    useFormStore.getState().setUserId(null);
    useBranchSaveStore.setState({
      record: {
        ...request,
        run: 1,
        startedOn: 'main',
        startedAt: 0,
        step: 3,
        state: 'done',
      },
    });
    holdRequests();
    useFormStore.getState().setUserId(toUserId('ada'));
    expect(useBranchSaveStore.getState()).toMatchObject({
      record: null,
      reopen: null,
      saveAgain: null,
    });
    useFormStore.getState().setUserId(null);
  });
});
