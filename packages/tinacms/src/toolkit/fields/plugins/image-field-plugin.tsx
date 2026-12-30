import {
  type MediaAccept,
  extensionOf,
  resolveMediaAccept,
} from '@tinacms/schema-tools';
import { Media } from '@toolkit/core';
import { TinaMediaStore } from '@toolkit/core/media-store.default';
import { useCMS } from '@toolkit/react-core';
import * as React from 'react';
import { useState } from 'react';
import { FileError } from 'react-dropzone';
import { ImageUpload, InputProps } from '../components';
import { announceNewNames } from '../../components/media/utils';
import { parse } from './text-format';
import { wrapFieldsWithMeta } from './wrap-field-with-meta';

/**
 * The type an `accept` field judges a file by. The address decides only when it
 * is the saved name plus an ending, as Cloudinary builds it (`photo.jpg.png`).
 */
const fileType = ({ filename, src }: Media) => {
  const address = src ?? '';
  let last = address.split(/[?#]/)[0].split('/').pop();
  try {
    last = decodeURIComponent(last);
  } catch {}
  const dot = last.lastIndexOf('.');
  return dot > 0 && last.slice(0, dot) === filename
    ? last.slice(dot + 1).toLowerCase()
    : extensionOf(filename) || extensionOf(address);
};

interface ImageProps {
  path: string;
  uploadDir?(formValues: any): string;
  clearable?: boolean;
  accept?: MediaAccept | MediaAccept[];
}

export const ImageField = wrapFieldsWithMeta<InputProps, ImageProps>(
  (props) => {
    const ref = React.useRef(null);
    const cms = useCMS();
    const { value } = props.input;
    const src = value;
    const [isImgUploading, setIsImgUploading] = useState(false);
    let onClear: any;
    if (props.field.clearable) {
      onClear = () => props.input.onChange('');
    }

    React.useEffect(() => {
      if (ref.current && props.field.experimental_focusIntent) {
        ref.current.focus();
      }
    }, [props.field.experimental_focusIntent, ref]);

    async function onChange(media?: Media | Media[]) {
      if (media) {
        const item = Array.isArray(media) ? media[0] : media;

        const allowed: readonly string[] = resolveMediaAccept(
          props.field.accept
        );
        const ext = fileType(item);
        if (allowed.length && !allowed.includes(ext)) {
          cms.alerts.error(
            `${item.filename} is not an accepted file type. This field accepts ${allowed.join(', ')}.`
          );
          return;
        }

        const parsedValue =
          typeof cms?.media?.store?.parse === 'function'
            ? cms.media.store.parse(item)
            : item.src || item;

        props.input.onChange(parsedValue);
      }
    }
    const uploadDir = props.field.uploadDir || (() => '');

    // A site may write `uploadDir` URL-encoded; the local store takes real names.
    // Its static listing matches folders literally, so opening that stays as is.
    const uploadDirectory = ({ toOpen = false } = {}) => {
      const directory = uploadDir(props.form.getState().values);
      const { store } = cms.media;
      if (
        !directory ||
        !(store instanceof TinaMediaStore) ||
        !cms.api.tina.isLocalMode ||
        (toOpen && store.isStatic)
      ) {
        return directory;
      }
      try {
        return decodeURIComponent(directory);
      } catch {
        return directory;
      }
    };

    return (
      <ImageUpload
        ref={ref}
        value={value}
        src={src}
        loading={isImgUploading}
        accept={props.field.accept}
        onClick={() => {
          cms.media.open({
            allowDelete: true,
            directory: uploadDirectory({ toOpen: true }),
            onSelect: onChange,
            accept: props.field.accept,
          });
        }}
        onDrop={async ([file]: File[], fileRejections) => {
          setIsImgUploading(true);
          try {
            if (file) {
              const saved = await cms.media.persist([
                {
                  directory: uploadDirectory(),
                  file,
                },
              ]);
              announceNewNames(cms.alerts, [file], saved);
              const [media] = saved;
              if (media) {
                await onChange(media);
              }
            }

            // Codes here https://github.com/react-dropzone/react-dropzone/blob/c36ab5bd8b8fd74e2074290d80e3ecb93d26b014/typings/react-dropzone.d.ts#LL13-L18C2
            const errorCodes = {
              'file-invalid-type': 'Invalid file type',
              'file-too-large': 'File too large',
              'file-too-small': 'File too small',
              'too-many-files': 'Too many files',
            };

            const printError = (error: FileError) => {
              const message = errorCodes[error.code];
              if (message) {
                return message;
              }
              console.error(error);
              return 'Unknown error';
            };

            // Upload Failed
            if (fileRejections.length > 0) {
              const messages = [];
              fileRejections.map((fileRejection) => {
                messages.push(
                  `${fileRejection.file.name}: ${fileRejection.errors
                    .map((error) => printError(error))
                    .join(', ')}`
                );
              });
              // @ts-ignore
              cms.alerts.error(`${messages.join('. ')}.`, {
                title: 'Upload Failed',
              });
            }
          } catch (error) {
            console.error('Error uploading media asset: ', error);
          } finally {
            setIsImgUploading(false);
          }
        }}
        onClear={onClear}
      />
    );
  }
);

export const ImageFieldPlugin = {
  name: 'image',
  Component: ImageField,
  parse,
  validate(value: any, values: any, meta: any, field: any) {
    if (field.required && !value) return 'Required';
  },
};
