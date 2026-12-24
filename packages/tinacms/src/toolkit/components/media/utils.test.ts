import { describe, expect, it } from 'vitest';
import {
  dropzoneAcceptFromExtensions,
  isImage,
  isVideo,
  previewRename,
  sanitizeFilename,
  splitFilename,
  filenameKey,
  freeFilename,
  announceNewNames,
} from './utils';

describe('isImage / isVideo', () => {
  it('matches by extension, case-insensitively', () => {
    expect(isImage('photo.PNG')).toBe(true);
    expect(isImage('scan.tiff')).toBe(true);
    expect(isVideo('clip.MP4')).toBe(true);
  });

  it('ignores a query string, as TinaCloud appends one', () => {
    expect(isImage('hero.png?fit=crop&max-w=400')).toBe(true);
    expect(isVideo('clip.mov?v=2')).toBe(true);
  });

  it('only considers the final extension', () => {
    expect(isImage('photo.png.txt')).toBe(false);
    expect(isVideo('clip.mp4.bak')).toBe(false);
  });

  it('rejects non-media and degenerate names', () => {
    expect(isImage('notes.pdf')).toBe(false);
    expect(isImage('README')).toBe(false);
    expect(isImage('.gitignore')).toBe(false);
    expect(isImage(undefined as unknown as string)).toBe(false);
  });

  it('keeps ico out of previews and tiff in', () => {
    expect(isImage('favicon.ico')).toBe(false);
    expect(isImage('scan.tiff')).toBe(true);
  });

  // The previous regex only tolerated a query string, so a fragment made an
  // image read as a plain file. Previewing it is the better answer.
  it('tolerates a fragment as well as a query string', () => {
    expect(isImage('hero.png#full')).toBe(true);
  });
});

describe('dropzoneAcceptFromExtensions', () => {
  it('returns undefined for an empty list so callers fall through', () => {
    expect(dropzoneAcceptFromExtensions([])).toBeUndefined();
  });

  it('keys by MIME type, not by bare extension', () => {
    // A bare `.pdf` key is dropped from the native file picker, which then
    // offers every file and only rejects the choice afterwards.
    expect(dropzoneAcceptFromExtensions(['pdf'])).toEqual({
      'application/pdf': ['.pdf'],
    });
  });

  it('groups extensions that share a MIME type', () => {
    expect(dropzoneAcceptFromExtensions(['jpg', 'jpeg'])).toEqual({
      'image/jpeg': ['.jpg', '.jpeg'],
    });
  });

  it('keeps distinct MIME types separate', () => {
    expect(dropzoneAcceptFromExtensions(['png', 'svg'])).toEqual({
      'image/png': ['.png'],
      'image/svg+xml': ['.svg'],
    });
  });
});

