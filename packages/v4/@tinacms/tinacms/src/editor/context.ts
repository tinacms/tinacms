import type { StoredDraft } from '../form/drafts';
import { createContext } from 'react';
import type { StoreApi } from 'zustand';
import type { TinaSchema } from '../config';
import type { FieldAddress } from '../core/field/address';
import type { ValidatorRegistry } from '../core/field/contract';
import type { FieldRegistry } from '../core/field/registry';
import type {
  FormHookRegistry,
  FormHookScope,
  FormHooks,
} from '../core/form/hooks';
import type { TinaStoreState } from '../core/plugin';
import type { FieldSchema, TinaDocument } from '../core/schema/types';
import type { FormViewStore } from './form-view-state';
import type { ScreenRegistry } from '../core/screen/registry';
import type { GlobalNavSection } from '../core/slot/contract';

export interface SavedDocument {
  document: TinaDocument;
  hookWarnings?: string[];
  /** The version the write made. A save that returns none ends the form's version check. */
  version?: string;
}

/** `baseRef` is the version the form's values came from, when the form has one. */
export type SaveHandler = (
  document: TinaDocument,
  baseRef?: string
) => void | SavedDocument | Promise<void | SavedDocument>;

export interface TinaRuntime {
  registry: FieldRegistry;
  validators: ValidatorRegistry;
  hooks: FormHookRegistry;
  serverHooks: ReadonlySet<string>;
  // The validator names that the core validators plugin does not win (ADR-028 §3).
  customValidators: ReadonlySet<string>;
  rpcUrl: string;
  store: StoreApi<TinaStoreState>;
  schema: TinaSchema;
  screens: ScreenRegistry;
  globalNav: GlobalNavSection[];
}
export const TinaRuntimeContext = createContext<TinaRuntime | null>(null);

export interface FormScope extends FormHookScope {
  onSave: SaveHandler | null;
  seedKey: string;
  // Changes with `seedKey`, and also when a save writes values back, so an
  // uncontrolled widget redraws without a remount of the whole form.
  fieldSeedKey: string;
  // Counts the saves that wrote values back, and nothing else.
  fieldReseeds: number;
  reseedFields: () => void;
  // Lives above the form fields, so a remount of the fields keeps it.
  saveFailure: string | null;
  setSaveFailure: (message: string | null) => void;
  view: FormViewStore;
  discardEdits: () => void;
  hooks: readonly FormHooks[];
  staleDraft: StaleDraftActions | null;
}

/**
 * Why a draft waits:
 * - `kept`: it stays from the last visit.
 * - `changed`: the file changes after the edits.
 * - `leftover`: an earlier Resume leaves it.
 * - `conflict`: someone else saves the document first.
 * - `template`: the document's template can hold none of the waiting edits.
 */
export type WaitingCause =
  | 'kept'
  | 'changed'
  | 'leftover'
  | 'conflict'
  | 'template';

/** Waiting edits that the document's template cannot hold. Resume leaves them. */
export interface UnfitEdits {
  /** The label of the template the document uses now. */
  template: string;
  /** Labels of the fields, from the template on which the editor typed each edit. */
  fields: string[];
  /**
   * Field name to waiting value. One object per copy, oldest first, when two
   * copies hold different values for a field.
   */
  values: Record<string, unknown> | Record<string, unknown>[];
}

export interface StaleDraftActions {
  cause: WaitingCause;
  /** Labels of the fields held in the newest leftover copy. */
  leftoverFields: string[];
  unfit: UnfitEdits | null;
  /** A copy still waits because the server refused a save. */
  refused: boolean;
  /** The copies the prompt acts on. Discard takes the ones that the prompt shows. */
  copies: readonly StoredDraft[];
  resume: () => void;
  /**
   * Removes the given copies. While the prompt offers Resume, edits that the
   * template cannot hold stay waiting. The caller confirms first.
   */
  discard: (copies: readonly StoredDraft[]) => void;
}
export const FormScopeContext = createContext<FormScope | null>(null);

export const FieldAddressContext = createContext<FieldAddress | null>(null);

export const FieldSchemaContext = createContext<FieldSchema | null>(null);

/** Whether an enclosing field is disabled or read-only. The fields inside it are too. */
export interface FieldLock {
  readonly disabled: boolean;
  readonly readOnly: boolean;
}

export const FieldLockContext = createContext<FieldLock>({
  disabled: false,
  readOnly: false,
});

/** True while the field frame's address is the form's active field. */
export const FieldActiveContext = createContext(false);
