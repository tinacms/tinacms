import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../../../config';
import type { MediaProvider } from '../../../core/media/contract';
import { definePlugin } from '../../../core/plugin';
import { TinaProvider } from '../../../editor';
import { PicturePreview } from './picture-preview';

const resolveUrl = vi.fn((path: string) => `/uploads/${path}`);

const media: MediaProvider = {
  upload: async (file) => file.name,
  list: async () => ({ items: [] }),
  delete: async () => {},
  resolveUrl,
};

const mediaPlugin = definePlugin({
  name: 'test:media:stub',
  provides: ['media'],
  client: async () => ({ default: { slice: () => ({ ...media }) } }),
});

const renderPicture = (url: string, plugins = [mediaPlugin]) =>
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins,
        schema: { collections: [] },
      })}
    >
      <div data-testid='card'>
        <PicturePreview url={url} />
      </div>
    </TinaProvider>
  );

const mediaAnswers = (answer: number | 'offline') =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (answer === 'offline') throw new TypeError('Failed to fetch');
      return new Response(null, { status: answer });
    })
  );

const card = () => screen.getByTestId('card');
const slot = (name: string) => card().querySelector(`[data-slot="${name}"]`);

const neverLoads = async () => {
  vi.useFakeTimers();
  for (let attempt = 0; attempt < 4; attempt++) {
    const image = card().querySelector('img');
    if (image) fireEvent.error(image);
    await act(() => vi.runOnlyPendingTimersAsync());
  }
  vi.useRealTimers();
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resolveUrl.mockClear();
});

describe('a picture in rich text', () => {
  it('shows a media path as unknown when there is no Media', async () => {
    renderPicture('posts/a.jpg', []);
    await vi.waitFor(() => expect(slot('picture-unknown')).not.toBeNull());
    expect(card().querySelector('img')).toBeNull();
  });

  it.each(['/uploads/posts/a.jpg', 'https://cdn.example.com/a.png'])(
    'draws %s as written, without Media',
    async (url) => {
      renderPicture(url);
      const image = await vi.waitFor(() => {
        const found = card().querySelector('img');
        if (!found) throw new Error('no image yet');
        return found;
      });
      expect(image).toHaveAttribute('src', url);
      expect(resolveUrl).not.toHaveBeenCalled();
      fireEvent.error(image);
      expect(slot('picture-missing')).toBeNull();
      expect(card().querySelector('img')).toBeNull();
      expect(slot('picture-unknown')).not.toBeNull();
    }
  );

  it('shows a media path the server says is gone as missing', async () => {
    mediaAnswers(404);
    renderPicture('posts/gone.jpg');
    await vi.waitFor(() => expect(card().querySelector('img')).not.toBeNull());
    await neverLoads();
    expect(slot('picture-missing')).not.toBeNull();
  });

  it.each([
    ['Media cannot be reached', 'offline' as const],
    ['Media fails', 500],
  ])('keeps a media path that never loads plain when %s', async (_, answer) => {
    mediaAnswers(answer);
    renderPicture('posts/a.jpg');
    await vi.waitFor(() => expect(card().querySelector('img')).not.toBeNull());
    await neverLoads();
    expect(slot('picture-missing')).toBeNull();
    expect(slot('picture-loading')).toBeNull();
    expect(card().querySelector('img')).toBeNull();
    expect(slot('picture-unknown')).not.toBeNull();
  });
});
