/**

*/

import {
  v2 as cloudinary,
  type UploadApiOptions,
  type UploadApiResponse,
} from 'cloudinary';
import type { Media, MediaListOptions } from 'tinacms';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { NextApiRequest, NextApiResponse } from 'next';
import multer from 'multer';
import { promisify } from 'util';
import { resolveKey, resolveDirectory, MediaKeyError } from './media-key';
import { escapeSearchValue } from './search-expression';
import { safeUploadName } from './upload-filename';
import { isDisallowedUploadType } from './upload-type';

export interface CloudinaryConfig {
  cloud_name: string;
  api_key: string;
  api_secret: string;
  authorized: (req: NextApiRequest, res: NextApiResponse) => Promise<boolean>;
}

export interface CloudinaryOptions {
  useHttps?: boolean;
}

export const mediaHandlerConfig = {
  api: {
    bodyParser: false,
  },
};

export const createMediaHandler = (
  config: CloudinaryConfig,
  options?: CloudinaryOptions
) => {
  cloudinary.config(Object.assign({ secure: true }, config));

  return async (req: NextApiRequest, res: NextApiResponse) => {
    const isAuthorized = await config.authorized(req, res);
    // make sure the user is authorized to upload
    if (!isAuthorized) {
      res.status(401).json({ message: 'sorry this user is unauthorized' });
      return;
    }
    switch (req.method) {
      case 'GET':
        return listMedia(req, res, config.cloud_name, options);
      case 'POST':
        return uploadMedia(req, res);
      case 'DELETE':
        return deleteAsset(req, res);
      default:
        res.end(404);
    }
  };
};

async function uploadMedia(req: NextApiRequest, res: NextApiResponse) {
  const tempDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'tina-upload-')
  );
  try {
    await storeUpload(req, res, tempDir);
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
}

async function storeUpload(
  req: NextApiRequest,
  res: NextApiResponse,
  tempDir: string
) {
  const upload = promisify(
    multer({
      storage: multer.diskStorage({
        destination: (req, file, cb) => {
          cb(null, tempDir);
        },
        filename: (req, file, cb) => {
          cb(null, safeUploadName(file.originalname));
        },
      }),
    }).single('file')
  );

  // @ts-ignore
  await upload(req, res);

  // @ts-ignore - multer augments the request with `file`
  if (!req.file) {
    return res.status(400).json({ message: 'file is required' });
  }

  const { directory } = req.body;
  // @ts-ignore - multer augments the request with `file`
  const filename: string = req.file.originalname;

  if (isDisallowedUploadType(filename)) {
    return res.status(415).json({ message: 'Unsupported file type' });
  }

  let folder: string;
  try {
    // Cloudinary has no mediaRoot concept yet; an empty folder (root upload)
    // is allowed, but traversal / absolute folders are rejected.
    const rawFolder = (directory || '').replace(/^\/+/, '');
    folder = rawFolder ? resolveKey('', rawFolder, { decode: false }) : '';
    // Validate the filename with the same rules, only to reject illegal names.
    resolveKey('', filename, { decode: false });
  } catch (e) {
    if (e instanceof MediaKeyError) {
      return res.status(400).json({ message: e.message });
    }
    throw e;
  }

  try {
    // @ts-ignore - multer augments the request with `file`
    const filePath: string = req.file.path;
    const options = {
      folder,
      use_filename: true,
      unique_filename: false,
      overwrite: false,
      // An upload preset can turn this on, and then the answer has no id.
      async: false,
      resource_type: 'auto' as const,
    };
    let result = await cloudinary.uploader.upload(filePath, options);
    if (result.existing) {
      result = await uploadUnderFreeNumber(filePath, options, result);
    }
    if (!result) {
      return res
        .status(409)
        .json({ message: `File already exists: '${filename}'` });
    }

    res.json(result);
  } catch (error) {
    res
      .status(error.http_code || 500)
      .json({ message: findErrorMessage(error) });
  }
}

/**
 * Uploads again as `<name>-1`, `<name>-2`… for a file whose id Cloudinary says
 * is taken. Resolves with nothing when five free-looking numbers are taken too.
 */
async function uploadUnderFreeNumber(
  filePath: string,
  options: UploadApiOptions,
  { public_id, resource_type }: UploadApiResponse
) {
  const nameStart = public_id.lastIndexOf('/') + 1;
  const name = public_id.slice(nameStart);
  // Only a raw id carries its extension.
  const ext = resource_type === 'raw' ? path.extname(name) : '';
  const base = name.slice(0, name.length - ext.length);
  const idFolder = public_id.slice(0, nameStart);
  const taken = await idsStartingWith(`${idFolder}${base}-`, resource_type);
  if (!taken) {
    const message = `Too many files have names like "${base}-1", so no free number was found. Rename the file and upload it again.`;
    throw Object.assign(new Error(message), { http_code: 409 });
  }

  let attempts = 0;
  for (let n = 1; attempts < 5; n++) {
    const numbered = `${base}-${n}${ext}`;
    if (taken.has(idFolder + numbered)) continue;
    attempts++;
    const result = await cloudinary.uploader.upload(filePath, {
      ...options,
      public_id: numbered,
    });
    if (!result.existing) return result;
  }
}

