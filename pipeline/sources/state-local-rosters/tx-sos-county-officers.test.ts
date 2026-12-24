import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_SOS_COUNTY_OFFICERS,
  TX_SOS_DIRECTORY_URL,
  buildTxSosOfficerRows,
  officialTxCountyUrl,
  parseTxSosRolePage,
  readTxSosCountyOfficers,
  txSosCountyOfficerTitle,
  txSosRolePageUrl,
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
