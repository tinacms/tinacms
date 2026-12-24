import { MediaUploadUnconfirmedError } from '@toolkit/core/media-upload-unconfirmed-error';
import { describe, expect, it, vi } from 'vitest';
import { TinaCMS } from './tina-cms';

const dialogText = (error: Error) => {
  const cms = new TinaCMS({ enabled: true });
  cms.events.dispatch({
    type: 'media:upload:failure',
    uploaded: ['a.png', 'b.png'].map((name) => ({
      directory: '',
      file: new File(['x'], name),
    })),
    error,
  });
  return cms.alerts.all[0].message;
};

describe('the upload failure dialog', () => {
  it('does not claim an unconfirmed upload failed, or that every file was sent', () => {
    const error = new MediaUploadUnconfirmedError(
      'a.png',
      new Error('Time out waiting for upload to complete')
    );

    expect(dialogText(error)).toBe(
      `Couldn't confirm that every file was uploaded: a.png, b.png. \n\n Error: Time out waiting for upload to complete. "a.png" may still have been saved.`
    );
  });

  it('reads as before for a refused upload', () => {
    expect(dialogText(new Error('Too large'))).toBe(
      'Failed to upload file(s) a.png, b.png. \n\n Error: Too large'
    );
  });

  it('reads as before for an error marked as not unconfirmed', () => {
    const refused = Object.assign(new Error('Too large'), {
      isUploadUnconfirmed: false,
    });

    expect(dialogText(refused)).toContain('Failed to upload file(s)');
  });

  it('recognizes an unconfirmed upload from another copy of the package', async () => {
    vi.resetModules();
    const copy = await import('@toolkit/core/media-upload-unconfirmed-error');
    expect(copy.MediaUploadUnconfirmedError).not.toBe(
      MediaUploadUnconfirmedError
    );

    expect(
      dialogText(new copy.MediaUploadUnconfirmedError('a.png', 'Offline'))
    ).toContain("Couldn't confirm that every file was uploaded");
  });
});
