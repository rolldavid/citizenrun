import { describe, expect, it } from 'vitest';
import type { StatePerson } from './inputs.ts';
import {
  ambiguousJurisdictionFilers,
  filerNameVariants,
  givenNameRule,
  matchCandidateCommittees,
  nicknameHit,
  proposeLinks,
  recoverChangedPersonLinks,
  usedLinks,
} from './join.ts';
import type { LinkProposal } from './join.ts';
import type {
  Chamber,
  JoinTier,
  LinksFileEntry,
  StateAdapterProfile,
  StateFiler,
  StateWindowRule,
} from './types.ts';

const TODAY = '2026-03-01';
const NO_PAIRS: ReadonlySet<string> = new Set();
const PAIRS: ReadonlySet<string> = new Set(['andrew|andy']);

function profile(tiers: readonly JoinTier[]): StateAdapterProfile {
  return {
    classes: {},
    tiers,
    chamberOf: (officeText) =>
      officeText === 'State Representative'
        ? 'house'
        : officeText === 'State Senator'
          ? 'senate'
          : null,
    termYears: null,
    duplicateRule: 'none',
    reportUrl: () => null,
    nameFormat: 'first_last',
    stateNameTokens: ['FIXTURE'],
    datasets: [],
  };
}

const WA_LIKE = profile(['chamber_district_family']);

