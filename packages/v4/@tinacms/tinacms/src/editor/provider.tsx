import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from '@tinacms/ui/components/toast';
import {
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { get, FormProvider as RhfFormProvider, useForm } from 'react-hook-form';
import type { ResolvedConfig } from '../config';
import { authSliceOf } from '../core/auth/slice';
import { currentBranchOf } from '../core/branch/contract';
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
  type FormValues,
  baseOf,
  formStatus,
  isEdited,
  offeredCopies,
  readFormStore,
  readOpeningScope,
  syncDrafts,
  toDocument,
  toFormId,
  toFormValues,
  useFormStore,
  useHoldsDocument,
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

// The document under the mounted fields. It decides only when the fields mount
// again. Their values always come from the store.
interface SeededOn {
  formId: FormId;
  base: FormValues;
}

const receiveDocument = (
  seededOn: { current: SeededOn | null },
  formId: FormId,
  ingested: TinaDocument,
  equal: ReturnType<typeof fieldEqualityFor>,
  collectionName: string,
  passed: boolean,
  seedFields: (values: TinaDocument, from: 'opened' | 'taken' | 'saved') => void
) => {
  const store = readFormStore();
  const before = store.forms[formId];
  const seeded = seededOn.current;
  const opened = seeded?.formId !== formId || !before;
  store.registerForm(formId, toFormValues(ingested), equal, {
    opening: opened,
    passed,
  });
  store.registerCollection(formId, collectionName);
  const after = readFormStore().forms[formId];
  if (!after) return;
  const base = baseOf(after);
  if (!seeded) {
    seededOn.current = { formId, base };
    return;
  }
  // A form that is not in the store loses its errors.
  if (opened) {
    return seedFields(toDocument(after.values), before ? 'opened' : 'taken');
  }
  if (after.values !== before.values) {
    return seedFields(toDocument(after.values), 'taken');
  }
  const { received } = after;
  if (!received || !valuesEqual(received, base, equal)) return;
  if (valuesEqual(base, seeded.base, equal)) return;
  // Typed text, and other parser keys for the same rich text (ADR-009 §5), keep the
  // fields mounted.
  const staysMounted =
    formStatus(after) === 'dirty' ||
    JSON.stringify(received) !== JSON.stringify(after.values);
  if (staysMounted) seededOn.current = { formId, base };
  else seedFields(toDocument(after.values), 'saved');
};

const discardFormEdits = (
  formId: FormId,
  ingested: TinaDocument,
  passed: boolean,
  equal: ReturnType<typeof fieldEqualityFor>,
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
  store.discardEdits(formId);
  store.registerForm(formId, toFormValues(ingested), equal, {
    opening: false,
    passed,
  });
  resetForm(toDocument(readFormStore().forms[formId]?.values ?? {}));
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
  resetForm: (values: TinaDocument, options?: { keepErrors?: boolean }) => void,
  dropUploadTargets: () => void,
  collectionName: string,
  passed: boolean,
  followSaved: (values: TinaDocument | null) => void
) {
  const reseeds = useRef(0);
  const seededOn = useRef<SeededOn | null>(null);
  const [seedKey, setSeedKey] = useState(() => `${formId}#${reseeds.current}`);
  const view = useFormViewStore(formId);
  const dropFieldTargets = useCallback(() => {
    dropUploadTargets();
    view.getState().closePicker();
  }, [dropUploadTargets, view]);
  const advanceSeedKey = useCallback(
    (seededFormId: FormId) => {
      const scope = readFormStore().forms[seededFormId];
      if (scope) {
        seededOn.current = { formId: seededFormId, base: baseOf(scope) };
      }
      reseeds.current += 1;
      view.getState().reset();
      setSeedKey(`${seededFormId}#${reseeds.current}`);
    },
    [view]
  );

  const holds = useHoldsDocument(formId);
  const base = useFormStore((state) => {
    const scope = state.forms[formId];
    return scope && baseOf(scope);
  });
  const receive = useEffectEvent(() =>
    receiveDocument(
      seededOn,
      formId,
      ingested,
      equal,
      collectionName,
      passed,
      (values, from) => {
        followSaved(from === 'saved' ? values : null);
        resetForm(values, { keepErrors: from === 'opened' });
        advanceSeedKey(formId);
        if (from !== 'saved') dropFieldTargets();
      }
    )
  );
  useEffect(() => receive(), [formId, userId, ingested, equal, collectionName]);
  // Runs when the form can take a document that waits, or a save moves its baseline.
  // After a branch change, the form waits for the document of the new branch.
  useEffect(() => {
    const scope = readFormStore().forms[formId];
    if (!scope) return;
    const { received } = scope;
    // Another provider on this path owns the last document.
    if (
      passed &&
      received &&
      !valuesEqual(received, toFormValues(ingested), equal)
    ) {
      return;
    }
    receive();
  }, [formId, holds, base]);

  const discardEdits = useCallback(() => {
    const { showLevels, resetReveal } = view.getState();
    showLevels([]);
    resetReveal();
    discardFormEdits(
      formId,
      ingested,
      passed,
      equal,
      resetForm,
      advanceSeedKey,
      dropFieldTargets
    );
  }, [
    formId,
    ingested,
    passed,
    equal,
    resetForm,
    advanceSeedKey,
    dropFieldTargets,
    view,
  ]);

  return {
    seedKey,
    advanceSeedKey,
    discardEdits,
    dropFieldTargets,
    view,
    base,
  };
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

// A page's state update and this one render together, and the effects that receive
// the document run before the one that resolves. The timer ends the wait when no
// render comes: the form unmounts, or a test's `act` holds the render back.
function useNextRender() {
  const waiting = useRef<(() => void)[]>([]);
  const [, render] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    for (const resolve of waiting.current.splice(0)) resolve();
  });
  return useCallback(
    () =>
      new Promise<void>((resolve) => {
        waiting.current.push(resolve);
        setTimeout(resolve, 100);
        render();
      }),
    []
  );
}

