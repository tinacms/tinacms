import { isRecord } from '../../utils/is-record';
import type { DocumentEntry } from '../content/contract';
import type { SliceState, TinaStoreState } from '../plugin';
import type { TinaDocument } from '../schema/types';

export interface BranchInfo {
  name: string;
  protected?: boolean;
  /** The branch's pull request, when the provider knows of one. */
  pullRequestUrl?: string;
}

/**
 * Optional on a `content` provider. A provider that offers branches fills the
 * core `branch` slice from this; a provider without it shows no branch spot.
 */
export interface BranchSource {
  list(): Promise<BranchInfo[]>;
  /** The branch an editor sees when `branch.current` is unset. */
  defaultBranch(): Promise<string | undefined>;
  /**
   * Makes branch `name` from branch `from`. Resolves once the branch exists, with the name the
   * Data Layer gave it and, when it is not readable yet, a `ready` promise that settles when it is.
   * Rejects when the branch was not made.
   */
  create?(request: {
    name: string;
    from: string;
  }): Promise<{ name: string; ready?: Promise<void> }>;
  /** The branch slice's `saveToNewBranch`: one all-or-nothing request that makes the branch and writes the document. */
  saveToNewBranch?: BranchSlice['saveToNewBranch'];
}

/**
 * Why a create failed: `timeout` may still have made it, `exists` and `refused` are about the name,
 * `auth` is a signed-out session, `forbidden` no access, `network` no answer before sending.
 */
export const BRANCH_CREATE_FAILURES = [
  'timeout',
  'exists',
  'refused',
  'auth',
  'forbidden',
  'network',
  'other',
] as const;

export type BranchCreateFailure = (typeof BRANCH_CREATE_FAILURES)[number];

/** A provider's way to say why a create failed. Not public. */
export class BranchCreateError extends Error {
  constructor(
    message: string,
    readonly reason: BranchCreateFailure
  ) {
    super(message);
    this.name = 'BranchCreateError';
  }
}

export type BranchMode = 'local' | 'branches';

/**
 * The core `branch` slice (editorial-workflow.md). `current` is the only field
 * the store persists; every other field is rebuilt from the content provider.
 */
export interface BranchSlice {
  mode?: BranchMode;
  current?: string;
  /** The default branch name, shown while `current` is unset. */
  fallback?: string;
  list: string[];
  protected: string[];
  /** Branch name to pull request URL, for the branches that have one. */
  pullRequests: Record<string, string>;
  /**
   * Branches this session made whose `ready` rejected. They stay unswitchable until the page
   * reloads: the provider has no readiness check. Each name once. Never persisted.
   */
  unready: string[];
  /** Whether the branch list is being read, read, or failed to read. Absent until the first read starts. */
  listState?: BranchListState;
  switchTo: (name: string | undefined) => void;
  /** The branch being made by this session, if any. At most one. Never persisted. */
  creating?: BranchCreating;
  /** The last finished create, for the shell to act on. The shell clears it once handled. */
  createResult?: BranchCreateResult;
  /**
   * Makes branch `name` from `from` through the content provider and records `creating` and
   * `createResult`. Absent until a provider offers `branches.create`.
   */
  create?: (name: string, from: string) => void;
  /**
   * Makes branch `name` from `from` (the default branch when undefined) and
   * writes `value` to it in one request. All or nothing: when the server refuses,
   * no branch exists. A request that ended with no answer rejects with the code
   * `network` or a plain error, because the server may still finish the save.
   * Absent until a provider offers it.
   */
  saveToNewBranch?: (request: {
    name: string;
    from: string | undefined;
    collection: string;
    path: string;
    value: TinaDocument;
    /** The version on `from` that `value` started from. Absent with no version, or no `from`. */
    baseRef?: string;
  }) => Promise<DocumentEntry & { hookWarnings?: string[] }>;
}

export interface BranchCreating {
  name: string;
  from: string;
  /** `current` when the create started; the auto-switch only fires if it is still current. */
  startedOn: string | undefined;
  phase: 'making' | 'preparing';
}

