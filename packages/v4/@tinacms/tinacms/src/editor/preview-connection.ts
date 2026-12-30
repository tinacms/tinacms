import {
  hashKey,
  type QueryClient,
  useQueryClient,
} from '@tanstack/react-query';
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { get } from 'react-hook-form';
import type { DocumentEntry } from '../core/content/contract';
import { type FieldAddress, toFieldAddress } from '../core/field/address';
import type { FieldRegistry } from '../core/field/registry';
import { documentValuesOf } from '../core/form/document-values';
import {
  collectReferences,
  type ReferenceTarget,
  resolveReferences,
} from '../core/form/references';
import { invariant } from '../core/invariant';
import { documentShapeOf, TEMPLATE_KEY } from '../core/schema/children';
import type {
  CollectionSchema,
  DocumentShape,
  TinaDocument,
} from '../core/schema/types';
import {
  type FormId,
  type FormStore,
  type FormValues,
  formStatus,
  isEdited,
  toDocument,
  toFormId,
  useFormStore,
} from '../form/form-store';
import {
  isActivateMessage,
  isDocumentsMessage,
  isReadyMessage,
  type Mark,
  outlineMessage,
  valuesMessage,
} from '../preview/protocol';
import {
  CONTENT_STALE_TIME,
  contentKeys,
  useCurrentBranch,
} from './content-queries';
import { fieldsAlong } from './form-view-state';
import {
  useFieldRegistry,
  useOptionalContentSlice,
  useSchemaCollections,
} from './hooks';
import {
  CARD_SELECTOR,
  cardAddressOf,
  FORM_ROOT_SELECTOR,
  formIdOf,
  listOf,
} from './outline-markup';
import {
  collectionOfPath,
  type DocumentRef,
  decidePlacement,
  findCrossing,
  type ReferenceStep,
} from './preview-activate';
import { createFollower, type Follower } from './preview-follow';

export type { DocumentRef, ReferenceStep } from './preview-activate';

export interface PreviewConnectionOptions {
  targetOrigin?: string;
  /** The document the form shows, if any. */
  open?: DocumentRef | null;
  /** The reference step the form shows on top of `open`, if any. */
  step?: ReferenceStep | null;
  /** Whether the current route shows the preview. The connection only navigates while it does. */
  showsPreview?: boolean;
  /** Whether the route is Nothing to edit. */
  onPage?: boolean;
  /** Opens `target` as the form's document, with `step` as its way back. */
  onOpen?: (target: DocumentRef, step: ReferenceStep | null) => void;
  onNothingToEdit?: () => void;
  /** Called once for each accepted `tina:activate` message, before the field opens. */
  onActivate?: () => void;
  /**
   * Called once with the `url` of each `tina:ready` / `tina:documents` from the
   * preview window whose url is on the sender's own origin. Runs even when that
   * origin isn't `targetOrigin`; nothing else in the handler does.
   */
  onPageUrl?: (url: string) => void;
}

interface Persistent {
  follower: Follower;
  warned: Set<string>;
  click: number;
  follow: number;
  lastOutline: string | null;
  /** The reference reads that will publish when they end, by query hash. */
  reading: Set<string>;
  /** The latest render's publisher, so a read that ends late uses the current branch. */
  publishAll: () => void;
  frame: number | null;
  /** A `focusout` happened, so the next frame checks whether focus left the form. */
  checkFocusLeft: boolean;
  /** The latest render's outline sender, so a frame that fires after a re-render reads the new step. */
  sendOutline: (force: boolean) => void;
  /** The last element that took focus inside a document form. A card's outline derives from it. */
  lastFormFocus: Element | null;
  /** The page has said ready, so it can tell which document each value is for. */
  heard: boolean;
}

type Deps = {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  targetOrigin: string;
  collections: CollectionSchema[];
  registry: FieldRegistry;
  content: ReturnType<typeof useOptionalContentSlice>;
  queryClient: QueryClient;
  branch: string | undefined;
  options: PreviewConnectionOptions;
  persistent: Persistent;
};

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

