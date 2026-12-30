import { describe, expect, it } from 'vitest';
import type { CollectionSchema } from '../core/schema/types';
import { findUnsavedReferrers } from './unsaved-referrers';

describe('findUnsavedReferrers', () => {
  it('reads a document with the deeper collection when a parent spells its path longer', () => {
    const collections: CollectionSchema[] = [
      { name: 'site', path: './content', format: 'json', fields: [] },
      {
        name: 'page',
        path: 'content/p',
        format: 'json',
        fields: [{ name: 'post', type: 'reference', collections: ['page'] }],
      },
    ];
    const found = findUnsavedReferrers(
      collections,
      [{ path: 'content/p/ref.json', values: { post: 'content/p/a.json' } }],
      (path) => path === 'content/p/a.json'
    );
    expect(found).toEqual([{ collection: 'page', path: 'content/p/ref.json' }]);
  });
});
