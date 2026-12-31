import type { Schema } from '@tinacms/schema-tools';
import { print } from 'graphql';
import { describe, expect, it } from 'vitest';
import { buildSchema } from './index';

const schemaWithDisplayOnly: Schema = {
  collections: [
    {
      name: 'post',
      label: 'Post',
      path: 'content/posts',
      format: 'json',
      fields: [
        { name: 'title', label: 'Title', type: 'string' },
        { name: 'helpText', label: 'Help', type: 'displayOnly' },
      ],
    },
  ],
};

describe('buildSchema with displayOnly fields', () => {
  it('omits displayOnly fields from the GraphQL schema', async () => {
    const { graphQLSchema } = await buildSchema({
      schema: schemaWithDisplayOnly,
    });
    const printed = print(graphQLSchema);
    expect(printed).toContain('title');
    expect(printed).not.toMatch(/\bhelpText\b/);
  });
});
