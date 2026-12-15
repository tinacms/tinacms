import { isRecord } from '../utils/is-record';

const KEY = 'tinacms:branch-save';

let writtenByThisPage = false;

/** The one save request that is on its way, kept in this tab so a reload can tell it was cut off. */
export interface SaveMarker {
  readonly name: string;
  readonly collection: string;
  readonly path: string;
  readonly startedAt: number;
}

const isMarker = (value: unknown): value is SaveMarker =>
  isRecord(value) &&
  typeof value.name === 'string' &&
  value.name !== '' &&
  typeof value.collection === 'string' &&
  typeof value.path === 'string' &&
  typeof value.startedAt === 'number';

// Storage can throw (disabled, full, blocked). A save never depends on the marker.
export function writeSaveMarker(marker: SaveMarker): void {
  writtenByThisPage = true;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(marker));
  } catch {}
}

export function clearSaveMarker(): void {
  writtenByThisPage = false;
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}

/** The marker an earlier page load left, or undefined when there is none or it is malformed (which also clears it). */
export function readLeftSaveMarker(): SaveMarker | undefined {
  if (writtenByThisPage) return undefined;
  let marker: unknown;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw === null) return undefined;
    marker = JSON.parse(raw);
  } catch {
    clearSaveMarker();
    return undefined;
  }
  if (isMarker(marker)) return marker;
  clearSaveMarker();
  return undefined;
}
