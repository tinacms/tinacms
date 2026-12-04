import type { FieldSchema } from '../../../core/schema/types';

export {
  EMPTY_RICH_TEXT,
  type RichTextNode,
  type RichTextValue,
} from '@tinacms/rich-text';
import type { RichTextValue } from '@tinacms/rich-text';

export interface RichTextCodec {
  parse(source: string, node: FieldSchema): RichTextValue;
  serialize(value: RichTextValue, node: FieldSchema): string;
}

/** A list the codec cannot write reached Save; names where, for the toast. */
export class UnwritableListError extends Error {
  constructor(
    readonly embed: string,
    readonly field: string
  ) {
    super(`${embed} › ${field} can't be saved.`);
    this.name = 'UnwritableListError';
  }
}

export class RichTextSerializeError extends Error {
  constructor(cause: unknown) {
    super('The codec cannot write this rich-text value.', { cause });
    this.name = 'RichTextSerializeError';
  }
}