function createHandlers(deps: Deps) {
  const {
    iframeRef,
    targetOrigin,
    collections,
    registry,
    content,
    queryClient,
    branch,
    options,
    persistent,
  } = deps;
  const open = options.open ?? null;
  const step = options.step ?? null;
  const showing = options.showsPreview ?? true;
  const target = () => iframeRef.current?.contentWindow ?? null;
  const post = (message: unknown) => {
    if (persistent.heard) target()?.postMessage(message, targetOrigin);
  };
  const forms = () => useFormStore.getState().forms;
  const follower = () => persistent.follower;

  const collectionFor = (path: string): CollectionSchema | undefined => {
    const named =
      open?.path === path
        ? open.collection
        : step?.from.path === path
          ? step.from.collection
          : undefined;
    return (
      collections.find((collection) => collection.name === named) ??
      collectionOfPath(path, collections)
    );
  };

  const shapeFor = (
    path: string,
    values: FormValues | undefined
  ): DocumentShape | undefined => {
    const collection = collectionFor(path);
    if (!(collection && values)) return undefined;
    return documentShapeOf(collection, toDocument(values)[TEMPLATE_KEY]);
  };

  const warnOnce = (key: string, message: string) => {
    if (persistent.warned.has(key)) return;
    persistent.warned.add(key);
    console.warn(message);
  };

  // The form holds rich-text anchor data beside the tree; the page reads the document.
  const documentOf = (
    values: FormValues,
    collection: DocumentShape | undefined,
    path: string
  ): TinaDocument =>
    collection
      ? documentValuesOf(toDocument(values), collection.fields, {
          registry,
          documentPath: path,
        })
      : toDocument(values);

  const cachedDocument = ({ collection, path }: ReferenceTarget) =>
    queryClient.getQueryData<DocumentEntry | null>(
      contentKeys.document(collection, path, branch)
    )?.document;

  // A form that moved with a branch switch can have no file on the new branch.
  // Without unsaved edits, the preview drops it, as an ordinary switch does.
  const dropIfGone = ({ collection, path }: ReferenceTarget) => {
    const formId = toFormId(path);
    const { moved, forms, removeForm } = useFormStore.getState();
    const scope = forms[formId];
    if (!moved[formId] || formStatus(scope) === 'dirty') return;
    if (isEdited(scope) && scope.isNew) return;
    const key = contentKeys.document(collection, path, branch);
    if (queryClient.getQueryData(key) === null) removeForm(formId);
  };

  // A referenced document's live form wins over its saved copy.
  const resolveReference = (reference: ReferenceTarget) => {
    dropIfGone(reference);
    const live = forms()[toFormId(reference.path)];
    if (!live) return cachedDocument(reference);
    const collection = collections.find(
      (each) => each.name === reference.collection
    );
    const shape = collection
      ? documentShapeOf(collection, toDocument(live.values)[TEMPLATE_KEY])
      : undefined;
    return documentOf(live.values, shape, reference.path);
  };

  const resolved = (
    collection: DocumentShape,
    values: FormValues,
    path: string
  ): TinaDocument =>
    resolveReferences(
      documentOf(values, collection, path),
      collection.fields,
      collections,
      resolveReference
    );

  const warmReferences = (
    collection: DocumentShape,
    values: FormValues,
    path: string
  ) => {
    if (!content) return;
    for (const reference of collectReferences(
      documentOf(values, collection, path),
      collection.fields,
      collections
    )) {
      const key = contentKeys.document(
        reference.collection,
        reference.path,
        branch
      );
      // Test the cache entry, not the document: a null is a cached answer. A failed read is retried.
      // A read that another caller started is awaited too, to publish its result.
      if (queryClient.getQueryState(key)?.status === 'success') continue;
      const read = hashKey(key);
      if (persistent.reading.has(read)) continue;
      persistent.reading.add(read);
      queryClient
        .fetchQuery({
          queryKey: key,
          queryFn: () => content.get(reference.collection, reference.path),
          staleTime: CONTENT_STALE_TIME,
        })
        .then(() => persistent.publishAll())
        .catch((cause: unknown) => {
          let reason: string;
          if (cause instanceof Error) {
            reason = cause.message;
          } else {
            reason = String(cause);
          }
          console.warn(
            `Tina could not read "${reference.path}" from the "${reference.collection}" collection, so the preview keeps its path. ${reason}`
          );
        })
        .finally(() => persistent.reading.delete(read));
    }
  };

  const publish = (path: string, documentName: string | undefined) => {
    const scope = forms()[toFormId(path)];
    const collection = shapeFor(path, scope?.values);
    if (!(collection && scope)) return;
    post(valuesMessage(resolved(collection, scope.values, path), documentName));
    warmReferences(collection, scope.values, path);
  };

  // The document an older page, which declares nothing, is fed.
  const fed = (): DocumentRef | null => (step ? step.from : open);

  // The forms whose values the page shows: what it declares or is fed, and the
  // documents those reference.
  const shownPaths = (): Set<string> => {
    const declared = follower().declared();
    const feed = fed();
    const paths = declared.length
      ? declared.map((d) => d.path)
      : feed
        ? [feed.path]
        : [];
    const shown = new Set(paths);
    for (const path of paths) {
      const values = forms()[toFormId(path)]?.values;
      const collection = shapeFor(path, values);
      if (!(collection && values)) continue;
      for (const reference of collectReferences(
        documentOf(values, collection, path),
        collection.fields,
        collections
      )) {
        shown.add(reference.path);
      }
    }
    return shown;
  };

  const shownFormChanged = (
    next: ReturnType<typeof forms>,
    before: ReturnType<typeof forms>
  ) => {
    const changed = Object.keys({ ...next, ...before }).filter(
      (key) => next[toFormId(key)]?.values !== before[toFormId(key)]?.values
    );
    if (changed.length === 0) return false;
    const shown = shownPaths();
    return changed.some((key) => shown.has(key));
  };

  function publishAll() {
    const declared = follower().declared();
    if (declared.length > 0) {
      for (const { path } of declared) publish(path, path);
      return;
    }
    const feed = fed();
    if (feed) publish(feed.path, undefined);
  }

  const markFor = (
    entry: { formId: string; address: FieldAddress } | null
  ): (Mark & { name: string }) | null => {
    if (!entry) return null;
    const path = String(entry.formId);
    const declared = follower().declared();
    const crossing = step && open?.path === path ? step.prefix : undefined;
    let mark: Mark | null = null;
    if (declared.length > 0) {
      if (declared.some((d) => d.path === path)) {
        mark = { address: entry.address, document: path };
      } else if (
        crossing &&
        step &&
        declared.some((d) => d.path === step.from.path)
      ) {
        mark = {
          address: `${crossing}.${entry.address}`,
          document: step.from.path,
        };
      }
    } else if (fed()?.path === path) {
      mark = { address: entry.address };
    } else if (crossing) {
      mark = { address: `${crossing}.${entry.address}` };
    }
    if (!mark) return null;
    const values = forms()[toFormId(path)]?.values;
    const collection = shapeFor(path, values);
    const label =
      collection && values
        ? fieldsAlong(
            entry.address,
            collection.fields,
            (address) => get(values, address),
            registry
          ).at(-1)?.label
        : undefined;
    return {
      ...mark,
      name: label ?? entry.address.split('.').at(-1) ?? entry.address,
    };
  };

  const returnedCard = (
    active: NonNullable<FormStore['active']>
  ): { formId: FormId; address: FieldAddress } | null => {
    if (active.source === 'page') return null;
    const root = [...document.querySelectorAll(FORM_ROOT_SELECTOR)].find(
      (candidate) => formIdOf(candidate) === active.formId
    );
    if (!root) return null;
    for (const card of root.querySelectorAll(CARD_SELECTOR)) {
      const address = cardAddressOf(card);
      if (address === null || listOf(address) !== active.address) continue;
      const ringed = [...card.children].some(
        (child) =>
          child.getAttribute('data-slot') === 'list-card-item' &&
          child.hasAttribute('data-active')
      );
      if (ringed) {
        return { formId: active.formId, address: toFieldAddress(address) };
      }
    }
    return null;
  };

  const focusedCard = (active: NonNullable<FormStore['active']>) => {
    const focused = persistent.lastFormFocus;
    if (!focused?.isConnected) return null;
    const card = focused.closest(CARD_SELECTOR);
    const address = card && cardAddressOf(card);
    const root = focused.closest(FORM_ROOT_SELECTOR);
    if (!(address && root && formIdOf(root) === active.formId)) return null;
    if (listOf(address) !== active.address) return null;
    return { formId: active.formId, address: toFieldAddress(address) };
  };

  // Focus has left the form: it sits on <body>, in the preview frame, or in an
  // element outside the form that is not a popup opened from one of its cards.
  const focusLeftForm = (): boolean => {
    const focused = persistent.lastFormFocus;
    const current = document.activeElement;
    if (!focused || !current) return false;
    if (current === document.body || current instanceof HTMLIFrameElement) {
      return true;
    }
    const root = focused.closest(FORM_ROOT_SELECTOR);
    if (current.closest(FORM_ROOT_SELECTOR)) return false;
    const openers = root
      ? root.querySelectorAll(
          `${CARD_SELECTOR} [aria-expanded="true"][aria-controls]`
        )
      : [];
    for (const opener of openers) {
      const popup = document.getElementById(
        opener.getAttribute('aria-controls') ?? ''
      );
      if (popup?.contains(current)) return false;
    }
    return true;
  };

  const outline = () => {
    const { active, hovered } = useFormStore.getState();
    const onCard = active
      ? (focusedCard(active) ?? returnedCard(active) ?? active)
      : active;
    const activeMark = markFor(onCard);
    const hoveredMark = markFor(hovered);
    return outlineMessage(
      hoveredMark && {
        address: hoveredMark.address,
        document: hoveredMark.document,
      },
      activeMark
    );
  };

  const sendOutline = (force: boolean) => {
    const message = outline();
    const serialised = JSON.stringify(message);
    if (!force && serialised === persistent.lastOutline) return;
    persistent.lastOutline = serialised;
    post(message);
  };

  const scheduleOutline = () => {
    if (persistent.frame !== null) return;
    persistent.frame = requestAnimationFrame(() => {
      persistent.frame = null;
      if (persistent.checkFocusLeft) {
        persistent.checkFocusLeft = false;
        if (focusLeftForm()) persistent.lastFormFocus = null;
      }
      persistent.sendOutline(false);
    });
  };

  const fetchDocument = async (ref: DocumentRef): Promise<boolean> => {
    const key = contentKeys.document(ref.collection, ref.path, branch);
    let entry: DocumentEntry | null | undefined;
    if (content) {
      try {
        entry = await queryClient.fetchQuery({
          queryKey: key,
          queryFn: () => content.get(ref.collection, ref.path),
          staleTime: CONTENT_STALE_TIME,
        });
      } catch (cause) {
        let reason: string;
        if (cause instanceof Error) {
          reason = cause.message;
        } else {
          reason = String(cause);
        }
        warnOnce(
          ref.path,
          `Tina could not read "${ref.path}" from the "${ref.collection}" collection, so the form stays where it is. ${reason}`
        );
        return false;
      }
    }
    if (!entry) {
      warnOnce(
        ref.path,
        `Tina found no document at "${ref.path}", so the form stays where it is.`
      );
      return false;
    }
    return true;
  };

  // True at once when the form or the cache holds the document, so a click does
  // not wait on a read it does not need.
  const ensureDocument = (ref: DocumentRef): true | Promise<boolean> => {
    if (forms()[toFormId(ref.path)]) return true;
    const cached = queryClient.getQueryData<DocumentEntry | null>(
      contentKeys.document(ref.collection, ref.path, branch)
    );
    if (cached) return true;
    return fetchDocument(ref);
  };

  const refOf = (path: string): DocumentRef | null => {
    const collection = collectionFor(path);
    if (!collection) {
      warnOnce(
        path,
        `No collection owns "${path}", so the preview cannot open it.`
      );
      return null;
    }
    return { collection: collection.name, path };
  };

  const followOpen = async (path: string) => {
    const token = ++persistent.follow;
    const click = persistent.click;
    if (open?.path === path && !step) return;
    const ref = refOf(path);
    if (!ref) return;
    const ready = ensureDocument(ref);
    if (ready !== true && !(await ready)) return;
    if (token !== persistent.follow || click !== persistent.click) return;
    options.onOpen?.(ref, null);
  };

  const valuesOf = (ref: DocumentRef): Record<string, unknown> | undefined =>
    forms()[toFormId(ref.path)]?.values ?? cachedDocument(ref);

  const activate = async (
    address: string,
    documentName: string | undefined
  ) => {
    if (!showing) return;
    options.onActivate?.();
    const token = ++persistent.click;
    const main = follower().main();
    const clickedPath = documentName ?? main ?? fed()?.path;
    if (!clickedPath) return;
    const clicked = refOf(clickedPath);
    if (!clicked) return;
    const clickedReady = ensureDocument(clicked);
    if (clickedReady !== true && !(await clickedReady)) return;
    if (token !== persistent.click) return;
    const values = valuesOf(clicked);
    const collection = shapeFor(clicked.path, values);
    if (!(collection && values)) return;
    const crossing = findCrossing(
      address,
      collection.fields,
      (path) => get(values, path),
      collections
    );
    const targetRef = crossing
      ? { collection: crossing.target.collection, path: crossing.target.path }
      : clicked;
    const targetAddress = crossing ? crossing.rest : address;
    const placement = decidePlacement({
      target: targetRef,
      clicked,
      crossing,
      open,
      base: step ? step.from : open,
      main,
    });
    if (placement.kind === 'open') {
      const targetReady = ensureDocument(placement.target);
      if (targetReady !== true && !(await targetReady)) return;
      if (token !== persistent.click) return;
      options.onOpen?.(placement.target, placement.step);
    }
    persistent.lastFormFocus = null;
    useFormStore
      .getState()
      .setActive(
        toFormId(
          placement.kind === 'open' ? placement.target.path : targetRef.path
        ),
        toFieldAddress(targetAddress),
        { source: 'page' }
      );
    scheduleOutline();
  };

  return {
    onMessage: (event: MessageEvent) => {
      const source = target();
      if (!source || event.source !== source) return;
      const data: unknown = event.data;
      if (
        (isReadyMessage(data) || isDocumentsMessage(data)) &&
        data.url !== undefined &&
        originOf(data.url) === event.origin
      ) {
        options.onPageUrl?.(data.url);
      }
      if (event.origin !== targetOrigin) return;
      if (isReadyMessage(data) || isDocumentsMessage(data)) {
        persistent.heard = true;
        const context = { showing, onPage: options.onPage ?? false };
        if (isDocumentsMessage(data) || data.documents !== undefined) {
          follower().update(data.documents ?? [], data.url, context);
        } else if (data.url !== undefined) {
          follower().clear(data.url);
        }
        if (follower().main() === null) persistent.follow += 1;
        publishAll();
        sendOutline(true);
      } else if (isActivateMessage(data)) {
        void activate(data.address, data.document);
      }
    },
    onStore: (
      state: ReturnType<typeof useFormStore.getState>,
      previous: ReturnType<typeof useFormStore.getState>
    ) => {
      if (shownFormChanged(state.forms, previous.forms)) publishAll();
      if (
        state.active !== previous.active ||
        state.hovered !== previous.hovered
      ) {
        scheduleOutline();
        return;
      }
      const activeForm = state.active?.formId;
      if (
        activeForm !== undefined &&
        state.forms[activeForm]?.values !== previous.forms[activeForm]?.values
      ) {
        scheduleOutline();
      }
    },
    resync: () => {
      persistent.click += 1;
      follower().cancel();
      publishAll();
      sendOutline(true);
    },
    onFocusIn: (event: FocusEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(FORM_ROOT_SELECTOR)
      ) {
        persistent.lastFormFocus = event.target;
      }
      scheduleOutline();
    },
    onFocusOut: () => {
      persistent.checkFocusLeft = true;
      scheduleOutline();
    },
    sendOutline,
    followOpen,
    publishAll,
  };
}

