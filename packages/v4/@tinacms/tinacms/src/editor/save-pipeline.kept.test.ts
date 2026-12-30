import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveClientSegments } from '../core/plugin';
import { ContentError } from '../core/content/contract';
import { resolveFieldPlugins } from '../core/field/registry';
import type { FormHooks } from '../core/form/hooks';
import type { CollectionSchema } from '../core/schema/types';
import { createValidatorRegistry } from '../core/validator/registry';
import { toFieldAddress } from '../core/field/address';
import { toUserId } from '../core/auth/contract';
import { toFormId, useFormStore } from '../form/form-store';
import { t } from '../index';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { createFormViewStore } from './form-view-state';
import {
  StaleSaveError,
  checkForm,
  currentToastScope,
  forgetKeptAfterSave,
  forgetKeptAfterSaves,
  hasKeptAfterSave,
  retryAfterSave,
  saveDocument,
} from './save-pipeline';

const PATH = 'content/posts/kept.mdx';
const formId = toFormId(PATH);
const title = toFieldAddress('title');
const PLUGINS = [stringFieldPlugin, coreValidatorsPlugin];
const collection: CollectionSchema = {
  name: 'post',
  format: 'mdx',
  fields: [t.string({ name: 'title', label: 'Title' })],
};

const save = async (
  hooks: readonly FormHooks[],
  steps: Parameters<typeof saveDocument>[2] = { write: async () => {} }
) =>
  saveDocument(
    {
      formId,
      path: PATH,
      collection,
      hooks,
      registry: await resolveFieldPlugins(PLUGINS),
      validators: createValidatorRegistry(await resolveClientSegments(PLUGINS)),
    },
    () => undefined,
    steps
  );

// A hook that counts its afterSave calls and throws while `fails` holds.
const counting = (name: string): FormHooks => ({
  afterSave: () => {
    calls[name] = (calls[name] ?? 0) + 1;
    if (fails.has(name)) throw new Error(`${name} down`);
  },
});

const held = () => {
  let release: () => void = () => {};
  let refuse: (cause: unknown) => void = () => {};
  const promise = new Promise<void>((resolve, reject) => {
    release = resolve;
    refuse = reject;
  });
  return { promise, release, refuse };
};

const retryHere = () => retryAfterSave(formId, currentToastScope());

let calls: Record<string, number>;
let fails: Set<string>;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  calls = {};
  fails = new Set();
  useFormStore.getState().setBranch('X');
  useFormStore.getState().registerForm(formId, { [title]: 'Hello' });
  useFormStore.getState().setFieldValue(formId, title, 'Edited');
});

afterEach(() => {
  forgetKeptAfterSaves();
  vi.restoreAllMocks();
});

describe('Retry of a failed afterSave', () => {
  it('runs only the hooks that failed, and only the ones that fail again next time', async () => {
    const hooks = ['A', 'B', 'C'].map((name) => counting(name));
    fails = new Set(['B', 'C']);
    await expect(save(hooks)).rejects.toThrow();
    expect(calls).toEqual({ A: 1, B: 1, C: 1 });

    fails = new Set(['C']);
    await expect(retryHere()).rejects.toThrow();
    expect(calls).toEqual({ A: 1, B: 2, C: 2 });

    fails = new Set();
    await retryHere();
    expect(calls).toEqual({ A: 1, B: 2, C: 3 });
    expect(hasKeptAfterSave(formId)).toBe(false);
  });

  it('runs every hook once again for a new write, and drops the old step', async () => {
    const hooks = ['A', 'B'].map((name) => counting(name));
    fails = new Set(['B']);
    await expect(save(hooks)).rejects.toThrow();
    fails = new Set();
    useFormStore.getState().setFieldValue(formId, title, 'Edited again');
    await save(hooks);
    expect(calls).toEqual({ A: 2, B: 2 });
    expect(hasKeptAfterSave(formId)).toBe(false);
  });
});

