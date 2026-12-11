import { createPlatePlugin } from '@udecode/plate/react';
import { PICTURE_TYPE } from '../../../value';
import { PictureElement } from './component';

export const ELEMENT_IMG = PICTURE_TYPE;

const createImgPlugin = createPlatePlugin({
  key: ELEMENT_IMG,
  node: {
    isVoid: true,
    isInline: true,
    isElement: true,
    component: PictureElement,
  },
});

export default createImgPlugin;
