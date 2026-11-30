import React from 'react';
import type { AnchorData } from '../value';
import type { MdxTemplate } from './types';

/** What the host knows about one anchor in the tree. */
export interface AnchorInfo {
  /** The anchor's entry: an embed's props, or a picture's `url`, `caption` and `alt`. */
  data: AnchorData;
  /** How many fields under the anchor show an error now. 0 when none are revealed. */
  errorCount: number;
}

/** Draws a picture's image with the host's loading and missing looks. */
export type PicturePreview = React.ComponentType<{ url: string }>;

export interface EditorContextValue {
  fieldName: string;
  templates: MdxTemplate[];
  rawMode: boolean;
  setRawMode: (mode: boolean) => void;
  onActivateField: (address: string) => void;
  /** The entry and error count of the anchor with this key. `undefined` for a key the host does not know. */
  anchorInfo?: (key: string) => AnchorInfo | undefined;
  /**
   * Every key the host holds an entry for, live or orphan. A key the editor
   * mints avoids these, so a new anchor never takes a removed anchor's values.
   */
  reservedKeys?: () => ReadonlySet<string>;
  /** Opens the anchor's fields as the next form level. */
  openAnchor?: (key: string) => void;
  /**
   * Asks the host to pick an image. The host calls `choose` once with the
   * picked media path, or never when the editor cancels.
   */
  requestImage?: (choose: (url: string) => void) => void;
  /** The anchor to select when the editor mounts: the one whose level the form just left. */
  returnTo?: string;
  PicturePreview?: PicturePreview;
}

export const EditorContext = React.createContext<EditorContextValue>({
  fieldName: '',
  rawMode: false,
  setRawMode: () => {},
  templates: [],
  onActivateField: () => {},
});

export const useEditorContext = () => {
  return React.useContext(EditorContext);
};

export const useTemplates = () => {
  return React.useContext(EditorContext);
};
