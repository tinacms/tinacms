import { useState } from 'react';
import { createStore, type StoreApi } from 'zustand';
import { type FieldAddress, toFieldAddress } from '../core/field/address';
import type { FieldDescriptor } from '../core/field/contract';
import type { FieldRegistry } from '../core/field/registry';
import {
  fieldsetOf,
  fieldsOf,
  itemHeadingOf,
  scalarItemOf,
} from '../core/schema/children';
import { listDisplayOf } from '../plugins/fields/array/array-field.schema';
import { OBJECT_FIELD_TYPE } from '../plugins/fields/object/object-field.schema';
import type { FieldSchema } from '../core/schema/types';
import type { FormId } from '../form/form-store';
import type { FieldLock } from './context';
import { type ListChange, rekeyAddresses } from './field-errors';
import type { MediaPickerRequest } from './media-picker';
import { readPinned } from './pane-pin';

export interface OpenLevel {
  address: FieldAddress;
  label: string;
  node: FieldSchema;
  /** An item of a list: `node` is a stand-in object built from the item's fields. */
  item?: boolean;
  /** The list the item belongs to. A rich-text embed has none. */
  list?: FieldSchema;
}

export interface BlockedField {
  readonly key: string;
  readonly address: string;
}

export interface ErrorSummary {
  readonly blocked: readonly BlockedField[];
  /** Failing addresses the leaf filter dropped at Save time; one becomes a row once it is a leaf. */
  readonly hiddenParents: readonly string[];
  readonly paneOpen: boolean;
  readonly current: string | null;
  /** Where the viewed row stood when its field was fixed, so Resolve carries on from there. */
  readonly resumeAt: number | null;
  readonly done: 'pane' | 'button' | null;
  readonly focusRow: boolean;
  readonly announcement: string;
}

const IDLE_SUMMARY: ErrorSummary = {
  blocked: [],
  hiddenParents: [],
  paneOpen: false,
  current: null,
  resumeAt: null,
  done: null,
  focusRow: false,
  announcement: '',
};

// Marks a field whose list item was removed. Nothing fails there, so the next `fix` counts it fixed.
export const REMOVED = '#removed';

export const ALL_FIXED = 'All fixed. You’re ready to save.';

const errorCountWords = (count: number) =>
  `${count} ${count === 1 ? 'error' : 'errors'}`;

export interface FormViewState {
  errorSummary: ErrorSummary;
  blockedSaves: number;
  block: (
    addresses: readonly string[],
    hiddenParents?: readonly string[]
  ) => void;
  fix: (
    remaining: ReadonlySet<string>,
    labelOf: (address: string) => string,
    currentIndex: number | null
  ) => void;
  openPane: (focusRow: boolean) => void;
  tuckPane: () => void;
  goTo: (key: string) => string | undefined;
  endDone: () => void;
  rekey: (listAddress: string, change: ListChange) => void;
  /** Marks the listed fields that `gone` picks as removed, so the next `fix` counts them fixed. */
  markRemoved: (gone: (address: string) => boolean) => void;
  /**
   * Rows `markRemoved` took out, kept until the next Save attempt. A cut and
   * paste or an Undo brings an embed back with its key (ADR-009 §5), and
   * `restoreReturned` lists its rows and shows its errors again.
   */
  removedRows: readonly BlockedField[];
  restoreReturned: (back: (address: string) => boolean) => void;
  reset: () => void;
  touched: ReadonlySet<string>;
  saveAttempted: boolean;
  openLevels: readonly OpenLevel[];
  /** The address of the level the editor just left by going up, until a list takes it back. */
  returnedFrom: string | null;
  /** Expand all and Collapse all: cards and objects that open in place follow the newest one. */
  expansion: { readonly version: number; readonly open: boolean };
  setExpansion: (open: boolean) => void;
  touch: (address: FieldAddress) => void;
  attemptSave: () => void;
  resetReveal: () => void;
  openLevel: (level: OpenLevel) => void;
  showLevels: (levels: readonly OpenLevel[]) => void;
  closeLevelsAbove: (keep: number) => void;
  clearReturn: () => void;
  /** The one open request of the form's media picker, or null while it is closed. */
  picker: MediaPickerRequest | null;
  /** True while the open picker tucked the error summary pane, so closing it brings the pane back. */
  pickerTuckedPane: boolean;
  /** Ids of the mounted picker hosts. The first one draws, and the admin's primary host goes first. */
  pickerHosts: readonly string[];
  /**
   * Armed when the form closes the picker (a save, Resume, Discard or an outside change may
   * remount the form column). The next form column to mount takes focus if it fell to `body`.
   * A new picker disarms it.
   */
  focusHandoff: boolean;
  armFocusHandoff: () => void;
  /** Reads and disarms the hand-off. */
  takeFocusHandoff: () => boolean;
  /** Changes when the picker serves another requester, so the panel resets its picks. */
  pickerSerial: number;
  openPicker: (request: MediaPickerRequest) => void;
  closePicker: () => void;
  claimPickerHost: (id: string, primary: boolean) => () => void;
}

