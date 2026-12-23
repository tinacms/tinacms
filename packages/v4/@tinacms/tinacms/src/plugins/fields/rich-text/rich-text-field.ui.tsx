import { EMPTY_RICH_TEXT, type RichTextValue } from '@tinacms/rich-text';
import type { AnchorInfo } from '@tinacms/rich-text/editor';
import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { toFieldAddress } from '../../../core/field/address';
import {
  useActiveField,
  useDocumentPath,
  useFieldActivation,
  useFieldAddress,
  useFieldFrame,
  useFieldRegistry,
  useFieldSchema,
  useFieldValue,
  useFormSeedKey,
  useInvalidFieldCounts,
} from '../../../editor';
import { FormScopeContext } from '../../../editor/context';
import { useOptionalMediaSlice } from '../../../editor/hooks';
import { useMediaPicker, useOwnedPicker } from '../../../editor/media-picker';
import { readFormStore } from '../../../form/form-store';
import { useParentLabel } from '../image/image-picker';
import { UneditableValue } from '../uneditable-value';
import { liveAnchorKeys, resolveAnchor } from './anchors';
import { PicturePreview } from './picture-preview';
import { withInsertableTemplates, writesSameSource } from './rich-text-codecs';
import {
  isRichTextValue,
  type RichTextFieldSchema,
} from './rich-text-field.schema';
import { RichTextFieldView } from './rich-text-field.view';
import { isKeptValue } from './rich-text-kept-value';
import { writeRoot } from './root-writer';

const EMPTY_KEYS: readonly string[] = [];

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
  const { getValues } = useFormContext();
  const frame = useFieldFrame({ ownErrorsOnly: true });
  const containerRef = useRef<HTMLDivElement>(null);
  const scope = use(FormScopeContext);

  const { setActive } = useActiveField();
  const activateEmbed = useCallback(
    (embedAddress: string) => setActive(toFieldAddress(embedAddress)),
    [setActive]
  );

  const documentPath = useDocumentPath();
  const registry = useFieldRegistry();

  const viewField = useMemo(
    () => withInsertableTemplates(field, { documentPath }),
    [field, documentPath]
  );

  const lastValue = useRef<RichTextValue>(EMPTY_RICH_TEXT);
  const seededFor = useRef<string | null>(null);
  const redrawnWithFocus = useRef(false);
  if (seededFor.current !== seedKey) {
    seededFor.current = seedKey;
    // Only a save to a new branch, or a moved form's first save, takes the caret
    // back: any other save leaves focus where the redraw put it.
    const save = scope && readFormStore().saves[scope.formId];
    redrawnWithFocus.current =
      save?.phase === 'saving' &&
      !!(save.toNewBranch || save.movedHere) &&
      !!containerRef.current?.contains(document.activeElement);
    lastValue.current = value ?? EMPTY_RICH_TEXT;
  }

  const current = useCallback(
    (): RichTextValue => getValues(address) ?? EMPTY_RICH_TEXT,
    [getValues, address]
  );

  // ADR-009 §5: the one writer of the root. Field hooks in an open level
  // write into an entry only, never into `children`.
  const setBody = useCallback(
    (next: RichTextValue) => {
      const root = writeRoot(next, current(), field);
      if (
        liveAnchorKeys(root).join() === liveAnchorKeys(current()).join() &&
        writesSameSource(root, lastValue.current, field, {
          documentPath,
          registry,
        })
      ) {
        return;
      }
      lastValue.current = root;
      setValue(root);
    },
    [setValue, field, documentPath, registry, current]
  );

  const liveKeys = useMemo(
    () => (value ? liveAnchorKeys(value) : EMPTY_KEYS),
    [value]
  );
  const errorCounts = useInvalidFieldCounts(
    liveKeys.map((key) => `${address}.${key}`)
  );
  const anchorInfo = useMemo(() => {
    const infos = new Map<string, AnchorInfo>();
    liveKeys.forEach((key, index) => {
      const entry = value?.[key];
      infos.set(key, {
        data:
          typeof entry === 'object' && entry !== null
            ? (entry as AnchorInfo['data'])
            : {},
        errorCount: errorCounts[index] ?? 0,
      });
    });
    return (key: string) => infos.get(key);
  }, [liveKeys, value, errorCounts]);

  const reservedKeys = useCallback(
    () =>
      new Set(
        Object.keys(current()).filter(
          (key) => key !== 'type' && key !== 'children'
        )
      ),
    [current]
  );

  const openAnchor = useCallback(
    (key: string) => {
      if (frame.disabled) return;
      if (!resolveAnchor(current(), field, key)) return;
      setActive(toFieldAddress(`${address}.${key}`));
    },
    [frame.disabled, current, field, address, setActive]
  );

  const editable = () =>
    containerRef.current?.querySelector<HTMLElement>(
      '[role="textbox"], textarea'
    );

  // A new seed key redraws the editable, which drops the caret.
  useEffect(() => {
    if (!redrawnWithFocus.current) return;
    redrawnWithFocus.current = false;
    if (document.activeElement === document.body) editable()?.focus();
  }, [seedKey]);

  const picker = useMediaPicker();
  const media = useOptionalMediaSlice();
  const { owner } = useOwnedPicker(seedKey);
  const parentLabel = useParentLabel(address);
  const requestImage = useCallback(
    (choose: (url: string) => void) =>
      picker.open({
        mode: 'single',
        forLabel: field.label ?? field.name,
        parentLabel,
        target: owner,
        opener: editable() ?? null,
        choose: ([picked]) => {
          if (picked !== undefined) choose(picked);
        },
      }),
    [picker, field.label, field.name, parentLabel, owner]
  );

  // The level the form just left, read once on mount: the step back selects
  // that anchor again.
  const [returnTo] = useState(() => {
    const left = scope?.view.getState().returnedFrom;
    return left?.startsWith(`${address}.`)
      ? left.slice(address.length + 1).split('.')[0]
      : undefined;
  });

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
        field={viewField}
        body={field.isBody}
        onActivateEmbed={activateEmbed}
        anchors={{
          anchorInfo,
          reservedKeys,
          openAnchor,
          requestImage:
            frame.readOnly || frame.disabled || !media
              ? undefined
              : requestImage,
          returnTo,
          PicturePreview,
        }}
      />
    </div>
  );
}
