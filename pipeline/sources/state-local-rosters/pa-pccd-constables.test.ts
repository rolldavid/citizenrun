import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  PA_PCCD_CONSTABLES,
  PA_PCCD_CONSTABLES_URL,
  buildPccdSearchPostBody,
  extractPaPccdCertifiedRecords,
  joinPccdWithCountyWinners,
  parsePaCertEndDate,
  parsePaMunicipalityUnit,
  parsePaPccdConstablesHtml,
  readPaPccdConstables,
  stripPaPartyPrefix,
} from './pa-pccd-constables.ts';
import type { PaCountyConstableWinner } from './pa-pccd-constables.ts';

const SEARCH_FORM_HTML = `<!doctype html>
<html>
  <body>
    <form method="post" action="ConstableFinder.aspx">
      <input type="hidden" name="__VIEWSTATE" value="abc123" />
      <input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN01" />
      <input type="hidden" name="__EVENTVALIDATION" value="val999" />
      <input type="submit" name="ctl00$MainContent$btnSearch" value="Search" />
    </form>
  </body>
</html>`;

const RESULTS_HTML = `<!doctype html>
<html>
  <body>
    <table id="gvConstables">
      <tr>
        <th>County</th>
        <th>Last Name</th>
        <th>First Name</th>
        <th>Position Type</th>
        <th>Status</th>
        <th>Municipality</th>
        <th>Ward</th>
        <th>Certification Expiration</th>
        <th>Phone</th>
        <th>Email</th>
        <th>Address</th>
      </tr>
      <tr>
        <td>Berks</td>
        <td>MILLER</td>
        <td>DAVID A.</td>
        <td>Constable</td>
        <td>Active</td>
        <td>Kutztown Borough</td>
        <td></td>
        <td>12/31/2026</td>
        <td>610-555-0101</td>
        <td>dmiller@example.test</td>
        <td>123 Main St, Kutztown, PA 19530</td>
      </tr>
      <tr>
        <td>Berks</td>
        <td>JONES</td>
        <td>ROBERT</td>
        <td>Deputy Constable</td>
        <td>Active</td>
        <td>Kutztown Borough</td>
        <td></td>
        <td>12/31/2026</td>
        <td>610-555-0102</td>
        <td>rjones@example.test</td>
        <td>456 Oak Ave</td>
      </tr>
      <tr>
        <td>Allegheny</td>
        <td>NOVAK</td>
        <td>SARAH</td>
        <td>Elected Constable</td>
        <td>Active</td>
        <td>Mount Lebanon Township</td>
        <td>Ward 2</td>
        <td>12/31/2027</td>
        <td>412-555-0199</td>
        <td>snovak@example.test</td>
        <td>789 Pine Rd</td>
      </tr>
      <tr>
        <td>Allegheny</td>
        <td>PEREZ</td>
        <td>CARLOS</td>
        <td>Constable</td>
        <td>Revoked</td>
        <td>Dormont Borough</td>
        <td></td>
        <td>12/31/2026</td>
        <td>412-555-0198</td>
        <td>cperez@example.test</td>
        <td>11 Elm St</td>
      </tr>
      <tr>
        <td>Lancaster</td>
        <td>WEAVER</td>
        <td>HANNAH</td>
        <td>Constable</td>
        <td>Active</td>
        <td>Lititz Borough</td>
        <td></td>
        <td>12/31/2027</td>
        <td>717-555-0111</td>
        <td>hweaver@example.test</td>
        <td>22 Cedar Ln</td>
      </tr>
      <tr>
        <td>Lancaster</td>
        <td>STOLTZFUS</td>
        <td>ELI</td>
        <td>Constable</td>
        <td>Active</td>
        <td>Lititz Borough</td>
        <td></td>
        <td>12/31/2027</td>
        <td>717-555-0112</td>
        <td>estoltzfus@example.test</td>
        <td>24 Cedar Ln</td>
      </tr>
      <tr>
        <td>Philadelphia</td>
        <td>SMITH</td>
        <td>JORDAN</td>
        <td>Constable</td>
        <td>Active</td>
        <td>Philadelphia City</td>
        <td>Ward 1</td>
        <td>12/31/2027</td>
        <td>215-555-0100</td>
        <td>jsmith@example.test</td>
        <td>100 Market St</td>
      </tr>
      <tr>
        <td>McKean</td>
        <td>ANDERSON</td>
        <td>GRACE</td>
        <td>Constable</td>
        <td>Active</td>
        <td></td>
        <td></td>
        <td>12/31/2026</td>
        <td>814-555-0155</td>
        <td>ganderson@example.test</td>
        <td>PO Box 42</td>
      </tr>
    </table>
  </body>
</html>`;

