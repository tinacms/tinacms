import toml from '@iarna/toml';
import {
  Collection,
  CollectionTemplateable,
  TinaSchema,
  normalizePath,
} from '@tinacms/schema-tools';
import matter from 'gray-matter';
import yaml from 'js-yaml';
import * as yup from 'yup';

import path from 'path';
import { ContentFormat, ContentFrontmatterFormat } from '@tinacms/schema-tools';
import micromatch from 'micromatch';
import { assertShape, lastItem, sequential, storageKeys } from '../util';
import { replaceNameOverrides } from './alias-utils';
import { Bridge } from './bridge';

export { normalizePath };

const matterEngines = {
  toml: {
    parse: (val) => toml.parse(val),
    stringify: (val) => toml.stringify(val),
  },
  // Disable JavaScript and CoffeeScript execution to prevent code execution vulnerability (CVE)
  // gray-matter executes JS/Coffee code by default, which is a security risk
  js: {
    parse: () => {
      throw new Error(
        'JavaScript execution in frontmatter is not allowed for security reasons'
      );
    },
    stringify: () => {
      throw new Error(
        'JavaScript execution in frontmatter is not allowed for security reasons'
      );
    },
  },
  javascript: {
    parse: () => {
      throw new Error(
        'JavaScript execution in frontmatter is not allowed for security reasons'
      );
    },
    stringify: () => {
      throw new Error(
        'JavaScript execution in frontmatter is not allowed for security reasons'
      );
    },
  },
  coffee: {
    parse: () => {
      throw new Error(
        'CoffeeScript execution in frontmatter is not allowed for security reasons'
      );
    },
    stringify: () => {
      throw new Error(
        'CoffeeScript execution in frontmatter is not allowed for security reasons'
      );
    },
  },
  coffeescript: {
    parse: () => {
      throw new Error(
        'CoffeeScript execution in frontmatter is not allowed for security reasons'
      );
    },
    stringify: () => {
      throw new Error(
        'CoffeeScript execution in frontmatter is not allowed for security reasons'
      );
    },
  },
};

export const stringifyFile = (
  content: object,
  format: ContentFormat | string, // FIXME
  /** For non-polymorphic documents we don't need the template key */
  keepTemplateKey: boolean,
  markdownParseConfig?: {
    frontmatterFormat?: ContentFrontmatterFormat;
    frontmatterDelimiters?: [string, string] | string;
    yamlMaxLineWidth?: number;
  },
  partialUpdates = false
): string => {
  const { $_body, _template } = content as {
    $_body?: string;
    _template?: string;
  };
  const strippedContent = Object.fromEntries(
    Object.entries(content).filter(
      ([key]) =>
        !storageKeys.has(key) ||
        (key === '_template' && keepTemplateKey && partialUpdates)
    )
  );
  if (keepTemplateKey && !partialUpdates) strippedContent._template = _template;
  switch (format) {
    case '.markdown':
    case '.mdx':
    case '.md':
      const yamlMaxLineWidth = markdownParseConfig?.yamlMaxLineWidth ?? -1;
      const enginesWithYaml = {
        ...matterEngines,
        yaml: {
          parse: (val) => yaml.safeLoad(val) as object,
          stringify: (val) =>
            yaml.safeDump(val, { lineWidth: yamlMaxLineWidth }),
        },
      };
      const ok = matter.stringify(
        typeof $_body === 'undefined'
          ? ''
          : partialUpdates && /^\r?\n/.test($_body)
            ? $_body
            : `\n${$_body}`,
        strippedContent,
        {
          language: markdownParseConfig?.frontmatterFormat ?? 'yaml',
          engines: enginesWithYaml,
          delimiters: markdownParseConfig?.frontmatterDelimiters ?? '---',
        }
      );
      return ok;
    case '.json':
      return JSON.stringify(strippedContent, null, 2);
    case '.yaml':
    case '.yml':
      return yaml.safeDump(strippedContent, {
        lineWidth: markdownParseConfig?.yamlMaxLineWidth ?? -1,
      });
    case '.toml':
      return toml.stringify(strippedContent as any);
    default:
      throw new Error(`Must specify a valid format, got ${format}`);
  }
};

