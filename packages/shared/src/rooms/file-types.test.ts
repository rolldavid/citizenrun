import { describe, expect, it } from 'vitest';
import { UPLOAD_EXTENSIONS } from '../constants/uploads.ts';
import { FILE_CONTENT_TYPES, FILE_EXTENSIONS, FILE_MAX_BYTES } from './file-types.ts';

describe('the types of files', () => {
  it('each have an ending of their own, which no picture has', () => {
    expect(Object.keys(FILE_EXTENSIONS)).toEqual([...FILE_CONTENT_TYPES]);
    const endings = [...Object.values(FILE_EXTENSIONS), ...Object.values(UPLOAD_EXTENSIONS)];
    expect(new Set(endings).size).toBe(12);
    expect(endings.slice(0, 6)).toEqual(['pdf', 'txt', 'csv', 'docx', 'xlsx', 'pptx']);
  });

  it('go up to 25 binary megabytes', () => {
    expect(FILE_MAX_BYTES).toBe(26_214_400);
  });
});