export type FormViewStore = StoreApi<FormViewState>;

export const createFormViewStore = (): FormViewStore => {
  let keys = 0;
  return createStore<FormViewState>()((set, get) => ({
    errorSummary: IDLE_SUMMARY,
    blockedSaves: 0,
    block: (addresses, hiddenParents = []) =>
      set((state) => ({
        removedRows: [],
        blockedSaves: state.blockedSaves + 1,
        pickerTuckedPane: state.picker !== null ? true : state.pickerTuckedPane,
        errorSummary: {
          ...IDLE_SUMMARY,
          blocked: addresses.map((address) => ({
            key: `e${++keys}`,
            address,
          })),
          hiddenParents: [...hiddenParents],
          paneOpen: state.picker === null,
        },
      })),
    fix: (remaining, labelOf, currentIndex) =>
      set((state) => {
        const summary = state.errorSummary;
        const stillListed = summary.blocked.filter((entry) =>
          remaining.has(entry.address)
        );
        const failing = [...remaining];
        const promoted = summary.hiddenParents.filter(
          (parent) =>
            remaining.has(parent) &&
            !failing.some((address) => address.startsWith(`${parent}.`))
        );
        const kept = [
          ...stillListed,
          ...promoted.map(
            (address): BlockedField => ({
              key: `e${++keys}`,
              address,
            })
          ),
        ];
        const hiddenParents = summary.hiddenParents.filter(
          (parent) => remaining.has(parent) && !promoted.includes(parent)
        );
        const fixed = summary.blocked.filter(
          (entry) => !remaining.has(entry.address)
        );
        if (summary.blocked.length === 0 || fixed.length === 0) return state;
        if (kept.length === 0) {
          return {
            errorSummary: {
              ...summary,
              blocked: [],
              hiddenParents: [],
              current: null,
              resumeAt: null,
              done: summary.paneOpen ? 'pane' : 'button',
              announcement: ALL_FIXED,
            },
            touched: new Set(),
            saveAttempted: false,
          };
        }
        const [first] = fixed;
        const left = errorCountWords(kept.length);
        const currentFixed = fixed.some(
          (entry) => entry.key === summary.current
        );
        return {
          errorSummary: {
            ...summary,
            blocked: kept,
            hiddenParents,
            current: currentFixed ? null : summary.current,
            resumeAt: currentFixed ? currentIndex : summary.resumeAt,
            announcement:
              fixed.length === 1 && first && !first.address.endsWith(REMOVED)
                ? `${labelOf(first.address)} fixed. ${left} left.`
                : `${left} left.`,
          },
        };
      }),
    openPane: (focusRow) =>
      set((state) => {
        if (state.errorSummary.blocked.length === 0) return state;
        if (state.picker !== null) return { pickerTuckedPane: true };
        return {
          errorSummary: { ...state.errorSummary, paneOpen: true, focusRow },
        };
      }),
    tuckPane: () =>
      set((state) => ({
        errorSummary: {
          ...state.errorSummary,
          paneOpen: false,
          focusRow: false,
        },
      })),
    goTo: (key) => {
      const entry = get().errorSummary.blocked.find((item) => item.key === key);
      if (!entry) return undefined;
      set((state) => ({
        errorSummary: { ...state.errorSummary, current: key, resumeAt: null },
      }));
      return entry.address;
    },
    endDone: () =>
      set((state) =>
        state.errorSummary.done === null
          ? state
          : { errorSummary: { ...IDLE_SUMMARY } }
      ),
    rekey: (listAddress, change) =>
      set((state) => {
        const { blocked } = state.errorSummary;
        if (blocked.length === 0) return state;
        const next = blocked.map((entry): BlockedField => {
          const [address] = rekeyAddresses(
            [entry.address],
            listAddress,
            change
          );
          return {
            key: entry.key,
            address: address ?? `${entry.address}${REMOVED}`,
          };
        });
        return {
          errorSummary: {
            ...state.errorSummary,
            blocked: next,
            hiddenParents: rekeyAddresses(
              state.errorSummary.hiddenParents,
              listAddress,
              change
            ),
          },
        };
      }),
    markRemoved: (gone) =>
      set((state) => {
        const { blocked } = state.errorSummary;
        const marks = blocked.filter(
          (entry) => !entry.address.endsWith(REMOVED) && gone(entry.address)
        );
        if (marks.length === 0) return state;
        return {
          removedRows: [...state.removedRows, ...marks],
          errorSummary: {
            ...state.errorSummary,
            blocked: blocked.map((entry) =>
              marks.includes(entry)
                ? { key: entry.key, address: `${entry.address}${REMOVED}` }
                : entry
            ),
          },
        };
      }),
    removedRows: [],
    restoreReturned: (back) =>
      set((state) => {
        const returned = state.removedRows.filter((entry) =>
          back(entry.address)
        );
        if (returned.length === 0) return state;
        const blocked = [...state.errorSummary.blocked, ...returned];
        const touched = new Set(state.touched);
        for (const entry of returned) touched.add(entry.address);
        return {
          removedRows: state.removedRows.filter(
            (entry) => !returned.includes(entry)
          ),
          touched,
          errorSummary: {
            ...state.errorSummary,
            blocked,
            done: null,
            announcement: `${errorCountWords(blocked.length)} left.`,
          },
        };
      }),
    reset: () => set({ errorSummary: IDLE_SUMMARY, removedRows: [] }),
    touched: new Set(),
    saveAttempted: false,
    openLevels: [],
    returnedFrom: null,
    expansion: { version: 0, open: false },
    setExpansion: (open) =>
      set((state) => ({
        expansion: { version: state.expansion.version + 1, open },
      })),
    touch: (address) =>
      set((state) =>
        state.touched.has(address)
          ? state
          : { touched: new Set(state.touched).add(address) }
      ),
    attemptSave: () => set({ saveAttempted: true }),
    resetReveal: () =>
      set({ touched: new Set(), saveAttempted: false, removedRows: [] }),
    openLevel: (level) =>
      set((state) => ({
        openLevels: [...state.openLevels, level],
        returnedFrom: null,
      })),
    showLevels: (levels) => set({ openLevels: levels, returnedFrom: null }),
    closeLevelsAbove: (keep) =>
      set((state) => ({
        openLevels: state.openLevels.slice(0, keep),
        returnedFrom: state.openLevels[keep]?.address ?? null,
      })),
    clearReturn: () => set({ returnedFrom: null }),
    picker: null,
    pickerTuckedPane: false,
    pickerHosts: [],
    focusHandoff: false,
    armFocusHandoff: () => set({ focusHandoff: true }),
    takeFocusHandoff: () => {
      const armed = get().focusHandoff;
      if (armed) set({ focusHandoff: false });
      return armed;
    },
    pickerSerial: 0,
    openPicker: (asked) => {
      // A `choose` held past the picker's close, or past a re-target, writes nothing.
      const request: MediaPickerRequest = {
        ...asked,
        choose: (paths) => {
          if (get().picker === request) asked.choose(paths);
        },
      };
      set((state) => {
        const summary = state.errorSummary;
        const tucks =
          state.picker === null &&
          summary.paneOpen &&
          summary.blocked.length > 0 &&
          !readPinned();
        return {
          picker: request,
          focusHandoff: false,
          pickerSerial:
            state.picker?.target === request.target
              ? state.pickerSerial
              : state.pickerSerial + 1,
          pickerTuckedPane:
            state.picker === null ? tucks : state.pickerTuckedPane,
          errorSummary: tucks
            ? { ...summary, paneOpen: false, focusRow: false }
            : summary,
        };
      });
    },
    closePicker: () =>
      set((state) => {
        if (state.picker === null) return state;
        const summary = state.errorSummary;
        const reopens = state.pickerTuckedPane && summary.blocked.length > 0;
        return {
          picker: null,
          pickerTuckedPane: false,
          errorSummary: reopens
            ? { ...summary, paneOpen: true, focusRow: false }
            : summary,
        };
      }),
    claimPickerHost: (id, primary) => {
      set((state) => ({
        pickerHosts: primary
          ? [id, ...state.pickerHosts]
          : [...state.pickerHosts, id],
      }));
      return () =>
        set((state) => ({
          pickerHosts: state.pickerHosts.filter((host) => host !== id),
        }));
    },
  }));
};

