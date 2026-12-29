import { MEDIA_MIME_TYPES } from '@tinacms/schema-tools';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Media } from '@toolkit/core/media';
import { CMSContext } from '@toolkit/react-core/use-cms';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ImageField } from './image-field-plugin';

const media = (filename: string): Media => ({
  type: 'file',
  id: filename,
  filename,
  directory: '',
  src: `/uploads/${filename}`,
});

const renderField = (
  accept?: string | string[],
  store: { parse?: (item: Media) => string } = {}
) => {
  const onChange = vi.fn();
  const open = vi.fn();
  const error = vi.fn();
  const cms = {
    media: { open, accept: '*', store },
    alerts: { error },
    events: { subscribe: () => () => {}, dispatch: vi.fn() },
  };

  render(
    <CMSContext.Provider value={{ cms, dispatch: vi.fn(), state: {} } as any}>
      <ImageField
        // @ts-expect-error - a field literal is enough for this path
        field={{ name: 'brochure', label: 'Brochure', accept }}
        input={{ name: 'brochure', value: '', onChange } as any}
        meta={{} as any}
        form={{ getState: () => ({ values: {} }) } as any}
        tinaForm={{ id: 'page' } as any}
      />
    </CMSContext.Provider>
  );

  fireEvent.click(screen.getByText(/Drag 'n' drop a file here/));
  const onSelect = open.mock.calls[0][0].onSelect as (m: Media) => void;
  return { onSelect, onChange, error };
};

