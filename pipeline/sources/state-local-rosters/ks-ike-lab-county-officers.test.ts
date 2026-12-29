import { join } from 'node:path';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { BodyOffice } from '../../stages/local/bodies.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import {
  KS_2024_OFFICES_RE_ELECTED_IN_2026,
  KS_COUNTY_2026_HANDOVER_DATE,
  KS_IKE_LAB_2024_LIST_URL,
  KS_IKE_LAB_2026_GEN_LIST_URL,
  KS_IKE_LAB_COUNTY_OFFICERS,
  KS_IKE_LAB_RESULTS_INDEX_URL,
  decodeKsIkeLabHtml,
  discoverKsIkeLab2026GeneralListUrl,
  ksIkeLabCountyTitle,
  mergeKsIkeLabCountyHolders,
  parseKsIkeLabCountyHtml,
  parseKsIkeLabCountyList,
  readKsIkeLabCountyOfficers,
} from './ks-ike-lab-county-officers.ts';
import { officialPartyLabel } from './official-affiliation.ts';
import type { DirectoryRow } from './types.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'ks-ike-lab-county-officers');

async function loadFixture(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return decodeKsIkeLabHtml(bytes);
}

function fakeCtx(
  today: string,
  routes: ReadonlyMap<string, { readonly status: number; readonly body: string }>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  const fetcher = {
    fetch(req: FetchRequest): Promise<FetchResult> {
      const hit = routes.get(req.url);
      if (hit === undefined) {
        return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
      }
      if (hit.status >= 400) {
        return Promise.resolve({ kind: 'error', status: hit.status, reason: 'http_status' });
      }
      const cacheKey = `cache:${req.url}`;
      bytesByKey.set(cacheKey, Buffer.from(hit.body, 'utf8'));
      return Promise.resolve({
        kind: 'ok',
        url: req.url,
        finalUrl: req.url,
        status: hit.status,
        contentType: 'text/html',
        cacheKey,
        fromCache: false,
      } as unknown as FetchResult);
    },
  };
  const bucket = {
    getBytes(key: string): Promise<Uint8Array | null> {
      return Promise.resolve(bytesByKey.get(key) ?? null);
    },
  };
  return {
    today,
    now: new Date(`${today}T12:00:00.000Z`),
    fetcher,
    bucket,
  } as unknown as RunContext;
}

