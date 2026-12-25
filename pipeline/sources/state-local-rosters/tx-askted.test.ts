import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { texasBoardQueue } from '../../ops/collection/tx-boards.ts';
import { fakeFetcher } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { texasBoards } from '../tx-school-boards.ts';
import { ASK_URL, SCHOOL_URL, parseAskTed, readAskTed } from './tx-askted.ts';

const day = '2026-12-20';
const names = ['Taylor', 'Alex', 'Quinn', 'Cameron', 'Jordan', 'Jamie', 'Jessie'];
function fixture(board: (typeof texasBoards)[number]) {
  const d = board.name.toUpperCase() + ' ISD';
  const common = 'District Name,District Number,County Name,County Number,';
  const id = [d, "'" + board.district, board.countyName, "'" + board.county, ''].join(',');
  const head =
    common +
    'Role,Date Board Member Term Begins,Date Board Member Term Expires,Organization Type,Organization Name,Organization Number,Organization SubType,Charter Type,First Name,Last Name,Full Name,Phone,Email Address';
  const rows = names.map(
    (name, i) =>
      id +
      [
        i ? 'BOARD MEMBER' : 'BOARD PRESIDENT',
        i ? '05/2024' : '05/2026',
        '05/2027',
        'district',
        d,
        "'" + board.district,
        'INDEPENDENT',
        '',
        name,
        'Sample',
        name + ' Sample',
        'private',
        'private@example.org',
      ].join(','),
  );
  const people = [head, ...rows].join('\r\n');
  const campus = id + "INDEPENDENT,'" + board.tiger.slice(-7) + ',www.example.org,TX,Private';
  const sites = [
    common +
      'District Type,NCES District ID,District Web Page Address,District State,District Superintendent',
    campus,
    campus,
  ].join('\n');
  const district = jurisdiction(board.pid, {
    state: 'TX',
    name: board.name + ' Independent School District',
    kind: 'school_district',
    census_active: true,
  });
  const county = jurisdiction('census:999999', {
    state: 'TX',
    name: board.countyName,
    kind: 'county',
    census_active: true,
  });
  const countyRef = officeRef('tx-county', {
    jurisdiction_kind: 'county',
    jurisdiction_key: county.source_key,
    county_geoid: board.fips,
  });
  const fields = {
    jurisdiction_key: board.pid,
    district_key: board.tiger,
    office_type_id: 'school-board',
    seats: 7,
    body_size: 7,
    term_years: 3,
  };
  const o = office('tx-fixture', { ...fields, title: district.name + ' Board of Trustees' });
  const ref = officeRef(o.slug, {
    ...fields,
    jurisdiction_kind: 'school_district',
    county_geoid: board.fips,
    template_key: board.key,
    template_seats: 7,
  });
  return {
    people,
    sites,
    ref,
    model: { units: [district, county], refs: [ref, countyRef], offices: [o] },
  };
}

it('validates two independently evidenced boards without issuing or listing a person in the queue', () => {
  for (const b of texasBoards) {
    const { people, sites, model, ref } = fixture(b);
    const leads = parseAskTed(people, sites, day) ?? [];
    expect(leads[0]?.pending).toHaveLength(7);
    expect(leads[0]?.derivedSchedule).toEqual({ month: 'May', years: [2027] });
    const suffixed = parseAskTed(
      people.replace(
        ',Taylor,Sample,Taylor Sample,',
        ',Taylor,"Sample, Jr.","Taylor Sample, Jr.",',
      ),
      sites,
      day,
    );
    expect(suffixed?.[0]?.pending).toHaveLength(7);
    expect(leads[0]?.pending[0]).toMatchObject({
      start: '2026-05',
      end: '2027-05',
      role: 'BOARD PRESIDENT',
      source: ASK_URL,
    });
    expect(JSON.stringify(leads)).not.toMatch(/private|@/i);
    const queue = texasBoardQueue(model, leads);
    expect(queue[0]).toMatchObject({
      action: 'review-source-rights',
      office: ref.slug,
      verifiedPendingRights: 7,
      reportedHost: 'www.example.org',
      methodSource: b.source,
    });
    expect(JSON.stringify(queue)).not.toMatch(/sample|private|@|BOARD PRESIDENT/i);
    for (const change of [
      { template_seats: null },
      { term_years: 4 },
      { seats: 6 },
      { template_key: null },
    ]) {
      const refs = model.refs.map((r) => (r === ref ? { ...ref, ...change } : r));
      expect(texasBoardQueue({ ...model, refs }, leads)[0]?.verifiedPendingRights).toBe(0);
    }
  }
});

