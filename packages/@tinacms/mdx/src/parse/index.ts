/**



*/

import type { RichTextField } from '@tinacms/schema-tools';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { remark } from 'remark';
import remarkGfm from 'remark-gfm';
import remarkMdx, { type Root } from 'remark-mdx';
import { tinaDirective } from '../extensions/tina-shortcodes/extension';
import { directiveFromMarkdown } from '../extensions/tina-shortcodes/from-markdown';
import { parseMDX as parseMDXNext } from '../next';
import type { Pattern } from '../stringify';
import { parseShortcode } from './parseShortcode';
import type * as Plate from './plate';
import {
  RichTextParseError,
  remarkToSlate,
  sanitizeUrl,
} from './remarkToPlate';
import { UnsupportedEmbedError } from './unsupported-embed';
/**
 * ### Convert the MDXAST into an API-friendly format
 *
 * When we parse with Remark + MDX we get an AST which has a ton of JS capabilities, meaning
 * we could pass this back into a JS runtime and evaluate it. Ex.
 *
 * ```mdx
 * ## Hello world! The time and date is: {(new Date().toLocaleString())}
 * ```
 *
 * However, as an intentional constraint we don't want this information as part of our API, as
 * we don't intend to support the true JS runtime properties of MDX. Rather, we're using MDX for
 * it's expressive syntax and it's advanced tooling with how it parses JSX inside Markdown.
 *
 * Parsing here does 2 things:
 *
 * #### Remove non-literal uses of JSX
 * Things like <MyComponent myProp={() => alert("HI")} /> are not supported and will be ignored
 *
 * #### Convert remark nodes to slate-compatible nodes
 *
 * A remark node might look like this:
 * ```js
 * {
 *   type: "heading",
 *   depth: 1
 *   children: [{type: 'text', value: 'Hello'}]
 * }
 * ```
 * A slate-compatible node would be:
 * ```js
 * {
 *   type: "heading_one",
 *   children: [{type: 'text', text: 'Hello'}]
 * }
 * ```
 * It's not a huge difference, but in general slate does better with less layers of indirection.
 *
 * While it may be desirable to ultimately serve a remark AST shape as part of the API response,
 * it's currently much easier to only support the shape that works with Slate. This is ok for now for 2
 * reasons.
 *
 * 1. Us providing the `TinaMarkdown` component on the frontend abstracts away an work the developer
 * would need to do, so it doesn't really matter what shape the response is as long as the external API
 * doesn't change
 *
 * 2. We don't need to do any client-side parsing. Since TinaMarkdown and the slate editor work with the same
 * format we can just allow Tina to do it's thing and update the form value with no additional work.
 */
export const markdownToAst = (value: string, field: RichTextField) => {
  const patterns: Pattern[] = [];
  field.templates?.forEach((template) => {
    if (typeof template === 'string') {
      return;
    }
    if (template && template.match) {
      patterns.push({
        ...template.match,
        name: template.match?.name || template.name,
        templateName: template.name,
        type: template.fields.find((f) => f.name === 'children')
          ? 'block'
          : 'leaf',
      });
    }
  });
  return fromMarkdown(value, {
    extensions: [gfm(), tinaDirective(patterns)],
    mdastExtensions: [gfmFromMarkdown(), directiveFromMarkdown],
  });
};

export const mdxToAst = (value: string) => {
  return remark().use(remarkMdx).use(remarkGfm).parse(value);
};
export const MDX_PARSE_ERROR_MSG =
  'TinaCMS supports a stricter version of markdown and a subset of MDX. https://tina.io/docs/r/what-is-markdown';
export const MDX_PARSE_ERROR_MSG_HTML =
  'TinaCMS supports a stricter version of markdown and a subset of MDX. <a href="https://tina.io/docs/r/what-is-markdown" target="_blank" rel="noopener noreferrer">Learn More</a>';

/** Returns true for Slate-like element nodes. */
const isSlateNode = (value: unknown): value is Record<string, unknown> =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  typeof (value as Record<string, unknown>).type === 'string';

/** Returns true for traversable Slate-like content. */
const isSlateContent = (value: unknown): boolean =>
  isSlateNode(value) ||
  (Array.isArray(value) && value.length > 0 && value.every(isSlateNode));

/**
 * Recursively sanitizes URLs on Slate link and image nodes.
 *
 * Also traverses Slate-shaped `props.children`; arbitrary props are left
 * untouched.
 */
