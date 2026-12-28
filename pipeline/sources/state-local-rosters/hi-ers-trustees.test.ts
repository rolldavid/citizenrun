import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { BodyOffice } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  HI_ERS_OFFICE_TITLE,
  HI_ERS_TRUSTEES_URL,
  parseHiErsTrusteesHtml,
  readHiErsTrustees,
} from './hi-ers-trustees.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-27',
    now: new Date('2026-12-27T12:00:00.000Z'),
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

const ERS_HTML = `
  <table>
    <thead><tr><th>Board Member Elected</th><th>Date Term Began</th><th>Date Term Ends</th></tr></thead>
    <tbody>
      <tr><td>Dr. Catherine Fixture</td><td>January 2, 2022</td><td>January 1, 2028</td></tr>
      <tr><td>Mr. Emmit Fixture</td><td>January 2, 2026</td><td>&nbsp;January 1, 2032</td></tr>
      <tr><td>Dr. Genevieve Gines Fixture</td><td>January 2, 2024</td><td>&nbsp;January 1, 2030</td></tr>
      <tr><td>Dr. Amanda Fixture</td><td>June 23, 2026*</td><td>January 1, 2032</td></tr>
    </tbody>
  </table>
  <table>
    <thead><tr><th>Appointed Board Member</th><th>Date Term Began</th><th>Date Term Ends</th></tr></thead>
    <tbody>
      <tr><td>Mr. Vincent Appointed (Chair)</td><td>May 9, 2024</td><td>June 30, 2030</td></tr>
    </tbody>
  </table>
  <table>
    <thead><tr><th>Ex Officio Board Member</th><th>Date Term Began</th><th>Date Term Ends</th></tr></thead>
    <tbody><tr><td>Vacant</td><td></td><td></td></tr></tbody>
  </table>
`;

describe('Hawaii ERS member-elected Board of Trustees adapter', () => {
  it('parses only the 4 elected member trustees, strips honorifics and footnotes, and skips appointed rows', () => {
    const parsed = parseHiErsTrusteesHtml(ERS_HTML, {
      sourceUrl: HI_ERS_TRUSTEES_URL,
      readOn: '2026-12-27',
    });
    expect(parsed?.rows).toHaveLength(4);
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.termStart, r.termEnd])).toEqual([
      ['Amanda Fixture', '2026-06-23', '2032-01-01'],
      ['Catherine Fixture', '2022-01-02', '2028-01-01'],
      ['Emmit Fixture', '2026-01-02', '2032-01-01'],
      ['Genevieve Gines Fixture', '2024-01-02', '2030-01-01'],
    ]);
    expect(parsed?.rows.some((r) => r.holder?.full.includes('Appointed'))).toBe(false);
  });

  it('places all 4 member-elected trustees onto the 4-seat statewide pension board office', async () => {
    const ctx = mockContext({ [HI_ERS_TRUSTEES_URL]: { status: 200, body: ERS_HTML } });
    const read = await readHiErsTrustees(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    const stateUnit = {
      source_key: 'state:HI',
      kind: 'state',
      name: 'Hawaii',
      state: 'HI',
    } as BJurisdiction;
    const offices: BodyOffice[] = [
      {
        slug: 'hi-ers-member-trustee',
        jurisdictionKey: 'state:HI',
        officeTypeId: 'pension-board',
        seats: 4,
        label: null,
        jurisdictionDistrictLabel: false,
      },
    ];
    const records = new Map<string, { title: string; placeholder: boolean }>([
      ['hi-ers-member-trustee', { title: HI_ERS_OFFICE_TITLE, placeholder: false }],
    ]);

    const placed = placeDirectoryRows({
      rows: read.rows.map(directoryHolderOf),
      units: [stateUnit],
      offices,
      records,
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });

    expect(placed.holdings).toHaveLength(4);
    expect(placed.listed).toEqual([]);
    expect(placed.holdings.every((h) => h.officeKey === 'hi-ers-member-trustee')).toBe(true);
  });
});
