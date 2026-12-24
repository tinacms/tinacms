import type {
  Media,
  MediaList,
  MediaListOptions,
  MediaStore,
  MediaUploadOptions,
} from 'tinacms';
import { DEFAULT_MEDIA_UPLOAD_TYPES, sanitizeFilename } from 'tinacms';

import { E_UNAUTHORIZED, E_BAD_ROUTE, interpretErrorMessage } from './errors';

export class DOSMediaStore implements MediaStore {
  fetchFunction = (input: RequestInfo, init?: RequestInit) => {
    return fetch(input, init);
  };
  accept = DEFAULT_MEDIA_UPLOAD_TYPES;

  async persist(media: MediaUploadOptions[]): Promise<Media[]> {
    const newFiles: Media[] = [];

    const failures: { name: string; error: unknown }[] = [];

    for (const item of media) {
      try {
        const { file, directory } = item;
        // Normalize/sanitize so the name sent to DigitalOcean Spaces matches
        // the value later persisted into content fields.
        const safeName = sanitizeFilename(file.name);
        const formData = new FormData();
        formData.append('file', file, safeName);
        formData.append('directory', directory);
        formData.append('filename', safeName);

        const res = await this.fetchFunction(`/api/dos/media`, {
          method: 'POST',
          body: formData,
        });

        if (res.status != 200) {
          const responseData = await res.json();
          throw new Error(responseData.message);
        }
        const fileRes = await res.json();
        /**
         * Images uploaded to Digital Ocean Space aren't instantly available via the API;
         * waiting a couple seconds here seems to ensure they show up in the next fetch.
         */
        await new Promise((resolve) => {
          setTimeout(resolve, 2000);
        });
        /**
         * Format the response from Digital Ocean Space to match Media interface
         * Valid Digital Ocean Space `resource_type` values: `image`, `video`, `raw` and `auto`
         * uploading a directory is not supported as such, type is defaulted to `file`
         * https://dos.com/documentation/upload_images#uploading_with_a_direct_call_to_the_rest_api
         */

        newFiles.push(fileRes);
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
  async delete(media: Media) {
    await this.fetchFunction(`/api/dos/media/${encodeURIComponent(media.id)}`, {
      method: 'DELETE',
    });
  }
  async list(options: MediaListOptions): Promise<MediaList> {
    const query = this.buildQuery(options);
    const response = await this.fetchFunction('/api/dos/media' + query);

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

  private buildQuery(options: MediaListOptions) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(options)) {
      if (value !== '' && value !== undefined) {
        params.append(key, String(value));
      }
    }

    return `?${params}`;
  }
}
