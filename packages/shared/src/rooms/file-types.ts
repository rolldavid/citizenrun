// What a file sent in a chat may be. A page without a chat loads none of this.

/** Largest file sent in a chat, in bytes, on every platform: 25 MiB. */
export const FILE_MAX_BYTES = 25 * 1024 * 1024;

/** The content types a file may declare: PDF, plain text, CSV, Word, Excel, PowerPoint. */
export const FILE_CONTENT_TYPES = [
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
] as const;

export type FileContentType = (typeof FILE_CONTENT_TYPES)[number];

/** The ending of a file of each type. */
export const FILE_EXTENSIONS = {
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
} as const satisfies Record<FileContentType, string>;
