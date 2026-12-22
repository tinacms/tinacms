/**



*/

/**
 * @group _MiscellaneousElement
 */
export type RootElement = {
  type: 'root';
  children: BlockElement[];
};

/**
 * @group BlockElement
 */
export type BlockquoteElement = {
  type: 'blockquote';
  children: InlineElement[];
};

export type CodeLineElement = {
  type: 'code_line';
  children: { text: string }[];
};

export type CodeBlockElement = {
  type: 'code_block';
  lang?: string;
  meta?: string;
  value?: string; // this is needed for mdast, it is not used by Plate as the 'value' (platev48) now stores this in the children as CodeLineElements
  children: CodeLineElement[];
};

/**
 * @group BlockElement
 */
export type HeadingElement = {
  type: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
  children: InlineElement[];
};

/**
 * @group BlockElement
 */
export type HrElement = {
  type: 'hr';
  children: [EmptyTextElement];
};
/**
 * @group BlockElement
 */
export type HTMLElement = {
  type: 'html';
  value: string;
  children: [EmptyTextElement];
};
/**
 * @group InlineElement
 */
export type HTMLInlineElement = {
  type: 'html_inline';
  value: string;
  children: [EmptyTextElement];
};
/**
 * @group BlockElement
 */
export type InvalidMarkdownElement = {
  type: 'invalid_markdown';
  editableSource?: true;
  value: string;
  message: string;
  position?: Position;
  children: [EmptyTextElement];
};
/**
 * @group ListElements
 */
export type List = OrderedListElement | UnorderedListElement;
/**
 * @group ListElements
 */
export type ListItemContentElement = {
  type: 'lic';
  children: LicElement[];
};
/**
 * @group ListElements
 */
export type ListItemChildrenElement =
  | ListItemContentElement
  | UnorderedListElement
  | OrderedListElement;

/**
 * @group BlockElement
 */
export type ListItemElement = {
  type: 'li';
  /** Set only on GFM task list items. `false` is an unticked checkbox. */
  checked?: boolean;
  children: ListItemChildrenElement[];
};
/**
 * @group BlockElement
 */
export type UnorderedListElement = {
  type: 'ul';
  children: ListItemElement[];
};
/**
 * @group BlockElement
 */
export type MdxBlockElement = {
  type: 'mdxJsxFlowElement';
  name: string | null;
  props: Record<string, unknown>;
  children: [EmptyTextElement];
};
/**
 * @group BlockElement
 */
export type OrderedListElement = {
  type: 'ol';
  children: ListItemElement[];
};
/**
 * @group BlockElement
 */
export type ParagraphElement = {
  type: 'p';
  children: InlineElement[];
};
/**
 * @group BlockElement
 */
export type TableCellElement = {
  type: 'td';
  children: ParagraphElement[];
};
/**
 * @group BlockElement
 */
export type TableRowElement = {
  type: 'tr';
  children: TableCellElement[];
};
/**
 * @group BlockElement
 */
export type TableElement = {
  type: 'table';
  children: TableRowElement[];
  props: Record<string, unknown>;
};

/**
 * @group BlockElement
 */
export type BlockElement =
  | BlockquoteElement
  | CodeBlockElement
  | HeadingElement
  | HrElement
  | HTMLElement
  | ImageElement
  | InvalidMarkdownElement
  | ListItemElement
  | MdxBlockElement
  | ParagraphElement
  | OrderedListElement
  | UnorderedListElement
  | TableCellElement
  | TableRowElement
  | TableElement;

/**
 * @group InlineElement
 */
export type MdxInlineElement = {
  richTextIndent?: Record<string, string>;
  type: 'mdxJsxTextElement';
  name: string | null;
  props: Record<string, unknown>;
  children: [EmptyTextElement];
};

/**
 * @remarks
 * Used specifically to denote no children, used by
 * the frontend rich-text editor for void nodes
 *
 * @group MiscellaneousElement
 */
export type EmptyTextElement = { type: 'text'; text: '' };
/**
 * @group InlineElement
 */
export type TextElement = {
  type: 'text';
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strikethrough?: boolean;
  highlight?: boolean;
  highlightColor?: string;
  /** CSS colour for the text itself, eg. `#CC4141` */
  textColor?: string;
};
/**
 * @remarks
 * It may be beneficial to treat this as a block element
 *
 * @group InlineElement
 */
export type ImageElement = {
  type: 'img';
  url: string;
  alt?: string;
  caption?: string | null;
  children: [EmptyTextElement];
};
/**
 * @group InlineElement
 */
export type LinkElement = {
  type: 'a';
  url: string;
  title?: string | null;
  children: InlineElement[];
};
/**
 * @group InlineElement
 */
export type BreakElement = {
  type: 'break';
  children: [EmptyTextElement];
};

/**
 * @group ListElements
 */
export type LicElement = InlineElement;

/**
 * @group InlineElement
 */
export type InlineElement =
  | TextElement
  | MdxInlineElement
  | BreakElement
  | LinkElement
  | ImageElement
  | HTMLInlineElement;

/**
 * @remarks
 * Positional information for error reporting
 *
 * @group _MiscellaneousElement
 */
export type Position = {
  start: PositionItem;
  end: PositionItem;
};

/**
 * @remarks
 * Positional information for error reporting
 *
 * @group _MiscellaneousElement
 */
export type PositionItem = {
  line?: number | null;
  column?: number | null;
  offset?: number | null;
  _index?: number | null;
  _bufferIndex?: number | null;
};
