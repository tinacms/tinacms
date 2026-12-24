import { MediaUploadUnconfirmedError } from '@toolkit/core/media-upload-unconfirmed-error';
import { describe, expect, it } from 'vitest';
import { TinaCMS } from './tina-cms';

const dialogText = (error: Error) => {
  const cms = new TinaCMS({ enabled: true });
  cms.events.dispatch({
    type: 'media:upload:failure',
    uploaded: [{ directory: '', file: new File(['x'], 'a.png') }],
    error,
  });
  return cms.alerts.all[0].message;
};

describe('the upload failure dialog', () => {
  it('says an unconfirmed upload could not be confirmed', () => {
    const error = new MediaUploadUnconfirmedError(
      'a.png',
      new Error('Time out waiting for upload to complete')
    );

    expect(dialogText(error)).toBe(
      `Couldn't confirm the upload of file(s) a.png. \n\n Error: Time out waiting for upload to complete. "a.png" may still have been saved.`
    );
  });

  it('reads as before for a refused upload', () => {
    expect(dialogText(new Error('Too large'))).toBe(
      'Failed to upload file(s) a.png. \n\n Error: Too large'
    );
  });
});
