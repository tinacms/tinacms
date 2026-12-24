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

/** macOS and Windows disks ignore letter case and Unicode form. */
export const filenameKey = (filename: string): string =>
  filename.normalize('NFC').toLowerCase();

/** The name a file is saved under: cleaned, and numbered when `taken` has it. */
export const freeFilename = (
  filename: string,
  taken: ReadonlySet<string>
): string => {
  const clean = cleanFilename(filename);
  const { base, ext } = splitFilename(clean);
  let name = clean;
  for (let n = 1; taken.has(filenameKey(name)); n++) {
    const suffix = `-${n}`;
    name = `${cutBase(base, MAX_BASENAME_LENGTH - suffix.length)}${suffix}${ext}`;
  }
  return name;
};

export const lastSegment = (path: string): string =>
  path.split('/').filter(Boolean).pop() ?? '';

export const listNewNames = (
  renamed: readonly { from: string; to: string }[]
): string => renamed.map(({ from, to }) => `"${from}" as "${to}"`).join(', ');

/**
 * What to tell the editor when the store saved any dropped file under a name
 * other than its own.
 */
export const newNamesMessage = (
  files: readonly File[],
  saved: readonly { filename: string }[]
): { text: string; count: number } | undefined => {
  const isSavedAs = (file: File, filename: string): boolean => {
    const sent = cleanFilename(file.name);
    const name = lastSegment(filename).normalize('NFC');
    // Cloudinary reports a name without its extension.
    return name === sent || name === splitFilename(sent).base;
  };
  // With fewer items than files, pairing them by position would be a guess.
  const paired = files.length === saved.length;
  const renamed = saved.flatMap(({ filename }, i) => {
    const kept = paired
      ? isSavedAs(files[i], filename)
      : files.some((file) => isSavedAs(file, filename));
    if (kept) return [];
    return [{ from: paired ? files[i].name : '', to: lastSegment(filename) }];
  });
  const count = renamed.length;
  if (!count) return;
  let text: string;
  if (!paired) {
    const names = renamed.map(({ to }) => `"${to}"`).join(', ');
    text = `Some files were saved under new names: ${names}.`;
  } else if (count === 1) {
    const [{ from, to }] = renamed;
    text = `"${from}" was saved under a new name: "${to}".`;
  } else {
    text = `These files were saved under new names: ${listNewNames(renamed)}.`;
  }
  return { text, count };
};

/**
 * Shows {@link newNamesMessage} after an upload. Several names go in a dialog,
 * which scrolls and stays open.
 */
export const announceNewNames = (
  alerts: Pick<Alerts, 'info' | 'error'>,
  files: readonly File[],
  saved: readonly { filename: string }[]
): void => {
  const message = newNamesMessage(files, saved);
  if (!message) return;
  if (message.count === 1) {
    alerts.info(message.text, 10000);
  } else {
    alerts.error(message.text, { title: 'Saved under new names' });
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
