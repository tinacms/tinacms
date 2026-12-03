import { describe, expect, it } from 'vitest';
import {
  RichTextSerializeError,
  UnwritableListError,
} from '../plugins/fields/rich-text/rich-text-codec';
import { saveFailureWords } from './save-failure';

describe('saveFailureWords', () => {
  it('names the reason a rich-text value cannot be written, and offers no retry', () => {
    const words = saveFailureWords(new RichTextSerializeError(new Error('x')));
    expect(words.title).not.toMatch(/something went wrong/i);
    expect(words.text).not.toMatch(/try again in a few seconds/i);
    expect(words.retry).toBe(false);
    expect(words.action).toBe('Dismiss');
  });

  it('names the embed and the field of a list that cannot be written', () => {
    const words = saveFailureWords(
      new RichTextSerializeError(new UnwritableListError('Cta', 'Notes'))
    );
    expect(words.title).toContain('Notes in Cta');
    expect(words.text).toContain('Remove the embed');
    expect(words.text).not.toContain('Clear it');
    expect(words.retry).toBe(false);
  });
});
