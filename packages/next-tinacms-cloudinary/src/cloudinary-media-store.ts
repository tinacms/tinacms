import type {
  Media,
  MediaList,
  MediaListOptions,
  MediaStore,
  MediaUploadOptions,
} from 'tinacms';
import { DEFAULT_MEDIA_UPLOAD_TYPES, sanitizeFilename } from 'tinacms';
import { E_UNAUTHORIZED, E_BAD_ROUTE, interpretErrorMessage } from './errors';

/**
 * The kind of file and delivery type in a Cloudinary address. A cloud may
 * itself be named `raw`, `image` or `video`, so a kind never follows the slash.
 */
const ASSET_ADDRESS =
  /\/(image|video|raw)\/(?!(?:image|video|raw)\/)([a-z0-9_]+)\//;

export type CloudinaryMediaStoreOptions = {
  baseUrl?: string;
};

const withSavedNames = (
  cause: unknown,
  renamed: { from: string; to: string }[]
): Error => {
  let reason: string;
  if (cause instanceof Error) {
    reason = cause.message;
  } else {
    reason = String(cause);
  }
  const names = renamed
    .map(({ from, to }) => `"${from}" as "${to}"`)
    .join(', ');
  return new Error(`${reason}\n\nSaved under new names: ${names}.`, { cause });
};

export class CloudinaryMediaStore implements MediaStore {
  baseUrl: string;
  constructor(options?: CloudinaryMediaStoreOptions) {
    this.baseUrl = options?.baseUrl || '/api/cloudinary/media';
  }
  fetchFunction = (input: RequestInfo, init?: RequestInit) =>
    fetch(input, init);

  accept = DEFAULT_MEDIA_UPLOAD_TYPES;

  async persist(media: MediaUploadOptions[]): Promise<Media[]> {
    const newFiles: Media[] = [];
    const renamed: { from: string; to: string }[] = [];

    try {
      for (const item of media) {
        const { file, directory } = item;
        // Normalize/sanitize so the name sent to Cloudinary matches the value
        // later persisted into content fields.
        const safeName = sanitizeFilename(file.name);
        const formData = new FormData();
        formData.append('file', file, safeName);
        formData.append('directory', directory);
        formData.append('filename', safeName);

        const res = await this.fetchFunction(this.baseUrl, {
          method: 'POST',
          body: formData,
        });

        if (res.status != 200) {
          const responseData = await res.json();
          throw new Error(responseData.message);
        }
        const fileRes = await res.json();
        /**
         * Images uploaded to Cloudinary aren't instantly available via the API;
         * waiting a couple seconds here seems to ensure they show up in the next fetch.
         */
        await new Promise((resolve) => {
          setTimeout(resolve, 2000);
        });
        const savedName: string = fileRes.public_id.split('/').pop();
        const sentBase = safeName.replace(/(?<=.)\.[^.]+$/, '');
        if (savedName !== safeName && savedName !== sentBase) {
          renamed.push({ from: safeName, to: savedName });
        }
        /**
         * Format the response from Cloudinary to match Media interface
         * Valid Cloudinary `resource_type` values: `image`, `video`, `raw` and `auto`
         * uploading a directory is not supported as such, type is defaulted to `file`
         * https://cloudinary.com/documentation/upload_images#uploading_with_a_direct_call_to_the_rest_api
         */
        const parsedRes: Media = {
          type: 'file',
          id: fileRes.public_id,
          filename: savedName,
          directory: '/',
          thumbnails: {
            '75x75': fileRes.secure_url,
            '400x400': fileRes.secure_url,
            '1000x1000': fileRes.secure_url,
          },
          src: fileRes.secure_url,
        };

        newFiles.push(parsedRes);
      }
    } catch (error) {
      if (!renamed.length) throw error;
      throw withSavedNames(error, renamed);
    }
    return newFiles;
  }
  async delete(media: Media) {
    // Cloudinary keeps ids apart by kind of file, which its addresses name.
    const [, resourceType, deliveryType] =
      media.src?.match(ASSET_ADDRESS) ?? [];
    const query = resourceType
      ? `?${new URLSearchParams({ resource_type: resourceType, type: deliveryType })}`
      : '';
    const res = await this.fetchFunction(
      `${this.baseUrl}/${encodeURIComponent(media.id)}${query}`,
      {
        method: 'DELETE',
      }
    );
    if (!res.ok) {
      // A proxy's error page isn't JSON.
      const body = await res.json().catch(() => null);
      throw new Error(body?.message || 'Failed to delete file');
    }
  }
  async list(options: MediaListOptions): Promise<MediaList> {
    const query = this.buildQuery(options);
    const response = await this.fetchFunction(this.baseUrl + query);

    if (response.status == 401) {
      throw E_UNAUTHORIZED;
    }
    if (response.status == 404) {
      throw E_BAD_ROUTE;
    }
    if (response.status >= 500) {
      const { e } = await response.json();
      const error = interpretErrorMessage(e);
      throw error;
    }
    const { items, offset } = await response.json();
    return {
      items: items.map((item) => item),
      nextOffset: offset,
    };
  }

  parse = (img) => {
    return img.src;
  };

  buildQuery(options: MediaListOptions) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(options)) {
      if (value !== '' && value !== undefined) {
        params.append(key, String(value));
      }
    }

    return `?${params}`;
  }
}
