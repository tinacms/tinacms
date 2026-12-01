import { Icon } from '@tinacms/ui/components/icon';
import { ImageIcon } from 'lucide-react';
import { useState } from 'react';

/** The look of an image whose state is unknown: it did not load, and nothing says it is gone. */
export function UnknownImage({ slot }: { slot: string }) {
  return (
    <span
      data-slot={slot}
      className='flex size-full items-center justify-center text-muted-foreground'
    >
      <Icon glyph={ImageIcon} size={20} />
    </span>
  );
}

/**
 * An image drawn from a URL outside Media, as written. It never shows as
 * missing: when it does not load, it shows as unknown.
 */
export function PlainImage({
  url,
  alt,
  unknownSlot,
}: {
  url: string;
  alt: string;
  unknownSlot: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (failedUrl === url) return <UnknownImage slot={unknownSlot} />;
  return (
    <img
      src={url}
      alt={alt}
      draggable={false}
      className='size-full object-cover'
      onError={() => setFailedUrl(url)}
    />
  );
}
