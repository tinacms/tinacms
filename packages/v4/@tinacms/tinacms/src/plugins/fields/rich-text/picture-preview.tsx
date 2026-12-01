import { Icon } from '@tinacms/ui/components/icon';
import { useState } from 'react';
import { useOptionalMediaSlice } from '../../../editor/hooks';
import { isMediaPath } from '../image/image-field.schema';
import { useImagePreview } from '../image/image-preview';

/**
 * A picture's image in the rich text. A media path gets the image field's
 * loading and missing looks. Any other URL, or a picture without a media
 * capability, is unknown: it never shows as missing.
 */
export function PicturePreview({ url }: { url: string }) {
  const media = useOptionalMediaSlice();
  if (url !== '' && !isMediaPath(url)) return <PlainPicture url={url} />;
  if (!media) return null;
  return <ResolvedPicture url={url} resolveUrl={media.resolveUrl} />;
}

function PlainPicture({ url }: { url: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (failedUrl === url) return null;
  return (
    <img
      src={url}
      alt=''
      draggable={false}
      className='size-full object-cover'
      onError={() => setFailedUrl(url)}
    />
  );
}

function ResolvedPicture({
  url,
  resolveUrl,
}: {
  url: string;
  resolveUrl: Parameters<typeof useImagePreview>[1];
}) {
  const preview = useImagePreview(url === '' ? null : url, resolveUrl);
  if (url === '' || preview.missing) {
    return (
      <span
        data-slot='picture-missing'
        className='flex size-full items-center justify-center text-muted-foreground'
      >
        <Icon glyph='image-missing' size={20} />
      </span>
    );
  }
  if (preview.failed) return null;
  return (
    <>
      {preview.loaded ? null : (
        <span
          data-slot='picture-loading'
          className='flex size-full items-center justify-center text-muted-foreground'
        >
          <Icon glyph='spinner' size={20} />
        </span>
      )}
      <img
        src={preview.src ?? undefined}
        alt=''
        draggable={false}
        hidden={!preview.loaded}
        className='size-full object-cover'
        onLoad={preview.onLoad}
        onError={preview.onError}
      />
    </>
  );
}
