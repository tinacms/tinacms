import { buildASTSchema, parse, validate, validateSchema } from 'graphql';
import { expect, it } from 'vitest';
import { loadTinaLock } from './load-tina-lock';

it('exposes concrete documents in a reference list with templated targets', async () => {
  const title = { name: 'title', type: 'string' };
  const { graphql } = await loadTinaLock({
    version: 5,
    primitives: { array: 1, reference: 1, string: 1 },
    schema: {
      collections: [
        {
          name: 'post',
          path: 'posts',
          format: 'json',
          fields: [
            title,
            {
              name: 'related',
              type: 'array',
              of: {
                name: 'target',
                type: 'reference',
                collections: ['post', 'page'],
              },
            },
          ],
        },
        {
          name: 'page',
          path: 'pages',
          format: 'json',
          templates: [
            { name: 'article', fields: [title] },
            { name: 'gallery', fields: [title] },
          ],
        },
      ],
    },
  });
  const schema = buildASTSchema(graphql);
  expect(validateSchema(schema)).toEqual([]);
  const query = parse(`{
    post(relativePath: "main.json") {
      related { edges { node {
        ... on Post { title }
        ... on PageArticle { title }
        ... on PageGallery { title }
      } } }
    }
  }`);
  expect(validate(schema, query)).toEqual([]);
});
