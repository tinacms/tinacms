import { E_UNAUTHORIZED } from '@toolkit/core/media';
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

  it('says not every file was uploaded when one of several is refused', () => {
    expect(dialogText(new Error('Too large'))).toBe(
      'Not every file was uploaded. \n\n Error: Too large'
    );
  });

  it('names every dropped file when a drop of several ends unconfirmed', async () => {
    const cms = new TinaCMS({ enabled: true });
    cms.media.store = {
      list: async () => ({ items: [] }),
      persist: async () => {
        throw new MediaUploadUnconfirmedError('b.png', 'Failed to fetch');
      },
    } as any;

    await expect(
      cms.media.persist(
        ['a.png', 'b.png', 'c.png'].map((name) => ({
          directory: '',
          file: new File(['x'], name),
        }))
      )
    ).rejects.toThrow('may still have been saved');

    expect(cms.alerts.all.map((alert) => alert.message)).toEqual([
      `Couldn't confirm that every file was uploaded: a.png, b.png, c.png. \n\n Error: Failed to fetch. "b.png" may still have been saved.`,
    ]);
  });

  it('treats an error marked as not unconfirmed as refused', () => {
    const refused = Object.assign(new Error('Too large'), {
      isUploadUnconfirmed: false,
    });

    expect(dialogText(refused)).toContain('Not every file was uploaded.');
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

  const failedDrop = async (
    store: { list(): Promise<unknown>; persist(): Promise<never> },
    names = ['a.png', 'b.png']
  ) => {
    const cms = new TinaCMS({ enabled: true });
    cms.media.store = store as any;
    await expect(
      cms.media.persist(
        names.map((name) => ({ directory: '', file: new File(['x'], name) }))
      )
    ).rejects.toThrow();
    return cms.alerts.all.map((alert) => alert.message);
  };
  const holding = async () => ({ items: [{ filename: 'a.png' }] });

  it('adds the new names after the reason', async () => {
    const persist = async () => {
      throw new Error("b.png: File already exists: 'b.png'");
    };

    expect(await failedDrop({ list: holding, persist })).toEqual([
      `Not every file was uploaded. \n\n Error: b.png: File already exists: 'b.png'\n\nNew names chosen: "a.png" as "a-1.png". Check the folder to see which files were saved before uploading again.`,
    ]);
  });

  it('stays unconfirmed when a file of the drop got a new name', async () => {
    const persist = async () => {
      throw new MediaUploadUnconfirmedError('b.png', 'Failed to fetch');
    };

    expect(await failedDrop({ list: holding, persist })).toEqual([
      `Couldn't confirm that every file was uploaded: a.png, b.png. \n\n Error: Failed to fetch. "b.png" may still have been saved.\n\nNew names chosen: "a.png" as "a-1.png". Check the folder to see which files were saved before uploading again.`,
    ]);
  });

  it.each([
    [['a.png'], 'Failed to upload file(s) a.png.'],
    [['a.png', 'b.png'], 'Not every file was uploaded.'],
  ])('says the folder of %o could not be checked', async (names, opening) => {
    const list = async () => {
      throw new Error('offline');
    };
    const persist = vi.fn();

    expect(await failedDrop({ list, persist }, names)).toEqual([
      `${opening} \n\n Error: Couldn't check the folder for files with the same name, so nothing was uploaded.`,
    ]);
    expect(persist).not.toHaveBeenCalled();
  });

  it('shows no alert over the sign-in dialog when the session has ended', async () => {
    const cms = new TinaCMS({ enabled: true });
    cms.media.store = {
      list: async () => {
        cms.events.dispatch({ type: 'cms:session-expired' });
        throw E_UNAUTHORIZED;
      },
      persist: vi.fn(),
    } as any;

    await expect(
      cms.media.persist([{ directory: '', file: new File(['x'], 'a.png') }])
    ).rejects.toBe(E_UNAUTHORIZED);

    expect(cms.alerts.all).toEqual([]);
    expect(cms.media.store.persist).not.toHaveBeenCalled();
  });
});
