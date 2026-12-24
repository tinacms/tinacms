import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from '@tinacms/ui/components/toast';
import {
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import { get, FormProvider as RhfFormProvider, useForm } from 'react-hook-form';
import type { ResolvedConfig } from '../config';
import { authSliceOf } from '../core/auth/slice';
import { currentBranchOf } from '../core/branch/contract';
import type { FieldAddress } from '../core/field/address';
import { toFieldAddress } from '../core/field/address';
import { createFieldRegistry } from '../core/field/registry';
import { fieldEqualityFor } from '../core/form/compare';
import {
  createFormHookRegistry,
  resolveFormHooks,
  runOnChange,
  serverHookNamesOf,
} from '../core/form/hooks';
import { ingestShape } from '../core/form/ingest';
import {
  type PluginManifest,
  resolveClientSegments,
  type TinaStoreState,
} from '../core/plugin';
import { initializePlugins, validateCapabilityGraph } from '../core/resolve';
import type { DocumentShape, TinaDocument } from '../core/schema/types';
import { createScreenRegistry } from '../core/screen/registry';
import { createGlobalNav } from '../core/slot/global-nav';
import { addressesWithValidators } from '../core/validation';
import {
  createValidatorRegistry,
  customValidatorNamesOf,
} from '../core/validator/registry';
import type { DraftUserScope, StoredDraft } from '../form/drafts';
import {
  type FieldErrors,
  type FormId,
  formStatus,
  isBehindDocument,
  isEdited,
  offeredCopies,
  readFormStore,
  readOpeningScope,
  syncDrafts,
  toDocument,
  toFormId,
  toFormValues,
  useFormInstance,
  useFormStore,
  valuesEqual,
} from '../form/form-store';
import { MediaPickerHost } from '../plugins/media-manager/media-picker-host';
import { SELF_CONTAINED_VALIDATORS } from '../plugins/validators/core-validators.schema';
import { DEFAULT_RPC_URL } from '../rpc/proxy';
import { createTinaStore } from '../store/create-store';
import { blockOnFormErrors } from './block-errors';
import {
  FormScopeContext,
  type SaveHandler,
  type StaleDraftActions,
  type TinaRuntime,
  TinaRuntimeContext,
  type WaitingCause,
} from './context';
import {
  flattenFieldErrors,
  nestFieldErrors,
  toFieldErrorEntry,
} from './field-errors';
import { registerFormBindings } from './form-bindings';
import {
  levelDrillsIn,
  levelsAfterRewrite,
  useFormViewStore,
} from './form-view-state';
import { FORM_ROOT_SELECTOR, formIdOf } from './outline-markup';
import { buildFormResolver } from './resolver';
import {
  checkForm,
  forgetKeptAfterSave,
  saveFailedToastId,
  unofferKeptAfterSave,
} from './save-pipeline';
import {
  endServerErrorsIfChanged,
  forgetServerErrors,
  heldServerErrors,
} from './server-errors';
import { UploadFormContext } from './uploads/upload-context';
import { uploadListOf } from './uploads/upload-list';

export interface TinaProviderProps {
  config: ResolvedConfig;
  queryClient?: QueryClient;
  children: ReactNode;
}

const TINA_QUERY_KEY = ['tina'];

const createDefaultQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: 1 } } });

type BootedRuntime = Omit<TinaRuntime, 'schema' | 'rpcUrl'>;

const usePluginsKey = (plugins: PluginManifest[]): number => {
  const previous = useRef<PluginManifest[] | null>(null);
  const token = useRef(0);
  const unchanged =
    previous.current !== null &&
    previous.current.length === plugins.length &&
    previous.current.every(
      (plugin, index) => plugin.name === plugins[index].name
    );
  if (!unchanged) {
    previous.current = plugins;
    token.current += 1;
  }
  return token.current;
};

let lifecycleTurn: Promise<void> = Promise.resolve();

