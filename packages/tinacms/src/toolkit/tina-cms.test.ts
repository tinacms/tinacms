import { TinaCMS } from './tina-cms';

const alertFor = (names: string[], error: Error) => {
  const cms = new TinaCMS();
  cms.events.dispatch({
    type: 'media:upload:failure',
    uploaded: names.map((name) => ({ file: new File(['x'], name) })),
    error,
  });
  return cms.alerts.all.map((alert) => alert.message);
};

describe('the media upload failure alert', () => {
  it('names the file and the reason for one file', () => {
    expect(alertFor(['b.png'], new Error('nope'))).toEqual([
      'Failed to upload file(s) b.png. \n\n Error: nope',
    ]);
  });

  it('lists no files of its own for several', () => {
    expect(
      alertFor(['a.png', 'b.png'], new Error('b.png: File already exists'))
    ).toEqual([
      'Not every file was uploaded. \n\n Error: b.png: File already exists',
    ]);
  });
});
