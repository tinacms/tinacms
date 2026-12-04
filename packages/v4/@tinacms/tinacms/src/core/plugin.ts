import type { StoreApi } from 'zustand';
import type {
  FieldDescriptor,
  FieldMeasure,
  ValidatorFactory,
} from './field/contract';
import type { FormHookFactory, ServerHookFactory } from './form/hooks';
import { invariant } from './invariant';
import type { MediaManifest } from './media/contract';
import type {
  SearchFields,
  SearchIndexProvider,
} from './search/index-contract';
import type { RouteHandler } from './route/contract';
import type { AdminScreen } from './screen/contract';
import type { SlotContributions } from './slot/contract';

export type Capability =
  | 'field'
  | 'validator'
  | 'hooks'
  | 'content'
  | 'auth'
  | 'media'
  | 'search'
  | 'screen';

export const FIELD_CAPABILITY = 'field' as const satisfies Capability;

export const VALIDATOR_CAPABILITY = 'validator' as const satisfies Capability;

export const HOOKS_CAPABILITY = 'hooks' as const satisfies Capability;

export const AUTH_CAPABILITY = 'auth' as const satisfies Capability;

export const SCREEN_CAPABILITY = 'screen' as const satisfies Capability;

// TODO(v4): derive this list from per-capability descriptors.
export const SINGLETON_SLICE_CAPABILITIES = [
  'auth',
  'content',
  'media',
  'search',
] as const satisfies readonly Capability[];

export type SingletonSliceCapability =
  (typeof SINGLETON_SLICE_CAPABILITIES)[number];

export const isSingletonSliceCapability = (
  value: string
): value is SingletonSliceCapability =>
  (SINGLETON_SLICE_CAPABILITIES as readonly string[]).includes(value);

export interface FieldProvision {
  type: string;
  contractVersion: number;
  /**
   * How `required`, `min` and `max` read this field type's stored value on the
   * Backend, where no field descriptor loads (ADR-028 §9). Pure functions with
   * no client import. A type whose stored value reads the same as its editor
   * value declares nothing.
   */
  stored?: {
    isEmpty?: (value: unknown) => boolean;
    measure?: (value: unknown) => FieldMeasure | null;
    /**
     * An absent value still has children to check, as the form's `{}` for an
     * absent object does. Only a field that holds one object sets it.
     */
    childrenWhenAbsent?: boolean;
  };
}

export type CapabilityOverride =
  | { capability: typeof FIELD_CAPABILITY; key: string }
  | { capability: typeof VALIDATOR_CAPABILITY; key: string }
  | { capability: typeof HOOKS_CAPABILITY; key: string }
  | { capability: typeof SCREEN_CAPABILITY; key: string }
  | { capability: SingletonSliceCapability };

export type TinaStoreState = Record<string, SliceState>;

export type SliceState = Record<string, unknown>;

export type SliceSet = (
  partial: Partial<SliceState> | ((current: SliceState) => Partial<SliceState>),
  replace?: boolean,
  action?: string
) => void;

/** What the store passes a slice from the config. A slice that needs none ignores it. */
export interface SliceConfig {
  rpcUrl: string;
}

export type ClientSlice = (
  set: SliceSet,
  get: StoreApi<TinaStoreState>['getState'],
  config?: SliceConfig
) => SliceState;

export interface ClientSegment {
  field?: FieldDescriptor;
  /**
   * One `ValidatorFactory` for each name the manifest declares in
   * `validators`. A name the manifest does not declare, or a declared name
   * with no factory here, throws at boot.
   */
  validators?: Record<string, ValidatorFactory>;
  /**
   * One `FormHookFactory` for each name the manifest declares in `hooks`.
   * Same rules as `validators`.
   */
  hooks?: Record<string, FormHookFactory>;
  slice?: ClientSlice;
  /**
   * One slice for each singleton capability the manifest provides, for a
   * plugin that provides more than one. Each mounts at its capability key.
   * Set `slice` or `slices`, never both.
   */
  slices?: Partial<Record<SingletonSliceCapability, ClientSlice>>;
  screens?: AdminScreen[];
  slots?: SlotContributions;
}

export type ServerOp = (input: never) => Promise<unknown>;

