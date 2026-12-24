import type { Collection, TinaField } from '@tinacms/schema-tools';
import { z } from 'zod';
import { buildDotTinaFiles } from './build';

const identifier = z.string().min(1);
const name = identifier
  .regex(/^[_a-zA-Z][_a-zA-Z0-9]*$/)
  .refine((value) => !value.startsWith('__'));
const fields = z.array(z.unknown()).min(1);
const named = z.object({ name, label: z.string().optional() });
const template = named.extend({ fields });
const format = z.enum(['md', 'mdx', 'json', 'yaml']);
const collection = named.extend({
  fields: fields.optional(),
  templates: z.array(template).min(1).optional(),
  path: z.string().regex(/\S/),
  format: z.union([format, z.array(format).min(1)]),
});
const header = named.extend({
  type: identifier,
  storageType: z.unknown().optional(),
});
const supported = new Set([
  'object',
  'array',
  'select',
  'reference',
  'rich-text',
  'string',
  'number',
  'boolean',
  'datetime',
  'image',
]);
const scalar = named.extend({
  validators: z.array(z.object({ name: identifier })).optional(),
});
const field = header.extend({
  validators: scalar.shape.validators,
  isBody: z.boolean().optional(),
  of: z.unknown(),
  fields: fields.optional(),
  templates: z
    .array(
      named.extend({
        fields: z.array(z.unknown()),
        key: z.string().optional(),
        inline: z.boolean().optional(),
      })
    )
    .optional(),
  collections: z.array(name).min(1).optional(),
  options: z
    .array(z.object({ value: z.string(), label: z.string().optional() }))
    .min(1)
    .optional(),
});

