import { EMPTY_RICH_TEXT, type RichTextValue } from '@tinacms/rich-text';
import { useCallback, useRef, useState } from 'react';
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
import { writesSameSource } from './rich-text-codecs';
import type { RichTextFieldSchema } from './rich-text-field.schema';
import { RichTextFieldView } from './rich-text-field.view';

export function RichTextField() {
  const address = useFieldAddress();
  const seedKey = useFormSeedKey();
  const field = useFieldSchema<RichTextFieldSchema>();
  const [value, setValue] = useFieldValue<RichTextValue>(address);
  const frame = useFieldFrame();
  const containerRef = useRef<HTMLDivElement>(null);
  const [contentSeed, setContentSeed] = useState(0);

  const { setActive } = useActiveField();
  const activateEmbed = useCallback(
    (embedAddress: string) => setActive(toFieldAddress(embedAddress)),
    [setActive]
  );

  const documentPath = useDocumentPath();

  const lastValue = useRef<RichTextValue>(EMPTY_RICH_TEXT);
  const seededFor = useRef<string | null>(null);
  const incoming = value ?? EMPTY_RICH_TEXT;
  if (seededFor.current !== seedKey) {
    seededFor.current = seedKey;
    lastValue.current = incoming;
  } else if (
    !writesSameSource(incoming, lastValue.current, field, { documentPath })
  ) {
    // The value changed outside the editor (a post-save reconcile adopted a
    // server value). The editor reads its content only at mount, so take the
    // value and remount it.
    lastValue.current = incoming;
    setContentSeed((count) => count + 1);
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
        key={`${seedKey}#${contentSeed}`}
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
