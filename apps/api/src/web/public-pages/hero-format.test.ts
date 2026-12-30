import type { CandidacyStatus, ElectionView, OfficeDetail, TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  candidateFixture,
  fixtureProof,
  holderFixture,
  officeDetailFixture,
  officeRefFixture,
  personSummaryFixture,
} from './__fixtures__/details.ts';
import { pageTranslator } from './context.ts';
import { heroImg, officeFacts, personSubtitle, sourceDomain, timelineLine } from './hero-format.ts';

const t = pageTranslator('Fixture App');
// A translator that answers each key as written: proves where a word comes from.
const echo: TFunction = (key) => key;

const electionFixture: ElectionView = {
  id: '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f99',
  officeId: officeDetailFixture.id,
  electionDate: '2027-11-02',
  electionDateMeta: fixtureProof('high'),
  kind: 'general',
  party: null,
  turnoutClass: 'odd_year_general',
  filingOpens: null,
  filingDeadline: null,
  petitionDue: null,
  deadlineBasis: null,
  deadlineConflict: null,
  filingStatus: 'closed',
  tracks: [],
  candidatesCount: 2,
};

const NOW = new Date('2027-01-20T17:00:00.000Z');

function facts(overrides: Partial<OfficeDetail>): Map<string, string> {
  const rows = officeFacts({ ...officeDetailFixture, ...overrides }, t, NOW);
  return new Map(rows.map((row) => [row.term, row.definition]));
}

function fact(term: string, overrides: Partial<OfficeDetail>): string {
  return facts(overrides).get(term) ?? '';
}

/** An office of which each of the facts is known. */
const KNOWN: Partial<OfficeDetail> = {
  officeholders: [holderFixture(personSummaryFixture)],
  upcomingElections: [electionFixture],
  filingDeadline: { date: '2027-03-03', time: null, timezone: 'America/Chicago' },
  filingStatus: 'open',
  payKind: 'salary',
  payAmountCents: 5_200_000,
  payPeriod: 'year',
  candidates: [candidateFixture(personSummaryFixture, 'filed')],
  candidatesCount: 1,
};

