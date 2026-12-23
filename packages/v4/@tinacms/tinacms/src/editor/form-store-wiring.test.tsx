import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { asResolvedConfig } from '../config';
import type { CollectionSchema } from '../core/schema/types';
import { readDraft, readWaitingDrafts, writeDraft } from '../form/drafts';
import { toFormId } from '../form/form-store';
import { t } from '../index';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { LabelledFields } from '../test/labelled-fields';
import { FormProvider, TinaProvider, useFormId, useFormStatus } from './index';

const NO_COLLECTIONS = { collections: [] };

const collection: CollectionSchema = {
  name: 'post',
  format: 'mdx',
  fields: [t.string({ name: 'title', label: 'Title' })],
};

function StatusProbe() {
  return <span data-testid='status'>{useFormStatus(useFormId())}</span>;
}

describe('FormProvider form-store wiring', () => {
  it('tracks pristine on mount, dirty on edit, clean when the original value is retyped', async () => {
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [stringFieldPlugin, coreValidatorsPlugin],
          schema: NO_COLLECTIONS,
        })}
      >
        <FormProvider
          collection={collection}
          path='content/posts/wiring.mdx'
          document={{ title: 'Hi' }}
        >
          <LabelledFields />
          <StatusProbe />
        </FormProvider>
      </TinaProvider>
    );
    const input = await screen.findByLabelText(/^Title\b/);
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');

    await userEvent.type(input, '!');
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');

    await userEvent.type(input, '{backspace}');
    expect(screen.getByTestId('status')).toHaveTextContent('clean');
  });

  it('ends the new mark of a stored copy when a file holds the path', async () => {
    const path = 'content/posts/taken.mdx';
    const id = toFormId(path);
    writeDraft(id, { values: { title: 'Mine' }, baseline: {}, new: true });
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [stringFieldPlugin, coreValidatorsPlugin],
          schema: NO_COLLECTIONS,
        })}
      >
        <FormProvider
          collection={collection}
          path={path}
          document={{ title: 'Theirs' }}
          hasFile
        >
          <LabelledFields />
        </FormProvider>
      </TinaProvider>
    );
    await screen.findByLabelText(/^Title\b/);
    expect(readDraft(id)).toBeUndefined();
    expect(readWaitingDrafts(id)).toEqual([
      { values: { title: 'Mine' }, baseline: {} },
    ]);
  });
});