export interface BranchCreateResult {
  name: string;
  from: string;
  /** `current` when the create started; the auto-switch only fires if it is still current. */
  startedOn: string | undefined;
  outcome: 'ready' | 'unready' | 'failed';
  failure?: BranchCreateFailure;
}

type SaveToNewBranch = NonNullable<BranchSlice['saveToNewBranch']>;

const isSaveToNewBranch = (value: unknown): value is SaveToNewBranch =>
  typeof value === 'function';

export type BranchListState = 'loading' | 'ready' | 'failed';

const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((name) => typeof name === 'string');

const optionalString = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;

const creatingOf = (value: unknown): BranchCreating | undefined => {
  if (!isRecord(value)) return undefined;
  const { name, from, startedOn, phase } = value;
  if (typeof name !== 'string' || typeof from !== 'string') return undefined;
  if (phase !== 'making' && phase !== 'preparing') return undefined;
  return { name, from, startedOn: optionalString(startedOn), phase };
};

const isFailure = (value: unknown): value is BranchCreateFailure =>
  BRANCH_CREATE_FAILURES.some((failure) => failure === value);

const createResultOf = (value: unknown): BranchCreateResult | undefined => {
  if (!isRecord(value)) return undefined;
  const { name, from, startedOn, outcome, failure } = value;
  if (typeof name !== 'string' || typeof from !== 'string') return undefined;
  if (outcome !== 'ready' && outcome !== 'unready' && outcome !== 'failed') {
    return undefined;
  }
  return {
    name,
    from,
    startedOn: optionalString(startedOn),
    outcome,
    ...(isFailure(failure) ? { failure } : {}),
  };
};

const pullRequestsOf = (value: unknown): Record<string, string> => {
  if (!isRecord(value)) return {};
  const urls: Record<string, string> = {};
  for (const [name, url] of Object.entries(value)) {
    if (typeof url === 'string' && url) urls[name] = url;
  }
  return urls;
};

export const branchSliceOf = (
  state: TinaStoreState
): BranchSlice | undefined => {
  const slice: SliceState | undefined = state.branch;
  if (!slice) return undefined;
  const {
    switchTo,
    list,
    protected: protectedNames,
    mode,
    saveToNewBranch,
    create,
  } = slice;
  if (typeof switchTo !== 'function') return undefined;
  if (!isNames(list) || !isNames(protectedNames)) return undefined;
  return {
    mode: mode === 'local' || mode === 'branches' ? mode : undefined,
    current: optionalString(slice.current),
    fallback: optionalString(slice.fallback),
    list,
    protected: protectedNames,
    pullRequests: pullRequestsOf(slice.pullRequests),
    unready: isNames(slice.unready) ? slice.unready : [],
    listState:
      slice.listState === 'loading' ||
      slice.listState === 'ready' ||
      slice.listState === 'failed'
        ? slice.listState
        : undefined,
    switchTo: (name) => switchTo(name),
    creating: creatingOf(slice.creating),
    createResult: createResultOf(slice.createResult),
    create:
      typeof create === 'function'
        ? (name, from) => create(name, from)
        : undefined,
    saveToNewBranch: isSaveToNewBranch(saveToNewBranch)
      ? (request) => saveToNewBranch(request)
      : undefined,
  };
};

/**
 * The branch edits read from and write to, or undefined for the default.
 * `switchTo` stores undefined when the pick is the default branch, so the
 * default has one cache key and one draft key.
 */
export const currentBranchOf = (state: TinaStoreState): string | undefined => {
  const { current } = state.branch ?? {};
  return typeof current === 'string' && current ? current : undefined;
};

/** The branch edits go to when it is protected and the branch list is ready, else undefined. */
export const protectedBranchOf = (
  state: TinaStoreState
): string | undefined => {
  const slice = branchSliceOf(state);
  if (slice?.mode !== 'branches' || slice.listState !== 'ready') {
    return undefined;
  }
  const name = slice.current ?? slice.fallback;
  return name !== undefined && slice.protected.includes(name)
    ? name
    : undefined;
};
