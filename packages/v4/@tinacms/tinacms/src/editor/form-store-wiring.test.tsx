import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { asResolvedConfig } from '../config';
import { useFormStore } from '../form/form-store';
import type { CollectionSchema } from '../core/schema/types';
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

  it('shows its document again after a branch change that drops its form', async () => {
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
    await userEvent.type(
      await screen.findByRole('textbox', { name: /^Title\b/ }),
      '!'
    );

    act(() => useFormStore.getState().setBranch('other'));

    expect(screen.getByRole('textbox', { name: /^Title\b/ })).toHaveValue('Hi');
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
  });
});
