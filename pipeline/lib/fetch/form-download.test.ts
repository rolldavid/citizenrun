import { describe, it, expect } from 'vitest';
import { inlineFormHeaders, hasPdfMime } from './form-download.ts';
describe('viewing a blank PDF in Chrome', () => {
  const pdf = { name: 'content-TYPE', value: 'application/pdf; charset=binary' };
  const etag = { name: 'ETag', value: 'v2' };
  it('checks the original PDF MIME for inline and attachment responses', () => {
    expect(hasPdfMime([pdf, { name: 'Content-Disposition', value: 'attachment' }])).toBe(true);
    expect(hasPdfMime([pdf, pdf])).toBe(false);
    expect(hasPdfMime(undefined)).toBe(false);
    expect(hasPdfMime([{ name: 'Content-Type', value: 'application/pdfx' }])).toBe(false);
  });
  it('uses the original response as a download while preserving the content headers', () => {
    for (const disposition of [
      [],
      [{ name: 'Content-Disposition', value: 'Inline; filename=blank.pdf' }],
    ]) {
      expect(inlineFormHeaders(200, [pdf, etag, ...disposition])).toEqual([
        pdf,
        etag,
        { name: 'Content-Disposition', value: 'attachment' },
      ]);
    }
  });
  it('never intercepts redirects, errors, existing downloads, conflicting types or a viewer', () => {
    for (const status of [undefined, 206, 302, 403, 429, 503])
      expect(inlineFormHeaders(status, [pdf])).toBeNull();
    for (const headers of [
      undefined,
      [],
      [pdf, pdf],
      [{ name: 'content-type', value: 'application/pdfx' }],
      [{ name: 'content-type', value: 'text/html' }],
      [pdf, { name: 'Content-Disposition', value: 'attachment' }],
    ])
      expect(inlineFormHeaders(200, headers)).toBeNull();
  });
});