describe('the office facts', () => {
  it('stand in the order of the page of the app, and a fact nobody knows has no row', () => {
    expect([...facts(KNOWN).keys()]).toEqual([
      'Who holds it now',
      'Next vote',
      'Filing deadline',
      'Pay',
      'Candidates',
    ]);
    // Of an office nothing is known of, silence would read as an empty seat.
    expect(officeFacts(officeDetailFixture, t, NOW)).toEqual([
      { term: 'Who holds it now', definition: 'Holder not listed' },
    ]);
  });

  it('say nothing of where they were read, how sure they are, what a filing asks or of a holder', () => {
    const said = JSON.stringify(
      officeFacts(
        {
          ...officeDetailFixture,
          ...KNOWN,
          filingFeeCents: 5_000,
          signaturesRequired: 1_250,
          whereToFile: 'the county clerk',
          fieldMeta: {
            filingDeadline: fixtureProof('low'),
            payAmountCents: fixtureProof('high'),
            filingFeeCents: fixtureProof('high'),
          },
        },
        t,
        NOW,
      ),
    );
    expect(said).not.toMatch(
      /href|example\.test|confidence|not known|\$50|1,250|county clerk|raised|Voted/iu,
    );
  });

  it('states the pay with the deal line', () => {
    expect(facts({}).has('Pay')).toBe(false);
    expect(fact('Pay', { payKind: 'none', payAmountCents: 0, payPeriod: null })).toBe('Unpaid.');
    expect(
      fact('Pay', {
        payKind: 'per_meeting',
        payAmountCents: 7_500,
        payPeriod: 'meeting',
        fieldMeta: { payAmountCents: fixtureProof('low') },
      }),
    ).toBe('Pays about $75 per meeting.');
    expect(fact('Pay', { payKind: 'salary', payAmountCents: 5_200_000, payPeriod: 'year' })).toBe(
      'Pays $52,000 a year.',
    );
  });

  it('says "up to" of a pay known only as its maximum', () => {
    const upTo = { payMaxCents: 1_200_000, payMaxPeriod: 'year' } as const;
    expect(fact('Pay', upTo)).toBe('Pays up to $12,000 a year.');
    expect(fact('Pay', { ...upTo, payMinCents: 600_000, payMinPeriod: 'year' })).toBe(
      'Pays up to $12,000 a year.',
    );
  });

  it("says the law's minimum as the law's where the pay is not known, and never as the pay", () => {
    const atLeast = {
      payMinCents: 3_000_000,
      payMinPeriod: 'year',
      fieldMeta: { payMinCents: fixtureProof('high') },
    } as const;
    expect(fact('Pay', atLeast)).toBe('By law, the pay is at least $30,000 a year.');
    expect(
      fact('Pay', { ...atLeast, payKind: 'salary', payAmountCents: 5_200_000, payPeriod: 'year' }),
    ).toBe('Pays $52,000 a year.');
  });

  it('never states a pay its sources differ on', () => {
    const differ = {
      ...fixtureProof('high'),
      conflict: [{ value: '6000000', sourceUrl: null, checkedAt: '2026-11-15T09:00:00.000Z' }],
    };
    const paid = { payKind: 'salary', payAmountCents: 5_200_000, payPeriod: 'year' } as const;
    expect(facts({ ...paid, fieldMeta: { payAmountCents: differ } }).has('Pay')).toBe(false);
    expect(
      facts({
        payMinCents: 3_000_000,
        payMinPeriod: 'year',
        fieldMeta: { payMinCents: differ },
      }).has('Pay'),
    ).toBe(false);
  });

  it('names nobody as the holder past the last day of their term without saying so', () => {
    const who = (over: Partial<OfficeDetail['officeholders'][number]>) =>
      fact('Who holds it now', {
        officeholders: [{ ...holderFixture(personSummaryFixture), since: '2023-01-02', ...over }],
      });
    const read = { termEnd: fixtureProof('medium') };
    const ran = 'Fixture Person (term ran to Jan 4, 2027)';
    expect(who({ termEnd: '2027-01-04', fieldMeta: read })).toBe(ran);
    expect(who({ termEnd: '2027-01-20', fieldMeta: read })).toBe('Fixture Person');
    // The mark says more than the day, and a day before the first is another term's.
    expect(who({ termEnd: '2027-01-04', termEndedOn: '2027-01-04', fieldMeta: read })).toBe(
      'Fixture Person (term ended)',
    );
    expect(who({ termEnd: '2022-12-31', fieldMeta: read })).toBe('Fixture Person');
    // A default with no source states no day; one whose page is kept back does.
    const none = { ...fixtureProof('low'), sourceUrl: null };
    expect(who({ termEnd: '2027-01-04', fieldMeta: { termEnd: none } })).toBe(
      'Fixture Person (last known holder)',
    );
    const kept = { ...none, sourceWithheld: true as const };
    expect(who({ termEnd: '2027-01-04', fieldMeta: { termEnd: kept } })).toBe(ran);
  });

  it('a name another source disputes is the last known holder, never the holder of today', () => {
    const holder = holderFixture(personSummaryFixture);
    const nameProof = {
      disputed: true,
    } as unknown as NonNullable<OfficeDetail['officeholders'][number]['nameProof']>;
    expect(fact('Who holds it now', { officeholders: [{ ...holder, nameProof }] })).toBe(
      'Fixture Person (last known holder)',
    );
  });

  it('says how many more hold a seat after the names, and that nobody is listed where nobody is', () => {
    const one = { officeholders: [holderFixture(personSummaryFixture)], seats: 3 };
    expect(fact('Who holds it now', { ...one, holdersNotKnown: 2 })).toBe(
      'Fixture Person, 2 more holders not listed',
    );
    expect(fact('Who holds it now', { ...one, holdersNotKnown: 1 })).toBe(
      'Fixture Person, 1 more holder not listed',
    );
    for (const nobody of [
      { seats: 3, holdersNotKnown: 3 },
      { seats: 1, holdersNotKnown: 1 },
      { seatsKnown: false },
    ]) {
      expect(fact('Who holds it now', nobody)).toBe('Holder not listed');
    }
  });

  it('says why a seat has no name in the words of the app', () => {
    const vacant = {
      seatLabel: '<Ward 2>',
      seats: 1,
      reason: 'vacant' as const,
      asOf: '2026-11-10',
      since: null,
      otherOffice: null,
      sourceUrl: null,
      sourceWithheld: false,
      publisher: null,
      quote: 'The seat is vacant.',
      confidence: 'high' as const,
      checkedAt: '2026-11-15T09:00:00.000Z',
    };
    const who = (over: Partial<OfficeDetail>) => fact('Who holds it now', { ...over });
    expect(who({ seats: 1, unnamedSeats: [vacant] })).toBe('Vacant in Nov 2026');
    expect(
      who({
        officeholders: [holderFixture(personSummaryFixture)],
        seats: 3,
        unnamedSeats: [vacant],
        holdersNotKnown: 1,
      }),
    ).toBe('Fixture Person, &lt;Ward 2&gt;: Vacant in Nov 2026, 1 more holder not listed');
  });

  it('speaks of an ended office in the past, and of nothing else (D-1111)', () => {
    const ended = {
      ...KNOWN,
      endedOn: '2026-06-30',
      ended: { on: '2026-06-30', successor: null, fieldMeta: {} },
      holdersNotKnown: 2,
      seatsKnown: false,
    };
    expect([...facts(ended)]).toEqual([['Who held it last', 'Fixture Person']]);
    expect([...facts({ ...ended, officeholders: [] })]).toEqual([]);
  });

  it('names the next vote by its kind with a long date, also after filing closed', () => {
    const next = (
      kind: ElectionView['kind'],
      values: Partial<ElectionView> = {},
      office: Partial<OfficeDetail> = {},
    ) =>
      fact('Next vote', {
        filingStatus: 'closed',
        upcomingElections: [{ ...electionFixture, electionDate: '2027-11-02', kind, ...values }],
        ...office,
      });
    expect(next('primary')).toBe(`Primary, November 2, 2027`);
    expect(next('general')).toBe(`General election, November 2, 2027`);
    expect(next('retention')).toBe(`Retention vote, November 2, 2027`);
    expect(next('general_runoff', { candidatesCount: 0 })).toBe(
      `Runoff if one is needed, November 2, 2027`,
    );
    // With a primary next, the day of the general election stands beside it.
    expect(
      fact('Next vote', {
        upcomingElections: [
          { ...electionFixture, electionDate: '2027-11-02', kind: 'general' },
          { ...electionFixture, electionDate: '2027-05-04', kind: 'primary' },
        ],
      }),
    ).toBe('Primary, May 4, 2027 · General election, November 2, 2027');
    // The state's own page on where to vote stands beside it, once, and only while the vote is near.
    const voterInfoUrl = 'https://example.test/fixture-where-to-vote';
    const near = { electionDate: '2027-05-04' };
    expect(next('general', near, { voterInfoUrl })).toBe(
      `General election, May 4, 2027 <a class="os-hero__out" href="${voterInfoUrl}" rel="nofollow noopener noreferrer">Where to vote</a>`,
    );
    expect(next('general', near, { voterInfoUrl: null })).toBe(`General election, May 4, 2027`);
    expect(next('general', {}, { voterInfoUrl })).toBe(`General election, November 2, 2027`);
    expect(facts({ filingStatus: 'no_election', voterInfoUrl }).has('Next vote')).toBe(false);
    const workedOut = {
      ...fixtureProof('low'),
      sourceUrl: null,
      derived: { rule: 'result_cycle' as const, inputCount: 1 },
    };
    expect(next('general', { electionDateMeta: workedOut })).toBe(
      'General election, expected November 2, 2027',
    );
    // The day has no source, or has passed where the office is.
    expect(next('general', { electionDateMeta: null })).toBe('');
    expect(next('general', { electionDate: '2027-01-19' })).toBe('');
  });

  it('names the people of the last ballot until its result is known, and calls nobody the winner', () => {
    const { person, party, partyLabel } = candidateFixture(personSummaryFixture, 'on_ballot');
    const ran = (status: CandidacyStatus, name: string) => ({
      candidacyId: '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f98',
      person: { ...person, name },
      party,
      partyLabel,
      electionParty: null,
      status,
      sourceUrl: null,
      checkedAt: null,
    });
    const ballot = (people: ReturnType<typeof ran>[]): Partial<OfficeDetail> => ({
      lastBallot: {
        electionDate: '2027-01-12',
        electionDateMeta: fixtureProof('high'),
        otherDateMetas: [],
        people,
        peopleCount: people.length,
      },
    });
    const won = facts(ballot([ran('won', 'Ada <b>Fixture'), ran('on_ballot', 'Bo Fixture')]));
    expect([...won.keys()]).toEqual(['Who holds it now', 'On the ballot']);
    expect(won.get('Who holds it now')).toBe('Holder not listed');
    expect(won.get('On the ballot')).toBe(
      'January 12, 2027: Ada &lt;b&gt;Fixture, Bo Fixture. The vote count is not in yet.',
    );
    expect(
      fact(
        'On the ballot',
        ballot([ran('on_ballot', 'Ada Fixture'), ran('on_ballot', 'Bo Fixture')]),
      ),
    ).toBe('January 12, 2027: Ada Fixture, Bo Fixture. The results are not in yet.');
    // One who is only on file as having filed: the list says no more than that.
    expect(
      fact('Filed to run', ballot([ran('filed', 'Ada Fixture'), ran('on_ballot', 'Bo Fixture')])),
    ).toContain('Ada Fixture, Bo Fixture');
  });

  it('says why the next vote has no date, as the app does, and nothing where there is no reason', () => {
    const window = {
      reason: 'window' as const,
      from: '05-22',
      to: '09-08',
      dates: null,
      filingWindows: null,
    };
    expect(
      fact('Next vote', {
        filingStatus: 'no_election',
        upcomingElections: [],
        noDate: window,
        fieldMeta: { noDate: fixtureProof('high') },
      }),
    ).toBe('Yearly election, usually between May 22 and September 8');
    for (const filingStatus of ['no_election', 'dates_not_known'] as const) {
      expect(facts({ filingStatus }).has('Next vote'), filingStatus).toBe(false);
    }
  });

  it('states the deadline with its hour, however sure it is', () => {
    const said = (over: Partial<OfficeDetail>) =>
      fact('Filing deadline', {
        filingDeadline: { date: '2027-03-03', time: '12:00', timezone: 'America/Chicago' },
        filingStatus: 'open',
        ...over,
      });
    for (const confidence of ['high', 'medium', 'low'] as const) {
      expect(said({ fieldMeta: { filingDeadline: fixtureProof(confidence) } })).toBe(
        'Wednesday, March 3, 2027 at 12:00 noon Central',
      );
    }
    expect(said({ filingDeadline: { date: '2027-03-03', time: null, timezone: null } })).toBe(
      'Wednesday, March 3, 2027',
    );
  });

  it('never states a closing day or an hour its sources differ on', () => {
    const said = (
      field: 'closes_on' | 'closes_time',
      computed: string,
      scraped: string,
      status: OfficeDetail['filingStatus'] = 'open',
    ) => {
      const claim = (value: string) => ({
        value,
        sourceUrl: null,
        checkedAt: '2026-11-15T09:00:00.000Z',
      });
      const deadlineConflict = [
        { field, computed: claim(computed), scraped: claim(scraped) },
      ] as unknown as ElectionView['deadlineConflict'];
      const filingDeadline = { date: '2027-03-03', time: '12:00', timezone: 'America/Chicago' };
      return facts({
        filingDeadline,
        filingStatus: status,
        nextElectionDetail: { ...electionFixture, filingDeadline, deadlineConflict },
      }).get('Filing deadline');
    };
    expect(said('closes_on', '2027-03-03', '2027-03-05')).toBe('Date unavailable');
    // The last of the days has passed: closed, and still no day.
    expect(said('closes_on', '2027-03-03', '2027-03-05', 'closed')).toBe('Filing closed');
    expect(said('closes_time', '12:00', '17:00')).toBe('Wednesday, March 3, 2027');
    expect(said('closes_on', '2027-03-03', '2027-03-03')).toBe(
      'Wednesday, March 3, 2027 at 12:00 noon Central',
    );
  });

  it('says when filing opens and closes, that it has closed, and nothing of a day that is not known', () => {
    // January 20: filing opens on February 1, and it is never said to be open before.
    const window = {
      filingDeadline: { date: '2027-03-03', time: '17:00', timezone: 'America/Chicago' },
      filingOpens: '2027-02-01',
    } as const;
    expect(fact('Filing deadline', { ...window, filingStatus: 'not_open_yet' })).toBe(
      'Wednesday, March 3, 2027 at 5:00 pm Central. Filing opens Monday, February 1, 2027.',
    );
    expect(
      fact('Filing deadline', { ...window, filingOpens: null, filingStatus: 'opens_not_known' }),
    ).toBe('Wednesday, March 3, 2027 at 5:00 pm Central');
    expect(fact('Filing deadline', { ...window, filingStatus: 'closed' })).toBe(
      'Filing closed Wednesday, March 3, 2027.',
    );
    expect(fact('Filing deadline', { filingStatus: 'closed' })).toBe('Filing closed');
    for (const filingStatus of ['no_election', 'dates_not_known', 'not_open_yet'] as const) {
      expect(facts({ filingStatus }).has('Filing deadline'), filingStatus).toBe(false);
    }
  });

  it('says which vote a deadline is for where another race is voted on first', () => {
    const on = (id: string, electionDate: string): ElectionView => ({
      ...electionFixture,
      id,
      electionDate,
      electionDateMeta: fixtureProof('high'),
      kind: 'general',
    });
    const [april, later] = [on('soon', '2027-04-06'), on('later', '2029-04-03')];
    const deadline = (filed: ElectionView) =>
      fact('Filing deadline', {
        nextElectionDetail: filed,
        upcomingElections: [april, later],
        filingDeadline: { date: '2028-12-11', time: null, timezone: 'America/Chicago' },
        filingOpens: '2028-11-13',
        filingStatus: 'not_open_yet',
      });
    expect(deadline(later)).toBe(
      'General election, April 3, 2029 · Monday, December 11, 2028. Filing opens Monday, November 13, 2028.',
    );
    expect(deadline(april)).not.toContain('General election');
  });

  it('says that the closing day is not on file where people file for the next vote', () => {
    const next = (kind: 'general' | 'general_runoff' | 'retention') => ({
      filingStatus: 'dates_not_known' as const,
      filingDeadline: null,
      nextElection: { id: electionFixture.id, electionDate: '2027-11-02', kind, party: null },
    });
    expect(fact('Filing deadline', next('general'))).toBe('Date unavailable');
    for (const kind of ['general_runoff', 'retention'] as const) {
      expect(facts(next(kind)).has('Filing deadline'), kind).toBe(false);
    }
  });

  it('looks for no day of an office no longer listed, nor of a seat filled at a caucus', () => {
    for (const [over, why] of [
      [{ retiredAt: '2026-10-01T00:00:00.000Z' }, 'This office is no longer listed.'],
      [{ partySelection: 'caucus' }, 'Filled at a party caucus, not by filing.'],
      [{ partySelection: 'party_meeting' }, 'Filled at a party meeting, not by filing.'],
    ] as const) {
      const seat = { ...over, filingStatus: 'no_election', filingDeadline: null } as const;
      const said = facts({ ...seat, upcomingElections: [] });
      expect(said.get('Filing deadline')).toBe(why);
      expect(said.has('Next vote')).toBe(false);
    }
  });

  it('says of a party seat that nobody files for it, unless its next election is known', () => {
    const seat = {
      partySelection: 'party_meeting',
      filingStatus: 'dates_not_known',
      filingDeadline: null,
      nextElection: {
        id: electionFixture.id,
        electionDate: electionFixture.electionDate,
        kind: 'general',
        party: null,
      },
    } as const;
    expect(fact('Filing deadline', seat)).toBe('Date unavailable');
    expect(fact('Filing deadline', { ...seat, nextElection: null })).toBe(
      'Filled at a party meeting, not by filing.',
    );
  });

  it('states the holders and the candidates', () => {
    expect(
      fact('Who holds it now', {
        officeholders: [
          holderFixture(personSummaryFixture),
          holderFixture({ ...personSummaryFixture, name: 'Second Holder' }),
        ],
      }),
    ).toBe('Fixture Person, Second Holder');
    const lines: Record<CandidacyStatus, string> = {
      committee_registered: 'Fixture Person, registered a campaign committee',
      filed: 'Fixture Person, filed',
      qualified: 'Fixture Person, qualified',
      on_ballot: 'Fixture Person, on the ballot',
      advanced: 'Fixture Person, advanced',
      withdrawn: 'Fixture Person, no longer running',
      disqualified: 'Fixture Person, disqualified',
      won: 'Fixture Person, won',
      lost: 'Fixture Person, lost',
    };
    for (const [status, line] of Object.entries(lines) as [CandidacyStatus, string][]) {
      expect(
        fact('Candidates', { candidates: [candidateFixture(personSummaryFixture, status)] }),
        status,
      ).toContain(`<li>${line}</li>`);
    }
    expect(
      fact('Candidates', {
        candidates: [
          candidateFixture(personSummaryFixture, 'filed'),
          candidateFixture({ ...personSummaryFixture, name: 'Other <b>Person' }, 'won'),
        ],
      }),
    ).toContain('<li>Fixture Person, filed</li><li>Other &lt;b&gt;Person, won</li>');
  });

  it('says that no candidate is listed while filing is open or a vote is coming, never that nobody filed', () => {
    for (const filingStatus of ['dates_not_known', 'closed', 'no_election'] as const) {
      expect(facts({ filingStatus }).has('Candidates'), filingStatus).toBe(false);
      expect(
        fact('Candidates', { filingStatus, upcomingElections: [electionFixture] }),
        filingStatus,
      ).toBe('Candidates not listed yet');
    }
    expect(fact('Candidates', { filingStatus: 'open' })).toBe('Candidates not listed yet');
    // Nobody runs against a judge who stands for a retention vote.
    const retention = { ...electionFixture, kind: 'retention' } as const;
    expect(facts({ upcomingElections: [retention] }).has('Candidates')).toBe(false);
    // Somebody is on file, but the row cannot be read.
    expect(facts({ candidatesCount: 1, filingStatus: 'open' }).has('Candidates')).toBe(false);
  });

  it('names each candidate under the election they stand in', () => {
    const primary = {
      ...electionFixture,
      id: '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f98',
      electionDate: '2027-05-04',
      kind: 'primary',
      party: 'democratic',
    } as const;
    const workedOut = {
      ...electionFixture,
      electionDateMeta: {
        ...fixtureProof('low'),
        derived: { rule: 'result_cycle', inputCount: 1 },
      },
    } as const;
    const stands = (election: ElectionView, status: CandidacyStatus, name?: string) => ({
      ...candidateFixture(
        name === undefined ? personSummaryFixture : { ...personSummaryFixture, name },
        status,
      ),
      electionId: election.id,
      electionDate: election.electionDate,
      electionKind: election.kind,
      electionParty: election.party,
    });
    const candidates = [
      stands(primary, 'on_ballot'),
      stands(primary, 'withdrawn', 'Other Person'),
      stands(electionFixture, 'committee_registered'),
    ];
    const said = (upcomingElections: ElectionView[]) =>
      fact('Candidates', { candidates, candidatesCount: 3, upcomingElections });
    expect(said([primary, electionFixture])).toBe(
      '<span class="os-hero__group">Primary, May 4, 2027 (Democratic)</span>' +
        '<ul class="os-hero__names"><li>Fixture Person, on the ballot</li><li>Other Person, no longer running</li></ul>' +
        '<span class="os-hero__group">General election, November 2, 2027</span>' +
        '<ul class="os-hero__names"><li>Fixture Person, registered a campaign committee</li></ul>',
    );
    // A day that was worked out is expected, and one no source states is not said.
    expect(said([{ ...primary, electionDateMeta: null }, workedOut])).toMatch(
      />Primary \(Democratic\)<.*>General election, expected November 2, 2027</u,
    );
  });

  it('says how many of the candidates stand further down, and names them there', () => {
    const many = (length: number) =>
      Array.from({ length }, (_each, index) =>
        candidateFixture(
          { ...personSummaryFixture, name: `Runner ${String(index + 1).padStart(2, '0')}` },
          'filed',
        ),
      );
    const said = (listed: number, candidatesCount: number) => {
      const detail = { ...officeDetailFixture, candidates: many(20), candidatesCount };
      return (
        officeFacts(detail, t, NOW, many(listed)).find(({ term }) => term === 'Candidates')
          ?.definition ?? ''
      );
    };
    const [shown = '', rest = ''] = said(32, 32).split('<details class="os-hero__more">');
    expect(shown.match(/<li>/gu)).toHaveLength(20);
    expect(rest).toContain('<summary>The other 12 of 32</summary>');
    expect(rest.match(/<li>/gu)).toHaveLength(12);
    expect(rest).toContain('<li>Runner 32, filed</li></ul></details>');
    expect(said(20, 20)).not.toContain('<details');
    // More than the page reads, or one it cannot read: counted, and not named.
    // The page read fewer than there are: 20 it names, 12 in the list below and 8 more are the 40.
    const cut = said(32, 40);
    expect(cut).toContain('<summary>The next 12 of 40</summary>');
    expect(cut.split('</summary>')[1]?.match(/<li>/gu)).toHaveLength(12);
    expect(cut).toContain('</details><span class="os-hero__group">And 8 more</span>');
    expect(said(19, 20)).toMatch(/<\/ul><span class="os-hero__group">And 1 more<\/span>$/u);
  });

  it('names whoever was elected and does not hold the office yet', () => {
    const day = {
      names: ['Ada <b>Fixture', 'Bo Fixture'],
      takesOfficeOn: '2027-02-01',
      electionDate: '2026-12-01',
      sourceUrl: 'https://www.results.example.test/runoff',
      checkedAt: '2026-12-20T10:00:00.000Z',
    };
    const earlier = {
      ...day,
      names: ['Cy Fixture'],
      takesOfficeOn: '2027-01-04',
      sourceUrl: null,
    };
    const rows = officeFacts(
      { ...officeDetailFixture, ...KNOWN, incomingWinners: { ...day, earlier: [earlier] } },
      t,
      NOW,
    );
    expect(rows.slice(0, 3).map(({ term }) => term)).toEqual([
      'Who holds it now',
      'Election result',
      'Next vote',
    ]);
    expect(rows[1]?.definition).toBe(
      'Ada &lt;b&gt;Fixture, Bo Fixture: Elected, term begins on Feb 1, 2027 ' +
        'Cy Fixture: Elected for the term that began on Jan 4, 2027',
    );
    expect(facts({}).has('Election result')).toBe(false);
  });

  it('says what it takes to win, with nothing of the money or the record of a person', () => {
    const { winPath } = officeDetailFixture;
    const said = facts({
      winPath: {
        ...winPath,
        votes: { ...winPath.votes, status: 'known', votesToWin: 2_200, decidedIn: null },
      },
    });
    expect(said.get('What it takes to win')).toBe('About 2,200 votes should win it next time.');
  });

  it('counts the people of the last ballot whom the answer does not send', () => {
    const lastBallot: OfficeDetail['lastBallot'] = {
      electionDate: '2027-01-12',
      electionDateMeta: fixtureProof('high'),
      otherDateMetas: [],
      people: [
        {
          candidacyId: candidateFixture(personSummaryFixture, 'on_ballot').id,
          person: personSummaryFixture,
          party: null,
          partyLabel: personSummaryFixture.partyLabel,
          electionParty: null,
          status: 'on_ballot',
          sourceUrl: null,
          checkedAt: null,
        },
      ],
      peopleCount: 63,
    };
    expect(fact('On the ballot', { lastBallot })).toBe(
      'January 12, 2027: Fixture Person and 62 more. The results are not in yet.',
    );
  });
});