// Older format 5 locks may omit pins for built-in types used only in nested fields.
export async function buildV4GraphQL(
  collections: readonly unknown[],
  primitives?: Record<string, number>
) {
  const parsed = collections.map((input) => collection.parse(input));
  const targets = new Set(parsed.map((c) => c.name));
  if (targets.size !== parsed.length)
    throw new Error('Duplicate collection name');
  const mapFields = (
    inputs: unknown[],
    parent: string,
    pinned: boolean,
    markdown: boolean,
    nested = true
  ): TinaField[] => {
    const names = new Set<string>();
    const result: TinaField[] = [];
    for (const input of inputs) {
      const child = toField(input, parent, pinned, markdown, nested);
      if (!child) continue;
      if (names.has(child.name))
        throw new Error(`Duplicate field at ${parent}.${child.name}`);
      names.add(child.name);
      result.push(child);
    }
    return result;
  };
  const toField = (
    input: unknown,
    parent: string,
    pinned: boolean,
    markdown: boolean,
    nested: boolean
  ): TinaField | undefined => {
    const meta = header.parse(input, { path: [parent] });
    const custom = !supported.has(meta.type);
    if (custom && meta.storageType === 'number') {
      if (primitives && primitives[meta.type] !== 1) {
        throw new Error(
          `Missing or unsupported contract for ${meta.type} at ${parent}.${meta.name}`
        );
      }
      const numeric = scalar.parse(input);
      return {
        name: numeric.name,
        label: numeric.label,
        type: 'number',
        required:
          numeric.validators?.some((v) => v.name === 'required') ?? false,
      };
    }
    if (custom) {
      const path = `${parent}.${meta.name}`;
      if (!primitives && nested) {
        console.warn(
          `Skipping unsupported local GraphQL field "${path}" of type "${meta.type}".`
        );
        return;
      }
      throw new Error(`Unsupported field type "${meta.type}" at ${path}`);
    }
    const f = field.parse(input, { path: [parent] });
    const location = `${parent}.${f.name}`;
    if (
      primitives &&
      (pinned || Object.hasOwn(primitives, f.type)) &&
      primitives[f.type] !== 1
    ) {
      throw new Error(
        `Missing or unsupported contract for ${f.type} at ${location}`
      );
    }
    const base = {
      name: f.name,
      label: f.label,
      required: f.validators?.some((v) => v.name === 'required') ?? false,
    };
    const templates = f.templates?.map((t) => ({
      ...t,
      name: t.name,
      fields: mapFields(t.fields, `${location}.${t.name}`, pinned, markdown),
    }));
    if (
      templates &&
      new Set(templates.map((t) => t.name)).size !== templates.length
    )
      throw new Error(`Duplicate template at ${location}`);
    const shapes = [f.of, f.fields, f.templates].filter(
      (value) => value !== undefined
    ).length;
    const compound = f.type === 'array' || f.type === 'object';
    const richText = f.type === 'rich-text' && templates;
    if (
      shapes !== (compound || richText ? 1 : 0) ||
      (f.type === 'object' && !f.fields)
    ) {
      throw new Error(`Invalid child fields at ${location}`);
    }
    switch (f.type) {
      case 'array':
      case 'object': {
        if (f.of !== undefined) {
          const item = toField(f.of, location, pinned, markdown, true);
          if (!item) return;
          if (item.type === 'object' || item.list) {
            throw new Error(`Unsupported array item at ${location}`);
          }
          if (item.type === 'datetime') {
            return {
              ...base,
              type: 'datetime',
              list: true,
              itemRequired: item.required,
            };
          }
          if (item.type === 'string') {
            return {
              ...base,
              type: 'string',
              isSelect: item.isSelect,
              isBody: item.isBody,
              options: item.options,
              list: true,
              itemRequired: item.required,
            };
          }
          if (item.type === 'rich-text') {
            return {
              ...base,
              type: 'rich-text',
              list: true,
              itemRequired: item.required,
              parser: item.parser,
              templates: item.templates,
              isBody: item.isBody,
            };
          }
          // The engine accepts list fields even where the legacy UI's
          // discriminated union only describes the scalar input control.
          return {
            ...item,
            ...base,
            list: true,
          } as TinaField;
        }
        const list = f.type === 'array';
        if (templates?.length) {
          if (templates.some((t) => t.fields.length === 0))
            throw new Error(`Empty array template at ${location}`);
          return { ...base, type: 'object', list, templates };
        }
        if (f.fields) {
          const children = mapFields(f.fields, location, false, markdown);
          if (!children.length) return;
          return { ...base, type: 'object', list, fields: children };
        }
        throw new Error(`Missing fields at ${location}`);
      }
      case 'select':
        if (!f.options) throw new Error(`Missing options at ${location}`);
        return {
          ...base,
          type: 'string',
          isSelect: true,
          options: f.options.map(({ label, value }) => ({ label, value })),
        };
      case 'reference':
        if (!f.collections)
          throw new Error(`Missing reference targets at ${location}`);
        for (const target of f.collections) {
          if (!targets.has(target))
            throw new Error(
              `Unknown reference target "${target}" at ${location}`
            );
        }
        return { ...base, type: f.type, collections: f.collections };
      case 'rich-text':
        return {
          ...base,
          type: f.type,
          isBody: f.isBody,
          templates,
          ...(markdown && { parser: { type: 'markdown' as const } }),
        };
      case 'string':
        return { ...base, type: f.type, isBody: f.isBody };
      case 'number':
        return { ...base, type: 'number' };
      case 'boolean':
        return { ...base, type: 'boolean' };
      case 'datetime':
        return { ...base, type: 'datetime' };
      case 'image':
        return { ...base, type: 'image' };
    }
  };
  const mapped = parsed.map((c): Collection => {
    const primary = Array.isArray(c.format) ? c.format[0] : c.format;
    const base = {
      name: c.name,
      label: c.label,
      path: c.path,
      format: primary,
    };
    const documentFields = (input: unknown[], owner: string) => {
      const result = mapFields(input, owner, true, primary === 'md', false);
      if (!result.length)
        throw new Error(`No supported fields in collection "${owner}"`);
      return result;
    };
    if (c.fields && !c.templates)
      return { ...base, fields: documentFields(c.fields, c.name) };
    if (!c.templates || c.fields)
      throw new Error(`Expected fields or templates at ${c.name}`);
    if (new Set(c.templates.map((t) => t.name)).size !== c.templates.length)
      throw new Error(`Duplicate template at ${c.name}`);
    return {
      ...base,
      templates: c.templates.map((t) => ({
        name: t.name,
        label: t.label,
        fields: documentFields(t.fields, `${c.name}.${t.name}`),
      })),
    };
  });
  return buildDotTinaFiles({
    config: {
      build: { outputFolder: 'admin', publicFolder: 'public' },
      schema: { collections: mapped },
    },
    buildSDK: false,
  });
}
