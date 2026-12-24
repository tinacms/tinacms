import type { FormId } from '../form/form-store';

/**
 * DOM markup that says which form, and which list card, an element is in. The array
 * field and `DocumentForm` write it. `usePreviewConnection` reads it to pick the card
 * the page outlines, and `useDropFocusOnSwap` to find focus in a form.
 */
export const FORM_ROOT_SELECTOR = '[data-form-id]';
export const CARD_SELECTOR = '[data-array-item]';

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