/** Each page is a call against the Admin API's hourly limit. */
const MAX_ID_PAGES = 10;

/** Resolves with nothing when there are more ids than `MAX_ID_PAGES` hold. */
async function idsStartingWith(prefix: string, resource_type: string) {
  const ids = new Set<string>();
  let next_cursor: string | undefined;
  for (let pages = 0; pages < MAX_ID_PAGES; pages++) {
    const page = await cloudinary.api.resources({
      type: 'upload',
      resource_type,
      prefix,
      max_results: 500,
      next_cursor,
    });
    for (const { public_id } of page.resources) ids.add(public_id);
    next_cursor = page.next_cursor;
    if (!next_cursor) return ids;
  }
}

// Cloudinary's own text, which this repo can't enforce. Fixed folder accounts
// are still told apart by it.
const MISSING_FOLDER_MESSAGE = "Can't find folder with path";

const folderModes = new Map<string, 'dynamic' | 'fixed'>();

/** Marks the cursor of a search by `asset_folder`, so later pages use it too. */
const ASSET_FOLDER_OFFSET = 'asset_folder:';

/**
 * Accounts in dynamic folder mode can't be searched by `folder`. A mode that
 * can't be read counts as fixed for this request only.
 */
async function usesAssetFolders(cloudName: string) {
  let mode = folderModes.get(cloudName);
  if (!mode) {
    try {
      const { settings } = await cloudinary.api.config({ settings: true });
      mode = settings?.folder_mode;
    } catch {
      return false;
    }
    if (mode === 'dynamic' || mode === 'fixed') {
      folderModes.set(cloudName, mode);
    }
  }
  return mode === 'dynamic';
}

async function listMedia(
  req: NextApiRequest,
  res: NextApiResponse,
  cloudName: string,
  opts?: CloudinaryOptions
) {
  try {
    // A repeated query param (?directory=a&directory=b) arrives as an array,
    // so narrow it before it reaches the string-typed escaper below.
    const rawDirectory = req.query.directory;
    const directory = Array.isArray(rawDirectory)
      ? rawDirectory[0]
      : rawDirectory;

    const mediaListOptions: MediaListOptions = {
      directory: directory || '""',
      limit: parseInt(req.query.limit as string, 10) || 500,
      offset: Array.isArray(req.query.offset)
        ? req.query.offset[0]
        : req.query.offset,
      filesOnly: req.query.filesOnly === 'true' || false,
    };

    const useRootDirectory =
      !mediaListOptions.directory ||
      mediaListOptions.directory === '/' ||
      mediaListOptions.directory === '""';

    if (!useRootDirectory) {
      try {
        // Validation only: rejects traversal but does NOT bound the listing
        // the way resolveDirectory bounds the S3/DOS prefix. The normalised
        // result is discarded; its trailing slash matches no folder= term.
        resolveDirectory(mediaListOptions.directory);
      } catch (e) {
        if (e instanceof MediaKeyError) {
          res.status(400).json({ message: e.message });
          return;
        }
        throw e;
      }
    }

    const offset = mediaListOptions.offset as string | undefined;
    const byAssetFolder = offset
      ? offset.startsWith(ASSET_FOLDER_OFFSET)
      : await usesAssetFolders(cloudName);
    const cursor =
      offset && byAssetFolder
        ? offset.slice(ASSET_FOLDER_OFFSET.length)
        : offset;

    const field = byAssetFolder ? 'asset_folder' : 'folder';
    const query = useRootDirectory
      ? `${field}=""`
      : `${field}="${escapeSearchValue(mediaListOptions.directory)}"`;

    const response = await cloudinary.search
      .expression(query)
      .max_results(mediaListOptions.limit)
      .next_cursor(cursor)
      .execute();

    const files = response.resources.map(
      getCloudinaryToTinaFunc(opts, byAssetFolder)
    );
    const nextOffset =
      byAssetFolder && response.next_cursor
        ? `${ASSET_FOLDER_OFFSET}${response.next_cursor}`
        : response.next_cursor;

    //@ts-ignore TODO: Open PR to cloudinary-core
    cloudinary.api.folders = (directory: string = '""') => {
      if (useRootDirectory) {
        return cloudinary.api.root_folders();
      } else {
        return cloudinary.api.sub_folders(directory);
      }
    };
    let folders: string[] = [];
    let folderRes = null;

    if (mediaListOptions.filesOnly) {
      res.json({
        items: [...files],
        offset: nextOffset,
      });
      return;
    }

    try {
      // @ts-ignore
      folderRes = await cloudinary.api.folders(mediaListOptions.directory);
    } catch (e) {
      // If the folder doesn't exist, just return an empty array
      // Only a 404 or an error with no status can mean that. A 404 by
      // `asset_folder` always does; otherwise the text has to say so.
      const status = e.error?.http_code;
      const saysMissing = e.error?.message?.startsWith(MISSING_FOLDER_MESSAGE);
      if (
        status === 404 ? byAssetFolder || saysMissing : !status && saysMissing
      ) {
        // ignore
      } else {
        console.error('Error getting folders');
        console.error(e);
        throw e;
      }
    }

    if (folderRes?.folders) {
      folders = folderRes.folders.map(function (folder: {
        name: string;
        path: string;
      }): Media {
        'empty-repo/004';
        return {
          id: folder.path,
          type: 'dir',
          filename: path.basename(folder.path),
          directory: path.dirname(folder.path),
        };
      });
    }

    res.json({
      items: [...folders, ...files],
      offset: nextOffset,
    });
  } catch (e) {
    console.log(e);
    res.status(500);
    const message = findErrorMessage(e);
    res.json({ e: message });
  }
}