const draftUserOf = (state: TinaStoreState) => {
  const auth = authSliceOf(state);
  if (!auth) return undefined;
  return auth.status === 'signed-in' ? auth.user.id : null;
};

export function TinaProvider({
  config,
  queryClient,
  children,
}: TinaProviderProps) {
  const [ownQueryClient] = useState(createDefaultQueryClient);
  const activeQueryClient = queryClient ?? ownQueryClient;
  const [booted, setBooted] = useState<BootedRuntime | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const composedPlugins = config.plugins;
  const pluginsKey = usePluginsKey(composedPlugins);

  useEffect(() => {
    let mounted = true;
    let unsubscribeAuth: (() => void) | undefined;
    const boot = lifecycleTurn.then(async () => {
      validateCapabilityGraph(composedPlugins);
      const resolved = await resolveClientSegments(composedPlugins);
      const screens = createScreenRegistry(resolved, composedPlugins);
      const runtime: BootedRuntime = {
        registry: createFieldRegistry(resolved),
        validators: createValidatorRegistry(resolved),
        hooks: createFormHookRegistry(resolved),
        serverHooks: serverHookNamesOf(composedPlugins),
        customValidators: customValidatorNamesOf(composedPlugins),
        store: createTinaStore(resolved, {
          rpcUrl: config.rpcUrl ?? DEFAULT_RPC_URL,
        }),
        screens,
        globalNav: createGlobalNav(resolved, composedPlugins, screens),
      };
      const destroyPlugins = await initializePlugins(composedPlugins);
      if (mounted) {
        useFormStore
          .getState()
          .setUserId(draftUserOf(runtime.store.getState()));
        useFormStore
          .getState()
          .setBranch(currentBranchOf(runtime.store.getState()));
        unsubscribeAuth = runtime.store.subscribe((state) => {
          useFormStore.getState().setUserId(draftUserOf(state));
          useFormStore.getState().setBranch(currentBranchOf(state));
        });
        setBooted(runtime);
      }
      return destroyPlugins;
    });
    lifecycleTurn = boot.then(
      () => undefined,
      () => undefined
    );
    boot.catch((cause) => {
      if (!mounted) return;
      if (cause instanceof Error) {
        setError(cause);
      } else {
        setError(new Error(String(cause)));
      }
    });
    return () => {
      mounted = false;
      unsubscribeAuth?.();
      const destroyBootedPlugins = async () => {
        const destroyPlugins = await boot.catch(() => null);
        await destroyPlugins?.();
      };
      const previousTurn = lifecycleTurn;
      lifecycleTurn = previousTurn.then(destroyBootedPlugins).catch((cause) => {
        console.error('[tinacms] plugin teardown failed:', cause);
      });
    };
  }, [pluginsKey]);

  useEffect(() => syncDrafts(), []);

  // Tina queries read under the signed-in user. The first user known at boot
  // replaces no one, and a host's own queries stay.
  useEffect(
    () =>
      useFormStore.subscribe((state, previous) => {
        if (state.userEpoch === previous.userEpoch) return;
        if (previous.userId === undefined) return;
        void activeQueryClient.resetQueries({ queryKey: TINA_QUERY_KEY });
      }),
    [activeQueryClient]
  );

  const runtime = useMemo(
    () =>
      booted
        ? {
            ...booted,
            schema: config.schema,
            rpcUrl: config.rpcUrl ?? DEFAULT_RPC_URL,
          }
        : null,
    [booted, config.schema, config.rpcUrl]
  );

  if (error) throw error;
  if (!runtime) return null;
  return (
    <QueryClientProvider client={activeQueryClient}>
      <TinaRuntimeContext value={runtime}>{children}</TinaRuntimeContext>
    </QueryClientProvider>
  );
}

const seedSignatureOf = (
  formId: FormId,
  userId: DraftUserScope,
  seedValues: TinaDocument
) =>
  JSON.stringify([
    formId,
    userId === undefined ? 'unscoped' : userId,
    seedValues,
  ]);