export function useFormViewStore(formId: FormId): FormViewStore {
  const [held, setHeld] = useState(() => ({
    formId,
    store: createFormViewStore(),
  }));
  if (held.formId === formId) return held.store;
  const next = { formId, store: createFormViewStore() };
  setHeld(next);
  return next.store;
}

export const isRevealed = (
  view: Pick<FormViewState, 'touched' | 'saveAttempted'>,
  address: string
): boolean => {
  if (view.saveAttempted) return true;
  for (const touched of view.touched) {
    if (touched === address || touched.startsWith(`${address}.`)) return true;
  }
  return false;
};

// Array positions are not levels.
const DRILL_DEPTH = 3;

const fieldDepth = (address: string): number =>
  address.split('.').filter((part) => !/^\d+$/.test(part)).length;

// The one place that decides whether a list item opens as the next form level.
// With no `display`, a block does, and so does an item whose fields are at the
// drill depth.
export const itemOpensNextLevel = (
  itemAddress: string,
  list?: FieldSchema
): boolean => {
  const display = list && listDisplayOf(list);
  if (display !== undefined) return display === 'drillIn';
  return (
    list?.templates !== undefined || fieldDepth(itemAddress) + 1 >= DRILL_DEPTH
  );
};

// The one place that decides whether a field drills in. A `collapsible` list and
// the plugin's answer win; with none, a drillable field drills in from level 3 down.
export const drillsInAt = (
  descriptor: FieldDescriptor | undefined,
  node: FieldSchema,
  address: string
): boolean => {
  const metadata = descriptor?.metadata;
  if (metadata?.drillable !== true) return false;
  if (listDisplayOf(node) === 'collapsible') return false;
  return metadata.drillsIn?.(node) ?? fieldDepth(address) >= DRILL_DEPTH;
};

