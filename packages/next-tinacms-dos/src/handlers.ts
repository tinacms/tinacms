/**

*/

import {
  _Object,
  S3Client,
  S3ClientConfig,
  ListObjectsCommand,
  ListObjectsCommandInput,
  PutObjectCommand,
  PutObjectCommandInput,
  DeleteObjectCommand,
  DeleteObjectCommandInput,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import type { Media, MediaListOptions } from 'tinacms';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { NextApiRequest, NextApiResponse } from 'next';
import multer from 'multer';
import { resolveKey, resolveDirectory, MediaKeyError } from './media-key';
import { safeUploadName } from './upload-filename';
import { isDisallowedUploadType } from './upload-type';
import { resolveUploadContentType } from './upload-content-type';
import { promisify } from 'util';

export interface DOSConfig {
  config: S3ClientConfig;
  bucket: string;
  mediaRoot?: string;
  authorized: (_req: NextApiRequest, _res: NextApiResponse) => Promise<boolean>;
}

export interface DOSOptions {
  cdnUrl?: string;
}

export const mediaHandlerConfig = {
  api: {
    bodyParser: false,
  },
};

export const createMediaHandler = (config: DOSConfig, options?: DOSOptions) => {
  const client = new S3Client(config.config);
  const bucket = config.bucket;
  let mediaRoot = config.mediaRoot || '';
  if (mediaRoot) {
    if (!mediaRoot.endsWith('/')) {
      mediaRoot = mediaRoot + '/';
    }
    if (mediaRoot.startsWith('/')) {
      mediaRoot = mediaRoot.substr(1);
    }
  }
  let cdnUrl =
    options?.cdnUrl ||
    config.config.endpoint
      .toString()
      .replace(/http(s|):\/\//i, `https://${bucket}.`);
  cdnUrl = cdnUrl + (cdnUrl.endsWith('/') ? '' : '/');

  return async (req: NextApiRequest, res: NextApiResponse) => {
    const isAuthorized = await config.authorized(req, res);
    // make sure the user is authorized to upload
    if (!isAuthorized) {
      res.status(401).json({ message: 'sorry this user is unauthorized' });
      return;
    }
    switch (req.method) {
      case 'GET':
        return listMedia(req, res, client, bucket, mediaRoot, cdnUrl);
      case 'POST':
        return uploadMedia(req, res, client, bucket, mediaRoot, cdnUrl);
      case 'DELETE':
        return deleteAsset(req, res, client, bucket, mediaRoot);
      default:
        res.end(404);
    }
  };
};

async function uploadMedia(
  req: NextApiRequest,
  res: NextApiResponse,
  client: S3Client,
  bucket: string,
  mediaRoot: string,
  cdnUrl: string
) {
  const tempDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'tina-upload-')
  );
  try {
    await storeUpload(req, res, client, bucket, mediaRoot, cdnUrl, tempDir);
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
}

async function storeUpload(
  req: NextApiRequest,
  res: NextApiResponse,
  client: S3Client,
  bucket: string,
  mediaRoot: string,
  cdnUrl: string,
  tempDir: string
) {
  // multer reads filenames as latin1 by default; @types/multer lacks the option.
  const options: multer.Options & { defParamCharset: 'utf8' } = {
    defParamCharset: 'utf8',
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        cb(null, tempDir);
      },
      filename: (req, file, cb) => {
        cb(null, safeUploadName(file.originalname));
      },
    }),
  };
  const upload = promisify(multer(options).single('file'));
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore
  await upload(req, res);

  const { directory } = req.body;
  let prefix = directory.replace(/^\//, '').replace(/\/$/, '');
  if (prefix) prefix = prefix + '/';

  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore
  const filePath = req.file.path;
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore
  const fileType = req.file?.mimetype;
  const blob = fs.readFileSync(filePath);
  const filename = path.basename(filePath);

  const contentType = resolveUploadContentType(
    filename,
    fileType || 'application/octet-stream'
  );
  if (isDisallowedUploadType(filename) || !contentType) {
    return res.status(415).json({ message: 'Unsupported file type' });
  }

  let objectKey: string;
  try {
    objectKey = resolveKey(mediaRoot, prefix + filename, { decode: false });
  } catch (e) {
    if (e instanceof MediaKeyError) {
      return res.status(400).json({ message: e.message });
    }
    throw e;
  }

  try {
    if (await keyExists(client, bucket, objectKey)) {
      return res
        .status(409)
        .json({ message: `File already exists: '${filename}'` });
    }
  } catch (e) {
    console.error(e);
    let message =
      "Tina couldn't check whether this name is taken, so the file wasn't uploaded.";
    if (e.$metadata?.httpStatusCode === 403) {
      message +=
        " Ask the site's developer to check the DigitalOcean key's permissions.";
    }
    return res.status(500).json({ message });
  }

  const params: PutObjectCommandInput = {
    Bucket: bucket,
    Key: objectKey,
    Body: blob,
    ACL: 'public-read',
    ContentType: contentType,
  };
  const command = new PutObjectCommand(params);

  try {
    const src = cdnUrl + prefix + filename;
    await client.send(command);
    res.json({
      type: 'file',
      id: prefix + filename,
      filename,
      directory: prefix,
      thumbnails: {
        '75x75': src,
        '400x400': src,
        '1000x1000': src,
      },
      src: cdnUrl + objectKey,
    });
  } catch (e) {
    console.error('Error uploading media');
    console.error(e);
    res.status(500).json({ message: 'Failed to upload file' });
  }
}

