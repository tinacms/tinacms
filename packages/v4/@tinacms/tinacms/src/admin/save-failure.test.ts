import { describe, expect, it } from 'vitest';
import { RichTextSerializeError } from '../plugins/fields/rich-text/rich-text-codec';
import { saveFailureWords } from './save-failure';

describe('saveFailureWords', () => {
  it('names the reason a rich-text value cannot be written, and offers no retry', () => {
    const words = saveFailureWords(new RichTextSerializeError(new Error('x')));
    expect(words.title).not.toMatch(/something went wrong/i);
    expect(words.text).not.toMatch(/try again in a few seconds/i);
    expect(words.retry).toBe(false);
    expect(words.action).toBe('Dismiss');
  });
});