const readKeptSeed = (
  formId: FormId,
  ingested: TinaDocument,
  equal: ReturnType<typeof fieldEqualityFor>
) => {
  const scope = readOpeningScope(formId, toFormValues(ingested));
  if (!scope) return { seed: null, errors: {} };
  return {
    seed: toDocument(scope.values),
    errors: nestFieldErrors(scope.errors),
  };
};

const syncSeededForm = (
  seededSignature: { current: string | null },
  seededFormId: { current: FormId },
  formId: FormId,
  userId: DraftUserScope,
  ingested: TinaDocument,
  equal: ReturnType<typeof fieldEqualityFor>,
  seedValues: TinaDocument,
  keptSeed: TinaDocument | null,
  resetForm: (values: TinaDocument, options?: { keepErrors?: boolean }) => void,
  advanceSeedKey: (formId: FormId) => void,
  dropFieldTargets: () => void,
  collectionName: string,
  rememberSaved: (values: TinaDocument) => void
) => {
  const incoming = toFormValues(ingested);
  const before = useFormStore.getState().forms[formId];
  const savedHere =
    seededFormId.current === formId &&
    isEdited(before) &&
    valuesEqual(incoming, before.baseline, equal);
  // The document this form just saved, read back with other keys: the parser's
  // own keys in place of keys the editor minted (rich-text anchors, ADR-009 §5).
  // The form already holds it; a reset would put the form and the store on
  // different keys.
  const holdsIncoming =
    savedHere &&
    seedValues === ingested &&
    valuesEqual(incoming, before.values, equal) &&
    JSON.stringify(incoming) !== JSON.stringify(before.values);
  seededFormId.current = formId;
  useFormStore.getState().registerForm(formId, incoming, equal);
  useFormStore.getState().registerCollection(formId, collectionName);
  const signature = seedSignatureOf(formId, userId, seedValues);
  if (seededSignature.current === null) {
    seededSignature.current = signature;
    return;
  }
  if (seededSignature.current !== signature) {
    seededSignature.current = signature;
    if (holdsIncoming) return;
    if (savedHere) rememberSaved(toDocument(before.values));
    resetForm(seedValues, { keepErrors: seedValues === keptSeed });
    advanceSeedKey(formId);
    if (!savedHere) dropFieldTargets();
  }
};

const discardFormEdits = (
  formId: FormId,
  resetForm: (values: TinaDocument) => void,
  advanceSeedKey: (formId: FormId) => void,
  dropFieldTargets: () => void
) => {
  const store = readFormStore();
  const scope = store.forms[formId];
  if (!isEdited(scope)) return;
  // The failed afterSave step belongs to the edits being discarded.
  forgetKeptAfterSave(formId);
  toast.dismiss(saveFailedToastId(formId));
  unofferKeptAfterSave(formId);
  forgetServerErrors(formId);
  const baseline = toDocument(scope.baseline);
  store.discardEdits(formId);
  resetForm(baseline);
  advanceSeedKey(formId);
  dropFieldTargets();
};

const causeOf = (
  newest: StoredDraft,
  ingested: TinaDocument,
  equal: ReturnType<typeof fieldEqualityFor>
): WaitingCause => {
  if (newest.leftover) return 'leftover';
  if (newest.cause === 'conflict') return 'conflict';
  const same = Object.keys({ ...newest.baseline, ...ingested }).every((name) =>
    equal(toFieldAddress(name), newest.baseline[name], ingested[name])
  );
  return same ? 'kept' : 'changed';
};