const COUNTY_ONLY_FINDER_HTML = `<!doctype html>
<html>
  <body>
    <table id="gvConstables">
      <tr>
        <th>County</th>
        <th>Last Name</th>
        <th>First Name</th>
        <th>Type</th>
        <th>Cert End Date</th>
        <th>Phone</th>
        <th>Address</th>
      </tr>
      <tr>
        <td>Lehigh</td>
        <td>ALVAREZ</td>
        <td>MARIA</td>
        <td>Constable</td>
        <td>12/31/2026</td>
        <td>610-555-0201</td>
        <td>101 Hamilton St, Allentown, PA 18101</td>
      </tr>
      <tr>
        <td>Lehigh</td>
        <td>BECKER</td>
        <td>THOMAS</td>
        <td>Constable</td>
        <td>12/31/2027</td>
        <td>610-555-0202</td>
        <td>202 Linden St, Emmaus, PA 18049</td>
      </tr>
      <tr>
        <td>Lehigh</td>
        <td>CARTER</td>
        <td>DEVON</td>
        <td>Constable</td>
        <td>12/31/2026</td>
        <td>610-555-0203</td>
        <td>303 Cedar St, Whitehall, PA 18052</td>
      </tr>
      <tr>
        <td>Lehigh</td>
        <td>DUNN</td>
        <td>KEVIN</td>
        <td>Deputy Constable</td>
        <td>12/31/2026</td>
        <td>610-555-0204</td>
        <td>404 Walnut St</td>
      </tr>
      <tr>
        <td>Lehigh</td>
        <td>EVANS</td>
        <td>CLAIRE</td>
        <td>Constable</td>
        <td>12/31/2026</td>
        <td>610-555-0205</td>
        <td>505 Maple Rd</td>
      </tr>
      <tr>
        <td>Lancaster</td>
        <td>HERSHEY</td>
        <td>SAMUEL</td>
        <td>Constable</td>
        <td>12/31/2027</td>
        <td>717-555-0206</td>
        <td>606 Quarry Rd</td>
      </tr>
    </table>
  </body>
</html>`;

