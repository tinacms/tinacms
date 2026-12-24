import type { FC } from 'react';
import type React from 'react';

export const CONTENT_FORMATS = [
  'mdx',
  'md',
  'markdown',
  'json',
  'yaml',
  'yml',
  'toml',
] as const;
export type ContentFormat = (typeof CONTENT_FORMATS)[number];

export type ContentFrontmatterFormat = 'yaml' | 'toml' | 'json';

/**
 * Telemetry mode configured by the user in their tina config.
 * - "anonymous": Anonymous telemetry (default)
 * - "disabled": No telemetry collected
 */
export type TelemetryMode = 'anonymous' | 'disabled';

export type Parser =
  | { type: 'mdx' }
  | {
      type: 'markdown';
      /**
       * Tina will escape entities like `<` and `[` by default. You can choose to turn
       * off all escaping, or specify HTML, so `<div>` will not be turned into `\<div>`
       */
      skipEscaping?: 'all' | 'html' | 'none';
    }
  | {
      /**
       * Experimental: Returns the native Slate.js document as JSON. Ideal to retain the pure editor content structure.
       */
      type: 'slatejson';
    };

type Meta = {
  active?: boolean;
  dirty?: boolean;
  error?: any;
};

// This type is used in collectionFilter for reference field, it represent the datatype of the field in the referenced collection that will be used to do the filter
// This type is extendable if we need to support more type for reference selection filter (e.g. boolean)
type FilterValue = string[] | string;

type Component<Type, List> = (props: {
  field: TinaField & { namespace: string[] };
  input: {
    /**
     * The full name of the field, for fields nested inside object
     * fields, this will be the full path:
     *
     * `myObject.0.title`
     */
    name: string;
    onBlur: (event?: React.FocusEvent<Type>) => void;
    /**
     * The value provided will be saved to the form so it
     * should match the configured type:
     *
     * `input.onChange('some string')`
     */
    onChange: (event: React.ChangeEvent<Type>) => void;
    onFocus: (event?: React.FocusEvent<Type>) => void;
    type?: string;
    value: List extends true ? Type[] : Type;
  };
  meta: Meta;
}) => any;

export type UIField<Type, List extends boolean> = {
  max?: List extends true ? number : never;
  min?: List extends true ? number : never;
  /**
   * Override the label from parent object
   */
  label?: string;
  /**
   * Override the description from parent object
   */
  description?: string;
  /**
   * A React component which will be used in the Tina form. Be sure
   * to import React into the config file.
   *
   * Note: Any Tailwind classes provided here will be compiled as part
   * of the Tina stylesheet
   *
   * eg:
   * ```tsx
   *  component: (props) => {
   *    const { input, field } = props
   *    return (
   *      <div className="my-4">
   *        <label
   *          htmlFor={input.name}
   *          className="block text-sm font-medium"
   *        >
   *          {field.name}
   *        </label>
   *        <div className="mt-1">
   *          <input
   *            id={input.name}
   *            className="py-2 px-4 block"
   *            type="text"
   *            {...input}
   *          />
   *        </div>
   *      </div>
   *    )
   *  }
   * ```
   *
   * Note: If the form has already been registered with the cms, you
   * can provide it's name here (eg. `textarea`)
   */
  component?: Component<Type, List> | string | null;
  /**
   * Optional: Prepare data for use in the component. This is useful
   * if you don't have access to the component directly
   */
  parse?: (
    value: List extends true ? Type[] : Type,
    name: string,
    field: Field
  ) => List extends true ? Type[] : Type;
  /**
   * Optional: Prepare data for saving. This is useful
   * if you don't have access to the component directly
   */
  format?: (
    value: Type,
    name: string,
    field: Field
  ) => List extends true ? Type[] : Type;
  /**
   * Optional: Return undefined when valid. Return a string or an object when there are errors.
   *
   * ```ts
   * validate: (value) => {
   *   if(value.length > 40){
   *      return 'Title cannot be more than 40 characters long'
   *   }
   * }
   * ```
   */
  validate?(
    value: List extends true ? Type[] : Type,
    allValues: { [key: string]: any },
    meta: Meta,
    field: UIField<Type, List>
  ): string | undefined | void;
  /**
   * @deprecated use `defaultItem` at the collection level instead
   */
  defaultValue?: List extends true ? Type[] : Type;
  /**
   * The color format for the color picker component.
   * Can be 'hex' or 'rgb'.
   */
  colorFormat?: 'hex' | 'rgb';
  /**
   * The widget style for the color picker component.
   * Can be 'sketch' or 'block'.
   */
  widget?: 'sketch' | 'block';
  /**
   * The width of the color picker component.
   * Accepts CSS width values (e.g., '350px').
   */
  width?: string;
  /**
   * Preset colors for the color picker component.
   * An array of color strings (e.g., ['#D0021B', '#F5A623']).
   */
  colors?: string[];
};

type FieldGeneric<
  Type,
  List extends boolean | undefined,
  ExtraFieldUIProps = {},
> = List extends true
  ? {
      list: true;
      ui?: UIField<Type, true> & ExtraFieldUIProps;
      /**
       * Defines where new items will be added in the list.
       * If not specified, defaults to `append`.
       */
      addItemBehavior?: 'append' | 'prepend';
    }
  : List extends false
    ? {
        list?: false;
        ui?: UIField<Type, false> & ExtraFieldUIProps;
      }
    : {
        list?: undefined;
        ui?: UIField<Type, false> & ExtraFieldUIProps;
      };