describe('a later save that does not complete its write', () => {
  const failFirst = async () => {
    const hooks = [counting('A')];
    fails = new Set(['A']);
    await expect(save(hooks)).rejects.toThrow();
    fails = new Set();
    useFormStore.getState().setFieldValue(formId, title, 'Edited again');
    return hooks;
  };

  it('keeps the step when beforeSave throws', async () => {
    const hooks = await failFirst();
    const refusing: FormHooks = {
      beforeSave: () => {
        throw new Error('refused');
      },
    };
    await expect(save([...hooks, refusing])).rejects.toThrow('refused');
    expect(hasKeptAfterSave(formId)).toBe(true);
  });

  it('keeps the step when the provider rejects the write', async () => {
    const hooks = await failFirst();
    await expect(
      save(hooks, {
        write: async () => {
          throw new ContentError('network');
        },
      })
    ).rejects.toThrow();
    expect(hasKeptAfterSave(formId)).toBe(true);
  });

  it('keeps the step when the write is a conflict', async () => {
    const hooks = await failFirst();
    await expect(
      save(hooks, {
        write: async () => {
          throw new ContentError('conflict');
        },
      })
    ).rejects.toThrow();
    expect(hasKeptAfterSave(formId)).toBe(true);
  });

  it('drops the step when a later write succeeds', async () => {
    const hooks = await failFirst();
    await save(hooks);
    expect(hasKeptAfterSave(formId)).toBe(false);
  });
});

describe('kept steps by document and branch', () => {
  it('leaves the step of X alone when a new-branch save from X lands', async () => {
    const hooks = [counting('A')];
    fails = new Set(['A']);
    await expect(save(hooks)).rejects.toThrow();
    expect(hasKeptAfterSave(formId)).toBe(true);

    fails = new Set();
    await save([], {
      toNewBranch: true,
      write: async () => {},
      afterWrite: () => useFormStore.getState().setBranch('Y', [formId]),
    });
    expect(hasKeptAfterSave(formId)).toBe(false);
    useFormStore.getState().setBranch('X');
    expect(hasKeptAfterSave(formId)).toBe(true);
  });

  it('keeps the step of a new-branch save under the new branch only, and its Retry runs only there', async () => {
    fails = new Set(['A']);
    const hooks = [counting('A')];
    await expect(
      save(hooks, {
        toNewBranch: true,
        write: async () => {},
        afterWrite: () => useFormStore.getState().setBranch('Y', [formId]),
      })
    ).rejects.toThrow();
    expect(hasKeptAfterSave(formId)).toBe(true);
    const shownOnY = currentToastScope();
    useFormStore.getState().setBranch('X');
    expect(retryAfterSave(formId, shownOnY)).toBeUndefined();
    expect(calls).toEqual({ A: 1 });
    useFormStore.getState().setBranch('Y');
    fails = new Set();
    await retryAfterSave(formId, shownOnY);
    expect(calls).toEqual({ A: 2 });
    useFormStore.getState().setBranch('X');
    expect(hasKeptAfterSave(formId)).toBe(false);
  });
});

describe('the toast a Retry comes from', () => {
  it("never runs another branch's step or a later user's step", async () => {
    fails = new Set(['A']);
    await expect(save([counting('A')])).rejects.toThrow();
    const shownOnX = currentToastScope();
    useFormStore.getState().setBranch('Y');
    useFormStore.getState().registerForm(formId, { [title]: 'Hello' });
    useFormStore.getState().setFieldValue(formId, title, 'On Y');
    fails = new Set(['B']);
    await expect(save([counting('B')])).rejects.toThrow();
    expect(retryAfterSave(formId, shownOnX)).toBeUndefined();
    expect(calls).toEqual({ A: 1, B: 1 });

    const shownOnY = currentToastScope();
    useFormStore.getState().setUserId(toUserId('u2'));
    useFormStore.getState().registerForm(formId, { [title]: 'Hello' });
    useFormStore.getState().setFieldValue(formId, title, 'Mine');
    fails = new Set(['C']);
    await expect(save([counting('C')])).rejects.toThrow();
    expect(retryAfterSave(formId, shownOnY)).toBeUndefined();
    expect(calls).toEqual({ A: 1, B: 1, C: 1 });
  });
});

