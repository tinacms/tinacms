import type { RichTextField } from '@tinacms/schema-tools';
import { ContainerDirective } from 'mdast-util-directive';
import { LeafDirective } from 'mdast-util-directive/lib';
/**



*/
import type { MdxJsxFlowElement, MdxJsxTextElement } from 'mdast-util-mdx-jsx';
import { source } from 'unist-util-source';
import { visit } from 'unist-util-visit';
import { toTinaMarkdown } from '../stringify';
import { extractAttributes } from './acorn';
import type * as Plate from './plate';
import { RichTextParseError, remarkToSlate } from './remarkToPlate';
import { UnsupportedEmbedError } from './unsupported-embed';

export function mdxJsxElement(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  node: MdxJsxTextElement,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  field: RichTextField,
  imageCallback: (url: string) => string
): Plate.MdxInlineElement;
export function mdxJsxElement(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  node: MdxJsxFlowElement,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  field: RichTextField,
  imageCallback: (url: string) => string
): Plate.MdxBlockElement;
export function mdxJsxElement(
  node: MdxJsxTextElement | MdxJsxFlowElement,
  field: RichTextField,
  imageCallback: (url: string) => string
):
  | Plate.MdxInlineElement
  | Plate.MdxBlockElement
  | Plate.HTMLInlineElement
  | Plate.HTMLElement {
  try {
    const template = field.templates?.find((template) => {
      const templateName =
        typeof template === 'string' ? template : template.name;
      return templateName === node.name;
    });
    if (typeof template === 'string') {
      throw new Error('Global templates not yet supported');
    }
    if (!template) {
      // Shortcodes have already become JSX. Treating their parent as HTML
      // would save those generated tags instead of the original shortcodes.
      const shortcodes = field.templates?.filter((item) => item.match);
      if (shortcodes?.length) {
        const checkShortcode = (
          child: MdxJsxTextElement | MdxJsxFlowElement
        ) => {
          if (shortcodes.some((item) => item.name === child.name)) {
            throw new UnsupportedEmbedError(
              `Cannot preserve the ${child.name} shortcode inside ${node.name}.`
            );
          }
        };
        visit(node, 'mdxJsxFlowElement', checkShortcode);
        visit(node, 'mdxJsxTextElement', checkShortcode);
      }
      const string = toTinaMarkdown({ type: 'root', children: [node] }, field);
      return {
        type: node.type === 'mdxJsxFlowElement' ? 'html' : 'html_inline',
        value: string.trim(),
        children: [{ type: 'text', text: '' }],
      };
    }

    // FIXME: these should be passed through to the field resolver in @tinacms/graphql (via dependency injection)
    const { props, richTextIndent } = extractAttributes(
      node,
      template.fields,
      imageCallback
    );
    const childField = template.fields.find(
      (field) => field.name === 'children'
    );
    if (childField?.type === 'rich-text') {
      if (node.type === 'mdxJsxTextElement') {
        // @ts-ignore FIXME: frontend rich-text needs top-level elements to be wrapped in `paragraph`
        node.children = [{ type: 'paragraph', children: node.children }];
      }
      props.children = remarkToSlate(node, childField, imageCallback);
    } else if (node.children.length) {
      throw new UnsupportedEmbedError(
        `Cannot edit the content inside ${template.name} without a rich-text children field.`
      );
    }
    return {
      type: node.type,
      name: node.name,
      children: [{ type: 'text', text: '' }],
      props,
      ...(Object.keys(richTextIndent).length ? { richTextIndent } : {}),
    };
  } catch (e) {
    if (e instanceof UnsupportedEmbedError) throw e;
    if (e instanceof Error) {
      throw new RichTextParseError(e.message, node.position);
    }
    throw e;
  }
}

export const directiveElement = (
  node: ContainerDirective | LeafDirective,
  field: RichTextField,
  imageCallback: (url: string) => string,
  raw?: string
): Plate.BlockElement | Plate.ParagraphElement => {
  let template;
  template = field.templates?.find((template) => {
    const templateName =
      typeof template === 'string' ? template : template.name;
    return templateName === node.name;
  });
  if (typeof template === 'string') {
    throw new Error('Global templates not yet supported');
  }
  if (!template) {
    template = field.templates?.find((template) => {
      const templateName = template?.match?.name;
      return templateName === node.name;
    });
  }
  if (!template) {
    return {
      type: 'p',
      children: [{ type: 'text', text: source(node, raw || '') || '' }],
    };
  }
  if (typeof template === 'string') {
    throw new Error(`Global templates not supported`);
  }
  const props = (node.attributes || {}) as typeof node.attributes & {
    children: Plate.RootElement | undefined;
  };
  const childField = template.fields.find((field) => field.name === 'children');
  if (childField) {
    if (childField.type === 'rich-text') {
      if (node.type === 'containerDirective') {
        props.children = remarkToSlate(node, childField, imageCallback, raw);
      }
    }
  }
  return {
    type: 'mdxJsxFlowElement',
    name: template.name,
    props: props,
    children: [{ type: 'text', text: '' }],
  };
};