export const parseFile = <T extends object>(
  content: string,
  format: ContentFormat | string, // FIXME
  yupSchema: (args: typeof yup) => yup.ObjectSchema<any>,
  markdownParseConfig?: {
    frontmatterFormat?: ContentFrontmatterFormat;
    lineWidth?: number;
    frontmatterDelimiters?: [string, string] | string;
  }
): T => {
  try {
    switch (format) {
      case '.markdown':
      case '.mdx':
      case '.md':
        const contentJSON = matter(content || '', {
          language: markdownParseConfig?.frontmatterFormat ?? 'yaml',
          delimiters: markdownParseConfig?.frontmatterDelimiters ?? '---',
          engines: matterEngines,
        });
        const markdownData = {
          ...contentJSON.data,
          $_body: contentJSON.content,
        };
        assertShape<T>(markdownData, yupSchema);
        return markdownData;
      case '.json':
        if (!content) {
          return {} as T;
        }
        return JSON.parse(content);
      case '.toml':
        if (!content) {
          return {} as T;
        }
        return toml.parse(content) as T;
      case '.yaml':
      case '.yml':
        if (!content) {
          return {} as T;
        }
        return yaml.safeLoad(content) as T;
    }
  } catch (e) {
    // ensure that parser errors are always logged out
    console.error(e);
    throw e;
  }
  throw new Error(`Must specify a valid format, got ${format}`);
};

export const scanAllContent = async (
  tinaSchema: TinaSchema,
  bridge: Bridge,
  callback: (
    collection: Collection<true>,
    contentPaths: string[]
  ) => Promise<void>
) => {
  const warnings: string[] = [];
  // This map is used to map files to their collections
  const filesSeen = new Map<string, string[]>();
  // This is used to track which files have duplicate collections so we do not have to loop over all files at the end
  const duplicateFiles = new Set<string>();
  await sequential(tinaSchema.getCollections(), async (collection) => {
    const normalPath = normalizePath(collection.path);
    const format = collection.format || 'md';
    // Get all possible paths for this collection
    const documentPaths = await bridge.glob(normalPath, format);

    // filter paths based on match and exclude
    const matches = tinaSchema.getMatches({ collection });
    const filteredPaths =
      matches.length > 0 ? micromatch(documentPaths, matches) : documentPaths;

    filteredPaths.forEach((path) => {
      if (filesSeen.has(path)) {
        filesSeen.get(path).push(collection.name);
        duplicateFiles.add(path);
      } else {
        filesSeen.set(path, [collection.name]);
      }
    });
    duplicateFiles.forEach((path) => {
      warnings.push(
        `"${path}" Found in multiple collections: ${filesSeen
          .get(path)
          .map((collection) => `"${collection}"`)
          .join(
            ', '
          )}. This can cause unexpected behavior. We recommend updating the \`match\` property of those collections so that each file is in only one collection.\nThis will be an error in the future. See https://tina.io/docs/r/content-modelling-collections#path-matching\n`
      );
    });

    await callback(collection, filteredPaths);
  });
  return warnings;
};

export const scanContentByPaths = async (
  tinaSchema: TinaSchema,
  documentPaths: string[],
  callback: (
    collection: Collection<true> | undefined,
    documentPaths: string[]
  ) => Promise<void>
) => {
  const { pathsByCollection, nonCollectionPaths, collections } =
    await partitionPathsByCollection(tinaSchema, documentPaths);

  for (const collection of Object.keys(pathsByCollection)) {
    await callback(collections[collection], pathsByCollection[collection]);
  }
  if (nonCollectionPaths.length) {
    await callback(undefined, nonCollectionPaths);
  }
};

export const partitionPathsByCollection = async (
  tinaSchema: TinaSchema,
  documentPaths: string[]
) => {
  const pathsByCollection: Record<string, string[]> = {};
  const nonCollectionPaths: string[] = [];
  const collections: Record<string, Collection<true>> = {};
  for (const documentPath of documentPaths) {
    const collection = await tinaSchema.getCollectionByFullPath(documentPath);
    if (collection) {
      if (!pathsByCollection[collection.name]) {
        pathsByCollection[collection.name] = [];
      }
      collections[collection.name] = collection;
      pathsByCollection[collection.name].push(documentPath);
    } else {
      nonCollectionPaths.push(documentPath);
    }
  }
  return { pathsByCollection, nonCollectionPaths, collections };
};

const usesYaml = (collection: Collection<true>) =>
  collection.format === 'yaml' ||
  (['md', 'mdx'].includes(collection.format) &&
    (collection.frontmatterFormat ?? 'yaml') === 'yaml');