const sanitizeSlateTree = <T>(node: T): T => {
  if (Array.isArray(node)) {
    return node.map((child) => sanitizeSlateTree(child)) as unknown as T;
  }
  if (!node || typeof node !== 'object') {
    return node;
  }
  const next: Record<string, unknown> = {
    ...(node as Record<string, unknown>),
  };
  if (
    (next.type === 'a' || next.type === 'img') &&
    typeof next.url === 'string'
  ) {
    next.url = sanitizeUrl(next.url);
  }
  if (Array.isArray(next.children)) {
    next.children = next.children.map((child) => sanitizeSlateTree(child));
  }
  if (
    next.props &&
    typeof next.props === 'object' &&
    !Array.isArray(next.props)
  ) {
    const props = next.props as Record<string, unknown>;
    if (isSlateContent(props.children)) {
      next.props = { ...props, children: sanitizeSlateTree(props.children) };
    }
  }
  return next as unknown as T;
};

/**
 * A CRLF pair survives micromark into the value of a text node. Normalize the
 * source so no carriage return reaches the editor.
 */
const toLineFeeds = (value: string): string => value.replace(/\r\n/g, '\n');

export const parseMDX = (
  value: string,
  field: RichTextField,
  imageCallback: (s: string) => string
): Plate.RootElement => {
  if (!value) {
    return { type: 'root', children: [] };
  }
  let tree: Root | null;
  let preprocessedString = value;
  try {
    switch (field.parser?.type) {
      case 'markdown':
        return parseMDXNext(toLineFeeds(value), field, imageCallback);
      case 'slatejson':
        // Assuming `value` is a JSON object
        return sanitizeSlateTree(
          value as unknown as Plate.RootElement
        ) as Plate.RootElement;
    }
    const source = toLineFeeds(value);
    preprocessedString = source;
    const templatesWithMatchers = field.templates?.filter(
      (template) => template.match
    );
    templatesWithMatchers?.forEach((template) => {
      if (typeof template === 'string') {
        throw new Error('Global templates are not supported');
      }
      if (template.match) {
        if (preprocessedString) {
          preprocessedString = parseShortcode(preprocessedString, template);
        }
      }
    });
    tree = mdxToAst(preprocessedString);
    if (tree) {
      return remarkToSlate(tree, field, imageCallback, source);
    } else {
      return { type: 'root', children: [] };
    }
  } catch (e: any) {
    if (e instanceof RichTextParseError || e instanceof UnsupportedEmbedError) {
      return invalidMarkdown(e, value);
    }
    const offset = e.position?.start?.offset;
    if (typeof offset === 'number' && e.ruleId === 'acorn') {
      const message = nestedShortcodeError(preprocessedString, offset, field);
      if (message)
        return invalidMarkdown(new UnsupportedEmbedError(message), value);
    }
    return invalidMarkdown(new RichTextParseError(e.message), value);
  }
};

// MDX sees a shortcode declared only on a nested field as a JS expression.
function nestedShortcodeError(
  source: string,
  offset: number,
  field: RichTextField
) {
  for (const embed of field.templates ?? []) {
    for (const child of embed.fields ?? []) {
      if (child.type !== 'rich-text') continue;
      for (const template of child.templates ?? []) {
        if (!template.match) continue;
        const { start, name = template.name } = template.match;
        const index = source.lastIndexOf(start, offset);
        if (index < 0 || index + start.length < offset) continue;
        const shortcode = source.slice(index + start.length).trimStart();
        if (shortcode.split(/\s/, 1)[0] === name) {
          return `Cannot read the ${name} shortcode declared inside ${embed.name}.`;
        }
      }
    }
  }
}

export const invalidMarkdown = (
  e: RichTextParseError | UnsupportedEmbedError,
  value: string
): Plate.RootElement => {
  const extra: Record<string, unknown> = {};
  if (e instanceof UnsupportedEmbedError) {
    extra.editableSource = true;
  } else if (e.position && Object.keys(e.position).length) {
    extra['position'] = e.position;
  }
  return {
    type: 'root',
    children: [
      {
        type: 'invalid_markdown',
        value,
        message: e.message || `Error parsing markdown ${MDX_PARSE_ERROR_MSG}`,
        children: [{ type: 'text', text: '' }],
        ...extra,
      },
    ],
  };
};

export const replaceAll = (string: string, target: string, value: string) => {
  const regex = new RegExp(target, 'g');
  return string.valueOf().replace(regex, value);
};