/**
 * we're getting inconsistent errors in this try-catch
 * sometimes we just get a string, sometimes we get the whole response.
 * I suspect this is coming from Cloudinary SDK so let's just try to
 * normalize it into a string here.
 */
const findErrorMessage = (e: any) => {
  if (typeof e == 'string') return e;
  if (e.message) return e.message;
  if (e.error && e.error.message) return e.error.message;
  return 'an error occurred';
};

const RESOURCE_TYPES = ['image', 'video', 'raw'];

/**
 * Which of the files sharing an id to destroy, or nothing for a request that
 * must be refused: only uploaded files may go. With no kind named, Cloudinary
 * takes the uploaded image. The SDK puts `resource_type` in the address it
 * calls, so only known values pass.
 */
function destroyOptions({ resource_type, type }: NextApiRequest['query']) {
  if (resource_type === undefined && type === undefined) return {};
  if (
    typeof resource_type === 'string' &&
    RESOURCE_TYPES.includes(resource_type) &&
    type === 'upload'
  ) {
    return { resource_type, type };
  }
}

async function deleteAsset(req: NextApiRequest, res: NextApiResponse) {
  const { media } = req.query;
  const [, rawPublicId] = media as string[];

  let public_id: string;
  try {
    // The framework already decodes the route param once; decoding again here
    // would mangle keys containing a literal "%" (e.g. "100%off.png").
    public_id = resolveKey('', rawPublicId, { decode: false });
  } catch (e) {
    if (e instanceof MediaKeyError) {
      return res.status(400).json({ message: e.message });
    }
    throw e;
  }

  const options = destroyOptions(req.query);
  if (!options) {
    return res
      .status(400)
      .json({ message: 'Only uploaded files can be deleted.' });
  }

  cloudinary.uploader.destroy(public_id, options, (err: any) => {
    if (err) res.status(500);
    res.json({
      err,
      public_id,
    });
  });
}
function getCloudinaryToTinaFunc(
  opts: CloudinaryOptions,
  byAssetFolder: boolean
) {
  return function cloudinaryToTina(file: any): Media {
    // TODO: I want to use this but it seams we might have to update our webpack config in order to do this in node
    // const useHttps = opts?.useHttps ?? true

    // Default to true
    let useHttps = true;
    if (typeof opts !== 'undefined' && typeof opts.useHttps !== 'undefined') {
      useHttps = opts.useHttps;
    }

    const sel = useHttps ? ('secure_url' as const) : ('url' as const);

    const filename = path.basename(file.public_id);
    // A file moved in dynamic folder mode keeps its id, not its folder.
    const directory = byAssetFolder
      ? file.asset_folder
      : path.dirname(file.public_id);

    return {
      id: file.public_id,
      filename,
      directory,
      src: file[sel],
      thumbnails: {
        '75x75': transformCloudinaryImage(file[sel], 'w_75,h_75,c_fit,q_auto'),
        '400x400': transformCloudinaryImage(
          file[sel],
          'w_400,h_400,c_fit,q_auto'
        ),
        '1000x1000': transformCloudinaryImage(
          file[sel],
          'w_1000,h_1000,c_fit,q_auto'
        ),
      },
      type: 'file',
    };
  };
}

function transformCloudinaryImage(
  url: string,
  transformations: string
): string {
  const parts = url.split('/image/upload/');

  if (parts.length === 2) {
    return parts[0] + '/image/upload/' + transformations + '/' + parts[1];
  }

  return url;
}