type SearchableTextField = {
  maxSearchIndexFieldLength?: number;
};

export interface BaseField {
  label?: string | boolean;
  required?: boolean;
  indexed?: boolean;
  name: string;
  nameOverride?: string;
  description?: string;
  searchable?: boolean;
  uid?: boolean;
}

export type StringField = (
  | FieldGeneric<string, undefined>
  | FieldGeneric<string, true>
  | FieldGeneric<string, false>
) &
  BaseField &
  SearchableTextField & {
    type: 'string';
    isTitle?: boolean;
    isBody?: boolean;
    options?: Option[];
    /** A v4 select restricts writes to the configured option values. */
    isSelect?: boolean;
    /** Whether each string list entry is required independently of the list. */
    itemRequired?: boolean;
    width?: 'full' | 'half';
  };

export type NumberField = (
  | FieldGeneric<number, undefined>
  | FieldGeneric<number, true>
  | FieldGeneric<number, false>
) &
  BaseField & {
    type: 'number';
    itemRequired?: boolean;
  };

export type BooleanField = (
  | FieldGeneric<boolean, undefined>
  | FieldGeneric<boolean, true>
  | FieldGeneric<boolean, false>
) &
  BaseField & {
    type: 'boolean';
    itemRequired?: boolean;
  };

type DateFormatProps = {
  /**
   * Customize the way the format is rendered
   * ```
   * dateFormat: 'YYYY MM DD'
   * ```
   */
  dateFormat?: string | boolean;
  timeFormat?: string | boolean;
};
export type DateTimeField = (
  | FieldGeneric<string, undefined, DateFormatProps>
  | FieldGeneric<string, true, DateFormatProps>
  | FieldGeneric<string, false, DateFormatProps>
) &
  BaseField & {
    type: 'datetime';
    /** V4 distinguishes an omitted date on update from an explicit null. */
    partialUpdates?: boolean;
    /** Whether each datetime entry is required independently of the list. */
    itemRequired?: boolean;
  };

/**
 * File extensions the media manager can filter on. Not a list of what may be
 * uploaded — that is `media.accept` — but the vocabulary a field or filter
 * uses to narrow what is shown.
 */
export const MEDIA_EXTENSIONS = [
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'svg',
  'avif',
  'ico',
  'mp4',
  'webm',
  'mov',
  'mp3',
  'wav',
  'ogg',
  'pdf',
  'json',
  'csv',
  'txt',
] as const;

export type MediaExtension = (typeof MEDIA_EXTENSIONS)[number];

export const MEDIA_CATEGORIES = {
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'avif', 'ico'],
  video: ['mp4', 'webm', 'mov'],
  audio: ['mp3', 'wav', 'ogg'],
  document: ['pdf', 'json', 'csv', 'txt'],
} as const satisfies Record<string, readonly MediaExtension[]>;

export type MediaCategory = keyof typeof MEDIA_CATEGORIES;

export type MediaAccept = MediaExtension | MediaCategory;

export const MEDIA_CATEGORY_NAMES = [
  'image',
  'video',
  'audio',
  'document',
] as const satisfies readonly MediaCategory[];

export const MEDIA_ACCEPT_VALUES = [
  ...MEDIA_CATEGORY_NAMES,
  ...MEDIA_EXTENSIONS,
] as const;

/**
 * Extensions naming the same format. Declaring one accepts the other, so
 * `accept: 'jpeg'` does not reject `photo.jpg`.
 */
const MEDIA_EXTENSION_ALIASES: Partial<
  Record<MediaExtension, readonly MediaExtension[]>
> = {
  jpg: ['jpeg'],
  jpeg: ['jpg'],
};

/**
 * The MIME type each extension belongs to. Needed because react-dropzone
 * keys its `accept` by MIME type and drops bare extensions from the native
 * file picker.
 */
export const MEDIA_MIME_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  ico: 'image/x-icon',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  pdf: 'application/pdf',
  json: 'application/json',
  csv: 'text/csv',
  txt: 'text/plain',
} as const satisfies Record<MediaExtension, string>;

/**
 * Lowercased extension without the dot, from a filename, path or URL.
 * Query strings and hashes are dropped first, so a transformed asset URL
 * like `hero.png?fit=crop` still reads as `png`. Dotfiles and extensionless
 * names return ''.
 */