describe('the save phase a failed step Retry leaves', () => {
  it('keeps the words of a newer save that failed before its write', async () => {
    const hooks = [counting('A')];
    fails = new Set(['A']);
    await expect(save(hooks)).rejects.toThrow();
    useFormStore.getState().setFieldValue(formId, title, 'Edited again');
    await expect(
      save(hooks, {
        write: async () => {
          throw new ContentError('branch-not-found');
        },
      })
    ).rejects.toThrow();
    expect(useFormStore.getState().saves[formId]).toMatchObject({
      reason: 'branch-gone',
    });

    await expect(retryHere()).rejects.toThrow();
    expect(useFormStore.getState().saves[formId]).toMatchObject({
      phase: 'failed',
      reason: 'branch-gone',
    });
  });

  it('reads Unsaved after a step Retry that follows a server field refusal', async () => {
    const hooks = [counting('A')];
    fails = new Set(['A']);
    await expect(save(hooks)).rejects.toThrow();
    useFormStore.getState().setFieldValue(formId, title, 'Edited again');
    await expect(
      save(hooks, {
        write: async () => {
          throw new ContentError('validation', 'Refused', {
            [title]: ['Taken'],
          });
        },
      })
    ).rejects.toThrow();
    expect(useFormStore.getState().saves[formId]).toMatchObject({
      phase: 'failed',
      reason: 'refused',
    });
    fails = new Set();
    await retryHere();
    expect(useFormStore.getState().saves[formId]).toBeUndefined();
    expect(hasKeptAfterSave(formId)).toBe(false);
  });

  it('records no after-save failure once the step was dropped while it ran', async () => {
    const gate = held();
    const hooks: FormHooks[] = [
      {
        afterSave: async () => {
          calls.A = (calls.A ?? 0) + 1;
          if (calls.A > 1) await gate.promise;
          throw new Error('A down');
        },
      },
    ];
    await expect(save(hooks)).rejects.toThrow();
    const retry = retryHere();
    forgetKeptAfterSave(formId);
    gate.release();
    await expect(retry).rejects.toThrow();
    expect(useFormStore.getState().saves[formId]).toBeUndefined();
  });
});