function person(
  key: string,
  first: string,
  last: string,
  extra: Partial<StatePerson> = {},
): StatePerson {
  return {
    personKey: key,
    role: 'officeholder',
    name: `${first} ${last}`,
    firstName: first,
    lastName: last,
    officeKey: 'zz-house-3',
    chamber: 'house',
    district: 3,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function filer(
  filerId: string,
  candidateName: string,
  electionYear: number | null,
  chamber: Chamber = 'house',
  district = '3',
): StateFiler {
  return {
    filerId,
    officeText: chamber === 'house' ? 'State Representative' : 'State Senator',
    district,
    candidateName,
    electionYear,
  };
}

function propose(
  persons: readonly StatePerson[],
  filers: readonly StateFiler[],
  options: {
    profile?: StateAdapterProfile;
    pairs?: ReadonlySet<string>;
    rule?: StateWindowRule;
  } = {},
): { proposals: LinkProposal[]; noFiler: string[] } {
  return proposeLinks({
    persons,
    filers,
    profile: options.profile ?? WA_LIKE,
    rule: options.rule ?? 'latest_campaign',
    pairs: options.pairs ?? NO_PAIRS,
    today: TODAY,
  });
}

function entry(
  personKey: string,
  filerId: string,
  cycle: number,
  decision: 'link' | 'no_link',
  scope = 'ZZ',
): LinksFileEntry {
  return {
    person: personKey,
    scope,
    decision,
    cycle,
    fec_candidate_id: null,
    fec_committee_id: null,
    state_filer_id: filerId,
    link_kind: 'campaign',
    decided_on: '2026-02-01',
  };
}

function use(
  proposed: { proposals: LinkProposal[]; noFiler: string[] },
  filers: readonly StateFiler[],
  entries: readonly LinksFileEntry[] = [],
  options: { state?: string; rule?: StateWindowRule } = {},
): ReturnType<typeof usedLinks> {
  return usedLinks({
    state: options.state ?? 'ZZ',
    rule: options.rule ?? 'latest_campaign',
    proposals: proposed.proposals,
    noFiler: proposed.noFiler,
    entries,
    filers: new Map(filers.map((f) => [f.filerId, f])),
  });
}

const JANE = person('openstates:ocd-person/zz-jane', 'Jane', 'Fixture');

describe('the join of persons to state filers', () => {
  it('a filer whose family name matches and whose given name does not, and is no listed nickname, is queued, not linked', () => {
    const filers = [filer('F1', 'John Fixture', 2024)];
    const proposed = propose([JANE], filers, { pairs: PAIRS });
    expect(proposed.proposals).toHaveLength(1);
    expect(proposed.proposals[0]).toMatchObject({
      filerId: 'F1',
      outcome: 'given_name_disagrees',
      tier: 'chamber_district_family',
      evidence: { givenNameRule: 'none' },
    });
    const used = use(proposed, filers);
    expect(used.links).toEqual([]);
    expect(used.queue.map((q) => q.kind)).toEqual(['state_given_name_disagrees']);
  });

  it('a given name that is a listed nickname agrees', () => {
    const andy = person('openstates:ocd-person/zz-andy', 'Andy', 'Fixture');
    const withSecondName = [filer('F1', 'Andrew Fixture (Andy Fixture)', 2024)];
    expect(propose([andy], withSecondName, { pairs: PAIRS }).proposals[0]?.outcome).toBe(
      'proposed',
    );
    const plain = [filer('F2', 'Andrew Fixture', 2024)];
    const listed = propose([andy], plain, { pairs: PAIRS }).proposals[0];
    expect(listed?.outcome).toBe('proposed');
    expect(listed?.evidence.givenNameRule).toBe('nickname');
    expect(propose([andy], plain, { pairs: NO_PAIRS }).proposals[0]?.outcome).toBe(
      'given_name_disagrees',
    );
    // Two nicknames of one name agree too, and an equal name is not a nickname hit.
    expect(nicknameHit('Andy', 'Drew', null, null, new Set(['andrew|andy', 'andrew|drew']))).toBe(
      true,
    );
    expect(nicknameHit('Andy', 'andy', null, null, PAIRS)).toBe(false);
  });

  it('a parenthetical second name on the filer is read as a second variant', () => {
    const variants = filerNameVariants('Andrew Fixture (Andy Fixture)', 'first_last');
    expect(variants).toHaveLength(2);
    expect(variants[0]).toMatchObject({ first: 'Andrew', last: 'Fixture' });
    expect(variants[1]).toMatchObject({ first: 'Andy', last: 'Fixture' });
    expect(variants[1]?.tokens).toEqual(['ANDREW', 'FIXTURE', 'ANDY', 'FIXTURE']);
    expect(givenNameRule('Andy', variants, NO_PAIRS)).toBe('exact');
    // A one-word nickname is no second variant, but still agrees as a quoted nickname.
    const quoted = filerNameVariants('Andrew (Andy) Fixture', 'first_last');
    expect(quoted).toHaveLength(1);
    expect(givenNameRule('Andy', quoted, NO_PAIRS)).toBe('nickname');
    // The last_first form reads the same way.
    expect(filerNameVariants('FIXTURE, ANDREW (ANDY FIXTURE)', 'last_first')[1]).toMatchObject({
      first: 'ANDY',
      last: 'FIXTURE',
    });
  });

  it('family names match as whole tokens: Lee does not match Leeson', () => {
    const lee = person('openstates:ocd-person/zz-lee', 'Pat', 'Lee');
    const leeson = [filer('F1', 'Pat Leeson', 2024)];
    expect(propose([lee], leeson)).toEqual({
      proposals: [],
      noFiler: ['openstates:ocd-person/zz-lee'],
    });
    const both = [...leeson, filer('F2', 'Pat Lee', 2024)];
    expect(propose([lee], both).proposals.map((p) => [p.filerId, p.outcome])).toEqual([
      ['F2', 'proposed'],
    ]);
  });

  it('every campaign since 2018 for the seat held is proposed, each of its own year; a 2016 campaign is not', () => {
    const filers = [
      filer('F2016', 'Jane Fixture', 2016),
      filer('F2020', 'Jane Fixture', 2020),
      filer('F2024', 'Jane Fixture', 2024),
    ];
    const { proposals } = propose([JANE], filers);
    expect(proposals.map((p) => [p.filerId, p.cycle, p.outcome])).toEqual([
      ['F2020', 2020, 'proposed'],
      ['F2024', 2024, 'proposed'],
    ]);
    // A person whose only campaign is before 2018 has no filer.
    expect(propose([JANE], [filer('F2016', 'Jane Fixture', 2016)]).noFiler).toEqual([
      JANE.personKey,
    ]);
  });

  it('a 2024 filer and a registered 2028 filer give the 2024 filer while the current year is before 2028', () => {
    const filers = [filer('F2024', 'Jane Fixture', 2024), filer('F2028', 'Jane Fixture', 2028)];
    const { proposals, noFiler } = propose([JANE], filers);
    expect(proposals.map((p) => [p.filerId, p.cycle, p.outcome])).toEqual([
      ['F2024', 2024, 'proposed'],
    ]);
    expect(noFiler).toEqual([]);
  });

  it('a campaign of the current year is a campaign for the seat held', () => {
    const filers = [filer('F2022', 'Jane Fixture', 2022), filer('F2026', 'Jane Fixture', 2026)];
    expect(propose([JANE], filers).proposals.map((p) => [p.filerId, p.cycle])).toEqual([
      ['F2022', 2022],
      ['F2026', 2026],
    ]);
  });

  it('a person whose only campaign is registered for a later election has no filer', () => {
    const { proposals, noFiler } = propose([JANE], [filer('F2028', 'Jane Fixture', 2028)]);
    expect(proposals).toEqual([]);
    expect(noFiler).toEqual([JANE.personKey]);
  });

  it('a filed candidate for a later election is still matched to that election year', () => {
    const candidate = person('filing:zz-sos|2028|fixture', 'Jane', 'Fixture', {
      role: 'candidate',
      electionYear: 2028,
    });
    const filers = [filer('F2024', 'Jane Fixture', 2024), filer('F2028', 'Jane Fixture', 2028)];
    expect(propose([candidate], filers).proposals.map((p) => [p.filerId, p.cycle])).toEqual([
      ['F2028', 2028],
    ]);
  });

  it('two campaigns of one year for one person are ambiguous', () => {
    const filers = [filer('FA', 'Jane Fixture', 2024), filer('FB', 'Jane Fixture', 2024)];
    const { proposals } = propose([JANE], filers);
    expect(proposals.map((p) => [p.filerId, p.outcome])).toEqual([
      ['FA', 'ambiguous'],
      ['FB', 'ambiguous'],
    ]);
  });

  it('one filer that is the only match of two people is ambiguous for both', () => {
    const first = person('openstates:ocd-person/zz-jane-1', 'Jane', 'Fixture', { district: 1 });
    const second = person('openstates:ocd-person/zz-jane-2', 'Jane', 'Fixture', { district: 2 });
    const filers = [filer('F1', 'Jane Fixture', 2024, 'house', '5')];
    const { proposals } = propose([second, first], filers, {
      profile: profile(['chamber_full_name']),
    });
    expect(proposals.map((p) => [p.personKey, p.filerId, p.outcome])).toEqual([
      ['openstates:ocd-person/zz-jane-1', 'F1', 'ambiguous'],
      ['openstates:ocd-person/zz-jane-2', 'F1', 'ambiguous'],
    ]);
    expect(use({ proposals, noFiler: [] }, filers).links).toEqual([]);
  });

  it("tiers are tried in the profile's order and the first tier with a match decides", () => {
    const seat = filer('FSEAT', 'Jane Fixture', 2022, 'house', '3');
    const senate = filer('FSEN', 'Jane Fixture', 2024, 'senate', '9');
    const districtFirst = propose([JANE], [seat, senate], {
      profile: profile(['chamber_district_family', 'full_name']),
    }).proposals;
    expect(districtFirst.map((p) => [p.filerId, p.tier])).toEqual([
      ['FSEAT', 'chamber_district_family'],
    ]);
    const nameFirst = propose([JANE], [seat, senate], {
      profile: profile(['full_name', 'chamber_district_family']),
    }).proposals;
    expect(nameFirst.map((p) => [p.filerId, p.tier])).toEqual([
      ['FSEAT', 'full_name'],
      ['FSEN', 'full_name'],
    ]);
    // A tier with no match passes to the next.
    const fallThrough = propose([JANE], [senate], {
      profile: profile(['chamber_district_family', 'full_name']),
    }).proposals;
    expect(fallThrough.map((p) => p.tier)).toEqual(['full_name']);
  });

  it('a filed candidate is matched only to a campaign of its election year or of none', () => {
    const candidate = person('filing:zz-sos|2026|fixture', 'Jane', 'Fixture', {
      role: 'candidate',
      electionYear: 2026,
    });
    const filers = [filer('F2024', 'Jane Fixture', 2024), filer('FNULL', 'Jane Fixture', null)];
    expect(propose([candidate], filers).proposals.map((p) => [p.filerId, p.cycle])).toEqual([
      ['FNULL', null],
    ]);
    // Under two_year_dated a filer with no year proposes the period that holds today.
    expect(
      propose([candidate], filers, { rule: 'two_year_dated' }).proposals.map((p) => p.cycle),
    ).toEqual([2026]);
  });

  it('name_office_district_unique: a name matching two filers gives no link and no row; one three-way match gives a name_match link', () => {
    const unique = profile(['name_office_district_unique']);
    const pat = person('openstates:ocd-person/la-pat', 'Pat', 'Fixture');
    const two = [filer('L1', 'Pat Fixture', 2023), filer('L2', 'Pat Fixture', 2019)];
    const ambiguous = propose([pat], two, { profile: unique });
    expect(ambiguous.proposals.map((p) => [p.filerId, p.outcome])).toEqual([
      ['L1', 'ambiguous'],
      ['L2', 'ambiguous'],
    ]);
    const none = use(ambiguous, two, [], { state: 'LA' });
    expect(none.links).toEqual([]);
    expect(none.queue.map((q) => [q.filerId, q.kind])).toEqual([
      ['L1', 'state_ambiguous'],
      ['L2', 'state_ambiguous'],
    ]);

    // A filer of another district, or whose given name disagrees, does not count.
    const one = [
      filer('L1', 'Pat Fixture', 2023),
      filer('L3', 'Pat Fixture', 2023, 'house', '4'),
      filer('L4', 'Sam Fixture', 2023),
    ];
    const matched = propose([pat], one, { profile: unique });
    expect(matched.proposals).toHaveLength(1);
    expect(matched.proposals[0]).toMatchObject({
      filerId: 'L1',
      outcome: 'unique_name_match',
      evidence: { givenNameRule: 'exact' },
    });
    const linked = use(matched, one, [], { state: 'LA' });
    expect(linked.links).toEqual([
      {
        personKey: 'openstates:ocd-person/la-pat',
        filerId: 'L1',
        cycle: 2023,
        method: 'name_match',
        reviewedOn: null,
        committeeName: 'Pat Fixture',
      },
    ]);
    expect(linked.queue).toEqual([]);
    expect(linked.counts.name_match).toBe(1);
  });

  it('an unreviewed proposal is never used; a reviewed links.yaml entry is used as state_rule with reviewed_on its decided_on; a no_link entry removes a name_match link', () => {
    const filers = [filer('F1', 'Jane Fixture', 2024)];
    const proposed = propose([JANE], filers);
    expect(proposed.proposals[0]?.outcome).toBe('proposed');
    const unreviewed = use(proposed, filers);
    expect(unreviewed.links).toEqual([]);
    expect(unreviewed.queue.map((q) => q.kind)).toEqual(['state_link_proposed']);

    const reviewed = use(proposed, filers, [
      entry(JANE.personKey, 'F1', 2024, 'link'),
      entry(JANE.personKey, 'F1', 2024, 'link', 'federal'),
    ]);
    expect(reviewed.links).toEqual([
      {
        personKey: JANE.personKey,
        filerId: 'F1',
        cycle: 2024,
        method: 'state_rule',
        reviewedOn: '2026-02-01',
        committeeName: 'Jane Fixture',
      },
    ]);
    expect(reviewed.queue).toEqual([]);
    expect(reviewed.counts.state_rule).toBe(1);

    const unique = profile(['name_office_district_unique']);
    const matched = propose([JANE], filers, { profile: unique });
    expect(use(matched, filers).links).toHaveLength(1);
    const removed = use(matched, filers, [entry(JANE.personKey, 'F1', 2024, 'no_link')]);
    expect(removed.links).toEqual([]);
    expect(removed.queue).toEqual([]);
    expect(removed.counts.no_link_removed).toBe(1);
  });

  it('a link with no cycle, or an odd cycle under two_year_dated, is not used', () => {
    const unique = profile(['name_office_district_unique']);
    const noYear = [filer('F1', 'Jane Fixture', null)];
    const missing = use(propose([JANE], noYear, { profile: unique }), noYear);
    expect(missing.links).toEqual([]);
    expect(missing.counts.link_cycle_missing).toBe(1);

    const odd = [filer('F2', 'Jane Fixture', 2025)];
    const invalid = use(
      propose([JANE], odd, { profile: unique, rule: 'two_year_dated' }),
      odd,
      [entry(JANE.personKey, 'F2', 2025, 'link')],
      { rule: 'two_year_dated' },
    );
    expect(invalid.links).toEqual([]);
    expect(invalid.counts.link_cycle_invalid).toBe(1);
  });

  it('a reviewed entry whose filer the adapter does not list is not used and is queued state_reviewed_filer_absent', () => {
    const filers = [filer('F1', 'Jane Fixture', 2024)];
    const used = use({ proposals: [], noFiler: [] }, filers, [
      entry(JANE.personKey, 'GONE', 2024, 'link'),
    ]);
    expect(used.links).toEqual([]);
    expect(used.queue).toEqual([
      {
        kind: 'state_reviewed_filer_absent',
        personKey: JANE.personKey,
        cycle: 2024,
        filerId: 'GONE',
        evidence: {
          officeText: null,
          district: null,
          tier: null,
          givenNameRule: null,
          agreeingTokenCount: 0,
        },
      },
    ]);
  });

  it('the queue holds no name: only keys, ids, office text, district, tier, rule and a token count', () => {
    const lee = person('openstates:ocd-person/zz-lee', 'Pat', 'Leeworth', { district: 8 });
    const filers = [
      filer('F1', 'Johnathan Fixture', 2024),
      filer('F2', 'Jane Fixture', 2024),
      filer('F3', 'Jane Fixture', 2024),
    ];
    const proposed = propose([JANE, lee], filers.slice(0, 1));
    const used = use(proposed, filers, [entry(JANE.personKey, 'GONE', 2024, 'link')]);
    expect(used.queue.map((q) => q.kind).sort()).toEqual([
      'state_given_name_disagrees',
      'state_no_filer',
      'state_reviewed_filer_absent',
    ]);
    const text = JSON.stringify(used.queue);
    for (const name of [
      'Jane',
      'JANE',
      'Johnathan',
      'JOHNATHAN',
      'Fixture',
      'FIXTURE',
      'Pat',
      'Leeworth',
    ]) {
      expect(text).not.toContain(name);
    }
    for (const item of used.queue) {
      expect(Object.keys(item).sort()).toEqual([
        'cycle',
        'evidence',
        'filerId',
        'kind',
        'personKey',
      ]);
      expect(Object.keys(item.evidence).sort()).toEqual([
        'agreeingTokenCount',
        'district',
        'givenNameRule',
        'officeText',
        'tier',
      ]);
    }
    const disagree = used.queue.find((q) => q.kind === 'state_given_name_disagrees');
    expect(disagree?.evidence.agreeingTokenCount).toBe(1);
  });

  it('a reviewed committee link without an election year stays active across two-year periods up to today while latest_campaign and chamber-cycle scopes stay unchanged', () => {
    const ongoing = [filer('F-ONGOING', 'Jane Fixture', null)];
    const dated2027 = proposeLinks({
      persons: [JANE],
      filers: ongoing,
      profile: WA_LIKE,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: '2027-01-05',
    });
    expect(dated2027.proposals.map((p) => p.cycle)).toEqual([2018, 2020, 2022, 2024, 2026, 2028]);

    // A reviewed 2026 link for a yearless committee extends through 2028 on 2027-01-05,
    // covers the 2028 proposal so it does not linger in the queue, and still honors explicit no_link.
    const usedDated = usedLinks({
      state: 'TX',
      rule: 'two_year_dated',
      proposals: dated2027.proposals,
      noFiler: dated2027.noFiler,
      entries: [
        entry(JANE.personKey, 'F-ONGOING', 2026, 'link', 'TX'),
        entry(JANE.personKey, 'F-ONGOING', 2018, 'no_link', 'TX'),
      ],
      filers: new Map(ongoing.map((f) => [f.filerId, f])),
      today: '2027-01-05',
    });
    expect(usedDated.links.map((l) => [l.filerId, l.cycle, l.method])).toEqual([
      ['F-ONGOING', 2020, 'state_rule'],
      ['F-ONGOING', 2022, 'state_rule'],
      ['F-ONGOING', 2024, 'state_rule'],
      ['F-ONGOING', 2026, 'state_rule'],
      ['F-ONGOING', 2028, 'state_rule'],
    ]);
    expect(usedDated.queue).toEqual([]);

    // A two_year_dated filer that DOES carry an electionYear is not rolled forward into 2028.
    const fixedYear = [filer('F-2026', 'Jane Fixture', 2026)];
    const usedFixed = usedLinks({
      state: 'TX',
      rule: 'two_year_dated',
      proposals: [],
      noFiler: [],
      entries: [entry(JANE.personKey, 'F-2026', 2026, 'link', 'TX')],
      filers: new Map(fixedYear.map((f) => [f.filerId, f])),
      today: '2027-01-05',
    });
    expect(usedFixed.links.map((l) => l.cycle)).toEqual([2026]);

    // WA, NJ, DC, CA-LAC (latest_campaign) and LA (election_cycle_by_chamber) stay untouched.
    for (const [scope, rule] of [
      ['WA', 'latest_campaign'],
      ['NJ', 'latest_campaign'],
      ['DC', 'latest_campaign'],
      ['CA-LAC', 'latest_campaign'],
      ['LA', 'election_cycle_by_chamber'],
    ] as const) {
      const kept = usedLinks({
        state: scope,
        rule,
        proposals: [],
        noFiler: [],
        entries: [entry(JANE.personKey, 'F-ONGOING', 2026, 'link', scope)],
        filers: new Map(ongoing.map((f) => [f.filerId, f])),
        today: '2027-01-05',
      });
      expect(
        kept.links.map((l) => l.cycle),
        scope,
      ).toEqual([2026]);
    }
  });

  it('every list is sorted by person key, then filer id, then cycle', () => {
    const b = person('openstates:ocd-person/zz-b', 'Jane', 'Fixture', { district: 4 });
    const a = person('openstates:ocd-person/zz-a', 'Jane', 'Fixture');
    const filers = [
      filer('F9', 'Jane Fixture', 2024),
      filer('F1', 'Jane Fixture', 2024),
      filer('F5', 'Jane Fixture', 2024, 'house', '4'),
    ];
    const proposed = propose([b, a], filers);
    expect(proposed.proposals.map((p) => [p.personKey, p.filerId])).toEqual([
      ['openstates:ocd-person/zz-a', 'F1'],
      ['openstates:ocd-person/zz-a', 'F9'],
      ['openstates:ocd-person/zz-b', 'F5'],
    ]);
    const used = use(proposed, filers, [
      entry(b.personKey, 'F5', 2024, 'link'),
      entry(a.personKey, 'F9', 2022, 'link'),
      entry(a.personKey, 'F1', 2024, 'link'),
    ]);
    expect(used.links.map((l) => [l.personKey, l.filerId, l.cycle])).toEqual([
      ['openstates:ocd-person/zz-a', 'F1', 2024],
      ['openstates:ocd-person/zz-a', 'F9', 2022],
      ['openstates:ocd-person/zz-b', 'F5', 2024],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// Statewide offices

const STATEWIDE_TEXTS: Readonly<Record<string, string>> = {
  Governor: 'governor',
  'Attorney General': 'attorney-general',
};

function statewideProfile(
  tiers: readonly JoinTier[],
  extra: Partial<StateAdapterProfile> = {},
): StateAdapterProfile {
  return {
    ...profile(tiers),
    statewideOfficeOf: (officeText) =>
      officeText === null ? null : (STATEWIDE_TEXTS[officeText] ?? null),
    ...extra,
  };
}

function statewidePerson(
  key: string,
  first: string,
  last: string,
  officeTypeId: string,
  extra: Partial<StatePerson> = {},
): StatePerson {
  return person(key, first, last, {
    officeKey: `zz-${officeTypeId}`,
    chamber: null,
    officeTypeId,
    district: null,
    ...extra,
  });
}

function officeFiler(
  filerId: string,
  candidateName: string,
  officeText: string,
  electionYear: number | null = 2026,
): StateFiler {
  return { filerId, officeText, district: null, candidateName, electionYear };
}

const GWEN = statewidePerson('openstates:ocd-person/zz-gwen', 'Gwen', 'Fixtureholt', 'governor');
const HANK = statewidePerson(
  'roster:zz-attorney-general:fixture-hank',
  'Hank',
  'Fixtureholt',
  'attorney-general',
);

describe('the join of statewide persons', () => {
  it("office_full_name links a governor's filer and not the attorney general's of the same family name", () => {
    const filers = [
      officeFiler('F1', 'Gwen Fixtureholt', 'Governor'),
      officeFiler('F2', 'Gwen Fixtureholt', 'Attorney General'),
      officeFiler('F3', 'Hank Fixtureholt', 'Attorney General'),
    ];
    const proposed = propose([GWEN, HANK], filers, {
      profile: statewideProfile(['chamber_district_family', 'office_full_name']),
    });
    expect(proposed.noFiler).toEqual([]);
    expect(
      proposed.proposals.map((p) => [p.personKey, p.filerId, p.tier, p.outcome, p.cycle]),
    ).toEqual([
      [GWEN.personKey, 'F1', 'office_full_name', 'proposed', 2026],
      [HANK.personKey, 'F3', 'office_full_name', 'proposed', 2026],
    ]);
    expect(proposed.proposals[0]?.evidence).toMatchObject({
      officeText: 'Governor',
      district: null,
      givenNameRule: 'exact',
    });
    // The queue carries the tier; a reviewed entry is used as for a legislator.
    const used = use(proposed, filers, [entry(GWEN.personKey, 'F1', 2026, 'link')]);
    expect(used.links.map((l) => [l.personKey, l.filerId, l.cycle, l.method])).toEqual([
      [GWEN.personKey, 'F1', 2026, 'state_rule'],
    ]);
    expect(used.queue.map((q) => [q.kind, q.personKey, q.filerId, q.evidence.tier])).toEqual([
      ['state_link_proposed', HANK.personKey, 'F3', 'office_full_name'],
    ]);
    // Without a statewideOfficeOf no filer names a statewide office, so nothing is proposed.
    const none = propose([GWEN], filers, { profile: profile(['office_full_name']) });
    expect(none).toEqual({ proposals: [], noFiler: [GWEN.personKey] });
  });

  it('a legislator is never matched through office_full_name', () => {
    // A profile that wrongly names the House a statewide office still proposes no legislator.
    const wrong = statewideProfile(['office_full_name'], {
      statewideOfficeOf: (officeText) =>
        officeText === 'State Representative' ? 'state-house' : null,
    });
    const legislator = person('openstates:ocd-person/zz-jane', 'Jane', 'Fixture', {
      officeTypeId: 'state-house',
    });
    const filers = [filer('F1', 'Jane Fixture', 2026)];
    expect(propose([legislator], filers, { profile: wrong })).toEqual({
      proposals: [],
      noFiler: [legislator.personKey],
    });
    // A statewide person is tried only on office_full_name and full_name: a House campaign of the
    // same name is never matched through a chamber tier.
    const gwenHouse = [filer('F4', 'Gwen Fixtureholt', 2026, 'house', '3')];
    const chamberOnly = statewideProfile(['chamber_district_family', 'chamber_full_name']);
    expect(propose([GWEN], gwenHouse, { profile: chamberOnly })).toEqual({
      proposals: [],
      noFiler: [GWEN.personKey],
    });
    // A statewide person is never matched to a legislative filer through full_name,
    // and a legislator is never matched to a statewide filer through full_name.
    const withFullName = statewideProfile(['chamber_full_name', 'full_name']);
    expect(propose([GWEN], gwenHouse, { profile: withFullName })).toEqual({
      proposals: [],
      noFiler: [GWEN.personKey],
    });
    const janeGov = [officeFiler('F9', 'Jane Fixture', 'Governor')];
    expect(propose([legislator], janeGov, { profile: withFullName })).toEqual({
      proposals: [],
      noFiler: [legislator.personKey],
    });
    // A filer with no office text can still be matched on full_name for either office group,
    // unless the profile declares statewideOnly.
    const noOffice = [
      {
        filerId: 'F5',
        officeText: null,
        district: null,
        candidateName: 'Gwen Fixtureholt',
        electionYear: 2026,
      },
    ];
    expect(
      propose([GWEN], noOffice, { profile: withFullName }).proposals.map((p) => [
        p.filerId,
        p.tier,
      ]),
    ).toEqual([['F5', 'full_name']]);
    const statewideOnlyProfile = statewideProfile(['full_name'], {
      statewideOfficeOf: () => null,
      statewideOnly: true,
    });
    const noOfficeLeg = [
      {
        filerId: 'F6',
        officeText: null,
        district: null,
        candidateName: 'Jane Fixture',
        electionYear: 2026,
      },
    ];
    expect(propose([legislator], noOfficeLeg, { profile: statewideOnlyProfile })).toEqual({
      proposals: [],
      noFiler: [legislator.personKey],
    });
    expect(
      propose([GWEN], noOffice, { profile: statewideOnlyProfile }).proposals.map((p) => [
        p.filerId,
        p.tier,
      ]),
    ).toEqual([['F5', 'full_name']]);
    // office_full_name comes first, unless the profile lists it after full_name.
    const both = [...noOffice, officeFiler('F1', 'Gwen Fixtureholt', 'Governor')];
    for (const tiers of [
      ['full_name'],
      ['full_name', 'office_full_name'],
      ['office_full_name', 'full_name'],
    ] as const) {
      const got = propose([GWEN], both, { profile: statewideProfile(tiers) }).proposals;
      expect(got.map((p) => [p.filerId, p.tier])).toEqual(
        tiers[0] === 'full_name' && tiers.length === 2
          ? [
              ['F1', 'full_name'],
              ['F5', 'full_name'],
            ]
          : [['F1', 'office_full_name']],
      );
    }
  });

  it('the given-name rule holds for statewide people', () => {
    const robert = statewidePerson(
      'openstates:ocd-person/zz-robert',
      'Robert',
      'Fixtureholt',
      'governor',
    );
    const nickname = propose([robert], [officeFiler('F1', 'Bob Fixtureholt', 'Governor')], {
      profile: statewideProfile(['office_full_name']),
      pairs: new Set(['robert|bob']),
    });
    expect(nickname.proposals.map((p) => [p.filerId, p.outcome, p.evidence.givenNameRule])).toEqual(
      [['F1', 'proposed', 'nickname']],
    );
    // Another given name of the same family on the same office is no match.
    const other = propose([GWEN], [officeFiler('F2', 'Greta Fixtureholt', 'Governor')], {
      profile: statewideProfile(['office_full_name', 'full_name']),
      pairs: new Set(['robert|bob']),
    });
    expect(other).toEqual({ proposals: [], noFiler: [GWEN.personKey] });
    // Nor is a nickname that is not listed.
    const unlisted = propose([robert], [officeFiler('F1', 'Bob Fixtureholt', 'Governor')], {
      profile: statewideProfile(['office_full_name']),
    });
    expect(unlisted.noFiler).toEqual([robert.personKey]);
  });

  it('a profile matched by name, office and district matches a statewide person by the office only, and one filer and no other', () => {
    const laLike = statewideProfile(['name_office_district_unique']);
    const one = propose(
      [GWEN],
      [
        officeFiler('F1', 'Gwen Fixtureholt', 'Governor', null),
        // A House campaign of the same name is not the governor's.
        filer('F4', 'Gwen Fixtureholt', null, 'house', '3'),
        officeFiler('F2', 'Gwen Fixtureholt', 'Attorney General', null),
      ],
      { profile: laLike },
    );
    expect(one.proposals.map((p) => [p.filerId, p.tier, p.outcome])).toEqual([
      ['F1', 'name_office_district_unique', 'unique_name_match'],
    ]);
    const two = propose(
      [GWEN],
      [
        officeFiler('F1', 'Gwen Fixtureholt', 'Governor', null),
        officeFiler('F5', 'Gwen Fixtureholt', 'Governor', null),
      ],
      { profile: laLike },
    );
    expect(two.proposals.map((p) => [p.filerId, p.outcome])).toEqual([
      ['F1', 'ambiguous'],
      ['F5', 'ambiguous'],
    ]);
  });

  it('office_full_name does not cross-match two statewide offices that share one broad office_type_id', () => {
    const disambiguated = statewideProfile(['office_full_name'], {
      statewideOfficeOf: (officeText) => {
        if (officeText === 'LIEUTENANT GOVERNOR' || officeText === 'STATE AUDITOR') {
          return 'statewide-executive-other';
        }
        if (officeText === 'CON' || officeText === 'TRE') {
          return 'state-treasurer';
        }
        if (officeText === 'LANDCOMM' || officeText === 'RRCOMM') {
          return 'oil-gas-land-commission';
        }
        return null;
      },
      statewideOfficeKeyOf: (officeText) => {
        const keys: Record<string, string> = {
          'LIEUTENANT GOVERNOR': 'lieutenant-governor',
          'STATE AUDITOR': 'auditor',
          CON: 'controller',
          TRE: 'treasurer',
          LANDCOMM: 'land-commissioner',
          RRCOMM: 'railroad-commissioner',
        };
        return officeText === null ? null : (keys[officeText] ?? null);
      },
    });
    const ltGov = statewidePerson(
      'roster:wa-ltgov',
      'Pat',
      'Fixtureholt',
      'statewide-executive-other',
      {
        officeKey: 'wa-lieutenant-governor',
      },
    );
    const auditor = statewidePerson(
      'roster:wa-auditor',
      'Pat',
      'Fixtureholt',
      'statewide-executive-other',
      {
        officeKey: 'wa-state-auditor',
      },
    );
    const waProposed = propose(
      [ltGov, auditor],
      [
        officeFiler('LTG1', 'Pat Fixtureholt', 'LIEUTENANT GOVERNOR'),
        officeFiler('AUD1', 'Pat Fixtureholt', 'STATE AUDITOR'),
      ],
      { profile: disambiguated },
    );
    expect(waProposed.proposals.map((p) => [p.personKey, p.filerId, p.tier, p.outcome])).toEqual([
      ['roster:wa-auditor', 'AUD1', 'office_full_name', 'proposed'],
      ['roster:wa-ltgov', 'LTG1', 'office_full_name', 'proposed'],
    ]);

    const controller = statewidePerson('roster:ca-con', 'Pat', 'Fixtureholt', 'state-treasurer', {
      officeKey: 'ca-controller',
    });
    const treasurer = statewidePerson('roster:ca-tre', 'Pat', 'Fixtureholt', 'state-treasurer', {
      officeKey: 'ca-treasurer',
    });
    const caProposed = propose(
      [controller, treasurer],
      [
        officeFiler('CON1', 'Pat Fixtureholt', 'CON'),
        officeFiler('TRE1', 'Pat Fixtureholt', 'TRE'),
      ],
      { profile: disambiguated },
    );
    expect(caProposed.proposals.map((p) => [p.personKey, p.filerId, p.outcome])).toEqual([
      ['roster:ca-con', 'CON1', 'proposed'],
      ['roster:ca-tre', 'TRE1', 'proposed'],
    ]);

    const land = statewidePerson(
      'roster:tx-land',
      'Pat',
      'Fixtureholt',
      'oil-gas-land-commission',
      {
        officeKey: 'tx-land-commissioner',
      },
    );
    const railroad = statewidePerson(
      'roster:tx-rr',
      'Pat',
      'Fixtureholt',
      'oil-gas-land-commission',
      { officeKey: 'tx-railroad-commissioner' },
    );
    const txProposed = propose(
      [land, railroad],
      [
        officeFiler('LAND1', 'Pat Fixtureholt', 'LANDCOMM'),
        officeFiler('RR1', 'Pat Fixtureholt', 'RRCOMM'),
      ],
      { profile: disambiguated },
    );
    expect(txProposed.proposals.map((p) => [p.personKey, p.filerId, p.outcome])).toEqual([
      ['roster:tx-land', 'LAND1', 'proposed'],
      ['roster:tx-rr', 'RR1', 'proposed'],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// Local offices

const FIXTUREVILLE = 'tiger:place:9912345';
const JURISDICTIONS = [
  { source_key: FIXTUREVILLE, name: 'City of Fixtureville' },
  { source_key: 'tiger:county:99001', name: 'Fixture County' },
  // Two jurisdictions of one compared name: a filer naming it resolves to neither.
  { source_key: 'tiger:place:9900007', name: 'City of Fixturebay' },
  { source_key: 'tiger:county:99007', name: 'Fixturebay County' },
];

const LOCAL_TEXTS: Readonly<Record<string, string>> = {
  Mayor: 'mayor',
  'City Council': 'city-council',
};

function localProfile(
  tiers: readonly JoinTier[],
  extra: Partial<StateAdapterProfile> = {},
): StateAdapterProfile {
  return {
    ...profile(tiers),
    localOfficeOf: (officeText, jurisdictionText) => {
      const officeTypeId = officeText === null ? undefined : LOCAL_TEXTS[officeText];
      return officeTypeId === undefined || jurisdictionText === null
        ? null
        : { officeTypeId, jurisdictionName: jurisdictionText, district: null };
    },
    ...extra,
  };
}

function localPerson(
  key: string,
  first: string,
  last: string,
  officeTypeId: string,
  extra: Partial<StatePerson> = {},
): StatePerson {
  return person(key, first, last, {
    officeKey: `zz-fixtureville-${officeTypeId}`,
    chamber: null,
    officeTypeId,
    district: null,
    jurisdictionKey: FIXTUREVILLE,
    localDistrict: null,
    ...extra,
  });
}

function localFiler(
  filerId: string,
  candidateName: string,
  officeText: string,
  jurisdictionText: string | null,
  district: string | null = null,
  electionYear: number | null = 2025,
): StateFiler {
  return { filerId, officeText, district, candidateName, electionYear, jurisdictionText };
}

function proposeLocal(
  persons: readonly StatePerson[],
  filers: readonly StateFiler[],
  options: { profile?: StateAdapterProfile; pairs?: ReadonlySet<string> } = {},
): { proposals: LinkProposal[]; noFiler: string[] } {
  return proposeLinks({
    persons,
    filers,
    profile: options.profile ?? localProfile(['jurisdiction_office_full_name']),
    rule: 'latest_campaign',
    pairs: options.pairs ?? NO_PAIRS,
    today: TODAY,
    jurisdictions: JURISDICTIONS,
  });
}

const NORA = localPerson(
  'roster:zz-fixtureville-council:fixture-nora',
  'Nora',
  'Fixturelane',
  'city-council',
  {
    localDistrict: 'district-1',
  },
);
const NORA_TWO = localPerson(
  'roster:zz-fixtureville-council:fixture-nora-two',
  'Nora',
  'Fixturelane',
  'city-council',
  { localDistrict: 'district-2' },
);
const MIA = localPerson('roster:zz-fixtureville-mayor:fixture-mia', 'Mia', 'Fixturemayor', 'mayor');

describe('the join of local persons', () => {
  it('a local filer resolves to its jurisdiction and office type', () => {
    const filers = [
      localFiler('L1', 'Mia Fixturemayor', 'Mayor', 'FIXTUREVILLE CITY'),
      // The same name for the county's mayor, or a council seat, is not the city's mayor.
      localFiler('L2', 'Mia Fixturemayor', 'Mayor', 'Fixture County'),
      localFiler('L3', 'Mia Fixturemayor', 'City Council', 'City of Fixtureville'),
    ];
    const proposed = proposeLocal([MIA], filers);
    expect(
      proposed.proposals.map((p) => [p.personKey, p.filerId, p.tier, p.outcome, p.cycle]),
    ).toEqual([[MIA.personKey, 'L1', 'jurisdiction_office_full_name', 'proposed', 2025]]);
    // Without localOfficeOf no filer names a local office.
    expect(
      proposeLocal([MIA], filers, { profile: profile(['jurisdiction_office_full_name']) }),
    ).toEqual({ proposals: [], noFiler: [MIA.personKey] });
  });

  it("a council filer links to the holder of its district and not the other district's", () => {
    const filers = [
      localFiler('C1', 'Nora Fixturelane', 'City Council', 'City of Fixtureville', 'District 1'),
    ];
    const proposed = proposeLocal([NORA, NORA_TWO], filers);
    expect(proposed.proposals.map((p) => [p.personKey, p.filerId, p.outcome])).toEqual([
      [NORA.personKey, 'C1', 'proposed'],
    ]);
    expect(proposed.noFiler).toEqual([NORA_TWO.personKey]);
    // A filer that names no seat may be either holder's: one filer for two people is ambiguous.
    const unseated = [localFiler('C2', 'Nora Fixturelane', 'City Council', 'City of Fixtureville')];
    expect(
      proposeLocal([NORA, NORA_TWO], unseated).proposals.map((p) => [p.personKey, p.outcome]),
    ).toEqual([
      [NORA.personKey, 'ambiguous'],
      [NORA_TWO.personKey, 'ambiguous'],
    ]);
  });

  it('the given-name rule holds for local people', () => {
    const bob = localPerson(
      'roster:zz-fixtureville-mayor:fixture-bob',
      'Bob',
      'Fixturemayor',
      'mayor',
    );
    const filers = [localFiler('M1', 'Robert Fixturemayor', 'Mayor', 'City of Fixtureville')];
    expect(proposeLocal([bob], filers)).toEqual({ proposals: [], noFiler: [bob.personKey] });
    const nickname = proposeLocal([bob], filers, { pairs: new Set(['robert|bob']) });
    expect(nickname.proposals.map((p) => [p.filerId, p.outcome, p.evidence.givenNameRule])).toEqual(
      [['M1', 'proposed', 'nickname']],
    );
    const other = [localFiler('M2', 'Sam Fixturemayor', 'Mayor', 'City of Fixtureville')];
    expect(proposeLocal([bob], other, { pairs: new Set(['robert|bob']) }).proposals).toEqual([]);
  });

  it('a filer whose jurisdiction name matches two jurisdictions is not linked', () => {
    const bay = localPerson(
      'roster:zz-fixturebay-mayor:fixture-mia',
      'Mia',
      'Fixturemayor',
      'mayor',
      {
        jurisdictionKey: 'tiger:place:9900007',
      },
    );
    const filers = [localFiler('B1', 'Mia Fixturemayor', 'Mayor', 'Fixturebay')];
    expect(proposeLocal([bay], filers)).toEqual({ proposals: [], noFiler: [bay.personKey] });
    // The run counts such filers; a profile with no local office names none.
    const counted = (p: StateAdapterProfile) =>
      ambiguousJurisdictionFilers({ filers, profile: p, jurisdictions: JURISDICTIONS });
    expect(counted(localProfile(['jurisdiction_office_full_name']))).toBe(1);
    expect(counted(profile(['jurisdiction_office_full_name']))).toBe(0);
    // The full name tier, where the profile lists it, still finds the filer, for a hand decision:
    // its jurisdiction is not confirmed to be the person's.
    const fallback = proposeLocal([bay], filers, {
      profile: localProfile(['jurisdiction_office_full_name', 'full_name']),
    });
    expect(fallback.proposals.map((p) => [p.filerId, p.tier, p.outcome])).toEqual([
      ['B1', 'full_name', 'office_unconfirmed'],
    ]);
  });

  it("in a scope that covers local offices, a full_name match is proposed only where the filer names the person's own office", () => {
    const fullName = localProfile(['full_name']);
    const outcomes = (people: readonly StatePerson[], filers: readonly StateFiler[]) =>
      proposeLocal(people, filers, { profile: fullName }).proposals.map((p) => [
        p.filerId,
        p.tier,
        p.outcome,
      ]);
    // A legislator: the same chamber agrees; no office, another chamber or a local office does not.
    const jane = person('openstates:ocd-person/zz-jane', 'Jane', 'Fixture');
    expect(outcomes([jane], [filer('H7', 'Jane Fixture', 2024, 'house', '7')])).toEqual([
      ['H7', 'full_name', 'proposed'],
    ]);
    const unstated: StateFiler = {
      filerId: 'N1',
      officeText: null,
      district: null,
      candidateName: 'Jane Fixture',
      electionYear: 2024,
    };
    expect(outcomes([jane], [unstated])).toEqual([['N1', 'full_name', 'office_unconfirmed']]);
    expect(outcomes([jane], [filer('S1', 'Jane Fixture', 2024, 'senate', '1')])).toEqual([
      ['S1', 'full_name', 'office_unconfirmed'],
    ]);
    expect(
      outcomes([jane], [localFiler('L9', 'Jane Fixture', 'Mayor', 'City of Fixtureville')]),
    ).toEqual([['L9', 'full_name', 'office_unconfirmed']]);
    // A statewide person: its own office is found by office_full_name; through full_name, no
    // office or another statewide office does not agree.
    const treasurer = person('openstates:ocd-person/zz-treasurer', 'Jane', 'Fixture', {
      officeKey: 'zz-treasurer',
      chamber: null,
      district: null,
      officeTypeId: 'state-treasurer',
    });
    const statewide = {
      ...fullName,
      statewideOfficeOf: (officeText: string | null) =>
        officeText === 'Treasurer'
          ? 'state-treasurer'
          : officeText === 'Governor'
            ? 'governor'
            : null,
    };
    const statewideOutcomes = (filers: readonly StateFiler[]) =>
      proposeLocal([treasurer], filers, { profile: statewide }).proposals.map((p) => [
        p.filerId,
        p.tier,
        p.outcome,
      ]);
    expect(statewideOutcomes([{ ...unstated, filerId: 'T1', officeText: 'Treasurer' }])).toEqual([
      ['T1', 'office_full_name', 'proposed'],
    ]);
    expect(statewideOutcomes([unstated])).toEqual([['N1', 'full_name', 'office_unconfirmed']]);
    expect(statewideOutcomes([{ ...unstated, filerId: 'G1', officeText: 'Governor' }])).toEqual([
      ['G1', 'full_name', 'office_unconfirmed'],
    ]);
    // A local person: another jurisdiction's office of the same type does not agree.
    const county = localFiler('L2', 'Mia Fixturemayor', 'Mayor', 'Fixture County');
    expect(outcomes([MIA], [county])).toEqual([['L2', 'full_name', 'office_unconfirmed']]);
    // A queued office_unconfirmed proposal is never a link.
    const queued = proposeLocal([jane], [unstated], { profile: fullName });
    const used = usedLinks({
      state: 'ZZ',
      rule: 'latest_campaign',
      proposals: queued.proposals,
      noFiler: queued.noFiler,
      entries: [],
      filers: new Map([[unstated.filerId, unstated]]),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.map((q) => q.kind)).toEqual(['state_office_unconfirmed']);
  });

  it('a scope that covers no local office keeps its full_name outcomes', () => {
    // Its filers are the state's own campaigns: the profile's full_name tier decides as before.
    const jane = person('openstates:ocd-person/zz-jane', 'Jane', 'Fixture');
    const unstated: StateFiler = {
      filerId: 'N1',
      officeText: null,
      district: null,
      candidateName: 'Jane Fixture',
      electionYear: 2024,
    };
    expect(
      proposeLocal([jane], [unstated], { profile: profile(['full_name']) }).proposals.map((p) => [
        p.filerId,
        p.outcome,
      ]),
    ).toEqual([['N1', 'proposed']]);
  });

  it('a local person is linked only through jurisdiction_office_full_name or full_name', () => {
    // A legislative filer of the same name and number: the chamber tiers never try a local person.
    const legislative = [filer('H1', 'Nora Fixturelane', 2025, 'house', '1')];
    const chambers = localProfile([
      'chamber_district_family',
      'chamber_full_name',
      'office_full_name',
    ]);
    expect(proposeLocal([NORA], legislative, { profile: chambers })).toEqual({
      proposals: [],
      noFiler: [NORA.personKey],
    });
    // full_name never crosses into a known legislative or statewide office; a filer naming no office is tried.
    const withFullName = localProfile(['chamber_district_family', 'full_name'], {
      statewideOfficeOf: (officeText) => (officeText === 'Governor' ? 'governor' : null),
    });
    expect(proposeLocal([NORA], legislative, { profile: withFullName })).toEqual({
      proposals: [],
      noFiler: [NORA.personKey],
    });
    const statewideFiler = [officeFiler('SW1', 'Nora Fixturelane', 'Governor', 2025)];
    expect(proposeLocal([NORA], statewideFiler, { profile: withFullName })).toEqual({
      proposals: [],
      noFiler: [NORA.personKey],
    });
    const unstated: StateFiler = {
      filerId: 'N1',
      officeText: null,
      district: null,
      candidateName: 'Nora Fixturelane',
      electionYear: 2025,
    };
    expect(
      proposeLocal([NORA], [unstated], { profile: withFullName }).proposals.map((p) => p.tier),
    ).toEqual(['full_name']);
    // A legislator is never tried on the local tier, even when the profile lists it first.
    const jane = person('openstates:ocd-person/zz-jane', 'Jane', 'Fixture');
    const local = [localFiler('L9', 'Jane Fixture', 'Mayor', 'City of Fixtureville')];
    const legislator = proposeLocal([jane], local, {
      profile: localProfile(['jurisdiction_office_full_name', 'chamber_district_family']),
    });
    expect(legislator).toEqual({ proposals: [], noFiler: [jane.personKey] });
  });
});

describe('autoLink and changed person key recovery', () => {
  it('promotes unambiguous exact seat and full-name proposals when autoLink is enabled, while guarding nicknames, full_name, and no_link', () => {
    const alice = person('openstates:ocd-person/zz-alice', 'Alice', 'Mercer', { district: 1 });
    const andy = person('openstates:ocd-person/zz-andy', 'Andrew', 'Mercer', { district: 2 });
    const blocked = person('openstates:ocd-person/zz-blocked', 'Dana', 'Cole', { district: 3 });
    const noSeat = person('openstates:ocd-person/zz-noseat', 'Evan', 'Reed', { district: 4 });

    const filers: StateFiler[] = [
      filer('F1', 'Alice Mercer', 2026, 'house', '1'),
      filer('F2', 'Andy Mercer', 2026, 'house', '2'),
      filer('F3', 'Dana Cole', 2026, 'house', '3'),
      {
        filerId: 'F4',
        officeText: null,
        district: null,
        candidateName: 'Evan Reed',
        electionYear: 2026,
      },
    ];
    const proposed = proposeLinks({
      persons: [alice, andy, blocked, noSeat],
      filers,
      profile: profile(['chamber_district_family', 'full_name']),
      rule: 'two_year_dated',
      pairs: PAIRS,
      today: TODAY,
    });
    const noLinkEntry: LinksFileEntry = {
      person: blocked.personKey,
      scope: 'ZZ',
      decision: 'no_link',
      cycle: 2024,
      fec_candidate_id: null,
      fec_committee_id: null,
      state_filer_id: 'F3',
      link_kind: 'campaign',
      decided_on: '2026-01-10',
    };
    const result = usedLinks({
      state: 'ZZ',
      rule: 'two_year_dated',
      proposals: proposed.proposals,
      noFiler: proposed.noFiler,
      entries: [noLinkEntry],
      filers: new Map(filers.map((f) => [f.filerId, f])),
      today: TODAY,
      autoLink: true,
    });

    // Only Alice (exact given name + confirmed chamber/district) auto-links.
    expect(result.links).toEqual([
      {
        personKey: alice.personKey,
        filerId: 'F1',
        cycle: 2026,
        method: 'auto_link',
        reviewedOn: null,
        committeeName: 'Alice Mercer',
      },
    ]);
    expect(result.counts['auto_link']).toBe(1);
    // Andy (nickname), Dana (no_link on person+filer pair), and Evan (full_name tier) stay queued.
    expect(result.queue.map((q) => [q.personKey, q.filerId, q.kind])).toEqual([
      [andy.personKey, 'F2', 'state_link_proposed'],
      [blocked.personKey, 'F3', 'state_link_proposed'],
      [noSeat.personKey, 'F4', 'state_link_proposed'],
    ]);
  });

  it('recovers reviewed links across changed person keys while keeping departed officials and successors unused', () => {
    const currentSupervisor = localPerson(
      'roster:ca-sf-supervisor-d1:connie chan',
      'Connie',
      'Chan',
      'city-council',
      { localDistrict: 'district-1' },
    );
    const currentCouncil = localPerson(
      'legistar:austintexas:999',
      'Ryan',
      'Alter',
      'city-council',
      { localDistrict: 'district-5' },
    );
    const successor = localPerson(
      'roster:ca-sf-supervisor-d2:stephen sherrill',
      'Stephen',
      'Sherrill',
      'city-council',
      { localDistrict: 'district-2' },
    );

    const sfFiler = localFiler(
      'SF-1',
      'Connie Chan',
      'City Council',
      'City of Fixtureville',
      'District 1',
    );
    const ausFiler = localFiler(
      'AUS-1',
      'Ryan Alter',
      'City Council',
      'City of Fixtureville',
      'District 5',
    );
    const departedFiler = localFiler(
      'SF-OLD',
      'Catherine Stefani',
      'City Council',
      'City of Fixtureville',
      'District 2',
    );

    const recovered = recoverChangedPersonLinks({
      links: [
        {
          personKey: 'roster:ca-san-francisco-supervisor-district-1-2:connie chan',
          filerId: 'SF-1',
          cycle: 2026,
          method: 'state_rule',
          reviewedOn: '2026-12-22',
          committeeName: 'Connie Chan',
        },
        {
          personKey: 'legistar:austintexas:683',
          filerId: 'AUS-1',
          cycle: 2026,
          method: 'state_rule',
          reviewedOn: '2026-12-22',
          committeeName: 'Ryan Alter',
        },
        {
          personKey: 'roster:ca-san-francisco-supervisor-district-2-2:catherine stefani',
          filerId: 'SF-OLD',
          cycle: 2026,
          method: 'state_rule',
          reviewedOn: '2026-12-22',
          committeeName: 'Catherine Stefani',
        },
      ],
      persons: [currentSupervisor, currentCouncil, successor],
      filers: new Map([
        [sfFiler.filerId, sfFiler],
        [ausFiler.filerId, ausFiler],
        [departedFiler.filerId, departedFiler],
      ]),
      profile: localProfile(['jurisdiction_office_full_name']),
      pairs: NO_PAIRS,
      jurisdictions: JURISDICTIONS,
    });

    expect(recovered.links.map((l) => [l.personKey, l.filerId])).toEqual([
      [currentCouncil.personKey, 'AUS-1'],
      [currentSupervisor.personKey, 'SF-1'],
    ]);
    // Departed official stays absent; successor Stephen Sherrill never receives Catherine Stefani's link.
    expect(recovered.absent).toBe(1);
    expect(recovered.recoveredTriples.size).toBe(2);
    expect(recovered.recoveredWithoutOffice).toBe(0);
  });

  it('requires a matching place or register ID when a filer states no office, never linking a namesake in another Washington county', () => {
    const waJurisdictions = [
      { source_key: 'tiger:county:53033', name: 'King County', kind: 'county' },
      { source_key: 'tiger:county:53053', name: 'Pierce County', kind: 'county' },
      { source_key: 'tiger:place:9900007', name: 'City of Fixturebay', kind: 'city' },
      { source_key: 'tiger:county:99007', name: 'Fixturebay County', kind: 'county' },
    ];
    const kingJane = localPerson(
      'roster:wa-king-county-assessor-2:jane smith',
      'Jane',
      'Smith',
      'county-assessor',
      {
        officeKey: 'wa-king-county-assessor-2',
        jurisdictionKey: 'tiger:county:53033',
        registerId: 'WA-REG-1001',
      },
    );
    const pierceJane = localPerson(
      'roster:wa-pierce-county-assessor:jane smith',
      'Jane',
      'Smith',
      'county-assessor',
      {
        officeKey: 'wa-pierce-county-assessor',
        jurisdictionKey: 'tiger:county:53053',
        registerId: 'WA-REG-2002',
      },
    );
    const unstatedFiler: StateFiler = {
      filerId: 'WA-NO-OFFICE',
      officeText: null,
      district: null,
      candidateName: 'Jane Smith',
      electionYear: 2026,
      jurisdictionText: null,
    };
    const waProfile = localProfile(['jurisdiction_office_full_name', 'full_name']);
    const reviewedLink = (personKey: string, filerId = unstatedFiler.filerId) => ({
      personKey,
      filerId,
      cycle: 2026,
      method: 'state_rule' as const,
      reviewedOn: '2026-12-22',
      committeeName: 'Jane Smith',
    });

    // Two people of the same name in two Washington counties: no office, no place, no register ID -> no link.
    const twoCountiesNoProof = recoverChangedPersonLinks({
      links: [reviewedLink('openstates:ocd-person/wa-old-jane')],
      persons: [kingJane, pierceJane],
      filers: new Map([[unstatedFiler.filerId, unstatedFiler]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(twoCountiesNoProof.links).toEqual([]);
    expect(twoCountiesNoProof.absent).toBe(1);
    expect(twoCountiesNoProof.recoveredTriples.size).toBe(0);
    expect(twoCountiesNoProof.recoveredWithoutOffice).toBe(0);

    // Even when only the other county's namesake is present in persons, a departed King County
    // link must NOT bind to the Pierce County namesake by name alone.
    const crossCountyOnlyNamesake = recoverChangedPersonLinks({
      links: [
        reviewedLink('roster:wa-king-county-assessor:jane smith'),
        reviewedLink('openstates:ocd-person/wa-old-jane'),
      ],
      persons: [pierceJane],
      filers: new Map([[unstatedFiler.filerId, unstatedFiler]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(crossCountyOnlyNamesake.links).toEqual([]);
    expect(crossCountyOnlyNamesake.absent).toBe(2);
    expect(crossCountyOnlyNamesake.recoveredWithoutOffice).toBe(0);

    // Matching place carried by the old roster key recovers cleanly to King County and ignores Pierce County.
    const matchedByRosterPlace = recoverChangedPersonLinks({
      links: [reviewedLink('roster:wa-king-county-assessor:jane smith')],
      persons: [kingJane, pierceJane],
      filers: new Map([[unstatedFiler.filerId, unstatedFiler]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(matchedByRosterPlace.links.map((l) => [l.personKey, l.filerId])).toEqual([
      [kingJane.personKey, unstatedFiler.filerId],
    ]);
    expect(matchedByRosterPlace.absent).toBe(0);
    expect(matchedByRosterPlace.recoveredWithoutOffice).toBe(1);

    // Matching jurisdictionText on an office-less filer recovers cleanly to the matching county.
    const filerWithJurisdiction: StateFiler = {
      ...unstatedFiler,
      filerId: 'WA-WITH-COUNTY',
      jurisdictionText: 'King County',
    };
    const matchedByFilerPlace = recoverChangedPersonLinks({
      links: [reviewedLink('openstates:ocd-person/wa-old-jane', filerWithJurisdiction.filerId)],
      persons: [kingJane, pierceJane],
      filers: new Map([[filerWithJurisdiction.filerId, filerWithJurisdiction]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(matchedByFilerPlace.links.map((l) => [l.personKey, l.filerId])).toEqual([
      [kingJane.personKey, filerWithJurisdiction.filerId],
    ]);
    expect(matchedByFilerPlace.absent).toBe(0);
    expect(matchedByFilerPlace.recoveredWithoutOffice).toBe(1);

    // Conflicting place between a departed King County roster key and a Pierce County filer text
    // never binds to the Pierce County namesake.
    const conflictingFilerPlace: StateFiler = {
      ...unstatedFiler,
      filerId: 'WA-CONFLICT-COUNTY',
      jurisdictionText: 'Pierce County',
    };
    const conflictingRosterAndFilerPlace = recoverChangedPersonLinks({
      links: [
        reviewedLink('roster:wa-king-county-assessor:jane smith', conflictingFilerPlace.filerId),
      ],
      persons: [kingJane, pierceJane],
      filers: new Map([[conflictingFilerPlace.filerId, conflictingFilerPlace]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(conflictingRosterAndFilerPlace.links).toEqual([]);
    expect(conflictingRosterAndFilerPlace.absent).toBe(1);
    expect(conflictingRosterAndFilerPlace.recoveredWithoutOffice).toBe(0);

    // Ambiguous jurisdictionText (matches both city and county) gives no link when office is unstated.
    const bayPerson = localPerson(
      'roster:zz-fixturebay-mayor:jane smith',
      'Jane',
      'Smith',
      'mayor',
      {
        officeKey: 'zz-fixturebay-mayor',
        jurisdictionKey: 'tiger:place:9900007',
      },
    );
    const ambiguousPlaceFiler: StateFiler = {
      ...unstatedFiler,
      filerId: 'WA-AMBIG-PLACE',
      jurisdictionText: 'Fixturebay',
    };
    const ambiguousPlace = recoverChangedPersonLinks({
      links: [reviewedLink('openstates:ocd-person/wa-old-bay', ambiguousPlaceFiler.filerId)],
      persons: [bayPerson],
      filers: new Map([[ambiguousPlaceFiler.filerId, ambiguousPlaceFiler]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(ambiguousPlace.links).toEqual([]);
    expect(ambiguousPlace.absent).toBe(1);
    expect(ambiguousPlace.recoveredWithoutOffice).toBe(0);

    // Matching register ID recovers cleanly even when the filer states no office or place.
    const filerWithRegisterId: StateFiler = {
      ...unstatedFiler,
      filerId: 'WA-WITH-REG',
      registerId: 'WA-REG-1001',
    };
    const matchedByRegisterId = recoverChangedPersonLinks({
      links: [reviewedLink('openstates:ocd-person/wa-old-jane', filerWithRegisterId.filerId)],
      persons: [kingJane, pierceJane],
      filers: new Map([[filerWithRegisterId.filerId, filerWithRegisterId]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(matchedByRegisterId.links.map((l) => [l.personKey, l.filerId])).toEqual([
      [kingJane.personKey, filerWithRegisterId.filerId],
    ]);
    expect(matchedByRegisterId.absent).toBe(0);
    expect(matchedByRegisterId.recoveredWithoutOffice).toBe(1);

    // Differing register ID with no matching place gives no link.
    const filerWithUnmatchedRegNoPlace: StateFiler = {
      ...unstatedFiler,
      filerId: 'WA-UNMATCHED-REG',
      registerId: 'WA-REG-9999',
    };
    const unmatchedRegisterOnly = recoverChangedPersonLinks({
      links: [
        reviewedLink('openstates:ocd-person/wa-old-jane', filerWithUnmatchedRegNoPlace.filerId),
      ],
      persons: [pierceJane],
      filers: new Map([[filerWithUnmatchedRegNoPlace.filerId, filerWithUnmatchedRegNoPlace]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(unmatchedRegisterOnly.links).toEqual([]);
    expect(unmatchedRegisterOnly.absent).toBe(1);
    expect(unmatchedRegisterOnly.recoveredWithoutOffice).toBe(0);

    // A differing register ID never disproves identity when place matches (registers can assign two numbers).
    const filerWithSecondRegisterId: StateFiler = {
      ...unstatedFiler,
      filerId: 'WA-SECOND-REG',
      jurisdictionText: 'King County',
      registerId: 'WA-REG-9999',
    };
    const recoveredDespiteSecondNumber = recoverChangedPersonLinks({
      links: [
        reviewedLink(
          'roster:wa-king-county-assessor:jane smith',
          filerWithSecondRegisterId.filerId,
        ),
      ],
      persons: [kingJane, pierceJane],
      filers: new Map([[filerWithSecondRegisterId.filerId, filerWithSecondRegisterId]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(recoveredDespiteSecondNumber.links.map((l) => [l.personKey, l.filerId])).toEqual([
      [kingJane.personKey, filerWithSecondRegisterId.filerId],
    ]);
    expect(recoveredDespiteSecondNumber.absent).toBe(0);
    expect(recoveredDespiteSecondNumber.recoveredWithoutOffice).toBe(1);

    // Legistar client matches the same county's new Legistar or roster key and never crosses counties.
    const kingLegistar = localPerson(
      'legistar:kingcounty:3000',
      'Jane',
      'Smith',
      'county-commission',
      {
        officeKey: 'wa-king-county-council-1',
        jurisdictionKey: 'tiger:county:53033',
      },
    );
    const pierceLegistar = localPerson(
      'legistar:piercecounty:3000',
      'Jane',
      'Smith',
      'county-commission',
      {
        officeKey: 'wa-pierce-county-council-1',
        jurisdictionKey: 'tiger:county:53053',
      },
    );
    const sameLegistarClient = recoverChangedPersonLinks({
      links: [reviewedLink('legistar:kingcounty:2532')],
      persons: [kingLegistar, pierceLegistar],
      filers: new Map([[unstatedFiler.filerId, unstatedFiler]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(sameLegistarClient.links.map((l) => [l.personKey, l.filerId])).toEqual([
      [kingLegistar.personKey, unstatedFiler.filerId],
    ]);
    expect(sameLegistarClient.absent).toBe(0);
    expect(sameLegistarClient.recoveredWithoutOffice).toBe(1);

    const otherLegistarClient = recoverChangedPersonLinks({
      links: [reviewedLink('legistar:kingcounty:2532')],
      persons: [pierceLegistar],
      filers: new Map([[unstatedFiler.filerId, unstatedFiler]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(otherLegistarClient.links).toEqual([]);
    expect(otherLegistarClient.absent).toBe(1);
    expect(otherLegistarClient.recoveredWithoutOffice).toBe(0);

    // Conflicting place between a departed King County Legistar key and a Pierce County filer text
    // never binds to the Pierce County namesake.
    const conflictingLegistarAndFilerPlace = recoverChangedPersonLinks({
      links: [reviewedLink('legistar:kingcounty:2532', conflictingFilerPlace.filerId)],
      persons: [pierceLegistar, pierceJane],
      filers: new Map([[conflictingFilerPlace.filerId, conflictingFilerPlace]]),
      profile: waProfile,
      pairs: NO_PAIRS,
      jurisdictions: waJurisdictions,
    });
    expect(conflictingLegistarAndFilerPlace.links).toEqual([]);
    expect(conflictingLegistarAndFilerPlace.absent).toBe(1);
    expect(conflictingLegistarAndFilerPlace.recoveredWithoutOffice).toBe(0);
  });
});

describe('candidate-to-committee two-step full-name join', () => {
  const twoStepProfile = profile(['chamber_district_family', 'full_name']);

  it('links a zero-gift candidate record to an active unique full-name committee, stripping punctuation, middle initials and suffixes', () => {
    const alice = person('openstates:ocd-person/zz-alice-mercer', 'Alice', 'Mercer', {
      chamber: 'senate',
      district: 12,
      officeKey: 'zz-senate-12',
    });
    const robert = person('openstates:ocd-person/zz-robert-obrien', 'Robert', "O'Brien", {
      chamber: 'house',
      district: 44,
      officeKey: 'zz-house-44',
    });
    const listed: StateFiler[] = [
      // Candidate records name the office and district, with 0 gifts (not in activeIds).
      {
        filerId: 'C100',
        officeText: 'State Senator',
        district: '12',
        candidateName: 'Alice M. Mercer',
        electionYear: null,
        filerKind: 'candidate',
      },
      {
        filerId: 'C101',
        officeText: 'State Representative',
        district: '44',
        candidateName: "Robert J. O'Brien, Jr.",
        electionYear: null,
        filerKind: 'candidate',
      },
      // Active committees carry gifts without naming an office or district.
      {
        filerId: 'K200',
        officeText: null,
        district: null,
        candidateName: 'Friends of Alice Mercer 2024',
        electionYear: null,
        filerKind: 'committee',
      },
      {
        filerId: 'K201',
        officeText: null,
        district: null,
        candidateName: 'Friends of Alice Mercer 2026',
        electionYear: null,
        filerKind: 'committee',
      },
      {
        filerId: 'K202',
        officeText: null,
        district: null,
        candidateName: 'Committee to Elect Robert OBrien',
        electionYear: null,
        filerKind: 'committee',
      },
    ];
    const activeIds = new Set(['K200', 'K201', 'K202']);
    const resolved = matchCandidateCommittees(listed, activeIds, 'first_last');
    expect(resolved.matched).toBe(3);
    expect(resolved.rejectedAmbiguous).toBe(0);
    expect(resolved.filers.map((f) => [f.filerId, f.officeText, f.district])).toEqual([
      ['K200', 'State Senator', '12'],
      ['K201', 'State Senator', '12'],
      ['K202', 'State Representative', '44'],
    ]);

    const proposed = proposeLinks({
      persons: [alice, robert],
      filers: resolved.filers,
      profile: twoStepProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    const used = usedLinks({
      state: 'ZZ',
      rule: 'two_year_dated',
      proposals: proposed.proposals,
      noFiler: proposed.noFiler,
      entries: [],
      filers: new Map(resolved.filers.map((f) => [f.filerId, f])),
      today: TODAY,
      autoLink: true,
    });
    const linkedPairs = new Set(used.links.map((l) => `${l.personKey}|${l.filerId}`));
    expect(linkedPairs).toEqual(
      new Set([`${alice.personKey}|K200`, `${alice.personKey}|K201`, `${robert.personKey}|K202`]),
    );
    expect(used.links.every((l) => l.method === 'auto_link')).toBe(true);
    expect(used.links.find((l) => l.filerId === 'K200')?.committeeName).toBe(
      'Friends of Alice Mercer 2024',
    );
  });

  it('strictly rejects surname-only committee names without the candidate first name', () => {
    const clara = person('openstates:ocd-person/zz-clara-vance', 'Clara', 'Vance', {
      chamber: 'senate',
      district: 7,
      officeKey: 'zz-senate-7',
    });
    const listed: StateFiler[] = [
      {
        filerId: 'C300',
        officeText: 'State Senator',
        district: '7',
        candidateName: 'Clara Vance',
        electionYear: null,
        filerKind: 'candidate',
      },
      {
        filerId: 'K300',
        officeText: null,
        district: null,
        candidateName: 'Friends of Vance for Senate',
        electionYear: null,
        filerKind: 'committee',
      },
    ];
    const resolved = matchCandidateCommittees(listed, new Set(['K300']), 'first_last');
    expect(resolved.matched).toBe(0);
    expect(resolved.filers[0]).toMatchObject({
      filerId: 'K300',
      officeText: null,
      district: null,
    });

    const proposed = proposeLinks({
      persons: [clara],
      filers: resolved.filers,
      profile: twoStepProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    const used = usedLinks({
      state: 'ZZ',
      rule: 'two_year_dated',
      proposals: proposed.proposals,
      noFiler: proposed.noFiler,
      entries: [],
      filers: new Map(resolved.filers.map((f) => [f.filerId, f])),
      today: TODAY,
      autoLink: true,
    });
    expect(used.links).toEqual([]);
    expect(proposed.noFiler).toEqual([clara.personKey]);
  });

  it('strictly rejects ambiguous duplicate full-name candidates in both the filer register and the legislator roster', () => {
    // Case A: Two candidate records in the filer register share the same normalised full name.
    const d1 = person('openstates:ocd-person/zz-david-cho-1', 'David', 'Cho', {
      chamber: 'senate',
      district: 5,
      officeKey: 'zz-senate-5',
    });
    const duplicateCandidates: StateFiler[] = [
      {
        filerId: 'C401',
        officeText: 'State Senator',
        district: '5',
        candidateName: 'David A. Cho',
        electionYear: null,
        filerKind: 'candidate',
      },
      {
        filerId: 'C402',
        officeText: 'State Representative',
        district: '88',
        candidateName: 'David Cho Jr.',
        electionYear: null,
        filerKind: 'candidate',
      },
      {
        filerId: 'K400',
        officeText: null,
        district: null,
        candidateName: 'Friends of David Cho',
        electionYear: null,
        filerKind: 'committee',
      },
    ];
    const resolvedDupCandidates = matchCandidateCommittees(
      duplicateCandidates,
      new Set(['K400']),
      'first_last',
    );
    expect(resolvedDupCandidates.matched).toBe(0);
    expect(resolvedDupCandidates.rejectedAmbiguous).toBe(1);
    expect(resolvedDupCandidates.filers[0]?.officeText).toBeNull();
    const proposedDupCandidates = proposeLinks({
      persons: [d1],
      filers: resolvedDupCandidates.filers,
      profile: twoStepProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    const usedDupCandidates = usedLinks({
      state: 'ZZ',
      rule: 'two_year_dated',
      proposals: proposedDupCandidates.proposals,
      noFiler: proposedDupCandidates.noFiler,
      entries: [],
      filers: new Map(resolvedDupCandidates.filers.map((f) => [f.filerId, f])),
      today: TODAY,
      autoLink: true,
    });
    // Unmatched committee falls back to full_name only and is never auto-linked.
    expect(usedDupCandidates.links).toEqual([]);

    // Case B: One candidate record in the register, but two sitting legislators share that full name.
    const d2 = person('openstates:ocd-person/zz-david-cho-2', 'David', 'Cho', {
      chamber: 'house',
      district: 88,
      officeKey: 'zz-house-88',
    });
    const singleCandidate: StateFiler[] = [
      {
        filerId: 'C501',
        officeText: 'State Senator',
        district: '5',
        candidateName: 'David Cho',
        electionYear: null,
        filerKind: 'candidate',
      },
      {
        filerId: 'K500',
        officeText: null,
        district: null,
        candidateName: 'Friends of David Cho',
        electionYear: null,
        filerKind: 'committee',
      },
    ];
    const resolvedSingle = matchCandidateCommittees(
      singleCandidate,
      new Set(['K500']),
      'first_last',
    );
    expect(resolvedSingle.matched).toBe(1);
    const proposedDupPersons = proposeLinks({
      persons: [d1, d2],
      filers: resolvedSingle.filers,
      profile: twoStepProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    const usedDupPersons = usedLinks({
      state: 'ZZ',
      rule: 'two_year_dated',
      proposals: proposedDupPersons.proposals,
      noFiler: proposedDupPersons.noFiler,
      entries: [],
      filers: new Map(resolvedSingle.filers.map((f) => [f.filerId, f])),
      today: TODAY,
      autoLink: true,
    });
    expect(usedDupPersons.links).toEqual([]);
    expect(proposedDupPersons.noFiler).toEqual([d1.personKey, d2.personKey]);
  });

  it('collapses same-seat duplicate candidate rows and resolves redistricted active seats while rejecting conflicting active namesakes', () => {
    const hannah = person('openstates:ocd-person/zz-hannah-reyes', 'Hannah', 'Reyes', {
      chamber: 'house',
      district: 75,
      officeKey: 'zz-house-75',
    });
    const samuel = person('openstates:ocd-person/zz-samuel-tate', 'Samuel', 'Tate', {
      chamber: 'senate',
      district: 37,
      officeKey: 'zz-senate-37',
    });
    const jordanA = person('openstates:ocd-person/zz-jordan-lee-a', 'Jordan', 'Lee', {
      chamber: 'house',
      district: 11,
      officeKey: 'zz-house-11',
    });
    const listed: StateFiler[] = [
      // Same-seat duplicate candidate rows (TERMINATED + ACTIVE for House 75) collapse cleanly.
      {
        filerId: 'C601',
        officeText: 'State Representative',
        district: '75',
        candidateName: 'Hannah  M. Reyes',
        electionYear: null,
        filerKind: 'candidate',
        filerStatus: 'TERMINATED',
      },
      {
        filerId: 'C602',
        officeText: 'State Representative',
        district: '75',
        candidateName: 'Hannah Reyes',
        electionYear: null,
        filerKind: 'candidate',
        filerStatus: 'ACTIVE',
      },
      // Chamber-moved / redistricted legislator: old TERMINATED House 93 + single ACTIVE Senate 37.
      {
        filerId: 'C603',
        officeText: 'State Representative',
        district: '93',
        candidateName: 'Samuel Tate',
        electionYear: null,
        filerKind: 'candidate',
        filerStatus: 'TERMINATED',
      },
      {
        filerId: 'C604',
        officeText: 'State Senator',
        district: '37',
        candidateName: 'Samuel  R. Tate',
        electionYear: null,
        filerKind: 'candidate',
        filerStatus: 'ACTIVE',
      },
      // Two genuinely distinct ACTIVE candidates sharing a full name remain strictly ambiguous.
      {
        filerId: 'C605',
        officeText: 'State Representative',
        district: '11',
        candidateName: 'Jordan Lee',
        electionYear: null,
        filerKind: 'candidate',
        filerStatus: 'ACTIVE',
      },
      {
        filerId: 'C606',
        officeText: 'State Senator',
        district: '48',
        candidateName: 'Jordan Lee',
        electionYear: null,
        filerKind: 'candidate',
        filerStatus: 'ACTIVE',
      },
      // Active authorised committees carrying gifts without an office/district.
      {
        filerId: 'K601',
        officeText: null,
        district: null,
        candidateName: 'Friends of Hannah Reyes',
        electionYear: null,
        filerKind: 'committee',
        filerStatus: 'ACTIVE',
      },
      {
        filerId: 'K602',
        officeText: null,
        district: null,
        candidateName: 'Samuel Tate for Senate',
        electionYear: null,
        filerKind: 'committee',
        filerStatus: 'ACTIVE',
      },
      {
        filerId: 'K603',
        officeText: null,
        district: null,
        candidateName: 'Friends of Jordan Lee',
        electionYear: null,
        filerKind: 'committee',
        filerStatus: 'ACTIVE',
      },
    ];

    const resolved = matchCandidateCommittees(
      listed,
      new Set(['K601', 'K602', 'K603']),
      'first_last',
    );
    expect(resolved.matched).toBe(2);
    expect(resolved.rejectedAmbiguous).toBe(1);
    const byId = new Map(resolved.filers.map((f) => [f.filerId, f]));
    expect(byId.get('K601')).toMatchObject({
      officeText: 'State Representative',
      district: '75',
    });
    expect(byId.get('K602')).toMatchObject({
      officeText: 'State Senator',
      district: '37',
    });
    expect(byId.get('K603')).toMatchObject({
      officeText: null,
      district: null,
    });

    const proposed = proposeLinks({
      persons: [hannah, samuel, jordanA],
      filers: resolved.filers,
      profile: twoStepProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    const used = usedLinks({
      state: 'ZZ',
      rule: 'two_year_dated',
      proposals: proposed.proposals,
      noFiler: proposed.noFiler,
      entries: [],
      filers: byId,
      today: TODAY,
      autoLink: true,
    });
    expect(new Set(used.links.map((l) => `${l.personKey}|${l.filerId}`))).toEqual(
      new Set([`${hannah.personKey}|K601`, `${samuel.personKey}|K602`]),
    );
    expect(used.links.some((l) => l.personKey === jordanA.personKey)).toBe(false);
  });
});
