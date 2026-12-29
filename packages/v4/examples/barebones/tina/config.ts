// The one declaration of the content model. Two consumers import it: vite.config.ts
// runs it in node to start the local data layer, and tina/admin.tsx (scaffolded by
// codegen) imports it in the browser to render the admin. Node can import it, because
// the universal entry keeps the browser code behind lazy segments.

import {
  type CollectionSchema,
  defineConfig,
  localContentPlugin,
  localMediaPlugin,
  mcpPlugin,
  mediaManagerPlugin,
  required,
  type ArrayTemplateSchema,
  tinaCloud,
} from '@tinacms/tinacms';
import { helpNavPlugin } from './help-nav';
import { hooksPlugin, logSave, slug, trimTitle } from './hooks';
import { ratingFieldPlugin } from './rating-field';
import {
  differentFrom,
  matches,
  requiredWhen,
  validatorsPlugin,
} from './validators';

const tinaCloudClientId: string | undefined = import.meta.env
  .TINA_PUBLIC_CLIENT_ID;

const isLocal = !tinaCloudClientId;

export const postCollection = {
  name: 'post',
  label: 'Posts',
  path: 'content/posts',
  format: 'mdx',
  hooks: [trimTitle(), ...(isLocal ? [slug()] : []), logSave('saved')],
  fields: [
    {
      type: 'string',
      name: 'title',
      label: 'Title',
      validators: [
        required(),
        ...(isLocal ? [matches('^[A-Z]', 'Start with a capital letter')] : []),
      ],
    },
    {
      type: 'string',
      name: 'slug',
      label: 'Slug',
      description: 'Filled in from the title when you save',
    },
    // Hidden: no editor, but the stored value is kept on every save.
    { type: 'string', name: 'legacyId', hidden: true },
    { type: 'boolean', name: 'featured', label: 'Featured' },
    { type: 'image', name: 'heroImage', label: 'Hero image', cover: 'wide' },
    {
      type: 'array',
      name: 'gallery',
      label: 'Gallery',
      of: { type: 'image', name: 'image' },
    },
    // The custom field of this project. tina/rating-field.tsx is the whole plugin.
    {
      type: 'rating',
      storageType: 'number',
      name: 'stars',
      label: 'Stars',
      // A sibling rule: `stars` is top level, so `siblings` is the document root.
      validators: isLocal
        ? [
            requiredWhen(
              'status',
              'published',
              'Rate the post before you publish it'
            ),
          ]
        : [],
    },
    { type: 'rich-text', name: 'body', label: 'Body', isBody: true },
    {
      type: 'array',
      name: 'authors',
      label: 'Authors',
      defaultItem: { name: 'New author' },
      itemLabel: (item) => item.name,
      fields: [
        { type: 'string', name: 'name', label: 'Name' },
        {
          type: 'string',
          name: 'alias',
          label: 'Alias',
          // A sibling rule: `siblings` is this author, not the document root.
          validators: isLocal
            ? [differentFrom('name', 'Alias must differ from the name')]
            : [],
        },
      ],
    },
    {
      type: 'reference',
      collections: ['page'],
      name: 'pages',
      label: 'Pages Reference',
    },
    {
      type: 'select',
      name: 'status',
      label: 'Status',
      options: [
        { value: 'draft', label: 'Draft' },
        { value: 'published', label: 'Published' },
      ],
    },
    {
      type: 'object',
      name: 'seo',
      label: 'SEO',
      fields: [
        {
          type: 'string',
          name: 'title',
          label: 'Title',
          validators: [required()],
        },
        { type: 'string', name: 'description', label: 'Description' },
      ],
    },
  ],
} satisfies CollectionSchema;

const heroTemplate = {
  name: 'hero',
  label: 'Hero',
  defaultItem: { headline: 'A new hero' },
  itemLabel: (item) => item.headline,
  // Shown as a tile in the block picker, so `blocks` below gets the grid.
  previewImage: 'posts/llama.avif',
  fields: [
    {
      type: 'string',
      name: 'headline',
      label: 'Headline',
      validators: [required()],
    },
    { type: 'string', name: 'tagline', label: 'Tagline' },
  ],
} satisfies ArrayTemplateSchema;

const ctaTemplate = {
  name: 'cta',
  label: 'Call to action',
  fields: [
    { type: 'string', name: 'label', label: 'Label', validators: [required()] },
    { type: 'string', name: 'link', label: 'Link', defaultValue: '/docs' },
  ],
} satisfies ArrayTemplateSchema;

export const pageCollection = {
  name: 'page',
  label: 'Pages',
  path: 'content/pages',
  format: 'mdx',
  fields: [
    { type: 'string', name: 'title', label: 'Title', validators: [required()] },
    { type: 'boolean', name: 'featured', label: 'Featured' },
    {
      type: 'array',
      name: 'tags',
      label: 'Tags',
      of: { type: 'string', name: 'tag', label: 'Tag' },
    },
    {
      type: 'array',
      name: 'blocks',
      label: 'Blocks',
      picker: 'grid',
      templates: [heroTemplate, ctaTemplate],
    },
  ],
} satisfies CollectionSchema;

export default defineConfig({
  plugins: [
    ...(isLocal
      ? [localContentPlugin(), localMediaPlugin()]
      : [tinaCloud({ clientId: tinaCloudClientId })]),
    mediaManagerPlugin(),
    mcpPlugin(),
    ratingFieldPlugin,
    validatorsPlugin,
    hooksPlugin,
    helpNavPlugin,
  ],
  schema: { collections: [postCollection, pageCollection] },
});
