import {
  type AnchorData,
  EMBED_INLINE_TYPE,
  anchorKeyOf,
  anchorKindOf,
  type RichTextValue,
} from '@tinacms/rich-text';
import { isEmptyValue } from '../../../core/validation';
import type { FieldSchema } from '../../../core/schema/types';
import { isRecord } from '../../../utils/is-record';
import {
  anchorsIn,
  entryKeysOf,
  templateNamed,
  withoutUnwritableLists,
} from './anchors';
import { isStoredNull } from './rich-text-kept-value';

// Slate freezes its nodes, and the editor may hand over a frozen carried value.
const unfrozen = (data: AnchorData): AnchorData => structuredClone(data);

// `defaultItem` wins: a field `defaultValue` fills only fields still empty.
const defaultsFor = (
  node: FieldSchema,
  templateName: string,
  inline: boolean
): AnchorData => {
  const template = templateNamed(node, templateName);
  if (!template) return {};
  const data: AnchorData = template.defaultItem
    ? unfrozen(template.defaultItem)
    : {};
  for (const field of template.fields) {
    if (field.defaultValue !== undefined && isEmptyValue(data[field.name])) {
      data[field.name] = structuredClone(field.defaultValue);
    }
  }
  return withoutUnwritableLists(template.fields, data, inline);
};

/**
 * Builds a fresh root from the editor's tree and the form's current entries.
 * It keeps every entry, orphans too, so Undo of a removal brings the anchor
 * back with its values. A new anchor's entry comes from the values the editor
 * carried in (a paste or a picked image), else from the template defaults.
 */
export const writeRoot = (
  next: RichTextValue,
  current: RichTextValue,
  node: FieldSchema
): RichTextValue => {
  const root: RichTextValue = { type: 'root', children: next.children };
  if (!isStoredNull(current)) {
    for (const key of entryKeysOf(current)) root[key] = current[key];
  }
  for (const anchor of anchorsIn(next)) {
    const key = anchorKeyOf(anchor);
    if (key === undefined || key in root) continue;
    const carried = next[key];
    const kind = anchorKindOf(anchor);
    root[key] = isRecord(carried)
      ? unfrozen(carried)
      : kind?.kind === 'embed'
        ? defaultsFor(node, kind.template, anchor.type === EMBED_INLINE_TYPE)
        : { url: '' };
  }
  return root;
};