it('rejects ambiguous geography, duplicated roles and names, stale or boundary months and wrong fields', () => {
  const { people, sites, ref, model } = fixture(texasBoards[0]);
  for (const bad of [
    people.replace('Taylor Sample', 'Vacant'),
    people.replaceAll('Taylor', 'Alex'),
    people.replace('BOARD MEMBER', 'BOARD PRESIDENT'),
    people.replace('05/2026', '12/2026'),
    people.replace('05/2027', '05/2025'),
    people.replace('05/2027', ''),
    people.replace('INDEPENDENT', 'CHARTER'),
    people.replace('152909', '152930'),
    people.replace('Full Name', 'Phone'),
  ]) {
    expect(parseAskTed(bad, sites, day)?.[0]?.pending ?? []).toHaveLength(0);
  }
  expect(parseAskTed(people, sites, '2027-05-01')?.[0]?.pending).toHaveLength(0);
  expect(
    parseAskTed(people, sites.replace('www.example.org', 'other.org'), day)?.[0]?.website,
  ).toBeNull();
  expect(
    parseAskTed(people, sites.replaceAll('www.example.org', 'example.org/secret?token=x'), day)?.[0]
      ?.website,
  ).toBeNull();
  for (const bad of [
    sites.replace('4839870', '4800000'),
    sites.replace('LUBBOCK', 'OTHER'),
    sites.replace('INDEPENDENT', 'CHARTER'),
  ]) {
    const leads = parseAskTed(people, bad, day) ?? [];
    expect(leads[0]?.pending).toHaveLength(0);
    expect(texasBoardQueue(model, leads)[0]).toMatchObject({
      action: 'verify-geography',
      office: null,
    });
  }
  const leads = parseAskTed(people, sites, day) ?? [];
  expect(texasBoardQueue({ ...model, refs: [...model.refs, ref] }, leads)[0]?.office).toBeNull();
  expect(texasBoardQueue(model, [...leads, ...leads]).every((r) => !r.office)).toBe(true);
});

it('prioritizes dated, site-backed evidence for placeholders, without deriving seats or terms from row counts', () => {
  const { people, sites, model } = fixture(texasBoards[0]);
  const leads = parseAskTed(people, sites, day) ?? [];
  const d = leads[0];
  if (!d) throw Error('expected lead');
  const queue = texasBoardQueue(
    { ...model, offices: model.offices.map((o) => ({ ...o, placeholder: true })) },
    [{ ...d, id: '999999', nces: null }, d],
  );
  expect(queue.map((t) => t.action)).toEqual([
    'verify-site-and-election-method',
    'verify-geography',
  ]);
  expect(queue[0]?.verifiedPendingRights).toBe(0);
  expect(queue[0]).not.toHaveProperty('seats');
});

