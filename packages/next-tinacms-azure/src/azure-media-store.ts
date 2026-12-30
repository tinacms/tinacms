import type {
  Media,
  MediaList,
  MediaListOptions,
  MediaStore,
  MediaUploadOptions,
} from 'tinacms';
import { DEFAULT_MEDIA_UPLOAD_TYPES, sanitizeFilename } from 'tinacms';
import { E_UNAUTHORIZED, E_BAD_ROUTE, interpretErrorMessage } from './errors';

export type AzureMediaStoreOptions = {
  baseUrl?: string;
};

export class AzureMediaStore implements MediaStore {
  baseUrl: string;
  constructor(options?: AzureMediaStoreOptions) {
    this.baseUrl = options?.baseUrl || '/api/azure/media';
  }
  fetchFunction = (input: RequestInfo, init?: RequestInit) =>
    fetch(input, init);

  accept = DEFAULT_MEDIA_UPLOAD_TYPES;

  async persist(media: MediaUploadOptions[]): Promise<Media[]> {
    const newFiles: Media[] = [];

    const failures: { name: string; error: unknown }[] = [];

    for (const item of media) {
      try {
        const { file, directory } = item;
        // Normalize/sanitize so the name sent to Azure matches the value later
        // persisted into content fields.
        const safeName = sanitizeFilename(file.name);
        const formData = new FormData();
        formData.append('file', file, safeName);
        formData.append('directory', directory);
        formData.append('filename', safeName);

        const res = await this.fetchFunction(this.baseUrl, {
          method: 'POST',
          body: formData,
        });

        if (res.status !== 200) {
          const responseData = await res.json();
          throw new Error(responseData.message);
        }
        const fileRes = await res.json();

        const parsedRes: Media = {
          type: 'file',
          id: fileRes.name,
          filename: fileRes.filename,
          directory: '/',
          thumbnails: {
            '75x75': fileRes.url,
            '400x400': fileRes.url,
            '1000x1000': fileRes.url,
          },
          src: fileRes.url,
        };

        newFiles.push(parsedRes);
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
    await this.fetchFunction(
      `${this.baseUrl}/${encodeURIComponent(media.id)}`,
      {
        method: 'DELETE',
      }
    );
  }
  async list(options: MediaListOptions): Promise<MediaList> {
    const query = this.buildQuery(options);
    const response = await this.fetchFunction(this.baseUrl + query);

    if (response.status === 401) {
      throw E_UNAUTHORIZED;
    }
    if (response.status === 404) {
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

  parse = (img: Media) => {
    return img.src;
  };

  buildQuery(options: MediaListOptions): string {
    const params = Object.entries(options)
      .filter(([_, value]) => value !== '' && value !== undefined)
      .map(([key, value]) => {
        return typeof value === 'object'
          ? `${key}=${encodeURIComponent(JSON.stringify(value))}`
          : `${key}=${encodeURIComponent(String(value))}`;
      })
      .join('&');

    return `?${params}`;
  }
}
