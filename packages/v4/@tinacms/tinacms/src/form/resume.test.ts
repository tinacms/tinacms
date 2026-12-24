import { describe, expect, it } from 'vitest';
import { toFieldAddress } from '../core/field/address';
import type { CollectionSchema } from '../core/schema/types';
import { toDocument, toFormValues } from './form-store';
import {
  editsOf,
  resumeWaiting,
  unfitPartOf,
  type WaitingCopy,
} from './resume';
import { type CopyFit, editFits, originTemplateOf } from './template-fit';

const field = (name: string, extra: object = {}) => ({
  name,
  type: 'string',
  ...extra,
});

const collection: CollectionSchema = {
  name: 'doc',
  path: 'content/docs',
  format: 'mdx',
  templates: [
    {
      name: 'guide',
      fields: [field('title'), field('summary'), field('tags')],
    },
    {
      name: 'reference',
      fields: [
        field('title', {
          label: 'Heading',
          validators: [{ name: 'required' }],
        }),
        field('tags', { list: true }),
      ],
    },
  ],
};

const fits: CopyFit = (copy, name) =>
  editFits(collection, originTemplateOf(copy), 'reference', name);

const equal = (_: unknown, a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

const baseline = toFormValues({
  _template: 'guide',
  title: 'About',
  summary: 'Short',
  tags: 'a',
});

const copyOf = (
  changes: object,
  extra: Partial<WaitingCopy> = {}
): WaitingCopy => ({
  values: toFormValues({ ...baseline, ...changes }),
  baseline,
  ...extra,
});

const document = toFormValues({ _template: 'reference', title: 'About' });

const resume = (copies: WaitingCopy[], current = document) =>
  resumeWaiting({ document, current, copies, equal, fits });

describe('resume into another template', () => {
  it('applies a field that only differs in label and validators', () => {
    expect(toDocument(resume([copyOf({ title: 'Mine' })]).values).title).toBe(
      'Mine'
    );
  });

  it('keeps a missing or differently shaped field on its own baseline, with no cause', () => {
    const result = resume([
      copyOf(
        { title: 'Mine', summary: 'Long', tags: 'b' },
        { cause: 'conflict' }
      ),
    ]);
    expect(result.values).toEqual({ ...document, title: 'Mine' });
    expect(result.copies).toStrictEqual([
      {
        baseline,
        values: { ...baseline, summary: 'Long', tags: 'b' },
      },
    ]);
  });

  it('applies the edit once the template is back', () => {
    const [kept] = resume([copyOf({ summary: 'Long' })]).copies;
    const back = toFormValues({ ...baseline });
    const result = resumeWaiting({
      document: back,
      current: back,
      copies: kept ? [kept] : [],
      equal,
      fits: (copy, name) =>
        editFits(collection, originTemplateOf(copy), 'guide', name),
    });
    expect(toDocument(result.values).summary).toBe('Long');
    expect(result.copies).toEqual([]);
  });

  it('acts on the older copy when the newest has nothing that applies', () => {
    const newest = copyOf({ summary: 'Long' }, { cause: 'conflict' });
    const result = resume([copyOf({ title: 'Older' }), newest]);
    expect(toDocument(result.values).title).toBe('Older');
    expect(result.copies).toStrictEqual([newest]);
  });

  it('swaps a leftover past a newer copy that cannot apply', () => {
    const leftover = copyOf({ title: 'Lost' }, { leftover: true });
    const unfit = copyOf({ summary: 'Long' });
    const result = resume(
      [leftover, unfit],
      toFormValues({ ...document, title: 'Typed' })
    );
    expect(result.swapped).toBe(true);
    expect(toDocument(result.values).title).toBe('Lost');
    expect(result.copies).toMatchObject([
      unfit,
      { values: { title: 'Typed' }, leftover: true },
    ]);
  });

  it('applies every field of a collection without templates', () => {
    expect(
      editFits(
        { ...collection, templates: undefined, fields: [] },
        'a',
        'b',
        toFieldAddress('x')
      )
    ).toBe(true);
  });
});

describe("a new document's copy", () => {
  const everything: CopyFit = () => true;
  const created = (of: object): WaitingCopy => ({
    values: toFormValues({ _template: 'guide', ...of }),
    baseline: toFormValues({}),
    new: true,
  });
  const edits = (copy: WaitingCopy) => editsOf(copy, equal, everything).fitting;

  it('counts neither _template nor a blank field', () => {
    const blanks = {
      title: '',
      summary: null,
      tags: [],
      meta: { note: '' },
      other: undefined,
    };
    expect(edits(created(blanks))).toEqual([]);
  });

  it('counts a typed value, a default and a copied value', () => {
    expect(
      edits(created({ title: 'Typed', summary: 'Default', tags: ['copied'] }))
    ).toEqual(['title', 'summary', 'tags']);
  });

  it('counts no empty rich text, so it cannot overwrite a body', () => {
    const body = { type: 'root', children: [] };
    expect(edits(created({ title: 'Typed', body }))).toEqual(['title']);
  });

  it('keeps its template on the part that stays waiting', () => {
    const copy = created({ title: 'Typed', summary: 'Mine' });
    const kept = unfitPartOf(copy, equal, (_copy, name) => name !== 'summary');
    expect(kept?.values).toEqual({ _template: 'guide', summary: 'Mine' });
  });

  it('keeps a leftover that holds only unfit fields waiting', () => {
    const leftover = copyOf({ summary: 'Lost' }, { leftover: true });
    const result = resume([leftover]);
    expect(result.swapped).toBe(false);
    expect(result.copies).toStrictEqual([leftover]);
  });
});
