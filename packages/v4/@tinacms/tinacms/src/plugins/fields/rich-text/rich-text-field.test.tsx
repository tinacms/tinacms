import { render } from '@testing-library/react';
import { INVALID_MARKDOWN_TYPE } from '@tinacms/rich-text';
import { describe, expect, it } from 'vitest';
import { required } from '../../../plugins/fields';
import { coreValidatorRegistry } from '../../../test/core-validators';
// Warm the Plate editor chain at module scope. resolveFieldPlugins dynamically
// imports the rich-text client, and paying its transform cost inside a test's
// timeout flakes on contended CI runners.
import './rich-text-field.client';
import {
  type FieldRegistry,
  resolveFieldPlugins,
} from '../../../core/field/registry';
import { digestDocument, ingestDocument } from '../../../core/form/ingest';
import type { CollectionSchema } from '../../../core/schema/types';
import { validateField } from '../../../core/validation';
import { TinaMarkdown } from '../../../adapters/react/tina-markdown';
import type { TinaMarkdownContent } from '../../../rich-text';
import { t } from '../../../index';
import { formatAdapterFor } from '../../content/local/adapters/format-adapters';
import type { RichTextValue } from './rich-text-codec';
import richTextFieldPlugin from './rich-text-field.plugin';

const collection: CollectionSchema = {
  name: 'post',
  label: 'Posts',
  format: 'mdx',
  fields: [
    t.richText({
      name: 'body',
      label: 'Body',
      isBody: true,
      validators: [required()],
    }),
  ],
};

const bodyNode = collection.fields[0];

const resolveRegistry = (): Promise<FieldRegistry> =>
  resolveFieldPlugins([richTextFieldPlugin]);

const ast = (markdown: string, registry: FieldRegistry): RichTextValue =>
  ingestDocument({ body: markdown }, collection.fields, { registry })
    .body as RichTextValue;

describe('RichTextField ingest and digest', () => {
  it('parses stored markdown into the mdx AST', async () => {
    const registry = await resolveRegistry();
    expect(ast('# Heading\n\nSome prose.\n', registry)).toEqual({
      type: 'root',
      children: [
        { type: 'h1', children: [{ type: 'text', text: 'Heading' }] },
        { type: 'p', children: [{ type: 'text', text: 'Some prose.' }] },
      ],
    });
  });

  it('serializes the AST back to markdown', async () => {
    const registry = await resolveRegistry();
    const values = { body: ast('# Heading\n\nSome prose.\n', registry) };
    expect(digestDocument(values, collection.fields, { registry })).toEqual({
      body: '# Heading\n\nSome prose.\n',
    });
  });

  it('seeds an empty root when the field is absent', async () => {
    const registry = await resolveRegistry();
    expect(ingestDocument({}, collection.fields, { registry })).toEqual({
      body: { type: 'root', children: [] },
    });
  });
});

describe('RichTextField round-trip through the format adapter', () => {
  const adapter = formatAdapterFor('mdx');
  const RAW = '---\ntitle: Hello World\n---\n\nBody prose.\n';

  it('rewrites an untouched document byte-identically', async () => {
    const registry = await resolveRegistry();
    const stored = adapter.parse(RAW, 'body');
    const values = ingestDocument(stored, collection.fields, { registry });
    const digested = digestDocument(values, collection.fields, { registry });
    expect(adapter.serialize({ ...stored, ...digested }, RAW, 'body')).toBe(
      RAW
    );
  });

  it('keeps the separator when the body is edited', async () => {
    const registry = await resolveRegistry();
    const values = { body: ast('Rewritten prose.\n', registry) };
    const digested = digestDocument(values, collection.fields, { registry });
    expect(
      adapter.serialize({ title: 'Hello World', ...digested }, RAW, 'body')
    ).toBe('---\ntitle: Hello World\n---\n\nRewritten prose.\n');
  });
});