describe('a user change while a save or a step Retry runs', () => {
  const u1 = toUserId('u1');
  const u2 = toUserId('u2');
  const openFor = (user: typeof u1, value = 'Edited') => {
    useFormStore.getState().setUserId(user);
    useFormStore.getState().registerForm(formId, { [title]: 'Hello' });
    useFormStore.getState().setFieldValue(formId, title, value);
  };

  it('forgets the kept step, also when the first user comes back', async () => {
    openFor(u1);
    fails = new Set(['A']);
    await expect(save([counting('A')])).rejects.toThrow();
    const shownToU1 = currentToastScope();
    expect(hasKeptAfterSave(formId)).toBe(true);

    openFor(u2);
    expect(hasKeptAfterSave(formId)).toBe(false);
    expect(retryAfterSave(formId, shownToU1)).toBeUndefined();
    expect(calls).toEqual({ A: 1 });

    useFormStore.getState().setUserId(u1);
    expect(hasKeptAfterSave(formId)).toBe(false);
  });

  it("runs every hook once for the new user's own save, and never the earlier user's kept step", async () => {
    openFor(u1);
    const documents: unknown[] = [];
    const recording: FormHooks = {
      afterSave: (document) => {
        documents.push(document);
        calls.A = (calls.A ?? 0) + 1;
        if (fails.has('A')) throw new Error('A down');
      },
    };
    fails = new Set(['A']);
    await expect(save([recording, counting('B')])).rejects.toThrow();
    expect(calls).toEqual({ A: 1, B: 1 });

    openFor(u2, 'Mine');
    fails = new Set();
    await save([recording, counting('B')]);
    expect(calls).toEqual({ A: 2, B: 2 });
    expect(documents[1]).toMatchObject({ title: 'Mine' });
    expect(hasKeptAfterSave(formId)).toBe(false);
  });

  it('ends a save held inside afterSave without keeping a step or a phase, and starts no later hook', async () => {
    openFor(u1);
    const gate = held();
    let entered = false;
    const save1 = save([
      {
        afterSave: async () => {
          entered = true;
          await gate.promise;
          throw new Error('A down');
        },
      },
      counting('B'),
    ]);
    await vi.waitFor(() => expect(entered).toBe(true));
    openFor(u2, 'Mine');
    gate.release();
    await expect(save1).rejects.toBeInstanceOf(StaleSaveError);
    expect(calls).toEqual({});
    expect(hasKeptAfterSave(formId)).toBe(false);
    const state = useFormStore.getState();
    expect(state.saves[formId]).toBeUndefined();
    expect(state.savesRunning).toBe(0);
    expect(state.forms[formId]?.values[title]).toBe('Mine');
  });

  it("adopts nothing from a write that lands after the change, and leaves the new user's kept step", async () => {
    openFor(u1);
    const write = held();
    const afterWrite = vi.fn();
    const save1 = save([counting('A')], {
      write: () => write.promise,
      afterWrite,
    });
    await vi.waitFor(() =>
      expect(useFormStore.getState().savesRunning).toBe(1)
    );
    openFor(u2, 'Mine');
    fails = new Set(['A']);
    await expect(save([counting('A')])).rejects.toThrow();
    expect(hasKeptAfterSave(formId)).toBe(true);
    useFormStore.getState().setFieldValue(formId, title, 'Mine again');
    const phase = useFormStore.getState().saves[formId];

    write.release();
    await expect(save1).rejects.toBeInstanceOf(StaleSaveError);
    expect(afterWrite).not.toHaveBeenCalled();
    expect(calls).toEqual({ A: 1 });
    const state = useFormStore.getState();
    expect(state.forms[formId]?.values[title]).toBe('Mine again');
    expect(state.forms[formId]?.status).toBe('edited');
    expect(state.saves[formId]).toBe(phase);
    expect(hasKeptAfterSave(formId)).toBe(true);

    fails = new Set();
    await retryHere();
    expect(calls).toEqual({ A: 2 });
  });

  it('records no failure for a beforeSave hook that throws after the change', async () => {
    openFor(u1);
    const gate = held();
    const save1 = save([
      {
        beforeSave: async () => {
          await gate.promise;
          throw new Error('refused');
        },
      },
    ]);
    await vi.waitFor(() =>
      expect(useFormStore.getState().savesRunning).toBe(1)
    );
    openFor(u2);
    gate.release();
    await expect(save1).rejects.toBeInstanceOf(StaleSaveError);
    expect(useFormStore.getState().saves[formId]).toBeUndefined();
  });

  it('shows no field errors from a refusal that lands after the change', async () => {
    openFor(u1);
    const write = held();
    const save1 = save([], { write: () => write.promise });
    await vi.waitFor(() =>
      expect(useFormStore.getState().savesRunning).toBe(1)
    );
    openFor(u2);
    write.refuse(
      new ContentError('validation', 'Refused', { [title]: ['Taken'] })
    );
    await expect(save1).rejects.toBeInstanceOf(StaleSaveError);
    const state = useFormStore.getState();
    expect(state.revealOnOpen[formId]).toBeUndefined();
    expect(state.saves[formId]).toBeUndefined();
  });

  it('ends a step Retry held when the user changes without a phase or a kept step', async () => {
    openFor(u1);
    const gate = held();
    const hooks: FormHooks[] = [
      {
        afterSave: async () => {
          calls.A = (calls.A ?? 0) + 1;
          if (calls.A > 1) await gate.promise;
          throw new Error('A down');
        },
      },
    ];
    await expect(save(hooks)).rejects.toThrow();
    const retry = retryHere();
    openFor(u2, 'Mine');
    gate.release();
    await expect(retry).rejects.toBeInstanceOf(StaleSaveError);
    expect(useFormStore.getState().saves[formId]).toBeUndefined();
    expect(hasKeptAfterSave(formId)).toBe(false);
  });
});

