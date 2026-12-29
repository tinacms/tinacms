import {
  MEDIA_MIME_TYPES,
  type MediaExtension,
  extensionOf,
} from '@tinacms/schema-tools';
import type { Accept } from 'react-dropzone';
import type { Alerts } from '../../alerts';

const supportedFileTypes = [
  'text/*',
  'application/pdf',
  'application/octet-stream',
  'application/json',
  'application/ld+json',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/postscript',
  'model/fbx',
  'model/gltf+json',
  'model/ply',
  'model/u3d+mesh',
  'model/vnd.usdz+zip',
  'application/x-indesign',
  'application/vnd.apple.mpegurl',
  'application/dash+xml',
  'application/mxf',
  'image/*',
  'video/*',
];
export const DEFAULT_MEDIA_UPLOAD_TYPES = supportedFileTypes.join(',');

export const dropzoneAcceptFromString = (str: string) => {
  return Object.assign(
    {},
    ...(str || DEFAULT_MEDIA_UPLOAD_TYPES).split(',').map((x) => ({ [x]: [] }))
  );
};

/**
 * react-dropzone's `accept` shape for a field's resolved extensions, keyed by
 * MIME type with the extensions as values. Bare extension keys would be
 * dropped from the native file picker, which then offers every file and only
 * rejects the choice afterwards.
 *
 * Returns undefined for an empty list so callers fall through to the global
 * `media.accept`.
 */
export const dropzoneAcceptFromExtensions = (
  extensions: MediaExtension[]
): Accept | undefined => {
  if (!extensions.length) return undefined;

  const accept: Accept = {};
  for (const ext of extensions) {
    const mimeType = MEDIA_MIME_TYPES[ext];
    accept[mimeType] ??= [];
    accept[mimeType].push(`.${ext}`);
  }
  return accept;
};

/**
 * Which extensions get a thumbnail rather than a file icon. Deliberately not
 * `MEDIA_CATEGORIES.image`: that drives the `accept` filter and the two lists
 * differ — `tiff` previews, `ico` does not.
 */
const PREVIEWABLE_IMAGE_EXTENSIONS = new Set([
  'gif',
  'jpg',
  'jpeg',
  'tiff',
  'png',
  'svg',
  'webp',
  'avif',
]);

const PREVIEWABLE_VIDEO_EXTENSIONS = new Set([
  'mp4',
  'webm',
  'ogg',
  'm4v',
  'mov',
  'avi',
  'flv',
  'mkv',
]);

export const isImage = (filename: string): boolean =>
  PREVIEWABLE_IMAGE_EXTENSIONS.has(extensionOf(filename ?? ''));

export const isVideo = (filename: string): boolean =>
  PREVIEWABLE_VIDEO_EXTENSIONS.has(extensionOf(filename ?? ''));

export const absoluteImgURL = (str: string) => {
  if (str.startsWith('http')) return str;
  return `${window.location.origin}${str}`;
};

// Longest base name (excluding extension) we keep. Stays well under the
// common 255-byte filesystem limit and the 1024-char S3 key limit even after
// a directory prefix is prepended.
const MAX_BASENAME_LENGTH = 200;

// Stands in for a base name that sanitizes away to nothing.
const FALLBACK_NAME = 'file';

// Cutting by length can leave half an emoji, which `encodeURIComponent` rejects.
const cutBase = (base: string, limit: number): string =>
  base
    .slice(0, limit)
    .replace(/[\uD800-\uDBFF]$/, '')
    .replace(/[.\-]+$/, '') || FALLBACK_NAME;

/**
 * Splits a filename into its base and extension using the same final-dot rule
 * as {@link sanitizeFilename}, so both agree on what the extension is.
 */
export const splitFilename = (
  filename: string
): { base: string; ext: string } => {
  const lastDot = filename.lastIndexOf('.');
  const hasExt = lastDot > 0 && lastDot < filename.length - 1;
  return {
    base: hasExt ? filename.slice(0, lastDot) : filename,
    ext: hasExt ? filename.slice(lastDot) : '',
  };
};