export interface ServerSegment {
  [op: string]:
    | ServerOp
    | Record<string, ServerHookFactory>
    | Record<string, ValidatorFactory>
    | Record<string, RouteHandler>
    | SearchIndexProvider;
  /**
   * One `ServerHookFactory` for each name the manifest declares in
   * `serverHooks`. Reserved: it is never routed as an op.
   */
  hooks?: Record<string, ServerHookFactory>;
  /**
   * One `ValidatorFactory` for each name the manifest declares in
   * `validators`. Reserved: it is never routed as an op (ADR-028 §9).
   */
  validators?: Record<string, ValidatorFactory>;
  /**
   * On a `content` provider: the branch a save writes to, given the branch the
   * caller sent. Reserved: it is never routed as an op.
   */
  resolveBranch?: (branch: string | undefined) => Promise<string | undefined>;
  /**
   * On a `search` provider: the index writes core calls in-process. Reserved: it is never routed as an op.
   */
  searchIndex?: SearchIndexProvider;
  /**
   * One `publicRoute()` handler for each name the manifest declares in
   * `routes` (ADR-007). Reserved: it is never routed as an op.
   */
  routes?: Record<string, RouteHandler>;
}

export interface ResolvedServerSegment {
  manifest: PluginManifest;
  ops: ServerSegment;
}

export interface ResolvedSegment {
  manifest: PluginManifest;
  segment: ClientSegment;
}

export const resolveClientSegments = async (
  plugins: PluginManifest[]
): Promise<ResolvedSegment[]> => {
  const resolved: ResolvedSegment[] = [];
  for (const manifest of plugins) {
    invariant(
      !(manifest.field && !manifest.client),
      'field-plugin-no-client',
      `Plugin "${manifest.name}" declares the field type "${manifest.field?.type}" but has no client segment to render it.`
    );
    invariant(
      !(manifest.validators?.length && !manifest.client),
      'validator-plugin-no-client',
      `Plugin "${manifest.name}" declares validators but has no client segment to hold their factories.`
    );
    invariant(
      !(manifest.hooks?.length && !manifest.client && !manifest.server),
      'hooks-plugin-no-client',
      `Plugin "${manifest.name}" declares hooks but has no client or server segment to hold their factories.`
    );
    if (!manifest.client) {
      if (manifest.serverHooks?.length)
        resolved.push({ manifest, segment: {} });
      continue;
    }
    const clientModule = await manifest.client();
    invariant(
      clientModule?.default,
      'plugin-client-no-default',
      `Plugin "${manifest.name}" has a client segment with no default export.`
    );
    resolved.push({ manifest, segment: clientModule.default });
  }
  return resolved;
};

export interface SearchManifest {
  fields: SearchFields;
}

/** Set by a plugin that provides `auth` (ADR-023 §8). */
export interface AuthManifest {
  /** The issuer URL of the OAuth 2.1 server that gives tokens to clients outside the Admin UI. */
  authorizationServer?: string;
}

export interface PluginManifestInput {
  name: string;
  provides?: Capability[];
  dependsOn?: Capability[];
  field?: FieldProvision;
  /**
   * The validator names this plugin registers, as plain strings. They live on
   * the manifest so `compileSchema` can check a collection's `validators`
   * without loading client code; the factories themselves live on the client
   * segment and on the server segment, under the same names.
   *
   * A name is the registry key, so it is global: two plugins registering
   * `after` conflict at boot. Give a third-party name a prefix
   * (`acme.after`); a name v4 supplies stays bare (`required`).
   */
  validators?: string[];
  /** The form hook names this plugin registers. Same rules as `validators`. */
  hooks?: string[];
  /**
   * The names in `hooks` that have a server side. The client reads them to
   * route a save through the site's server without loading server code.
   */
  serverHooks?: string[];
  /** Set by a plugin that provides `media`. */
  media?: MediaManifest;
  /** Set by a plugin that provides `search`, so codegen checks the fields without loading plugin code. */
  search?: SearchManifest;
  /** Set by a plugin that provides `auth`. */
  auth?: AuthManifest;
  /**
   * The names of the HTTP routes this plugin mounts at `<rpcUrl>/<name>`
   * (ADR-007). The server segment holds one `publicRoute()` handler for each.
   */
  routes?: string[];
  client?: () => Promise<{ default: ClientSegment }>;
  server?: () => Promise<{ default: ServerSegment }>;
  // TODO(ADR-008 §3): type `permissions` against codegen's Permission union once it lands.
  permissions?: { name: string; description?: string }[];
  requires?: { permission: string };
  overrides?: CapabilityOverride[];
  onInit?: () => void | Promise<void>;
  onDestroy?: () => void | Promise<void>;
}

export interface PluginManifest extends PluginManifestInput {
  provides: Capability[];
  dependsOn: Capability[];
  overrides: CapabilityOverride[];
}

export const definePlugin = (
  manifest: PluginManifestInput
): PluginManifest => ({
  ...manifest,
  provides: manifest.provides ?? [],
  dependsOn: manifest.dependsOn ?? [],
  overrides: manifest.overrides ?? [],
});
