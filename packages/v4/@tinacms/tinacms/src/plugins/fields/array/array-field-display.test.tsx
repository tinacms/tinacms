import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { use } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DocumentForm } from '../../../admin/document-form';
import { asResolvedConfig } from '../../../config';
import { toFieldAddress } from '../../../core/field/address';
import type {
  CollectionSchema,
  TinaDocument,
} from '../../../core/schema/types';
import { FormProvider, TinaProvider } from '../../../editor';
import { FormScopeContext } from '../../../editor/context';
import { useFormStore } from '../../../form/form-store';
import { t } from '../../../index';
import { openBlockPicker } from '../../../test/open-block-picker';
import { LevelHead } from '../../../test/level-head';
import * as scrolling from '../../../utils/center-in-scroller';
import objectFieldPlugin from '../object/object-field.plugin';
import stringFieldPlugin from '../string/string-field.plugin';
import arrayFieldPlugin from './array-field.plugin';
import type { ListDisplay } from './array-field.schema';

const text = (name: string, label: string) => t.string({ name, label });

// seo (depth 1) > mid (2) > rows (3) and deep (3)
const collectionWith = ({
  blocks,
  items,
  links,
  rows,
}: {
  blocks?: ListDisplay;
  items?: ListDisplay;
  links?: ListDisplay;
  rows?: ListDisplay;
}): CollectionSchema => ({
  name: 'page',
  label: 'Pages',
  format: 'mdx',
  fields: [
    text('title', 'Title'),
    t.array({
      name: 'blocks',
      label: 'Blocks',
      display: blocks,
      templates: [
        {
          name: 'quote',
          label: 'Quote',
          fields: [
            text('words', 'Words'),
            t.array({
              name: 'links',
              label: 'Links',
              display: links,
              fields: [text('href', 'Href')],
            }),
          ],
        },
      ],
    }),
    t.array({
      name: 'items',
      label: 'Items',
      display: items,
      fields: [text('heading', 'Heading')],
    }),
    t.object({
      name: 'seo',
      label: 'SEO',
      fields: [
        t.object({
          name: 'mid',
          label: 'Mid',
          fields: [
            t.array({
              name: 'rows',
              label: 'Rows',
              display: rows,
              fields: [text('note', 'Note')],
            }),
          ],
        }),
      ],
    }),
  ],
});

const DOCUMENT: TinaDocument = {
  title: 'Home',
  blocks: [{ _template: 'quote', words: 'Hello', links: [{ href: '/a' }] }],
  items: [{ heading: 'One' }],
  seo: { mid: { rows: [{ note: 'deep' }] } },
};

function PreviewClick({ address }: { address: string }) {
  const scope = use(FormScopeContext);
  return (
    <button
      type='button'
      onClick={() => {
        if (!scope) return;
        useFormStore
          .getState()
          .setActive(scope.formId, toFieldAddress(address), { source: 'page' });
      }}
    >
      Preview {address}
    </button>
  );
}

const renderForm = (displays: Parameters<typeof collectionWith>[0]) =>
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [objectFieldPlugin, arrayFieldPlugin, stringFieldPlugin],
        schema: { collections: [] },
      })}
    >
      <FormProvider
        collection={collectionWith(displays)}
        path='content/pages/home.mdx'
        document={DOCUMENT}
      >
        <LevelHead />
        <DocumentForm />
        <PreviewClick address='blocks.0.words' />
        <PreviewClick address='blocks.0.links' />
      </FormProvider>
    </TinaProvider>
  );

// A card head is named "Item N: <summary>".
const card = (name: RegExp) => screen.getByRole('button', { name });
const level = (name: string) => screen.queryByRole('heading', { name });
// The Title field leaves the form when a level replaces it.
const rootShown = () => screen.queryByLabelText(/^Title\b/) !== null;

const ready = () => screen.findByLabelText(/^Title\b/);

