import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OH_CAAO_AUDITORS,
  OH_CAAO_DIRECTORY_URL,
  maxOhCaaoPage,
  ohCaaoAuditorTitle,
  parseOhCaaoAuditorsPageHtml,
  readOhCaaoAuditors,
} from './oh-caao-auditors.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Ohio CAAO county auditors adapter', () => {
  it('maps county auditor titles to the canonical Ohio county template title', () => {
    expect(ohCaaoAuditorTitle('Adams County', 'Auditor')).toBe('Adams County Auditor');
    expect(ohCaaoAuditorTitle('Van Wert County', 'Auditor')).toBe('Van Wert County Auditor');
    expect(ohCaaoAuditorTitle('Adams County', 'Treasurer')).toBeNull();
    expect(ohCaaoAuditorTitle('Columbus', 'Auditor')).toBeNull();
  });

  it('detects pagination bounds and parses cn-entry blocks without contact data', () => {
    const html = `
      <div class="cn-entry">
        <h3><a href="https://caao.org/auditors-directory/name/adams-county/"><span class="org fn">Adams County</span></a></h3>
        <div class="cn-detail">
          <span class="cn-contact-block">
            <span class="contact-label">Auditor</span>:
            <span class="contact-given-name">Jordan</span>
            <span class="contact-family-name">Mercer</span>
          </span>
          <span class="address-block">110 Main St, West Union, OH 45693 | 937-555-0100 | mercer@example.gov</span>
        </div>
      </div>
      <div class="cn-entry">
        <h3><a href="https://caao.org/auditors-directory/name/summit-county/"><span class="org fn">Summit County</span></a></h3>
        <div class="cn-detail">
          <span class="cn-contact-block">
            <span class="contact-label">Fiscal Officer</span>:
            <span class="contact-given-name">Taylor</span>
            <span class="contact-family-name">Brooks</span>
          </span>
        </div>
      </div>
      <a href="https://caao.org/auditors-directory/pg/6/">6</a>
    `;
    expect(maxOhCaaoPage(html)).toBe(6);
    const parsed = parseOhCaaoAuditorsPageHtml(html, {
      sourceUrl: OH_CAAO_DIRECTORY_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([['Adams County', 'Auditor', 'Jordan Mercer', 'elected']]);
    expect(parsed?.unread).toEqual(['Summit County | Fiscal Officer']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Main St');
    }
  });

  it('fails closed when fewer than the minimum expected counties are returned', async () => {
    const html = `
      <div class="cn-entry">
        <h3><span class="org fn">Adams County</span></h3>
        <span class="cn-contact-block">
          <span class="contact-label">Auditor</span>:
          <span class="contact-given-name">Jordan</span>
          <span class="contact-family-name">Mercer</span>
        </span>
      </div>
    `;
    const ctx = mockContext({ [OH_CAAO_DIRECTORY_URL]: { status: 200, body: html } });
    expect(await readOhCaaoAuditors(ctx)).toEqual({
      kind: 'format',
      directory: OH_CAAO_AUDITORS.key,
      url: OH_CAAO_DIRECTORY_URL,
    });
  });
});