describe('a step Retry that ends after its step was dropped or went stale', () => {
  it('leaves the phase of a newer save that wrote while the Retry ran', async () => {
    const gate = held();
    const hooks: FormHooks[] = [
      {
        afterSave: async () => {
          calls.A = (calls.A ?? 0) + 1;
          if (calls.A === 2) {
            await gate.promise;
            throw new Error('A down');
          }
          if (calls.A === 1) throw new Error('A down');
        },
      },
    ];
    await expect(save(hooks)).rejects.toThrow();
    const retry = retryHere();
    useFormStore.getState().setFieldValue(formId, title, 'Edited again');
    await save(hooks);
    expect(useFormStore.getState().saves[formId]).toMatchObject({
      phase: 'saved',
    });
    gate.release();
    await expect(retry).rejects.toThrow();
    expect(useFormStore.getState().saves[formId]).toMatchObject({
      phase: 'saved',
    });
  });

  it('leaves the step and the phase of a newer save whose afterSave failed while the Retry ran, when the Retry then succeeds', async () => {
    const gate = held();
    const hooks: FormHooks[] = [
      {
        afterSave: async () => {
          calls.A = (calls.A ?? 0) + 1;
          if (calls.A === 2) {
            await gate.promise;
            return;
          }
          throw new Error('A down');
        },
      },
    ];
    await expect(save(hooks)).rejects.toThrow();
    const retry = retryHere();
    useFormStore.getState().setFieldValue(formId, title, 'Edited again');
    await expect(save(hooks)).rejects.toThrow();
    const newer = useFormStore.getState().saves[formId];
    expect(newer).toMatchObject({ phase: 'failed', reason: 'after-save' });
    gate.release();
    await expect(retry).rejects.toBeInstanceOf(StaleSaveError);
    expect(useFormStore.getState().saves[formId]).toBe(newer);
    expect(hasKeptAfterSave(formId)).toBe(true);
    await expect(retryHere()).rejects.toThrow();
    expect(calls.A).toBe(4);
  });

  it('runs again only the hooks that did not succeed once a stale Retry ended', async () => {
    const gate = held();
    let holdB = false;
    const a = counting('A');
    const b: FormHooks = {
      afterSave: async () => {
        calls.B = (calls.B ?? 0) + 1;
        if (holdB) await gate.promise;
        if (fails.has('B')) throw new Error('B down');
      },
    };
    fails = new Set(['A', 'B']);
    await expect(save([a, b])).rejects.toThrow();
    fails = new Set();
    holdB = true;
    const retry = retryHere();
    await vi.waitFor(() => expect(calls.B).toBe(2));
    useFormStore.getState().setBranch('Y');
    useFormStore.getState().setBranch('X');
    fails = new Set(['B']);
    gate.release();
    await expect(retry).rejects.toBeInstanceOf(StaleSaveError);
    holdB = false;
    fails = new Set();
    await retryHere();
    expect(calls).toEqual({ A: 2, B: 3 });
  });
});

describe('a stale step Retry and the hooks it never started', () => {
  it('runs them on the next Retry', async () => {
    const gate = held();
    let holdA = false;
    const a: FormHooks = {
      afterSave: async () => {
        calls.A = (calls.A ?? 0) + 1;
        if (holdA) await gate.promise;
        if (fails.has('A')) throw new Error('A down');
      },
    };
    fails = new Set(['A', 'B']);
    await expect(save([a, counting('B')])).rejects.toThrow();
    fails = new Set(['A']);
    holdA = true;
    const retry = retryHere();
    await vi.waitFor(() => expect(calls.A).toBe(2));
    useFormStore.getState().setBranch('Y');
    useFormStore.getState().setBranch('X');
    gate.release();
    await expect(retry).rejects.toBeInstanceOf(StaleSaveError);
    expect(calls).toEqual({ A: 2, B: 1 });
    holdA = false;
    fails = new Set();
    await retryHere();
    expect(calls).toEqual({ A: 3, B: 2 });
  });
});

describe('a form check that ends after the user changed', () => {
  it('records no save phase', async () => {
    const gate = held();
    const check = checkForm(formId, createFormViewStore(), async () => {
      await gate.promise;
      return false;
    });
    useFormStore.getState().setUserId(toUserId('u2'));
    gate.release();
    expect(await check).toBe(false);
    expect(useFormStore.getState().saves[formId]).toBeUndefined();
  });
});

describe('the values a save writes', () => {
  it('keeps the class instance a field serializes to', async () => {
    class Price {
      toJSON() {
        return '5';
      }
    }
    const registry = await resolveFieldPlugins(PLUGINS);
    const descriptor = registry.get('string');
    if (!descriptor) throw new Error('no string field');
    let written = '';

    await saveDocument(
      {
        formId,
        path: PATH,
        collection,
        hooks: [],
        registry: new Map(registry).set('string', {
          ...descriptor,
          serialize: () => new Price(),
        }),
        validators: createValidatorRegistry(
          await resolveClientSegments(PLUGINS)
        ),
      },
      () => undefined,
      {
        write: async (document) => {
          written = JSON.stringify(document);
        },
      }
    );

    expect(written).toBe('{"title":"5"}');
  });
});
