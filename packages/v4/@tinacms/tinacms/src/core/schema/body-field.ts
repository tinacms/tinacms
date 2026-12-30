import { invariant } from '../invariant';
import type { CollectionSchema, FieldSchema, TemplateSchema } from './types';

const isBodyField = (field: FieldSchema): boolean => field.isBody === true;

const bodyNamesOf = (template: TemplateSchema): string[] =>
  template.fields.filter(isBodyField).map((field) => field.name);

export const resolveTemplateBodyField = (
  collectionName: string,
  templates: TemplateSchema[]
): string | undefined => {
  for (const template of templates) {
    invariant(
      bodyNamesOf(template).length <= 1,
      'collection-template-many-bodies',
      `Template "${template.name}" of collection "${collectionName}" has more than one \`isBody\` field. A template may have one.`
    );
  }
  const bodyNames = new Set(templates.flatMap(bodyNamesOf));
  invariant(
    bodyNames.size <= 1,
    'collection-template-body-names',
    `The templates of collection "${collectionName}" name their \`isBody\` field differently (${[...bodyNames].map((it) => `"${it}"`).join(', ')}). Use one name in every template that has a body.`
  );
  const [bodyName] = bodyNames;
  if (bodyName !== undefined) {
    const clash = templates.find((template) =>
      template.fields.some(
        (field) => !isBodyField(field) && field.name === bodyName
      )
    );
    invariant(
      !clash,
      'collection-template-body-name-taken',
      `Template "${clash?.name}" of collection "${collectionName}" has a field named "${bodyName}" that is not \`isBody\`. The collection's body field uses that name.`
    );
  }
  return bodyName;
};

export const resolveCollectionBodyField = (
  collection: CollectionSchema
): string | undefined => {
  if (collection.templates) {
    return resolveTemplateBodyField(collection.name, collection.templates);
  }
  const found = collection.fields.filter(isBodyField);
  invariant(
    found.length <= 1,
    'content-multiple-body-fields',
    `Collection "${collection.name}" marks ${found.length} fields \`isBody\` — a file has one body, so mark one field.`
  );
  return found[0]?.name;
};