describe('image field accept guard', () => {
  it('writes a selection that matches the field', async () => {
    const { onSelect, onChange, error } = renderField('pdf');

    await onSelect(media('brochure.pdf'));

    expect(onChange).toHaveBeenCalledWith('/uploads/brochure.pdf');
    expect(error).not.toHaveBeenCalled();
  });

  it('refuses a selection outside the field, leaving the value alone', async () => {
    const { onSelect, onChange, error } = renderField('pdf');

    await onSelect(media('notes.txt'));

    expect(onChange).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('notes.txt'));
  });

  it('takes either spelling of jpeg', async () => {
    const { onSelect, onChange } = renderField('jpeg');

    await onSelect(media('photo.jpg'));

    expect(onChange).toHaveBeenCalledWith('/uploads/photo.jpg');
  });

  it('writes anything when the field declares no accept', async () => {
    const { onSelect, onChange } = renderField();

    await onSelect(media('anything.zip'));

    expect(onChange).toHaveBeenCalledWith('/uploads/anything.zip');
  });

  it('reads the extension through a transformed asset URL', async () => {
    const { onSelect, onChange } = renderField('pdf');

    await onSelect({ ...media('brochure.pdf?v=2'), src: '/uploads/b.pdf' });

    expect(onChange).toHaveBeenCalledWith('/uploads/b.pdf');
  });

  // Cloudinary's public id drops the extension, so a
  // filename-only check would refuse every file that store returns.
  it('falls back to src when the filename carries no extension', async () => {
    const { onSelect, onChange, error } = renderField('png');

    await onSelect({
      ...media('logo'),
      src: 'https://res.cloudinary.com/demo/image/upload/v1/logo.png',
    });

    expect(error).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith(
      'https://res.cloudinary.com/demo/image/upload/v1/logo.png'
    );
  });

  // A numbered Cloudinary id can keep an inner dot, as `photo.jpg-1` does.
  it('falls back to src when the dot in the filename starts no file type', async () => {
    const { onSelect, onChange, error } = renderField('jpg');
    const src =
      'https://res.cloudinary.com/demo/image/upload/v1/photo.jpg-1.jpg';

    await onSelect({ ...media('photo.jpg-1'), src });

    expect(error).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith(src);
  });

  // Cloudinary saves `photo.jpg.png` as `photo.jpg`: the address is the file.
  it.each([
    ['png', 'photo.jpg', 'photo.jpg.png'],
    ['jpg', 'invoice.pdf', 'invoice.pdf.jpg'],
  ])(
    'takes a %s whose name ends in another file type',
    async (accept, filename, file) => {
      const { onSelect, onChange, error } = renderField(accept);
      const src = `https://res.cloudinary.com/demo/image/upload/v1/${file}`;

      await onSelect({ ...media(filename), src });

      expect(error).not.toHaveBeenCalled();
      expect(onChange).toHaveBeenCalledWith(src);
    }
  );

  it.each([
    ['png', 'intro.png', 'intro.png.mp4'],
    ['jpg', 'photo.jpg', 'photo.jpg.png'],
  ])(
    'refuses another file under a name ending in %s',
    async (accept, filename, file) => {
      const { onSelect, onChange, error } = renderField(accept);

      await onSelect({
        ...media(filename),
        src: `https://res.cloudinary.com/demo/image/upload/v1/${file}`,
      });

      expect(onChange).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith(expect.stringContaining(filename));
    }
  );

  it('still refuses an extension-less filename whose src does not match', async () => {
    const { onSelect, onChange, error } = renderField('png');

    await onSelect({
      ...media('clip'),
      src: 'https://res.cloudinary.com/demo/video/upload/v1/clip.mp4',
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
  });

  const cloudinary = 'https://res.cloudinary.com/demo/image/upload/v1/';

  // `name` at `address` counts as `type`.
  it.each([
    ['photo.png', 'photo.png.tiff', 'tiff'],
    ['photo.png', 'photo.png.heic', 'heic'],
    ['photo.png', 'photo.png.avi', 'avi'],
    ['photo.png', 'photo.png.jpg', 'jpg'],
    ['photo.png', 'photo.png.png', 'png'],
    ['intro.png', 'intro.png.avi', 'avi'],
    ['intro.png', 'intro.png.m4v', 'm4v'],
    ['intro.png', 'intro.png.mp4', 'mp4'],
    ['doc.png', 'doc.png.heic', 'heic'],
    ['clip.jpg', 'clip.jpg.avi', 'avi'],
    ['photo.jpg', 'photo.jpg.png', 'png'],
    ['invoice.pdf', 'invoice.pdf.jpg', 'jpg'],
    ['photo.png-1', 'photo.png-1.webp', 'webp'],
    ['photo.jpg-1', 'photo.jpg-1.jpg', 'jpg'],
    ['photo.v2', 'photo.v2.jpg', 'jpg'],
    ['pic.v2', 'pic.v2.jpg', 'jpg'],
    ['my photo.v2', 'my%20photo.v2.jpg', 'jpg'],
    ['ä.v2', '%C3%A4.v2.jpg', 'jpg'],
    ['logo', 'logo.png', 'png'],
    ['plain', 'plain.jpg', 'jpg'],
    ['shot', 'shot.PNG', 'png'],
    ['photo', 'photo.tiff', 'tiff'],
    ['x.png', 'x.png', 'png'],
    ['data.png.json', 'data.png.json', 'json'],
    ['a-1.csv', 'a-1.csv', 'csv'],
    ['README', 'README', ''],
    ['a.pdf', '/p/a.png', 'pdf'],
    ['clip.mp4', '/p/clip.jpg', 'mp4'],
    ['photo.png', 'https://cdn.example/photo.png/w_100.webp', 'png'],
    ['logo.png', '/assets/123', 'png'],
    ['photo.png', '/file.php', 'png'],
    ['b.pdf', '/uploads/b.pdf', 'pdf'],
    ['b', '/uploads/b.pdf', 'pdf'],
    ['hero', 'https://cdn.example/hero.png?fit=crop', 'png'],
  ])('counts %s at %s as %s', async (name, address, type) => {
    const src = /^(\/|https:)/.test(address) ? address : cloudinary + address;
    const item = { ...media(name), src };

    // A type a field can't name is one its neighbours must refuse.
    if (type in MEDIA_MIME_TYPES) {
      const taking = renderField(type);
      await taking.onSelect(item);
      expect(taking.onChange).toHaveBeenCalledWith(src);
      cleanup();
    }
    const other = renderField(type === 'png' ? 'pdf' : 'png');
    await other.onSelect(item);
    expect(other.onChange).not.toHaveBeenCalled();
    expect(other.error).toHaveBeenCalledWith(
      expect.stringContaining('is not an accepted file type')
    );
  });

  it('judges a custom store by the saved name, not its preview', async () => {
    const store = { parse: () => '/uploads/report.pdf' };
    const item = { ...media('report.pdf'), src: '/preview/report.jpg' };

    const pdf = renderField('pdf', store);
    await pdf.onSelect(item);
    expect(pdf.onChange).toHaveBeenCalledWith('/uploads/report.pdf');
    cleanup();

    const jpg = renderField('jpg', store);
    await jpg.onSelect(item);
    expect(jpg.onChange).not.toHaveBeenCalled();
  });

  it.each([undefined, 'png'])(
    'takes an item with a null src (accept: %s)',
    async (accept) => {
      const store = { parse: (item: Media) => `/by-id/${item.id}` };
      const { onSelect, onChange, error } = renderField(accept, store);

      await onSelect({ ...media('photo.png'), src: null });

      expect(onChange).toHaveBeenCalledWith('/by-id/photo.png');
      expect(error).not.toHaveBeenCalled();
    }
  );
});
