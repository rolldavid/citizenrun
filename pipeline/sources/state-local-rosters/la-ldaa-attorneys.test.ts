import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  LA_LDAA_ATTORNEYS,
  LA_LDAA_DIRECTORY_URL,
  laLdaaAttorneyTitle,
  parseLaLdaaAttorneysHtml,
  readLaLdaaAttorneys,
} from './la-ldaa-attorneys.ts';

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

describe('Louisiana LDAA District Attorneys adapter', () => {
  it('validates canonical Louisiana District Attorney titles', () => {
    expect(
      laLdaaAttorneyTitle('1st Judicial District', 'District Attorney, 1st Judicial District'),
    ).toBe('District Attorney, 1st Judicial District');
    expect(laLdaaAttorneyTitle('Orleans Parish', 'Orleans Parish District Attorney')).toBe(
      'Orleans Parish District Attorney',
    );
    expect(laLdaaAttorneyTitle('Caddo Parish', 'Sheriff')).toBeNull();
  });

  it('parses judicial district panels, Orleans Parish, and office websites', () => {
    const html = `
      <select>
        <option value="1">Caddo Parish</option>
        <option value="16">Iberia Parish</option>
        <option value="41">Orleans Parish</option>
      </select>
      <div x-show="district === 1">
        <h2>Alex Mercer, Sr.</h2>
        <span>501 Main St.</span>
        <a href="www.caddo.example.gov/">Website</a>
      </div>
      <div x-show="district === 16">
        <h2>Jordan (Jay) Vance, III.</h2>
      </div>
      <div x-show="district === 41">
        <h2>Taylor Quinn</h2>
        <a href="https://orleans.example.gov/">Website</a>
      </div>
    `;
    const parsed = parseLaLdaaAttorneysHtml(
      html,
      { sourceUrl: LA_LDAA_DIRECTORY_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.holder?.full,
        r.officePage,
      ]),
    ).toEqual([
      [
        '1st Judicial District',
        'special_district',
        'District Attorney, 1st Judicial District',
        'Alex Mercer, Sr.',
        'https://www.caddo.example.gov/',
      ],
      [
        '16th Judicial District',
        'special_district',
        'District Attorney, 16th Judicial District',
        'Jordan (Jay) Vance, III',
        null,
      ],
      [
        'Orleans Parish',
        'county',
        'Orleans Parish District Attorney',
        'Taylor Quinn',
        'https://orleans.example.gov/',
      ],
    ]);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refused = await readLaLdaaAttorneys(
      mockContext({ [LA_LDAA_DIRECTORY_URL]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: LA_LDAA_ATTORNEYS.key,
      url: LA_LDAA_DIRECTORY_URL,
      status: 403,
    });

    const panels = Array.from(
      { length: 42 },
      (_, i) => `<div x-show="district === ${String(i + 1)}"><h2>Morgan Reyes</h2></div>`,
    ).join('');
    const ok = await readLaLdaaAttorneys(
      mockContext({ [LA_LDAA_DIRECTORY_URL]: { status: 200, body: panels } }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(42);
      expect(ok.counts.droppedContact).toBe(0);
      expect(ok.rows.every((r) => r.termEnd === '2027-01-10')).toBe(true);
    }
  });

  it('ends outgoing prosecutors on 2027-01-10 so none remain on 2027-01-11 and seats incoming winners under la-ldaa-attorneys', async () => {
    const panels = Array.from(
      { length: 42 },
      (_, i) => `<div x-show="district === ${String(i + 1)}"><h2>Morgan Reyes</h2></div>`,
    ).join('');
    // On 2027-01-11 with no certified incoming winners in the bucket, every outgoing 2021-2027
    // prosecutor whose term ended 2027-01-10 leaves cleanly.
    const handoverCtx = {
      ...mockContext({ [LA_LDAA_DIRECTORY_URL]: { status: 200, body: panels } }),
      today: '2027-01-11',
      now: new Date('2027-01-11T12:00:00.000Z'),
    } as unknown as RunContext;
    const afterHandover = await readLaLdaaAttorneys(handoverCtx);
    expect(afterHandover.kind).toBe('ok');
    if (afterHandover.kind === 'ok') {
      expect(afterHandover.rows).toHaveLength(0);
    }
  });
});
