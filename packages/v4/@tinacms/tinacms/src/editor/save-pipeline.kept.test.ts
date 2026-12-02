import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveClientSegments } from '../core/plugin';
import { ContentError } from '../core/content/contract';
import { resolveFieldPlugins } from '../core/field/registry';
import type { FormHooks } from '../core/form/hooks';
import type { CollectionSchema } from '../core/schema/types';
import { createValidatorRegistry } from '../core/validator/registry';
import { toFieldAddress } from '../core/field/address';
import { toFormId, useFormStore } from '../form/form-store';
import { t } from '../index';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import {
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
    await expect(retryAfterSave(formId)).rejects.toThrow();
    expect(calls).toEqual({ A: 1, B: 2, C: 2 });

    fails = new Set();
    await retryAfterSave(formId);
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
    expect(retryAfterSave(formId, 'X')).toBeUndefined();
    fails = new Set();
    await retryAfterSave(formId, 'Y');
    expect(calls).toEqual({ A: 2 });
    useFormStore.getState().setBranch('X');
    expect(hasKeptAfterSave(formId)).toBe(false);
  });
});
