import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import coreValidatorsPlugin from '../../../plugins/validators/core-validators.plugin';
// Warm the Plate editor chain at module scope. Boot dynamically imports the
// rich-text client, and paying its transform cost inside a test's async
// timeout flakes on contended CI runners.
import './rich-text-field.client';
import { asResolvedConfig } from '../../../config';
import type {
  CollectionSchema,
  TinaDocument,
} from '../../../core/schema/types';
import { FormProvider, TinaProvider, useFormSave } from '../../../editor';
import { t } from '../../../index';
import { LabelledFields } from '../../../test/labelled-fields';
import stringFieldPlugin from '../string/string-field.plugin';
import richTextFieldPlugin from './rich-text-field.plugin';

const NO_COLLECTIONS = { collections: [] };

const collection: CollectionSchema = {
  name: 'post',
  label: 'Posts',
  format: 'mdx',
  fields: [t.richText({ name: 'body', label: 'Body', isBody: true })],
};

const withCallout: CollectionSchema = {
  name: 'post',
  label: 'Posts',
  format: 'mdx',
  fields: [
    t.richText({
      name: 'body',
      label: 'Body',
      isBody: true,
      templates: [
        {
          name: 'Callout',
          label: 'Callout',
          key: 'callout',
          fields: [{ name: 'text', type: 'string' }],
        },
      ],
    }),
  ],
};

const renderBody = (markdown: string) =>
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [richTextFieldPlugin, coreValidatorsPlugin],
        schema: NO_COLLECTIONS,
      })}
    >
      <FormProvider
        collection={collection}
        path='content/posts/test.mdx'
        document={{ body: markdown }}
      >
        <LabelledFields />
      </FormProvider>
    </TinaProvider>
  );

describe('RichTextField rendering', () => {
  it('mounts the editor and shows the stored prose', async () => {
    renderBody('# Heading\n\nSome prose.\n');
    const editable = await screen.findByLabelText(/^Body\b/);
    expect(editable).toHaveAttribute('role', 'textbox');
    expect(editable).toHaveTextContent('Heading');
    expect(editable).toHaveTextContent('Some prose.');
  });

  it('renders a configured embed, proving EditorContext is provided', async () => {
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [richTextFieldPlugin, coreValidatorsPlugin],
          schema: NO_COLLECTIONS,
        })}
      >
        <FormProvider
          collection={withCallout}
          path='content/posts/embed.mdx'
          document={{ body: 'Before.\n\n<Callout text="hi" />\n\nAfter.\n' }}
        >
          <LabelledFields />
        </FormProvider>
      </TinaProvider>
    );
    const editable = await screen.findByLabelText(/^Body\b/);
    expect(editable).toHaveTextContent('Callout');
  });

  it('shows a disabled field with its note and is described by it', async () => {
    const note = "Rich text can't be edited in an inline embed";
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [richTextFieldPlugin, coreValidatorsPlugin],
          schema: NO_COLLECTIONS,
        })}
      >
        <FormProvider
          collection={{
            ...collection,
            fields: [
              {
                ...t.richText({ name: 'note', label: 'Note' }),
                disabled: true,
                disabledNote: note,
              },
            ],
          }}
          path='content/posts/note.mdx'
        >
          <LabelledFields />
        </FormProvider>
      </TinaProvider>
    );
    const editable = await screen.findByLabelText(/^Note\b/);
    expect(editable).toHaveAccessibleDescription(note);
    expect(screen.getByText(note)).toBeVisible();
  });
});

describe('RichTextField holding a stored value that is not a string', () => {
  const withSummary: CollectionSchema = {
    name: 'post',
    label: 'Posts',
    format: 'mdx',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.richText({ name: 'summary', label: 'Summary' }),
    ],
  };

  function SaveButton() {
    const save = useFormSave();
    return (
      <button type='button' onClick={() => save().catch(() => {})}>
        save
      </button>
    );
  }

  const renderSummary = (stored: TinaDocument, schema = withSummary) => {
    const onSave = vi.fn<(values: TinaDocument) => void>();
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            stringFieldPlugin,
            richTextFieldPlugin,
            coreValidatorsPlugin,
          ],
          schema: NO_COLLECTIONS,
        })}
      >
        <FormProvider
          collection={schema}
          path='content/posts/summary.mdx'
          document={{ title: 'Hello', ...stored }}
          onSave={onSave}
        >
          <LabelledFields />
          <SaveButton />
        </FormProvider>
      </TinaProvider>
    );
    return onSave;
  };

  const saveAndRead = async (
    onSave: ReturnType<typeof renderSummary>
  ): Promise<TinaDocument> => {
    await userEvent.click(screen.getByText('save'));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    return onSave.mock.calls[0][0];
  };

  const editTitle = async () =>
    userEvent.type(await screen.findByLabelText(/^Title\b/), '!');

  it('lets an editor save source around an unsupported embed', async () => {
    const body = 'Before.\n\n<Callout text="hi">\nKeep me\n</Callout>\n';
    const onSave = renderSummary(
      { body },
      { ...withCallout, fields: [withSummary.fields[0], ...withCallout.fields] }
    );
    const source = await screen.findByRole('textbox', { name: /^Body\b/ });
    expect(source).toHaveValue(body);
    expect(screen.getByRole('alert')).toHaveTextContent('Callout');
    await userEvent.type(source, '<');
    await userEvent.click(screen.getByText('save'));
    expect(await screen.findByText('Unable to parse rich-text')).toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
    await userEvent.type(source, '{Backspace}After.');
    expect(await saveAndRead(onSave)).toEqual({
      title: 'Hello',
      body: body + 'After.',
    });
  });

  it('opens a stored null in the editor and keeps it when another field changes', async () => {
    const onSave = renderSummary({ summary: null });
    await editTitle();
    expect(screen.getByLabelText(/^Summary\b/)).toHaveAttribute(
      'role',
      'textbox'
    );
    expect(await saveAndRead(onSave)).toEqual({
      title: 'Hello!',
      summary: null,
    });
  });

  it('shows a stored rich-text tree as it is in the file, and blocks the save', async () => {
    const onSave = renderSummary({ summary: { type: 'root', children: [] } });
    await editTitle();
    const stored = screen.getByRole('group', { name: /^Summary\b/ });
    expect(JSON.parse(stored.querySelector('pre')?.textContent ?? '')).toEqual({
      type: 'root',
      children: [],
    });
    await userEvent.click(screen.getByText('save'));
    expect(await screen.findByText('Summary must be rich text')).toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('opens the editor and drops the value after Clear', async () => {
    const onSave = renderSummary({ summary: { type: 'root', children: [] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Clear' }));
    expect(await screen.findByLabelText(/^Summary\b/)).toHaveAttribute(
      'role',
      'textbox'
    );
    expect(await saveAndRead(onSave)).toEqual({ title: 'Hello' });
  });
});