export const levelDrillsIn = (
  descriptor: FieldDescriptor | undefined,
  level: OpenLevel
): boolean =>
  level.item
    ? itemOpensNextLevel(level.address, level.list)
    : drillsInAt(descriptor, level.node, level.address);

// The stand-in node an open item level draws: an object of the item's fields.
// It sets no `display`, so the object field's depth rule does not apply.
export const itemLevel = (
  address: string,
  label: string,
  fields: readonly FieldSchema[],
  list?: FieldSchema
): OpenLevel => {
  const node: FieldSchema & { fields: FieldSchema[] } = {
    type: OBJECT_FIELD_TYPE,
    name: address.split('.').at(-1) ?? address,
    label,
    fields: [...fields],
  };
  return {
    address: toFieldAddress(address),
    label,
    node,
    item: true,
    list,
  };
};

// The failing fields that show an error, innermost only: a parent whose
// deeper error is also revealed counts through that deeper error.
const revealedLeaves = (
  view: Pick<FormViewState, 'touched' | 'saveAttempted'>,
  errorAddresses: readonly string[]
): string[] => {
  const revealed = errorAddresses.filter((key) => isRevealed(view, key));
  return revealed.filter(
    (key) => !revealed.some((other) => other.startsWith(`${key}.`))
  );
};

