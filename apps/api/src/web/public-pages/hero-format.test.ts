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

const TERMS = [
  'Pay',
  'Next vote',
  'Filing deadline',
  'Filing fee',
  'Signatures required',
  'Where to file',
  'Who holds it now',
  'Candidates',
];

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

describe('the office facts', () => {
  it('has the eight terms in order', () => {
    expect(officeFacts(officeDetailFixture, t, NOW).map((row) => row.term)).toEqual(TERMS);
  });

  it('states the pay with the deal line', () => {
    expect(fact('Pay', {})).toBe('Pay not known yet.');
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

  it("says the law's minimum after a pay that is not known, in the law's words and with their source", () => {
    const atLeast = {
      payMinCents: 3_000_000,
      payMinPeriod: 'year',
      fieldMeta: {
        payMinCents: {
          ...fixtureProof('high'),
          sourceUrl: 'https://www.example.test/code?a=1&b=2',
          quote: 'not less than <b>$30,000</b> a year',
        },
      },
    } as const;
    expect(fact('Pay', atLeast)).toBe(
      'Pay not known yet. By law, the pay is at least $30,000 a year. ' +
        '“not less than &lt;b&gt;$30,000&lt;/b&gt; a year” ' +
        '<a class="os-hero__source" href="https://www.example.test/code?a=1&amp;b=2" rel="nofollow noopener noreferrer">example.test</a>',
    );
    // With no proof on file the sentence stands alone, and a known pay stands without it.
    expect(fact('Pay', { ...atLeast, fieldMeta: {} })).toBe(
      'Pay not known yet. By law, the pay is at least $30,000 a year.',
    );
    expect(
      fact('Pay', { ...atLeast, payKind: 'salary', payAmountCents: 5_200_000, payPeriod: 'year' }),
    ).toBe('Pays $52,000 a year.');
  });

  it('says that the number of seats is not known beside whoever is on file', () => {
    const who = (over: Partial<OfficeDetail>) =>
      fact('Who holds it now', { seatsKnown: false, ...over });
    expect(who({})).toBe('None listed. How many people hold this office is not known yet.');
    expect(who({ officeholders: [holderFixture(personSummaryFixture)] })).toBe(
      'Fixture Person. How many people hold this office is not known yet.',
    );
    // Of a placeholder nothing is known, and the page says so once: beside a holder only.
    expect(who({ placeholder: true })).toBe('None listed');
    expect(who({ placeholder: true, officeholders: [holderFixture(personSummaryFixture)] })).toBe(
      'Fixture Person. How many people hold this office is not known yet.',
    );
    const junior = { ...personSummaryFixture, name: 'Fixture Person Jr.' };
    expect(who({ officeholders: [holderFixture(junior)] })).toBe(
      'Fixture Person Jr. How many people hold this office is not known yet.',
    );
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
      'Fixture Person (term ended, successor not confirmed)',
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

  it('says how many holders are not known in the words of the app', () => {
    const who = (over: Partial<OfficeDetail>) => fact('Who holds it now', { ...over });
    const one = { officeholders: [holderFixture(personSummaryFixture)], seats: 3 };
    expect(who({ ...one, holdersNotKnown: 2 })).toBe('Fixture Person, 2 holders not known yet');
    expect(who({ ...one, holdersNotKnown: 1 })).toBe('Fixture Person, 1 holder not known yet');
    expect(who({ seats: 3, holdersNotKnown: 3 })).toBe('3 holders not known yet');
    expect(who({ seats: 1, holdersNotKnown: 1 })).toBe('Holder not known yet');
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
    expect(who({ seats: 1, unnamedSeats: [vacant] })).toBe('Vacant as of Nov 10, 2026');
    expect(
      who({
        officeholders: [holderFixture(personSummaryFixture)],
        seats: 3,
        unnamedSeats: [vacant],
        holdersNotKnown: 1,
      }),
    ).toBe('Fixture Person, &lt;Ward 2&gt;: Vacant as of Nov 10, 2026, 1 holder not known yet');
  });

  it('speaks of an ended office in the past, and of nothing as still looked for (D-1111)', () => {
    const who = (over: Partial<OfficeDetail>) =>
      fact('Who held it last', {
        endedOn: '2026-06-30',
        ended: { on: '2026-06-30', successor: null, fieldMeta: {} },
        holdersNotKnown: 2,
        ...over,
      });
    expect(who({ seatsKnown: false, officeholders: [holderFixture(personSummaryFixture)] })).toBe(
      'Fixture Person. How many people held this office is not known.',
    );
    expect(who({ seatsKnown: true, officeholders: [holderFixture(personSummaryFixture)] })).toBe(
      'Fixture Person',
    );
    expect(who({ seatsKnown: false })).toBe(
      'None listed. How many people held this office is not known.',
    );
  });

  it('where to file begins with a capital, and its words are else as they were read', () => {
    expect(fact('Where to file', { whereToFile: 'the county clerk. Use room 2.' })).toBe(
      'The county clerk. Use room 2.',
    );
    expect(fact('Where to file', { whereToFile: null })).toBe('not known yet');
  });

  it('names the next vote by its kind with a long date and its source, also after filing closed', () => {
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
    const source = ` <a class="os-hero__source" href="${String(electionFixture.electionDateMeta?.sourceUrl)}" rel="nofollow noopener noreferrer">example.test</a>`;
    expect(next('primary')).toBe(`Primary, November 2, 2027${source}`);
    expect(next('general')).toBe(`General election, November 2, 2027${source}`);
    expect(next('retention')).toBe(`Retention vote, November 2, 2027${source}`);
    expect(next('general_runoff', { candidatesCount: 0 })).toBe(
      `Runoff if one is needed, November 2, 2027${source}`,
    );
    // The state's own page on where to vote stands beside it, once, and only while the vote is near.
    const voterInfoUrl = 'https://example.test/fixture-where-to-vote';
    const near = { electionDate: '2027-05-04' };
    expect(next('general', near, { voterInfoUrl })).toBe(
      `General election, May 4, 2027${source} <a class="os-hero__source" href="${voterInfoUrl}" rel="nofollow noopener noreferrer">Where to vote</a>`,
    );
    expect(next('general', near, { voterInfoUrl: null })).toBe(
      `General election, May 4, 2027${source}`,
    );
    expect(next('general', {}, { voterInfoUrl })).toBe(
      `General election, November 2, 2027${source}`,
    );
    expect(fact('Next vote', { filingStatus: 'no_election', voterInfoUrl })).toBe('not known yet');
    const workedOut = {
      ...fixtureProof('low'),
      sourceUrl: null,
      derived: { rule: 'result_cycle' as const, inputCount: 1 },
    };
    expect(next('general', { electionDateMeta: workedOut })).toBe(
      'General election, expected November 2, 2027',
    );
    // The day has no source, or has passed where the office is.
    expect(next('general', { electionDateMeta: null })).toBe('not known yet');
    expect(next('general', { electionDate: '2027-01-19' })).toBe('not known yet');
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
    expect([...won.keys()]).toEqual([...TERMS, 'On the ballot']);
    expect(won.get('On the ballot')).toBe(
      'January 12, 2027: Ada &lt;b&gt;Fixture, Bo Fixture. The vote count is not known yet.',
    );
    expect(
      fact(
        'On the ballot',
        ballot([ran('on_ballot', 'Ada Fixture'), ran('on_ballot', 'Bo Fixture')]),
      ),
    ).toBe('January 12, 2027: Ada Fixture, Bo Fixture. The results are not known yet.');
    // One who is only on file as having filed: the list says no more than that.
    expect(
      fact('Filed to run', ballot([ran('filed', 'Ada Fixture'), ran('on_ballot', 'Bo Fixture')])),
    ).toContain('Ada Fixture, Bo Fixture');
  });

  it('says why the next vote has no date, with the law, as the app does', () => {
    const url = 'https://legislature.example/statutes/33.30';
    const window = { reason: 'window' as const, from: '05-22', to: '09-08' };
    const proof = { ...fixtureProof('high'), sourceUrl: url };
    expect(
      fact('Next vote', {
        filingStatus: 'no_election',
        upcomingElections: [],
        noDate: window,
        fieldMeta: { noDate: proof },
      }),
    ).toBe(
      'Yearly election, usually between May 22 and September 8 ' +
        `<a class="os-hero__source" href="${url}" rel="nofollow noopener noreferrer">legislature.example</a>`,
    );
    expect(fact('Next vote', { upcomingElections: [], noDate: window, fieldMeta: {} })).toBe(
      'Yearly election, usually between May 22 and September 8',
    );
  });

  it('says that the next vote is not known yet, whatever the status is', () => {
    expect(fact('Next vote', { filingStatus: 'no_election' })).toBe('not known yet');
    expect(fact('Next vote', { filingStatus: 'dates_not_known' })).toBe('not known yet');
  });

  it('states the deadline with its confidence and source', () => {
    const timed = fact('Filing deadline', {
      filingDeadline: { date: '2027-03-03', time: '12:00', timezone: 'America/Chicago' },
      filingStatus: 'open',
      fieldMeta: { filingDeadline: fixtureProof('medium') },
    });
    expect(timed).toBe(
      'Wednesday, March 3, 2027 at 12:00 noon Central ' +
        '<span class="os-hero__confidence">Medium confidence</span> ' +
        '<a class="os-hero__source" href="https://www.Example.TEST/fixture-calendar" rel="nofollow noopener noreferrer">example.test</a>',
    );
    const untimed = fact('Filing deadline', {
      filingDeadline: { date: '2027-03-03', time: null, timezone: 'America/Chicago' },
      filingStatus: 'open',
      fieldMeta: { filingDeadline: fixtureProof('high') },
    });
    expect(untimed).toContain(
      'Wednesday, March 3, 2027 <span class="os-hero__confidence">High confidence</span>',
    );
    const low = fact('Filing deadline', {
      filingDeadline: { date: '2027-03-03', time: null, timezone: null },
      filingStatus: 'open',
      fieldMeta: { filingDeadline: { ...fixtureProof('low'), sourceUrl: null, quote: null } },
    });
    expect(low).toBe(
      'Wednesday, March 3, 2027 <span class="os-hero__confidence">Low confidence</span>',
    );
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
    expect(fact('Filing deadline', { filingStatus: 'no_election' })).toBe(
      'Next election not known yet.',
    );
    expect(fact('Filing deadline', { filingStatus: 'dates_not_known' })).toBe(
      'Filing deadline not known yet',
    );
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
    expect(facts({ upcomingElections: [] }).get('Next vote')).toBe('not known yet');
  });

  it('looks for a filing deadline where the next election of a party seat is known', () => {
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
    expect(fact('Filing deadline', seat)).toBe('Filing deadline not known yet');
    expect(fact('Filing deadline', { ...seat, nextElection: null })).toBe(
      'Filled at a party meeting, not by filing.',
    );
  });

  it('asks nothing about filing for a seat filled at a party meeting', () => {
    const FILING = ['Filing fee', 'Signatures required', 'Where to file'];
    const seat: Partial<OfficeDetail> = {
      partySelection: 'party_meeting',
      filingStatus: 'no_election',
      filingDeadline: null,
      filingFeeCents: null,
      signaturesRequired: null,
      whereToFile: null,
      nextElection: null,
      upcomingElections: [],
    };
    const said = facts(seat);
    expect(FILING.filter((term) => said.has(term))).toEqual([]);
    expect(said.has('Who holds it now')).toBe(true);
    // What is on file is kept, and every other office says what is not known.
    expect(facts({ ...seat, filingFeeCents: 5_000 }).get('Filing fee')).toBe('$50');
    const other = facts({ ...seat, partySelection: null });
    expect(FILING.map((term) => other.get(term))).toEqual([
      'not known yet',
      'not known yet',
      'not known yet',
    ]);
  });

  it('states the fee and the signatures', () => {
    expect(fact('Filing fee', {})).toBe('not known yet');
    expect(fact('Filing fee', { filingFeeCents: 0 })).toBe('No fee');
    expect(fact('Filing fee', { filingFeeCents: 5_000 })).toBe('$50');
    expect(
      fact('Filing fee', {
        filingFeeCents: 5_000,
        fieldMeta: { filingFeeCents: fixtureProof('low') },
      }),
    ).toBe('about $50');
    expect(fact('Signatures required', {})).toBe('not known yet');
    expect(fact('Signatures required', { signaturesRequired: 1_250 })).toBe('1,250');
    expect(
      fact('Signatures required', {
        signaturesRequired: 1_250,
        fieldMeta: { signaturesRequired: fixtureProof('low') },
      }),
    ).toBe('about 1,250');
  });

  it('states where to file, the holders and the candidates', () => {
    expect(fact('Where to file', {})).toBe('not known yet');
    expect(fact('Where to file', { whereToFile: 'Clerk & Recorder <office>' })).toBe(
      'Clerk &amp; Recorder &lt;office&gt;',
    );
    expect(fact('Who holds it now', {})).toBe('None listed');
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

  it('never says that nobody has filed: with no list on file, who has is not known', () => {
    for (const filingStatus of ['dates_not_known', 'not_open_yet', 'open', 'closed'] as const) {
      expect(fact('Candidates', { filingStatus }), filingStatus).toBe(
        'Who has filed is not known yet.',
      );
    }
    // With no coming election on file there is nothing to file for: the deadline says so.
    expect(facts({ filingStatus: 'no_election' }).has('Candidates')).toBe(false);
    // Somebody is on file, but the row cannot be read.
    expect(fact('Candidates', { filingStatus: 'no_election', candidatesCount: 1 })).toBe(
      'Who has filed is not known yet.',
    );
    // The words are the app's own.
    const row = officeFacts(officeDetailFixture, echo, NOW).at(-1);
    expect(row?.definition).toBe('office:running.none');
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

  it('names whoever was elected and does not hold the office yet, with the page of the result', () => {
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
      { ...officeDetailFixture, incomingWinners: { ...day, earlier: [earlier] } },
      t,
      NOW,
    );
    expect(rows.map(({ term }) => term)).toEqual([
      ...TERMS.slice(0, 7),
      'Election result',
      'Candidates',
    ]);
    expect(rows[7]?.definition).toBe(
      'Ada &lt;b&gt;Fixture, Bo Fixture: Elected, term begins on Feb 1, 2027 ' +
        '<a class="os-hero__source" href="https://www.results.example.test/runoff" rel="nofollow noopener noreferrer">results.example.test</a> ' +
        'Cy Fixture: Elected for the term that began on Jan 4, 2027, not yet confirmed in office',
    );
    expect(facts({}).has('Election result')).toBe(false);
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
      'January 12, 2027: Fixture Person and 62 more. The results are not known yet.',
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
