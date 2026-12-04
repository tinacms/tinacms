import type {
  ContentSaveInput,
  ContentSaveResult,
  DocumentConnection,
  DocumentEntry,
  ListQuery,
} from '../../core/content/contract';

export interface ContentGetInput {
  collection: string;
  path: string;
  branch?: string;
}

export interface ContentListInput {
  collection: string;
  query?: ListQuery;
  branch?: string;
}

// The content ops the MCP tools call through the route caller. A type test
// holds the `tinaCloud()` server segment to these shapes.
export interface McpContentOps {
  content: {
    get: (input: ContentGetInput) => Promise<DocumentEntry | null>;
    list: (input: ContentListInput) => Promise<DocumentConnection>;
    update: (input: ContentSaveInput) => Promise<ContentSaveResult>;
    create: (input: ContentSaveInput) => Promise<ContentSaveResult>;
  };
}
