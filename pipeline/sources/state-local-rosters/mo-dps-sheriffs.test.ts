import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MO_DPS_DATASET,
  MO_DPS_METADATA_URL,
  MO_DPS_RESOURCE_URL,
  MO_DPS_SHERIFFS,
  MO_DPS_SOURCE_PAGE,
  moDpsSheriffTitle,
  normalizeMoJurisdiction,
  parseMoDpsSheriffs,
  readMoDpsSheriffs,
} from './mo-dps-sheriffs.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-21',
    now: new Date('2026-12-21T12:00:00.000Z'),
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
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Missouri DPS county sheriffs adapter', () => {
  it('normalizes county names and the independent City of St. Louis', () => {
    expect(normalizeMoJurisdiction('ADAIR')).toEqual({ name: 'Adair County', kind: 'county' });
    expect(normalizeMoJurisdiction('DEKALB')).toEqual({ name: 'DeKalb County', kind: 'county' });
    expect(normalizeMoJurisdiction('MCDONALD')).toEqual({
      name: 'McDonald County',
      kind: 'county',
    });
    expect(normalizeMoJurisdiction('ST. FRANCOIS')).toEqual({
      name: 'St. Francois County',
      kind: 'county',
    });
    expect(normalizeMoJurisdiction('STE. GENEVIEVE')).toEqual({
      name: 'Ste. Genevieve County',
      kind: 'county',
    });
    expect(normalizeMoJurisdiction('ST. LOUIS CITY')).toEqual({ name: 'St. Louis', kind: 'city' });

    expect(moDpsSheriffTitle('Adair County', 'Sheriff')).toBe('Adair County Sheriff');
    expect(moDpsSheriffTitle('St. Louis', 'Sheriff')).toBe('St. Louis Sheriff');
    expect(moDpsSheriffTitle('Adair County', 'Chief')).toBeNull();
  });

  it('keeps only county sheriff agencies, drops conflicting duplicates, and strips trailing stray apostrophes', () => {
    const parsed = parseMoDpsSheriffs(
      [
        {
          name: "Adair County Sheriff's Office",
          ceo_name: 'Alex Mercer',
          ceo_title: 'Sheriff',
          county_name: 'ADAIR',
          agency_type: 'County',
        },
        {
          name: "Jackson County Sheriff's Office",
          ceo_name: "Jordan Vance'",
          ceo_title: 'Sheriff',
          county_name: 'JACKSON',
          agency_type: 'County',
        },
        {
          name: 'St Louis County Police Department',
          ceo_name: 'Morgan Reyes',
          ceo_title: 'Chief',
          county_name: 'ST. LOUIS',
          agency_type: 'County',
        },
        {
          name: 'Sample Municipal Police Dept',
          ceo_name: 'Taylor Quinn',
          ceo_title: 'Sheriff',
          county_name: 'CARROLL',
          agency_type: 'Municipal',
        },
        {
          name: "Boone County Sheriff's Office",
          ceo_name: 'Casey Brooks',
          ceo_title: 'Sheriff',
          county_name: 'BOONE',
          agency_type: 'County',
        },
        {
          name: "Boone County Sheriff's Office Duplicate",
          ceo_name: 'Devon Ellis',
          ceo_title: 'Sheriff',
          county_name: 'BOONE',
          agency_type: 'County',
        },
        {
          name: "St Louis City Sheriff's Office",
          ceo_name: 'Avery Patel',
          ceo_title: 'Sheriff',
          county_name: 'ST. LOUIS CITY',
          agency_type: 'County',
        },
      ],
      { sourceUrl: MO_DPS_SOURCE_PAGE, readOn: '2026-12-21', asOf: '2026-12-19' },
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.holder?.full,
        r.selection,
      ]),
    ).toEqual([
      ['Adair County', 'county', 'Sheriff', 'Alex Mercer', 'elected'],
      ['Jackson County', 'county', 'Sheriff', 'Jordan Vance', 'elected'],
      ['St. Louis', 'city', 'Sheriff', 'Avery Patel', 'elected'],
    ]);
  });

  it('reads metadata and rows via fetcher and fails closed on wrong license', async () => {
    const okCtx = mockContext({
      [MO_DPS_METADATA_URL]: {
        status: 200,
        body: JSON.stringify({
          id: MO_DPS_DATASET,
          licenseId: 'PUBLIC_DOMAIN',
          rowsUpdatedAt: 1797638400,
        }),
      },
      [MO_DPS_RESOURCE_URL]: {
        status: 200,
        body: JSON.stringify([
          {
            name: "Cole County Sheriff's Office",
            ceo_name: 'Riley Chen',
            ceo_title: 'Sheriff',
            county_name: 'COLE',
            agency_type: 'County',
          },
        ]),
      },
    });
    const res = await readMoDpsSheriffs(okCtx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.counts).toEqual({
        documents: 2,
        rows: 1,
        holders: 1,
        droppedContact: 0,
        unread: 0,
      });
      expect(res.rows[0]?.holder?.full).toBe('Riley Chen');
      expect(res.rows[0]?.asOf).toBe('2026-12-19');
    }

    const refusedCtx = mockContext({
      [MO_DPS_METADATA_URL]: { status: 403, body: '' },
    });
    expect(await readMoDpsSheriffs(refusedCtx)).toEqual({
      kind: 'refused',
      directory: MO_DPS_SHERIFFS.key,
      url: MO_DPS_METADATA_URL,
      status: 403,
    });
  });
});