type Handlers = ReturnType<typeof createHandlers>;

/**
 * Connects the preview frame to the form store. It lives with the frame, which
 * outlives any one document, so it reads forms from the store and takes the
 * routing it cannot see as options.
 */
export function usePreviewConnection(
  iframeRef: RefObject<HTMLIFrameElement | null>,
  options: PreviewConnectionOptions = {}
): void {
  const targetOrigin = options.targetOrigin ?? window.origin;
  invariant(
    targetOrigin !== '*',
    'preview-target-origin-wildcard',
    "targetOrigin must name the preview's origin — never '*'."
  );
  const collections = useSchemaCollections();
  const registry = useFieldRegistry();
  const content = useOptionalContentSlice();
  const queryClient = useQueryClient();
  const branch = useCurrentBranch();

  const handlers = useRef<Handlers | null>(null);
  const held = useRef<Persistent | null>(null);
  held.current ??= {
    follower: createFollower({
      open: (path) => void handlers.current?.followOpen(path),
      nothingToEdit: () => latestOptions.current.onNothingToEdit?.(),
    }),
    warned: new Set(),
    click: 0,
    follow: 0,
    lastOutline: null,
    reading: new Set(),
    publishAll: () => {},
    frame: null,
    heard: false,
    lastFormFocus: null,
    checkFocusLeft: false,
    sendOutline: () => {},
  };
  const persistent = held.current;
  const latestOptions = useRef(options);
  latestOptions.current = options;
  handlers.current = createHandlers({
    iframeRef,
    targetOrigin,
    collections,
    registry,
    content,
    queryClient,
    branch,
    options,
    persistent,
  });
  persistent.sendOutline = handlers.current.sendOutline;
  persistent.publishAll = handlers.current.publishAll;

  useEffect(() => {
    const onMessage = (event: MessageEvent) =>
      handlers.current?.onMessage(event);
    const onFocusIn = (event: FocusEvent) => handlers.current?.onFocusIn(event);
    const onFocusOut = () => handlers.current?.onFocusOut();
    window.addEventListener('message', onMessage);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    const unsubscribe = useFormStore.subscribe((state, previous) =>
      handlers.current?.onStore(state, previous)
    );
    return () => {
      window.removeEventListener('message', onMessage);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      unsubscribe();
      persistent.follower.dispose();
      if (persistent.frame !== null) cancelAnimationFrame(persistent.frame);
      persistent.frame = null;
    };
  }, [persistent]);

  const showing = options.showsPreview ?? true;
  useLayoutEffect(() => {
    persistent.follower.setShowing(showing);
    if (!showing) persistent.follow += 1;
  }, [persistent, showing]);

  const openPath = options.open?.path;
  const stepFrom = options.step?.from.path;
  const stepPrefix = options.step?.prefix;
  useEffect(() => {
    handlers.current?.resync();
  }, [openPath, stepFrom, stepPrefix, collections, branch]);
}