const buildStaleDraftActions = (
  copies: readonly StoredDraft[] | undefined,
  formId: FormId,
  ingested: TinaDocument,
  collection: DocumentShape,
  equal: ReturnType<typeof fieldEqualityFor>,
  resetForm: (values: TinaDocument) => void,
  advanceSeedKey: (formId: FormId) => void,
  dropFieldTargets: () => void
): StaleDraftActions | null => {
  const newest = copies?.at(-1);
  if (!copies || !newest) return null;
  const labels = new Map(
    collection.fields.map((field) => [field.name, field.label ?? field.name])
  );
  // The swap restores the newest leftover, so the words name every field the
  // trailing leftover copies hold.
  const leftoverFields: string[] = [];
  if (newest.leftover) {
    for (const copy of copies.toReversed()) {
      if (!copy.leftover) break;
      for (const name of Object.keys(copy.values)) {
        const address = toFieldAddress(name);
        const held =
          !equal(address, copy.values[name], copy.baseline[name]) &&
          !equal(address, copy.values[name], ingested[name]);
        const label = labels.get(name) ?? name;
        if (held && !leftoverFields.includes(label)) leftoverFields.push(label);
      }
    }
  }
  const shown =
    leftoverFields.length > 5
      ? [...leftoverFields.slice(0, 5), `${leftoverFields.length - 5} more`]
      : leftoverFields;
  return {
    cause: causeOf(newest, ingested, equal),
    leftoverFields: shown,
    resume: () => {
      const values = readFormStore().resumeWaiting(formId);
      if (!values) return;
      resetForm(toDocument(values));
      advanceSeedKey(formId);
      dropFieldTargets();
    },
    copies,
    discard: (shown) => readFormStore().discardWaiting(formId, shown),
  };
};

const mirrorFormStateToStore = (
  formId: FormId,
  values: TinaDocument,
  errors: Record<string, unknown> | undefined,
  name: string | undefined
) => {
  const store = useFormStore.getState();
  if (name !== undefined) {
    // The store's live-values mirror is flat, one entry per top-level
    // field. A nested field name collapses to its top-level address.
    const topLevel = name.split('.')[0];
    store.setFieldValue(formId, toFieldAddress(topLevel), values[topLevel]);
  }
  const flat = flattenFieldErrors(errors ?? {});
  const mirrored: FieldErrors = {};
  for (const [address, messages] of Object.entries(flat)) {
    mirrored[toFieldAddress(address)] = messages;
  }
  store.setFieldErrors(formId, mirrored);
};

const notifyWatchedFieldChange = (
  name: string | undefined,
  values: TinaDocument,
  formHooks: ReturnType<typeof resolveFormHooks>,
  formId: FormId,
  path: string,
  collection: DocumentShape,
  trigger: (names: string[]) => Promise<boolean>,
  revalidate: () => void,
  registry: ReturnType<typeof createFieldRegistry>
) => {
  // A refusal judged the whole document, so any change to the values ends
  // every held server message. A list action has already moved the form's
  // errors to new addresses, so the whole form is judged again by the client rules.
  if (endServerErrorsIfChanged(formId, values).length > 0) revalidate();
  if (name === undefined) return;
  runOnChange(
    formHooks,
    { address: toFieldAddress(name), value: get(values, name) },
    { formId, path, collection }
  );
  // react-hook-form refreshes the edited field only, so a rule on one of its
  // ancestors (a `required` object above the typed subfield) keeps a stale
  // error until the whole form is checked. The ancestors that carry any
  // validator join the fields whose rules read a sibling. A list's own
  // address never joins: react-hook-form coerces a list-address error into
  // its items, so re-triggering it drops the list's own message.
  const edited = addressesWithValidators(
    collection.fields,
    values,
    SELF_CONTAINED_VALIDATORS,
    '',
    registry
  );
  const ancestors = addressesWithValidators(collection.fields, values).filter(
    (address) =>
      name.startsWith(`${address}.`) &&
      !/^\d/.test(name.slice(address.length + 1))
  );
  const dependents = [...new Set([...edited, ...ancestors])];
  if (dependents.length > 0) void trigger(dependents);
};

