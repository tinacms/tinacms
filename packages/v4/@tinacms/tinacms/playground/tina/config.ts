import {
  type ArrayTemplateSchema,
  type CollectionSchema,
  type FieldDefinition,
  defineConfig,
  definePlugin,
  localContentPlugin,
  localMediaPlugin,
  mediaManagerPlugin,
  min,
  type RichTextFieldSchema,
  type RichTextTemplate,
  required,
} from '@tinacms/tinacms';
import { navDemoPlugin } from './nav-demo';

export const authorCollection = {
  name: 'author',
  label: 'Authors',
  path: 'content/authors',
  format: 'md',
  fields: [
    { type: 'string', name: 'name', label: 'Name', validators: [required()] },
    { type: 'string', name: 'bio', label: 'Bio' },
  ],
} satisfies CollectionSchema;

export const globalCollection = {
  name: 'global',
  label: 'Global',
  path: 'content/global',
  format: 'json',
  fields: [
    { type: 'string', name: 'siteName', label: 'Site name' },
    {
      type: 'array',
      name: 'nav',
      label: 'Navigation',
      fields: [
        { type: 'string', name: 'label', label: 'Label' },
        { type: 'string', name: 'href', label: 'Link' },
      ],
    },
  ],
} satisfies CollectionSchema;

const heroBlock = {
  name: 'hero',
  label: 'Hero',
  fields: [
    { type: 'string', name: 'headline', label: 'Headline' },
    { type: 'string', name: 'tagline', label: 'Tagline' },
  ],
} satisfies ArrayTemplateSchema;

const quoteBlock = {
  name: 'quote',
  label: 'Quote',
  fields: [{ type: 'string', name: 'text', label: 'Text' }],
} satisfies ArrayTemplateSchema;

const ctaEmbed = {
  name: 'Cta',
  label: 'Call to action',
  key: 'cta',
  defaultItem: { label: 'Get started' },
  fields: [
    { type: 'string', name: 'label', label: 'Label', validators: [required()] },
    { type: 'string', name: 'href', label: 'Link' },
    { type: 'image', name: 'icon', label: 'Icon' },
  ],
} satisfies RichTextTemplate;

const badgeEmbed = {
  name: 'Badge',
  label: 'Badge',
  key: 'badge',
  inline: true,
  fields: [{ type: 'string', name: 'text', label: 'Text' }],
} satisfies RichTextTemplate;

export const postCollection = {
  name: 'post',
  label: 'Posts',
  path: 'content/posts',
  description: 'Posts for the playground blog.',
  format: 'mdx',
  fields: [
    {
      type: 'string',
      name: 'title',
      label: 'Title',
      validators: [required(), min(3)],
    },
    { type: 'boolean', name: 'featured', label: 'Featured' },
    {
      type: 'reference',
      name: 'author',
      label: 'Author',
      collections: ['author'],
    },
    {
      type: 'object',
      name: 'seo',
      label: 'SEO',
      fields: [
        { type: 'string', name: 'title', label: 'SEO title' },
        { type: 'string', name: 'description', label: 'SEO description' },
        {
          type: 'object',
          name: 'social',
          label: 'Social',
          fields: [{ type: 'string', name: 'handle', label: 'Handle' }],
        },
      ],
    },
    {
      type: 'array',
      name: 'blocks',
      label: 'Blocks',
      templates: [heroBlock, quoteBlock],
    },
    {
      type: 'reference',
      name: 'related',
      label: 'Related post',
      collections: ['post'],
    },
    {
      type: 'rich-text',
      name: 'body',
      label: 'Body',
      isBody: true,
      templates: [ctaEmbed, badgeEmbed],
    },
  ],
  allowedActions: { canCreateNestedFolder: true },
  help: {
    url: 'https://tina.io/docs',
    label: 'How to write posts',
  },
} satisfies CollectionSchema;

const longTemplates = Array.from({ length: 10 }, (_, index) => ({
  name: `block${index + 1}`,
  label: `Template number ${index + 1} with a rather long name that must wrap`,
  previewImage: 'preview.svg',
  fields: [{ type: 'string', name: 'text', label: 'Text' }],
})) satisfies ArrayTemplateSchema[];

const nestedRichText = {
  toolbar: ['heading', 'bold', 'italic', 'link', 'textColor'],
  headingLevels: ['h2'],
  textColors: [{ label: 'Brand', value: '#123456' }],
  showFloatingToolbar: false,
} satisfies NonNullable<RichTextFieldSchema['overrides']>;

export const pageCollection = {
  name: 'page',
  label: 'Pages',
  path: 'content/pages',
  description: 'Landing pages with visual and plain blocks.',
  format: 'mdx',
  fields: [
    { type: 'string', name: 'title', label: 'Title' },
    {
      type: 'array',
      name: 'visual',
      label: 'Visual blocks',
      picker: 'grid',
      templates: longTemplates,
    },
    {
      type: 'array',
      name: 'plain',
      label: 'Plain blocks',
      picker: 'list',
      templates: longTemplates,
    },
    { type: 'image', name: 'hero', label: 'Hero image' },
    { type: 'rich-text', name: 'summary', label: 'Summary' },
    {
      type: 'object',
      name: 'section',
      label: 'Section',
      fields: [
        {
          type: 'object',
          name: 'inner',
          label: 'Inner',
          fields: [
            {
              type: 'rich-text',
              name: 'notes',
              label: 'Notes',
              overrides: nestedRichText,
            },
          ],
        },
      ],
    },
    {
      type: 'array',
      name: 'items',
      label: 'Items',
      fields: [
        { type: 'string', name: 'heading', label: 'Heading' },
        {
          type: 'rich-text',
          name: 'text',
          label: 'Text',
          overrides: nestedRichText,
        },
      ],
    },
  ],
  allowedActions: { canDelete: false, canDuplicate: false },
} satisfies CollectionSchema;

