import {
  DEFAULT_MEDIA_UPLOAD_TYPES,
  sanitizeFilename,
} from '@toolkit/components/media/utils';
import {
  EDITORIAL_WORKFLOW_STATUS,
  type EditorialWorkflowStatus,
} from '@toolkit/form-builder/editorial-workflow-constants';
import {
  type MediaWorkflowConfirmBranchEvent,
  getEditorialWorkflowPrTitle,
} from '@toolkit/form-builder/editorial-workflow-utils';
import type { TinaCMS } from '@toolkit/tina-cms';
import { formatBranchName } from '@utils/branch-name';
import type { Client } from '../../internalClient';
import {
  E_BAD_ROUTE,
  E_SELF_HOSTED_MEDIA,
  E_UNAUTHORIZED,
  Media,
  MediaList,
  MediaListOptions,
  MediaRenameError,
  MediaRenameErrorCode,
  MediaStore,
  MediaUploadOptions,
} from './media';
import { MediaBranchChangedError } from './media-branch-changed-error';
import { MediaUploadUnconfirmedError } from './media-upload-unconfirmed-error';

interface MediaBranchContext {
  branchName: string;
  baseBranch: string;
  requestId: string;
}

type MediaBranchDecision =
  | { kind: 'workflow'; context: MediaBranchContext }
  | { kind: 'cancelled' }
  | { kind: 'direct' };

interface MediaWorkflowRequest {
  opType: 'upload' | 'delete' | 'rename';
  /** For a rename this is the source; the target is `targetRepoPath`. */
  repoPath: string;
  /** The rename destination. Sanitized here before sending, and again server-side. */
  targetRepoPath?: string;
}

/** TinaCloud itself said the request failed, as opposed to us not hearing back. */
class MediaRequestFailedError extends Error {}

const MEDIA_WORKFLOW_STEP = {
  BRANCH: 1,
  CONTENT: 2,
  PR: 3,
  COMPLETE: 4,
} as const;

const MEDIA_WORKFLOW_STATUS_TO_STEP: Partial<
  Record<EditorialWorkflowStatus, number>
> = {
  [EDITORIAL_WORKFLOW_STATUS.SETTING_UP]: MEDIA_WORKFLOW_STEP.BRANCH,
  [EDITORIAL_WORKFLOW_STATUS.CREATING_BRANCH]: MEDIA_WORKFLOW_STEP.BRANCH,
  [EDITORIAL_WORKFLOW_STATUS.INDEXING]: MEDIA_WORKFLOW_STEP.CONTENT,
  [EDITORIAL_WORKFLOW_STATUS.CONTENT_GENERATION]: MEDIA_WORKFLOW_STEP.CONTENT,
  [EDITORIAL_WORKFLOW_STATUS.CREATING_PR]: MEDIA_WORKFLOW_STEP.PR,
  [EDITORIAL_WORKFLOW_STATUS.COMPLETE]: MEDIA_WORKFLOW_STEP.COMPLETE,
};

const s3ErrorRegex = /<Error>.*<Code>(.+)<\/Code>.*<Message>(.+)<\/Message>.*/;

const CANONICAL_THUMBNAIL_SIZES = [
  { w: 75, h: 75 },
  { w: 400, h: 400 },
  { w: 1000, h: 1000 },
];

const RENAME_ERROR_CODES: MediaRenameErrorCode[] = [
  'NOT_FOUND',
  'NAME_COLLISION',
  'INVALID_FILENAME',
  'INVALID_PATH',
  'UNAUTHORIZED',
  'UNSUPPORTED',
  'BACKEND_FAILURE',
];

/** Rejecting is how a rename that must resolve to a `Media` says "nothing happened". */
export class MediaRenameCancelled extends Error {
  public ERR_TYPE = 'MediaRenameCancelled';

  constructor() {
    super('Media rename cancelled.');
  }
}

export class DummyMediaStore implements MediaStore {
  accept = '*';
  async persist(files: MediaUploadOptions[]): Promise<Media[]> {
    return files.map(({ directory, file }) => {
      const filename = sanitizeFilename(file.name);
      return {
        id: filename,
        type: 'file',
        directory,
        filename,
      };
    });
  }
  async list(): Promise<MediaList> {
    const items: Media[] = [];
    return {
      items,
      nextOffset: 0,
    };
  }
  async delete() {
    // Unnecessary
  }
}

interface StaticMediaItem {
  id: string;
  filename: string;
  src: string;
  directory: string;
  thumbnails: {
    '75x75': string;
    '400x400': string;
    '1000x1000': string;
  };
  type: 'file' | 'dir';
  children?: StaticMedia;
}
export interface StaticMedia {
  [offset: string]: StaticMediaItem[];
}

const encodePathSegments = (path: string) =>
  path.split('/').map(encodeURIComponent).join('/');

// The folder as the server receives it: fetch resolves `.` and `..` segments.
// Joined by hand, because a leading `//` in a relative URL names a host.
const requestedFolder = (directory: string) =>
  decodeURIComponent(
    new URL(`http://localhost/${encodePathSegments(directory)}`).pathname.slice(
      1
    )
  );