describe('sanitizeFilename', () => {
  it('returns simple ASCII names unchanged', () => {
    expect(sanitizeFilename('photo.jpg')).toBe('photo.jpg');
    expect(sanitizeFilename('My-File_01.PNG')).toBe('My-File_01.PNG');
  });

  it('NFC-normalizes decomposed Unicode', () => {
    const decomposed = 'image-a\u0308.jpg';
    const result = sanitizeFilename(decomposed);
    expect(result).toBe('image-ä.jpg');
    expect(result.normalize('NFC')).toBe(result);
    expect(result).not.toContain('\u0308');
  });

  it('strips directory components, keeping only the filename', () => {
    expect(sanitizeFilename('a/b/c.txt')).toBe('c.txt');
    expect(sanitizeFilename('a\\b\\c.txt')).toBe('c.txt');
  });

  it('removes control characters', () => {
    expect(sanitizeFilename('he\u0000llo\u0007.txt')).toBe('hello.txt');
  });

  it('replaces Windows-reserved characters with hyphens', () => {
    expect(sanitizeFilename('a<b>c:d"e|f?g*.txt')).toBe('a-b-c-d-e-f-g.txt');
  });

  it('collapses whitespace runs into a single hyphen', () => {
    expect(sanitizeFilename('hello   world\tagain.txt')).toBe(
      'hello-world-again.txt'
    );
  });

  it('trims leading and trailing dots/hyphens/whitespace from the base', () => {
    expect(sanitizeFilename('   ...weird---.jpg')).toBe('weird.jpg');
  });

  it('keeps the final extension after the last dot', () => {
    expect(sanitizeFilename('archive.tar.gz')).toBe('archive.tar.gz');
  });

  it('falls back to "file" when the base would otherwise be empty', () => {
    expect(sanitizeFilename('....jpg')).toBe('file.jpg');
    expect(sanitizeFilename('')).toBe('file');
  });

  it('handles names without an extension', () => {
    expect(sanitizeFilename('README')).toBe('README');
    expect(sanitizeFilename('  hello world  ')).toBe('hello-world');
  });

  it('NFC-normalizes a decomposed name from a macOS-style upload', () => {
    // macOS exposes filenames in NFD form (e.g. "a" + combining diaeresis).
    const decomposed = 'Aufforstungsfläche.jpg'.normalize('NFD');
    const result = sanitizeFilename(decomposed);
    expect(result).toBe('Aufforstungsfläche.jpg'.normalize('NFC'));
    expect(result.normalize('NFC')).toBe(result);
  });

  it('replaces URL-breaking characters with hyphens', () => {
    expect(sanitizeFilename('a#b%c&d.jpg')).toBe('a-b-c-d.jpg');
  });

  it('collapses runs of generated separators into one hyphen', () => {
    expect(sanitizeFilename('a<>b.jpg')).toBe('a-b.jpg');
  });

  it('caps the base length while preserving the extension', () => {
    const result = sanitizeFilename(`${'a'.repeat(500)}.jpg`);
    expect(result.endsWith('.jpg')).toBe(true);
    expect(result.length).toBeLessThanOrEqual(204);
  });
});

describe('splitFilename', () => {
  it('splits on the final dot', () => {
    expect(splitFilename('a.b.jpg')).toEqual({ base: 'a.b', ext: '.jpg' });
  });

  it('treats a leading dot as part of the base, not an extension', () => {
    expect(splitFilename('.gitignore')).toEqual({
      base: '.gitignore',
      ext: '',
    });
  });

  it('returns an empty extension for a trailing dot', () => {
    expect(splitFilename('photo.')).toEqual({ base: 'photo.', ext: '' });
  });

  it('agrees with sanitizeFilename about what the extension is', () => {
    for (const name of ['a.b.jpg', '.gitignore', 'photo.', 'plain']) {
      const { ext } = splitFilename(name);
      expect(sanitizeFilename(name).endsWith(ext)).toBe(true);
    }
  });
});