it('submits only the district board roles to the offered forms and stops at a changed destination', async () => {
  const { people, sites } = fixture(texasBoards[0]);
  const sources = await loadSources();
  for (const url of [ASK_URL, SCHOOL_URL])
    expect(sources.find((s) => s.url === url)).toMatchObject({
      state: 'TX',
      credit: false,
      fetch_class: 'adapter',
      schedule: { none: expect.any(String) },
    });
  const roles = [
    'PRESIDENT',
    'VICE-PRESIDENT',
    'SECRETARY',
    'ASSISTANT SECRETARY',
    'TREASURER',
    'MEMBER',
  ];
  const calls: string[] = [];
  let changed = false;
  const fetcher: Fetcher = {
    ...fakeFetcher(createMemoryBucket(), {}),
    async stream(req, consume) {
      const isStaff = req.url === ASK_URL;
      calls.push(req.url);
      expect(req.followRedirect?.('https://example.org')).toBe(false);
      const select =
        '<select multiple name="lstDistrictStaff">' +
        roles.map((r, i) => '<option value="' + String(i) + '">BOARD ' + r + '</option>').join('') +
        '<option value="99">OTHER</option></select>';
      const form =
        '<form method="post" action="' +
        (changed ? 'https://example.org/' : req.url) +
        '"><input type="hidden" name="__VIEWSTATE" value="test"><input type="hidden" name="private" value="skip">' +
        (isStaff ? select : '') +
        '<select name="ddlSortOrder"><option selected value="1">School Number</option></select><input type="submit" name="btnDownloadFile" value="Download File"></form>';
      const post = req.method === 'POST';
      if (post) {
        const params = new URLSearchParams(Buffer.from(req.body ?? []).toString());
        expect(params.has('private')).toBe(false);
        expect(params.getAll('lstDistrictStaff')).toEqual(
          isStaff ? ['0', '1', '2', '3', '4', '5'] : [],
        );
      }
      const bytes = Buffer.from(post ? (isStaff ? people : sites) : form);
      await consume(Readable.from([bytes]), {
        status: 200,
        contentType: post ? 'text/csv' : 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        bytes: bytes.length,
        finalUrl: req.url,
        status: 200,
        aborted: false,
      };
    },
  };
  expect((await readAskTed({ fetcher, today: day }))?.[0]?.pending).toHaveLength(7);
  expect(calls).toEqual([ASK_URL, ASK_URL, SCHOOL_URL, SCHOOL_URL]);
  changed = true;
  expect(await readAskTed({ fetcher, today: day })).toBeNull();
  expect(calls).toHaveLength(5);
});

it('extracts sitting trustees across all verified TX ISDs including 5- and 9-member boards, 4-year terms, and November elections', () => {
  const common = 'District Name,District Number,County Name,County Number,';
  const head =
    common +
    'Role,Date Board Member Term Begins,Date Board Member Term Expires,Organization Type,Organization Name,Organization Number,Organization SubType,Charter Type,First Name,Last Name,Full Name,Phone,Email Address';
  const row = (
    dName: string,
    dNum: string,
    cName: string,
    cNum: string,
    role: string,
    start: string,
    end: string,
    first: string,
    last: string,
  ) =>
    [
      dName,
      `'${dNum}`,
      cName,
      `'${cNum}`,
      role,
      start,
      end,
      'district',
      dName,
      `'${dNum}`,
      'INDEPENDENT',
      '',
      first,
      last,
      `${first} ${last}`,
      '555-0100',
      'private@example.org',
    ].join(',');

  // Five-member board with November 4-year terms (not in the 2-board hard list)
  const novRows = [
    row(
      'AUSTIN ISD',
      '227901',
      'TRAVIS COUNTY',
      '227',
      'BOARD PRESIDENT',
      '11/2024',
      '11/2028',
      'Morgan',
      'Vega',
    ),
    row(
      'AUSTIN ISD',
      '227901',
      'TRAVIS COUNTY',
      '227',
      'BOARD VICE-PRESIDENT',
      '11/2024',
      '11/2028',
      'Riley',
      'Chen',
    ),
    row(
      'AUSTIN ISD',
      '227901',
      'TRAVIS COUNTY',
      '227',
      'BOARD SECRETARY',
      '11/2026',
      '11/2030',
      'Casey',
      'Patel',
    ),
    row(
      'AUSTIN ISD',
      '227901',
      'TRAVIS COUNTY',
      '227',
      'BOARD MEMBER',
      '11/2026',
      '11/2030',
      'Devon',
      'Brooks',
    ),
    row(
      'AUSTIN ISD',
      '227901',
      'TRAVIS COUNTY',
      '227',
      'BOARD MEMBER',
      '11/2024',
      '11/2028',
      'Avery',
      'Kim',
    ),
  ];
  // Board with one vacant member seat: sitting trustees are still extracted while the vacant row is dropped.
  const partialRows = [
    row(
      'ROUND ROCK ISD',
      '246909',
      'WILLIAMSON COUNTY',
      '246',
      'BOARD PRESIDENT',
      '05/2024',
      '05/2027',
      'Sam',
      'Ortiz',
    ),
    row(
      'ROUND ROCK ISD',
      '246909',
      'WILLIAMSON COUNTY',
      '246',
      'BOARD MEMBER',
      '05/2024',
      '05/2027',
      'Drew',
      'Lane',
    ),
    row(
      'ROUND ROCK ISD',
      '246909',
      'WILLIAMSON COUNTY',
      '246',
      'BOARD MEMBER',
      '05/2024',
      '05/2027',
      'Vacant',
      'Seat',
    ),
  ];
  // Board with an invalid 5-year term on the president: rejected.
  const badTermRows = [
    row(
      'INVALID TERM ISD',
      '227902',
      'TRAVIS COUNTY',
      '227',
      'BOARD PRESIDENT',
      '05/2023',
      '05/2028',
      'Pat',
      'Ross',
    ),
    row(
      'INVALID TERM ISD',
      '227902',
      'TRAVIS COUNTY',
      '227',
      'BOARD MEMBER',
      '05/2024',
      '05/2027',
      'Lee',
      'Diaz',
    ),
  ];

  const people = [head, ...novRows, ...partialRows, ...badTermRows].join('\r\n');
  const sites = [
    common +
      'District Type,NCES District ID,District Web Page Address,District State,District Superintendent',
    "AUSTIN ISD,'227901,TRAVIS COUNTY,'227,INDEPENDENT,'4808940,www.austinisd.org,TX,Private",
    "ROUND ROCK ISD,'246909,WILLIAMSON COUNTY,'246,INDEPENDENT,'4838080,www.roundrockisd.org,TX,Private",
    "INVALID TERM ISD,'227902,TRAVIS COUNTY,'227,INDEPENDENT,'4808941,www.example.org,TX,Private",
  ].join('\n');

  const leads = parseAskTed(people, sites, day) ?? [];
  const austin = leads.find((d) => d.id === '227901');
  expect(austin?.nces).toBe('4808940');
  expect(austin?.pending).toHaveLength(5);
  expect(austin?.pending[0]).toMatchObject({
    name: 'Morgan Vega',
    role: 'BOARD PRESIDENT',
    start: '2024-11',
    end: '2028-11',
  });
  expect(JSON.stringify(austin)).not.toMatch(/private|555-0100|@/i);

  const roundRock = leads.find((d) => d.id === '246909');
  expect(roundRock?.pending.map((p) => p.name)).toEqual(['Sam Ortiz', 'Drew Lane']);

  const badTerm = leads.find((d) => d.id === '227902');
  expect(badTerm?.pending).toEqual([]);
});
