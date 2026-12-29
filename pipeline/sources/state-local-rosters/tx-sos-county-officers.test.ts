import { describe, expect, it } from 'vitest';
import { jurisdiction, office } from '../../bundle/testing/rows.ts';
import type { RunContext } from '../../lib/runner.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  TX_SOS_COUNTY_OFFICERS,
  TX_SOS_DIRECTORY_URL,
  buildTxSosOfficerRows,
  officialTxCountyUrl,
  parseTxSosRolePage,
  readTxSosCountyOfficers,
  txSosCountyOfficerTitle,
  txSosRolePageUrl,
  txSosRoleTermEnd,
} from './tx-sos-county-officers.ts';

function renderTxPage(
  badge: string,
  total: number,
  cards: readonly { county: string; name: string; title: string; website?: string }[],
): string {
  const items = cards
    .map(
      (c) => `
      <article class="election-official-page">
        <div class="card">
          <div class="ctop"><span class="badge tag">${badge}</span></div>
          <h3 class="official-county">${c.county}</h3>
          <p class="official-name body-2">${c.name}</p>
          <div class="official-title official-address body-2">${c.title}</div>
          <div class="official-address body-2">100 Courthouse Sq, Anytown 75801</div>
          ${
            c.website !== undefined
              ? `<div class="card-actions"><div class="county-website"><a href="${c.website}">${c.county} website</a></div></div>`
              : ''
          }
        </div>
      </article>`,
    )
    .join('\n');
  return `
    <html><body>
      <h1>Election Officials, Voter Registrars, and Office Holders</h1>
      <select name="role">
        <option value="${badge}">${badge} (${String(total)})</option>
      </select>
      ${items}
    </body></html>
  `;
}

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
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Texas Secretary of State county officers adapter', () => {
  it('maps Sheriff, County Treasurer, County Judge, and County Clerk to canonical Texas template titles', () => {
    expect(txSosCountyOfficerTitle('Anderson County', 'Sheriff')).toBe('Anderson County Sheriff');
    expect(txSosCountyOfficerTitle('Anderson County', 'County Treasurer')).toBe(
      'Anderson County Treasurer',
    );
    expect(txSosCountyOfficerTitle('Anderson County', 'County Judge')).toBe(
      'Anderson County Judge',
    );
    expect(txSosCountyOfficerTitle('Anderson County', 'County Clerk')).toBe(
      'Anderson County Clerk',
    );
    expect(txSosCountyOfficerTitle('Anderson County', 'Tax Assessor-Collector')).toBeNull();
  });

  it('validates official Texas county websites and rejects state portal or social hosts', () => {
    expect(
      officialTxCountyUrl(
        'http://www.co.anderson.tx.us/default.aspx?Anderson_County/Elections',
        'Anderson County',
      ),
    ).toBe('https://www.co.anderson.tx.us/default.aspx?Anderson_County/Elections');
    expect(officialTxCountyUrl('https://www.brazoriacountytx.gov/', 'Brazoria County')).toBe(
      'https://www.brazoriacountytx.gov/',
    );
    expect(
      officialTxCountyUrl('https://www.sos.texas.gov/elections', 'Anderson County'),
    ).toBeNull();
    expect(
      officialTxCountyUrl('https://www.facebook.com/andersoncounty', 'Anderson County'),
    ).toBeNull();
  });

  it('parses Sheriff, combined Sheriff/Tax Assessor-Collector, nickname edge cases, and County Treasurer', () => {
    const sheriffHtml = renderTxPage('Sheriff', 3, [
      {
        county: 'Anderson County',
        name: 'Alex Mercer',
        title: 'Sheriff',
        website: 'http://www.co.anderson.tx.us/',
      },
      {
        county: 'Borden County',
        name: 'L. "Bo"Vance III',
        title: 'Sheriff/Tax Assessor-Collector',
        website: 'https://www.co.borden.tx.us/',
      },
      {
        county: 'Val Verde County',
        name: 'Devon F. (Dev Frank) Reyes',
        title: 'Sheriff',
        website: 'https://www.valverdecounty.texas.gov/',
      },
    ]);
    const treasurerHtml = renderTxPage('County treasurer', 1, [
      {
        county: 'Anderson County',
        name: 'Taylor "Tay" Quinn',
        title: 'County Treasurer',
        website: 'http://www.co.anderson.tx.us/',
      },
    ]);

    const shParsed = parseTxSosRolePage(sheriffHtml, { role: 'Sheriff', badge: 'Sheriff' });
    const trParsed = parseTxSosRolePage(treasurerHtml, {
      role: 'County Treasurer',
      badge: 'County treasurer',
    });
    expect(shParsed?.totalFound).toBe(3);
    expect(trParsed?.totalFound).toBe(1);

    const built = buildTxSosOfficerRows([...(shParsed?.cards ?? []), ...(trParsed?.cards ?? [])], {
      sourceUrl: TX_SOS_DIRECTORY_URL,
      readOn: '2026-12-21',
    });
    expect(built).not.toBeNull();
    expect(built?.unread).toEqual([]);
    expect(
      built?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.unitSite]),
    ).toEqual([
      [
        'Anderson County',
        'County Treasurer',
        'Taylor "Tay" Quinn',
        'https://www.co.anderson.tx.us/',
      ],
      ['Anderson County', 'Sheriff', 'Alex Mercer', 'https://www.co.anderson.tx.us/'],
      ['Borden County', 'Sheriff', 'L. "Bo" Vance III', 'https://www.co.borden.tx.us/'],
      ['Val Verde County', 'Sheriff', 'Devon F. Reyes', 'https://www.valverdecounty.texas.gov/'],
    ]);
    // Preserves verbatim name in proof quote without leaking street addresses.
    expect(built?.rows[3]?.quote).toBe('Val Verde County | Sheriff | Devon F. (Dev Frank) Reyes');
    for (const row of built?.rows ?? []) {
      expect(row.quote).not.toContain('Courthouse');
    }
  });

  it('reads all four role endpoints including District & County Clerk via fetcher and fails closed on count mismatch', async () => {
    const okCtx = mockContext({
      [txSosRolePageUrl('Sheriff', 0)]: {
        status: 200,
        body: renderTxPage('Sheriff', 1, [
          {
            county: 'Travis County',
            name: 'Casey Brooks',
            title: 'Sheriff',
            website: 'https://www.traviscountytx.gov/',
          },
        ]),
      },
      [txSosRolePageUrl('County treasurer', 0)]: {
        status: 200,
        body: renderTxPage('County treasurer', 1, [
          {
            county: 'Travis County',
            name: 'Avery Patel',
            title: 'County Treasurer',
            website: 'https://www.traviscountytx.gov/',
          },
        ]),
      },
      [txSosRolePageUrl('County judge', 0)]: {
        status: 200,
        body: renderTxPage('County judge', 1, [
          {
            county: 'Travis County',
            name: 'Jordan Mercer',
            title: 'County Judge',
            website: 'https://www.traviscountytx.gov/',
          },
        ]),
      },
      [txSosRolePageUrl('County clerk', 0)]: {
        status: 200,
        body: renderTxPage('County clerk', 2, [
          {
            county: 'Travis County',
            name: 'Morgan Reyes',
            title: 'County Clerk',
            website: 'https://www.traviscountytx.gov/',
          },
          {
            county: 'Borden County',
            name: 'Riley Ellis',
            title: 'District & County Clerk',
            website: 'https://www.co.borden.tx.us/',
          },
        ]),
      },
    });
    const res = await readTxSosCountyOfficers(okCtx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.counts).toEqual({
        documents: 4,
        rows: 5,
        holders: 5,
        droppedContact: 0,
        unread: 0,
      });
      expect(
        res.rows.find((r) => r.unit.name === 'Borden County' && r.officeTitle === 'County Clerk')
          ?.holder?.full,
      ).toBe('Riley Ellis');
    }

    const mismatchCtx = mockContext({
      [txSosRolePageUrl('Sheriff', 0)]: {
        status: 200,
        body: renderTxPage('Sheriff', 2, [
          { county: 'Travis County', name: 'Casey Brooks', title: 'Sheriff' },
        ]),
      },
    });
    expect(await readTxSosCountyOfficers(mismatchCtx)).toEqual({
      kind: 'format',
      directory: TX_SOS_COUNTY_OFFICERS.key,
      url: txSosRolePageUrl('Sheriff', 0),
    });
  });
});