describe('previewRename', () => {
  it('keeps the extension when the base contains dots', () => {
    const { sanitized } = previewRename('report.v2', 'report.pdf');
    expect(sanitized).toBe('report.v2.pdf');
  });

  it('never lets the base rewrite or drop the extension', () => {
    expect(previewRename('a/b/c.png', 'photo.jpg').sanitized).toBe('c.png.jpg');
    expect(previewRename('///', 'photo.jpg').sanitized).toBe('file.jpg');
  });

  it('produces a name that sanitizeFilename leaves alone', () => {
    for (const [input, current] of [
      ['my photo', 'a.jpg'],
      ['réport', 'a.PDF'],
      ['a#b&c', 'a.jpg'],
    ]) {
      const { sanitized } = previewRename(input, current);
      expect(sanitizeFilename(sanitized)).toBe(sanitized);
    }
  });

  it('trims surrounding whitespace before validating', () => {
    const { sanitized, valid } = previewRename('  renamed  ', 'photo.jpg');
    expect(sanitized).toBe('renamed.jpg');
    expect(valid).toBe(true);
  });

  it('is invalid and hints when the input is empty', () => {
    const { valid, hint, preview } = previewRename('   ', 'photo.jpg');
    expect(valid).toBe(false);
    expect(hint).toBe('Enter a file name.');
    expect(preview).toBeNull();
  });

  it('is invalid and hints when the input sanitizes away entirely', () => {
    const { valid, hint } = previewRename('///', 'photo.jpg');
    expect(valid).toBe(false);
    expect(hint).toMatch(/isn't valid/);
  });

  it('still allows the literal fallback name to be typed', () => {
    const { valid, hint } = previewRename('file', 'photo.jpg');
    expect(valid).toBe(true);
    expect(hint).toBeNull();
  });

  it('is invalid when the result matches the current name', () => {
    const { valid, hint } = previewRename('photo', 'photo.jpg');
    expect(valid).toBe(false);
    expect(hint).toBeNull();
  });

  it('only previews when the result differs from what was typed', () => {
    expect(previewRename('renamed', 'photo.jpg').preview).toBeNull();
    expect(previewRename('my photo', 'photo.jpg').preview).toBe('my-photo.jpg');
  });
});

describe('freeFilename', () => {
  const long = 'x'.repeat(200);

  it.each([
    [`${long}.jpg`, `${'x'.repeat(198)}-1.jpg`],
    ['a.\u0001', 'a-1'],
    [`${'x'.repeat(199)}\ud83d\ude00.jpg`, `${'x'.repeat(198)}-1.jpg`],
    [`${'x'.repeat(197)}\ud83d\ude00x.jpg`, `${'x'.repeat(197)}-1.jpg`],
  ])('keeps the number through another cleaning of %j', (name, numbered) => {
    const taken = new Set([filenameKey(freeFilename(name, new Set()))]);

    const free = freeFilename(name, taken);

    expect(free).toBe(numbered);
    expect(sanitizeFilename(free)).toBe(free);
    expect(() => encodeURIComponent(free)).not.toThrow();
  });

  it('never leaves half an emoji at the cut', () => {
    const name = `${'x'.repeat(199)}\ud83d\ude00.jpg`;

    expect(freeFilename(name, new Set())).toBe(`${'x'.repeat(199)}.jpg`);
  });
});

describe('announceNewNames', () => {
  const announce = (dropped: string[], saved: string[]) => {
    const alerts = { info: vi.fn(), error: vi.fn() };
    announceNewNames(
      alerts,
      dropped.map((name) => new File(['x'], name)),
      saved.map((filename) => ({ filename }))
    );
    return [...alerts.info.mock.calls, ...alerts.error.mock.calls];
  };
  const dialog = { title: 'Saved under new names' };

  it.each([
    [['My Photo.jpg'], ['My-Photo.jpg']],
    [['photo.jpg'], ['photo']],
    [['a.\u0001'], ['a']],
    [['a\u0308.jpg'], ['dir/\u00e4.jpg']],
    [['a.jpg'], []],
    [
      ['a.jpg', 'b.jpg'],
      ['b.jpg', 'a.jpg'],
    ],
  ])('is silent for %j saved as %j', (dropped, saved) => {
    expect(announce(dropped, saved)).toEqual([]);
  });

  it('gives both names for one file', () => {
    expect(announce(['a.jpg'], ['a-1.jpg'])).toEqual([
      ['"a.jpg" was saved under a new name: "a-1.jpg".', 10000],
    ]);
  });

  it.each([
    ['in order', ['a-1.jpg', 'c.jpg']],
    ['reordered', ['c.jpg', 'a-1.jpg']],
    ['short', ['a-1.jpg']],
  ])('names only the new name of a drop answered %s', (_, saved) => {
    expect(announce(['a.jpg', 'b.jpg', 'c.jpg'], saved)).toEqual([
      ['Saved under a new name: "a-1.jpg".', 10000],
    ]);
  });

  it.each([
    ['photo.jpg', 'photo-1.jpg'],
    ['report.pdf', 'report-1.pdf'],
  ])(
    'names the number given to %s beside a file with that name before its extension',
    (name, numbered) => {
      const other = `${numbered}.png`;
      const message = [[`Saved under a new name: "${numbered}".`, 10000]];

      expect(announce([name, other], [numbered, other])).toEqual(message);
      expect(announce([name, other], [other, numbered])).toEqual(message);
    }
  );

  it('is silent for names returned without their extensions', () => {
    expect(
      announce(['photo.jpg', 'photo.tar.gz'], ['photo.tar', 'photo'])
    ).toEqual([]);
  });

  it('lists several new names in a dialog', () => {
    expect(announce(['a.jpg', 'b.jpg'], ['b-1.jpg', 'a-1.jpg'])).toEqual([
      ['Saved under a new name: "b-1.jpg", "a-1.jpg".', dialog],
    ]);
  });
});
