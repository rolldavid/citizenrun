import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  SC_SEC_WEBSITES,
  SC_SEC_WEBSITES_URL,
  officialScCountyUrl,
  parseScSecWebsitesHtml,
  readScSecWebsites,
} from './sc-sec-websites.ts';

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

describe('South Carolina SEC County Websites adapter', () => {
  it('validates and normalizes SC county root URLs while stripping vote subdomains and blocking state hosts', () => {
    expect(officialScCountyUrl('https://www.aikencountysc.gov/vote', 'Aiken County')).toBe(
      'https://www.aikencountysc.gov/',
    );
    expect(officialScCountyUrl('https://vote.charlestoncounty.org/', 'Charleston County')).toBe(
      'https://charlestoncounty.org/',
    );
    expect(
      officialScCountyUrl('https://lex-co.sc.gov/departments/elections', 'Lexington County'),
    ).toBe('https://lex-co.sc.gov/');
    expect(officialScCountyUrl('vote.cherokee@elections.sc.gov', 'Cherokee County')).toBeNull();
    expect(officialScCountyUrl('https://scvotes.gov/', 'Aiken County')).toBeNull();
  });

  it('extracts official county websites and drops addresses, phones, emails, and director names', () => {
    const html = `
      <div class="accordion">
        <div class="accordion-row">
          <a href="#abbeville" class="accordion-row-toggle">Abbeville</a>
          <div class="accordion-row-content">
            <p>100 Main St, Abbeville, SC 29620</p>
            <p>Phone: (864) 555-0100</p>
            <p><strong>Director:</strong> Alex Mercer</p>
          </div>
        </div>
        <div class="accordion-row">
          <a href="#aiken" class="accordion-row-toggle">Aiken</a>
          <div class="accordion-row-content">
            <p>200 Park Ave, Aiken, SC 29801</p>
            <p><a href="mailto:example@aikencountysc.gov">Email</a></p>
            <p><a href="https://www.aikencountysc.gov/elections">Aiken County Elections</a></p>
          </div>
        </div>
        <div class="accordion-row">
          <a href="#charleston" class="accordion-row-toggle">Charleston</a>
          <div class="accordion-row-content">
            <p><a href="https://vote.charlestoncounty.org/">Charleston Elections</a></p>
          </div>
        </div>
      </div>
    `;
    const parsed = parseScSecWebsitesHtml(
      html,
      { sourceUrl: SC_SEC_WEBSITES_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite, r.holder])).toEqual([
      ['Aiken County', 'https://www.aikencountysc.gov/', null],
      ['Charleston County', 'https://charlestoncounty.org/', null],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Mercer');
    }
  });

  it('fails closed when the directory does not contain all 46 counties', async () => {
    const html = `
      <div class="accordion-row">
        <a class="accordion-row-toggle">Aiken</a>
        <div class="accordion-row-content"><a href="https://www.aikencountysc.gov/">Site</a></div>
      </div>
    `;
    const ctx = mockContext({ [SC_SEC_WEBSITES_URL]: { status: 200, body: html } });
    expect(await readScSecWebsites(ctx)).toEqual({
      kind: 'format',
      directory: SC_SEC_WEBSITES.key,
      url: SC_SEC_WEBSITES_URL,
    });
  });
});
