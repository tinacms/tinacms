import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  anchorNodesOf,
  paragraph,
  picture,
  renderAnchorEditor,
  stubEditorDom,
  words,
} from '../../../test/embed-harness';
import type { AnchorData, RichTextValue } from '../../../value';

stubEditorDom();

const withPicture = (data: AnchorData): RichTextValue => ({
  type: 'root',
  children: [paragraph(words('see '), picture('anchor-0'), words(''))],
  'anchor-0': data,
});

describe('picture cards', () => {
  it('shows the image, the caption and the file name', () => {
    renderAnchorEditor({
      value: withPicture({
        url: '/uploads/team/photo.png?w=800',
        caption: 'Our team',
      }),
    });

    const card = screen.getByRole('button', {
      name: 'Our team, photo.png, picture',
    });
    expect(card).toHaveTextContent('Our team');
    expect(card).toHaveTextContent('photo.png');
    expect(card.querySelector('img')).toHaveAttribute(
      'src',
      '/uploads/team/photo.png?w=800'
    );
  });

  it('treats a caption of only spaces as no caption', () => {
    renderAnchorEditor({
      value: withPicture({ url: '/uploads/photo.png', caption: '   ' }),
    });

    expect(
      screen.getByRole('button', { name: 'photo.png, picture' })
    ).toBeInTheDocument();
  });

  it('shows only the file name without a caption, and truncates it', () => {
    renderAnchorEditor({ value: withPicture({ url: '/uploads/photo.png' }) });

    const name = within(
      screen.getByRole('button', { name: 'photo.png, picture' })
    ).getByText('photo.png');
    expect(name).toHaveClass('truncate');
  });

  it('draws the image through the host preview when there is one', () => {
    renderAnchorEditor({
      value: withPicture({ url: '/uploads/photo.png' }),
      PicturePreview: ({ url }) => <span data-testid='preview'>{url}</span>,
    });

    expect(screen.getByTestId('preview')).toHaveTextContent(
      '/uploads/photo.png'
    );
  });

  it('shows a file icon, not an image, for a file that is not an image', () => {
    renderAnchorEditor({ value: withPicture({ url: '/uploads/doc.pdf' }) });

    const card = screen.getByRole('button', { name: 'doc.pdf, picture' });
    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('[data-slot="icon"]')).not.toBeNull();
  });

  it('shows the missing look with an empty file, and Edit and Remove still work', async () => {
    const user = userEvent.setup();
    const { openAnchor, latest } = renderAnchorEditor({
      value: withPicture({ url: '' }),
    });

    const card = screen.getByRole('button', { name: 'No image, picture' });
    expect(card.querySelector('[data-slot="image-missing"]')).not.toBeNull();

    await user.click(card);
    await user.click(
      await screen.findByRole('button', { name: 'Edit Picture' })
    );
    expect(openAnchor).toHaveBeenCalledWith('anchor-0');

    await user.click(screen.getByRole('button', { name: 'Remove Picture' }));
    await waitFor(() => expect(anchorNodesOf(latest())).toHaveLength(0));
  });
});
