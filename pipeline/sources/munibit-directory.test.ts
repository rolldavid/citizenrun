import { describe, expect, it } from 'vitest';
import type { BJurisdiction } from '@citizenrun/shared';
import type { RunContext } from '../lib/runner.ts';
import type { BodyOffice } from '../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../stages/s09-local.ts';
import {
  MUNIBIT_DIRECTORY_KEY,
  isNyDec31RolloverBlocked,
  loadMuniBitSites,
  munibitOfficeTitle,
  parseMuniBitDirectoryPayloads,
  readMuniBitSite,
} from './munibit-directory.ts';

function mwjs(categories: { catId: string; name: string }[], people: unknown[]): string {
  return `var mwjsMemberData=${JSON.stringify({ tc: null, tg: '', categories, people })};let mwjsAdData="ADDATA";`;
}

describe('munibit-directory', () => {
  it('loads all 20 verified New York MuniBit sites from data/munibit-sites.json', async () => {
    const sites = await loadMuniBitSites();
    const nySites = sites.filter((s) => s.state === 'NY');
    expect(nySites).toHaveLength(20);
    expect(new Set(nySites.map((s) => s.censusPid6)).size).toBe(20);
    const naples = nySites.find((s) => s.censusPid6 === '170587');
    expect(naples?.allowedCategories).toContain('Trustees');
  });

  it('parses Hamilton village multi-widget payloads, deduplicating Mayor while keeping term dates', () => {
    const mayorPayload = mwjs(
      [{ catId: 'c1', name: 'Mayor' }],
      [
        {
          personName: 'RuthAnn Loveless',
          personEmail: 'mayor@hamilton-ny.gov',
          personPhone: '315-555-0100',
          cats: [
            { eItemId: 'c1', ItemText: 'Mayor: Term July 7, 2025 - July 7, 2027' },
            { eItemId: 'c9', ItemText: 'Commisioner/ Trustee Liasion' },
          ],
        },
      ],
    );
    const boardPayload = mwjs(
      [{ catId: 'c2', name: 'Elected Officials' }],
      [
        {
          personName: 'RuthAnn Loveless',
          cats: [{ eItemId: 'c2', ItemText: 'Mayor' }],
        },
        {
          personName: 'Bill Butler',
          cats: [{ eItemId: 'c2', ItemText: 'Trustee: Term July 7, 2026 - July 3, 2028' }],
        },
        {
          personName: 'Michael Jones',
          cats: [{ eItemId: 'c2', ItemText: 'Trustee: Term: July 7, 2026 - July 3,2028' }],
        },
      ],
    );

    const parsed = parseMuniBitDirectoryPayloads([boardPayload, mayorPayload], {
      sourceUrl: 'https://www.hamilton-ny.gov/electedofficials',
      readOn: '2026-12-26',
      unit: { state: 'NY', name: 'Hamilton village', kind: 'village', county: 'Madison County' },
    });

    expect(parsed.rows).toHaveLength(3);
    const mayor = parsed.rows.find((r) => r.officeTitle === 'Mayor');
    expect(mayor?.holder?.full).toBe('RuthAnn Loveless');
    expect(mayor?.termStart).toBe('2025-07-07');
    expect(mayor?.termEnd).toBe('2027-07-07');
    expect(parsed.rows.filter((r) => r.officeTitle === 'Trustee')).toHaveLength(2);
    expect(JSON.stringify(parsed.rows)).not.toContain('315-555-0100');
    expect(JSON.stringify(parsed.rows)).not.toContain('mayor@hamilton-ny.gov');
  });

  it('drops Vacant Spot, appointed village staff, and disallowed categories on shared sites', () => {
    const naplesPayload = mwjs(
      [
        { catId: 'c-clerk', name: 'Village Clerk-Treasurer' },
        { catId: 'c-town', name: 'Town Board' },
        { catId: 'c-tr', name: 'Trustees' },
      ],
      [
        { personName: 'Megan Bay', cats: [{ eItemId: 'c-clerk', ItemText: 'Clerk-Treasurer' }] },
        {
          personName: 'Town Supervisor One',
          cats: [{ eItemId: 'c-town', ItemText: 'Supervisor' }],
        },
        {
          personName: 'Brian Schnek',
          cats: [{ eItemId: 'c-tr', ItemText: 'Mayor: 6.1.12 - Present' }],
        },
        { personName: 'Sean Sullivan', cats: [{ eItemId: 'c-tr', ItemText: '1.1.19 to present' }] },
      ],
    );
    const naples = parseMuniBitDirectoryPayloads([naplesPayload], {
      sourceUrl: 'https://www.naplesny.gov/boardoftrustees',
      readOn: '2026-12-26',
      unit: { state: 'NY', name: 'Naples village', kind: 'village', county: 'Ontario County' },
      allowedCategories: ['Trustees'],
    });
    expect(naples.rows.map((r) => [r.holder?.full, r.officeTitle])).toEqual([
      ['Brian Schnek', 'Mayor'],
      ['Sean Sullivan', 'Trustee'],
    ]);

    const montourPayload = mwjs(
      [{ catId: 'c-tb', name: 'Town Board' }],
      [
        { personName: 'David Scott', cats: [{ eItemId: 'c-tb', ItemText: 'Supervisor' }] },
        { personName: 'Brian Stamp', cats: [{ eItemId: 'c-tb', ItemText: 'Councilperson' }] },
        { personName: 'Vacant Spot', cats: [{ eItemId: 'c-tb', ItemText: 'Councilperson' }] },
      ],
    );
    const montour = parseMuniBitDirectoryPayloads([montourPayload], {
      sourceUrl: 'https://townofmontour.gov/townboard',
      readOn: '2026-12-26',
      unit: { state: 'NY', name: 'Montour town', kind: 'township', county: 'Schuyler County' },
    });
    expect(montour.rows.map((r) => [r.holder?.full, r.officeTitle])).toEqual([
      ['David Scott', 'Supervisor'],
      ['Brian Stamp', 'Council Member'],
    ]);
  });

  it('enforces the NY Dec 31 two-year town supervisor and fire commissioner rollover guard', () => {
    // On Dec 26, 2026 -> allowed
    expect(
      isNyDec31RolloverBlocked({
        state: 'NY',
        officeTitle: 'Supervisor',
        readOn: '2026-12-26',
        today: '2026-12-26',
      }),
    ).toBe(false);

    // On Jan 2, 2027, 2026 undated supervisor -> BLOCKED
    expect(
      isNyDec31RolloverBlocked({
        state: 'NY',
        officeTitle: 'Supervisor',
        readOn: '2026-12-26',
        today: '2027-01-02',
      }),
    ).toBe(true);

    // On Jan 2, 2027, 2026 undated fire commissioner -> BLOCKED
    expect(
      isNyDec31RolloverBlocked({
        state: 'NY',
        officeTitle: 'Commissioner',
        officeTypeId: 'fire-district-board',
        readOn: '2026-12-26',
        today: '2027-01-02',
      }),
    ).toBe(true);

    // Explicit post-2026 term end (e.g. Exeter Supervisor Term 2026-2028) -> ALLOWED
    expect(
      isNyDec31RolloverBlocked({
        state: 'NY',
        officeTitle: 'Supervisor',
        readOn: '2026-12-26',
        today: '2027-01-02',
        termEnd: '2028',
      }),
    ).toBe(false);

    // Fresh 2027 read -> ALLOWED
    expect(
      isNyDec31RolloverBlocked({
        state: 'NY',
        officeTitle: 'Supervisor',
        readOn: '2027-01-02',
        today: '2027-01-02',
      }),
    ).toBe(false);

    // Council member on a 2026 read after Dec 31 -> ALLOWED (4-year staggered term)
    expect(
      isNyDec31RolloverBlocked({
        state: 'NY',
        officeTitle: 'Council Member',
        officeTypeId: 'city-council',
        readOn: '2026-12-26',
        today: '2027-01-02',
      }),
    ).toBe(false);
  });

  it('places NY MuniBit town & village rows on exact offices in s09-local and blocks 2026 supervisors after Dec 31', () => {
    expect(munibitOfficeTitle('Hamilton village', 'Mayor')).toBe('Hamilton village Mayor');
    expect(munibitOfficeTitle('Hamilton village', 'Trustee')).toBe('Hamilton village Trustee');
    expect(munibitOfficeTitle('Montour town', 'Supervisor')).toBe('Montour town Supervisor');
    expect(munibitOfficeTitle('Montour town', 'Council Member')).toBe('Montour town Council');

    const payload = mwjs(
      [{ catId: 'tb', name: 'Town Board' }],
      [
        { personName: 'David Scott', cats: [{ eItemId: 'tb', ItemText: 'Supervisor' }] },
        { personName: 'Brian Stamp', cats: [{ eItemId: 'tb', ItemText: 'Councilperson' }] },
        { personName: 'Debbie Craig', cats: [{ eItemId: 'tb', ItemText: 'Town Clerk' }] },
      ],
    );
    const parsed2026 = parseMuniBitDirectoryPayloads([payload], {
      sourceUrl: 'https://townofmontour.gov/townboard',
      readOn: '2026-12-26',
      today: '2026-12-26',
      unit: { state: 'NY', name: 'Montour town', kind: 'township', county: null },
    });
    const holders = parsed2026.rows
      .map((r) => directoryHolderOf(r))
      .filter((h): h is NonNullable<typeof h> => h !== null);

    const units: readonly BJurisdiction[] = [
      {
        source_key: 'census:109701',
        state: 'NY',
        kind: 'township',
        name: 'Montour town',
        census_id: '109701',
        parent_key: 'tiger:county:36097',
        population: 2400,
        website: 'https://townofmontour.gov/',
        timezone: null,
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
      {
        source_key: 'census:208823',
        state: 'NY',
        kind: 'city',
        name: 'Hamilton village',
        census_id: '208823',
        parent_key: 'tiger:county:36053',
        population: 4100,
        website: 'https://www.hamilton-ny.gov/',
        timezone: null,
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
    ];
    const offices: readonly BodyOffice[] = [
      {
        slug: 'ny-montour-town-supervisor',
        jurisdictionKey: 'census:109701',
        officeTypeId: 'township-board',
        seats: 1,
        label: null,
      },
      {
        slug: 'ny-montour-town-council',
        jurisdictionKey: 'census:109701',
        officeTypeId: 'city-council',
        seats: 4,
        label: null,
      },
      {
        slug: 'ny-montour-town-clerk',
        jurisdictionKey: 'census:109701',
        officeTypeId: 'township-officer',
        seats: 1,
        label: null,
      },
      {
        slug: 'ny-hamilton-village-mayor',
        jurisdictionKey: 'census:208823',
        officeTypeId: 'mayor',
        seats: 1,
        label: null,
      },
      {
        slug: 'ny-hamilton-village-trustees',
        jurisdictionKey: 'census:208823',
        officeTypeId: 'city-council',
        seats: 4,
        label: null,
      },
    ];
    const records = new Map([
      ['ny-montour-town-supervisor', { title: 'Montour town Supervisor', placeholder: false }],
      ['ny-montour-town-council', { title: 'Montour town Council', placeholder: false }],
      ['ny-montour-town-clerk', { title: 'Montour town Clerk', placeholder: false }],
      ['ny-hamilton-village-mayor', { title: 'Hamilton village Mayor', placeholder: false }],
      ['ny-hamilton-village-trustees', { title: 'Hamilton village Trustee', placeholder: false }],
    ]);

    const villagePayload = mwjs(
      [{ catId: 'v1', name: 'Elected Officials' }],
      [
        {
          personName: 'RuthAnn Loveless',
          cats: [{ eItemId: 'v1', ItemText: 'Mayor: Term July 7, 2025 - July 7, 2027' }],
        },
        {
          personName: 'Bill Butler',
          cats: [{ eItemId: 'v1', ItemText: 'Trustee: Term July 7, 2026 - July 3, 2028' }],
        },
      ],
    );
    const villageHolders = parseMuniBitDirectoryPayloads([villagePayload], {
      sourceUrl: 'https://www.hamilton-ny.gov/electedofficials',
      readOn: '2026-12-26',
      today: '2026-12-26',
      unit: { state: 'NY', name: 'Hamilton village', kind: 'village', county: null },
    })
      .rows.map((r) => directoryHolderOf(r))
      .filter((h): h is NonNullable<typeof h> => h !== null);

    const allHolders = [...holders, ...villageHolders];

    const onDec26 = placeDirectoryRows({
      rows: allHolders,
      units,
      offices,
      records,
      checkedAt: '2026-12-26T12:00:00.000Z',
      today: '2026-12-26',
    });
    expect(onDec26.holdings.map((h) => [h.name, h.officeKey])).toEqual([
      ['David Scott', 'ny-montour-town-supervisor'],
      ['Brian Stamp', 'ny-montour-town-council'],
      ['Debbie Craig', 'ny-montour-town-clerk'],
      ['RuthAnn Loveless', 'ny-hamilton-village-mayor'],
      ['Bill Butler', 'ny-hamilton-village-trustees'],
    ]);

    // After Dec 31, 2026, the undated 2026 town supervisor is blocked while council, clerk, and
    // village officials remain seated
    const onJan02 = placeDirectoryRows({
      rows: allHolders,
      units,
      offices,
      records,
      checkedAt: '2026-12-26T12:00:00.000Z',
      today: '2027-01-02',
    });
    expect(onJan02.holdings.map((h) => [h.name, h.officeKey])).toEqual([
      ['Brian Stamp', 'ny-montour-town-council'],
      ['Debbie Craig', 'ny-montour-town-clerk'],
      ['RuthAnn Loveless', 'ny-hamilton-village-mayor'],
      ['Bill Butler', 'ny-hamilton-village-trustees'],
    ]);
  });

  it('readMuniBitSite fetches board HTML and own-host mwjsPeople scripts end to end', async () => {
    const boardUrl = 'https://www.villageofcazenoviany.gov/mayorandboard';
    const scriptUrl =
      'https://www.villageofcazenoviany.gov/api/public/mwjsPeople?tn=villageofcazenovianygov&et=e1&eb=b1';
    const requested: string[] = [];
    const blobs = new Map<string, Uint8Array>([
      [
        'board-key',
        new TextEncoder().encode(
          `<script src="https://app.membershipware.com/api/public/mwjsPeople?et=e1&amp;eb=b1"></script>` +
            `<script src="/api/public/mwjsPeople?tn=villageofcazenovianygov&amp;et=e1&amp;eb=b1"></script>`,
        ),
      ],
      [
        'script-key',
        new TextEncoder().encode(
          mwjs(
            [{ catId: 'c-tr', name: 'Trustees' }],
            [
              {
                personName: 'Cindy Bell',
                cats: [{ eItemId: 'c-tr', ItemText: 'Trustee and Deputy Mayor' }],
              },
              { personName: 'Kathy Hahn', cats: [{ eItemId: 'c-tr', ItemText: 'Trustee' }] },
            ],
          ),
        ),
      ],
    ]);

    const ctx = {
      today: '2026-12-26',
      bucket: {
        getBytes: (key: string) => Promise.resolve(blobs.get(key) ?? null),
      },
      fetcher: {
        fetch: (req: { url: string }) => {
          requested.push(req.url);
          if (req.url === boardUrl) {
            return Promise.resolve({
              kind: 'ok',
              status: 200,
              finalUrl: boardUrl,
              contentType: 'text/html',
              cacheKey: 'board-key',
            });
          }
          if (req.url === scriptUrl) {
            return Promise.resolve({
              kind: 'ok',
              status: 200,
              finalUrl: scriptUrl,
              contentType: 'application/javascript',
              cacheKey: 'script-key',
            });
          }
          return Promise.resolve({ kind: 'http_error', status: 404 });
        },
      },
    } as unknown as RunContext;

    const read = await readMuniBitSite(ctx, {
      boardPageUrl: boardUrl,
      unit: { state: 'NY', name: 'Cazenovia village', kind: 'village', county: 'Madison County' },
    });
    expect(requested).toEqual([boardUrl, scriptUrl]);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(MUNIBIT_DIRECTORY_KEY);
      expect(read.rows.map((r) => [r.holder?.full, r.officeTitle, r.role])).toEqual([
        ['Cindy Bell', 'Trustee', 'Deputy Mayor'],
        ['Kathy Hahn', 'Trustee', null],
      ]);
    }
  });
});
