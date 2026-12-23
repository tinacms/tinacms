import type { FormId } from '../form/form-store';

/**
 * The DOM markup the admin reads back: `usePreviewConnection` to outline a card on the
 * page, `noteFocusBeforeRebuild` to tell whether focus is in a form. The array field and
 * `DocumentForm` write it.
 */
export const FORM_ROOT_SELECTOR = '[data-form-id]';
export const CARD_SELECTOR = '[data-array-item]';
/** Controls whose caret is at the start when they are rebuilt and focused. */
export const CARET_TO_START_SELECTOR = '[data-slot=rich-text-frame], textarea';

/** Matches the control of the field at `address`. */
export const fieldControlSelector = (address: string) =>
  `[id="${address}"], [aria-labelledby="${address}-label"]`;

export const formRootProps = (formId: FormId) => ({ 'data-form-id': formId });

export const cardProps = (address: string) => ({
  'data-array-item': '',
  'data-item-address': address,
});

export const formIdOf = (root: Element): string | null =>
  root.getAttribute('data-form-id');

export const cardAddressOf = (card: Element): string | null =>
  card.getAttribute('data-item-address');

/** `blocks.1` is an item of `blocks`. */
export const listOf = (itemAddress: string): string =>
  itemAddress.slice(0, itemAddress.lastIndexOf('.'));