describe('the hero helpers', () => {
  it('sourceDomain reads a safe link only', () => {
    expect(sourceDomain('https://www.Example.TEST/x')).toBe('example.test');
    expect(sourceDomain('https://sos.example.test/a?b=1')).toBe('sos.example.test');
    expect(sourceDomain('javascript:alert(1)')).toBeNull();
    expect(sourceDomain('/relative/path')).toBeNull();
    expect(sourceDomain('not a url')).toBeNull();
  });

  it('heroImg escapes every value and refuses an unsafe link', () => {
    expect(heroImg('/m/a.jpg?x=1&y="2"', 10, 20, 'A "b" <c>')).toBe(
      '<img src="/m/a.jpg?x=1&amp;y=&quot;2&quot;" width="10" height="20" alt="A &quot;b&quot; &lt;c&gt;" fetchpriority="high" decoding="async">',
    );
    expect(heroImg('//evil.example.test/a.jpg', 10, 20, 'x')).toBeNull();
    expect(heroImg('javascript:alert(1)', 10, 20, 'x')).toBeNull();
  });

  it('the timeline names each status with a medium date', () => {
    expect(timelineLine('committee_registered', '2027-01-12', t)).toBe(
      'Registered a campaign committee, Jan 12, 2027',
    );
    expect(timelineLine('on_ballot', '2027-01-12', t)).toBe('On the ballot, Jan 12, 2027');
    expect(timelineLine('withdrawn', '2027-01-12', t)).toBe('No longer running, Jan 12, 2027');
    expect(timelineLine('won', '2027-01-12', t)).toBe('Won, Jan 12, 2027');
  });

  it('a status whose day is not known stands alone in the timeline', () => {
    expect(timelineLine('committee_registered', null, t)).toBe('Registered a campaign committee');
    expect(timelineLine('qualified', null, t)).toBe('Qualified');
    expect(timelineLine('on_ballot', null, t)).toBe('On the ballot');
    expect(timelineLine('advanced', null, t)).toBe('Advanced');
    expect(timelineLine('disqualified', null, t)).toBe('Disqualified');
  });

  it('party words come from the catalog', () => {
    const subtitle = (party: string | null, partisan: boolean | null, translate = t): string =>
      personSubtitle(officeRefFixture, party, partisan, translate);
    expect(subtitle('democratic', true)).toBe('County Clerk, Fixture County, ZZ, Democratic');
    expect(subtitle('republican', true)).toBe('County Clerk, Fixture County, ZZ, Republican');
    expect(subtitle('libertarian', true)).toBe('County Clerk, Fixture County, ZZ, Libertarian');
    expect(subtitle('green', true)).toBe('County Clerk, Fixture County, ZZ, Green');
    expect(subtitle('independent', true)).toBe('County Clerk, Fixture County, ZZ, Independent');
    expect(subtitle('working_families', true)).toBe(
      'County Clerk, Fixture County, ZZ, Working families',
    );
    for (const key of ['democratic', 'republican', 'libertarian', 'green', 'independent']) {
      expect(subtitle(key, true, echo)).toBe(
        `County Clerk, Fixture County, ZZ, common:party.${key}`,
      );
    }
    // No party word outside a partisan race, and never a guessed one.
    expect(subtitle('democratic', false)).toBe('County Clerk, Fixture County, ZZ');
    expect(subtitle('democratic', null)).toBe('County Clerk, Fixture County, ZZ');
    expect(subtitle(null, true)).toBe('County Clerk, Fixture County, ZZ');
  });
});
