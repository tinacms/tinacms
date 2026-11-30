import { Icon } from '@tinacms/ui/components/icon';
import { useOptionalMediaSlice } from '../../../editor/hooks';
import { useImagePreview } from '../image/image-preview';

/**
 * A picture's image in the rich text, with the image field's loading and
 * missing looks. Without a media capability the picture is unknown, not
 * missing, so it draws nothing and the card stays plain.
 */
export function PicturePreview({ url }: { url: string }) {
  const media = useOptionalMediaSlice();
  if (!media) return null;
  return <ResolvedPicture url={url} resolveUrl={media.resolveUrl} />;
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
