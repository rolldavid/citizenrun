import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  iasbBoard,
  iasbDistrictNumber,
  iasbDivisionEntries,
  iasbDivisions,
  iasbDivisionUrl,
  iasbIndex,
  iasbKey,
  iasbUrl,
  readIasbPage,
  type IasbDirectoryEntry,
} from '../../sources/state-local-rosters/il-iasb.ts';
import {
  IASB_DISTRICT_ALIASES,
  IasbState,
  iasbHoldings,
  iasbQueue,
  iasbTargets,
  pendingIasb,
  rotateIasb,
  type UnitLocation,
} from './il-iasb.ts';

const district = 'Example SD 123',
  host = 'example-school.test',
  today = '2026-12-20',
  at = today + 'T04:00:00.000Z';
const names = [
  'Avery Sample',
  'Casey Example',
  'Jordan Fixture',
  'Remy Example',
  'Skyler Sample',
  'Lee Fixture',
  'Parker Test',
];
const roles = ['President', 'Vice President', 'Secretary', 'Member', 'Member', 'Member', 'Member'];
const line = (name: string, role: string) => '<tr><td>' + name + '</td><td>' + role + '</td></tr>';
function roster(label = district) {
  return (
    '<html><head><title>Search Result Styleguide</title></head><body>' +
    '<div id="search-results"><div class="span7"><b><div>' +
    label +
    '</div></b>omit@example.org<a href="http://www.' +
    host +
    '/">Website</a></div></div>' +
    '<table class="borderJumpFull"><thead><tr><td>Name</td><td>Position</td></tr></thead><tbody>' +
    line('Staff Example', 'Recording Secretary') +
    line('District Example', 'Superintendent') +
    names.map((n, i) => line(n, 'Board ' + (roles[i] ?? ''))).join('') +
    '</tbody></table></body></html>'
  );
}
const unit = jurisdiction('census:990107', {
  state: 'IL',
  kind: 'school_district',
  name: 'Example School District 123',
  census_id: '990107',
  census_active: true,
});
const board = office('il-example-school-board', {
  title: unit.name + ' Board of Education',
  office_type_id: 'school-board',
  jurisdiction_key: unit.source_key,
  district_key: 'tiger:unsd:1700123',
  seats: 7,
  body_size: 7,
  partisan: false,
});
const ref = officeRef(board.slug, {
  jurisdiction_kind: 'school_district',
  jurisdiction_key: unit.source_key,
  district_key: board.district_key,
  office_type_id: 'school-board',
  template_key: 'board-of-education',
  seats: 7,
  body_size: 7,
  template_seats: 7,
  schedule: 'il_consolidated',
  track_set: 'il_consolidated_nonpartisan',
  partisan: false,
});
const lea = {
  leaid: '1700123',
  fips: '17',
  website: 'https://' + host,
  name: district,
  status: 1,
  leaType: 1,
  charter: false,
  gradeLow: null,
  gradeHigh: null,
};
const agencies = { directory: new Map([[lea.leaid, lea]]), byPid6: new Map([['990107', lea]]) };
const blocked = new Set<string>();
const input = {
  units: new Map([[unit.source_key, unit]]),
  records: new Map([[board.slug, board]]),
  refs: [ref],
  blocked,
};
const target = { district, host, lea: lea.leaid, slug: board.slug };
const targets = [target];
type Options = Parameters<typeof rotateIasb>[0];
type State = NonNullable<Options['previous']>;
const options: Options = {
  today,
  at,
  targets,
  previous: null,
  blocked,
  page: (d) => Promise.resolve({ kind: 'ok', html: roster(d) }),
  save: (s) => {
    IasbState.parse(s);
    return Promise.resolve();
  },
};