describe('list display', () => {
  it('opens a block as a level by default', async () => {
    const user = userEvent.setup();
    renderForm({});
    await ready();
    await user.click(card(/^Item 1: Quote/));
    expect(await screen.findByLabelText(/^Words\b/)).toHaveValue('Hello');
    expect(rootShown()).toBe(false);
  });

  it('opens a collapsible block in place', async () => {
    const user = userEvent.setup();
    renderForm({ blocks: 'collapsible' });
    await ready();
    expect(screen.queryByLabelText(/^Words\b/)).toBeNull();
    await user.click(card(/^Item 1: Quote/));
    expect(await screen.findByLabelText(/^Words\b/)).toHaveValue('Hello');
    expect(rootShown()).toBe(true);
  });

  it('opens an added collapsible block in place', async () => {
    const user = userEvent.setup();
    renderForm({ blocks: 'collapsible' });
    await ready();
    const panel = await openBlockPicker();
    await user.click(within(panel).getByRole('button', { name: /Quote/ }));
    expect(await screen.findByLabelText(/^Words\b/)).toHaveValue('');
    expect(rootShown()).toBe(true);
  });

  it('opens the items of a drillIn list as levels', async () => {
    const user = userEvent.setup();
    renderForm({ items: 'drillIn' });
    await ready();
    await user.click(card(/One/));
    expect(await screen.findByLabelText(/^Heading\b/)).toHaveValue('One');
    expect(rootShown()).toBe(false);
  });

  it('keeps a deep collapsible list and its items in place', async () => {
    const user = userEvent.setup();
    renderForm({ rows: 'collapsible' });
    await ready();
    expect(screen.queryByRole('button', { name: 'Open Rows' })).toBeNull();
    await user.click(card(/deep/));
    expect(await screen.findByLabelText(/^Note\b/)).toHaveValue('deep');
    expect(rootShown()).toBe(true);
  });

  it('lets a list inside a list keep its own setting', async () => {
    const user = userEvent.setup();
    renderForm({ blocks: 'collapsible' });
    await ready();
    await user.click(card(/^Item 1: Quote/));
    // links sits at depth 2, so its item fields are at depth 3 and drill in.
    await user.click(card(/\/a/));
    expect(await screen.findByLabelText(/^Href\b/)).toHaveValue('/a');
    expect(rootShown()).toBe(false);
  });

  it('keeps a collapsible list inside a collapsible block in place', async () => {
    const user = userEvent.setup();
    renderForm({ blocks: 'collapsible', links: 'collapsible' });
    await ready();
    await user.click(card(/^Item 1: Quote/));
    await user.click(card(/\/a/));
    expect(await screen.findByLabelText(/^Href\b/)).toHaveValue('/a');
    expect(rootShown()).toBe(true);
  });

  it('opens a collapsible block and shows the field for a preview click', async () => {
    const user = userEvent.setup();
    renderForm({ blocks: 'collapsible' });
    await ready();
    await user.click(
      screen.getByRole('button', { name: 'Preview blocks.0.words' })
    );
    expect(await screen.findByLabelText(/^Words\b/)).toHaveValue('Hello');
    expect(rootShown()).toBe(true);
    expect(level('Quote')).toBeNull();
  });

  it('scrolls to a list inside a closed collapsible block for a preview click', async () => {
    const centred = vi.spyOn(scrolling, 'centerInScroller');
    const user = userEvent.setup();
    renderForm({ blocks: 'collapsible' });
    await ready();
    await user.click(
      screen.getByRole('button', { name: 'Preview blocks.0.links' })
    );
    await waitFor(() =>
      expect(
        centred.mock.calls.map(([element]) => element.textContent)
      ).toContainEqual(expect.stringMatching(/^Links/))
    );
    centred.mockRestore();
  });

  it('keeps a collapsible card open on the way back up from a level inside it', async () => {
    const user = userEvent.setup();
    renderForm({ blocks: 'collapsible' });
    await ready();
    await user.click(card(/^Item 1: Quote/));
    await user.click(card(/\/a/));
    await screen.findByLabelText(/^Href\b/);
    // The crumb of the list leads back to the form that holds it.
    await user.click(screen.getByRole('button', { name: 'Links' }));
    expect(await screen.findByLabelText(/^Words\b/)).toHaveValue('Hello');
    // The list takes the return: focus lands on the grip of the card left.
    await waitFor(() =>
      expect(document.activeElement?.hasAttribute('data-grip')).toBe(true)
    );
  });

  it('accepts display on object lists and block lists only', () => {
    t.array({ name: 'a', display: 'drillIn', fields: [] });
    t.array({ name: 'a', display: 'collapsible', templates: [] });
    // @ts-expect-error a list of plain values has no items to open
    t.array({ name: 'a', display: 'collapsible', of: t.string({ name: 'v' }) });
    // @ts-expect-error a list takes 'collapsible' or 'drillIn'
    t.array({ name: 'a', display: 'fieldset', fields: [] });
  });
});