const resolveSeedValues = (
  keepsIncoming: boolean,
  keptSeed: TinaDocument | null,
  ingested: TinaDocument
): TinaDocument => {
  if (!keepsIncoming || keptSeed === null) return ingested;
  return keptSeed;
};

function useDocumentIngestion(
  path: string,
  document: TinaDocument | undefined,
  collection: DocumentShape,
  registry: ReturnType<typeof createFieldRegistry>,
  hooks: ReturnType<typeof createFormHookRegistry>
) {
  const formHooks = useMemo(
    () => resolveFormHooks(hooks, collection.hooks ?? []),
    [hooks, collection]
  );
  const transformContext = useMemo(
    () => ({ documentPath: path, registry }),
    [path, registry]
  );
  const ingested = useMemo(
    () => ingestShape(document, collection, transformContext),
    [document, collection, transformContext]
  );
  const equal = useMemo(
    () => fieldEqualityFor(collection.fields, transformContext),
    [collection, transformContext]
  );
  return { formHooks, ingested, equal };
}

function useSeededFormSync(
  formId: FormId,
  userId: DraftUserScope,
  ingested: TinaDocument,
  equal: ReturnType<typeof fieldEqualityFor>,
  seedValues: TinaDocument,
  keptSeed: TinaDocument | null,
  resetForm: (values: TinaDocument, options?: { keepErrors?: boolean }) => void,
  dropUploadTargets: () => void,
  collectionName: string,
  rememberSaved: (values: TinaDocument) => void
) {
  const reseeds = useRef(0);
  const [seedKey, setSeedKey] = useState(() => `${formId}#${reseeds.current}`);
  const view = useFormViewStore(formId);
  const dropFieldTargets = useCallback(() => {
    dropUploadTargets();
    view.getState().closePicker();
  }, [dropUploadTargets, view]);
  const advanceSeedKey = useCallback(
    (seededFormId: FormId) => {
      reseeds.current += 1;
      view.getState().reset();
      setSeedKey(`${seededFormId}#${reseeds.current}`);
    },
    [view]
  );

  const seededSignature = useRef<string | null>(null);
  const seededFormId = useRef(formId);
  useEffect(() => {
    syncSeededForm(
      seededSignature,
      seededFormId,
      formId,
      userId,
      ingested,
      equal,
      seedValues,
      keptSeed,
      resetForm,
      advanceSeedKey,
      dropFieldTargets,
      collectionName,
      rememberSaved
    );
  }, [
    formId,
    userId,
    ingested,
    seedValues,
    keptSeed,
    resetForm,
    equal,
    advanceSeedKey,
    dropFieldTargets,
    collectionName,
    rememberSaved,
  ]);

  const discardEdits = useCallback(() => {
    const { showLevels, resetReveal } = view.getState();
    showLevels([]);
    resetReveal();
    discardFormEdits(formId, resetForm, advanceSeedKey, dropFieldTargets);
  }, [formId, resetForm, advanceSeedKey, dropFieldTargets, view]);

  // Whether a reseed was asked for that has not rendered yet.
  const isReseedPending = () => seedKey !== `${formId}#${reseeds.current}`;

  return {
    seedKey,
    isReseedPending,
    advanceSeedKey,
    discardEdits,
    dropFieldTargets,
    view,
  };
}

/**
 * A moved form with no edits can have its text swapped for this branch's, by
 * several writers. It drops focus then, or a held Backspace would delete from it.
 */
function useDropFocusOnSwap(formId: FormId) {
  useEffect(
    () =>
      useFormStore.subscribe((state, previous) => {
        if (!previous.carriedBase[formId]) return;
        const before = previous.forms[formId];
        const after = state.forms[formId];
        if (!before || !after) return;
        if (formStatus(before) === 'dirty' || formStatus(after) === 'dirty') {
          return;
        }
        if (valuesEqual(before.values, after.values, after.equal)) return;
        const focused = document.activeElement;
        if (focused instanceof HTMLElement) {
          const root = focused.closest(FORM_ROOT_SELECTOR);
          if (root && formIdOf(root) === formId) focused.blur();
        }
        state.setActive(formId, null);
      }),
    [formId]
  );
}

