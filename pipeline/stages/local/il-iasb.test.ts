import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  iasbBoard,
  iasbIndex,
  iasbKey,
  iasbUrl,
  readIasbPage,
} from '../../sources/state-local-rosters/il-iasb.ts';
import {
  IasbState,
  iasbHoldings,
  iasbQueue,
  iasbTargets,
  pendingIasb,
  rotateIasb,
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
  it('retains precisely seven board roles, never district staff or contacts', () => {
    const html = roster();
    const members = iasbBoard(html, district, host);
    expect(members).toHaveLength(7);
    expect(members?.[2]).toEqual({ position: 'Board Secretary', name: names[2] });
    expect(JSON.stringify(members)).not.toMatch(/@|Staff|Recording|Superintendent/);
    for (const bad of [
      html.slice(0, -20),
      html.replace('Board Member', 'Student Board Member'),
      html.replace('Board Secretary', 'District Secretary'),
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
  it('requires a unique menu and agency name, exclusive host, LEA identifier and exact seven-seat office', () => {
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
    for (const change of [{ name: 'Another SD 123' }, { website: 'https://other.test' }]) {
      const extra = { ...lea, leaid: '1700999', ...change };
      expect(
        iasbTargets(
          input,
          {
            ...agencies,
            directory: new Map([
              [lea.leaid, lea],
              [extra.leaid, extra],
            ]),
          },
          [district],
        ),
      ).toEqual([]);
    }
  });
  it('requires a unique Census or CCD alias and retains all qualifiers and number suffixes', () => {
    expect(iasbKey('Example THSD 123')).toBe(iasbKey('Example Township High School District 123'));
    expect(iasbKey('Example SD 123-U')).toBe(iasbKey('Example SD 123U'));
    expect(iasbKey('Example SD 123-U')).not.toBe(iasbKey('Example SD 123'));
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
});