export const checklistCollection = {
  name: 'checklist',
  label: 'Checklists',
  path: 'content/checklists',
  description: 'Two required fields, for the error list.',
  format: 'mdx',
  fields: [
    { type: 'string', name: 'first', label: 'First', validators: [required()] },
    {
      type: 'string',
      name: 'second',
      label: 'Second',
      validators: [required()],
    },
    { type: 'string', name: 'note', label: 'Note' },
    {
      type: 'select',
      name: 'choice',
      label: 'Choice',
      options: [
        { value: 'short', label: 'Short' },
        {
          value: 'long',
          label: `${'A very long option label that must wrap or truncate '.repeat(2)}end`,
        },
      ],
    },
    {
      type: 'reference',
      name: 'related',
      label: 'Related post',
      collections: ['post'],
    },
    {
      type: 'array',
      name: 'gallery',
      label: 'Gallery',
      of: { type: 'image', name: 'item', label: 'Image' },
    },
  ],
} satisfies CollectionSchema;

export const manyRequiredCollection = {
  name: 'manyrequired',
  label: 'Many required',
  path: 'content/manyrequired',
  description: 'Twelve required fields, for the error count.',
  format: 'mdx',
  fields: [
    { type: 'string', name: 'note', label: 'Note' },
    ...Array.from(
      { length: 12 },
      (_, index): FieldDefinition => ({
        type: 'string',
        name: `f${index + 1}`,
        label: `Field ${index + 1}`,
        validators: [required()],
      })
    ),
  ],
} satisfies CollectionSchema;

const lockItem: FieldDefinition[] = [
  { type: 'string', name: 'text', label: 'Text' },
];

export const lockableCollection = {
  name: 'lockable',
  label: 'Lockable',
  path: 'content/lockable',
  description: 'One list that can be edited and one that is disabled.',
  format: 'mdx',
  fields: [
    { type: 'array', name: 'open', label: 'Open list', fields: lockItem },
    {
      type: 'array',
      name: 'locked',
      label: 'Locked list',
      disabled: true,
      fields: lockItem,
    },
  ],
} satisfies CollectionSchema;

export const seoDefaultsCollection = {
  name: 'seoDefaults',
  label: 'SEO defaults',
  path: 'content/seo',
  description: 'Hidden from the Admin UI lists. It opens by URL.',
  format: 'json',
  hidden: true,
  fields: [
    { type: 'string', name: 'title', label: 'Default title' },
    { type: 'string', name: 'description', label: 'Default description' },
  ],
} satisfies CollectionSchema;

export const templatesCollection = {
  name: 'templates',
  label: 'Templates',
  path: 'content/templates',
  description: 'One collection whose documents use different templates.',
  format: 'mdx',
  templates: [
    {
      name: 'article',
      label: 'Article',
      fields: [
        {
          type: 'string',
          name: 'title',
          label: 'Title',
          validators: [required()],
        },
        { type: 'string', name: 'summary', label: 'Summary' },
        { type: 'rich-text', name: 'body', label: 'Body', isBody: true },
      ],
    },
    {
      name: 'announcement',
      label: 'Announcement',
      fields: [
        { type: 'string', name: 'headline', label: 'Headline' },
        { type: 'boolean', name: 'pinned', label: 'Pinned' },
      ],
    },
  ],
} satisfies CollectionSchema;

export const manyTemplatesCollection = {
  name: 'variants',
  label: 'Variants',
  path: 'content/variants',
  description:
    'Twelve templates, so the New document template list scrolls on a phone.',
  format: 'mdx',
  templates: Array.from({ length: 12 }, (_, index) => ({
    name: `variant${index + 1}`,
    label: `Variant ${index + 1}`,
    fields: [{ type: 'string', name: 'title', label: 'Title' }],
  })),
} satisfies CollectionSchema;

const displayCollection = {
  name: 'display',
  label: 'Display options',
  path: 'content/display',
  description: 'The display option on blocks, lists and deep objects.',
  format: 'mdx',
  fields: [
    { type: 'string', name: 'title', label: 'Title' },
    {
      type: 'array',
      name: 'blocks',
      label: 'Collapsible blocks',
      display: 'collapsible',
      templates: [
        {
          name: 'features',
          label: 'Features',
          fields: [
            { type: 'string', name: 'heading', label: 'Heading' },
            {
              type: 'array',
              name: 'features',
              label: 'Feature list',
              display: 'collapsible',
              fields: [{ type: 'string', name: 'name', label: 'Name' }],
            },
          ],
        },
      ],
    },
    {
      type: 'array',
      name: 'links',
      label: 'Links that drill in',
      display: 'drillIn',
      fields: [{ type: 'string', name: 'label', label: 'Label' }],
    },
    {
      type: 'object',
      name: 'seo',
      label: 'SEO',
      fields: [
        {
          type: 'object',
          name: 'social',
          label: 'Social',
          fields: [
            {
              type: 'object',
              name: 'card',
              label: 'Deep collapsible card',
              display: 'collapsible',
              fields: [{ type: 'string', name: 'handle', label: 'Handle' }],
            },
          ],
        },
      ],
    },
  ],
} satisfies CollectionSchema;

export default defineConfig({
  plugins: [
    localContentPlugin(),
    localMediaPlugin(),
    mediaManagerPlugin(),
    navDemoPlugin,
  ],
  schema: {
    collections: [
      postCollection,
      pageCollection,
      authorCollection,
      globalCollection,
      checklistCollection,
      manyRequiredCollection,
      lockableCollection,
      seoDefaultsCollection,
      templatesCollection,
      manyTemplatesCollection,
      displayCollection,
    ],
  },
});
