import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, officeRef } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { texasCounties } from '../tx-precincts.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { TX_DENTON_CFG } from './tx-county-party.ts';
import { parseDentonParty } from './tx-denton-party.ts';
import {
  TX_ALL_COUNTIES,
  TX_LOADED_COUNTIES,
  TX_SOS_CC_MIN_TOTAL_ROWS,
  TX_SOS_CPC_MIN_TOTAL_ROWS,
  TX_SOS_CPC_URL,
  TX_SOS_PRECINCT_CHAIRS,
  TX_SOS_REPUBLICAN_COUNTY_CHAIRS,
  extractTxSosCpcForm,
  lookupTxCounty,
  lookupTxLoadedCounty,
  normalizeTxSosPrecinctCode,
  parseTxSosPrecinctChairsHtml,
  parseTxSosRepublicanCountyChairsHtml,
  readTxSosPrecinctChairs,
  readTxSosRepublicanCountyChairs,
  resolveTexasPrecinctChairHoldings,
  selectTxPrecinctChairRows,
  txSosPrecinctChairsFallback,
} from './tx-sos-precinct-chairs.ts';

const TODAY = '2026-12-23';

function landingHtml(extra = ''): string {
  return `<!DOCTYPE html>
<html>
  <head><title>County and Precinct Chairs</title></head>
  <body>
    <form method="post" action="./cpc-contact-report.aspx" id="form1">
      <input type="hidden" name="__VIEWSTATE" value="TOKEN_VS_1" />
      <input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN123" />
      <input type="hidden" name="__EVENTVALIDATION" value="EV456" />
      <input type="radio" name="rblParty" value="0" checked="checked" />
      <input type="radio" name="rblParty" value="1" />
      <input type="radio" name="rblParty" value="2" />
      <input type="submit" name="btnPC" value="+" />
      <input type="submit" name="btnCC" value="+" />
      ${extra}
    </form>
  </body>
</html>`;
}

