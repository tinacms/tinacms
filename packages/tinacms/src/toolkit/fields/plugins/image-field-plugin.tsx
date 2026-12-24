import {
  type MediaAccept,
  extensionOf,
  resolveMediaAccept,
} from '@tinacms/schema-tools';
import { Media } from '@toolkit/core';
import { useCMS } from '@toolkit/react-core';
import * as React from 'react';
import { useState } from 'react';
import { FileError } from 'react-dropzone';
import { ImageUpload, InputProps } from '../components';
import { parse } from './text-format';
import { wrapFieldsWithMeta } from './wrap-field-with-meta';

interface ImageProps {
  path: string;
  uploadDir?(formValues: any): string;
  clearable?: boolean;
  accept?: MediaAccept | MediaAccept[];
}

// Kept outside the component: a field in a closed group unmounts while its
// upload is still running, and that upload still writes to the form.
type Choices = { taken: number; written: number };
const fieldChoices = new WeakMap<object, Map<string, Choices>>();

/**
 * Call when the editor makes a choice (drop, pick or clear). The returned
 * `claim` is called just before writing it, and is false if a newer choice has
 * already been written.
 */
const takeChoice = (form: object, name: string) => {
  const byName = fieldChoices.get(form) ?? new Map<string, Choices>();
  fieldChoices.set(form, byName);
  const choices = byName.get(name) ?? { taken: 0, written: 0 };
  byName.set(name, choices);
  const turn = ++choices.taken;
  return () => {
    if (turn < choices.written) return false;
    choices.written = turn;
    return true;
  };
};

export const ImageField = wrapFieldsWithMeta<InputProps, ImageProps>(
  (props) => {
    const ref = React.useRef(null);
    const cms = useCMS();
    const { value } = props.input;
    const src = value;
    const [isImgUploading, setIsImgUploading] = useState(false);
    const choose = () => takeChoice(props.form, props.input.name);
    let onClear: any;
    if (props.field.clearable) {
      onClear = () => {
        choose()();
        props.input.onChange('');
      };
    }

    React.useEffect(() => {
      if (ref.current && props.field.experimental_focusIntent) {
        ref.current.focus();
      }
    }, [props.field.experimental_focusIntent, ref]);

    async function onChange(claim: () => boolean, media?: Media | Media[]) {
      if (media) {
        const item = Array.isArray(media) ? media[0] : media;

        const allowed: readonly string[] = resolveMediaAccept(
          props.field.accept
        );
        // Some stores carry the extension only on `src` — Cloudinary's
        // `original_filename` drops it — so an unusable filename falls back
        // rather than refusing every file the store returns.
        const ext = extensionOf(item.filename) || extensionOf(item.src ?? '');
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

        if (claim()) props.input.onChange(parsedValue);
      }
    }
    const uploadDir = props.field.uploadDir || (() => '');

    return (
      <ImageUpload
        ref={ref}
        value={value}
        src={src}
        loading={isImgUploading}
        accept={props.field.accept}
        onClick={() => {
          const directory = uploadDir(props.form.getState().values);
          cms.media.open({
            allowDelete: true,
            directory,
            onSelect: (media: Media) => onChange(choose(), media),
            accept: props.field.accept,
          });
        }}
        onDrop={async ([file]: File[], fileRejections) => {
          setIsImgUploading(true);
          const claim = choose();
          try {
            if (file) {
              const directory = uploadDir(props.form.getState().values);
              const [media] = await cms.media.persist([
                {
                  directory: directory,
                  file,
                },
              ]);
              if (media) {
                await onChange(claim, media);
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
