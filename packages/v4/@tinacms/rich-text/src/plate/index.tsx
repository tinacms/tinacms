import type { Value } from '@udecode/plate';
import { Plate } from '@udecode/plate/react';
import React from 'react';
import type { RichTextValue } from '../value';
import { Editor, EditorContainer } from './components/editor';
import FixedToolbarButtons from './components/fixed-toolbar-buttons';
import { FixedToolbar } from './components/plate-ui/fixed-toolbar';
import { TooltipProvider } from './components/plate-ui/tooltip';
import { useEditorContext } from './editor-context';
import type { RichEditorField } from './editor-field';
import { useCreateEditor } from './hooks/use-create-editor';
import { helpers, normalizeLinksInCodeBlocks } from './plugins/core/common';
import { anchorStateOf, liveKeysOf } from './plugins/anchors/anchor-state';
import { returnToAnchor } from './plugins/anchors/anchor-transforms';
import { AnchorFieldContext } from './plugins/anchors/anchor-ui';
import { createEditorPlugins } from './plugins/editor-plugins';
import { Components } from './plugins/ui/components';
import { ToolbarProvider } from './toolbar/toolbar-provider';

export interface RichEditorProps {
  input: {
    value: RichTextValue;
    onChange: (value: RichTextValue) => void;
  };
  field: RichEditorField;
  ariaLabelledBy?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  readOnly?: boolean;
  /** Stops edits and all pointer and keyboard input, toolbar included. */
  disabled?: boolean;
  placeholder?: string;
  /**
   * `framed` stops growing at 240px and scrolls its text. `body` grows from 224px with its text up
   * to `min(70vh, 640px)`, then scrolls its text; its toolbar stays above the text and sticks under
   * the top of the form's scroll area.
   */
  layout?: 'framed' | 'body';
}

const layoutClass = {
  framed: 'max-h-60',
  body: 'min-h-56 max-h-[min(70vh,640px)]',
} as const;

export const RichEditor = ({
  input,
  field,
  ariaLabelledBy,
  ariaInvalid,
  ariaDescribedBy,
  readOnly = false,
  disabled = false,
  placeholder,
  layout = 'framed',
}: RichEditorProps) => {
  const [initialValue] = React.useState(() => {
    if (input.value?.children?.length) {
      return helpers.withRootNodeIds(
        input.value.children.map(helpers.normalize)
      );
    }
    return [{ type: 'p', children: [{ type: 'text', text: '' }] }];
  });
  const showFloatingToolbar = field?.overrides?.showFloatingToolbar !== false;
  const builtPlugins = React.useMemo(
    () =>
      createEditorPlugins({
        headingLevels: field?.overrides?.headingLevels,
      }),
    [field?.overrides?.headingLevels]
  );
  const plugins = showFloatingToolbar
    ? builtPlugins
    : builtPlugins.filter((plugin) => plugin.key !== 'floating-toolbar');

  const editor = useCreateEditor({
    plugins: [...plugins],
    value: initialValue,
    components: Components(),
  });
  const { anchorInfo, reservedKeys, returnTo } = useEditorContext();
  anchorStateOf(editor).host = {
    anchorInfo,
    reservedKeys,
    templates: field.templates ?? [],
  };
  const fieldState = React.useMemo(() => ({ disabled }), [disabled]);

  // Slate reports a value change only when the batch's last operation edits
  // the tree, so a transform that ends with a select would go unreported.
  const emitted = React.useRef<unknown>(initialValue);

  const [returnKey] = React.useState(returnTo);
  React.useEffect(() => {
    if (returnKey) returnToAnchor(editor, returnKey);
  }, [editor, returnKey]);

  return (
    <div inert={disabled || undefined} aria-disabled={disabled || undefined}>
      <Plate
        editor={editor}
        readOnly={readOnly || disabled}
        onChange={({ value }) => {
          if (value === emitted.current) return;
          emitted.current = value;
          const children = (value as Value).map(normalizeLinksInCodeBlocks);
          const { carried } = anchorStateOf(editor);
          const entries = [...liveKeysOf(children)].flatMap((key) => {
            const data = carried.get(key);
            return data ? [[key, data] as const] : [];
          });

          input.onChange({
            ...Object.fromEntries(entries),
            type: 'root',
            children,
          });
        }}
      >
        <AnchorFieldContext.Provider value={fieldState}>
          <EditorContainer>
            <TooltipProvider>
              <ToolbarProvider
                templates={field.templates ?? []}
                overrides={field?.overrides}
              >
                {readOnly ? null : (
                  <FixedToolbar layout={layout}>
                    <FixedToolbarButtons disabled={disabled} />
                  </FixedToolbar>
                )}
                <Editor
                  aria-labelledby={ariaLabelledBy}
                  aria-invalid={ariaInvalid || undefined}
                  aria-describedby={ariaDescribedBy}
                  placeholder={placeholder}
                  className={layoutClass[layout]}
                />
              </ToolbarProvider>
            </TooltipProvider>
          </EditorContainer>
        </AnchorFieldContext.Provider>
      </Plate>
    </div>
  );
};