describe('RichTextField templates through the node argument', () => {
  const withTemplates: CollectionSchema = {
    name: 'post',
    format: 'mdx',
    fields: [
      t.richText({
        name: 'body',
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
  const SOURCE = 'Before.\n\n<Callout text="hi" />\n\nAfter.\n';

  it('parses a configured embed into an anchor whose props sit in its entry', async () => {
    const registry = await resolveRegistry();
    const parsed = ingestDocument({ body: SOURCE }, withTemplates.fields, {
      registry,
    }).body as RichTextValue;
    expect(parsed.children[1]).toMatchObject({
      type: 'mdxJsxFlowElement',
      name: 'Callout',
      anchor: 'anchor-0',
    });
    expect(parsed.children[1]).not.toHaveProperty('props');
    expect(parsed['anchor-0']).toEqual({ text: 'hi' });
  });

  it('round-trips the embed back to its original source', async () => {
    const registry = await resolveRegistry();
    const values = ingestDocument({ body: SOURCE }, withTemplates.fields, {
      registry,
    });
    expect(digestDocument(values, withTemplates.fields, { registry })).toEqual({
      body: SOURCE,
    });
  });

  it('reads the embed as unknown when templates are absent, and saves it unchanged', async () => {
    const registry = await resolveRegistry();
    const values = ingestDocument({ body: SOURCE }, collection.fields, {
      registry,
    });
    expect((values.body as RichTextValue).children[1]).toMatchObject({
      type: 'mdxJsxFlowElement',
      name: 'Callout',
      anchor: 'anchor-0',
    });
    expect(digestDocument(values, collection.fields, { registry })).toEqual({
      body: SOURCE,
    });
  });
});

describe('RichTextField unparseable markdown', () => {
  const BROKEN = '<Unclosed\n';

  it('keeps the original source through a full save round-trip', async () => {
    const registry = await resolveRegistry();
    const values = ingestDocument({ body: BROKEN }, collection.fields, {
      registry,
    });
    expect((values.body as RichTextValue).children[0]).toMatchObject({
      type: INVALID_MARKDOWN_TYPE,
    });
    expect(digestDocument(values, collection.fields, { registry })).toEqual({
      body: BROKEN,
    });
  });
});

describe('RichTextField equality', () => {
  const normalized = (value: RichTextValue): RichTextValue => {
    const withIds = (node: Record<string, unknown>, index: number) => ({
      ...node,
      id: `node-${index}`,
      ...(Array.isArray(node.children)
        ? { children: node.children.map(withIds) }
        : {}),
    });
    return {
      ...value,
      children: [
        ...value.children.map((child, index) =>
          withIds(child as Record<string, unknown>, index)
        ),
        { type: 'p', children: [{ type: 'text', text: '' }] },
      ],
    } as RichTextValue;
  };

  const isEqual = async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    if (!descriptor?.isEqual) throw new Error('no equality on the descriptor');
    return (a: unknown, b: unknown) =>
      descriptor.isEqual?.(a, b, bodyNode, { registry });
  };

  it('reads a normalized tree as the tree it was parsed from', async () => {
    const registry = await resolveRegistry();
    const parsed = ast('Some prose.\n', registry);
    expect((await isEqual())(parsed, normalized(parsed))).toBe(true);
  });

  it('still reads a real edit as a change', async () => {
    const registry = await resolveRegistry();
    const parsed = ast('Some prose.\n', registry);
    expect((await isEqual())(parsed, ast('Edited prose.\n', registry))).toBe(
      false
    );
  });

  it('reads an absent body and an empty one as two states', async () => {
    const registry = await resolveRegistry();
    expect((await isEqual())(undefined, ast('', registry))).toBe(false);
    expect((await isEqual())(undefined, undefined)).toBe(true);
  });

  it('reads a stored null and an empty text as two states', async () => {
    const registry = await resolveRegistry();
    const { body: storedNull } = ingestDocument(
      { body: null },
      collection.fields,
      { registry }
    );
    const emptied = ast('', registry);
    const equal = await isEqual();
    expect(equal(emptied, storedNull)).toBe(false);
    expect(equal(storedNull, emptied)).toBe(false);
    expect(equal(storedNull, structuredClone(storedNull))).toBe(true);
  });
});

describe('RichTextField validation', () => {
  it('rejects an empty required body', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    expect(
      validateFieldWithCore(bodyNode, descriptor, {
        type: 'root',
        children: [],
      })
    ).not.toEqual([]);
  });

  it('rejects the lone empty paragraph the editor mounts with', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    const trailingBlock: RichTextValue = {
      type: 'root',
      children: [{ type: 'p', children: [{ type: 'text', text: '' }] }],
    };
    expect(validateFieldWithCore(bodyNode, descriptor, trailingBlock)).toEqual([
      'Body is required',
    ]);
  });

  it('rejects a body of blank paragraphs', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    const blank: RichTextValue = {
      type: 'root',
      children: [
        { type: 'p', children: [{ text: '' }] },
        { type: 'p', children: [] },
      ],
    };
    expect(validateFieldWithCore(bodyNode, descriptor, blank)).toEqual([
      'Body is required',
    ]);
  });

  it('accepts a paragraph the editor put one character in', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    const typed: RichTextValue = {
      type: 'root',
      children: [
        { type: 'p', children: [{ type: 'text', text: '' }] },
        { type: 'p', children: [{ type: 'text', text: 'a' }] },
      ],
    };
    expect(validateFieldWithCore(bodyNode, descriptor, typed)).toEqual([]);
  });

  it('accepts a body whose only content is an embed', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    const embed: RichTextValue = {
      type: 'root',
      children: [
        { type: 'p', children: [{ type: 'text', text: '' }] },
        { type: 'img', url: '/a.png', children: [{ type: 'text', text: '' }] },
      ],
    };
    expect(validateFieldWithCore(bodyNode, descriptor, embed)).toEqual([]);
  });

  it('accepts a body with content', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    expect(
      validateFieldWithCore(bodyNode, descriptor, ast('# Hi', registry))
    ).toEqual([]);
  });

  it('rejects markdown the parser could not read', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    const unparsed: RichTextValue = {
      type: 'root',
      children: [{ type: INVALID_MARKDOWN_TYPE }],
    };
    expect(validateFieldWithCore(bodyNode, descriptor, unparsed)).not.toEqual(
      []
    );
  });

  it('rejects a value that is not rich text at all', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    expect(
      validateFieldWithCore(bodyNode, descriptor, 'plain string')
    ).not.toEqual([]);
  });

  it('accepts an absent value when the field is optional', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    const optional = t.richText({ name: 'body' });
    expect(validateFieldWithCore(optional, descriptor, undefined)).toEqual([]);
  });

  it('reports an absent required body as required, not as malformed', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    expect(validateFieldWithCore(bodyNode, descriptor, undefined)).toEqual([
      'Body is required',
    ]);
  });
});

describe('RichTextField metadata wrapping', () => {
  it('registers the rich-text descriptor as a block field', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('rich-text');
    expect(descriptor?.metadata).toEqual({ layout: 'block', labelable: false });
    expect(descriptor?.defaultValue).toEqual({ type: 'root', children: [] });
  });
});

describe('rich-text rendering in the preview', () => {
  it('marks no inner element for visual editing, so the field gets one outline', () => {
    const text = (value: string, marks = {}) => ({
      type: 'text',
      text: value,
      ...marks,
    });
    const { container } = render(
      <TinaMarkdown
        content={[
          { type: 'h2', children: [text('Title')] },
          {
            type: 'p',
            children: [
              text('Some '),
              text('bold', { bold: true }),
              {
                type: 'a',
                url: 'https://tina.io',
                children: [text('link')],
              } as TinaMarkdownContent,
            ],
          },
          { type: 'ul', children: [{ type: 'li', children: [text('item')] }] },
          {
            type: 'code_block',
            lang: 'ts',
            value: 'const a = 1;',
          } as TinaMarkdownContent,
        ]}
      />
    );
    expect(container.textContent).toContain('Title');
    expect(container.querySelectorAll('[data-tina-field]')).toHaveLength(0);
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
