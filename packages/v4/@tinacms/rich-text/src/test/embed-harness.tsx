import { render } from '@testing-library/react';
import {
  type PlateEditor,
  PlateController,
  useEditorRef,
} from '@udecode/plate/react';
import React from 'react';
import { type Mock, afterEach, beforeEach, vi } from 'vitest';
import { TooltipProvider } from '../plate/components/plate-ui/tooltip';
import {
  EditorContext,
  type EditorContextValue,
} from '../plate/editor-context';
import { RichEditor } from '../plate';
import type { MdxTemplate } from '../plate/types';
import {
  ANCHOR_KEY,
  type AnchorData,
  EMBED_BLOCK_TYPE,
  EMBED_INLINE_TYPE,
  PICTURE_TYPE,
  type RichTextNode,
  type RichTextValue,
} from '../value';

export const ctaTemplate: MdxTemplate = {
  key: 'cta',
  name: 'Cta',
  label: 'Call to action',
  inline: true,
  fields: [{ name: 'heading', label: 'Heading', type: 'string' }],
};

export const bannerTemplate: MdxTemplate = {
  key: 'banner',
  name: 'Banner',
  label: 'Banner',
  fields: [{ name: 'heading', label: 'Heading', type: 'string' }],
};

const text = (value: string) => ({ type: 'text', text: value });

export const inlineEmbed = (key: string, name = 'Cta'): RichTextNode => ({
  type: EMBED_INLINE_TYPE,
  name,
  [ANCHOR_KEY]: key,
  children: [text('')],
});

export const blockEmbed = (key: string, name = 'Banner'): RichTextNode => ({
  type: EMBED_BLOCK_TYPE,
  name,
  [ANCHOR_KEY]: key,
  children: [text('')],
});

export const picture = (key: string): RichTextNode => ({
  type: PICTURE_TYPE,
  [ANCHOR_KEY]: key,
  children: [text('')],
});

export const paragraph = (...children: RichTextNode[]): RichTextNode => ({
  type: 'p',
  children,
});

export const words = text;

/** A body with "before", a Banner card (`anchor-0`), and "after". */
export const blockValue: RichTextValue = {
  type: 'root',
  children: [
    paragraph(text('before')),
    blockEmbed('anchor-0'),
    paragraph(text('after')),
  ],
  'anchor-0': { heading: 'Hello' },
};

/** One line with a Cta chip (`anchor-0`) between "before " and " after". */
export const inlineValue: RichTextValue = {
  type: 'root',
  children: [
    paragraph(text('before '), inlineEmbed('anchor-0'), text(' after')),
  ],
  'anchor-0': { heading: 'Sign up' },
};

const isEntryKey = (key: string) => key !== 'type' && key !== 'children';

const entriesOf = (value: RichTextValue): Record<string, AnchorData> =>
  Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, AnchorData] =>
        isEntryKey(entry[0]) && typeof entry[1] === 'object'
    )
  );

/**
 * Fills gaps in happy-dom that Slate trips on:
 * - It lays every box out at 0×0, so the bar's floating position reads the
 *   card as out of view and hides it. The card gets a size inside a
 *   screen-sized field.
 * - Its `isContentEditable` is always false, so Slate drops every key. It
 *   gets the browser's answer.
 * - Its selection is no `instanceof Selection`, so Slate reads it as a
 *   `Range` and throws. The check gets the browser's answer.
 */
export const stubEditorDom = () => {
  beforeEach(() => {
    Object.defineProperty(window.Selection, Symbol.hasInstance, {
      configurable: true,
      value: (value: unknown) =>
        typeof value === 'object' &&
        value !== null &&
        'anchorNode' in value &&
        'getRangeAt' in value,
    });
    vi.spyOn(
      HTMLElement.prototype,
      'isContentEditable',
      'get'
    ).mockImplementation(function (this: HTMLElement) {
      const value =
        this.closest('[contenteditable]')?.getAttribute('contenteditable');
      return value === '' || value === 'true' || value === 'plaintext-only';
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        return this.matches('[data-slot^="rich-text-"]')
          ? new DOMRect(24, 140, 280, 32)
          : new DOMRect(0, 0, 1024, 768);
      }
    );
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1024);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(768);
  });
  afterEach(() => {
    Reflect.deleteProperty(window.Selection, Symbol.hasInstance);
    vi.restoreAllMocks();
  });
};

