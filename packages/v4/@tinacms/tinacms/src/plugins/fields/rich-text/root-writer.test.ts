import type { RichTextValue } from '@tinacms/rich-text';
import { describe, expect, it } from 'vitest';
import { t } from '../../../index';
import { keepStored } from './rich-text-kept-value';
import { writeRoot } from './root-writer';

const body = t.richText({
  name: 'body',
  templates: [
    {
      name: 'Cta',
      label: 'Call to action',
      key: 'cta',
      defaultItem: { title: 'Default title', tags: ['a'] },
      fields: [
        t.string({ name: 'title', label: 'Title' }),
        t.string({ name: 'link', label: 'Link', defaultValue: '/start' }),
      ],
    },
  ],
});

const embed = (anchor: string) => ({
  type: 'mdxJsxFlowElement',
  name: 'Cta',
  anchor,
  children: [{ type: 'text', text: '' }],
});

const tree = (...keys: string[]): RichTextValue => ({
  type: 'root',
  children: keys.map(embed),
});

describe('the root writer', () => {
  it('drops the stored-null mark when an edit replaces it', () => {
    const current = keepStored(null) as RichTextValue;
    expect(writeRoot(tree(), current, body)).toEqual(tree());
  });

  it('seeds a new embed from defaultItem, then each empty field default', () => {
    const root = writeRoot(tree('k1'), tree(), body);
    expect(root.k1).toEqual({
      title: 'Default title',
      tags: ['a'],
      link: '/start',
    });
  });

  it('gives two inserts of one template separate values', () => {
    const root = writeRoot(tree('k1', 'k2'), tree(), body);
    (root.k1 as { tags: string[] }).tags.push('b');
    expect(root.k2).toEqual({
      title: 'Default title',
      tags: ['a'],
      link: '/start',
    });
  });

  it('seeds a pasted embed from the values it carried', () => {
    const root = writeRoot(
      { ...tree('k1'), k1: Object.freeze({ title: 'Pasted' }) },
      tree(),
      body
    );
    expect(root.k1).toEqual({ title: 'Pasted' });
    expect(Object.isFrozen(root.k1)).toBe(false);
  });

  it('keeps the form entry over carried values, and keeps orphan entries', () => {
    const current = {
      ...tree('k1', 'gone'),
      k1: { title: 'Edited' },
      gone: { title: 'Removed' },
    };
    const root = writeRoot(
      { ...tree('k1'), k1: { title: 'Stale' } },
      current,
      body
    );
    expect(root.k1).toEqual({ title: 'Edited' });
    expect(root.gone).toEqual({ title: 'Removed' });
  });

  it('builds a new root, never the frozen tree the editor passed', () => {
    const next = Object.freeze(tree('k1'));
    const root = writeRoot(next, tree(), body);
    expect(root).not.toBe(next);
    expect(Object.isFrozen(root)).toBe(false);
  });
});
