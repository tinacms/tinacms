import type { RichTextValue } from '@tinacms/rich-text';
import {
  EditorContext,
  type EditorContextValue,
  RichEditor,
} from '@tinacms/rich-text/editor';
import {
  FieldWrapper,
  type FieldWrapperProps,
} from '@tinacms/ui/components/field-wrapper';
import { Textarea } from '@tinacms/ui/components/textarea';
import { cn } from '@tinacms/ui/lib/utils';
import {
  editableSource,
  type RichTextFieldSchema,
} from './rich-text-field.schema';

export type RichTextFieldViewProps = Pick<
  FieldWrapperProps,
  | 'label'
  | 'htmlFor'
  | 'labelId'
  | 'required'
  | 'errors'
  | 'help'
  | 'helpId'
  | 'note'
  | 'noteId'
  | 'warnings'
> & {
  id: string;
  value: RichTextValue;
  onChange?: (value: RichTextValue) => void;
  field: Pick<RichTextFieldSchema, 'templates' | 'overrides'>;
  onActivateEmbed?: (address: string) => void;
  /** The host's side of the anchors: entries, error counts, opening a level and the picker. */
  anchors?: Pick<
    EditorContextValue,
    | 'anchorInfo'
    | 'reservedKeys'
    | 'openAnchor'
    | 'requestImage'
    | 'returnTo'
    | 'PicturePreview'
  >;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  /** The page is pointing at this field: draw it like focus. */
  active?: boolean;
  /** The document body: the same frame, but it grows with its text and its toolbar sticks. */
  body?: boolean;
};

const noop = () => {};

export function RichTextFieldView({
  id,
  value,
  onChange = noop,
  field,
  onActivateEmbed = noop,
  anchors,
  placeholder = 'Start writing…',
  disabled = false,
  readOnly = false,
  body = false,
  active = false,
  ...frame
}: RichTextFieldViewProps) {
  const labelId = frame.labelId ?? `${id}-label`;
  const invalid = !!frame.errors?.length;

  const raw = editableSource(value);
  if (raw) {
    const warningId = `${id}-source-warning`;
    return (
      <FieldWrapper {...frame} labelId={labelId} disabled={disabled}>
        <div
          role='alert'
          id={warningId}
          className='mb-2 rounded-sm bg-status-failed-subtle p-3 text-sm'
        >
          Editing MDX source. {raw.message}
        </div>
        <Textarea
          id={id}
          aria-labelledby={labelId}
          aria-describedby={[warningId, frame.helpId, frame.noteId]
            .filter(Boolean)
            .join(' ')}
          aria-invalid={invalid}
          mono
          rows={body ? 16 : 6}
          disabled={disabled}
          readOnly={readOnly}
          spellCheck={false}
          value={raw.source}
          onChange={(event) =>
            onChange({
              type: 'root',
              children: [
                { ...value.children[0], value: event.currentTarget.value },
              ],
            })
          }
        />
      </FieldWrapper>
    );
  }

  return (
    <FieldWrapper {...frame} labelId={labelId} disabled={disabled}>
      <div
        data-slot='rich-text-frame'
        data-active={active ? '' : undefined}
        className={cn(
          'min-w-0 rounded-sm border border-input bg-card hover:border-input-hover has-focus-visible:border-ring has-focus-visible:shadow-focus-field data-active:border-ring data-active:shadow-focus-field',
          !body && 'overflow-hidden',
          invalid &&
            'border-destructive hover:border-destructive has-focus-visible:border-destructive data-active:border-destructive',
          readOnly &&
            'border-border-subtle bg-muted hover:border-border-subtle has-focus-visible:border-border-subtle has-focus-visible:shadow-none data-active:border-border-subtle data-active:shadow-none',
          disabled &&
            'border-input hover:border-input has-focus-visible:border-input has-focus-visible:shadow-none data-active:border-input data-active:shadow-none'
        )}
      >
        <EditorContext.Provider
          value={{
            fieldName: id,
            templates: field.templates ?? [],
            rawMode: false,
            setRawMode: noop,
            onActivateField: onActivateEmbed,
            ...anchors,
          }}
        >
          <RichEditor
            input={{ value, onChange }}
            field={field}
            ariaLabelledBy={labelId}
            ariaInvalid={invalid}
            ariaDescribedBy={
              [
                frame.help ? frame.helpId : undefined,
                frame.note ? frame.noteId : undefined,
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
            placeholder={placeholder}
            readOnly={readOnly}
            disabled={disabled}
            layout={body ? 'body' : 'framed'}
          />
        </EditorContext.Provider>
      </div>
    </FieldWrapper>
  );
}