function reportTableHtml(
  rows: readonly (readonly [string, string, string, string, ...string[]])[],
  extraHeaders: readonly string[] = [],
): string {
  const ths = ['County', 'Party', 'Precinct #', 'Name', ...extraHeaders]
    .map((h) => `<th>${h}</th>`)
    .join('');
  const trs = rows
    .map((cols) => `<tr>${cols.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('\n');
  return `<!DOCTYPE html>
<html>
  <head><title>County and Precinct Chairs</title></head>
  <body>
    <table id="grdPC">
      <tr>${ths}</tr>
      ${trs}
    </table>
  </body>
</html>`;
}

function countyChairTableHtml(
  rows: readonly (readonly [string, string, string, ...string[]])[],
  extraHeaders: readonly string[] = [],
): string {
  const ths = ['County', 'Party', 'Name', ...extraHeaders].map((h) => `<th>${h}</th>`).join('');
  const trs = rows
    .map((cols) => `<tr>${cols.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('\n');
  return `<!DOCTYPE html>
<html>
  <head><title>County and Precinct Chairs</title></head>
  <body>
    <table id="grdCC">
      <tr>${ths}</tr>
      ${trs}
    </table>
  </body>
</html>`;
}

function syntheticName(i: number): string {
  const a = String.fromCharCode(65 + (Math.floor(i / 26) % 26));
  const b = String.fromCharCode(97 + (i % 26));
  const c = String.fromCharCode(97 + (Math.floor(i / 676) % 26));
  return `Jordan Sample${a}${b}${c}`;
}

function dentonOfficeFixture(seat: string, party: 'democratic' | 'republican' = 'republican') {
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const unitName = `Denton County ${partyLabel} Party`;
  const unitKey = `party:TX:48121:${party}`;
  const district = `precinct:TX:48121:121${seat}`;
  const slug = `tx-denton-${party}-precinct-${seat}`;
  const unit = jurisdiction(unitKey, { kind: 'party', state: 'TX', name: unitName });
  const office = {
    slug,
    jurisdictionKey: unitKey,
    officeTypeId: 'party-precinct-committee',
    seats: 1,
    label: null,
  };
  const record = {
    title: `${unitName} Precinct Chair, Precinct ${seat}`,
    partisan: true,
    placeholder: false,
    district_key: district,
  };
  const ref = officeRef(slug, {
    jurisdiction_kind: 'party',
    jurisdiction_key: unitKey,
    county_geoid: '48121',
    district_key: district,
    office_type_id: 'party-precinct-committee',
    ramp: 'precinct',
    template_key: 'precinct-chair',
    party,
    party_selection: 'primary_ballot',
    seats: 1,
    template_seats: 1,
    partisan: true,
    schedule: 'tx_party_primary',
    track_set: 'tx_party_office',
  });
  return { unit, office, record, ref, slug, unitKey, district };
}

describe('Texas Secretary of State precinct chairs report', () => {
  it('aligns TX_LOADED_COUNTIES 1-to-1 with the 180 reviewed counties and TX_ALL_COUNTIES with all 254', () => {
    expect(TX_ALL_COUNTIES).toHaveLength(254);
    expect(TX_LOADED_COUNTIES).toHaveLength(180);
    expect(new Set(TX_LOADED_COUNTIES.map(([fips]) => fips))).toEqual(texasCounties);
    expect(lookupTxLoadedCounty('DEWITT')).toEqual({ fips: '48123', name: 'DeWitt' });
    expect(lookupTxLoadedCounty('De Witt County')).toEqual({ fips: '48123', name: 'DeWitt' });
    expect(lookupTxLoadedCounty('MCLENNAN')).toEqual({ fips: '48309', name: 'McLennan' });
    expect(lookupTxLoadedCounty('El Paso')).toEqual({ fips: '48141', name: 'El Paso' });
    expect(lookupTxLoadedCounty('Tarrant')).toEqual({ fips: '48439', name: 'Tarrant' });
    expect(lookupTxLoadedCounty('Travis')).toEqual({ fips: '48453', name: 'Travis' });
    expect(lookupTxLoadedCounty('Williamson')).toEqual({ fips: '48491', name: 'Williamson' });
    expect(lookupTxLoadedCounty('Fort Bend')).toEqual({ fips: '48157', name: 'Fort Bend' });
    expect(lookupTxLoadedCounty('Hays')).toEqual({ fips: '48209', name: 'Hays' });
    expect(lookupTxLoadedCounty('Galveston')).toEqual({ fips: '48167', name: 'Galveston' });
    expect(lookupTxLoadedCounty('Rockwall')).toEqual({ fips: '48397', name: 'Rockwall' });
    expect(lookupTxLoadedCounty('Upton')).toEqual({ fips: '48461', name: 'Upton' });
    expect(lookupTxLoadedCounty('TEST')).toBeNull();
    expect(lookupTxLoadedCounty('STATE PARTY')).toBeNull();
    expect(lookupTxLoadedCounty('Dallas')).toBeNull();
    expect(lookupTxLoadedCounty('Somervell')).toBeNull();
    expect(lookupTxLoadedCounty('Coryell')).toBeNull();
    // County chairs lookup covers all 254 counties including Dallas and Zavala.
    expect(lookupTxCounty('Dallas')).toEqual({ fips: '48113', name: 'Dallas' });
    expect(lookupTxCounty('LaSalle')).toEqual({ fips: '48283', name: 'La Salle' });
    expect(lookupTxCounty('Zavala')).toEqual({ fips: '48507', name: 'Zavala' });
    expect(lookupTxCounty('TEST')).toBeNull();
    expect(lookupTxCounty('STATE PARTY')).toBeNull();
  });

  it('extracts WebForms postback fields for btnPC and btnCC and refuses challenges or foreign actions', () => {
    const form = extractTxSosCpcForm(landingHtml());
    expect(form).not.toBeNull();
    if (!form || 'kind' in form) throw new Error('expected valid form');
    expect(form.action).toBe(TX_SOS_CPC_URL);
    const params = new URLSearchParams(form.body);
    expect(params.get('__VIEWSTATE')).toBe('TOKEN_VS_1');
    expect(params.get('__VIEWSTATEGENERATOR')).toBe('GEN123');
    expect(params.get('__EVENTVALIDATION')).toBe('EV456');
    expect(params.get('rblParty')).toBe('0');
    expect(params.get('btnPC')).toBe('+');

    const ccForm = extractTxSosCpcForm(landingHtml(), TX_SOS_CPC_URL, 'btnCC');
    expect(ccForm).not.toBeNull();
    if (!ccForm || 'kind' in ccForm) throw new Error('expected valid btnCC form');
    const ccParams = new URLSearchParams(ccForm.body);
    expect(ccParams.get('rblParty')).toBe('0');
    expect(ccParams.get('btnCC')).toBe('+');
    expect(ccParams.get('btnPC')).toBeNull();

    expect(
      extractTxSosCpcForm('<title>Just a moment...</title><div id="challenge-error-text"></div>'),
    ).toEqual({ kind: 'refused' });
    expect(extractTxSosCpcForm(landingHtml('<input type="password" name="pw" />'))).toEqual({
      kind: 'refused',
    });
    expect(
      extractTxSosCpcForm(
        landingHtml().replace('./cpc-contact-report.aspx', 'https://evil.example/post'),
      ),
    ).toBeNull();
    expect(
      extractTxSosCpcForm(landingHtml().replace('name="__VIEWSTATE"', 'name="other"')),
    ).toBeNull();
    expect(
      extractTxSosCpcForm(landingHtml().replace('name="btnPC"', 'name="btnOther"')),
    ).toBeNull();
    expect(
      extractTxSosCpcForm(
        landingHtml().replace('name="btnCC"', 'name="btnOther"'),
        TX_SOS_CPC_URL,
        'btnCC',
      ),
    ).toBeNull();
  });

  it('normalizes numeric, alphanumeric, and hyphenated SOS precinct labels without collapsing letters onto digits', () => {
    expect(normalizeTxSosPrecinctCode('1', 'democratic')).toBe('0001');
    expect(normalizeTxSosPrecinctCode('001', 'republican')).toBe('0001');
    expect(normalizeTxSosPrecinctCode('1002', 'democratic')).toBe('1002');
    expect(normalizeTxSosPrecinctCode('PRECINCT CHAIR FOR PCHR_P 101_REP', 'republican')).toBe(
      '0101',
    );
    expect(normalizeTxSosPrecinctCode('PRECINCT CHAIR FOR PCHR_22_DEM', 'democratic')).toBe('0022');
    expect(normalizeTxSosPrecinctCode('Precinct 45', 'democratic')).toBe('0045');
    // Alphanumeric and hyphenated labels preserve letters/hyphens and never collapse onto plain numbers.
    expect(normalizeTxSosPrecinctCode('1A', 'republican')).toBe('001A');
    expect(normalizeTxSosPrecinctCode('001A', 'republican')).toBe('001A');
    expect(normalizeTxSosPrecinctCode('PRECINCT CHAIR FOR PCHR_P 1A_REP', 'republican')).toBe(
      '001A',
    );
    expect(normalizeTxSosPrecinctCode('214b', 'democratic')).toBe('214B');
    expect(normalizeTxSosPrecinctCode('1SW', 'republican')).toBe('01SW');
    expect(normalizeTxSosPrecinctCode('2GBN', 'republican')).toBe('2GBN');
    expect(normalizeTxSosPrecinctCode('1-1', 'republican')).toBe('01-1');
    expect(normalizeTxSosPrecinctCode('04-4', 'republican')).toBe('04-4');
    // Party suffix mismatch and malformed codes rejected.
    expect(
      normalizeTxSosPrecinctCode('PRECINCT CHAIR FOR PCHR_P 101_REP', 'democratic'),
    ).toBeNull();
    expect(normalizeTxSosPrecinctCode('0000', 'democratic')).toBeNull();
    expect(normalizeTxSosPrecinctCode('000A', 'democratic')).toBeNull();
    expect(normalizeTxSosPrecinctCode('ABCD', 'democratic')).toBeNull();
    expect(normalizeTxSosPrecinctCode('10001', 'democratic')).toBeNull();
  });

  it('parses grdPC across numeric and alphanumeric counties, drops Dallas/TEST/blank-party/conflicts/PII, and leaves unmatched precincts blank', () => {
    const html = reportTableHtml(
      [
        // Valid loaded counties with numeric, alphanumeric, and hyphenated codes.
        ['Anderson', 'Democratic', '2', 'Avery Example', 'private@example.test', '555-010-9999'],
        [
          'DE WITT',
          'Republican',
          'PRECINCT CHAIR FOR PCHR_P 101_REP',
          'Morgan Sample, Jr.',
          '',
          '',
        ],
        ['Harris', 'Democratic', '0105', 'Taylor Example', '', ''],
        ['Tarrant', 'Republican', '1001', 'Jordan Tarrant', '', ''],
        ['Rockwall', 'Republican', '1A', 'Riley Letter', '', ''],
        ['Upton', 'Republican', '1-1', 'Casey Upton', '', ''],
        // Exact duplicate of the same person on the same precinct -> deduplicated to 1 row.
        ['Harris', 'Democratic', '105', 'Taylor Example', '', ''],
        // Two different names on the same precinct -> BOTH withheld.
        ['Bexar', 'Republican', '1001', 'Alex Alpha', '', ''],
        ['Bexar', 'Republican', '1001', 'Casey Beta', '', ''],
        // Same person on two different precincts in the same county+party -> BOTH withheld.
        ['Collin', 'Democratic', '10', 'Sam Repeat', '', ''],
        ['Collin', 'Democratic', '11', 'Sam Repeat', '', ''],
        // Unverified county (Dallas) dropped.
        ['Dallas', 'Democratic', '1001', 'Jordan Dallas', '', ''],
        // TEST, STATE PARTY, blank party, vacant, and PII-bearing names dropped.
        ['TEST', 'Democratic', '1', 'Test Person', '', ''],
        ['STATE PARTY', 'Republican', '1', 'State Person', '', ''],
        ['Anderson', '', '3', 'Blank Party', '', ''],
        ['Anderson', 'Republican', '4', 'VACANT', '', ''],
        ['Anderson', 'Republican', '5', 'Chris person@example.test', '', ''],
      ],
      ['Email', 'Phone'],
    );

    // Default minimum total row floor rejects a short/truncated table.
    expect(parseTxSosPrecinctChairsHtml(html, TODAY).kind).toBe('format');

    const read = parseTxSosPrecinctChairsHtml(html, TODAY, { minTotalRows: 1 });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.rows).toHaveLength(6);
    expect(read.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.party])).toEqual([
      ['Anderson County Democratic Party', '0002', 'Avery Example', 'democratic'],
      ['DeWitt County Republican Party', '0101', 'Morgan Sample, Jr.', 'republican'],
      ['Harris County Democratic Party', '0105', 'Taylor Example', 'democratic'],
      ['Tarrant County Republican Party', '1001', 'Jordan Tarrant', 'republican'],
      ['Rockwall County Republican Party', '001A', 'Riley Letter', 'republican'],
      ['Upton County Republican Party', '01-1', 'Casey Upton', 'republican'],
    ]);
    // Zero PII anywhere in emitted rows or quotes.
    expect(JSON.stringify(read.rows)).not.toMatch(/@|555-010-9999/);
    expect(read.rows[0]).toMatchObject({
      directory: TX_SOS_PRECINCT_CHAIRS.key,
      officeTitle: 'Precinct Chair, Precinct 0002',
      seat: '0002',
      party: 'democratic',
      sourceUrl: TX_SOS_CPC_URL,
      readOn: TODAY,
      termStart: null,
      termEnd: null,
    });
  });

  it('places alphanumeric precinct chairs and leaves one unmatched precinct blank without dropping the county', () => {
    const sosRead = parseTxSosPrecinctChairsHtml(
      reportTableHtml([
        ['Rockwall', 'Republican', '1A', 'Riley Letter'],
        // Unmatched precinct 999Z in Rockwall stays blank without rejecting 001A.
        ['Rockwall', 'Republican', '999Z', 'Unmatched Person'],
      ]),
      TODAY,
      { minTotalRows: 1 },
    );
    if (sosRead.kind !== 'ok') throw new Error('expected sos read');
    const saved = sosRead.rows
      .map((r) => directoryHolderOf(r))
      .filter((r): r is NonNullable<typeof r> => r !== null);
    expect(saved).toHaveLength(2);

    const unitKey = 'party:TX:48397:republican';
    const unitName = 'Rockwall County Republican Party';
    const district = 'precinct:TX:48397:397001A';
    const slug = 'tx-rockwall-republican-precinct-001a';
    const placed = placeDirectoryRows({
      rows: saved,
      units: [jurisdiction(unitKey, { kind: 'party', state: 'TX', name: unitName })],
      offices: [
        {
          slug,
          jurisdictionKey: unitKey,
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      refs: [
        officeRef(slug, {
          jurisdiction_kind: 'party',
          jurisdiction_key: unitKey,
          county_geoid: '48397',
          district_key: district,
          office_type_id: 'party-precinct-committee',
          ramp: 'precinct',
          template_key: 'precinct-chair',
          party: 'republican',
          party_selection: 'primary_ballot',
          seats: 1,
          template_seats: 1,
          partisan: true,
          schedule: 'tx_party_primary',
          track_set: 'tx_party_office',
        }),
      ],
      records: new Map([
        [
          slug,
          {
            title: `${unitName} Precinct Chair, Precinct 001A`,
            partisan: true,
            placeholder: false,
            district_key: district,
          },
        ],
      ]),
      today: TODAY,
      checkedAt: TODAY + 'T06:00:00.000Z',
      outcomes: { [TX_SOS_PRECINCT_CHAIRS.key]: 'ok' },
    });
    expect(placed.holdings.map((h) => [h.officeKey, h.name, h.seatLabel])).toEqual([
      [slug, 'Riley Letter', '001A'],
    ]);
  });

  it('parses grdCC Republican county chairs across all 254 counties, ignores Democratic rows, strips PII, and places on County Chair', () => {
    const html = countyChairTableHtml(
      [
        [
          'Dallas',
          'Republican',
          'Avery Dallas',
          '123 Home St',
          'chair@example.test',
          '555-010-1234',
        ],
        ['Zavala', 'Republican', 'Morgan Zavala', '', '', ''],
        // Exact duplicate deduplicates to 1 row.
        ['Zavala', 'Republican', 'Morgan Zavala', '', '', ''],
        // Democratic rows ignored (read separately from tx-democratic-county-chairs).
        ['Dallas', 'Democratic', 'Taylor Democrat', '', '', ''],
        // Conflicting Republican names for one county -> withheld.
        ['Harris', 'Republican', 'Alex Alpha', '', '', ''],
        ['Harris', 'Republican', 'Casey Beta', '', '', ''],
        // TEST, STATE PARTY, blank party (never guess!), VACANT, and PII-bearing names dropped.
        ['TEST', 'Republican', 'Test Chair', '', '', ''],
        ['STATE PARTY', 'Republican', 'State Chair', '', '', ''],
        ['Travis', '', 'Blank Party Chair', '', '', ''],
        ['Bexar', 'Republican', 'VACANT', '', '', ''],
        ['Collin', 'Republican', 'Pat chair@example.test', '', '', ''],
      ],
      ['Address', 'Email', 'Phone'],
    );

    // Default minimum row floor rejects truncated grdCC table.
    expect(parseTxSosRepublicanCountyChairsHtml(html, TODAY).kind).toBe('format');

    const read = parseTxSosRepublicanCountyChairsHtml(html, TODAY, { minTotalRows: 1 });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.rows).toHaveLength(2);
    expect(read.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Dallas County Republican Party', 'County Chair', 'Avery Dallas', 'republican'],
      ['Zavala County Republican Party', 'County Chair', 'Morgan Zavala', 'republican'],
    ]);
    expect(JSON.stringify(read.rows)).not.toMatch(/@|555-010-1234|123 Home St/);

    const firstRow = read.rows[0];
    if (!firstRow) throw new Error('expected county chair row');
    const savedDallas = directoryHolderOf(firstRow);
    if (!savedDallas) throw new Error('expected saved county chair');
    const unitKey = 'party:TX:48113:republican';
    const unitName = 'Dallas County Republican Party';
    const slug = 'tx-dallas-county-republican-party-county-chair';
    const placed = placeDirectoryRows({
      rows: [savedDallas],
      units: [
        jurisdiction(unitKey, { kind: 'party', state: 'TX', name: unitName }),
        jurisdiction('party:TX:48113:democratic', {
          kind: 'party',
          state: 'TX',
          name: 'Dallas County Democratic Party',
        }),
      ],
      offices: [
        {
          slug,
          jurisdictionKey: unitKey,
          officeTypeId: 'party-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          slug,
          {
            title: `${unitName} County Chair`,
            partisan: true,
            placeholder: false,
            district_key: 'county_approx:' + unitKey,
          },
        ],
      ]),
      today: TODAY,
      checkedAt: TODAY + 'T06:00:00.000Z',
      outcomes: { [TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key]: 'ok' },
    });
    expect(placed.holdings).toHaveLength(1);
    expect(placed.holdings[0]).toMatchObject({
      directory: TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key,
      officeKey: slug,
      name: 'Avery Dallas',
      rosterParty: 'republican',
    });
  });

  it('reads Republican county chairs via GET + POST (btnCC=+) and stops on challenge refusal', async () => {
    const bigRows: [string, string, string][] = [];
    for (let i = 0; i < TX_SOS_CC_MIN_TOTAL_ROWS; i++) {
      const county = TX_ALL_COUNTIES[i % TX_ALL_COUNTIES.length]?.[1] ?? 'Anderson';
      const party = i < TX_ALL_COUNTIES.length ? 'Republican' : 'Democratic';
      bigRows.push([county, party, i % 10 === 0 ? 'VACANT' : syntheticName(i)]);
    }
    const reportHtml = countyChairTableHtml(bigRows);
    const seen: { method: string; url: string; body: string }[] = [];

    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: async (req, consume) => {
        const method = req.method ?? 'GET';
        const bodyText = req.body ? Buffer.from(req.body).toString('utf8') : '';
        seen.push({ method, url: req.url, body: bodyText });
        const payload = method === 'POST' ? reportHtml : landingHtml();
        const stream = Readable.from([Buffer.from(payload, 'utf8')]);
        const decision = await consume(stream, {
          status: 200,
          contentType: 'text/html; charset=utf-8',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: Buffer.byteLength(payload),
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: Buffer.byteLength(payload),
          aborted: decision === 'abort',
        };
      },
    };

    const ctx = fixtureContext({ bucket, fetcher, now: new Date(TODAY + 'T12:00:00Z') });
    const read = await readTxSosRepublicanCountyChairs(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') expect(read.rows.length).toBeGreaterThan(200);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.method).toBe('GET');
    expect(seen[1]?.method).toBe('POST');
    expect(seen[1]?.body).toContain('rblParty=0');
    expect(seen[1]?.body).toContain('btnCC=%2B');
    expect(bucket.keys()).toEqual([]);

    let challengeCalls = 0;
    const challengeFetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => {
        challengeCalls++;
        return Promise.resolve({ kind: 'challenge' as const, status: 403 });
      },
    };
    const ctx2 = fixtureContext({
      bucket,
      fetcher: challengeFetcher,
      now: new Date(TODAY + 'T12:00:00Z'),
    });
    expect((await readTxSosRepublicanCountyChairs(ctx2)).kind).toBe('refused');
    expect(challengeCalls).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });

  it('performs one GET and one POST through the fetcher and stops on refusal without writing to bucket', async () => {
    const bigRows: [string, string, string, string][] = [];
    for (let i = 0; i < TX_SOS_CPC_MIN_TOTAL_ROWS; i++) {
      const county = i < 200 ? 'Anderson' : 'Dallas';
      const party = i % 2 === 0 ? 'Democratic' : 'Republican';
      const precinct = String((i % 199) + 1);
      bigRows.push([county, party, precinct, syntheticName(i)]);
    }
    const reportHtml = reportTableHtml(bigRows);
    const seen: { method: string; url: string; body: string }[] = [];

    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: async (req, consume) => {
        const method = req.method ?? 'GET';
        const bodyText = req.body ? Buffer.from(req.body).toString('utf8') : '';
        seen.push({ method, url: req.url, body: bodyText });
        const payload = method === 'POST' ? reportHtml : landingHtml();
        const stream = Readable.from([Buffer.from(payload, 'utf8')]);
        const decision = await consume(stream, {
          status: 200,
          contentType: 'text/html; charset=utf-8',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: Buffer.byteLength(payload),
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: Buffer.byteLength(payload),
          aborted: decision === 'abort',
        };
      },
    };

    const ctx = fixtureContext({ bucket, fetcher, now: new Date(TODAY + 'T12:00:00Z') });
    const read = await readTxSosPrecinctChairs(ctx);
    expect(read.kind).toBe('ok');
    expect(seen).toHaveLength(2);
    expect(seen[0]?.method).toBe('GET');
    expect(seen[1]?.method).toBe('POST');
    expect(seen[1]?.body).toContain('__VIEWSTATE=TOKEN_VS_1');
    expect(seen[1]?.body).toContain('rblParty=0');
    expect(seen[1]?.body).toContain('btnPC=%2B');
    expect(bucket.keys()).toEqual([]);

    // Challenge refusal stops on the first GET without saving anything.
    let challengeCalls = 0;
    const challengeFetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => {
        challengeCalls++;
        return Promise.resolve({ kind: 'challenge' as const, status: 403 });
      },
    };
    const ctx2 = fixtureContext({
      bucket,
      fetcher: challengeFetcher,
      now: new Date(TODAY + 'T12:00:00Z'),
    });
    expect((await readTxSosPrecinctChairs(ctx2)).kind).toBe('refused');
    expect(challengeCalls).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });

  it('enforces single-source-per-county-party and prevents Bob vs Robert from emptying a one-seat office', () => {
    // 1. Build a Denton County Republican row from the county party reader ("Bob Example")
    //    and a Denton County Republican row from the state SOS report ("Robert Example")
    //    for the exact same precinct (1001), plus a Harris Democratic row (SOS only).
    const dentonRows: string[] = [];
    for (let i = 0; i < 105; i++) {
      const code = String(1001 + i);
      const name = i === 0 ? 'Bob Example' : syntheticName(i + 500);
      dentonRows.push(`<tr><td>${code}</td><td>${name}</td><td>Denton</td><td>76201</td></tr>`);
    }
    const dentonHtml = `<html><head><title>Precinct Chairs - Denton County GOP</title></head><body>
      <table class="tablepress"><thead><tr><th>Precinct Number</th><th>Precinct Chair</th><th>City</th><th>ZIP</th></tr></thead>
      <tbody>${dentonRows.join('')}</tbody></table></body></html>`;
    const countyRead = parseDentonParty(dentonHtml, TODAY);
    if (countyRead.kind !== 'ok') throw new Error('expected county read');
    const countyRow1001 = countyRead.rows.find((r) => r.seat === '1001');
    const countyRow1002 = countyRead.rows.find((r) => r.seat === '1002');
    if (!countyRow1001 || !countyRow1002) throw new Error('missing denton rows');

    const sosRead = parseTxSosPrecinctChairsHtml(
      reportTableHtml([
        ['Denton', 'Republican', '1001', 'Robert Example'],
        ['Harris', 'Democratic', '0105', 'Taylor Example'],
      ]),
      TODAY,
      { minTotalRows: 1 },
    );
    if (sosRead.kind !== 'ok') throw new Error('expected sos read');
    const sosDenton = sosRead.rows.find((r) => r.unit.name === 'Denton County Republican Party');
    const sosHarris = sosRead.rows.find((r) => r.unit.name === 'Harris County Democratic Party');
    if (!sosDenton || !sosHarris) throw new Error('missing sos rows');

    const savedCounty1001 = directoryHolderOf(countyRow1001);
    const savedCounty1002 = directoryHolderOf(countyRow1002);
    const savedSosDenton = directoryHolderOf(sosDenton);
    const savedSosHarris = directoryHolderOf(sosHarris);
    if (!savedCounty1001 || !savedCounty1002 || !savedSosDenton || !savedSosHarris) {
      throw new Error('failed to convert directory holders');
    }

    const d1001 = dentonOfficeFixture('1001', 'republican');
    const d1002 = dentonOfficeFixture('1002', 'republican');
    const harrisUnitKey = 'party:TX:48201:democratic';
    const harrisDistrict = 'precinct:TX:48201:2010105';
    const harrisSlug = 'tx-harris-democratic-precinct-0105';
    const harrisUnit = jurisdiction(harrisUnitKey, {
      kind: 'party',
      state: 'TX',
      name: 'Harris County Democratic Party',
    });
    const harrisOffice = {
      slug: harrisSlug,
      jurisdictionKey: harrisUnitKey,
      officeTypeId: 'party-precinct-committee',
      seats: 1,
      label: null,
    };
    const harrisRecord = {
      title: 'Harris County Democratic Party Precinct Chair, Precinct 0105',
      partisan: true,
      placeholder: false,
      district_key: harrisDistrict,
    };
    const harrisRef = officeRef(harrisSlug, {
      jurisdiction_kind: 'party',
      jurisdiction_key: harrisUnitKey,
      county_geoid: '48201',
      district_key: harrisDistrict,
      office_type_id: 'party-precinct-committee',
      ramp: 'precinct',
      template_key: 'precinct-chair',
      party: 'democratic',
      party_selection: 'primary_ballot',
      seats: 1,
      template_seats: 1,
      partisan: true,
      schedule: 'tx_party_primary',
      track_set: 'tx_party_office',
    });

    const units = [d1001.unit, harrisUnit];
    const offices = [d1001.office, d1002.office, harrisOffice];
    const refs = [d1001.ref, d1002.ref, harrisRef];
    const records = new Map([
      [d1001.slug, d1001.record],
      [d1002.slug, d1002.record],
      [harrisSlug, harrisRecord],
    ]);

    // First prove the trap: if Bob (county) and Robert (SOS) were BOTH sent unguarded to
    // mergeRosterHolders on a 1-seat office, mergeRosterHolders empties the seat (0 officeholders).
    const unguardedCounty = placeDirectoryRows({
      rows: [savedCounty1001],
      units,
      offices,
      refs,
      records,
      today: TODAY,
      checkedAt: TODAY + 'T06:00:00.000Z',
      outcomes: { [TX_DENTON_CFG.key]: 'ok' },
    }).holdings;
    const unguardedSos = placeDirectoryRows({
      rows: [savedSosDenton],
      units,
      offices,
      refs,
      records,
      today: TODAY,
      checkedAt: TODAY + 'T06:00:00.000Z',
      outcomes: { [TX_SOS_PRECINCT_CHAIRS.key]: 'ok' },
    }).holdings;
    expect(unguardedCounty).toHaveLength(1);
    expect(unguardedSos).toHaveLength(1);
    const collided = mergeRosterHolders({
      holdings: [...unguardedCounty, ...unguardedSos],
      officeholders: [],
      people: [],
      derived: [],
      seats: new Map([[d1001.slug, 1]]),
    });
    expect(collided.officeholders).toHaveLength(1);

    // Guard 2 (defense-in-depth): resolveTexasPrecinctChairHoldings reconciles by county-party and
    // precinct first so mergeRosterHolders seats Robert Example instead of emptying the seat.
    const officeUnits = new Map(offices.map((o) => [o.slug, o.jurisdictionKey]));
    const resolved = resolveTexasPrecinctChairHoldings(
      [...unguardedCounty, ...unguardedSos],
      officeUnits,
    );
    expect(resolved.dropped).toBe(1);
    const mergedSafe = mergeRosterHolders({
      holdings: [...resolved.holdings],
      officeholders: [],
      people: [],
      derived: [],
      seats: new Map([[d1001.slug, 1]]),
    });
    expect(mergedSafe.officeholders).toHaveLength(1);
    expect(mergedSafe.people[0]?.name).toBe('Robert Example');

    // Guard 1 (placeDirectoryRows): when BOTH fresh SOS and fresh Denton GOP rows exist,
    // ONLY ONE source is used for Denton Republican (SOS wins; Denton GOP precinct 1002 is NOT
    // mixed in), while Harris Democratic (SOS only) is placed cleanly.
    const placedBothFresh = placeDirectoryRows({
      rows: [savedCounty1001, savedCounty1002, savedSosDenton, savedSosHarris],
      units,
      offices,
      refs,
      records,
      today: TODAY,
      checkedAt: TODAY + 'T06:00:00.000Z',
      outcomes: {
        [TX_DENTON_CFG.key]: 'ok',
        [TX_SOS_PRECINCT_CHAIRS.key]: 'ok',
      },
    });
    expect(placedBothFresh.holdings.map((h) => [h.directory, h.officeKey, h.name])).toEqual([
      [TX_SOS_PRECINCT_CHAIRS.key, d1001.slug, 'Robert Example'],
      [TX_SOS_PRECINCT_CHAIRS.key, harrisSlug, 'Taylor Example'],
    ]);

    // When SOS is carried (interrupted) and Denton GOP is fresh, fresh Denton GOP wins for Denton
    // Republican while carried SOS still serves Harris Democratic (where no county reader exists).
    const freshCounty1001 = { ...savedCounty1001, read_on: '2026-12-26' };
    const freshCounty1002 = { ...savedCounty1002, read_on: '2026-12-26' };
    const placedSosCarried = placeDirectoryRows({
      rows: [freshCounty1001, freshCounty1002, savedSosDenton, savedSosHarris],
      units,
      offices,
      refs,
      records,
      today: '2026-12-26',
      checkedAt: '2026-12-26T06:00:00.000Z',
      attemptedAt: {
        [TX_DENTON_CFG.key]: '2026-12-26T06:00:00.000Z',
        [TX_SOS_PRECINCT_CHAIRS.key]: '2026-12-26T06:00:00.000Z',
      },
      retainedChecks: {
        [TX_SOS_PRECINCT_CHAIRS.key]: TODAY + 'T06:00:00.000Z',
      },
      outcomes: {
        [TX_DENTON_CFG.key]: 'ok',
        [TX_SOS_PRECINCT_CHAIRS.key]: 'refused',
      },
    });
    const dentonHoldings = placedSosCarried.holdings.filter(
      (h) => h.officeKey === d1001.slug || h.officeKey === d1002.slug,
    );
    expect(dentonHoldings.every((h) => h.directory === TX_DENTON_CFG.key)).toBe(true);
    expect(dentonHoldings.map((h) => h.officeKey)).toContain(d1001.slug);
    expect(dentonHoldings.map((h) => h.officeKey)).toContain(d1002.slug);
    expect(placedSosCarried.holdings.find((h) => h.officeKey === harrisSlug)).toMatchObject({
      directory: TX_SOS_PRECINCT_CHAIRS.key,
      carried: true,
    });

    // When SOS fails without retained rows, Denton GOP serves Denton Republican cleanly.
    const selectedWhenSosFailed = selectTxPrecinctChairRows({
      rows: [savedCounty1001, savedCounty1002, savedSosDenton],
      outcomes: {
        [TX_DENTON_CFG.key]: 'ok',
        [TX_SOS_PRECINCT_CHAIRS.key]: 'refused',
      },
      today: TODAY,
    });
    expect(selectedWhenSosFailed.filter((r) => r.directory === TX_DENTON_CFG.key)).toHaveLength(2);
  });

  it('refuses county stand-ins, 2020 VTDs, public offices, and preserves existing occupants/vacancies', () => {
    const sosRead = parseTxSosPrecinctChairsHtml(
      reportTableHtml([['Denton', 'Republican', '1001', 'Robert Example']]),
      TODAY,
      { minTotalRows: 1 },
    );
    if (sosRead.kind !== 'ok' || !sosRead.rows[0]) throw new Error('expected sos row');
    const saved = directoryHolderOf(sosRead.rows[0]);
    if (!saved) throw new Error('expected directory holder');

    const d = dentonOfficeFixture('1001', 'republican');
    const baseInput = {
      rows: [saved],
      units: [d.unit],
      offices: [d.office],
      refs: [d.ref],
      records: new Map([[d.slug, d.record]]),
      today: TODAY,
      checkedAt: TODAY + 'T06:00:00.000Z',
      outcomes: { [TX_SOS_PRECINCT_CHAIRS.key]: 'ok' },
    };

    expect(placeDirectoryRows(baseInput).holdings).toHaveLength(1);

    // Rejects county stand-in, VTD, non-party office, non-partisan, placeholder, and >60d carried.
    for (const patch of [
      { refs: [{ ...d.ref, ramp: 'county' as const, district_key: 'county_approx:' + d.unitKey }] },
      { records: new Map([[d.slug, { ...d.record, district_key: 'county_approx:' + d.unitKey }]]) },
      { records: new Map([[d.slug, { ...d.record, district_key: 'tiger:vtd:48121001001' }]]) },
      { offices: [{ ...d.office, officeTypeId: 'party-committee' }] },
      { offices: [{ ...d.office, seats: 2 }] },
      { records: new Map([[d.slug, { ...d.record, partisan: false }]]) },
      { records: new Map([[d.slug, { ...d.record, placeholder: true }]]) },
      { today: '2026-12-31' },
    ]) {
      expect(placeDirectoryRows({ ...baseInput, ...patch }).holdings).toEqual([]);
    }

    // Fallback guard preserves an existing verified current occupant or vacancy.
    const sosHolding = { officeKey: d.slug, proof: { source_url: TX_SOS_CPC_URL } };
    const currentOccupant = { office_key: d.slug, until: null };
    const formerOccupant = { office_key: d.slug, until: '2026-06-14' };
    expect(txSosPrecinctChairsFallback([sosHolding], [currentOccupant], [])).toEqual([]);
    expect(txSosPrecinctChairsFallback([sosHolding], [], [{ office_key: d.slug }])).toEqual([]);
    expect(txSosPrecinctChairsFallback([sosHolding], [formerOccupant], [])).toEqual([sosHolding]);
  });
});