describe('labels of the Texas directory in December 2026', () => {
  it('reads a role label in another letter case, ignores a 0-count duplicate, and fails closed on two positive counts', () => {
    const html = renderTxPage('County Judge', 1, [
      { county: 'Anderson County', name: 'Avery Example', title: 'County Judge' },
    ]).replace(
      '<select name="role">',
      '<select name="role"><option value="County judge">County judge (0)</option>',
    );
    const parsed = parseTxSosRolePage(html, { role: 'County Judge', badge: 'County judge' });
    expect(parsed?.cards.length).toBe(1);
    expect(parsed?.totalFound).toBe(1);
    expect(parseTxSosRolePage(html, { role: 'County Clerk', badge: 'County clerk' })).toBeNull();
    const twoPositive = html.replace('County judge (0)', 'County judge (2)');
    expect(
      parseTxSosRolePage(twoPositive, { role: 'County Judge', badge: 'County judge' }),
    ).toBeNull();
  });

  it('keeps the joint district and county clerk in both spellings', () => {
    for (const titleRaw of ['District & County Clerk', 'District and County Clerk']) {
      const built = buildTxSosOfficerRows(
        [
          {
            county: 'Borden County',
            role: 'County Clerk',
            nameRaw: 'Avery Example',
            titleRaw,
            websiteRaw: null,
          },
        ],
        { sourceUrl: TX_SOS_DIRECTORY_URL, readOn: '2026-12-28' },
      );
      expect(built?.rows.length).toBe(1);
    }
  });

  it('holds 2022-2026 county judges, clerks, and treasurers past Jan 1 while keeping sheriffs and newly sworn 2027 officers current', () => {
    expect(txSosRoleTermEnd('County Judge')).toBe('2026-12-31');
    expect(txSosRoleTermEnd('County Clerk')).toBe('2026-12-31');
    expect(txSosRoleTermEnd('County Treasurer')).toBe('2026-12-31');
    expect(txSosRoleTermEnd('Sheriff')).toBeNull();

    const unit = jurisdiction('census:990002', {
      state: 'TX',
      kind: 'county',
      name: 'Anderson County',
      census_active: true,
    });
    const countyOffices = [
      office('tx-anderson-sheriff', {
        title: 'Anderson County Sheriff',
        office_type_id: 'sheriff',
        jurisdiction_key: unit.source_key,
        seats: 1,
      }),
      office('tx-anderson-judge', {
        title: 'Anderson County Judge',
        office_type_id: 'county-executive',
        jurisdiction_key: unit.source_key,
        seats: 1,
      }),
      office('tx-anderson-clerk', {
        title: 'Anderson County Clerk',
        office_type_id: 'county-clerk',
        jurisdiction_key: unit.source_key,
        seats: 1,
      }),
      office('tx-anderson-treasurer', {
        title: 'Anderson County Treasurer',
        office_type_id: 'county-treasurer',
        jurisdiction_key: unit.source_key,
        seats: 1,
      }),
    ];
    const makeRows = (readOn: string) =>
      (
        buildTxSosOfficerRows(
          [
            {
              county: 'Anderson County',
              role: 'Sheriff',
              nameRaw: 'Casey Brooks',
              titleRaw: 'Sheriff',
              websiteRaw: null,
            },
            {
              county: 'Anderson County',
              role: 'County Judge',
              nameRaw: 'Jordan Mercer',
              titleRaw: 'County Judge',
              websiteRaw: null,
            },
            {
              county: 'Anderson County',
              role: 'County Clerk',
              nameRaw: 'Morgan Reyes',
              titleRaw: 'County Clerk',
              websiteRaw: null,
            },
            {
              county: 'Anderson County',
              role: 'County Treasurer',
              nameRaw: 'Avery Patel',
              titleRaw: 'County Treasurer',
              websiteRaw: null,
            },
          ],
          { sourceUrl: TX_SOS_DIRECTORY_URL, readOn },
        )?.rows ?? []
      )
        .map(directoryHolderOf)
        .filter((r) => r !== null);

    const place = (rows: ReturnType<typeof makeRows>, today: string) =>
      placeDirectoryRows({
        rows,
        units: [unit],
        offices: countyOffices.map(bodyOfficeOf),
        records: new Map(countyOffices.map((o) => [o.slug, o])),
        today,
        checkedAt: `${today}T12:00:00.000Z`,
      }).holdings;

    const dec28 = place(makeRows('2026-12-28'), '2026-12-28');
    expect(dec28).toHaveLength(4);
    expect(dec28.every((h) => h.termEndedOn === undefined)).toBe(true);

    // Prior incumbents read in January still carry the 2026-12-31 hold mark for judge/clerk/treasurer,
    // while Sheriff (2024-2028 cycle) stays current.
    const priorJan5 = makeRows('2027-01-05').map((r) => ({ ...r, first_seen_on: '2026-12-28' }));
    const heldJan5 = place(priorJan5, '2027-01-05');
    expect(heldJan5).toHaveLength(4);
    expect(
      heldJan5.find((h) => h.officeKey === 'tx-anderson-sheriff')?.termEndedOn,
    ).toBeUndefined();
    for (const slug of ['tx-anderson-judge', 'tx-anderson-clerk', 'tx-anderson-treasurer']) {
      expect(heldJan5.find((h) => h.officeKey === slug)?.termEndedOn).toBe('2026-12-31');
    }

    // A newly sworn officer first seen after Dec 31 is seated as current immediately.
    const freshJan5 = place(makeRows('2027-01-05'), '2027-01-05');
    expect(freshJan5).toHaveLength(4);
    expect(freshJan5.every((h) => h.termEndedOn === undefined)).toBe(true);

    // After the 60-day hold window expires on March 2, un-updated 2026 incumbents drop while Sheriff stays.
    const mar2 = place(priorJan5, '2027-03-02');
    expect(mar2.map((h) => h.officeKey)).toEqual(['tx-anderson-sheriff']);
  });
});