// JSON indexes otherwise collapse YAML timestamps and quoted ISO strings into the same value.
export function indexRecord(data: object, collection?: Collection<true>) {
  if (!collection || !usesYaml(collection)) return data;
  const fields =
    collection.fields ??
    collection.templates?.find((t) => t.name === Reflect.get(data, '_template'))
      ?.fields;
  if (!fields?.some((f) => f.partialUpdates)) return data;
  const paths: string[][] = [];
  function visit(value: unknown, path: string[]) {
    if (value instanceof Date) paths.push(path);
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value))
        visit(child, [...path, key]);
    }
  }
  visit(data, []);
  return paths.length || Object.hasOwn(data, '$_yamlDates')
    ? {
        ...data,
        $_yamlDates: { paths, original: Reflect.get(data, '$_yamlDates') },
      }
    : data;
}

/** TODO help needed with name of this function **/
export const transformDocument = <T extends object>(
  filepath: string,
  contentObject: any,
  tinaSchema: TinaSchema
): T => {
  const extension = path.extname(filepath);
  const templateName =
    hasOwnProperty(contentObject, '_template') &&
    typeof contentObject._template === 'string'
      ? contentObject._template
      : undefined;

  const { collection, template } = hasOwnProperty(contentObject, '__collection')
    ? {
        collection: tinaSchema.getCollection(
          contentObject['__collection'] as string
        ),
        template: undefined,
      } // folders have no templates
    : tinaSchema.getCollectionAndTemplateByFullPath(filepath, templateName);

  const field = template?.fields.find((field) => {
    if (field.type === 'string' || field.type === 'rich-text') {
      if (field.isBody) {
        return true;
      }
    }
    return false;
  });

  let data = contentObject;
  if (
    usesYaml(collection) &&
    template?.fields.some((f) => f.partialUpdates) &&
    Array.isArray(contentObject.$_yamlDates?.paths)
  ) {
    data = structuredClone(contentObject);
    const { paths, original } = data.$_yamlDates;
    if (original === undefined) delete data.$_yamlDates;
    else data.$_yamlDates = original;
    for (const path of paths) {
      if (!Array.isArray(path)) continue;
      let parent = data;
      for (const key of path) {
        if (
          !parent ||
          typeof parent !== 'object' ||
          !Object.hasOwn(parent, key)
        )
          break;
        if (typeof parent[key] === 'string') {
          parent[key] = new Date(parent[key]);
          break;
        }
        parent = parent[key];
      }
    }
  }
  if ((extension === '.md' || extension === '.mdx') && field) {
    if (hasOwnProperty(contentObject, '$_body')) {
      const { $_body, ...rest } = data;
      data = rest;
      data[field.name] = $_body as object;
    }
  }
  return {
    ...data,
    _collection: collection.name,
    _keepTemplateKey: !!collection.templates,
    _template: template?.namespace ? lastItem(template?.namespace) : undefined,
    _relativePath: filepath
      .replace(collection.path, '')
      .replace(/^\/|\/$/g, ''),
    _id: filepath,
  } as T;
};

export function hasOwnProperty<X extends {}, Y extends PropertyKey>(
  obj: X,
  prop: Y
): obj is X & Record<Y, unknown> {
  return obj.hasOwnProperty(prop);
}

export const getTemplateForFile = (
  templateInfo: CollectionTemplateable,
  data: { [key: string]: unknown }
) => {
  if (templateInfo?.type === 'object') {
    return templateInfo.template;
  }
  if (templateInfo?.type === 'union') {
    if (hasOwnProperty(data, '_template')) {
      const template = templateInfo.templates.find(
        (t) => lastItem(t.namespace) === data._template
      );
      if (!template) {
        throw new Error(
          `Unable to find template "${
            data._template
          }". Possible templates are: ${templateInfo.templates
            .map((template) => `"${template.name}"`)
            .join(', ')}.`
        );
      }
      return template;
    } else {
      return undefined;
    }
  }
  throw new Error(`Unable to determine template`);
};

/** TODO help needed with name of this function **/
export const loadAndParseWithAliases = async (
  bridge: Bridge,
  filepath: string,
  collection?: Collection<true>,
  templateInfo?: CollectionTemplateable
) => {
  if (filepath.endsWith('.gitkeep')) {
    return { _is_tina_folder_placeholder: true };
  }

  const dataString = await bridge.get(normalizePath(filepath));
  const data = parseFile(
    dataString,
    path.extname(filepath),
    (yup) => yup.object({}),
    {
      frontmatterDelimiters: collection?.frontmatterDelimiters,
      frontmatterFormat: collection?.frontmatterFormat,
    }
  );
  const template = getTemplateForFile(templateInfo, data as any);
  if (!template) {
    console.warn(
      `Document: ${filepath} has an ambiguous template, skipping from indexing. See https://tina.io/docs/r/ambiguous-template for more info.`
    );
    return;
  }
  return templateInfo ? replaceNameOverrides(template, data) : data;
};