describe('IASB membership directory', () => {
  it('accepts a complete search menu and uses only unambiguous published district names', () => {
    const menu =
      '<html><head><title>District Search</title></head><body>IASB Membership Directory<select name="C_3_1$ValueDropDownList0"><option>Please Select</option>' +
      Array.from(
        { length: 849 },
        (_, i) =>
          '<option value="Example SD ' + String(i) + '">Example SD ' + String(i) + '</option>',
      ).join('') +
      '</select></body></html>';
    expect(iasbIndex(menu)).toHaveLength(849);
    for (const bad of [
      menu.replace('value="Example', 'value="Other'),
      menu.replaceAll('SD 849', 'SD 848').replaceAll('SD 848', 'SD 847'),
      menu.slice(0, -14),
      menu.replace('Please Select', 'Districts'),
    ])
      expect(iasbIndex(bad)).toBeNull();
    expect(iasbUrl(district)).toBe(
      'https://iasb.netforument.com/eweb/DynamicPage.aspx?webcode=DistrictSearchResult&org_name=Example+SD+123',
    );
    expect(() => iasbUrl('https://fake.test/42')).toThrow();
  });
  it('retains six or seven board roles, excludes staff including interim superintendents, and drops invalid pages', () => {
    const html = roster();
    const members = iasbBoard(html, district, host);
    expect(members).toHaveLength(7);
    expect(members?.[2]).toEqual({ position: 'Board Secretary', name: names[2] });
    expect(JSON.stringify(members)).not.toMatch(/@|Staff|Recording|Superintendent/);

    // Six sitting members on a seven-seat board represent a valid board with one vacancy.
    const sixMemberHtml = html.replace(line(names[6] ?? '', 'Board Member'), '');
    const sixMembers = iasbBoard(sixMemberHtml, district, host);
    expect(sixMembers).toHaveLength(6);
    expect(sixMembers?.some((m) => m.position === 'Board President')).toBe(true);

    // Additional staff titles (Interim/Acting/Associate/Deputy/Co-Superintendent, CSBO)
    // and non-board District Secretary are excluded without failing the board parse.
    const staffHeavyHtml = html
      .replace('Board Secretary', 'District Secretary')
      .replace(
        '<tbody>',
        '<tbody>' +
          line('Pat Interim', 'Interim Superintendent') +
          line('Robin Acting', 'Acting Superintendent') +
          line('Taylor Assoc', 'Associate Superintendent') +
          line('Morgan Deputy', 'Deputy Superintendent') +
          line('Jamie Co', 'Co-Superintendent') +
          line('Alex Finance', 'Chief School Business Official'),
      );
    const staffFiltered = iasbBoard(staffHeavyHtml, district, host);
    expect(staffFiltered).toHaveLength(6);
    expect(JSON.stringify(staffFiltered)).not.toMatch(
      /Interim|Acting|Assoc|Deputy|Finance|District Secretary|Superintendent/,
    );

    // Titles like Dr. and generational suffixes like Jr. / V are preserved cleanly.
    const titledHtml = html
      .replace(names[0] ?? '', 'Dr. Avery Sample')
      .replace(names[1] ?? '', 'Casey Example, Jr.')
      .replace(names[3] ?? '', 'Remy Example, V');
    expect(iasbBoard(titledHtml, district, host)).toHaveLength(7);

    // When host is null (missing or changed website), ZIP5 verification still guards the page.
    const zipHtml =
      '<html><head><title>Search Result Styleguide</title></head><body>' +
      '<div id="search-results"><div class="span7"><b><div>' +
      district +
      '</div></b>100 Main St<br>Exampleton,  IL 60120-6543<br>' +
      'Phone: (555)000-0000<div>Web Site:<a href="http://new-site.test/">Website</a></div></div></div>' +
      '<table class="borderJumpFull"><thead><tr><td>Name</td><td>Position</td></tr></thead><tbody>' +
      names.map((n, i) => line(n, 'Board ' + (roles[i] ?? ''))).join('') +
      '</tbody></table></body></html>';
    expect(iasbBoard(zipHtml, district, { host: null, zip5: '60120' })).toHaveLength(7);
    expect(iasbBoard(zipHtml, district, { host: null, zip5: '60199' })).toBeNull();
    expect(
      iasbBoard(zipHtml.replace('http://new-site.test/', 'http://user@new-site.test/'), district, {
        host: null,
        zip5: '60120',
      }),
    ).toBeNull();

    const fiveMemberHtml = sixMemberHtml.replace(line(names[5] ?? '', 'Board Member'), '');
    for (const bad of [
      html.slice(0, -20),
      fiveMemberHtml,
      html.replace('Board President', 'District Secretary'),
      html.replace('Board Member', 'Student Board Member'),
      html.replace('Board Secretary', 'Board President'),
      html.replace('Board Secretary', 'Trustee 3'),
      html.replace('Jordan Fixture', 'Board Vacancy'),
      html.replace('Jordan Fixture', 'Remy Example'),
      html.replace('Jordan Fixture', 'omit@example.org'),
      html.replace('Jordan Fixture', '<span hidden>Jordan Fixture</span>'),
      html.replace('</tbody>', line('Extra Member', 'Board Member') + '</tbody>'),
      html.replace('123', '123A'),
      html.replace(host, host + '.other.test'),
      html.replace('http://www.', 'http://untrusted.test@www.'),
      html.replace('<body>', '<body><input type="password">'),
      html.replace('<body>', '<body><a>Terms of Use</a>'),
    ])
      expect(iasbBoard(bad, district, host)).toBeNull();
  });
  it('streams without a cache or redirects, stopping at refusals', async () => {
    const { ctx } = harness({}, new Date(at));
    const result = await readIasbPage(
      {
        fetcher: {
          ...ctx.fetcher,
          stream(req) {
            expect(req.transientStream).toBe(true);
            expect(req.followRedirect?.('https://other.test/')).toBe(false);
            return Promise.resolve({ kind: 'challenge' as const, status: 403 });
          },
        },
      },
      district,
    );
    expect(result).toEqual({ kind: 'hold' });
  });
  it('requires a unique menu and agency name, LEA identifier and exact seven-seat office, with optional host', () => {
    expect(iasbTargets(input, agencies, [district])).toEqual(targets);
    for (const choices of [[district, 'EXAMPLE SD 123'], ['Example HSD 123'], ['Example SD 123A']])
      expect(iasbTargets(input, agencies, choices)).toEqual([]);
    expect(iasbTargets({ ...input, refs: [ref, ref] }, agencies, [district])).toEqual([]);
    for (const change of [{ placeholder: true }, { seats: 6 }, { partisan: true }])
      expect(
        iasbTargets(
          { ...input, records: new Map([[board.slug, { ...board, ...change }]]) },
          agencies,
          [district],
        ),
      ).toEqual([]);
    const wrong = 'tiger:unsd:1700456';
    expect(
      iasbTargets(
        {
          ...input,
          refs: [{ ...ref, district_key: wrong }],
          records: new Map([[board.slug, { ...board, district_key: wrong }]]),
        },
        agencies,
        [district],
      ),
    ).toEqual([]);
    // Competing agency with the same name rejects the match.
    const dupName = { ...lea, leaid: '1700999', website: 'https://other.test' };
    expect(
      iasbTargets(
        input,
        {
          ...agencies,
          directory: new Map([
            [lea.leaid, lea],
            [dupName.leaid, dupName],
          ]),
        },
        [district],
      ),
    ).toEqual([]);
    // Shared host or missing website does not drop a uniquely-named district; host becomes null.
    const sharedHost = { ...lea, leaid: '1700999', name: 'Another SD 123' };
    expect(
      iasbTargets(
        input,
        {
          ...agencies,
          directory: new Map([
            [lea.leaid, lea],
            [sharedHost.leaid, sharedHost],
          ]),
        },
        [district],
      ),
    ).toEqual([{ ...target, host: null }]);
    const noSite = { ...lea, website: null };
    expect(
      iasbTargets(
        input,
        { directory: new Map([[noSite.leaid, noSite]]), byPid6: new Map([['990107', noSite]]) },
        [district],
      ),
    ).toEqual([{ ...target, host: null }]);
  });
  it('requires a unique Census or CCD alias and retains all qualifiers and number suffixes', () => {
    expect(iasbKey('Example THSD 123')).toBe(iasbKey('Example Township High School District 123'));
    expect(iasbKey('Example SD 123-U')).toBe(iasbKey('Example SD 123U'));
    expect(iasbKey('Example SD 123 U')).toBe(iasbKey('Example SD 123U'));
    expect(iasbKey('Example SD 123-U')).not.toBe(iasbKey('Example SD 123'));
    expect(iasbDistrictNumber('Example SD 123 U')).toBe('123u');
    expect(iasbDistrictNumber('Example SD 123')).toBe('123');
    expect(iasbKey('Example SD 12.3')).not.toBe(iasbKey('Example SD 123'));
    expect(iasbKey('Example CCSD 123')).not.toBe(iasbKey('Example CUSD 123'));
    const renamed = (name: string) => {
      const a = { ...lea, name };
      return { directory: new Map([[a.leaid, a]]), byPid6: new Map([['990107', a]]) };
    };
    const alt = renamed('Exmple SD 123');
    expect(iasbTargets(input, alt, [district])).toEqual(targets);
    expect(iasbTargets(input, alt, [district, 'Exmple SD 123'])).toEqual([]);
    expect(iasbTargets(input, renamed('Exmple SD 123B'), [district])).toEqual([]);
    expect(iasbTargets(input, renamed('Exmple SD 124'), [district])).toEqual([]);
  });
  it('keeps district classes, geographic qualifiers and half numbers separate', () => {
    for (const [a, b] of [
      ['Example UD 7', 'Example Unit SD 7'],
      ['Example Unit District 7', 'Example USD 7'],
      ['Example Community Unit District 7A', 'Example CUSD 7A'],
      ['Example CUD 7A', 'Example CU 7A'],
      ['Example Cons SD 7', 'Example CSD 7'],
      ['Example Elem SD 7', 'Example ESD 7'],
      ['Example-Ridge SD 7', 'Example/Ridge District 7'],
      ['SD 7, Example County', 'SD 7 Example Co'],
      ['Example ESD 7-5', 'Example ESD 7.5'],
      ['Example School District 7-5', 'Example SD 7 1/2'],
      ['St. Charles CUSD 303', 'Saint Charles CUSD 303'],
      ['Alpha & Beta CUSD 7', 'Alpha and Beta CUSD 7'],
    ] as const)
      expect(iasbKey(a)).toBe(iasbKey(b));
    for (const [a, b] of [
      ['Example SD 7-5', 'Example SD 75'],
      ['Example SD 7-5', 'Example SD 7'],
      ['Example SD 7-3', 'Example SD 7.3'],
      ['Example Unit SD 7', 'Example CU 7'],
      ['Example U 7', 'Example CU 7'],
      ['Example CUD 7', 'Example CUD 7A'],
      ['Example Elem SD 7', 'Example SD 7'],
      ['Example CSD 7', 'Example CCSD 7'],
      ['Example/Ridge SD 7', 'Example SD 7'],
      ['SD 7, Example County', 'SD 7, Other County'],
    ] as const)
      expect(iasbKey(a)).not.toBe(iasbKey(b));
  });
  it('keeps the exact new menu spelling and rejects competing aliases', () => {
    const alias = 'Example District 123';
    const other = { ...lea, leaid: '1700999', name: alias, website: 'https://other.test' };
    expect(iasbTargets(input, agencies, [alias])).toEqual([{ ...target, district: alias }]);
    expect(iasbTargets(input, agencies, [alias, district])).toEqual([]);
    expect(
      iasbTargets(
        input,
        { ...agencies, directory: new Map([...agencies.directory, [other.leaid, other]]) },
        [alias],
      ),
    ).toEqual([]);
    expect(iasbBoard(roster(alias), alias, host)).toHaveLength(7);
    expect(iasbBoard(roster(), alias, host)).toBeNull();
    expect(iasbBoard(roster(alias), alias, 'other.test')).toBeNull();
  });
  it('preserves proof day across temporary errors, defers to local sources, and withdraws changed lists', async () => {
    const { state } = await rotateIasb(options);
    const found = iasbHoldings(state, targets, blocked, at);
    expect(found).toHaveLength(7);
    expect(found[0]).toMatchObject({
      name: names[0],
      since: null,
      termEnd: null,
      officeKey: target.slug,
      proof: {
        source_url: iasbUrl(district),
        checked_at: at,
        quote: 'Avery Sample Board President',
      },
    });
    expect(iasbHoldings(state, targets, new Set([target.slug]), at)).toEqual([]);
    expect(iasbHoldings(state, [{ ...target, host: 'other.test' }], blocked, at)).toEqual([]);
    const later = {
      ...options,
      previous: state,
      today: '2026-12-26',
      at: '2026-12-26T03:00:00.000Z',
    };
    const temp = await rotateIasb({ ...later, page: () => Promise.resolve({ kind: 'temporary' }) });
    expect(iasbHoldings(temp.state, targets, blocked, later.at)).toEqual(found);
    const receipts = new Map(temp.state.entries.map((r) => [r.slug, r]));
    expect(iasbQueue(later.today, targets, receipts, blocked)).toEqual([]);
    expect(iasbQueue('2026-12-27', targets, receipts, blocked)).toEqual(targets);
    expect(iasbHoldings(temp.state, targets, blocked, '2026-12-28T03:00:00.000Z')).toEqual([]);
    for (const page of [
      { kind: 'hold' },
      { kind: 'removed' },
      { kind: 'ok', html: roster().replace('Board President', 'Vacant') },
    ] as const) {
      const next = await rotateIasb({ ...later, page: () => Promise.resolve(page) });
      expect(iasbHoldings(next.state, targets, blocked, later.at)).toEqual([]);
    }
    const election = await rotateIasb({
      ...options,
      today: '2027-04-05',
      at: '2027-04-05T12:00:00.000Z',
    });
    expect(iasbHoldings(election.state, targets, blocked, '2027-04-06T03:00:00.000Z')).toEqual([]);
  });
  it('resumes after the wall-clock deadline but never reopens a transport or host stop', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      ...target,
      slug: 'district-' + String(i),
      district: 'Example SD ' + String(i),
    }));
    let clock = 0;
    const first = await rotateIasb({
      ...options,
      targets: many,
      clock: () => clock,
      page: (label) => {
        clock += 10 * 60 * 1000;
        return options.page(label);
      },
    });
    expect(first.attempted).toBe(4);
    expect(pendingIasb(today, first.state)).toBe(true);
    const later = today + 'T05:00:00.000Z';
    const next = await rotateIasb({ ...options, targets: many, at: later, previous: first.state });
    expect(next.attempted).toBe(8);
    expect(pendingIasb(today, next.state)).toBe(false);
    const placed = iasbHoldings(next.state, many, blocked, later);
    expect(placed).toHaveLength(84);
    expect(placed.filter((r) => r.proof.checked_at === at)).toHaveLength(28);
    for (const kind of ['temporary', 'hold'] as const) {
      const halted = await rotateIasb({
        ...options,
        targets: many,
        page: () => Promise.resolve({ kind }),
      });
      expect(halted.attempted).toBe(kind === 'hold' ? 0 : 3);
      expect(pendingIasb(today, halted.state)).toBe(false);
    }
  });
  it('fits a statewide queue while retaining the reviewed menu ceiling and same-day accounting', () => {
    const many = Array.from({ length: 905 }, (_, i) => ({
      ...target,
      slug: 'school-' + String(i),
    }));
    expect(iasbQueue(today, many, new Map(), blocked)).toHaveLength(900);
    const entries = new Map(
      many.slice(0, 140).map((t) => [t.slug, { ...t, tried: today, evidence: null }]),
    );
    const queued = iasbQueue(today, many, entries, blocked);
    expect(queued).toHaveLength(760);
    expect(queued.some((t) => entries.has(t.slug))).toBe(false);
  });
  it('checkpoints in tens and finishes a legacy 140-board pass without rereading districts', async () => {
    const many = Array.from({ length: 150 }, (_, i) => ({
      ...target,
      slug: 'office-' + String(i),
      district: 'Example SD ' + String(i),
    }));
    const saved: State[] = [];
    const first = await rotateIasb({
      ...options,
      targets: many,
      blocked: new Set(['office-0']),
      save: (s) => {
        saved.push(IasbState.parse(s));
        return Promise.resolve();
      },
      page: () => Promise.resolve({ kind: 'removed' }),
    });
    expect(first.attempted).toBe(149);
    const legacy: State = { ...first.state, entries: first.state.entries.slice(0, 140) };
    delete legacy.sweep;
    expect(pendingIasb(today, IasbState.parse(legacy))).toBe(true);
    expect(pendingIasb(today, { ...legacy, sweep: true })).toBe(false);
    expect(pendingIasb(today, { ...legacy, stopped: true })).toBe(false);
    const resumed = await rotateIasb({
      ...options,
      targets: many,
      blocked: new Set(['office-0']),
      previous: legacy,
      page: (label) => {
        expect(legacy.entries.some((e) => e.district === label)).toBe(false);
        return Promise.resolve({ kind: 'removed' });
      },
    });
    expect(resumed.attempted).toBe(9);
    expect(pendingIasb(today, resumed.state)).toBe(false);
    const checkpoint = saved[0];
    if (!checkpoint) throw Error('checkpoint');
    expect(checkpoint.complete).toBe(false);
    expect(checkpoint.entries).toHaveLength(10);
    expect(checkpoint.entries.some((e) => e.slug === 'office-0')).toBe(false);
    const replay = await rotateIasb({
      ...options,
      targets: many,
      previous: checkpoint,
      page: () => Promise.resolve({ kind: 'removed' }),
    });
    expect(replay.attempted).toBe(140);
    expect(replay.state.complete).toBe(true);
    expect(
      (await rotateIasb({ ...options, targets: many, previous: replay.state })).attempted,
    ).toBe(0);
    const entries = new Map(checkpoint.entries.map((e) => [e.slug, e]));
    const plan = iasbQueue('2026-12-28', many, entries, blocked);
    expect(entries.has(plan[0]?.slug ?? '')).toBe(true);
    expect(entries.has(plan[1]?.slug ?? '')).toBe(false);
    const challenge = await rotateIasb({
      ...options,
      targets: many,
      page: () => Promise.resolve({ kind: 'hold' }),
    });
    expect(challenge.state.stopped).toBe(true);
    expect(challenge.attempted).toBe(0);
  });

  it('parses the division dropdown and division directory cards without retaining street or phone fields', () => {
    const divisions = Array.from(
      { length: 21 },
      (_, i) => `Division ${String.fromCharCode(65 + i)}`,
    );
    const menu =
      '<html><head><title>District Search</title></head><body>IASB Membership Directory' +
      '<select name="C_4_1$ValueDropDownList0"><option value="Please Select">Please Select</option>' +
      divisions.map((d) => `<option value="${d}">${d}</option>`).join('') +
      '</select></body></html>';
    expect(iasbDivisions(menu)).toEqual(divisions);
    expect(iasbDivisions(menu.replace('Division A', 'Division 1'))).toBeNull();
    expect(iasbDivisionUrl('Abe Lincoln')).toBe(
      'https://iasb.netforument.com/eweb/DynamicPage.aspx?webcode=ChpResults&chp_name=Abe+Lincoln',
    );

    const card = (name: string, city: string, zip: string, siteHref?: string) =>
      '<div class="span7"><b><a href="DynamicPage.aspx?webcode=DistrictSearchResult&org_name=' +
      name +
      '"><div>' +
      name +
      '</div></a></b>123 Main St<br>' +
      city +
      ',  IL ' +
      zip +
      '-1234<br>Phone: (555)123-4567' +
      (siteHref ? `<div>Web Site:<a href="${siteHref}">${siteHref}</a></div>` : '') +
      '</div>';
    const divHtml =
      '<html><head><title>Search Results Styleguide</title></head><body><div id="search-results">' +
      '<div class="span7"><h4 class="media-heading">Kishwaukee Division Member Districts</h4></div>' +
      card('Central A & M CUD 21', 'Assumption', '62510', 'http://www.camraiders.test') +
      // Identical duplicate within the same division is deduplicated cleanly.
      card('Central A & M CUD 21', 'Assumption', '62510', 'http://www.camraiders.test') +
      card('No Site SD 99', 'Hebron', '60034') +
      '</div></body></html>';
    const entries = iasbDivisionEntries(divHtml, 'Kishwaukee');
    expect(entries).toEqual([
      {
        district: 'Central A & M CUD 21',
        city: 'Assumption',
        zip5: '62510',
        host: 'camraiders.test',
      },
      {
        district: 'No Site SD 99',
        city: 'Hebron',
        zip5: '60034',
        host: null,
      },
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/123 Main|1234|555/);
    // Wrong division heading or conflicting duplicate card returns null.
    expect(iasbDivisionEntries(divHtml, 'DuPage')).toBeNull();
    expect(
      iasbDivisionEntries(
        divHtml.replace(
          '</div></body>',
          card('No Site SD 99', 'Othertown', '60099') + '</div></body>',
        ),
        'Kishwaukee',
      ),
    ).toBeNull();
  });

  it('matches by district number + ZIP, then district number + city, and refuses mismatched numbers in the same town', () => {
    function makeDistrict(
      pid6: string,
      leaid: string,
      slug: string,
      censusName: string,
      ccdName: string,
      website: string | null = null,
    ) {
      const u = jurisdiction(`census:${pid6}`, {
        state: 'IL',
        kind: 'school_district',
        name: censusName,
        census_id: pid6,
        census_active: true,
      });
      const districtKey = `tiger:unsd:${leaid}`;
      const b = office(slug, {
        title: `${u.name} Board of Education`,
        office_type_id: 'school-board',
        jurisdiction_key: u.source_key,
        district_key: districtKey,
        seats: 7,
        body_size: 7,
        partisan: false,
      });
      const r = officeRef(slug, {
        jurisdiction_kind: 'school_district',
        jurisdiction_key: u.source_key,
        district_key: districtKey,
        office_type_id: 'school-board',
        template_key: 'board-of-education',
        seats: 7,
        body_size: 7,
        template_seats: 7,
        schedule: 'il_consolidated',
        track_set: 'il_consolidated_nonpartisan',
        partisan: false,
      });
      const a = { ...lea, leaid, name: ccdName, website };
      return { u, b, r, a };
    }

    // 1) Matched by district number + ZIP5 (name differs, CCD has no website)
    const byZip = makeDistrict(
      '990201',
      '1700201',
      'il-zip-board',
      'OAKVILLE COMMUNITY CONSOLIDATED SCHOOL DISTRICT 46',
      'Oakville CCSD 46',
      null,
    );
    // 2) Matched by district number + city (ZIP differs, IASB host differs from CCD)
    const byCity = makeDistrict(
      '990202',
      '1700202',
      'il-city-board',
      'AURORA WEST UNIT SCHOOL DISTRICT 129',
      'Aurora West USD 129',
      'https://old-aurora.test',
    );
    // 3) Same town trap: two districts in Riverton with DIFFERENT numbers (27 vs 404).
    //    Only #27 is in our units, only #404 is in the IASB menu -> MUST NOT MATCH!
    const sameTown = makeDistrict(
      '990203',
      '1700203',
      'il-riverton-27',
      'RIVERTON ELEMENTARY SCHOOL DISTRICT 27',
      'Riverton ESD 27',
      'https://riverton27.test',
    );
    // 4) Suffix mismatch in the same town & ZIP: 88 vs 88A -> MUST NOT MATCH!
    const suffixTrap = makeDistrict(
      '990204',
      '1700204',
      'il-crest-88',
      'CREST SCHOOL DISTRICT 88',
      'Crest SD 88',
      null,
    );

    const items = [byZip, byCity, sameTown, suffixTrap];
    const multiInput = {
      units: new Map(items.map((x) => [x.u.source_key, x.u])),
      records: new Map(items.map((x) => [x.b.slug, x.b])),
      refs: items.map((x) => x.r),
      blocked,
    };
    const multiAgencies = {
      directory: new Map(items.map((x) => [x.a.leaid, x.a])),
      byPid6: new Map(items.map((x) => [x.u.census_id ?? '', x.a])),
    };
    const locations = new Map<string, UnitLocation>([
      ['990201', { city: 'OAKVILLE', zip: '60030' }],
      ['990202', { city: 'AURORA', zip: '60507' }],
      ['990203', { city: 'RIVERTON', zip: '62656' }],
      ['990204', { city: 'CREST HILL', zip: '60435' }],
    ]);
    const dirEntries: IasbDirectoryEntry[] = [
      { district: 'Comm Cons SD 46', city: 'Grayslake', zip5: '60030', host: 'ccsd46.test' },
      { district: 'West Aurora USD 129', city: 'Aurora', zip5: '60506', host: 'sd129.test' },
      // Same town + same ZIP as Riverton ESD 27, but DIFFERENT district number (404 vs 27)!
      { district: 'Riverton CHSD 404', city: 'Riverton', zip5: '62656', host: 'riverton404.test' },
      // Same town + same ZIP as Crest SD 88, but suffix 88A vs 88!
      { district: 'Crest SD 88A', city: 'Crest Hill', zip5: '60435', host: 'crest88a.test' },
    ];

    const matched = iasbTargets(multiInput, multiAgencies, dirEntries, locations);
    expect(matched).toEqual([
      {
        slug: 'il-zip-board',
        district: 'Comm Cons SD 46',
        lea: '1700201',
        host: null,
        city: 'Grayslake',
        zip5: '60030',
      },
      {
        slug: 'il-city-board',
        district: 'West Aurora USD 129',
        lea: '1700202',
        host: null,
        city: 'Aurora',
        zip5: '60506',
      },
    ]);

    // Ambiguous (number + ZIP) collision across two IASB districts refuses both.
    const dupZip: IasbDirectoryEntry[] = [
      { district: 'Comm Cons SD 46', city: 'Grayslake', zip5: '60030', host: null },
      { district: 'Oakville Grade SD 46', city: 'Grayslake', zip5: '60030', host: null },
    ];
    expect(iasbTargets(multiInput, multiAgencies, dupZip, locations)).toEqual([]);

    // Ambiguous (number + city) collision across two IASB districts refuses both.
    const dupCity: IasbDirectoryEntry[] = [
      { district: 'West Aurora USD 129', city: 'Aurora', zip5: '60506', host: null },
      { district: 'Aurora West Side SD 129', city: 'Aurora', zip5: '60504', host: null },
    ];
    expect(iasbTargets(multiInput, multiAgencies, dupCity, locations)).toEqual([]);
  });

  it('resolves all verified irregular IASB menu aliases while still enforcing district-number confirmation', () => {
    const aliasCases: readonly (readonly [string, string, string, string])[] = [
      [
        'A-C Central CUSD 262',
        '1700105',
        'ASHLAND-CHANDLERVILLE COMMUNITY UNIT SCHOOL DISTRICT 262',
        'A-C Central CUSD 262',
      ],
      [
        'Bismarck Henning CUSD 1',
        '1706390',
        'BISMARCK COMMUNITY UNIT SCHOOL DISTRICT 1',
        'Bismarck Henning CUSD',
      ],
      [
        'CCSD 89',
        '1740500',
        'GLEN ELLYN COMMUNITY CONSOLIDATED SCHOOL DISTRICT 89',
        'Glen Ellyn CCSD 89',
      ],
      [
        'Community HSD 117',
        '1703870',
        'ANTIOCH COMMUNITY HIGH SCHOOL DISTRICT 117',
        'Antioch CHSD 117',
      ],
      ['Cook County SD 130', '1706510', 'BLUE ISLAND SCHOOL DISTRICT 130', 'Blue Island SD 130'],
      ['Cook County SD 154', '1738910', 'THORNTON SCHOOL DISTRICT 154', 'Thornton SD 154'],
      [
        'Glenbrook High School District 225',
        '1729010',
        'NORTHFIELD TOWNSHIP HIGH SCHOOL DISTRICT 225',
        'Northfield Twp HSD 225',
      ],
      ['Harlem SD 122', '1718240', 'HARLEM UNIT SCHOOL DISTRICT 122', 'Harlem UD 122'],
      ['Kell CCSD C2', '1720910', 'KELL CONSOLIDATED SCHOOL DISTRICT 2', 'Kell Cons SD 2'],
      [
        'Kenilworth SD 38 (The Joseph Sears School)',
        '1720970',
        'KENILWORTH SCHOOL DISTRICT 38',
        'Kenilworth SD 38',
      ],
      [
        'Mazon-Verona-Kinsman ESD 2C',
        '1725190',
        'MAZON VERONA KINSMAN COMMUNITY UNIT DISTRICT 2',
        'Mazon-Verona-Kinsman ESD 2C',
      ],
      [
        'Park Ridge-Niles SD 64',
        '1730840',
        'PARK RIDGE COMMUNITY CONSOLIDATED DISTRICT 64',
        'Park Ridge CCSD 64',
      ],
      [
        'Salt Fork SD 512',
        '1701418',
        'SALT FORK COMMUNITY UNIT SCH DIST 512',
        'Salt Fork CUSD 512',
      ],
      [
        'School District U-46',
        '1713710',
        'SCHOOL DISTRICT U-46 (ELGIN AREA)',
        'Elgin Area Unit District 46',
      ],
      ['SD 45, DuPage County', '1740350', 'VILLA PARK SCHOOL DISTRICT 45', 'Villa Park SD 45'],
      ['Vienna HSD 13-3', '1740290', 'VIENNA TOWNSHIP HIGH SCHOOL DISTRICT 13-3', 'Vienna HSD 133'],
      ['Washington SD 50', '1741010', 'DISTRICT 50 SCHOOLS', 'District 50 Schools'],
      [
        'Wheaton Warrenville CUSD 200',
        '1742180',
        'COMMUNITY UNIT SCHOOL DISTRICT 200',
        'District 200',
      ],
    ];
    expect(aliasCases.length).toBe(IASB_DISTRICT_ALIASES.size);
    for (const [menuName, leaid, censusName, ccdName] of aliasCases) {
      expect(IASB_DISTRICT_ALIASES.get(menuName)).toBe(leaid);
      const pid6 = '99' + leaid.slice(-4);
      const slug = `il-alias-${leaid}`;
      const u = jurisdiction(`census:${pid6}`, {
        state: 'IL',
        kind: 'school_district',
        name: censusName,
        census_id: pid6,
        census_active: true,
      });
      const districtKey = `tiger:unsd:${leaid}`;
      const b = office(slug, {
        title: `${u.name} Board of Education`,
        office_type_id: 'school-board',
        jurisdiction_key: u.source_key,
        district_key: districtKey,
        seats: 7,
        body_size: 7,
        partisan: false,
      });
      const r = officeRef(slug, {
        jurisdiction_kind: 'school_district',
        jurisdiction_key: u.source_key,
        district_key: districtKey,
        office_type_id: 'school-board',
        template_key: 'board-of-education',
        seats: 7,
        body_size: 7,
        template_seats: 7,
        schedule: 'il_consolidated',
        track_set: 'il_consolidated_nonpartisan',
        partisan: false,
      });
      const a = { ...lea, leaid, name: ccdName, website: null };
      const res = iasbTargets(
        {
          units: new Map([[u.source_key, u]]),
          records: new Map([[b.slug, b]]),
          refs: [r],
          blocked,
        },
        { directory: new Map([[a.leaid, a]]), byPid6: new Map([[pid6, a]]) },
        [menuName],
      );
      expect(res).toEqual([{ slug, district: menuName, lea: leaid, host: null }]);
    }

    // Even an alias entry refuses if the federal names carry a different district number.
    const badAliasUnit = jurisdiction('census:999999', {
      state: 'IL',
      kind: 'school_district',
      name: 'WRONG DISTRICT 999',
      census_id: '999999',
      census_active: true,
    });
    const badBoard = office('il-wrong-225', {
      title: `${badAliasUnit.name} Board of Education`,
      office_type_id: 'school-board',
      jurisdiction_key: badAliasUnit.source_key,
      district_key: 'tiger:unsd:1729010',
      seats: 7,
      body_size: 7,
      partisan: false,
    });
    const badRef = officeRef(badBoard.slug, {
      jurisdiction_kind: 'school_district',
      jurisdiction_key: badAliasUnit.source_key,
      district_key: badBoard.district_key,
      office_type_id: 'school-board',
      template_key: 'board-of-education',
      seats: 7,
      body_size: 7,
      template_seats: 7,
      schedule: 'il_consolidated',
      track_set: 'il_consolidated_nonpartisan',
      partisan: false,
    });
    const badLea = { ...lea, leaid: '1729010', name: 'Wrong SD 999', website: null };
    expect(
      iasbTargets(
        {
          units: new Map([[badAliasUnit.source_key, badAliasUnit]]),
          records: new Map([[badBoard.slug, badBoard]]),
          refs: [badRef],
          blocked,
        },
        { directory: new Map([[badLea.leaid, badLea]]), byPid6: new Map([['999999', badLea]]) },
        ['Glenbrook High School District 225'],
      ),
    ).toEqual([]);
  });

  it('places six sitting members when a seven-seat board has one vacancy and an interim superintendent', async () => {
    const vacantHtml = roster()
      .replace(line(names[6] ?? '', 'Board Member'), '')
      .replace('Superintendent', 'Interim Superintendent');
    const { state } = await rotateIasb({
      ...options,
      page: () => Promise.resolve({ kind: 'ok', html: vacantHtml }),
    });
    const placed = iasbHoldings(state, targets, blocked, at);
    expect(placed).toHaveLength(6);
    expect(placed.some((h) => /Interim|Superintendent/.test(h.name))).toBe(false);
  });

  it('guards ZIP5 alignment for null-host entries while keeping legacy host-verified entries aligned', async () => {
    const zipTarget = { ...target, host: null, city: 'Exampleton', zip5: '60120' };
    const zipHtml =
      '<html><head><title>Search Result Styleguide</title></head><body>' +
      '<div id="search-results"><div class="span7"><b><div>' +
      district +
      '</div></b>100 Main St<br>Exampleton,  IL 60120-6543<br></div></div>' +
      '<table class="borderJumpFull"><thead><tr><td>Name</td><td>Position</td></tr></thead><tbody>' +
      names.map((n, i) => line(n, 'Board ' + (roles[i] ?? ''))).join('') +
      '</tbody></table></body></html>';
    const { state } = await rotateIasb({
      ...options,
      targets: [zipTarget],
      page: () => Promise.resolve({ kind: 'ok', html: zipHtml }),
    });
    expect(iasbHoldings(state, [zipTarget], blocked, at)).toHaveLength(7);
    expect(iasbHoldings(state, [{ ...zipTarget, zip5: '60199' }], blocked, at)).toEqual([]);

    // Legacy host-verified entry without zip5 stays aligned when target gains zip5.
    const { state: legacyState } = await rotateIasb(options);
    expect(iasbHoldings(legacyState, [{ ...target, zip5: '60120' }], blocked, at)).toHaveLength(7);
  });
});
