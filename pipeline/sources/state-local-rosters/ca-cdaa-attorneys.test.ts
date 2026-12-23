import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_CDAA_ATTORNEYS,
  CA_CDAA_ATTORNEYS_URL,
  caCdaaAttorneyTitle,
  parseCaCdaaAttorneysHtml,
  readCaCdaaAttorneys,
} from './ca-cdaa-attorneys.ts';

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

describe('California CDAA district attorneys adapter', () => {
  it('maps county district attorney titles to the canonical CA county template title', () => {
    expect(caCdaaAttorneyTitle('Alameda County', 'District Attorney')).toBe(
      'Alameda County District Attorney',
    );
    expect(caCdaaAttorneyTitle('San Francisco County', 'District Attorney')).toBe(
      'San Francisco County District Attorney',
    );
    expect(caCdaaAttorneyTitle('Alameda County', 'Assessor')).toBeNull();
    expect(caCdaaAttorneyTitle('Oakland', 'District Attorney')).toBeNull();
  });

  it('parses county entries, skips city attorneys, and normalizes official website URLs', () => {
    const html = `
      <div>
        <p><span>Alameda County</span></p>
        <p><strong>The Honorable Jordan K. Mercer</strong> • Website: <a href="https://da.alameda.example.gov/">https://da.alameda.example.gov/</a></p>
        <p>&nbsp;</p>
        <p><span>Alameda City Attorney</span></p>
        <p><strong>Taylor Brooks</strong> • Website: <a href="https://alameda.example.gov/attorney">link</a></p>
        <p><span>City and County of San Francisco</span></p>
        <p><strong>The Honorable Casey R. Vance</strong> • Website: <a href="http://sfdistrictattorney.example.org/">site</a></p>
        <p><span>Alpine County</span></p>
        <p><strong>Vacant</strong></p>
      </div>
    `;
    const parsed = parseCaCdaaAttorneysHtml(
      html,
      { sourceUrl: CA_CDAA_ATTORNEYS_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.officePage,
        r.selection,
      ]),
    ).toEqual([
      [
        'Alameda County',
        'District Attorney',
        'Jordan K. Mercer',
        'https://da.alameda.example.gov/',
        'elected',
      ],
      [
        'San Francisco County',
        'District Attorney',
        'Casey R. Vance',
        'https://sfdistrictattorney.example.org/',
        'elected',
      ],
    ]);
    expect(parsed?.unread).toEqual(['Alpine County | Vacant']);
  });

  it('fails closed when fewer than the minimum expected counties are present', async () => {
    const html = `
      <p>Alameda County</p>
      <p><strong>The Honorable Jordan K. Mercer</strong></p>
    `;
    const ctx = mockContext({ [CA_CDAA_ATTORNEYS_URL]: { status: 200, body: html } });
    expect(await readCaCdaaAttorneys(ctx)).toEqual({
      kind: 'format',
      directory: CA_CDAA_ATTORNEYS.key,
      url: CA_CDAA_ATTORNEYS_URL,
    });
  });
});
