import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OH_OCCA_CLERKS,
  OH_OCCA_INDEX_URL,
  ohOccaClerkTitle,
  parseOhOccaCountyPageHtml,
  parseOhOccaIndexHtml,
  readOhOccaClerks,
} from './oh-occa-clerks.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html; charset=utf-8',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Ohio OCCA clerks adapter', () => {
  it('maps canonical Ohio Clerk of the Court of Common Pleas titles and excludes Cuyahoga', () => {
    expect(ohOccaClerkTitle('Adams County', 'Clerk of the Court of Common Pleas')).toBe(
      'Adams County Clerk of the Court of Common Pleas',
    );
    expect(ohOccaClerkTitle('Cuyahoga County', 'Clerk of the Court of Common Pleas')).toBeNull();
    expect(ohOccaClerkTitle('Adams County', 'Sheriff')).toBeNull();
  });

  it('extracts county links from index JSON-LD and parses clerk detail pages without PII', () => {
    const indexHtml = `
      <script type="application/ld+json">
      {"@type":"ItemList","itemListElement":[
        {"@type":"ListItem","name":"Adams County Clerk of Courts","url":"https://www.occaohio.com/adams-county-ohio.html"},
        {"@type":"ListItem","name":"Cuyahoga County Clerk of Courts","url":"https://www.occaohio.com/cuyahoga-county-ohio.html"}
      ]}
      </script>
    `;
    const targets = parseOhOccaIndexHtml(indexHtml);
    expect(targets).toEqual([
      { county: 'Adams County', url: 'https://www.occaohio.com/adams-county-ohio.html' },
      { county: 'Cuyahoga County', url: 'https://www.occaohio.com/cuyahoga-county-ohio.html' },
    ]);

    const detailHtml = `
      <main>
        <h1>Adams County Ohio Clerk of Courts</h1>
        <p>Alex Mercer</p>
        <p>Office 100 West Main Street, Room 207</p>
        <p>Phone 555-555-0100</p>
        <a href="mailto:clerk@example.org">clerk@example.org</a>
        <a href="https://adamscountycourts.example.gov">Adams County Clerk website</a>
        <a href="/ohio-county-clerks.html">Back to all county clerks</a>
      </main>
    `;
    const parsed = parseOhOccaCountyPageHtml(detailHtml, 'Adams County', {
      sourceUrl: 'https://www.occaohio.com/adams-county-ohio.html',
      readOn: '2026-12-23',
    });
    expect(parsed.unread).toBeNull();
    expect(parsed.row?.unit.name).toBe('Adams County');
    expect(parsed.row?.holder?.full).toBe('Alex Mercer');
    expect(parsed.row?.officePage).toBe('https://adamscountycourts.example.gov');
  });

  it('reports refused on 403 index response', async () => {
    const refusedCtx = mockContext({ [OH_OCCA_INDEX_URL]: { status: 403, body: '' } });
    expect(await readOhOccaClerks(refusedCtx)).toEqual({
      kind: 'refused',
      directory: OH_OCCA_CLERKS.key,
      url: OH_OCCA_INDEX_URL,
      status: 403,
    });
  });
});
