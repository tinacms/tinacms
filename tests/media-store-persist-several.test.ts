import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../packages/next-tinacms-azure/node_modules/tinacms', () => ({
  DEFAULT_MEDIA_UPLOAD_TYPES: 'image/png',
  sanitizeFilename: (name: string) => name.replace(/ /g, '-'),
}));
vi.mock('../packages/next-tinacms-dos/node_modules/tinacms', () => ({
  DEFAULT_MEDIA_UPLOAD_TYPES: 'image/png',
  sanitizeFilename: (name: string) => name.replace(/ /g, '-'),
}));

import { AzureMediaStore } from '../packages/next-tinacms-azure/src/azure-media-store';
import { DOSMediaStore } from '../packages/next-tinacms-dos/src/dos-media-store';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const answer = (name: string) => {
  if (name === 'offline.png') throw new TypeError('Failed to fetch');
  if (name === 'silent.png') {
    return Response.json({}, { status: 500 });
  }
  if (name.startsWith('taken')) {
    return Response.json(
      { message: `File already exists: '${name}'` },
      { status: 409 }
    );
  }
  return Response.json({ name, filename: name, url: `/${name}` });
};

const persist = async (
  store: AzureMediaStore | DOSMediaStore,
  names: string[]
) => {
  const sent: string[] = [];
  store.fetchFunction = async (_input, init) => {
    const name = (init?.body as FormData).get('filename') as string;
    sent.push(name);
    return answer(name);
  };
  const settled = store
    .persist(
      names.map((name) => ({ directory: '', file: new File(['x'], name) }))
    )
    .then(
      (value) => ({ value, error: undefined }),
      (error: Error) => ({ value: undefined, error })
    );
  await vi.runAllTimersAsync();
  return { ...(await settled), sent };
};

describe.each([
  ['AzureMediaStore', () => new AzureMediaStore()],
  ['DOSMediaStore', () => new DOSMediaStore()],
])('%s.persist with several files', (_name, create) => {
  it.each([
    ['first', ['taken.png', 'a.png', 'c.png']],
    ['middle', ['a.png', 'taken.png', 'c.png']],
    ['last', ['a.png', 'c.png', 'taken.png']],
  ])('tries every file when the %s is refused', async (_case, names) => {
    const { error, sent } = await persist(create(), names);
    expect(sent).toEqual(names);
    expect(error?.message).toBe("taken.png: File already exists: 'taken.png'");
  });

  it('names each failed file as it was given, one per line', async () => {
    const { error } = await persist(create(), [
      'taken one.png',
      'offline.png',
      'silent.png',
      'a.png',
    ]);
    expect(error?.message).toBe(
      "taken one.png: File already exists: 'taken-one.png'\noffline.png: Failed to fetch\nsilent.png"
    );
  });

  it('throws the error of a single file unchanged', async () => {
    const { error } = await persist(create(), ['offline.png']);
    expect(error).toBeInstanceOf(TypeError);
    expect(error?.message).toBe('Failed to fetch');
  });
});