export function FormProvider({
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
  const opening = useMemo(() => {
    const scope = readOpeningScope(formId, toFormValues(ingested));
    return {
      values: scope ? toDocument(scope.values) : ingested,
      errors: nestFieldErrors(scope?.errors ?? {}),
    };
  }, [formId, userId]);
  const resolver = buildFormResolver(collection, registry, validators, formId);
  const methods = useForm<TinaDocument>({
    defaultValues: opening.values,
    errors: opening.errors,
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
  const followSaved = useCallback((values: TinaDocument | null) => {
    savedOver.current = values && (savedOver.current ?? values);
  }, []);
  const {
    seedKey,
    advanceSeedKey,
    discardEdits,
    dropFieldTargets,
    view,
    base,
  } = useSeededFormSync(
    formId,
    userId,
    ingested,
    equal,
    methods.reset,
    dropUploadTargets,
    collection.name,
    document !== undefined,
    followSaved
  );

  const waiting = useFormStore((state) => offeredCopies(state, formId));
  const staleDraftActions = useMemo(
    () =>
      buildStaleDraftActions(
        waiting,
        formId,
        base ? toDocument(base) : ingested,
        collection,
        equal,
        methods.reset,
        advanceSeedKey,
        dropFieldTargets
      ),
    [
      waiting,
      formId,
      base,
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
  const rendered = useNextRender();
  const [fieldReseeds, setFieldReseeds] = useState(0);
  const reseedFields = useCallback(
    () => setFieldReseeds((count) => count + 1),
    []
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
        rendered,
      }),
    [
      formId,
      methods,
      reseedFields,
      view,
      collection,
      registry,
      rememberSaved,
      rendered,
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
    savedOver.current = null;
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
      fieldReseeds,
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
      fieldReseeds,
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