describe('Pennsylvania PCCD certified constables adapter', () => {
  it('extracts WebForms hidden inputs and search button for blank POST replay', () => {
    const body = buildPccdSearchPostBody(SEARCH_FORM_HTML);
    expect(body).not.toBeNull();
    const params = new URLSearchParams(body ?? '');
    expect(params.get('__VIEWSTATE')).toBe('abc123');
    expect(params.get('__VIEWSTATEGENERATOR')).toBe('GEN01');
    expect(params.get('__EVENTVALIDATION')).toBe('val999');
    expect(params.get('ctl00$MainContent$btnSearch')).toBe('Search');
  });

  it('strips leading and trailing PA party prefixes without corrupting real names or initials', () => {
    expect(stripPaPartyPrefix('DEM Maria Alvarez')).toEqual({
      name: 'Maria Alvarez',
      party: 'DEM',
    });
    expect(stripPaPartyPrefix('REP Thomas Becker')).toEqual({
      name: 'Thomas Becker',
      party: 'REP',
    });
    expect(stripPaPartyPrefix('DAR Devon Carter')).toEqual({
      name: 'Devon Carter',
      party: 'DEM/REP',
    });
    expect(stripPaPartyPrefix('D/R SMITH, ROBERT A.')).toEqual({
      name: 'SMITH, ROBERT A.',
      party: 'DEM/REP',
    });
    expect(stripPaPartyPrefix('(DEM) - Alice Brown')).toEqual({
      name: 'Alice Brown',
      party: 'DEM',
    });
    expect(stripPaPartyPrefix('Jordan Lee (DAR)')).toEqual({
      name: 'Jordan Lee',
      party: 'DEM/REP',
    });
    // Must NOT strip real names starting with Dar/Dem/Rep or single-letter initials.
    expect(stripPaPartyPrefix('Darrell Jones')).toEqual({
      name: 'Darrell Jones',
      party: null,
    });
    expect(stripPaPartyPrefix('Demetrius Hall')).toEqual({
      name: 'Demetrius Hall',
      party: null,
    });
    expect(stripPaPartyPrefix('D. Smith')).toEqual({
      name: 'D. Smith',
      party: null,
    });
  });

  it('parses PCCD certificate end dates accurately', () => {
    expect(parsePaCertEndDate('12/31/2026')).toBe('2026-12-31');
    expect(parsePaCertEndDate('2027-12-31')).toBe('2027-12-31');
    expect(parsePaCertEndDate('Dec 31, 2026')).toBe('2026-12-31');
    expect(parsePaCertEndDate('N/A')).toBeNull();
  });

  it('requires explicit legal type words for Bethlehem, Darlington, Rochester, and Jefferson', () => {
    expect(parsePaMunicipalityUnit('Bethlehem', '', 'Northampton')).toEqual({
      kind: 'ambiguous_missing_type_word',
      place: 'Bethlehem',
    });
    expect(parsePaMunicipalityUnit('Bethlehem City', 'Ward 1', 'Northampton')).toEqual({
      kind: 'ok',
      unit: { name: 'Bethlehem', kind: 'city', explicitTypeWord: true, seat: 'Ward 1' },
    });
    expect(parsePaMunicipalityUnit('Bethlehem Township', '', 'Northampton')).toEqual({
      kind: 'ok',
      unit: { name: 'Bethlehem', kind: 'township', explicitTypeWord: true, seat: null },
    });
    expect(parsePaMunicipalityUnit('Darlington', '', 'Beaver')).toEqual({
      kind: 'ambiguous_missing_type_word',
      place: 'Darlington',
    });
    expect(parsePaMunicipalityUnit('Darlington Borough', '', 'Beaver')).toEqual({
      kind: 'ok',
      unit: { name: 'Darlington', kind: 'borough', explicitTypeWord: true, seat: null },
    });
    expect(parsePaMunicipalityUnit('Rochester', '', 'Beaver')).toEqual({
      kind: 'ambiguous_missing_type_word',
      place: 'Rochester',
    });
    expect(parsePaMunicipalityUnit('Rochester Township', '', 'Beaver')).toEqual({
      kind: 'ok',
      unit: { name: 'Rochester', kind: 'township', explicitTypeWord: true, seat: null },
    });
    expect(parsePaMunicipalityUnit('Jefferson', '', 'Greene')).toEqual({
      kind: 'ambiguous_missing_type_word',
      place: 'Jefferson',
    });
    expect(parsePaMunicipalityUnit('Jefferson Borough', '', 'Greene')).toEqual({
      kind: 'ok',
      unit: { name: 'Jefferson', kind: 'borough', explicitTypeWord: true, seat: null },
    });
  });

  it('keeps only active elected constables, never seats county-only PCCD records without a county result, enforces 1-seat cap, and strips all PII', () => {
    const parsed = parsePaPccdConstablesHtml(RESULTS_HTML, {
      sourceUrl: PA_PCCD_CONSTABLES_URL,
      readOn: '2026-12-26',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.skippedDeputies).toBe(1);

    // Lititz Borough had 2 active constables for 1 seat, so only that over-subscribed borough is dropped.
    // McKean County had no municipality on PCCD and no county election match, so it NEVER becomes a holder.
    expect(
      parsed?.rows.map((r) => [
        r.unit.county ?? r.unit.name,
        r.unit.name,
        r.unit.kind,
        r.seat,
        r.holder?.full,
        r.selection,
      ]),
    ).toEqual([
      ['Allegheny', 'Mount Lebanon', 'township', 'Ward 2', 'Sarah Novak', 'elected'],
      ['Berks', 'Kutztown', 'borough', null, 'David A. Miller', 'elected'],
    ]);

    expect(parsed?.unmatchedCertified).toHaveLength(1);
    expect(parsed?.unmatchedCertified[0]).toMatchObject({
      county: 'McKean',
      holder: { full: 'Grace Anderson' },
      certEnd: '2026-12-31',
    });
    expect(parsed?.unread).toContain('oversubscribed_constable_seat:lancaster|borough|lititz|:2');

    // Zero PII: no phones, emails, or street addresses appear anywhere in emitted rows or unmatched records.
    const serialized = JSON.stringify({
      rows: parsed?.rows,
      unmatched: parsed?.unmatchedCertified,
    });
    expect(serialized).not.toMatch(/555-|example\.test|Main St|Oak Ave|Pine Rd|PO Box/iu);
  });

  it('joins county-only PCCD records to 2021/2023 county winners after stripping DEM/REP/DAR prefixes and keeps unconfirmed winners as last elected only', () => {
    const extracted = extractPaPccdCertifiedRecords(COUNTY_ONLY_FINDER_HTML, {
      sourceUrl: PA_PCCD_CONSTABLES_URL,
      readOn: '2026-12-26',
    });
    expect(extracted).not.toBeNull();
    expect(extracted?.skippedDeputies).toBe(1);
    expect(extracted?.records).toHaveLength(5);

    const countyWinners: PaCountyConstableWinner[] = [
      {
        county: 'Lehigh',
        municipality: 'Allentown',
        unitKind: 'city',
        ward: 'Ward 1',
        rawCandidateName: 'DEM Maria Alvarez',
        electionYear: 2021,
        sourceUrl: 'https://www.livevoterturnout.com/ENR/lehighpaenr/1/summary_1.xml',
      },
      {
        county: 'Lehigh',
        municipality: 'Emmaus',
        unitKind: 'borough',
        ward: null,
        rawCandidateName: 'REP Thomas Becker',
        electionYear: 2021,
        sourceUrl: 'https://www.livevoterturnout.com/ENR/lehighpaenr/1/summary_1.xml',
      },
      {
        county: 'Lehigh',
        municipality: 'Whitehall',
        unitKind: 'township',
        ward: null,
        rawCandidateName: 'DAR Devon Carter',
        electionYear: 2021,
        sourceUrl: 'https://www.livevoterturnout.com/ENR/lehighpaenr/1/summary_1.xml',
      },
      {
        // Deputy on PCCD — must NEVER match or become a holder!
        county: 'Lehigh',
        municipality: 'Macungie',
        unitKind: 'borough',
        ward: null,
        rawCandidateName: 'REP Kevin Dunn',
        electionYear: 2021,
        sourceUrl: 'https://www.livevoterturnout.com/ENR/lehighpaenr/1/summary_1.xml',
      },
      {
        // 2021 winner NOT on PCCD — must appear ONLY in lastElectedOnly, NEVER as sitting holder!
        county: 'Lehigh',
        municipality: 'Salisbury',
        unitKind: 'township',
        ward: null,
        rawCandidateName: 'DEM Frank Miller',
        electionYear: 2021,
        sourceUrl: 'https://www.livevoterturnout.com/ENR/lehighpaenr/1/summary_1.xml',
      },
      {
        county: 'Lancaster',
        municipality: 'Eden',
        unitKind: 'township',
        ward: null,
        rawCandidateName: 'Samuel Hershey',
        electionYear: 2021,
        sourceUrl:
          'https://vr.co.lancaster.pa.us/ElectionReturns/November_2,_2021_-_Municipal_Election/Categories.html',
      },
    ];

    const joined = joinPccdWithCountyWinners(extracted?.records ?? [], countyWinners);

    expect(
      joined.rows.map((r) => [
        r.unit.county,
        r.unit.name,
        r.unit.kind,
        r.seat,
        r.holder?.full,
        r.party,
        r.termEnd,
      ]),
    ).toEqual([
      ['Lancaster', 'Eden', 'township', null, 'Samuel Hershey', null, '2028'],
      ['Lehigh', 'Allentown', 'city', 'Ward 1', 'Maria Alvarez', 'DEM', '2028'],
      ['Lehigh', 'Emmaus', 'borough', null, 'Thomas Becker', 'REP', '2028'],
      ['Lehigh', 'Whitehall', 'township', null, 'Devon Carter', 'DEM/REP', '2028'],
    ]);

    // Certificate end date (2026-12-31) is preserved separately from the 6-year office term end (2028).
    const alvarezConfirmed = joined.confirmed.find((c) => c.row.holder?.full === 'Maria Alvarez');
    expect(alvarezConfirmed?.certEnd).toBe('2026-12-31');
    expect(alvarezConfirmed?.row.termEnd).toBe('2028');
    expect(alvarezConfirmed?.row.quote).toContain('cert_end=2026-12-31');

    // Claire Evans was in PCCD without any county election result -> NEVER becomes a holder.
    expect(joined.unmatchedCertified.map((r) => r.holder.full)).toEqual(['Claire Evans']);

    // Frank Miller and deputy Kevin Dunn have no active PCCD match -> last elected only, NEVER sitting.
    expect(
      joined.lastElectedOnly.map((w) => [
        w.municipality,
        w.holder.full,
        w.status,
        w.lastElectedYear,
      ]),
    ).toEqual([
      ['Macungie', 'Kevin Dunn', 'last_elected_unconfirmed', 2021],
      ['Salisbury', 'Frank Miller', 'last_elected_unconfirmed', 2021],
    ]);

    // Zero private contact details in joined output.
    const serialized = JSON.stringify(joined);
    expect(serialized).not.toMatch(
      /555-|Hamilton St|Linden St|Cedar St|Walnut St|Maple Rd|Quarry Rd/iu,
    );
  });

  it('holds ambiguous same-county PCCD joins instead of guessing a municipality', () => {
    const extracted = extractPaPccdCertifiedRecords(COUNTY_ONLY_FINDER_HTML, {
      sourceUrl: PA_PCCD_CONSTABLES_URL,
      readOn: '2026-12-26',
    });
    const ambiguousWinners: PaCountyConstableWinner[] = [
      {
        county: 'Lehigh',
        municipality: 'Emmaus',
        unitKind: 'borough',
        ward: null,
        rawCandidateName: 'REP Thomas Becker',
        electionYear: 2021,
        sourceUrl: 'https://www.livevoterturnout.com/ENR/lehighpaenr/1/summary_1.xml',
      },
      {
        county: 'Lehigh',
        municipality: 'Macungie',
        unitKind: 'borough',
        ward: null,
        rawCandidateName: 'REP Thomas Becker',
        electionYear: 2021,
        sourceUrl: 'https://www.livevoterturnout.com/ENR/lehighpaenr/1/summary_1.xml',
      },
    ];

    const joined = joinPccdWithCountyWinners(extracted?.records ?? [], ambiguousWinners);
    expect(joined.rows).toEqual([]);
    expect(joined.unread).toContain('ambiguous_pccd_county_join:lehigh|thomas becker:2');
  });

  it('streams GET then POST strictly with transientStream: true through the fetcher and supports countyWinners join', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('must use transientStream, never fetch')),
      download: () => Promise.reject(new Error('must use transientStream, never download')),
      async stream(req, consume) {
        requests.push(req);
        const body = req.method === 'POST' ? COUNTY_ONLY_FINDER_HTML : SEARCH_FORM_HTML;
        const buf = Buffer.from(body, 'utf8');
        const outcome = await consume(Readable.from([buf]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: buf.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: buf.length,
          aborted: outcome === 'abort',
        };
      },
    };

    const read = await readPaPccdConstables(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00.000Z') }),
      {
        countyWinners: [
          {
            county: 'Lancaster',
            municipality: 'Eden',
            unitKind: 'township',
            ward: null,
            rawCandidateName: 'REP Samuel Hershey',
            electionYear: 2021,
            sourceUrl:
              'https://vr.co.lancaster.pa.us/ElectionReturns/November_2,_2021_-_Municipal_Election/Categories.html',
          },
        ],
      },
    );
    expect(requests).toHaveLength(2);
    expect(requests.every((r) => r.transientStream === true && r.class === 'adapter')).toBe(true);
    expect(requests.map((r) => r.method)).toEqual(['GET', 'POST']);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: PA_PCCD_CONSTABLES.key,
      counts: { documents: 2, rows: 1, holders: 1, droppedContact: 0, unread: 0 },
    });
  });

  it('reports host refusal cleanly when PCCD answers 403', async () => {
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('not used')),
      download: () => Promise.reject(new Error('not used')),
      stream: () => Promise.resolve({ kind: 'challenge', status: 403 }),
    };

    const read = await readPaPccdConstables(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00.000Z') }),
    );
    expect(read).toEqual({
      kind: 'refused',
      directory: PA_PCCD_CONSTABLES.key,
      url: PA_PCCD_CONSTABLES_URL,
      status: 403,
    });
  });
});
