import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asResolvedConfig } from '../../../config';
import {
  type FieldRegistry,
  resolveFieldPlugins,
} from '../../../core/field/registry';
import { digestDocument, ingestDocument } from '../../../core/form/ingest';
import type {
  CollectionSchema,
  TinaDocument,
} from '../../../core/schema/types';
import { validateField } from '../../../core/validation';
import {
  FormProvider,
  TinaProvider,
  toFieldAddress,
  useFieldValue,
} from '../../../editor';
import { t } from '../../../index';
import { formatAdapterFor } from '../../../plugins/content/local/adapters/format-adapters';
import { required } from '../../../plugins/fields';
import coreValidatorsPlugin from '../../../plugins/validators/core-validators.plugin';
import { coreValidatorRegistry } from '../../../test/core-validators';
import { LabelledFields } from '../../../test/labelled-fields';
import datetimeFieldPlugin from './datetime-field.plugin';

const NO_COLLECTIONS = { collections: [] };
const DOCUMENT_PATH = 'content/posts/published.mdx';

const collection: CollectionSchema = {
  name: 'post',
  label: 'Posts',
  format: 'mdx',
  fields: [t.datetime({ name: 'published', label: 'Published' })],
};

const publishedNode = collection.fields[0];

const requiredNode = t.datetime({
  name: 'published',
  label: 'Published',
  validators: [required()],
});

const resolveRegistry = (): Promise<FieldRegistry> =>
  resolveFieldPlugins([datetimeFieldPlugin]);

const renderPublished = (document?: TinaDocument) =>
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [datetimeFieldPlugin, coreValidatorsPlugin],
        schema: NO_COLLECTIONS,
      })}
    >
      <FormProvider
        collection={collection}
        path={DOCUMENT_PATH}
        document={document}
      >
        <LabelledFields />
        <StoredValue />
      </FormProvider>
    </TinaProvider>
  );

function StoredValue() {
  const [value] = useFieldValue<string | undefined>(
    toFieldAddress('published')
  );
  return <output data-testid='stored'>{value ?? ''}</output>;
}

const storedValue = (): string =>
  screen.getByTestId('stored').textContent ?? '';

/**
 * Derives the local wall clock by offset arithmetic on the UTC value. The field
 * derives it from the local calendar getters, so the two disagree if either is
 * wrong.
 */
