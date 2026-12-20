import { createPlatePlugin } from '@udecode/plate/react';

/**
 * Leaf mark for coloured text. The mark's value is the CSS colour itself
 * (`{ text, textColor: '#CC4141' }`) — there is no separate boolean flag.
 */
export const TextColorPlugin = createPlatePlugin({
  key: 'textColor',
  node: { isLeaf: true },
});

/** Leaf props cleared when Enter starts a new line from a coloured run. */
export const COLOR_MARK_KEYS = ['highlight', 'highlightColor', 'textColor'];