/**
 * Normalizes filenames to NFC and replaces characters that are unsafe for
 * URLs or common filesystems with a hyphen, while preserving the extension.
 *
 * Example: `image-a\u0308.jpg` becomes `image-ä.jpg`,
 * so URLs use `%C3%A4` instead of the decomposed `%CC%88` sequence.
 */
export const sanitizeFilename = (filename: string): string => {
  if (!filename) return FALLBACK_NAME;

  const normalized = filename.normalize('NFC');
  const justName = normalized.split(/[\\/]/).pop() || '';
  const { base: rawBase, ext: rawExt } = splitFilename(justName);

  const clean = (input: string) =>
    input
      .replace(/\s+/g, '-')
      // strip control characters
      .replace(/[\x00-\x1F\x7F]/g, '')
      // replace characters that break URLs (#, %, &) or are reserved on
      // common filesystems (< > : " | ? *) with a hyphen
      .replace(/[<>:"|?*#%&]/g, '-')
      // collapse the separator runs the steps above can introduce
      .replace(/-+/g, '-');

  let base = clean(rawBase).replace(/^[.\-]+|[.\-]+$/g, '');
  const ext = clean(rawExt);

  if (!base) base = FALLBACK_NAME;

  if (base.length > MAX_BASENAME_LENGTH) {
    base = cutBase(base, MAX_BASENAME_LENGTH);
  }

  return `${base}${ext}`;
};

// Some names change again when cleaned twice, and stores clean them again.
export const cleanFilename = (filename: string): string => {
  const clean = sanitizeFilename(filename);
  return clean === filename ? clean : cleanFilename(clean);
};

/**
 * macOS and Windows disks ignore letter case and Unicode form. Lower case goes
 * first, or `ẞ` and `ß` would differ.
 */
export const filenameKey = (filename: string): string =>
  filename.normalize('NFC').toLowerCase().toUpperCase();

/**
 * The name a file is saved under: cleaned, and numbered when `taken` has it. A
 * number never lands on a name in `inDrop`, the keys of the other files sent.
 */
export const freeFilename = (
  filename: string,
  taken: ReadonlySet<string>,
  inDrop: ReadonlySet<string> = new Set()
): string => {
  const clean = cleanFilename(filename);
  const { base, ext } = splitFilename(clean);
  let name = clean;
  if (!taken.has(filenameKey(name))) return name;
  for (let n = 1; ; n++) {
    const suffix = `-${n}`;
    name = `${cutBase(base, MAX_BASENAME_LENGTH - suffix.length)}${suffix}${ext}`;
    const key = filenameKey(name);
    if (!taken.has(key) && !inDrop.has(key)) return name;
  }
};

export const lastSegment = (path: string): string =>
  path.split('/').filter(Boolean).pop() ?? '';

const chosenNames = new WeakMap<File, readonly string[]>();

/**
 * Keeps the names the folder check chose for a dropped file, one for each time
 * it was in the drop, for the message.
 */
export const recordChosenNames = (
  file: File,
  names: readonly string[]
): void => {
  chosenNames.set(file, names);
};

type SentName = { base: string; ext: string };

// An answer as it is, without the extension sent, and each without a number.
const stems = (answer: string, ext: string): string[] => {
  const short =
    ext && answer.endsWith(ext) ? answer.slice(0, -ext.length) : answer;
  return [answer, short].flatMap((stem) => [stem, stem.replace(/-\d+$/, '')]);
};

const fits = ({ base, ext }: SentName, answer: string): boolean =>
  stems(answer, ext).includes(base);

// Stores change punctuation in their own ways.
const plain = (name: string): string =>
  name.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

/**
 * Whether the answers are in the order of the files: one for each, and each one
 * fits the file at its place. A changed punctuation counts too, unless the
 * answer reads as another file whose own place holds something else, which shows
 * a store that reorders.
 */
const answeredInOrder = (
  parts: readonly SentName[],
  returned: readonly string[]
): boolean => {
  const misplaced = (answer: string) =>
    parts.some((part, i) => fits(part, answer) && !fits(part, returned[i]));
  return (
    returned.length === parts.length &&
    returned.every(
      (answer, i) =>
        fits(parts[i], answer) ||
        (!misplaced(answer) &&
          stems(answer, parts[i].ext).some(
            (stem) => plain(stem) === plain(parts[i].base)
          ))
    )
  );
};

/**
 * The names the store gave that no file went in under, and the numbers the
 * folder check chose. A store may leave out the extension. Answers in the order
 * of the files are read by position. Otherwise each saved name stands for one
 * file at most: files that kept their name claim theirs first, so an unchanged
 * one is never taken for a number that reads the same, and each tries the answer
 * at its own place first, then any.
 */
const newNames = (
  files: readonly File[],
  returned: readonly string[]
): string[] => {
  const seen = new Map<File, number>();
  const sent = files.map((file) => {
    const nth = seen.get(file) ?? 0;
    seen.set(file, nth + 1);
    const clean = cleanFilename(file.name);
    const name = chosenNames.get(file)?.[nth] ?? clean;
    const parts = splitFilename(name);
    return { ...parts, forms: [name, parts.base], numbered: name !== clean };
  });

  const inOrder = answeredInOrder(sent, returned);
  const owners = new Map<number, number>();
  const claim = (file: number, tried: Set<number>): boolean =>
    [file, ...returned.keys()].some((answer) => {
      if (tried.has(answer)) return false;
      if (!sent[file].forms.includes(returned[answer])) return false;
      tried.add(answer);
      const owner = owners.get(answer);
      if (owner !== undefined && !claim(owner, tried)) return false;
      owners.set(answer, file);
      return true;
    });
  if (inOrder) {
    returned.forEach((_, i) => owners.set(i, i));
  } else {
    for (const numbered of [false, true]) {
      sent.forEach((file, index) => {
        if (file.numbered === numbered) claim(index, new Set());
      });
    }
  }

  const names = returned.filter((answer, i) => {
    const owner = owners.get(i);
    if (owner === undefined || sent[owner].numbered) return true;
    return inOrder && !sent[owner].forms.includes(answer);
  });
  return [...new Set(names)];
};

/**
 * After an upload, tells the editor any name the store saved that no dropped
 * file had. Several names go in a dialog, which scrolls and stays open.
 */
export const announceNewNames = (
  alerts: Pick<Alerts, 'info' | 'error'>,
  files: readonly File[],
  saved: readonly { filename: string }[]
): void => {
  const names = newNames(
    files,
    saved.map(({ filename }) => lastSegment(filename).normalize('NFC'))
  );
  if (!names.length) return;

  const quoted = names.map((name) => `"${name}"`).join(', ');
  // Only a single file can be paired with its new name for certain.
  const text =
    files.length === 1
      ? `"${files[0].name}" was saved under a new name: ${quoted}.`
      : `Saved under a new name: ${quoted}.`;
  if (names.length === 1) {
    alerts.info(text, 10000);
  } else {
    alerts.error(text, { title: 'Saved under new names' });
  }
};

/**
 * Validation and preview for the rename modal, given what the editor has typed
 * and the file's current name.
 *
 * The base is sanitized on its own and the extension re-attached afterwards, so
 * a base containing slashes or dots can never rewrite or drop the extension.
 */
export const previewRename = (input: string, currentFilename: string) => {
  const base = input.trim();
  const extension = splitFilename(currentFilename).ext;
  const sanitizedBase = sanitizeFilename(base);
  const sanitized = `${sanitizedBase}${extension}`;

  const isEmpty = base.length === 0;
  // Nothing usable survived, so sanitizeFilename fell back to its placeholder
  // rather than producing something derived from the input.
  const isStripped =
    !isEmpty && sanitizedBase === FALLBACK_NAME && base !== FALLBACK_NAME;
  const usable = !isEmpty && !isStripped;

  return {
    sanitized,
    extension,
    valid: usable && sanitized !== currentFilename,
    preview: usable && sanitized !== `${base}${extension}` ? sanitized : null,
    hint: isEmpty
      ? 'Enter a file name.'
      : isStripped
        ? "That name isn't valid. Try using letters, numbers or hyphens."
        : null,
  };
};
