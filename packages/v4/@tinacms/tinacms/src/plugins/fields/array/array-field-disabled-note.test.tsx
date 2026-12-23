import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { asResolvedConfig } from '../../../config';
import type {
  BaseFieldSchema,
  CollectionSchema,
  FieldDefinition,
} from '../../../core/schema/types';
import { FormProvider, TinaProvider } from '../../../editor';
import { t } from '../../../index';
import coreValidatorsPlugin from '../../../plugins/validators/core-validators.plugin';
import { LabelledFields } from '../../../test/labelled-fields';
import objectFieldPlugin from '../object/object-field.plugin';
import stringFieldPlugin from '../string/string-field.plugin';
import arrayFieldPlugin from './array-field.plugin';
import { ArrayDrillInView } from './array-field.view';

const NOTE = "Can't be edited in an embed: Notes can't be saved here";

const list = (extra: Partial<BaseFieldSchema> = {}): FieldDefinition => ({
  ...t.array({
    name: 'notes',
    label: 'Notes',
    fields: [t.string({ name: 'value', label: 'Value' })],
  }),
  disabled: true,
  disabledNote: NOTE,
  ...extra,
});

const renderFields = (fields: FieldDefinition[]) => {
  const collection: CollectionSchema = {
    name: 'post',
    label: 'Posts',
    format: 'mdx',
    fields,
  };
  return render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [
          arrayFieldPlugin,
          objectFieldPlugin,
          stringFieldPlugin,
          coreValidatorsPlugin,
        ],
        schema: { collections: [] },
      })}
    >
      <FormProvider collection={collection} path='content/posts/a.mdx'>
        <LabelledFields />
      </FormProvider>
    </TinaProvider>
  );
};

describe('a disabled list with a note', () => {
  it('describes the list by the note when it has no description', async () => {
    renderFields([list()]);
    expect(
      await screen.findByRole('group', { name: 'Notes' })
    ).toHaveAccessibleDescription(NOTE);
  });

  it('describes the list by its description and the note', async () => {
    renderFields([list({ description: 'Short remarks' })]);
    expect(
      await screen.findByRole('group', { name: 'Notes' })
    ).toHaveAccessibleDescription(`Short remarks ${NOTE}`);
  });

  it('describes a list inside an object by the note', async () => {
    renderFields([
      t.object({ name: 'box', label: 'Box', fields: [list() as never] }),
    ]);
    expect(
      await screen.findByRole('group', { name: 'Notes' })
    ).toHaveAccessibleDescription(NOTE);
  });

  it('describes a read-only list by the note', async () => {
    renderFields([list({ disabled: false, readOnly: true })]);
    expect(
      await screen.findByRole('group', { name: 'Notes' })
    ).toHaveAccessibleDescription(NOTE);
  });

  it('describes the drill-in card by its help and the note', () => {
    render(
      <ArrayDrillInView
        label='Notes'
        count={0}
        disabled
        help='Short remarks'
        helpId='notes-help'
        note={NOTE}
        noteId='notes-note'
      />
    );
    expect(
      screen.getByRole('button', { name: /Notes/ })
    ).toHaveAccessibleDescription(`Short remarks ${NOTE}`);
  });

  it('keeps the invalid-count description on the drill-in card', () => {
    render(
      <ArrayDrillInView
        label='Notes'
        count={2}
        invalidCount={2}
        note={NOTE}
        noteId='notes-note'
      />
    );
    expect(
      screen.getByRole('button', { name: /Notes/ })
    ).toHaveAccessibleDescription(expect.stringContaining(NOTE));
    expect(
      screen.getByRole('button', { name: /Notes/ })
    ).toHaveAccessibleDescription(expect.stringContaining('2 errors'));
  });
});
