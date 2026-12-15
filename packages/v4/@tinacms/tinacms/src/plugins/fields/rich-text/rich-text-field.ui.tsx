import { EMPTY_RICH_TEXT, type RichTextValue } from '@tinacms/rich-text';
import { useCallback, useRef } from 'react';
import { toFieldAddress } from '../../../core/field/address';
import {
  useActiveField,
  useDocumentPath,
  useFieldActivation,
  useFieldAddress,
  useFieldFrame,
  useFieldSchema,
  useFieldValue,
  useFormSeedKey,
} from '../../../editor';
import { UneditableValue } from '../uneditable-value';
import { writesSameSource } from './rich-text-codecs';
import {
  type RichTextFieldSchema,
  isRichTextValue,
} from './rich-text-field.schema';
import { RichTextFieldView } from './rich-text-field.view';
import { isKeptValue } from './rich-text-kept-value';

export function RichTextField() {
  const [value] = useFieldValue<unknown>(useFieldAddress());
  return value == null || isRichTextValue(value) ? (
    <RichTextEditor />
  ) : (
    <UneditableValue
      problem='This value is not rich text, so it cannot be edited here.'
      stored={isKeptValue(value) ? value.stored : undefined}
      cleared={null}
    />
  );
}

function RichTextEditor() {
  const address = useFieldAddress();
  const seedKey = useFormSeedKey();
  const field = useFieldSchema<RichTextFieldSchema>();
  const [value, setValue] = useFieldValue<RichTextValue>(address);
  const frame = useFieldFrame();
  const containerRef = useRef<HTMLDivElement>(null);

  const { setActive } = useActiveField();
  const activateEmbed = useCallback(
    (embedAddress: string) => setActive(toFieldAddress(embedAddress)),
    [setActive]
  );

  const documentPath = useDocumentPath();

  const lastValue = useRef<RichTextValue>(EMPTY_RICH_TEXT);
  const seededFor = useRef<string | null>(null);
  if (seededFor.current !== seedKey) {
    seededFor.current = seedKey;
    lastValue.current = value ?? EMPTY_RICH_TEXT;
  }
  const setBody = useCallback(
    (next: RichTextValue) => {
      if (writesSameSource(next, lastValue.current, field, { documentPath })) {
        return;
      }
      lastValue.current = next;
      setValue(next);
    },
    [setValue, field, documentPath]
  );

  const editable = () =>
    containerRef.current?.querySelector<HTMLElement>('[role="textbox"]');

  useFieldActivation(() => {
    setTimeout(() => {
      const active = document.activeElement;
      if (
        containerRef.current?.contains(active) ||
        active?.closest(
          '[role="menu"], [role="dialog"], [data-sonner-toaster], [data-resolve]:is([disabled], [aria-disabled=true])'
        )
      ) {
        return;
      }
      editable()?.focus();
    }, 0);
  });

  return (
    <div ref={containerRef} className='min-w-0'>
      <RichTextFieldView
        {...frame}
        key={seedKey}
        id={address}
        value={value ?? EMPTY_RICH_TEXT}
        onChange={setBody}
        field={field}
        body={field.isBody}
        onActivateEmbed={activateEmbed}
      />
    </div>
  );
}
