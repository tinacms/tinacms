import { Icon } from '@tinacms/ui/components/icon';
import { cn } from '@tinacms/ui/lib/utils';
import { type PlateElementProps, useEditorRef } from '@udecode/plate/react';
import React from 'react';
import { anchorKeyOf } from '../../../value';
import { useEditorContext } from '../../editor-context';
import { isImage } from '../../media';
import { anchorDataOf } from '../anchors/anchor-state';
import { AnchorBar, anchorLook, useAnchorCard } from '../anchors/anchor-ui';

const textOf = (value: unknown) => (typeof value === 'string' ? value : '');

/** The last segment of the path, without a query or a hash. */
export const fileNameOf = (url: string) =>
  url.split(/[?#]/)[0].split('/').filter(Boolean).at(-1) ?? '';

const Thumbnail = ({ url }: { url: string }) => {
  const { PicturePreview } = useEditorContext();
  if (url === '') {
    return (
      <span data-slot='image-missing' className='contents'>
        <Icon glyph='image-missing' size={16} weight={1.5} />
      </span>
    );
  }
  if (!isImage(url)) return <Icon glyph='doc' size={16} />;
  if (PicturePreview) return <PicturePreview url={url} />;
  return <img src={url} alt='' className='size-full object-cover' />;
};

/** A picture as a card with its image, caption and file name. */
export const PictureElement = ({
  attributes,
  children,
  element,
}: PlateElementProps) => {
  const editor = useEditorRef();
  const anchor = useAnchorCard(element, true);
  const data = anchorDataOf(editor, anchorKeyOf(element));
  const url = textOf(data?.url);
  const caption = textOf(data?.caption);
  const fileName = fileNameOf(url);
  const shownName = fileName || 'No image';

  return (
    <span {...attributes} className='block'>
      {children}
      <span contentEditable={false} className='relative my-2 block select-none'>
        <button
          {...anchor.cardProps}
          aria-label={`Picture, ${shownName}`}
          data-slot='rich-text-picture'
          className={cn(
            'relative box-border flex w-full min-w-0 items-center gap-2.5 rounded-sm border p-1 text-left font-sans text-foreground',
            anchorLook({
              readOnly: anchor.readOnly,
              selected: anchor.selected,
              invalid: false,
            })
          )}
        >
          <span className='flex h-10 w-16 flex-none items-center justify-center overflow-hidden rounded-xs border border-input bg-muted text-muted-foreground'>
            <Thumbnail url={url} />
          </span>
          <span className='flex min-w-0 flex-1 flex-col'>
            <span className='truncate text-base leading-control font-medium'>
              {caption || shownName}
            </span>
            {caption ? (
              <span className='truncate text-xs text-muted-foreground'>
                {shownName}
              </span>
            ) : null}
          </span>
          <span className='flex h-6 w-7 flex-none items-center justify-center text-muted-foreground'>
            {anchor.open ? <Icon glyph='chevron-right' size={16} /> : null}
          </span>
        </button>
        {anchor.showBar ? (
          <AnchorBar
            card={anchor.card}
            label={caption || shownName}
            name='Picture'
            onEdit={anchor.open}
            onRemove={anchor.remove}
          />
        ) : null}
      </span>
    </span>
  );
};