const isWithin = (key: string, address: string): boolean =>
  key === address || key.startsWith(`${address}.`);

export const holdsRevealedError = (
  view: Pick<FormViewState, 'touched' | 'saveAttempted'>,
  errorAddresses: readonly string[],
  address?: string
): boolean =>
  revealedLeaves(view, errorAddresses).some(
    (key) => address === undefined || isWithin(key, address)
  );

// How many fields under `address` hold a revealed error. Counts each failing
// field once, however many messages it has.
export const countRevealedErrors = (
  view: Pick<FormViewState, 'touched' | 'saveAttempted'>,
  errorAddresses: readonly string[],
  address: string
): number =>
  revealedLeaves(view, errorAddresses).filter((key) => isWithin(key, address))
    .length;

// Every named field and list item on the way to `address`, the field itself
// last. A segment the fields above cannot name asks the field's descriptor to
// resolve it (`resolveChild`), so core never names a field type.
export const fieldsAlong = (
  address: string,
  fields: readonly FieldSchema[],
  valueAt: (address: string) => unknown,
  registry?: Pick<FieldRegistry, 'get'>
): OpenLevel[] => {
  const along: OpenLevel[] = [];
  let siblings: readonly FieldSchema[] | undefined = fields;
  let node: FieldSchema | undefined;
  let path = '';
  for (const segment of address.split('.')) {
    const parentPath = path;
    path = path ? `${path}.${segment}` : segment;
    if (/^\d+$/.test(segment)) {
      const item = valueAt(path);
      const scalar = node && scalarItemOf(node);
      siblings = node && !scalar ? fieldsetOf(node, item) : undefined;
      if (node && siblings) {
        along.push(
          itemLevel(
            path,
            itemHeadingOf(node, item, Number(segment)),
            siblings,
            node
          )
        );
      }
      if (scalar) node = scalar;
      continue;
    }
    const named = siblings?.find((field) => field.name === segment);
    if (!named) {
      const resolved =
        node && parentPath
          ? registry
              ?.get(node.type)
              ?.resolveChild?.(valueAt(parentPath), node, segment, registry)
          : undefined;
      if (!resolved) break;
      along.push(itemLevel(path, resolved.label, resolved.fields));
      siblings = resolved.fields;
      continue;
    }
    node = named;
    along.push({
      address: path as FieldAddress,
      label: node.label ?? node.name,
      node,
    });
    siblings = fieldsOf(node);
  }
  return along;
};

// The lock an open level inherits from the fields above it. The level's own
// field locks itself.
export const lockAbove = (
  address: string,
  fields: readonly FieldSchema[],
  valueAt: (address: string) => unknown,
  registry?: Pick<FieldRegistry, 'get'>
): FieldLock => {
  const above = fieldsAlong(address, fields, valueAt, registry).filter(
    (step) => step.address !== address
  );
  return {
    disabled: above.some((step) => step.node.disabled === true),
    readOnly: above.some((step) => step.node.readOnly === true),
  };
};

