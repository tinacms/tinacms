import { describe, expect, it } from 'vitest';
import type { CollectionSchema } from '../core/schema/types';
import { toFieldAddress } from '../core/field/address';
import { toFormId, useFormStore } from '../form/form-store';
import { checkCarriedBase } from './carried-base';
import type { TinaRuntime } from './context';

const PATH = 'content/pages/home.md';
const collection: CollectionSchema = {
  name: 'page',
  path: 'content/pages',
  format: 'md',
  templates: [{ name: 'article', fields: [{ name: 'title', type: 'string' }] }],
};
// Only what the check reads of a runtime.
const runtime = {
  store: {
    getState: () => ({
      content: {
        get: async () => ({
          path: PATH,
          document: { _template: 'retired', title: 'Theirs' },
        }),
        list: async () => ({ edges: [] }),
        update: async () => ({}),
      },
    }),
  },
} as unknown as TinaRuntime;

describe('checking a carried document whose template the schema lacks', () => {
  it('fails the save without calling it a conflict, so the edits stay', async () => {
    const formId = toFormId(PATH);
    const title = toFieldAddress('title');
    useFormStore.getState().registerForm(formId, { [title]: 'Hello' });
    useFormStore.getState().setFieldValue(formId, title, 'Typed');

    await expect(
      checkCarriedBase(runtime, collection, PATH, { title: 'Typed' })
    ).rejects.toMatchObject({ code: 'backend-failure' });
    expect(useFormStore.getState().forms[formId]?.values[title]).toBe('Typed');
  });
});