function useFormMethodSubscriptions(
  formId: FormId,
  path: string,
  collection: DocumentShape,
  formHooks: ReturnType<typeof resolveFormHooks>,
  methods: ReturnType<typeof useForm<TinaDocument>>,
  registry: ReturnType<typeof createFieldRegistry>
) {
  useEffect(() => {
    const unsubscribe = methods.subscribe({
      formState: { values: true, errors: true },
      callback: ({ values, errors, name }) =>
        mirrorFormStateToStore(formId, values, errors, name),
    });
    return () => unsubscribe();
  }, [formId, methods]);

  // react-hook-form applies the resolver's result to the changed field only,
  // so a field-level rule that reads a sibling would keep a stale error after
  // the sibling changes. Re-validate the fields that carry validators, and
  // only those, so an untouched `required` field stays quiet. `watch` fires on
  // value changes alone, not on the state `trigger` emits, so this cannot loop.
  useEffect(() => {
    const { unsubscribe } = methods.watch((values, { name }) =>
      notifyWatchedFieldChange(
        name,
        values,
        formHooks,
        formId,
        path,
        collection,
        methods.trigger,
        () => {
          methods.clearErrors();
          void methods.trigger();
        },
        registry
      )
    );
    return () => unsubscribe();
  }, [methods, collection, formHooks, formId, path, registry]);
}

export interface FormProviderProps {
  collection: DocumentShape;
  path: string;
  document?: TinaDocument;
  onSave?: SaveHandler;
  /** Set for a document that has no file yet: Discard drops its copy and calls this. */
  onDiscardNew?: () => void;
  children: ReactNode;
}

/**
 * The form of one document. A branch change that does not carry the form builds
 * it again from `document` (tinacms#8207).
 */
export function FormProvider(props: FormProviderProps) {
  const formId = toFormId(props.path);
  const instance = useFormInstance(formId);
  const [mount, setMount] = useState({ formId, instance, key: 0 });
  if (mount.formId !== formId || mount.instance !== instance) {
    // A new path alone keeps the form. Its sync effect seeds it again.
    const rebuild = mount.formId === formId;
    setMount({ formId, instance, key: mount.key + (rebuild ? 1 : 0) });
  }
  return <BranchForm key={mount.key} {...props} />;
}

