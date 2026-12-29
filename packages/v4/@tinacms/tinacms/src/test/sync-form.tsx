import { act, fireEvent, screen } from '@testing-library/react';
import { toFieldAddress } from '../core/field/address';
import { definePlugin } from '../core/plugin';
import type { CollectionSchema } from '../core/schema/types';
import {
  Field,
  useDiscardEdits,
  useFormSave,
  useFormSeedKey,
  useStaleDraft,
} from '../editor';

/** A two-field form: the test edits one and saves a change to the other. */
export const syncCollection = {
  name: 'post',
  path: 'content/posts',
  format: 'mdx',
  fields: [
    { name: 'title', type: 'string', label: 'Title' },
    { name: 'tag', type: 'string', label: 'Tag' },
  ],
} satisfies CollectionSchema;

export function SyncProbes() {
  const save = useFormSave();
  const discard = useDiscardEdits();
  const stale = useStaleDraft();
  return (
    <>
      <Field address={toFieldAddress('title')} />
      <Field address={toFieldAddress('tag')} />
      <button type='button' onClick={() => void save().catch(() => {})}>
        save
      </button>
      <button type='button' onClick={discard}>
        discard
      </button>
      <button type='button' onClick={() => stale?.resume()}>
        resume
      </button>
      <span data-testid='cause'>{stale?.cause}</span>
      <span data-testid='seed'>{useFormSeedKey()}</span>
    </>
  );
}

/** Lets reads, writes and effects finish. */
export const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });

export const titleInput = () =>
  screen.findByRole<HTMLInputElement>('textbox', { name: /Title/ });

export const tagInput = () =>
  screen.findByRole<HTMLInputElement>('textbox', { name: /Tag/ });

export const fill = async (input: HTMLInputElement, value: string) => {
  fireEvent.change(input, { target: { value } });
  await settle();
};

export const press = async (name: string) => {
  fireEvent.click(screen.getByText(name));
  await settle();
};

/** Changes the other field and saves, so the file shows what the form holds. */
export const saveTag = async (value = 't2') => {
  await fill(await tagInput(), value);
  await press('save');
};

export const seedKey = () => screen.getByTestId('seed').textContent;

/** A promise the test settles itself, to hold a read, a write or a hook open. */
export const deferred = () => {
  let release = () => {};
  let fail = (_cause: Error) => {};
  const promise = new Promise<void>((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  return { promise, release, fail };
};

/** An `afterSave` hook that waits for `gate.after`. */
export const slowHook = () => {
  const gate: { after?: Promise<void> } = {};
  const plugin = definePlugin({
    name: 'test:slow',
    provides: ['hooks'],
    hooks: ['slow'],
    client: async () => ({
      default: { hooks: { slow: () => ({ afterSave: () => gate.after }) } },
    }),
  });
  return {
    gate,
    plugin,
    collection: { ...syncCollection, hooks: [{ name: 'slow' }] },
  };
};