export const extensionOf = (value: string): string => {
  const path = value.split(/[?#]/)[0];
  const dot = path.lastIndexOf('.');
  const slash = path.lastIndexOf('/');
  return dot > slash + 1 ? path.slice(dot + 1).toLowerCase() : '';
};

/**
 * Flattens a field's `accept` into concrete extensions, expanding any
 * category shorthand and pulling in aliases. Unknown values are dropped
 * rather than passed through, so a typo narrows to nothing visible instead
 * of silently disabling the filter.
 */
export const resolveMediaAccept = (
  accept: MediaAccept | MediaAccept[] | undefined
): MediaExtension[] => {
  if (!accept) return [];
  const requested = Array.isArray(accept) ? accept : [accept];
  const resolved = new Set<MediaExtension>();
  const add = (ext: MediaExtension) => {
    resolved.add(ext);
    for (const alias of MEDIA_EXTENSION_ALIASES[ext] ?? []) {
      resolved.add(alias);
    }
  };
  for (const entry of requested) {
    if (entry in MEDIA_CATEGORIES) {
      for (const ext of MEDIA_CATEGORIES[entry as MediaCategory]) {
        add(ext);
      }
    } else if ((MEDIA_EXTENSIONS as readonly string[]).includes(entry)) {
      add(entry as MediaExtension);
    }
  }
  return [...resolved];
};

export type ImageField = (
  | FieldGeneric<string, undefined>
  | FieldGeneric<string, true>
  | FieldGeneric<string, false>
) &
  BaseField & {
    type: 'image';
    itemRequired?: boolean;
    /**
     * A function that returns the upload directory path based on the form values.
     * This is used to organize uploaded images into specific folders.
     *
     * @example
     * ```ts
     * uploadDir: (formValues) => `uploads/${formValues.category}`
     * ```
     */
    uploadDir?: (formValues: Record<string, any>) => string;
    /**
     * Restricts this field to specific file types. Narrows what the media
     * manager offers when browsing and what the field will accept on upload,
     * overriding the global `media.accept`.
     *
     * @example
     * ```ts
     * accept: 'pdf'
     * accept: ['png', 'svg']
     * accept: 'image'
     * ```
     */
    accept?: MediaAccept | MediaAccept[];
  };

type ReferenceFieldOptions = {
  optionComponent?: OptionComponent;
  /**
   * @deprecated use `collectionFilter` instead as experimental___Filter will be removed in a future release
   */
  experimental___filter?: (list: Array<any>, searchQuery: string) => Array<any>;
  collectionFilter?:
    | Record<string, Record<string, FilterValue>>
    | (() => Record<string, Record<string, FilterValue>>);
};

type OptionComponent<P = Record<string, unknown>, S = Document['_sys']> = (
  props: P,
  _internalSys: S
) => React.ReactNode | Element | undefined;

export type ReferenceField = (
  | FieldGeneric<string, undefined, ReferenceFieldOptions>
  | FieldGeneric<string, false, ReferenceFieldOptions>
) &
  BaseField & {
    type: 'reference';
    itemRequired?: boolean;
    /** Stored-order reference connections omit the sort argument. */
    sortable?: boolean;
    /**
     * The names of the collections this field can use as a reference
     * ```ts
     * {
     *   type: 'reference',
     *   name: 'author',
     *   collections: ['author'],
     * }
     * ```
     */
    collections: string[];
  };

export type PasswordField = (
  | FieldGeneric<string, undefined>
  | FieldGeneric<string, false>
) &
  BaseField & {
    type: 'password';
  };

export type DisplayOnlyField = BaseField & {
  type: 'displayOnly';
  list?: never;
  required?: never;
  indexed?: never;
  ui?: {
    component?: FC<any> | null;
  };
};

export type ToolbarOverrideType =
  | 'heading'
  | 'link'
  | 'image'
  | 'quote'
  | 'ul'
  | 'ol'
  | 'code'
  | 'codeBlock'
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'highlight'
  | 'textColor'
  | 'raw'
  | 'embed'
  | 'mermaid'
  | 'table'
  | 'hr';
/**
 * Heading node type as used by the rich-text editor. Mirrors
 * `@udecode/plate-heading`'s `HEADING_KEYS` so consumers can pass these
 * values straight through without translation.
 */
export type HeadingLevel = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
export const ALL_HEADING_LEVELS: readonly HeadingLevel[] = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
];
/** A named colour offered by the rich-text colour dropdowns. `value` is any CSS colour. */
export type RichTextColorOption = { label: string; value: string };
/** Palette used by the "Text color" toolbar button when `overrides.textColors` is omitted. */
export const DEFAULT_TEXT_COLORS: readonly RichTextColorOption[] = [
  { label: 'Red', value: '#CC4141' },
  { label: 'Blue', value: '#0066CC' },
  { label: 'Green', value: '#2E7D32' },
  { label: 'Orange', value: '#F97316' },
  { label: 'Purple', value: '#6A4C93' },
];
type RichTextAst = { type: 'root'; children: Record<string, unknown>[] };
export type RichTextField<WithNamespace extends boolean = false> = (
  | FieldGeneric<RichTextAst, undefined>
  | FieldGeneric<RichTextAst, false>
  | FieldGeneric<RichTextAst, true>
) &
  BaseField &
  SearchableTextField & {
    type: 'rich-text';
    /** Omit unsupported rich-text predicates from generated GraphQL filters. */
    filterable?: boolean;
    /** Whether each entry of a rich-text list is required independently of the list. */
    itemRequired?: boolean;
    /**
     * When using Markdown or MDX formats, this field's value
     * will be saved to the markdown body, while all other values
     * will be stored as frontmatter
     */
    isBody?: boolean;
    /**@deprecated use overrides.toolbar */
    toolbarOverride?: ToolbarOverrideType[];
    templates?: RichTextTemplate<WithNamespace>[];
    overrides?: {
      toolbar?: ToolbarOverrideType[];
      /**Default set to true */
      showFloatingToolbar?: boolean;
      /**
       * Restricts which heading levels are offered in the editor UI
       * (headings dropdown, "Turn into" menu, slash menu, and markdown
       * autoformat shortcuts like `## `). When omitted, all levels are
       * available. UI-only — existing content with disallowed levels is
       * rendered as-is.
       *
       * @example headingLevels: ['h1', 'h2', 'h3']
       */
      headingLevels?: HeadingLevel[];
      /**
       * Colours offered by the "Text color" toolbar button.
       * Defaults to red, blue, green, orange and purple.
       *
       * @example textColors: [{ label: 'Brand', value: '#CC4141' }]
       */
      textColors?: RichTextColorOption[];
    };
    /**
     * By default, Tina parses markdown with MDX, this is a more strict parser
     * that allows you to use structured content inside markdown (via `templates`).
     *
     * Specify `"markdown"` if you're having problems with Tina parsing your content.
     */
    parser?: Parser;
  };
export type RichTextTemplate<WithNamespace extends boolean = false> =
  Template<WithNamespace> & {
    inline?: boolean;
    /**
     * If you have some custom shortcode logic in your markdown,
     * you can specify it in the 'match' property and Tina will
     * handle it as if it were a jsx element:
     *
     * ```
     * # This is my markdown, it uses some custom shortcode
     * syntax {{ myshortcode title="hello!" }}.
     *
     * {
     *   match: {
     *     start: "{{"
     *     end: "}}"
     *   }
     * }
     * ```
     */
    match?: {
      start: string;
      end: string;
      name?: string;
    };
  };

type ObjectListUiProps = {
  /**
   * Override the properties passed to the field
   * component. This is mostly useful for controlling
   * the display value via callback on `itemProps.label`
   */
  itemProps?(item: Record<string, any>): {
    key?: string;
    /**
     * Control the display value when object
     * items are shown in a compact list, eg:
     *
     * ```ts
     * itemProps: (values) => ({
     *   label: values?.title || 'Showcase Item',
     * }),
     * ```
     */
    label?: string;
  };
  /**
   * The value will be used when a new object is inserted, eg:
   *
   * ```ts
   * {
   *   title: "My Headline",
   *   description: "Some description"
   * }
   * ```
   *
   * Note: when supplying a value for a `rich-text` field, you must supply
   * the value as an object.
   * ```ts
   * {
   *   title: "My Headline",
   *   description: "Some description"
   *   // This is field a rich-text field
   *   body: {
   *     type: "root",
   *     children: [{
   *       type: "p",
   *       children: [{
   *         type: "text",
   *         value: "This is some placeholder text"
   *       }]
   *     }]
   *   }
   * }
   * ```
   *
   */
  defaultItem?: DefaultItem<Record<string, any>>;
};

type ObjectUiProps = {
  visualSelector?: boolean;
};

export type ObjectField<WithNamespace extends boolean = false> = (
  | FieldGeneric<string, undefined, ObjectUiProps>
  | FieldGeneric<string, true, ObjectUiProps>
  | FieldGeneric<string, false, ObjectUiProps>
) &
  MaybeNamespace<WithNamespace> &
  BaseField & {
    /**
     * @default false
     * When `list: true`, automatically opens the form for newly created list items.
     * When used without `list: true`, this does not do anything.
     */
    openFormOnCreate?: boolean;
    itemRequired?: boolean;
  } & (
    | {
        type: 'object';
        fields: Field<WithNamespace>[];
        templates?: undefined;
        ui?: Template['ui'];
      }
    | {
        type: 'object';
        fields?: undefined;
        templates: Template<WithNamespace>[];
        templateKey?: string;
      }
  );

type Field<WithNamespace extends boolean = false> = (
  | StringField
  | NumberField
  | BooleanField
  | DateTimeField
  | ImageField
  | ReferenceField
  | RichTextField<WithNamespace>
  | ObjectField<WithNamespace>
  | PasswordField
  | DisplayOnlyField
) &
  MaybeNamespace<WithNamespace>;

export type TinaField<WithNamespace extends boolean = false> =
  Field<WithNamespace> & MaybeNamespace<WithNamespace>;

type MaybeNamespace<WithNamespace extends boolean = false> =
  WithNamespace extends true ? { namespace: string[] } : {};

export type Template<WithNamespace extends boolean = false> = {
  label?: string | boolean;
  name: string;
  nameOverride?: string;
  ui?: {
    /**
     * Override the properties passed to the field
     * component. This is mostly useful for controlling
     * the display value via callback on `itemProps.label`
     */
    itemProps?(item: Record<string, any>): {
      key?: string;
      /**
       * Control the display value when object
       * items are shown in a compact list, eg:
       *
       * ```ts
       * itemProps: (values) => ({
       *   label: values?.title || 'Showcase Item',
       * }),
       * ```
       */
      label?: string | boolean; // FIXME: this is reused is places that don't accept a boolean
    };
    defaultItem?: DefaultItem<Record<string, any>>;
    /**
     * When used in relation to the `visualSelector`,
     * provide an image URL to be used as the preview
     * in the blocks selector menu
     */
    previewSrc?: string;
  };
  fields: Field<WithNamespace>[];
} & MaybeNamespace<WithNamespace>;

export type TokenObject = {
  id_token?: string;
  access_token?: string;
  refresh_token?: string;
};

export type LoginStrategy = 'UsernamePassword' | 'Redirect' | 'LoginScreen';

export type LoginScreenProps = {
  handleAuthenticate: (props?: Record<string, string>) => Promise<void>;
};

export interface AuthProvider {
  /**
   *  Used for getting the token from the custom auth provider
   *
   * @returns {Promise<TokenObject | null>}
   **/
  getToken: () => Promise<TokenObject | null>;
  /**
   *  Used to logout from the custom auth provider
   *
   **/
  logout: () => Promise<void>;
  /**
   *  Used for getting the user from the custom auth provider. If this returns a truthy value, the user will be logged in and the CMS will be enabled.
   *
   *  If this returns a falsy value, the user will be logged out and the CMS will be disabled.
   *
   **/
  getUser: () => Promise<any | null | boolean>;
  /**
   *  Used to authorize the user with the custom auth provider.
   *
   *  If this returns a truthy value, the user will be logged in and the CMS will be enabled.
   *
   *  If not provided, the existence of a user will be enough to authorize the user.
   *
   * @param context
   */
  authorize: (context?: any) => Promise<any | null>;
  /**
   * Used to authenticate the user with the custom auth provider. This is called when the user clicks the login button.
   *
   **/
  authenticate: (props?: Record<string, any>) => Promise<any | null>;
  fetchWithToken: (input: RequestInfo, init?: RequestInit) => Promise<Response>;
  /**
   * Turns a tokened 401 into the CMS sending the user back to login. The
   * Tina client assigns this automatically; providers extending
   * AbstractAuthProvider get the invocation for free, while a provider that
   * implements its own fetchWithToken must invoke it itself.
   */
  sessionExpiredListener?: () => void;
  isAuthorized: (context?: any) => Promise<boolean>;
  /**
   * May reject when the identity backend is unreachable (a transport
   * failure is not an auth answer); callers should catch and treat that as
   * an error rather than as logged-out.
   */
  isAuthenticated: () => Promise<boolean>;
  getLoginStrategy: () => LoginStrategy;
  getLoginScreen: () => FC<LoginScreenProps> | null;
  getSessionProvider: () => FC<{
    basePath?: string;
    children?: React.ReactNode;
  }>;
}

interface AuthHooks {
  onLogin?: (args: { token: TokenObject }) => Promise<void>;
  onLogout?: () => Promise<void>;
}

type AuthOptions = AuthHooks & AuthProvider;

export interface Config<
  CMSCallback = undefined,
  FormifyCallback = undefined,
  DocumentCreatorCallback = undefined,
  Store = undefined,
  SearchClient = undefined,
> {
  /**
   * Points the admin UI at a custom/self-hosted content API instead of TinaCloud.
   *
   * Can be a relative URL, such as `/api/tina/gql`, or an absolute URL, such as
   * `https://example.com/api/content`. When set, the admin UI will not show the
   * Local Mode banner; Local Mode is only detected when this option is unset and
   * the content API resolves to `localhost`.
   */
  contentApiUrlOverride?: string;
  authProvider?: AuthProvider;
  admin?: {
    /**
     * @deprecated use `authProvider`and admin.authHooks instead
     */
    auth?: AuthOptions;
    /**
     * Hook functions that can be used to run logic when certain events happen
     */
    authHooks?: AuthHooks;
  };
  /**
   * The Schema is used to define the shape of the content.
   *
   * https://tina.io/docs/r/the-config-file/
   */
  schema: Schema;
  /**
   * The base branch to pull content from.
   *
   * Note: This is ignored and not needed for local development or when self-hosting
   */
  branch?: string | null;
  /**
   * Your clientId from  app.tina.io
   *
   * Note: This is ignored and not needed for local development or when self-hosting
   */
  clientId?: string | null;
  /**
   * Your read only token from app.tina.io
   *
   *  Note: This is ignored and not needed for local development or when self-hosting
   */
  token?: string | null;
  ui?: {
    /**
     * When using TinaCloud's branching feature, provide the URL for your given branch
     *
     * Eg. If you're deplying to Vercel, and your repo name is 'my-app',
     * Vercel's preview URL would be based on the branch:
     *
     * ```js
     * previewUrl: (context) => {
     *  const repoName = 'my-app'
     *  // `https://<project-name>-git-<branch-name>.vercel.app`
     *  return { url: `https://my-app-git-${context.branch}` }
     * }
     * ```
     * [more info](https://vercel.com/docs/concepts/deployments/generated-urls#url-with-git-branch)
     */
    previewUrl?: (context: { branch: string }) => { url: string };

    /**
     * Opt out of update checks - this will prevent the CMS for checking for new versions
     * If true, the CMS will not check for updates.
     * Defaults to false if not specified.
     */
    optOutOfUpdateCheck?: boolean;
    /**
     * Regular expression pattern that folder names must match when creating new folders.
     * Only applies to newly created folders, not existing ones.
     *
     * @example "^[a-z0-9-]+$" - allows lowercase letters, numbers, and hyphens only
     * @example "^[A-Za-z0-9_-]+$" - allows letters, numbers, underscores, and hyphens
     */
    regexValidation?: {
      folderNameRegex?: string;
    };
  };
  /**
   * Configurations for the autogenerated GraphQL HTTP client
   */
  client?: {
    /**
     * Skip building the autogenerated client
     */
    skip?: boolean;
    /**
     * Autogenerated queries will traverse references to a given depth
     * @default 2
     */
    referenceDepth?: number;
    /**
     * Determines how the client will handle errors. If it is set to `throw` the client will throw an error when a query fails. If it is set to `include` the client will return the error in the response.
     *
     * @default 'throw'
     */
    errorPolicy?: 'throw' | 'include';
  };
  /**
   *
   * Tina supports serving content from a separate Git repo. To enable this during local development, point
   * this config at the root of the content repo.
   *
   * NOTE: Relative paths are fine to use here, but you should use an environment variable for this, as each developer on your team may have a different
   * location to the path.
   *
   * ```ts
   * localContentPath: process.env.REMOTE_ROOT_PATH // eg. '../../my-content-repo'
   * ```
   */
  localContentPath?: string;
  /**
   * Tina is compiled as a single-page app and placed in the public directory
   * of your application.
   */
  build: {
    /**
     * The folder where your application stores assets, eg. `"public"`
     */
    publicFolder: string;
    /**
     * The value specified here will determine the path when visiting the TinaCMS dashboard.
     *
     * Eg. `"admin"` will be viewable at `[your-development-url]/admin/index.html`
     *
     * Note that for most framworks you can omit the `index.html` portion, for Next.js see the [rewrites section](https://nextjs.org/docs/api-reference/next.config.js/rewrites)
     */
    outputFolder: string;
    /**
     *  The host option for the vite config. This is useful when trying to run tinacms dev in a docker container.
     *
     * See https://vitejs.dev/config/server-options.html#server-host for more details
     */
    host?: string | boolean;
    /**
     * If your site will be served at a sub-path like `my-domain.com/my-site`, provide `"my-site"`
     */
    basePath?: string;
    /**
     * Additional npm packages to externalize when bundling `tina/database.ts`.
     *
     * Tina automatically externalizes a known-good baseline (currently `better-sqlite3`).
     * Use this list for native modules or packages outside that baseline that cannot be
     * bundled by esbuild — for example, custom database adapters that ship native bindings.
     *
     * Externalized packages must be installed in your project's `node_modules` so Node can
     * resolve them at runtime.
     *
     * @example
     * build: {
     *   // ...other build options
     *   externalDependencies: ['my-custom-native-adapter'],
     * }
     */
    externalDependencies?: string[];
  };
  /**
   * Configuration for the local development server (`tinacms dev`).
   * Has no effect on production deployments.
   */
  server?: {
    /**
     * Origins allowed to make cross-origin requests to the dev server.
     * Defaults to localhost / 127.0.0.1 / [::1] only. Each entry can be a string,
     * RegExp, or `'private'` (expands to RFC 1918 private-network IPs).
     *
     * @example
     * ```ts
     * server: { allowedOrigins: ['https://my-codespace.github.dev'] }
     * ```
     *
     * @example
     * ```ts
     * server: { allowedOrigins: ['private'] }
     * ```
     *
     */
    allowedOrigins?: (RegExp | 'private' | (string & {}))[];
  };
  media?:
    | {
        /**
         * Load a media store like Cloudinary
         *
         * ```ts
         * loadCustomStore = async () => {
         *   const pack = await import("next-tinacms-cloudinary");
         *   return pack.TinaCloudCloudinaryMediaStore;
         * }
         * ```
         */
        loadCustomStore: () => Promise<Store>;
        tina?: never;
        accept?: string | string[];
      }
    | {
        /**
         * Use Git-backed assets for media, these values will
         * [Learn more](https://tina.io/docs/r/repo-based-media/)
         */
        tina: {
          /**
           * The folder where your application stores assets, eg. `"public"`
           */
          publicFolder: string;
          /**
           * The root folder for media managed by Tina. For example, `"uploads"`
           * would store content in `"<my-public-folder>/uploads"`
           */
          mediaRoot: string;
          /**
           * Indicates that media files cannot be uploaded or removed by editors
           */
          static?: boolean;
        };
        loadCustomStore?: never;
        accept?: string | string[];
      };
  /**
   * Telemetry mode for TinaCMS.
   *
   * @default "anonymous"
   */
  telemetry?: TelemetryMode;

  /**
   * Configuration for repository-related UI features.
   *
   * This allows you to configure how the CMS displays repository information
   * and generates links to view file history in your Git provider (e.g., GitHub, GitLab).
   *
   * @example
   *
   * repoProvider: {
   *   defaultBranchName: 'main',
   *   historyUrl: ({ relativePath, branch }) => ({
   *     url: `https://github.com/owner/repo/commits/${branch}/${relativePath}`
   *   })
   * }
   *    */
  repoProvider?: {
    /**
     * The default branch name to use when in local mode or when no branch is specified.
     * When not in local mode, TinaCMS will use the branch selected in the editor.
     *
     * This is typically your main/master branch name (e.g., "main", "master").
     */
    defaultBranchName?: string;
    /**
     * A function that generates a URL to view the commit history for a specific file.
     *
     * This URL is used to link to your Git provider's history view (e.g., GitHub's commits page).
     * The function receives the file's relative path and current branch, and should return
     * a URL object with the full URL to the history page.
     *
     * @param context - Context object containing file and branch information
     * @param context.relativePath - The relative path of the file from the repository root
     * @param context.branch - The current branch name
     * @returns An object with a `url` property containing the full URL to the history page
     *
     * @example
     *s
     * historyUrl: ({ relativePath, branch }) => ({
     *   url: `https://github.com/tinacms/tinacms/commits/${branch}/examples/next/kitchen-sink/${relativePath}`
     * })
     *      */
    historyUrl?: (context: { relativePath: string; branch: string }) => {
      url: string;
    };
  };
  search?: (
    | {
        /**
         * An instance of a search client like Algolia
         */
        searchClient: SearchClient;
        tina?: never;
      }
    | {
        searchClient?: never;
        /**
         * Use the TinaCloud search index
         */
        tina: {
          /**
           * Search index token with permissions to write to search index. Only used by CLI.
           */
          indexerToken?: string;
          /**
           * stopword languages to use (default: eng)
           */
          stopwordLanguages?: string[];
          /**
           * regex used for splitting tokens (default: /[\p{L}\d_]+/)
           */
          tokenSplitRegex?: string;
          /**
           * Enable fuzzy search (default: true)
           */
          fuzzyEnabled?: boolean;
          /**
           * Fuzzy search options
           */
          fuzzyOptions?: {
            /** Maximum edit distance for fuzzy matching (default: 2) */
            maxDistance?: number;
            /** Minimum similarity score 0-1 for matches (default: 0.6) */
            minSimilarity?: number;
            /** Maximum number of fuzzy term expansions to return per search term (default: 10) */
            maxTermExpansions?: number;
            /** Use Damerau-Levenshtein (allows transpositions) (default: true) */
            useTranspositions?: boolean;
          };
        };
      }
  ) & {
    /**
     * The number of documents to index per PUT request
     */
    indexBatchSize?: number;
    /**
     * The maximum length of a string field that will be indexed for search
     */
    maxSearchIndexFieldLength?: number;
  };
  /**
   * Used to override the default TinaCloud API URL
   *
   * [mostly for internal use only]
   */
  tinaioConfig?: {
    assetsApiUrlOverride?: string; // https://assets.tinajs.io
    frontendUrlOverride?: string; // https://app.tina.io
    identityApiUrlOverride?: string; // https://identity.tinajs.io
    contentApiUrlOverride?: string; // https://content.tinajs.io
  };
  cmsCallback?: CMSCallback;
  formifyCallback?: FormifyCallback;
  documentCreatorCallback?: DocumentCreatorCallback;
}
export type TinaCMSConfig<
  CMSCallback = undefined,
  FormifyCallback = undefined,
  DocumentCreatorCallback = undefined,
  Store = undefined,
> = Config<CMSCallback, FormifyCallback, DocumentCreatorCallback, Store>;

export interface Schema<WithNamespace extends boolean = false> {
  /**
   * Collections represent a type of content (EX, blog post, page, author, etc). We recommend using singular naming in a collection (Ex: use post and not posts).
   *
   * https://tina.io/docs/r/content-modelling-collections/
   */
  collections: Collection<WithNamespace>[];
  /**
   * @deprecated use `defineConfig` in a config.{js,ts} file instead
   */
  config?: Config;
}

export type Collection<WithNamespace extends boolean = false> =
  | FieldCollection<WithNamespace>
  | TemplateCollection<WithNamespace>;

interface BaseCollection {
  label?: string;
  name: string;
  path: string;
  indexes?: IndexType[];
  format?: ContentFormat;
  ui?: UICollection;
  /**
   * @deprecated - use `ui.defaultItem` on the each `template` instead
   */
  defaultItem?: DefaultItem<Record<string, any>>;
  /**
   * This format will be used to parse the markdown frontmatter
   */
  frontmatterFormat?: ContentFrontmatterFormat;
  /**
   * The delimiters used to parse the frontmatter.
   */
  frontmatterDelimiters?: [string, string] | string;
  /**
   * The max line width used when serializing frontmatter for markdown and for content in YAML files.
   * This sets the line length that reformats long strings with folded scalar syntax (>-).
   * Setting to -1 disables line wrapping.
   * @default -1
   */
  yamlMaxLineWidth?: number;
  match?: {
    include?: string;
    exclude?: string;
  };
  isDetached?: boolean;
  isAuthCollection?: boolean;
}

type TemplateCollection<WithNamespace extends boolean = false> = {
  /**
   * In most cases, just using fields is enough, however templates can be used when there are multiple variants of the same collection or object. For example in a "page" collection there might be a need for a marketing page template and a content page template, both under the collection "page".
   *
   * https://tina.io/docs/r/content-modelling-templates/
   */
  templates: Template<WithNamespace>[];
  fields?: undefined;
} & BaseCollection &
  MaybeNamespace<WithNamespace>;

type FieldCollection<WithNamespace extends boolean = false> = {
  /**
   * Fields define the shape of the content and the user input.
   *
   * https://tina.io/docs/r/string-fields/
   */
  fields: TinaField<WithNamespace>[];
  templates?: undefined;
} & BaseCollection &
  MaybeNamespace<WithNamespace>;

type Document = {
  _sys: {
    title?: string;
    template: string;
    breadcrumbs: string[];
    path: string;
    basename: string;
    relativePath: string;
    filename: string;
    extension: string;
    hasReferences?: boolean;
  };
};
export interface UICollection<Form = any, CMS = any, TinaForm = any> {
  /**
   * Customize the way filenames are generated during content creation
   */
  filename?: {
    /**
     * A callback function which formats the filename each time the value changes
     * to enforce naming constraints (the extension is not necessary)
     *
     * eg:
     * ```ts
     * parse: (value) => value.toLowerCase().split(" ").join("-")
     * ```
     */
    parse?: (filename: string) => string;
    /**
     * A callback which receives form values as an argument. The return value
     * here will be used as the filename (the extension is not necessary)
     *
     * eg:
     * ```ts
     * slugify: (values) => values.title.toLowerCase().split(" ").join("-")
     * ```
     */
    slugify?: (
      values: Record<string, any>,
      meta: { collection: Collection; template: Template }
    ) => string;
    /**
     * When set to `true`, editors won't be able to modify the filename
     */
    readonly?: boolean;
    /**
     * When set to `true`, the filename will be shown first in the form
     * @default false
     */
    showFirst?: boolean;
    /**
     * Sets the description for the filename field
     */
    description?: string;
  };
  /**
   * Determines whether or not this collection can accept new docments
   * or allow documents to be deleted from the CMS.
   */
  allowedActions?: {
    create?: boolean;
    delete?: boolean;
    createFolder?: boolean;
    createNestedFolder?: boolean;
  };
  /**
   * Forms for this collection will be editable from the global sidebar rather than the form panel
   */
  global?: boolean | { icon?: any; layout: 'fullscreen' | 'popup' };
  /**
   * Provide the path that your document is viewable on your site
   *
   * eg:
   * ```ts
   * router: ({ document }) => {
   *   return `blog-posts/${document._sys.filename}`;
   * }
   * ```
   */
  router?: (args: {
    document: Document;
    collection: Collection<true>;
  }) => Promise<string | undefined> | string | undefined;

  /**
   * This function is called before a document is created or updated. It can be used to modify the values that are saved to the CMS. It can also be used to perform side effects such as sending a notification or triggering a build.
   *
   * @example
   *
   *
   *```js
   * beforeSubmit: async ({ values }) => {
   *   return {
   *     ...values,
   *     lastUpdated: new Date().toISOString(),
   *   };
   * },
   *```
   *
   *
   *
   */
  beforeSubmit?: (arg: {
    values: Record<string, unknown>;
    cms: CMS;
    form: TinaForm;
  }) => Promise<void | Record<string, unknown>>;
}

export type DefaultItem<ReturnType> = ReturnType | (() => ReturnType);

type IndexType = {
  name: string;
  fields: {
    name: string;
  }[];
};

export type Option =
  | string
  | {
      label?: string;
      icon?: FC;
      value: string;
    };

export type UITemplate = {
  /**
   * Override the properties passed to the field
   * component. This is mostly useful for controlling
   * the display value via callback on `itemProps.label`
   */
  itemProps?(item: Record<string, any>): {
    key?: string;
    /**
     * Control the display value when object
     * items are shown in a compact list, eg:
     *
     * ```ts
     * itemProps: (values) => ({
     *   label: values?.title || 'Showcase Item',
     * }),
     * ```
     */
    label?: string | boolean;
  };
  defaultItem?: DefaultItem<Record<string, any>>;
  /**
   * When used in relation to the `visualSelector`,
   * provide an image URL to be used as the preview
   * in the blocks selector menu
   */
  previewSrc?: string;
};

export type CollectionTemplateableUnion = {
  namespace: string[];
  type: 'union';
  templates: Template<true>[];
};
export type CollectionTemplateableObject = {
  namespace: string[];
  type: 'object';
  visualSelector?: boolean;
  ui?: UIField<any, any> & {
    itemProps?(item: Record<string, any>): {
      key?: string;
      label?: string | boolean;
    };
    defaultItem?: DefaultItem<Record<string, any>>;
  };
  required?: false;
  template: Template<true>;
};
export type CollectionTemplateable =
  | CollectionTemplateableUnion
  | CollectionTemplateableObject;

export type Collectable = Pick<
  Collection<true>,
  'namespace' | 'templates' | 'fields' | 'name'
> & { label?: string | boolean };

/**
 * @deprecated use Config instead
 */
export type TinaCloudSchemaConfig<DeleteMe = undefined> = Config;
/** @deprecated use Schema instead */
export type TinaCloudSchema<WithNamespace extends boolean = false> =
  Schema<WithNamespace>;
/** @deprecated use Schema instead */
export type TinaCloudSchemaBase = TinaCloudSchema;
/** @deprecated use Schema instead */
export type TinaCloudSchemaEnriched = TinaCloudSchema<true>;
/** @deprecated use Schema instead */
export type TinaCloudSchemaWithNamespace = TinaCloudSchema<true>;
/** @deprecated use Collection instead */
export type TinaCloudCollection<WithNamespace extends boolean = false> =
  Collection<WithNamespace>;
/** @deprecated use Collection instead */
export type TinaCloudCollectionBase = TinaCloudCollection;
/** @deprecated use Collection instead */
export type TinaCloudCollectionEnriched = TinaCloudCollection<true>;
/** @deprecated use Template instead */
export type TinaTemplate = Template;
/** @deprecated use Template instead */
export type TinaCloudTemplateBase = Template;
/** @deprecated use Template instead */
export type TinaCloudTemplateEnriched = Template<true>;
/** @deprecated use Collection instead */
export type CollectionFieldsWithNamespace = FieldCollection<true>;
/** @deprecated use Collection instead */
export type CollectionTemplates = TemplateCollection;
/** @deprecated use Collection instead */
export type CollectionTemplatesWithNamespace = TemplateCollection<true>;
/** @deprecated use Template instead */
export type GlobalTemplate = Template;
/** @deprecated use TinaField instead */
export type TinaFieldBase = TinaField;
/** @deprecated use TinaField instead */
export type TinaFieldInner = TinaField;
/** @deprecated use TinaField instead */
export type TinaFieldEnriched = TinaField<true>;
/** @deprecated use ObjectField instead */
export type ObjectType<WithNamespace extends boolean = false> =
  ObjectField<WithNamespace>;
/** @deprecated use RichTextField instead */
export type RichTextType<WithNamespace extends boolean = false> =
  RichTextField<WithNamespace>;
/** @deprecated use ReferenceField instead */
export type ReferenceType<WithNamespace extends boolean = false> =
  ReferenceField & MaybeNamespace<WithNamespace>;
/** @deprecated use ReferenceField instead */
export type ReferenceTypeInner = ReferenceType;
/** @deprecated use ReferenceField instead */
export type ReferenceTypeWithNamespace = ReferenceType<true>;
/** @deprecated use RichTextField instead */
export type RichTypeWithNamespace = RichTextField<true>;
/** @deprecated use TinaField instead */
export type SchemaField<WithNamespace extends boolean = false> =
  TinaField<WithNamespace>;