// Encodes the folders of a local `src` below the media root. TinaCloud's save
// looks for the root exactly as configured. `below` is the end of `src` after it.
const encodeFolderInSrc = (src: string, below: string) => {
  const rootEnd = src.length - below.length;
  const nameStart = src.lastIndexOf('/') + 1;
  const folders = src
    .slice(rootEnd, nameStart)
    .replace(/[%#?]/g, encodeURIComponent);
  return src.slice(0, rootEnd) + folders + src.slice(nameStart);
};

export class TinaMediaStore implements MediaStore {
  fetchFunction = (input: RequestInfo, init?: RequestInit) => {
    return fetch(input, init);
  };

  private api: Client;
  private cms: TinaCMS;
  private isLocal: boolean;
  private url: string;
  private listUrl: string;
  private staticMedia: StaticMedia;
  isStatic?: boolean;

  // Route assets-api calls through the created branch until indexing makes it safe to switch React branch state.
  private workflowBranchOverride: string | undefined;
  private mediaWorkflowInProgress = false;

  /**
   * An instance property rather than a prototype method on purpose: the media
   * manager decides whether to offer the action by checking whether the store
   * defines `rename`, so an instance that cannot rename must not carry one — a
   * prototype method would advertise support everywhere and surface an action
   * that always fails.
   */
  rename?: (from: string, to: string) => Promise<Media>;

  constructor(cms: TinaCMS, staticMedia?: StaticMedia) {
    this.cms = cms;
    if (staticMedia && Object.keys(staticMedia).length > 0) {
      this.isStatic = true;
      this.staticMedia = staticMedia;
    }
    if (!this.isStatic && !this.isUnsupportedSelfHostedRepoMedia()) {
      this.rename = cms?.api?.tina?.isLocalMode
        ? (from, to) => this.rename_local(from, to)
        : (from, to) => this.rename_cloud(from, to);
    }
  }

  /**
   * Repo-backed media (`media.tina`) is served by TinaCloud's assets API. A
   * self-hosted site (a custom content API, and not local dev) has no such
   * endpoint, so these operations can never succeed there. Detecting the case
   * lets us fail with a clear, actionable message instead of a misleading
   * TinaCloud/provider error (e.g. a bogus 404 "Bad Route").
   */
  private isUnsupportedSelfHostedRepoMedia(): boolean {
    const api = this.api ?? this.cms?.api?.tina;
    return Boolean(api && !api.isLocalMode && api.isCustomContentApi);
  }

  setup() {
    // Static repo media is generated at build time and served without the
    // assets API, so it keeps working self-hosted (read-only) — only live
    // repo-media operations hit the unsupported path.
    if (!this.isStatic && this.isUnsupportedSelfHostedRepoMedia()) {
      throw E_SELF_HOSTED_MEDIA;
    }

    if (!this.api) {
      this.api = this.cms?.api?.tina;

      this.isLocal = !!this.api.isLocalMode;

      if (!this.isStatic) {
        const contentApiUrl = new URL(this.api.contentApiUrl);
        this.url = `${contentApiUrl.origin}/media`;
        if (!this.isLocal) {
          // TODO: type options
          // @ts-ignore
          if (this.api.options?.tinaioConfig?.assetsApiUrlOverride) {
            const url = new URL(this.api.assetsApiUrl);
            this.url = `${url.origin}/v1/${this.api.clientId}`;
          } else {
            this.url = `${contentApiUrl.origin.replace(
              'content',
              'assets'
            )}/v1/${this.api.clientId}`;
          }
          this.listUrl = this.url.replace('/v1/', '/v2/');
        }
      }
    }
  }

  async isAuthenticated() {
    this.setup();
    return await this.api.authProvider.isAuthenticated();
  }

  accept = DEFAULT_MEDIA_UPLOAD_TYPES;

  searchable = true;

  /**
   * The v2 cloud endpoint and the local dev server both filter by `ext` before
   * paginating. `staticMedia` is a build-time snapshot with no such pass, and
   * filtering a page client-side would leave a near-empty grid while matches
   * sit further down — so a static store reports no support and the control
   * stays hidden, the same way `searchable` is gated.
   */
  get extensionFilterable(): boolean {
    return !this.isStatic;
  }

  // allow up to 100MB uploads
  maxSize = 100 * 1024 * 1024;

  /**
   * `Client.setBranch()` encodes an unset branch to the literal `"undefined"`,
   * which the assets API would read as a real (non-existent) staging path.
   */
  private currentBranch(): string {
    if (this.workflowBranchOverride) return this.workflowBranchOverride;
    // A new store has no `api` until its first call runs `setup()`.
    const branch = (this.api ?? this.cms?.api?.tina)?.branch;
    if (!branch) return '';
    const decoded = decodeURIComponent(branch);
    return decoded === 'undefined' ? '' : decoded;
  }

  /** `this.api.branch` arrives encoded, so encode the decoded name once here. */
  private encodedBranchParam(): string {
    const branch = this.currentBranch();
    return branch ? encodeURIComponent(branch) : '';
  }

  private shortStableHash(input: string): string {
    let hash = 2166136261;
    for (let index = 0; index < input.length; index++) {
      hash ^= input.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  private trimEdges(value: string, char: string): string {
    let start = 0;
    let end = value.length;

    while (start < end && value[start] === char) {
      start++;
    }

    while (end > start && value[end - 1] === char) {
      end--;
    }

    return value.slice(start, end);
  }

  private branchSlugForMediaPath(
    directory: string | undefined,
    filename: string | undefined
  ): string {
    const trimmedDirectory = this.trimEdges(directory ?? '', '/');
    const rawPath = [trimmedDirectory, filename].filter(Boolean).join('/');
    const flattened = rawPath.replaceAll('/', '-');
    const slug = this.trimEdges(formatBranchName(flattened), '-');
    if (!slug) return `asset-${this.shortStableHash(rawPath || 'root')}`;
    return rawPath !== rawPath.toLowerCase()
      ? `${slug}-${this.shortStableHash(rawPath)}`
      : slug;
  }

  /** Joins a directory and filename into a normalized `dir/file` repo path. */
  private joinMediaPath(
    directory: string | undefined,
    filename: string | undefined
  ): string {
    const dir = this.trimEdges(directory ?? '', '/');
    return dir && dir !== '/' ? `${dir}/${filename ?? ''}` : (filename ?? '');
  }

  private branchQueryParam(): string {
    const encodedBranch = this.encodedBranchParam();
    return encodedBranch ? `?branch=${encodedBranch}` : '';
  }

  private requestMediaBranchChoice(
    branchName: string,
    baseBranch: string,
    request: MediaWorkflowRequest
  ): Promise<MediaBranchDecision> {
    // The decision is driven entirely by the branch prompt rendered by
    // <MediaWorkflowOverlay />. We can't infer its presence from
    // dispatch()'s return value: ambient `'*'` subscribers (the alerts
    // bridge) make every event look "handled", so a missing overlay would
    // leave this promise unresolved forever. Detect the purpose-built
    // listener explicitly and fail fast instead.
    if (
      !this.cms.events.hasExplicitListenerFor('media:workflow:confirm-branch')
    ) {
      throw new Error(
        'Cannot start a media editorial workflow: no branch prompt is mounted. ' +
          'Ensure <MediaWorkflowOverlay /> is rendered (TinaCloudProvider mounts it automatically).'
      );
    }

    return new Promise((resolve) => {
      this.cms.events.dispatch<MediaWorkflowConfirmBranchEvent>({
        type: 'media:workflow:confirm-branch',
        branchName,
        baseBranch,
        // A rename on a protected branch can only go through the workflow.
        allowSaveToProtectedBranch: request.opType !== 'rename',
        onConfirm: async (selectedBranchName) => {
          const context = await this.prepareMediaBranch(
            selectedBranchName,
            baseBranch,
            request
          );
          resolve({
            kind: 'workflow',
            context,
          });
        },
        onCancel: () => resolve({ kind: 'cancelled' }),
        onSaveToProtectedBranch: () => resolve({ kind: 'direct' }),
      });
    });
  }

  private async prepareMediaBranch(
    branchName: string,
    baseBranch: string,
    request: MediaWorkflowRequest
  ): Promise<MediaBranchContext> {
    if (this.mediaWorkflowInProgress) {
      throw new Error('A media workflow is already in progress.');
    }
    this.mediaWorkflowInProgress = true;

    try {
      this.cms.events.dispatch({
        type: 'media:workflow:start',
        branchName,
        baseBranch,
      });

      const workflow = await this.api.startMediaEditorialWorkflow({
        branchName,
        baseBranch,
        prTitle: getEditorialWorkflowPrTitle(branchName),
        operation: request.opType,
        repoPath: request.repoPath,
        targetRepoPath: request.targetRepoPath,
      });
      const branchContext = {
        branchName: workflow.branchName || branchName,
        baseBranch,
        requestId: workflow.requestId,
      };

      this.workflowBranchOverride = branchContext.branchName;

      return branchContext;
    } catch (err) {
      this.resetWorkflowState();
      throw err;
    }
  }

  private resetWorkflowState(): void {
    this.workflowBranchOverride = undefined;
    this.mediaWorkflowInProgress = false;
  }

  private async finalizeMediaWorkflow(
    branchContext: MediaBranchContext,
    onCatalogued?: () => Promise<void>
  ): Promise<void> {
    try {
      const result = await this.api.waitForEditorialWorkflowStatus(
        branchContext.requestId,
        (status) => {
          const step =
            MEDIA_WORKFLOW_STATUS_TO_STEP[
              status.status as EditorialWorkflowStatus
            ];
          if (step) {
            this.cms.events.dispatch({
              type: 'media:workflow:step',
              step,
            });
          }
        }
      );

      // The asset is now catalogued in the workflow branch's media index, and
      // the branch override still routes list calls there — run the
      // post-catalogue step before we clear the override.
      if (onCatalogued) await onCatalogued();

      this.resetWorkflowState();
      // The provider only does this on its next render, after a queued upload
      // has already listed the folder.
      this.api.setBranch(result.branchName || branchContext.branchName);

      this.cms.events.dispatch({
        type: 'media:workflow:complete',
        branchName: result.branchName || branchContext.branchName,
      });

      if (result.warning) {
        this.cms.alerts.warn(result.warning, 0);
      }
      this.cms.alerts.success(
        `Branch created successfully - Pull Request at ${
          result?.pullRequestUrl || ''
        }`,
        0
      );
      this.cms.events.dispatch({ type: 'media:workflow:finish' });
    } catch (err) {
      this.resetWorkflowState();
      this.dispatchMediaWorkflowError(err);
    }
  }

  private dispatchMediaWorkflowError(err: unknown): void {
    // `error` carries the code and file the CMS needs to write its own copy;
    // `message` stays for subscribers that predate it.
    this.cms.events.dispatch({
      type: 'media:workflow:error',
      message: err instanceof Error ? err.message : String(err),
      error: err,
    });
  }

  private async runMediaOpWithWorkflow<T>(
    decision: MediaBranchDecision,
    op: () => Promise<T>
  ): Promise<T> {
    if (decision.kind !== 'workflow') return op();
    try {
      const result = await op();
      await this.finalizeMediaWorkflow(decision.context);
      return result;
    } catch (err) {
      this.resetWorkflowState();
      this.cms.events.dispatch({ type: 'media:workflow:finish' });
      throw err;
    }
  }

  private async prepareProtectedMediaBranch(
    opType: 'upload' | 'delete',
    directory: string | undefined,
    filename: string | undefined
  ): Promise<MediaBranchDecision> {
    if (!this.api.usingProtectedBranch()) return { kind: 'direct' };

    const baseBranch = decodeURIComponent(this.api.branch || '');
    const mediaSlug = this.branchSlugForMediaPath(directory, filename);
    const branchName = `media-${opType}-${mediaSlug}`;
    // Uploads mint a new name, so sanitize it to match the upload URL and the
    // committed asset. Deletes reference an *existing* file — use its stored
    // name verbatim, since re-sanitizing could point at a path that doesn't
    // exist for legacy or externally-added files.
    const repoFilename =
      opType === 'upload' && filename ? sanitizeFilename(filename) : filename;
    const repoPath = this.joinMediaPath(directory, repoFilename);
    return this.requestMediaBranchChoice(branchName, baseBranch, {
      opType,
      repoPath,
    });
  }

  private async waitForRequestStatus(
    requestId: string,
    timeoutMessage: string
  ): Promise<void> {
    const startTime = Date.now();
    while (true) {
      // sleep for 1 second
      await new Promise((resolve) => setTimeout(resolve, 1000));

      const { error, message } = await this.api.getRequestStatus(requestId);
      if (error !== undefined) {
        if (error) {
          throw new MediaRequestFailedError(message);
        } else {
          // success
          return;
        }
      }

      if (Date.now() - startTime > 30000) {
        throw new Error(timeoutMessage);
      }
    }
  }

  private async persist_cloud(uploads: MediaUploadOptions[]): Promise<Media[]> {
    // The caller keeps its array and may change it while we wait.
    const media = uploads.map(({ directory, file }) => ({ directory, file }));
    if (media.length === 0) {
      return [];
    }

    // The branch the manager just checked, as it calls `persist` right after.
    const checkedBranch = this.currentBranch();
    const assertSameBranch = () => {
      if (this.currentBranch() !== checkedBranch) {
        throw new MediaBranchChangedError();
      }
    };

    if (!(await this.isAuthenticated())) {
      return [];
    }
    assertSameBranch();

    const firstItem = media[0];
    const decision = await this.prepareProtectedMediaBranch(
      'upload',
      firstItem.directory,
      firstItem.file.name
    );
    if (decision.kind === 'cancelled') return [];

    if (decision.kind === 'workflow') {
      return this.persistCloudViaWorkflow(media, decision.context);
    }

    assertSameBranch();
    const branchQuery = this.branchQueryParam();
    const sentAs = this.sentNames(media);
    for (const item of media) {
      await this.uploadCloudMediaItem(item, branchQuery, {
        waitForStatus: true,
        sentAs: sentAs.get(item)!,
      });
    }
    return this.fetchUploadedEntries(media);
  }

  /**
   * Uploads assets through the editorial workflow. The asset is staged, the
   * server-side workflow catalogues it in the new branch's media index, and
   * only then do we list it — while the branch override still routes list
   * calls to the workflow branch, so the freshly uploaded item is returned to
   * the caller (and added to the media manager) without needing a manual
   * refresh.
   */
  private async persistCloudViaWorkflow(
    media: MediaUploadOptions[],
    branchContext: MediaBranchContext
  ): Promise<Media[]> {
    try {
      const branchQuery = this.branchQueryParam();
      const sentAs = this.sentNames(media);
      for (const item of media) {
        await this.uploadCloudMediaItem(item, branchQuery, {
          waitForStatus: false,
          sentAs: sentAs.get(item)!,
        });
      }

      let entries: Media[] | undefined;
      await this.finalizeMediaWorkflow(branchContext, async () => {
        entries = await this.fetchUploadedEntries(media);
      });
      if (!entries) {
        const names = media.map((item) => `"${sentAs.get(item)}"`).join(', ');
        this.cms.alerts.error(
          `The branch workflow didn't finish. ${names} may have been saved.`,
          { title: 'May have been saved' }
        );
      }
      return entries ?? [];
    } catch (err) {
      this.resetWorkflowState();
      this.cms.events.dispatch({ type: 'media:workflow:finish' });
      throw err;
    }
  }

  /**
   * How a message names each upload: the name it was sent under, with its folder
   * when the same drop sends that name to another folder too.
   */
  private sentNames(
    media: MediaUploadOptions[]
  ): Map<MediaUploadOptions, string> {
    const uploads = media.map((item) => {
      const name = sanitizeFilename(item.file.name);
      return { item, name, path: this.joinMediaPath(item.directory, name) };
    });
    const firstPaths = new Map<string, string>();
    const shared = new Set<string>();
    for (const { name, path } of uploads) {
      const first = firstPaths.get(name);
      if (first === undefined) firstPaths.set(name, path);
      else if (first !== path) shared.add(name);
    }
    return new Map(
      uploads.map(({ item, name, path }) => [
        item,
        shared.has(name) ? path : name,
      ])
    );
  }

  private async uploadCloudMediaItem(
    item: MediaUploadOptions,
    branchQuery: string,
    { waitForStatus, sentAs }: { waitForStatus: boolean; sentAs: string }
  ): Promise<void> {
    // Sanitize the new file's name so the upload URL, the stored asset, and the
    // value later matched in fetchUploadedEntries all agree (macOS exposes
    // filenames in NFD form). Only uploads sanitize — see prepareProtectedMediaBranch.
    const filename = sanitizeFilename(item.file.name);
    const path = this.joinMediaPath(item.directory, filename);
    // The URL is signed for this type, so the PUT must send exactly that value.
    const contentType = item.file.type || 'application/octet-stream';
    const contentTypeQuery = `?contentType=${encodeURIComponent(contentType)}`;
    const res = await this.api.authProvider.fetchWithToken(
      `${this.url}/upload_url/${path}${contentTypeQuery}${branchQuery.replace('?', '&')}`,
      { method: 'GET' }
    );

    if (res.status === 412) {
      const { message = 'Unexpected error generating upload url' } =
        await res.json();
      throw new Error(message);
    }

    const {
      signedUrl,
      requestId,
      contentType: signedContentType,
    } = await res.json();
    if (!signedUrl) {
      throw new Error('Unexpected error generating upload url');
    }

    let uploadRes: Response;
    try {
      uploadRes = await this.fetchFunction(signedUrl, {
        method: 'PUT',
        body: item.file,
        headers: {
          'Content-Type': signedContentType ?? contentType,
          'Content-Length': String(item.file.size),
        },
      });
    } catch (err) {
      throw new MediaUploadUnconfirmedError(sentAs, err);
    }

    if (!uploadRes.ok) {
      const xmlRes = await uploadRes.text();
      const matches = s3ErrorRegex.exec(xmlRes);
      console.error(xmlRes);
      if (!matches) {
        throw new Error('Unexpected error uploading media asset');
      } else {
        throw new Error(`Upload error: '${matches[2]}'`);
      }
    }

    if (waitForStatus) {
      try {
        await this.waitForRequestStatus(
          requestId,
          'Time out waiting for upload to complete'
        );
      } catch (err) {
        if (err instanceof MediaRequestFailedError) throw err;
        throw new MediaUploadUnconfirmedError(sentAs, err);
      }
    }
  }

  private groupMediaByDirectory(
    media: MediaUploadOptions[]
  ): Map<string, MediaUploadOptions[]> {
    const byDirectory = new Map<string, MediaUploadOptions[]>();
    for (const item of media) {
      let dir = item.directory || '';
      while (dir.endsWith('/')) dir = dir.slice(0, -1);
      const bucket = byDirectory.get(dir) ?? [];
      bucket.push(item);
      byDirectory.set(dir, bucket);
    }
    return byDirectory;
  }

  /**
   * Resolves the just-uploaded items to canonical `Media` entries by hitting
   * the assets-api `list` endpoint, which is the source of truth for the
   * `src` URL — including the staging-branch path
   * (`__staging/<branch>/__file/...`) and the per-stage CDN host.
   * Constructing those URLs on the client would mirror server-side branch
   * routing and CDN-host logic, which is fragile to keep in sync.
   *
   * Best-effort: the upload has already succeeded, so a file that isn't on the
   * first page of its directory (e.g. very large directories), or whose listing
   * failed, is left out of the result and named in one dialog.
   */
  private async fetchUploadedEntries(
    media: MediaUploadOptions[]
  ): Promise<Media[]> {
    const byDirectory = this.groupMediaByDirectory(media);

    const thumbnailSizes = [
      { w: 75, h: 75 },
      { w: 400, h: 400 },
      { w: 1000, h: 1000 },
    ];

    const sentAs = this.sentNames(media);
    const results: Media[] = [];
    const notShown = new Set<string>();
    for (const [directory, items] of byDirectory) {
      const found = new Map<string, Media>();
      try {
        const listed = await this.list({
          directory,
          limit: Math.max(100, items.length * 4),
          thumbnailSizes,
        });
        for (const entry of listed.items) {
          if (entry.type === 'file') {
            found.set(entry.filename, entry);
          }
        }
      } catch (err) {
        console.error('Failed to fetch canonical media entries:', err);
      }
      for (const item of items) {
        // The server stores the file under the sanitized name we sent at
        // upload time, so match the canonical listing on the same value.
        const name = sanitizeFilename(item.file.name);
        const entry = found.get(name);
        if (entry) {
          results.push(entry);
        } else {
          notShown.add(sentAs.get(item)!);
        }
      }
    }
    if (notShown.size) {
      const names = [...notShown].map((name) => `"${name}"`).join(', ');
      const [verb, pronoun] =
        notShown.size === 1 ? ['was', 'it'] : ['were', 'them'];
      this.cms.alerts.error(
        `${names} ${verb} uploaded but couldn't be shown here. Refresh the media library and look for ${pronoun}.`,
        { title: 'Uploaded but not shown' }
      );
    }
    return results;
  }

  /** Media root as a `/uploads/`-style prefix for local `src` values. */
  private localMediaFolder(): string {
    const tinaMedia = this.cms.api.tina.schema.schema?.config?.media?.tina;
    const hasTinaMedia =
      Object.keys(tinaMedia || {}).includes('mediaRoot') &&
      Object.keys(tinaMedia || {}).includes('publicFolder');

    // Folder always has leading and trailing slashes
    let folder: string = hasTinaMedia ? tinaMedia.mediaRoot : '/';

    if (!folder.startsWith('/')) {
      // ensure folder always has a /
      folder = '/' + folder;
    }
    if (!folder.endsWith('/')) {
      folder = folder + '/';
    }
    return folder;
  }

  /** Stripped directory does not have leading or trailing slashes */
  private stripDirectorySlashes(directory: string): string {
    let stripped = directory || '';
    if (stripped.startsWith('/')) {
      stripped = stripped.substr(1) || '';
    }
    if (stripped.endsWith('/')) {
      stripped = stripped.substr(0, stripped.length - 1) || '';
    }
    return stripped;
  }

  /** Shared by local upload and local rename so both describe a file identically. */
  private buildLocalMedia(directory: string, filename: string): Media {
    const folder = this.localMediaFolder();
    const strippedDirectory = this.stripDirectorySlashes(directory);
    const below = strippedDirectory
      ? `${strippedDirectory}/${filename}`
      : filename;
    const src = encodeFolderInSrc(`${folder}${below}`, below);

    return {
      type: 'file',
      id: filename,
      filename,
      directory,
      src,
      thumbnails: {
        '75x75': src,
        '400x400': src,
        '1000x1000': src,
      },
    };
  }

  private async persist_local(media: MediaUploadOptions[]): Promise<Media[]> {
    const newFiles: Media[] = [];

    const failures: { name: string; error: unknown }[] = [];

    for (const item of media) {
      try {
        const { file, directory } = item;
        // Normalize/sanitize once and reuse for the FormData filename, the
        // upload URL, the on-disk path, and the value persisted into content,
        // so every layer agrees on the same bytes.
        const safeName = sanitizeFilename(file.name);
        const strippedDirectory = this.stripDirectorySlashes(directory);

        const formData = new FormData();
        // The third arg of FormData#append overrides the part filename — pass
        // the sanitized name so the server reads what the client expects.
        formData.append('file', file, safeName);
        formData.append('directory', directory);
        formData.append('filename', safeName);

        let uploadPath = `${
          strippedDirectory ? `${strippedDirectory}/${safeName}` : safeName
        }`;
        if (uploadPath.startsWith('/')) {
          uploadPath = uploadPath.substr(1);
        }
        const res = await this.fetchFunction(
          `${this.url}/upload/${encodePathSegments(uploadPath)}`,
          {
            method: 'POST',
            body: formData,
          }
        );

        if (res.status != 200) {
          const responseData = await res.json();
          throw new Error(responseData.message);
        }

        const fileRes = await res.json();
        if (fileRes?.success) {
          newFiles.push(this.buildLocalMedia(directory, safeName));
        } else {
          throw new Error('Unexpected error uploading media');
        }
      } catch (error) {
        failures.push({ name: item.file.name, error });
      }
    }
    if (failures.length) {
      if (media.length === 1) throw failures[0].error;
      const lines = failures.map(({ name, error }) => {
        if (error instanceof Error && error.message) {
          return `${name}: ${error.message}`;
        }
        return name;
      });
      throw new Error(lines.join('\n'));
    }
    return newFiles;
  }

  /**
   * `from`/`to` are media-root-relative `directory/filename` paths, matching
   * what the delete route receives.
   */
  private async rename_local(from: string, to: string): Promise<Media> {
    this.setup();

    const res = await this.fetchFunction(`${this.url}/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to }),
    });

    const body = await res.json().catch(() => null);

    if (res.status !== 200 || !body?.success) {
      throw this.toRenameError(res.status, body);
    }

    const lastSlash = to.lastIndexOf('/');
    return this.buildLocalMedia(
      lastSlash === -1 ? '' : to.slice(0, lastSlash),
      lastSlash === -1 ? to : to.slice(lastSlash + 1)
    );
  }

  /**
   * `from`/`to` are media-root-relative `directory/filename` paths. `to` is
   * already sanitised by `previewRename` and is passed through untouched.
   */
  private async rename_cloud(from: string, to: string): Promise<Media> {
    this.setup();

    if (!(await this.isAuthenticated())) {
      throw new MediaRenameError({
        code: 'UNAUTHORIZED',
        message: "You don't have permission to rename this file.",
      });
    }

    const decision = await this.prepareRenameBranch(from, to);
    if (decision.kind === 'cancelled') {
      throw new MediaRenameCancelled();
    }
    if (decision.kind === 'workflow') {
      return this.renameCloudViaWorkflow(from, to, decision.context);
    }
    return this.renameCloudDirect(from, to);
  }

  /** `currentBranch()` is the workflow branch while one is active. */
  private async postCloudRename(
    from: string,
    to: string
  ): Promise<{ path?: string; src?: string; requestId?: string }> {
    const branch = this.currentBranch() || undefined;
    const res = await this.api.authProvider.fetchWithToken(
      `${this.url}/rename`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to, branch }),
      }
    );

    const body = await res.json().catch(() => null);

    if (res.status !== 200 || body?.success !== true) {
      throw this.toCloudRenameError(res.status, body);
    }
    return body;
  }

  private async renameCloudDirect(from: string, to: string): Promise<Media> {
    const result = await this.postCloudRename(from, to);

    if (result.requestId) {
      try {
        await this.waitForRequestStatus(
          result.requestId,
          'Time out waiting for rename to complete'
        );
      } catch (error) {
        // The media index already shows the rename, so don't claim it failed.
        const detail =
          error instanceof Error && error.message
            ? `${error.message}. `
            : 'Failed to confirm the rename. ';
        throw new MediaRenameError({
          code: 'BACKEND_FAILURE',
          message: `${detail}The file may still have been renamed — refresh the media library to check.`,
        });
      }
    }

    return this.resolveRenamedMedia(result.path || to, result.src);
  }

  /**
   * Completion is the workflow status, not the rename request status: only the
   * former waits for the branch, the media index and the pull request.
   */
  private async renameCloudViaWorkflow(
    from: string,
    to: string,
    branchContext: MediaBranchContext
  ): Promise<Media> {
    let renamed: Media | undefined;

    try {
      const result = await this.postCloudRename(from, to);

      await this.finalizeMediaWorkflow(branchContext, async () => {
        renamed = await this.resolveRenamedMedia(result.path || to, result.src);
      });
    } catch (err) {
      // A failed rename leaves the progress modal up with no error of its own.
      this.resetWorkflowState();
      this.cms.events.dispatch({ type: 'media:workflow:finish' });
      throw err;
    }

    // finalizeMediaWorkflow dispatches failures instead of throwing, so an
    // unresolved entry is the only signal that it did not complete. Deliberately
    // no `media:workflow:finish` here: it would hide the error the overlay shows.
    if (!renamed) {
      throw new MediaRenameError({
        code: 'BACKEND_FAILURE',
        message:
          'The rename was staged but the branch workflow did not complete. ' +
          'Check the branch in TinaCloud before trying again.',
      });
    }
    return renamed;
  }

  private async prepareRenameBranch(
    from: string,
    to: string
  ): Promise<MediaBranchDecision> {
    if (!this.api.usingProtectedBranch()) return { kind: 'direct' };

    const baseBranch = decodeURIComponent(this.api.branch || '');
    const { directory, filename } = this.splitMediaPath(from);
    const branchName = `media-rename-${this.branchSlugForMediaPath(
      directory,
      filename
    )}`;

    // `from` verbatim: re-sanitising could miss legacy or externally added files.
    return this.requestMediaBranchChoice(branchName, baseBranch, {
      opType: 'rename',
      repoPath: from,
      targetRepoPath: to,
    });
  }

  private splitMediaPath(path: string): {
    directory: string;
    filename: string;
  } {
    const lastSlash = path.lastIndexOf('/');
    return lastSlash === -1
      ? { directory: '', filename: path }
      : {
          directory: path.slice(0, lastSlash),
          filename: path.slice(lastSlash + 1),
        };
  }

  /**
   * The listing is the source of truth for `src` (staging path, per-stage CDN
   * host) and thumbnails; the rename response is the fallback when the entry
   * isn't on the first page.
   */
  private async resolveRenamedMedia(
    targetPath: string,
    srcFromResponse?: string
  ): Promise<Media> {
    const { directory, filename } = this.splitMediaPath(targetPath);

    try {
      const listed = await this.list({
        directory,
        limit: 100,
        thumbnailSizes: CANONICAL_THUMBNAIL_SIZES,
      });
      const entry = listed.items.find(
        (item) => item.type === 'file' && item.filename === filename
      );
      if (entry) return entry;
    } catch (error) {
      console.error('Failed to fetch the canonical media entry:', error);
    }

    const src = srcFromResponse || '';
    return {
      type: 'file',
      id: filename,
      filename,
      directory,
      src,
      thumbnails: CANONICAL_THUMBNAIL_SIZES.reduce(
        (acc, size) => {
          acc[`${size.w}x${size.h}`] = this.genThumbnail(src, size);
          return acc;
        },
        {} as Record<string, string>
      ),
    };
  }

  private toCloudRenameError(status: number, body: any): MediaRenameError {
    const message =
      typeof body?.message === 'string' && body.message
        ? body.message
        : 'Failed to rename the file.';

    if (RENAME_ERROR_CODES.includes(body?.code)) {
      return new MediaRenameError({ code: body.code, message });
    }

    // Unlike the local dev server, a 404 here means the asset is missing rather
    // than the route being unavailable.
    let code: MediaRenameErrorCode;
    if (status === 401 || status === 403) {
      code = 'UNAUTHORIZED';
    } else if (status === 404) {
      code = 'NOT_FOUND';
    } else if (status === 409) {
      code = 'NAME_COLLISION';
    } else {
      code = 'BACKEND_FAILURE';
    }
    return new MediaRenameError({ code, message });
  }

  private toRenameError(status: number, body: any): MediaRenameError {
    if (body?.code) {
      return new MediaRenameError({
        code: body.code,
        message: body.message || 'Failed to rename the file.',
      });
    }
    // No structured body: a CLI predating the /media/rename route lets the
    // request fall through to the dev server's own handling.
    return new MediaRenameError({
      code:
        status === 404 || status === 200 ? 'UNSUPPORTED' : 'BACKEND_FAILURE',
      message:
        status === 404 || status === 200
          ? 'This version of the TinaCMS CLI does not support renaming media. Update @tinacms/cli to rename files.'
          : 'Failed to rename the file.',
    });
  }

  async persist(media: MediaUploadOptions[]): Promise<Media[]> {
    this.setup();

    // Also covers static repo media, which browses read-only self-hosted but
    // still can't accept uploads without an external store.
    if (this.isUnsupportedSelfHostedRepoMedia()) {
      throw E_SELF_HOSTED_MEDIA;
    }

    if (this.isLocal) {
      return this.persist_local(media);
    } else {
      return this.persist_cloud(media);
    }
  }

  private genThumbnail(src: string, dimensions: { w: number; h: number }) {
    return !this.isLocal
      ? `${src}?fit=crop&max-w=${dimensions.w}&max-h=${dimensions.h}`
      : src;
  }

  async list(options?: MediaListOptions): Promise<MediaList> {
    this.setup();

    if (this.staticMedia) {
      const offset = options.offset || 0;
      const media = this.staticMedia[String(offset)];
      let hasMore = false;
      if (this.staticMedia[String(Number(offset) + 20)]) {
        hasMore = true;
      }
      if (options.directory) {
        let depth = 0;
        const pathToDirectory = options.directory.split('/');
        let currentFolder = media;
        let hasMore = false;
        while (depth < pathToDirectory.length) {
          const nextFolder = currentFolder.find(
            (item) =>
              item.type === 'dir' && item.filename === pathToDirectory[depth]
          );
          if (nextFolder) {
            const offset = options.offset || 0;
            currentFolder = nextFolder.children[String(offset)];
            if (nextFolder.children[String(Number(offset) + 20)]) {
              hasMore = true;
            }
          }
          depth++;
        }
        return {
          items: currentFolder,
          nextOffset: hasMore ? Number(offset) + 20 : null,
        };
      }
      return {
        items: media,
        nextOffset: hasMore ? Number(offset) + 20 : null,
      };
    }

    let res;
    if (!this.isLocal) {
      const encodedBranch = this.encodedBranchParam();
      res = await this.api.authProvider.fetchWithToken(
        `${this.listUrl}/list/${options.directory || ''}?limit=${
          options.limit || 20
        }${options.offset ? `&cursor=${encodeURIComponent(options.offset)}` : ''}${
          encodedBranch ? `&branch=${encodedBranch}` : ''
        }${
          options.search ? `&search=${encodeURIComponent(options.search)}` : ''
        }${
          options.ext?.length
            ? `&ext=${encodeURIComponent(options.ext.join(','))}`
            : ''
        }`
      );

      if (res.status == 401) {
        throw E_UNAUTHORIZED;
      }

      if (res.status == 404) {
        throw E_BAD_ROUTE;
      }
    } else {
      res = await this.fetchFunction(
        `${this.url}/list/${encodePathSegments(options.directory || '')}?limit=${
          options.limit || 20
        }${options.offset ? `&cursor=${encodeURIComponent(options.offset)}` : ''}${
          options.search ? `&search=${encodeURIComponent(options.search)}` : ''
        }${
          options.ext?.length
            ? `&ext=${encodeURIComponent(options.ext.join(','))}`
            : ''
        }`
      );

      if (res.status == 404) {
        throw E_BAD_ROUTE;
      }

      // The server refuses folder names that look like path traversal.
      if (res.status == 403) {
        return { items: [], nextOffset: 0 };
      }

      if (res.status >= 500) {
        const { e } = await res.json();
        const error = new Error('Unexpected error');
        console.error(e);
        throw error;
      }
    }
    const { cursor, files, directories } = await res.json();

    const items: Media[] = [];
    for (const dir of directories) {
      items.push({
        type: 'dir',
        id: dir,
        directory: options.directory || '',
        filename: dir,
      });
    }

    const directory = this.stripDirectorySlashes(
      this.isLocal
        ? requestedFolder(options.directory || '')
        : options.directory
    );
    for (const file of files) {
      const src = this.isLocal
        ? encodeFolderInSrc(
            file.src,
            directory ? `${directory}/${file.filename}` : file.filename
          )
        : file.src;
      items.push({
        directory: options.directory || '',
        type: 'file',
        id: file.filename,
        filename: file.filename,
        src,
        thumbnails: options.thumbnailSizes.reduce((acc, { w, h }) => {
          acc[`${w}x${h}`] = this.genThumbnail(src, { w, h });
          return acc;
        }, {}),
      });
    }

    return {
      items,
      nextOffset: cursor || 0,
    };
  }

  parse = (img) => {
    return img.src;
  };

  async delete(media: Media) {
    if (this.isUnsupportedSelfHostedRepoMedia()) {
      throw E_SELF_HOSTED_MEDIA;
    }

    const path = this.joinMediaPath(media.directory, media.filename);
    if (!this.isLocal) {
      if (await this.isAuthenticated()) {
        const decision = await this.prepareProtectedMediaBranch(
          'delete',
          media.directory,
          media.filename
        );
        if (decision.kind === 'cancelled') return;
        await this.runMediaOpWithWorkflow(decision, async () => {
          const branchQuery = this.branchQueryParam();
          const res = await this.api.authProvider.fetchWithToken(
            `${this.url}/${path}${branchQuery}`,
            { method: 'DELETE' }
          );
          if (res.status !== 200) {
            throw new Error('Unexpected error deleting media asset');
          }
          const { requestId } = await res.json();

          if (decision.kind !== 'workflow') {
            await this.waitForRequestStatus(
              requestId,
              'Time out waiting for delete to complete'
            );
          }
        });
      } else {
        throw E_UNAUTHORIZED;
      }
    } else {
      await this.fetchFunction(`${this.url}/${encodePathSegments(path)}`, {
        method: 'DELETE',
      });
    }
  }
}