/** Hands the editor out, for the history steps a keyboard can't reach in happy-dom. */
const EditorProbe = ({
  onEditor,
}: {
  onEditor: (editor: PlateEditor) => void;
}) => {
  const editor = useEditorRef();
  React.useEffect(() => onEditor(editor), [editor, onEditor]);
  return null;
};

export interface HarnessOptions {
  value: RichTextValue;
  templates?: MdxTemplate[];
  errorCounts?: Record<string, number>;
  readOnly?: boolean;
  disabled?: boolean;
  returnTo?: string;
  /** Leave out to render a field with no image picker. */
  pickImage?: (choose: (url: string) => void) => void;
  PicturePreview?: EditorContextValue['PicturePreview'];
}

/**
 * Stands in for the host field: it keeps every entry it has seen (orphans
 * too, so Undo works) and seeds a new key's entry from the data the editor
 * carried, as ADR-009 §5 describes.
 */
export const renderAnchorEditor = ({
  value,
  templates = [bannerTemplate, ctaTemplate],
  errorCounts = {},
  readOnly,
  disabled,
  returnTo,
  pickImage,
  PicturePreview,
}: HarnessOptions) => {
  const openAnchor: Mock<(key: string) => void> = vi.fn();
  const onChange: Mock<(value: RichTextValue) => void> = vi.fn();
  const host = { value };

  const write = (next: RichTextValue) => {
    onChange(next);
    const entries = entriesOf(host.value);
    for (const [key, data] of Object.entries(entriesOf(next))) {
      if (!(key in entries)) entries[key] = data;
    }
    host.value = { ...entries, type: 'root', children: next.children };
  };

  const context: EditorContextValue = {
    fieldName: 'body',
    templates,
    rawMode: false,
    setRawMode: () => {},
    onActivateField: () => {},
    anchorInfo: (key) => {
      const data = entriesOf(host.value)[key];
      return data ? { data, errorCount: errorCounts[key] ?? 0 } : undefined;
    },
    reservedKeys: () => new Set(Object.keys(entriesOf(host.value))),
    openAnchor,
    requestImage: pickImage,
    returnTo,
    PicturePreview,
  };

  let editor: PlateEditor | undefined;
  const view = render(
    <PlateController>
      <EditorProbe
        onEditor={(next) => {
          editor = next;
        }}
      />
      <TooltipProvider>
        <label htmlFor='title'>Title</label>
        <input id='title' />
        <span id='body-label'>Body</span>
        <EditorContext.Provider value={context}>
          <RichEditor
            input={{ value, onChange: write }}
            field={{ templates }}
            ariaLabelledBy='body-label'
            readOnly={readOnly}
            disabled={disabled}
          />
        </EditorContext.Provider>
      </TooltipProvider>
    </PlateController>
  );

  return {
    view,
    editor: () => {
      if (!editor) throw new Error('the harness did not reach the editor');
      return editor;
    },
    openAnchor,
    onChange,
    latest: () => host.value,
  };
};

/** Every anchor node in a value's tree, in document order. */
export const anchorNodesOf = (value: RichTextValue): RichTextNode[] => {
  const walk = (nodes: RichTextNode[]): RichTextNode[] =>
    nodes.flatMap((node) => {
      if (
        node.type === EMBED_BLOCK_TYPE ||
        node.type === EMBED_INLINE_TYPE ||
        node.type === PICTURE_TYPE
      ) {
        return [node];
      }
      return Array.isArray(node.children) ? walk(node.children) : [];
    });
  return walk(value.children);
};