describe('ks-ike-lab-county-officers', () => {
  it('parses all 105 Kansas county links from the saved 2024 list fixture', async () => {
    const html = await loadFixture('complete_elex_2024_gen_cotwp_list.html');
    const links = parseKsIkeLabCountyList(html, 2024, KS_IKE_LAB_2024_LIST_URL);
    expect(links).toHaveLength(105);
    expect(links[0]).toEqual({
      county: 'Allen County',
      url: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Allen.html',
    });
    expect(links[links.length - 1]).toEqual({
      county: 'Wyandotte County',
      url: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Wyandotte.html',
    });
  });

  it('discovers 2026 general county list only when published and ignores 2026 primary links', async () => {
    const liveIndex = await loadFixture('electionresults.html');
    expect(discoverKsIkeLab2026GeneralListUrl(liveIndex)).toBeNull();

    const with2026Gen = `${liveIndex}<a href="complete_elex_2026_gen_cotwp_list.html">County and Township</a>`;
    expect(discoverKsIkeLab2026GeneralListUrl(with2026Gen)).toBe(KS_IKE_LAB_2026_GEN_LIST_URL);
  });

  it('parses Butler County 2024 county races, stops at Township Races, and applies K.S.A. 19-501 October treasurer terms', async () => {
    const html = await loadFixture('complete_elex_2024_gen_cotwp_Butler.html');
    const { rows, unread } = parseKsIkeLabCountyHtml(html, {
      electionYear: 2024,
      sourceUrl: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Butler.html',
      readOn: '2026-12-27',
    });

    expect(unread).toEqual([]);
    expect(rows).toHaveLength(7);
    expect(rows.some((r) => /township/iu.test(r.quote))).toBe(false);

    const byRole = new Map(rows.map((r) => [`${r.officeTitle ?? ''}|${r.seat ?? ''}`, r]));
    const d2 = byRole.get('County Commissioner|District 2');
    expect(d2?.unit.name).toBe('Butler County');
    expect(d2?.holder?.full).toBe('Marc Murphy');
    expect(d2?.party).toBe('R');
    expect(d2?.termStart).toBe('2025-01-13');
    expect(d2?.termEnd).toBe('2029-01-08');
    expect(d2?.asOf).toBe('2024-11-05');

    const d3 = byRole.get('County Commissioner|District 3');
    expect(d3?.holder?.full).toBe('Kelly Herzet');

    const treasurer = byRole.get('County Treasurer|');
    expect(treasurer?.holder?.full).toBe('Donna Farthing');
    expect(treasurer?.termStart).toBe('2025-10-14');
    expect(treasurer?.termEnd).toBe('2029-10-09');
    expect(treasurer?.termYears).toBe(4);
  });

  it('caps 2024 transition/unexpired seats re-elected in 2026 (such as Reno District 4) at 2027-01-11', async () => {
    const html = await loadFixture('complete_elex_2024_gen_cotwp_Reno.html');
    const { rows, unread } = parseKsIkeLabCountyHtml(html, {
      electionYear: 2024,
      sourceUrl: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Reno.html',
      readOn: '2026-12-27',
    });

    expect(unread).toEqual([]);
    expect(rows).toHaveLength(7);

    const d2 = rows.find((r) => r.seat === 'District 2');
    const d3 = rows.find((r) => r.seat === 'District 3');
    const d4 = rows.find((r) => r.seat === 'District 4');
    expect(d2?.unit.name).toBe('Reno County');
    expect(d2?.termEnd).toBe('2029-01-08');
    expect(d3?.termEnd).toBe('2029-01-08');
    expect(d4?.holder?.full).toBe('Richard Winger');
    expect(d4?.termEnd).toBe(KS_COUNTY_2026_HANDOVER_DATE);
    expect(d4?.termYears).toBe(2);

    // Before handover: District 4 remains seated; on handover without 2026 general results: retired.
    const beforeHandover = mergeKsIkeLabCountyHolders(rows, [], '2027-01-10');
    expect(beforeHandover.some((r) => r.seat === 'District 4')).toBe(true);

    const onHandover = mergeKsIkeLabCountyHolders(rows, [], KS_COUNTY_2026_HANDOVER_DATE);
    expect(onHandover.some((r) => r.seat === 'District 4')).toBe(false);
    expect(onHandover.some((r) => r.seat === 'District 2')).toBe(true);
    expect(onHandover.some((r) => r.seat === 'District 3')).toBe(true);

    // 4-year row offices that stood on the 2026 ballot again (indicating mid-term departure) are
    // omitted from 2024 results so the departed 2024 winner is not named before Jan 11, 2027.
    const neoshoHtml = `
      <h1>2024 General Election - Neosho County</h1>
      <h2>County Races</h2>
      <h4>Clerk</h4><p>Jordan Avery (R): 4,100 *</p>
      <h4>Treasurer</h4><p>Morgan Ellis (R): 4,050 *</p>
      <h4>Sheriff</h4><p>Casey Brooks (R): 4,200 *</p>
    `;
    const neosho = parseKsIkeLabCountyHtml(neoshoHtml, {
      electionYear: 2024,
      sourceUrl: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Neosho.html',
      readOn: '2026-12-27',
    });
    expect(neosho.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Sheriff', 'Casey Brooks'],
    ]);
  });

  it('handles Johnson nonpartisan commissioners, Lane No votes cast, Greeley unified government, and Wyandotte township-only', async () => {
    const johnsonHtml = await loadFixture('complete_elex_2024_gen_cotwp_Johnson.html');
    const johnson = parseKsIkeLabCountyHtml(johnsonHtml, {
      electionYear: 2024,
      sourceUrl: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Johnson.html',
      readOn: '2026-12-27',
    });
    expect(johnson.rows).toHaveLength(4);
    const jDist6 = johnson.rows.find((r) => r.seat === 'District 6');
    expect(jDist6?.holder?.full).toBe('Shirley K. Allenbrand');
    expect(jDist6?.party).toBeNull();
    const jSheriff = johnson.rows.find((r) => r.officeTitle === 'Sheriff');
    expect(jSheriff?.holder?.full).toBe('Byron K. Roberson');
    expect(jSheriff?.party).toBe('D');
    expect(jSheriff !== undefined ? officialPartyLabel(jSheriff) : null).toBe('democratic');

    const laneHtml = await loadFixture('complete_elex_2024_gen_cotwp_Lane.html');
    const lane = parseKsIkeLabCountyHtml(laneHtml, {
      electionYear: 2024,
      sourceUrl: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Lane.html',
      readOn: '2026-12-27',
    });
    expect(lane.unread).toEqual([]);
    expect(lane.rows).toHaveLength(6);
    expect(lane.rows.some((r) => r.officeTitle === 'County Clerk')).toBe(false);

    const greeleyHtml = await loadFixture('complete_elex_2024_gen_cotwp_Greeley.html');
    const greeley = parseKsIkeLabCountyHtml(greeleyHtml, {
      electionYear: 2024,
      sourceUrl: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Greeley.html',
      readOn: '2026-12-27',
    });
    expect(greeley.unread).toEqual([]);
    expect(greeley.rows).toHaveLength(5);
    expect(greeley.rows.some((r) => r.officeTitle === 'County Commissioner')).toBe(false);
    const gTreasurer = greeley.rows.find((r) => r.officeTitle === 'County Treasurer');
    expect(gTreasurer?.holder?.full).toBe('Mary D. "Diane" Gentry');
    expect(gTreasurer?.termStart).toBe('2025-10-14');

    const wyandotteHtml = await loadFixture('complete_elex_2024_gen_cotwp_Wyandotte.html');
    const wyandotte = parseKsIkeLabCountyHtml(wyandotteHtml, {
      electionYear: 2024,
      sourceUrl: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Wyandotte.html',
      readOn: '2026-12-27',
    });
    expect(wyandotte.rows).toEqual([]);
    expect(wyandotte.unread).toEqual([]);
  });

  it('holds hidden counts (-2), cutoff ties, and low-vote write-ins, while keeping verified write-in and independent winners', () => {
    const html = `
      <h1>2024 General - County and Township Elections - Sample County</h1>
      <h2>County Races</h2>
      <h4>Attorney</h4><br>
      Christian Fazel (write-in): 110*<br>
      Other (write-in): 12<br>
      <h4>Sheriff</h4><br>
      Nathan J. Boeckman (I): 4,520*<br>
      <h4>Clerk</h4><br>
      Hidden Person (R): -2*<br>
      <h4>Treasurer</h4><br>
      Tied One (R): 100*<br>
      Tied Two (D): 100<br>
      <h4>Register of Deeds</h4><br>
      Tiny Writein (write-in): 2*<br>
      <h2>Township Races</h2>
      <h4>Center Township - Trustee</h4><br>
      Township Person (R): 90*<br>
    `;
    const { rows } = parseKsIkeLabCountyHtml(html, {
      electionYear: 2024,
      sourceUrl: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Sample.html',
      readOn: '2026-12-27',
      reElectedIn2026: new Set(),
    });
    expect(rows.map((r) => [r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['County Attorney', 'Christian Fazel', null],
      ['Sheriff', 'Nathan J. Boeckman', 'I'],
    ]);
    expect(rows[1] !== undefined ? officialPartyLabel(rows[1]) : null).toBe('independent');
  });

  it('maps canonical Kansas county titles accurately including unified Greeley County and Johnson Chair', () => {
    expect(ksIkeLabCountyTitle('Butler County', 'County Commissioner', 'District 2')).toBe(
      'Butler County Commissioner, District 2',
    );
    expect(ksIkeLabCountyTitle('Reno County', 'County Commissioner', 'District 4')).toBe(
      'Reno County Commissioner, District 4',
    );
    expect(ksIkeLabCountyTitle('Johnson County', 'County Commission Chair', null)).toBe(
      'Johnson County Board of County Commissioners Chair',
    );
    expect(ksIkeLabCountyTitle('Butler County', 'County Commission Chair', null)).toBeNull();
    expect(ksIkeLabCountyTitle('Greeley County unified government', 'County Treasurer', null)).toBe(
      'Greeley County Treasurer',
    );
    expect(ksIkeLabCountyTitle('Ellis County', 'County Attorney', null)).toBe(
      'Ellis County Attorney',
    );
    expect(ksIkeLabCountyTitle('Butler County', 'Register of Deeds', null)).toBe(
      'Butler County Register of Deeds',
    );
  });

  it('places 2024 county winners on modeled Kansas offices and yields to newer county rosters on conflict', async () => {
    const renoHtml = await loadFixture('complete_elex_2024_gen_cotwp_Reno.html');
    const greeleyHtml = await loadFixture('complete_elex_2024_gen_cotwp_Greeley.html');
    const johnsonHtml = await loadFixture('complete_elex_2024_gen_cotwp_Johnson.html');

    const labRows: DirectoryRow[] = [
      ...parseKsIkeLabCountyHtml(renoHtml, {
        electionYear: 2024,
        sourceUrl: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Reno.html',
        readOn: '2026-12-27',
      }).rows,
      ...parseKsIkeLabCountyHtml(greeleyHtml, {
        electionYear: 2024,
        sourceUrl: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Greeley.html',
        readOn: '2026-12-27',
      }).rows,
      ...parseKsIkeLabCountyHtml(johnsonHtml, {
        electionYear: 2024,
        sourceUrl: 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_Johnson.html',
        readOn: '2026-12-27',
      }).rows,
    ];

    const renoClerk = labRows.find(
      (r) => r.unit.name === 'Reno County' && r.officeTitle === 'County Clerk',
    );
    if (renoClerk === undefined) throw new Error('expected Reno County Clerk row');
    const newerClerkRow: DirectoryRow = {
      ...renoClerk,
      directory: 'ks-sos-county-clerks',
      holder: {
        full: 'Newer Clerk',
        first: 'Newer',
        middle: null,
        last: 'Clerk',
        suffix: null,
        nickname: null,
      },
      party: null,
      termStart: null,
      termEnd: null,
      asOf: null,
      sourceUrl: 'https://sos.ks.gov/elections/county_election_officers_all.aspx',
      quote: 'Reno County — County Clerk: Newer Clerk',
    };

    const storedRows = [...labRows, newerClerkRow]
      .map((row) => directoryHolderOf(row))
      .filter((row) => row !== null);

    const units: BJurisdiction[] = [
      {
        source_key: 'census:104655',
        kind: 'county',
        name: 'Reno County',
        state: 'KS',
      } as BJurisdiction,
      {
        source_key: 'census:164742',
        kind: 'city',
        name: 'Greeley County unified government',
        state: 'KS',
      } as BJurisdiction,
      {
        source_key: 'census:208083',
        kind: 'county',
        name: 'Johnson County',
        state: 'KS',
      } as BJurisdiction,
    ];

    const offices: BodyOffice[] = [
      {
        slug: 'ks-reno-county-commissioner-district-2',
        jurisdictionKey: 'census:104655',
        officeTypeId: 'county-commission',
        seats: 1,
        label: 'District 2',
      },
      {
        slug: 'ks-reno-county-commissioner-district-3',
        jurisdictionKey: 'census:104655',
        officeTypeId: 'county-commission',
        seats: 1,
        label: 'District 3',
      },
      {
        slug: 'ks-reno-county-commissioner-district-4',
        jurisdictionKey: 'census:104655',
        officeTypeId: 'county-commission',
        seats: 1,
        label: 'District 4',
      },
      {
        slug: 'ks-reno-county-clerk',
        jurisdictionKey: 'census:104655',
        officeTypeId: 'county-clerk',
        seats: 1,
        label: null,
      },
      {
        slug: 'ks-reno-county-treasurer',
        jurisdictionKey: 'census:104655',
        officeTypeId: 'county-treasurer',
        seats: 1,
        label: null,
      },
      {
        slug: 'ks-reno-county-register-of-deeds',
        jurisdictionKey: 'census:104655',
        officeTypeId: 'county-row-other',
        seats: 1,
        label: null,
      },
      {
        slug: 'ks-reno-county-sheriff',
        jurisdictionKey: 'census:104655',
        officeTypeId: 'sheriff',
        seats: 1,
        label: null,
      },
      {
        slug: 'ks-greeley-county-treasurer',
        jurisdictionKey: 'census:164742',
        officeTypeId: 'county-treasurer',
        seats: 1,
        label: null,
      },
      {
        slug: 'ks-johnson-county-commissioner-district-6',
        jurisdictionKey: 'census:208083',
        officeTypeId: 'county-commission',
        seats: 1,
        label: 'District 6',
      },
      {
        slug: 'ks-johnson-county-sheriff',
        jurisdictionKey: 'census:208083',
        officeTypeId: 'sheriff',
        seats: 1,
        label: null,
      },
    ];

    const records = new Map<string, Pick<BOffice, 'title' | 'placeholder'> & { partisan: boolean }>(
      [
        [
          'ks-reno-county-commissioner-district-2',
          { title: 'Reno County Commissioner, District 2', placeholder: false, partisan: true },
        ],
        [
          'ks-reno-county-commissioner-district-3',
          { title: 'Reno County Commissioner, District 3', placeholder: false, partisan: true },
        ],
        [
          'ks-reno-county-commissioner-district-4',
          { title: 'Reno County Commissioner, District 4', placeholder: false, partisan: true },
        ],
        [
          'ks-reno-county-clerk',
          { title: 'Reno County Clerk', placeholder: false, partisan: true },
        ],
        [
          'ks-reno-county-treasurer',
          { title: 'Reno County Treasurer', placeholder: false, partisan: true },
        ],
        [
          'ks-reno-county-register-of-deeds',
          { title: 'Reno County Register of Deeds', placeholder: false, partisan: true },
        ],
        [
          'ks-reno-county-sheriff',
          { title: 'Reno County Sheriff', placeholder: false, partisan: true },
        ],
        [
          'ks-greeley-county-treasurer',
          { title: 'Greeley County Treasurer', placeholder: false, partisan: true },
        ],
        [
          'ks-johnson-county-commissioner-district-6',
          { title: 'Johnson County Commissioner, District 6', placeholder: false, partisan: false },
        ],
        [
          'ks-johnson-county-sheriff',
          { title: 'Johnson County Sheriff', placeholder: false, partisan: true },
        ],
      ],
    );

    const placed = placeDirectoryRows({
      rows: storedRows,
      units,
      offices,
      records,
      outcomes: {
        [KS_IKE_LAB_COUNTY_OFFICERS.key]: 'ok',
        'ks-sos-county-clerks': 'ok',
      },
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });

    const merged = mergeRosterHolders({
      officeholders: [],
      people: [],
      holdings: placed.holdings,
      seats: new Map(offices.map((o) => [o.slug, o.seats])),
      derived: [],
    });

    const holderByOffice = new Map(
      merged.officeholders.map((oh) => [
        oh.office_key,
        merged.people.find((p) => p.source_key === oh.person_key),
      ]),
    );

    expect(holderByOffice.get('ks-reno-county-commissioner-district-2')?.name).toBe('Ron Hirst');
    expect(holderByOffice.get('ks-reno-county-commissioner-district-2')?.party).toBe('republican');
    expect(holderByOffice.get('ks-reno-county-commissioner-district-4')?.name).toBe(
      'Richard Winger',
    );
    expect(holderByOffice.get('ks-greeley-county-treasurer')?.name).toBe('Mary D. "Diane" Gentry');
    expect(holderByOffice.get('ks-johnson-county-commissioner-district-6')?.name).toBe(
      'Shirley K. Allenbrand',
    );
    expect(holderByOffice.get('ks-johnson-county-commissioner-district-6')?.party).toBeNull();
    expect(holderByOffice.get('ks-johnson-county-sheriff')?.name).toBe('Byron K. Roberson');
    expect(holderByOffice.get('ks-johnson-county-sheriff')?.party).toBe('democratic');
    // Newer current SOS clerk directory wins over the 2024 IKE Lab fallback without conflict.
    expect(holderByOffice.get('ks-reno-county-clerk')?.name).toBe('Newer Clerk');
    expect(merged.counts['roster_fallback_superseded']).toBe(1);
    expect(merged.listed).toEqual([]);
  });

  it('reads 2024 and newly published 2026 general county pages end-to-end across handover', async () => {
    // Generate 100 synthetic letter-only county links so the reader meets its statewide link and row floors.
    const counties = Array.from({ length: 100 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `Test${a}${b}`;
    });
    const list2024 = counties
      .map((c) => `<a href="complete_elex_2024_gen_cotwp_${c}.html">${c} County</a>`)
      .join('<br>');
    const list2026 = counties
      .map((c) => `<a href="complete_elex_2026_gen_cotwp_${c}.html">${c} County</a>`)
      .join('<br>');

    const routes = new Map<string, { readonly status: number; readonly body: string }>([
      [
        KS_IKE_LAB_RESULTS_INDEX_URL,
        {
          status: 200,
          body: '<a href="complete_elex_2026_gen_cotwp_list.html">County and Township</a>',
        },
      ],
      [KS_IKE_LAB_2024_LIST_URL, { status: 200, body: list2024 }],
      [KS_IKE_LAB_2026_GEN_LIST_URL, { status: 200, body: list2026 }],
    ]);

    for (const c of counties) {
      routes.set(`https://www.ike-lab.com/complete_elex_2024_gen_cotwp_${c}.html`, {
        status: 200,
        body: `
          <h1>2024 General - County and Township Elections - ${c} County</h1>
          <h2>County Races</h2>
          <h4>Attorney</h4><br>Alice Alpha (R): 1,200*<br>
          <h4>Clerk</h4><br>Bob Beta (R): 1,250*<br>
          <h4>County Commission - District 2</h4><br>Carol Gamma (R): 450*<br>
          <h4>County Commission - District 3</h4><br>David Delta (D): 460*<br>
          <h4>Register of Deeds</h4><br>Eve Epsilon (R): 1,190*<br>
          <h4>Sheriff</h4><br>Frank Zeta (R): 1,300*<br>
          <h4>Treasurer</h4><br>Grace Eta (R): 1,210*<br>
        `,
      });
      routes.set(`https://www.ike-lab.com/complete_elex_2026_gen_cotwp_${c}.html`, {
        status: 200,
        body: `
          <h1>2026 General - County and Township Elections - ${c} County</h1>
          <h2>County Races</h2>
          <h4>County Commission - District 1</h4><br>Henry Theta (R): 500*<br>
          <h4>County Commission - District 2</h4><br>Irene Iota (D): 510*<br>
        `,
      });
    }

    const readBefore = await readKsIkeLabCountyOfficers(fakeCtx('2027-01-10', routes));
    expect(readBefore.kind).toBe('ok');
    if (readBefore.kind === 'ok') {
      // 100 counties * 7 2024 winners = 700; 2026 winners held until 2027-01-11.
      expect(readBefore.rows).toHaveLength(700);
      expect(readBefore.rows.some((r) => r.seat === 'District 1')).toBe(false);
    }

    const readAfter = await readKsIkeLabCountyOfficers(
      fakeCtx(KS_COUNTY_2026_HANDOVER_DATE, routes),
    );
    expect(readAfter.kind).toBe('ok');
    if (readAfter.kind === 'ok') {
      // 100 counties * (7 2024 + 1 new District 1; District 2 replaced by 2026 winner) = 800.
      expect(readAfter.rows).toHaveLength(800);
      const c1d1 = readAfter.rows.find(
        (r) => r.unit.name === 'TestAA County' && r.seat === 'District 1',
      );
      const c1d2 = readAfter.rows.find(
        (r) => r.unit.name === 'TestAA County' && r.seat === 'District 2',
      );
      expect(c1d1?.holder?.full).toBe('Henry Theta');
      expect(c1d1?.termStart).toBe(KS_COUNTY_2026_HANDOVER_DATE);
      expect(c1d1?.termEnd).toBe('2031-01-13');
      expect(c1d2?.holder?.full).toBe('Irene Iota');
      expect(c1d2?.party).toBe('D');
      expect(c1d2?.termStart).toBe(KS_COUNTY_2026_HANDOVER_DATE);
      expect(c1d2?.termEnd).toBeNull();
    }
  });

  it('tracks all verified 2024/2026 overlap county races', () => {
    expect(
      KS_2024_OFFICES_RE_ELECTED_IN_2026.has('Reno County|County Commissioner|District 4'),
    ).toBe(true);
    expect(
      KS_2024_OFFICES_RE_ELECTED_IN_2026.has('Russell County|County Commissioner|District 4'),
    ).toBe(true);
    expect(
      KS_2024_OFFICES_RE_ELECTED_IN_2026.has('Russell County|County Commissioner|District 5'),
    ).toBe(true);
    expect(
      KS_2024_OFFICES_RE_ELECTED_IN_2026.has('Atchison County|County Commissioner|District 2'),
    ).toBe(true);
    expect(KS_2024_OFFICES_RE_ELECTED_IN_2026.size).toBe(34);
  });
});
