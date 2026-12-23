export {
  type LockCheck,
  LOCK_VERSION,
  checkLock,
  compileSchema,
  type TinaLock,
} from './codegen/compile-schema';
export {
  defineCollection,
  defineConfig,
  type ResolvedConfig,
  type TinaBuildConfig,
  type TinaConfig,
  type TinaSchema,
} from './config';
export {
  AuthError,
  type AuthErrorCode,
  type AuthPluginSlice,
  type AuthSlice,
  type AuthUser,
  toUserId,
  type UserId,
} from './core/auth/contract';
export {
  ContentError,
  type ContentErrorCode,
  type ContentFieldErrors,
  type ContentProvider,
  type ContentSlice,
  type DocumentConnection,
  type DocumentEntry,
  type DocumentReferrer,
  type DocumentSummary,
  type FolderSummary,
  type ListQuery,
  type ListSort,
  type RenameFolderResult,
  type RenameResult,
} from './core/content/contract';
export {
  type MediaFeatures,
  type MediaItem,
  type MediaManifest,
  type MediaPage,
  type MediaPageRequest,
  type MediaProvider,
  MediaError,
  type MediaErrorCode,
  type MediaSlice,
  type MediaStatus,
  type MediaUploadOptions,
  type MediaUrlOptions,
  type ResolveMediaUrl,
} from './core/media/contract';
export { resolveMediaUrl } from './core/media/resolve-media-url';
export {
  SearchError,
  type SearchErrorCode,
  type SearchHit,
  type SearchProvider,
  type SearchQuery,
  type SearchRef,
} from './core/search/contract';
export {
  defineSearchPlugin,
  searchIndex,
} from './plugins/search/search.plugin';
export type { AdminScreen, AdminScreenProps } from './core/screen/contract';
export {
  type Capability,
  definePlugin,
  type PluginManifest,
} from './core/plugin';
export {
  defineHook,
  defineHooksPlugin,
  type HookDefinition,
  type RegisteredHook,
} from './core/form/hooks';
export type {
  BaseFieldSchema,
  CollectionFormat,
  CollectionSchema,
  FieldDefinition,
  FieldSchema,
  HookRef,
  TemplateSchema,
  TinaDocument,
  ValidatorRef,
} from './core/schema/types';
// `export *`, not a named export: a plugin can only augment `FieldTypes` through a star export.
export * from './core/schema/field-types';
export { localContentPlugin } from './plugins/content/local/local-content.plugin';
export { mcpPlugin } from './plugins/mcp/mcp.plugin';
export { localMediaPlugin } from './plugins/media/local/local-media.plugin';
export { mediaManagerPlugin } from './plugins/media-manager/media-manager.plugin';
export type {
  MediaAccept,
  MediaCategory,
  MediaExtension,
} from './plugins/media-manager/media-types';
export {
  type TinaCloudOptions,
  tinaCloud,
} from './plugins/tinacloud/tinacloud.plugin';
export {
  corePlugins,
  max,
  min,
  pattern,
  required,
  t,
  v,
} from './plugins/fields';
export type {
  ArrayTemplateSchema,
  BooleanFieldSchema,
  DatetimeFieldSchema,
  NumberFieldSchema,
  ObjectDisplay,
  RichTextFieldSchema,
  RichTextTemplate,
  StringFieldSchema,
} from './plugins/fields';