function BranchForm({
  collection,
  path,
  document,
  onSave,
  onDiscardNew,
  children,
}: FormProviderProps) {
  const runtime = use(TinaRuntimeContext);
  if (!runtime) {
    throw new Error('FormProvider must be used within a TinaProvider');
  }
  const { registry, validators, hooks } = runtime;

  const formId = toFormId(path);
  const userId = useFormStore((state) => state.userId);
  const { formHooks, ingested, equal } = useDocumentIngestion(
    path,
    document,
    collection,
    registry,
    hooks
  );
  // What a fresh form instance adopts from the store. It samples the store one time,
  // because RHF replaces its full error state each time the `errors` option changes
  // identity — a rebuild on each document would overwrite the live errors of the user.
  const kept = useMemo(
    () => readKeptSeed(formId, ingested, equal),
    [formId, userId]
  );
  // Whether the scope still keeps its values against the document of this render. A
  // clean scope stops keeping them when another writer changes the file, so the test
  // must follow the document, not only the form id.
  const keepsIncoming = useMemo(
    () => readOpeningScope(formId, toFormValues(ingested)) !== undefined,
    [formId, userId, ingested, equal]
  );
  // Once the form takes the document's values, the kept seed is out of date for good.
  const endedSeed = useRef<typeof kept | null>(null);
  if (!keepsIncoming) endedSeed.current = kept;
  const seedValues = resolveSeedValues(
    keepsIncoming && endedSeed.current !== kept,
    kept.seed,
    ingested
  );
  const resolver = buildFormResolver(collection, registry, validators, formId);
  const methods = useForm<TinaDocument>({
    defaultValues: seedValues,
    errors: kept.errors,
    resolver,
    mode: 'onChange',
    shouldFocusError: false,
  });

  const [uploadForm] = useState(() => ({}));
  const uploads = uploadListOf(runtime.store);
  const dropUploadTargets = useCallback(
    () => uploads.dropFieldTargets(uploadForm),
    [uploads, uploadForm]
  );

  // The values a save's write-back replaces. An open level follows its field
  // through the reseed that comes after.
  const savedOver = useRef<TinaDocument | null>(null);
  const rememberSaved = useCallback((values: TinaDocument) => {
    savedOver.current ??= values;
  }, []);
  const {
    seedKey,
    isReseedPending,
    advanceSeedKey,
    discardEdits,
    dropFieldTargets,
    view,
  } = useSeededFormSync(
    formId,
    userId,
    ingested,
    equal,
    seedValues,
    kept.seed,
    methods.reset,
    dropUploadTargets,
    collection.name,
    rememberSaved
  );

  // A moved form that is opened here still compares with the other branch, so a
  // Discard or an undo by hand would show that branch's document.
  const behindDocument = useFormStore((state) =>
    isBehindDocument(state, formId, toFormValues(ingested))
  );
  const takeDocument = useEffectEvent(() => {
    const incoming = toFormValues(ingested);
    // The seed sync above may have taken it already.
    if (!isBehindDocument(readFormStore(), formId, incoming)) return;
    readFormStore().registerForm(formId, incoming, equal);
    methods.reset(ingested);
    advanceSeedKey(formId);
    dropFieldTargets();
  });
  useEffect(() => {
    if (behindDocument) takeDocument();
  }, [behindDocument]);
  useDropFocusOnSwap(formId);

  const waiting = useFormStore((state) => offeredCopies(state, formId));
  const staleDraftActions = useMemo(
    () =>
      buildStaleDraftActions(
        waiting,
        formId,
        ingested,
        collection,
        equal,
        methods.reset,
        advanceSeedKey,
        dropFieldTargets
      ),
    [
      waiting,
      formId,
      ingested,
      collection,
      equal,
      methods,
      advanceSeedKey,
      dropFieldTargets,
    ]
  );

  useFormMethodSubscriptions(
    formId,
    path,
    collection,
    formHooks,
    methods,
    registry
  );

  useEffect(
    () =>
      uploads.registerForm(uploadForm, (address, mediaPath) =>
        methods.setValue(address, mediaPath, {
          shouldDirty: true,
          shouldTouch: true,
          shouldValidate: true,
        })
      ),
    [uploads, uploadForm, methods]
  );
  const [{ fieldReseeds, levelReseeds }, setReseeds] = useState({
    fieldReseeds: 0,
    levelReseeds: 0,
  });
  const reseedFields = useCallback(
    (rewritten: readonly FieldAddress[]) => {
      // Over newer edits, an open level whose values the save left alone is
      // not rebuilt if no active field would take the caret back.
      const { forms, active } = readFormStore();
      const open = forms[formId];
      const level = view.getState().openLevels.at(-1)?.address;
      const keepsLevel =
        level !== undefined &&
        open !== undefined &&
        formStatus(open) === 'dirty' &&
        active?.formId !== formId &&
        !rewritten.includes(toFieldAddress(level.split('.')[0]));
      setReseeds((count) => ({
        fieldReseeds: count.fieldReseeds + 1,
        levelReseeds: count.levelReseeds + (keepsLevel ? 0 : 1),
      }));
    },
    [formId, view]
  );
  const fieldSeedKey = `${seedKey}~${fieldReseeds}`;
  useEffect(
    () =>
      registerFormBindings(formId, {
        validate: () => checkForm(formId, view, methods.trigger),
        getValues: methods.getValues,
        setValue: (address, value) => {
          rememberSaved({ ...methods.getValues() });
          methods.setValue(address, value);
        },
        setServerErrors: (errors) => {
          for (const [address, messages] of Object.entries(errors)) {
            methods.setError(address, toFieldErrorEntry(messages));
          }
        },
        blockOnErrors: () =>
          blockOnFormErrors(
            formId,
            view,
            collection,
            methods.getValues,
            registry
          ),
        reseedFields,
        reset: (values) => {
          methods.reset(values);
          advanceSeedKey(formId);
          dropFieldTargets();
        },
        resetReveal: () => view.getState().resetReveal(),
      }),
    [
      formId,
      methods,
      reseedFields,
      view,
      collection,
      registry,
      rememberSaved,
      advanceSeedKey,
      dropFieldTargets,
    ]
  );
  useEffect(() => {
    view.getState().resetReveal();
    const store = useFormStore.getState();
    if (!store.revealOnOpen[formId]) return;
    view.getState().attemptSave();
    store.clearRevealOnOpen(formId);
    // A refusal that Save All left on this form blocks Save here as it did on an open form.
    if (Object.keys(heldServerErrors(formId, methods.getValues())).length > 0) {
      blockOnFormErrors(formId, view, collection, methods.getValues, registry);
    }
  }, [formId, view, methods, collection, registry]);
  const keepLevelsThroughSave = useEffectEvent(() => {
    const before = savedOver.current;
    // A pending reseed runs this again, and must not close the levels then.
    savedOver.current =
      before && isReseedPending() ? structuredClone(methods.getValues()) : null;
    const { openLevels, showLevels } = view.getState();
    const top = openLevels.at(-1)?.address;
    const { levels, followed } = before
      ? levelsAfterRewrite(
          openLevels,
          collection.fields,
          (address) => get(before, address),
          (address) => methods.getValues(address),
          (step) => levelDrillsIn(registry.get(step.node.type), step),
          registry
        )
      : { levels: [], followed: undefined };
    showLevels(levels);
    if (followed !== undefined && followed !== top) {
      useFormStore.getState().setActive(formId, toFieldAddress(followed));
    }
  });
  useEffect(() => {
    keepLevelsThroughSave();
  }, [fieldSeedKey]);
  const [failure, setFailure] = useState<{
    formId: FormId;
    message: string;
  } | null>(null);
  const saveFailure = failure?.formId === formId ? failure.message : null;
  const setSaveFailure = useCallback(
    (message: string | null) =>
      setFailure(message === null ? null : { formId, message }),
    [formId]
  );

  const discardNewDocument = useMemo(
    () =>
      onDiscardNew
        ? () => {
            readFormStore().discardStoredDraft(formId);
            onDiscardNew();
          }
        : undefined,
    [onDiscardNew, formId]
  );

  const formScope = useMemo(
    () => ({
      formId,
      path,
      collection,
      onSave: onSave ?? null,
      seedKey,
      fieldSeedKey,
      levelReseeds,
      reseedFields,
      saveFailure,
      setSaveFailure,
      view,
      discardEdits: discardNewDocument ?? discardEdits,
      hooks: formHooks,
      staleDraft: staleDraftActions,
    }),
    [
      formId,
      path,
      collection,
      onSave,
      seedKey,
      fieldSeedKey,
      levelReseeds,
      reseedFields,
      saveFailure,
      setSaveFailure,
      view,
      discardEdits,
      discardNewDocument,
      formHooks,
      staleDraftActions,
    ]
  );

  return (
    <FormScopeContext value={formScope}>
      <UploadFormContext value={uploadForm}>
        <RhfFormProvider {...methods}>
          <>{children}</>
          <MediaPickerHost />
        </RhfFormProvider>
      </UploadFormContext>
    </FormScopeContext>
  );
}
