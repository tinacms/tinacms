import { Badge } from '@tinacms/ui/components/badge';
import { Icon } from '@tinacms/ui/components/icon';
import { cn } from '@tinacms/ui/lib/utils';
import { type PlateElementProps, useEditorRef } from '@udecode/plate/react';
import React from 'react';
import { type AnchorData, anchorKeyOf, anchorKindOf } from '../../../value';
import { useEditorContext } from '../../editor-context';
import type { MdxTemplate } from '../../types';
import { anchorDataOf } from '../anchors/anchor-state';
import { AnchorBar, anchorLook, useAnchorCard } from '../anchors/anchor-ui';

const SUMMARY_TYPES = new Set(['string', 'number']);

/** The value of the template's first field, when it is text or a number. */
const summaryOf = (template: MdxTemplate, data: AnchorData | undefined) => {
  const first = template.fields[0];
  if (!first || !SUMMARY_TYPES.has(first.type ?? 'string')) return undefined;
  const value = data?.[first.name];
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string' && value.trim() !== '') return value;
  return undefined;
};

const errorWords = (count: number) =>
  count === 1 ? '1 error' : `${count} errors`;

/** A block embed as a card across the field, or an inline embed as a chip in its line. */
export const EmbedElement = ({
  attributes,
  children,
  element,
}: PlateElementProps) => {
  const editor = useEditorRef();
  const { templates, anchorInfo } = useEditorContext();
  const kind = anchorKindOf(element);
  const templateName = kind?.kind === 'embed' ? kind.template : '';
  const inline = kind?.kind === 'embed' && kind.inline;
  const template = templates.find((item) => item.name === templateName);
  const anchor = useAnchorCard(element, template !== undefined);
  const key = anchorKeyOf(element);
  const info = key ? anchorInfo?.(key) : undefined;
  const data = info?.data ?? anchorDataOf(editor, key);
  const errors =
    anchor.readOnly || anchor.disabled ? 0 : (info?.errorCount ?? 0);

  const label = template
    ? template.label || template.name
    : `Unknown embed ${templateName}`;
  const summary = template ? summaryOf(template, data) : undefined;
  const name = template ? `${label} embed` : label;
  const accessibleName = [name, summary, errors > 0 ? errorWords(errors) : '']
    .filter(Boolean)
    .join(', ');
  const look = anchorLook({
    readOnly: anchor.readOnly,
    selected: anchor.selected,
    invalid: errors > 0,
  });
  const chevron = anchor.open ? (
    <Icon
      glyph='chevron-right'
      size={inline ? 14 : 16}
      className='flex-none text-muted-foreground'
    />
  ) : null;
  const count =
    errors > 0 ? <Badge kind='count' of='errors' count={errors} /> : null;
  const bar = anchor.showBar ? (
    <AnchorBar
      card={anchor.card}
      label={label}
      name={template ? label : name}
      onEdit={anchor.open}
      onRemove={anchor.remove}
    />
  ) : null;

  if (inline) {
    return (
      <span {...attributes}>
        {children}
        <span
          contentEditable={false}
          className='relative inline-flex max-w-full select-none align-middle'
        >
          <button
            {...anchor.cardProps}
            aria-label={accessibleName}
            data-slot='rich-text-embed'
            className={cn(
              'relative inline-flex h-5.5 max-w-full items-center gap-1 rounded-xs border px-1.5 align-middle font-sans text-sm leading-none text-foreground',
              look
            )}
          >
            <span className='flex-none font-medium'>{label}</span>
            {summary ? (
              <span className='min-w-0 truncate text-muted-foreground'>
                {summary}
              </span>
            ) : null}
            {count}
            {chevron}
          </button>
          {bar}
        </span>
      </span>
    );
  }

  return (
    <div {...attributes} className='my-2'>
      {children}
      <div contentEditable={false} className='relative select-none'>
        <button
          {...anchor.cardProps}
          aria-label={accessibleName}
          data-slot='rich-text-embed'
          className={cn(
            'relative box-border flex min-h-8 w-full min-w-0 items-center gap-2 rounded-sm border py-1 pr-1 pl-2.5 text-left font-sans text-foreground',
            look
          )}
        >
          <span className='flex-none text-sm leading-4.5 font-medium'>
            {label}
          </span>
          <span className='min-w-0 flex-1 truncate text-sm leading-4.5 text-muted-foreground'>
            {summary}
          </span>
          {count}
          <span className='flex h-6 w-7 flex-none items-center justify-center'>
            {chevron}
          </span>
        </button>
        {bar}
      </div>
    </div>
  );
};