const localWallClock = (instant: string): string => {
  const utc = new Date(instant);
  const shifted = new Date(utc.getTime() - utc.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
};

const CARRIES_A_ZONE = /(?:Z|[+-]\d{2}:\d{2})$/;

const fromMarkdown = (frontmatter: string): TinaDocument =>
  JSON.parse(
    JSON.stringify(formatAdapterFor('md').parse(`---\n${frontmatter}\n---\n`))
  );

describe('DatetimeField rendering', () => {
  it('renders a stored instant as the local wall clock of the editor', async () => {
    renderPublished({ published: '2024-05-01T09:30:00.000Z' });
    const input = (await screen.findByLabelText(
      'Published'
    )) as HTMLInputElement;
    expect(input.value).toBe(localWallClock('2024-05-01T09:30:00.000Z'));
  });

  it('renders a stored value with no zone as the wall clock it spells', async () => {
    renderPublished({ published: '2024-05-01T09:30' });
    const input = (await screen.findByLabelText(
      'Published'
    )) as HTMLInputElement;
    expect(input.value).toBe('2024-05-01T09:30');
  });

  it('renders a stored date with no time as midnight', async () => {
    renderPublished({ published: '2024-05-01' });
    const input = (await screen.findByLabelText(
      'Published'
    )) as HTMLInputElement;
    expect(input.value).toBe('2024-05-01T00:00');
  });

  describe.each(['America/New_York', 'Australia/Sydney'])('in %s', (zone) => {
    const processZone = process.env.TZ;
    beforeEach(() => {
      process.env.TZ = zone;
    });
    afterEach(() => {
      if (processZone === undefined) delete process.env.TZ;
      else process.env.TZ = processZone;
    });

    it.each(['published: 2024-01-15', 'published: "2024-01-15"'])(
      'renders `%s` from a markdown file as that day',
      async (line) => {
        renderPublished(fromMarkdown(line));
        const input = (await screen.findByLabelText(
          'Published'
        )) as HTMLInputElement;
        expect(input.value).toBe('2024-01-15T00:00');
      }
    );

    it.each([
      "published: '2024-01-15T00:00:00.000Z'",
      'published: 2024-01-15T00:00:00Z',
    ])(
      'renders `%s` from a markdown file as its local wall clock',
      async (line) => {
        renderPublished(fromMarkdown(line));
        const input = (await screen.findByLabelText(
          'Published'
        )) as HTMLInputElement;
        expect(input.value).toBe(localWallClock('2024-01-15T00:00:00.000Z'));
        expect(input.value).not.toBe('2024-01-15T00:00');
      }
    );
  });

  it('renders empty when the value is absent', async () => {
    renderPublished();
    const input = (await screen.findByLabelText(
      'Published'
    )) as HTMLInputElement;
    expect(input.value).toBe('');
  });
});

describe('DatetimeField value updates', () => {
  it('writes the picked datetime back through the form store', async () => {
    renderPublished({ published: '2024-05-01T09:30' });
    const input = (await screen.findByLabelText(
      'Published'
    )) as HTMLInputElement;

    fireEvent.change(input, { target: { value: '2025-12-24T18:00' } });
    expect(input.value).toBe('2025-12-24T18:00');
  });

  it('keeps the instant when an editor opens the field and touches it', async () => {
    const stored = '2024-05-01T09:30:00.000Z';
    renderPublished({ published: stored });
    const input = (await screen.findByLabelText(
      'Published'
    )) as HTMLInputElement;
    const displayed = input.value;

    fireEvent.change(input, { target: { value: '2024-06-15T12:00' } });
    fireEvent.change(input, { target: { value: displayed } });

    const written = storedValue();
    // A value with no zone reads as a different instant in a different zone.
    // The instant survives only if the value still carries one.
    expect(written).toMatch(CARRIES_A_ZONE);
    expect(Date.parse(written)).toBe(Date.parse(stored));
  });

  it('keeps the value zone-qualified when an editor touches it', async () => {
    renderPublished({ published: '2024-05-01T09:30:00.000Z' });
    const input = (await screen.findByLabelText(
      'Published'
    )) as HTMLInputElement;

    fireEvent.change(input, { target: { value: '2024-06-15T12:00' } });

    expect(storedValue()).toMatch(CARRIES_A_ZONE);
  });

  it('leaves a stored value with no zone without one', async () => {
    renderPublished({ published: '2024-05-01T09:30' });
    const input = (await screen.findByLabelText(
      'Published'
    )) as HTMLInputElement;

    fireEvent.change(input, { target: { value: '2025-12-24T18:00' } });

    expect(storedValue()).toBe('2025-12-24T18:00');
  });
});

describe('DatetimeField validation', () => {
  it('accepts an ISO datetime and a plain date', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('datetime');
    expect(
      validateFieldWithCore(publishedNode, descriptor, '2024-05-01T09:30')
    ).toEqual([]);
    expect(
      validateFieldWithCore(publishedNode, descriptor, '2024-05-01')
    ).toEqual([]);
  });

  it('accepts a Date instance, the shape a YAML frontmatter date arrives in', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('datetime');
    expect(
      validateFieldWithCore(
        publishedNode,
        descriptor,
        new Date('2024-05-01T09:30:00Z')
      )
    ).toEqual([]);
  });

  it('rejects a string that is not a date', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('datetime');
    expect(
      validateFieldWithCore(publishedNode, descriptor, 'not-a-date')
    ).not.toEqual([]);
  });

  it('rejects a date shape the input cannot show, even when Date.parse takes it', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('datetime');
    for (const value of ['May 1, 2024', '2024/05/01', '2024-05-01 09:30']) {
      expect(Number.isNaN(Date.parse(value))).toBe(false);
      expect(
        validateFieldWithCore(publishedNode, descriptor, value)
      ).not.toEqual([]);
    }
  });

  it('accepts an offset-qualified datetime', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('datetime');
    expect(
      validateFieldWithCore(
        publishedNode,
        descriptor,
        '2024-05-01T09:30:00+10:00'
      )
    ).toEqual([]);
  });

  it('rejects a month that the calendar does not have', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('datetime');
    expect(
      validateFieldWithCore(publishedNode, descriptor, '2024-13-01')
    ).not.toEqual([]);
  });

  it('accepts an absent value as optional', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('datetime');
    expect(validateFieldWithCore(publishedNode, descriptor, undefined)).toEqual(
      []
    );
    expect(validateFieldWithCore(publishedNode, descriptor, null)).toEqual([]);
    expect(validateFieldWithCore(publishedNode, descriptor, '')).toEqual([]);
  });

  it('rejects an absent value when the field is required', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('datetime');
    expect(
      validateFieldWithCore(requiredNode, descriptor, undefined)
    ).not.toEqual([]);
    expect(validateFieldWithCore(requiredNode, descriptor, '')).not.toEqual([]);
  });
});

describe('DatetimeField ingest and digest', () => {
  it('round-trips a stored string unchanged', async () => {
    const registry = await resolveRegistry();
    for (const published of ['2024-05-01T09:30:00.000Z', '2024-05-01']) {
      const ingested = ingestDocument({ published }, collection.fields, {
        registry,
      });
      expect(ingested).toEqual({ published });
      expect(digestDocument(ingested, collection.fields, { registry })).toEqual(
        {
          published,
        }
      );
    }
  });

  it('ingests a YAML Date instance as its ISO string', async () => {
    const registry = await resolveRegistry();
    const ingested = ingestDocument(
      { published: new Date('2024-05-01T09:30:00.000Z') },
      collection.fields,
      { registry }
    );
    expect(ingested).toEqual({ published: '2024-05-01T09:30:00.000Z' });
  });

  it('holds an absent value as null and writes nothing for it', async () => {
    const registry = await resolveRegistry();
    const ingested = ingestDocument({}, collection.fields, { registry });
    expect(ingested).toEqual({ published: null });
    expect(digestDocument(ingested, collection.fields, { registry })).toEqual(
      {}
    );
  });
});

const validateFieldWithCore: typeof validateField = (
  node,
  descriptor,
  value,
  options
) =>
  validateField(node, descriptor, value, {
    validators: coreValidatorRegistry,
    ...options,
  });

describe('datetime schema', () => {
  it('does not take min or max, which v4 leaves to validators', () => {
    // @ts-expect-error min is not an option of t.datetime
    t.datetime({ name: 'when', min: '2025-01-01T00:00' });
    // @ts-expect-error max is not an option of t.datetime
    t.datetime({ name: 'when', max: '2025-12-31T23:59' });
  });
});
