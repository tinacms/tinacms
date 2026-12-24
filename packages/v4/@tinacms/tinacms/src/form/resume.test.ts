import { describe, expect, it } from 'vitest';
import type { FieldAddress } from '../core/field/address';
import type { CollectionSchema } from '../core/schema/types';
import type { FormValues } from './form-store';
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

const values = (entries: object) => entries as FormValues;

const baseline = values({
  _template: 'guide',
  title: 'About',
  summary: 'Short',
  tags: 'a',
});

const copyOf = (
  changes: object,
  extra: Partial<WaitingCopy> = {}
): WaitingCopy => ({
  values: values({ ...baseline, ...changes }),
  baseline,
  ...extra,
});

const document = values({ _template: 'reference', title: 'About' });

const resume = (copies: WaitingCopy[], current = document) =>
  resumeWaiting({ document, current, copies, equal, rules: { fits } });

const read = (of: FormValues) => of as Record<string, unknown>;

describe('resume into another template', () => {
  it('applies a field that only differs in label and validators', () => {
    expect(read(resume([copyOf({ title: 'Mine' })]).values).title).toBe('Mine');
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
    const back = values({ ...baseline });
    const result = resumeWaiting({
      document: back,
      current: back,
      copies: kept ? [kept] : [],
      equal,
      rules: {
        fits: (copy, name) =>
          editFits(collection, originTemplateOf(copy), 'guide', name),
      },
    });
    expect(read(result.values).summary).toBe('Long');
    expect(result.copies).toEqual([]);
  });

  it('acts on the older copy when the newest has nothing that applies', () => {
    const newest = copyOf({ summary: 'Long' }, { cause: 'conflict' });
    const result = resume([copyOf({ title: 'Older' }), newest]);
    expect(read(result.values).title).toBe('Older');
    expect(result.copies).toStrictEqual([newest]);
  });

  it('swaps a leftover past a newer copy that cannot apply', () => {
    const leftover = copyOf({ title: 'Lost' }, { leftover: true });
    const unfit = copyOf({ summary: 'Long' });
    const result = resume(
      [leftover, unfit],
      values({ ...document, title: 'Typed' })
    );
    expect(result.swapped).toBe(true);
    expect(read(result.values).title).toBe('Lost');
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
        'x' as FieldAddress
      )
    ).toBe(true);
  });
});

describe("a new document's copy", () => {
  const started = values({ title: '', summary: 'Default', tags: [] });
  const rules = { fits: () => true, startOf: () => started };
  const created = (of: object): WaitingCopy => ({
    values: values({ _template: 'guide', ...of }),
    baseline: values({}),
    new: true,
  });
  const edits = (copy: WaitingCopy) => editsOf(copy, equal, rules).fitting;

  it('counts neither _template nor a field still as it started', () => {
    expect(edits(created({ title: '', summary: 'Default', tags: [] }))).toEqual(
      []
    );
  });

  it('counts a typed value and a default that was cleared or changed', () => {
    expect(edits(created({ title: 'Typed', summary: '' }))).toEqual([
      'title',
      'summary',
    ]);
  });

  it("counts a duplicate's copied values, but not its blank ones", () => {
    expect(edits(created({ title: '', tags: ['copied'] }))).toEqual(['tags']);
  });

  it('counts no field the copy does not hold', () => {
    expect(edits(created({}))).toEqual([]);
  });

  it('counts only non-blank values when the start cannot be known', () => {
    const copy = created({ title: '', summary: 'x' });
    expect(editsOf(copy, equal, { fits: () => true }).fitting).toEqual([
      'summary',
    ]);
  });

  it('keeps its template on the part that stays waiting', () => {
    const copy = created({ title: 'Typed', summary: 'Mine' });
    const kept = unfitPartOf(copy, equal, {
      ...rules,
      fits: (_copy, name) => name !== 'summary',
    });
    expect(kept?.values).toEqual({ _template: 'guide', summary: 'Mine' });
  });

  it('keeps a leftover that holds only unfit fields waiting', () => {
    const leftover = copyOf({ summary: 'Lost' }, { leftover: true });
    const result = resume([leftover]);
    expect(result.swapped).toBe(false);
    expect(result.copies).toStrictEqual([leftover]);
  });
});
