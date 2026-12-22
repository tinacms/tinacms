/** The form head's tools. Each only holds its place until it is designed. */
export const DOCUMENT_TOOLS = {
  history: {
    label: 'History',
    icon: 'history',
    text: 'History has its place reserved here. It’s designed in its own PBI.',
  },
  references: {
    label: 'References',
    icon: 'link',
    text: 'References has its place reserved here. It’s designed in its own PBI.',
  },
  translations: {
    label: 'Translations',
    icon: 'languages',
    text: 'Panel added by the Translations plugin. Its contents are out of scope for this prototype.',
  },
} as const;

export type DocumentTool = keyof typeof DOCUMENT_TOOLS;