// The levels that must be open for the field at `address` to be on screen. A
// list item that opens as a form level is its own level.
export const levelsFor = (
  address: string,
  fields: readonly FieldSchema[],
  valueAt: (address: string) => unknown,
  drillsIn: (step: OpenLevel) => boolean,
  registry?: Pick<FieldRegistry, 'get'>
): OpenLevel[] =>
  fieldsAlong(address, fields, valueAt, registry).filter(
    (step) => (step.address !== address || step.item === true) && drillsIn(step)
  );

const resolvedKeysOf = (
  owner: FieldSchema,
  value: unknown,
  registry: Pick<FieldRegistry, 'get'>
): { key: string; order: number }[] => {
  const resolveChild = registry.get(owner.type)?.resolveChild;
  if (!resolveChild || typeof value !== 'object' || value === null) return [];
  return Object.keys(value).flatMap((key) => {
    const child = resolveChild(value, owner, key, registry);
    return child ? [{ key, order: child.order }] : [];
  });
};

/**
 * Where the field at `address` sits after the form's values changed from
 * `before` to `after`. A child that only a descriptor resolves (a rich-text
 * anchor, ADR-009 §5) can change its key when a save reads the document back;
 * it is followed by its place among its siblings, but only while the number of
 * siblings is unchanged. `undefined` when the field is gone or its place can
 * no longer be told.
 */
export const followAddress = (
  address: string,
  fields: readonly FieldSchema[],
  before: (address: string) => unknown,
  after: (address: string) => unknown,
  registry: Pick<FieldRegistry, 'get'>
): string | undefined => {
  const steps = fieldsAlong(address, fields, before, registry);
  if (steps.at(-1)?.address !== address) return undefined;
  let oldPath = '';
  let newPath = '';
  let owner: FieldSchema | undefined;
  for (const segment of address.split('.')) {
    const oldParent = oldPath;
    const newParent = newPath;
    oldPath = oldPath ? `${oldPath}.${segment}` : segment;
    const step = steps.find((candidate) => candidate.address === oldPath);
    let next = segment;
    if (step && !step.item) {
      owner = step.node;
    } else if (owner && /^\d+$/.test(segment)) {
      owner = scalarItemOf(owner) ?? owner;
    } else if (step && owner && !/^\d+$/.test(segment)) {
      const wasChildren = resolvedKeysOf(owner, before(oldParent), registry);
      const nowChildren = resolvedKeysOf(owner, after(newParent), registry);
      if (wasChildren.length !== nowChildren.length) return undefined;
      const was = wasChildren.find((child) => child.key === segment);
      const now = nowChildren.find((child) => child.order === was?.order);
      if (!was || !now) return undefined;
      next = now.key;
    }
    newPath = newPath ? `${newPath}.${next}` : next;
  }
  return fieldsAlong(newPath, fields, after, registry).at(-1)?.address ===
    newPath
    ? newPath
    : undefined;
};

/**
 * The levels to show after a save rewrote the form's values: the deepest open
 * level that still exists, and the levels above it. Each open level is
 * followed from `before` to `after`, deepest first, so a level whose node is
 * gone falls back to the nearest ancestor that survives. `followed` is where
 * that level now sits; `levels` is empty when none survives.
 */
export const levelsAfterRewrite = (
  open: readonly OpenLevel[],
  fields: readonly FieldSchema[],
  before: (address: string) => unknown,
  after: (address: string) => unknown,
  drillsIn: (step: OpenLevel) => boolean,
  registry: Pick<FieldRegistry, 'get'>
): { levels: OpenLevel[]; followed: string | undefined } => {
  for (const level of [...open].reverse()) {
    const followed = followAddress(
      level.address,
      fields,
      before,
      after,
      registry
    );
    if (followed === undefined) continue;
    return {
      levels: fieldsAlong(followed, fields, after, registry).filter(drillsIn),
      followed,
    };
  }
  return { levels: [], followed: undefined };
};