async function keyExists(client: S3Client, bucket: string, key: string) {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (e) {
    if (e.$metadata?.httpStatusCode === 404) return false;
    throw e;
  }
}

function stripMediaRoot(mediaRoot: string, key: string) {
  if (!mediaRoot) {
    return key;
  }
  const mediaRootParts = mediaRoot.split('/').filter((part) => part);
  if (!mediaRootParts || !mediaRootParts[0]) {
    return key;
  }
  const keyParts = key.split('/').filter((part) => part);
  // remove each part of the key that matches the mediaRoot parts
  for (let i = 0; i < mediaRootParts.length; i++) {
    if (keyParts[0] === mediaRootParts[i]) {
      keyParts.shift();
    }
  }
  return keyParts.join('/');
}

async function listMedia(
  req: NextApiRequest,
  res: NextApiResponse,
  client: S3Client,
  bucket: string,
  mediaRoot: string,
  cdnUrl: string
) {
  try {
    const {
      directory = '',
      limit = 500,
      offset,
    } = req.query as MediaListOptions;
    let prefix: string;
    try {
      // Reject upward traversal: directory flows into path.join(mediaRoot,
      // prefix), which would otherwise collapse ".." and list outside mediaRoot.
      prefix = resolveDirectory(directory);
    } catch (e) {
      if (e instanceof MediaKeyError) {
        res.status(400).json({ message: e.message });
        return;
      }
      throw e;
    }

    const params: ListObjectsCommandInput = {
      Bucket: bucket,
      Delimiter: '/',
      Prefix: mediaRoot ? path.join(mediaRoot, prefix) : prefix,
      Marker: offset?.toString(),
      MaxKeys: directory && !offset ? +limit + 1 : +limit,
    };

    const response = await client.send(new ListObjectsCommand(params));
    const items = [];

    response.CommonPrefixes?.forEach(({ Prefix }) => {
      const strippedPrefix = stripMediaRoot(mediaRoot, Prefix);
      if (!strippedPrefix) {
        return;
      }
      items.push({
        id: Prefix,
        type: 'dir',
        filename: path.basename(strippedPrefix),
        directory: path.dirname(strippedPrefix),
      });
    });

    items.push(
      ...(response.Contents || [])
        .filter((file) => {
          const strippedKey = stripMediaRoot(mediaRoot, file.Key);
          return strippedKey !== prefix;
        })
        .map(getDOSToTinaFunc(cdnUrl, mediaRoot))
    );

    res.json({
      items,
      offset: response.NextMarker,
    });
  } catch (e) {
    // Show the error to the user
    console.error('Error listing media');
    console.error(e);
    res.status(500);
    const message = findErrorMessage(e);
    res.json({ e: message });
  }
}

/**
 * we're getting inconsistent errors in this try-catch
 * sometimes we just get a string, sometimes we get the whole response.
 * I suspect this is coming from Digital Ocean Space SDK so let's just try to
 * normalize it into a string here.
 */
const findErrorMessage = (e: any) => {
  if (typeof e == 'string') return e;
  if (e.message) return e.message;
  if (e.error && e.error.message) return e.error.message;
  return 'an error occurred';
};

async function deleteAsset(
  req: NextApiRequest,
  res: NextApiResponse,
  client: S3Client,
  bucket: string,
  mediaRoot: string
) {
  const { media } = req.query;
  let [, rawKey] = media as string[];
  const objectKeyIsSplit =
    media && media.length > 2 && typeof media !== 'string';

  if (objectKeyIsSplit) {
    rawKey = media.slice(1).join('/');
  }

  let objectKey: string;
  try {
    // The framework already decodes the route param once; decoding again here
    // would mangle keys containing a literal "%" (e.g. "100%off.png").
    objectKey = resolveKey(mediaRoot, rawKey, { decode: false });
  } catch (e) {
    if (e instanceof MediaKeyError) {
      return res.status(400).json({ message: e.message });
    }
    throw e;
  }

  const params: DeleteObjectCommandInput = {
    Bucket: bucket,
    Key: objectKey,
  };
  try {
    const data = await client.send(new DeleteObjectCommand(params));
    res.json(data);
  } catch (err) {
    console.error('Error deleting media');
    console.error(err);
    res.status(500).json({
      message: err.message || 'Something went wrong',
    });
  }
}

function getDOSToTinaFunc(cdnUrl: string, mediaRoot: string) {
  return function dosToTina(file: _Object): Media {
    const strippedKey = stripMediaRoot(mediaRoot, file.Key);
    const filename = path.basename(strippedKey);
    const directory = path.dirname(strippedKey) + '/';

    const src = cdnUrl + file.Key;
    return {
      id: file.Key,
      filename,
      directory,
      src: src,
      thumbnails: {
        '75x75': src,
        '400x400': src,
        '1000x1000': src,
      },
      type: 'file',
    };
  };
}
