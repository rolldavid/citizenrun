import type { OfficeSummary } from '@citizenrun/shared';
import { winLineText } from '@citizenrun/shared/win-path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  FIXTURE_CTX,
  FIXTURE_OFFICE,
  RUN_AGAINST_FIXTURES,
  runAgainstHolderNonpartisan,
  runAgainstHolderParty,
  runAgainstPayAtLeast,
  runAgainstPayUpTo,
  runAgainstPresident,
} from '../__fixtures__/office.fixtures.ts';
import { CANVAS } from '../canvas.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { runAgainstFitProblems } from '../regions/fit.ts';
import { dataOf, deadlineOn, modelOf, officeWith, t } from '../regions/testing/support.ts';
import { officeSourceLines } from '../text/source-line.ts';
import {
  altText,
  altTextSentences,
  buildRunAgainstModel,
  drawsMoneyOrRecord,
  WIN_LINE_STYLE,
} from './run-against.ts';
import type { RunAgainstData } from './run-against.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const PAY_LINE = 'Pay: wrencounty.example, Nov 9.';
const FILING_LINE = 'Filing: wrencounty.example, Nov 9.';
const VOTES_LINE = 'Votes: estimate from population.';
const KNOWN_ALT =
  'County Treasurer, Fixture Wren County, ZZ. Held by Carol Wynn since 2019. Pays $52,900 a year. ' +
  'About 2,100 votes to win. Filing closes in 12 days, on Friday, November 27, 2026.';

describe('buildRunAgainstModel', () => {
  it('the known card', () => {
    expect(modelOf(RUN_AGAINST_FIXTURES.known)).toEqual({
      top: {
        kicker: { issueId: 'property-taxes', label: 'Property taxes' },
        title: 'County Treasurer',
        place: 'Fixture Wren County, ZZ',
        electionLine: 'Election Apr 6, 2027',
        holder: { line1: 'Carol Wynn', line2: 'holder since 2019' },
        sticker: null,
        photoHref: null,
        illustrationId: 'county-treasurer',
      },
      big: {
        kind: 'figure',
        value: '$52,900',
        aboutWord: null,
        caption: 'a year · about 20 hours a week',
      },
      facts: [
        {
          kind: 'figure',
          value: '2,100',
          aboutWord: 'about',
          label: 'Votes to win',
          flag: false,
          dateLine: null,
        },
        {
          kind: 'figure',
          value: '12',
          aboutWord: null,
          label: 'Days to file',
          flag: false,
          dateLine: 'closes Fri, Nov 27',
        },
      ],
      sources: [PAY_LINE, FILING_LINE],
      winLine: null,
    });
  });

  it('the other fixtures', () => {
    const unknown = modelOf(RUN_AGAINST_FIXTURES.allUnknown);
    // No lead issue: the kicker says the level, with no tile.
    expect(unknown.top.kicker).toEqual({ issueId: null, label: 'County office' });
    expect(unknown.top.holder).toBeNull();
    expect(unknown.top.electionLine).toBe('Election Apr 6, 2027');
    expect(unknown.big).toEqual({ kind: 'unknown', phrase: 'not known yet', caption: 'pay' });
    expect(unknown.sources).toEqual([]);

    // No election and no dates: no election line, and the unknown is said in the figures alone.
    const noDates = modelOf(RUN_AGAINST_FIXTURES.datesNotKnown);
    expect(noDates.top.electionLine).toBe('');
    expect(noDates.facts[1]).toMatchObject({
      kind: 'phrase',
      phrase: 'not known yet',
      label: 'Days to file',
    });
    expect(altText(RUN_AGAINST_FIXTURES.datesNotKnown, t, FIXTURE_CTX)).toContain(
      'Filing deadline not known yet.',
    );

    const low = modelOf(RUN_AGAINST_FIXTURES.lowConfidence);
    expect(low.big).toMatchObject({ value: '$52,900', aboutWord: 'about' });
    expect(low.facts[1]).toMatchObject({ value: '12', aboutWord: null });

    expect(modelOf(RUN_AGAINST_FIXTURES.longTitle).top.illustrationId).toBe('water-district-board');
    expect(modelOf(RUN_AGAINST_FIXTURES.titleNotDrawable).top.title).toBe('County Treasurer');
  });

  it('an office with no holder shown keeps the issue kicker', () => {
    const model = modelOf(RUN_AGAINST_FIXTURES.noHolder);
    expect(model.top.kicker).toEqual({ issueId: 'property-taxes', label: 'Property taxes' });
    expect(model.top.holder).toBeNull();
    expect(model.top.photoHref).toBeNull();
    // Nothing else on the canvas moves: the same office with its holder has the same figures.
    const held = modelOf(RUN_AGAINST_FIXTURES.known);
    expect(model.top).toEqual({ ...held.top, holder: null });
    expect(model.big).toEqual(held.big);
    expect(model.facts).toEqual(held.facts);
    expect(model.sources).toEqual(held.sources);
    expect(modelOf(RUN_AGAINST_FIXTURES.noHolderNoIssue).top.kicker).toEqual({
      issueId: null,
      label: 'County office',
    });
  });

  it('a deadline in years is a date and not a count', () => {
    const model = modelOf(RUN_AGAINST_FIXTURES.farDeadline);
    expect(model.facts[1]).toEqual({
      kind: 'figure',
      value: 'Aug 2029',
      aboutWord: null,
      label: 'Filing closes',
      flag: false,
      dateLine: 'Mon, Aug 27, 2029',
    });
    expect(altText(RUN_AGAINST_FIXTURES.farDeadline, t, FIXTURE_CTX)).toContain(
      'Filing closes Monday, August 27, 2029.',
    );
  });

  it('a holder or an open seat keeps the issue kicker', () => {
    expect(modelOf(RUN_AGAINST_FIXTURES.known).top.kicker).toEqual({
      issueId: 'property-taxes',
      label: 'Property taxes',
    });
    const open = modelOf(RUN_AGAINST_FIXTURES.openSeatNoHolder).top;
    expect(open.kicker).toEqual({ issueId: 'property-taxes', label: 'Property taxes' });
    expect(open.holder).toEqual({ line1: 'Likely open seat', line2: 'term limit, by our count' });
    // An open seat with no lead issue keeps the level label.
    expect(
      modelOf(dataOf(officeWith({ openSeat: 'vacant', headlineIssueId: null, issues: [] }))).top
        .kicker,
    ).toEqual({ issueId: null, label: 'County office' });
  });

  it('sources choose two', () => {
    expect(modelOf(RUN_AGAINST_FIXTURES.known).sources).toEqual([PAY_LINE, FILING_LINE]);

    // The votes line is there too, and has no row while pay and filing take both.
    expect(officeSourceLines(FIXTURE_OFFICE, t, FIXTURE_CTX).map((entry) => entry.field)).toEqual([
      'pay',
      'filing',
      'votes',
    ]);

    const { payAnnualCents: _pay, ...withoutPay } = FIXTURE_OFFICE.fieldMeta;
    expect(modelOf(dataOf(officeWith({ fieldMeta: withoutPay }))).sources).toEqual([
      FILING_LINE,
      VOTES_LINE,
    ]);
    expect(modelOf(dataOf(officeWith({ fieldMeta: {} }))).sources).toEqual([VOTES_LINE]);
    expect(modelOf(dataOf(officeWith({ fieldMeta: {}, votesEstimated: false }))).sources).toEqual([
      'Votes: past election results.',
    ]);
  });

  it('photo through the options', () => {
    const options = {
      stickerAllowed: false,
      photoHrefFor: () => 'https://media.example/p.jpg',
    };
    expect(
      buildRunAgainstModel(RUN_AGAINST_FIXTURES.known, t, FIXTURE_CTX, options).top.photoHref,
    ).toBe('https://media.example/p.jpg');
    expect(
      buildRunAgainstModel(
        { ...RUN_AGAINST_FIXTURES.known, featuredPerson: null },
        t,
        FIXTURE_CTX,
        options,
      ).top.photoHref,
    ).toBeNull();
  });
});

/** An invented card line: an unopposed win, the turnout, the votes to win and the way onto the ballot. */
const CIVIC_LINE: OfficeSummary['winLine'] = {
  result: { kind: 'unopposed', year: 2024, nobodyElseRan: true, certified: true },
  turnout: { rateBp: 3100, baseKind: 'registered' },
  votes: { votesToWin: 2100, estimated: true },
  ballot: {
    deadline: { date: '2026-11-27', time: '17:00', timezone: 'America/Los_Angeles' },
    feeCents: 5000,
    signatures: 0,
  },
  money: null,
  record: null,
  notKnown: [],
};

const WIN_PROOF = {
  sourceUrl: 'https://example.test/fixture-source',
  checkedAt: '2026-11-09T15:00:00.000Z',
};

/** The same line with the holder's money and record clauses, as the API sends them. */
const MONEY_RECORD_LINE: OfficeSummary['winLine'] = {
  ...CIVIC_LINE,
  money: {
    personId: '01890000-0000-7000-8000-000000000b01',
    name: 'Dana Okafor',
    cycle: 2026,
    totalReceiptsCents: 15_200_000,
    largestKind: 'individuals',
    benchmarkCents: 9_800_000,
    proof: WIN_PROOF,
  },
  record: {
    personId: '01890000-0000-7000-8000-000000000b01',
    name: 'Dana Okafor',
    issueId: 'rent-housing',
    topicName: 'Housing costs',
    listedCount: 7,
    latest: {
      kind: 'vote',
      identifier: 'Fixture Ord. 2026-14',
      option: 'yes',
      date: '2026-01-08',
      itemUrl: 'https://example.test/fixture-roll-call-2026-14',
    },
    proof: WIN_PROOF,
  },
};

const SEPARATOR = ' · ';

function winLineOf(winLine: OfficeSummary['winLine']): string | null | undefined {
  return modelOf(dataOf(officeWith({ winLine }))).winLine;
}

describe('the win line', () => {
  it('the win line under the holder block', () => {
    // The clauses the API sends, worded by L-win-path, as far as one line of the measure holds.
    const short = winLineOf({ ...CIVIC_LINE, turnout: null, ballot: null });
    expect(short).toBe('Unopposed in 2024 · About 2,100 votes to win');
    expect(short).toBe(
      winLineText({ ...CIVIC_LINE, turnout: null, ballot: null }, 1, t, FIXTURE_CTX.locale),
    );
    // Nothing else of the model changes with it.
    const { winLine: _line, ...withLine } = modelOf(
      dataOf(officeWith({ winLine: { ...CIVIC_LINE, turnout: null, ballot: null } })),
    );
    const { winLine: _none, ...without } = modelOf(RUN_AGAINST_FIXTURES.known);
    expect(withLine).toEqual(without);
    // The money clause is drawn as it is sent, where the line has room for it.
    const { money } = MONEY_RECORD_LINE;
    expect(
      winLineOf({
        ...MONEY_RECORD_LINE,
        result: null,
        turnout: null,
        votes: null,
        ballot: null,
        record: null,
        money: money === null ? null : { ...money, benchmarkCents: null },
      }),
    ).toBe('Dana Okafor raised $152,000');
  });

  it('a long line leaves out whole clauses from the end', () => {
    const whole = winLineText(MONEY_RECORD_LINE, 1, t, FIXTURE_CTX.locale) ?? '';
    const clauses = whole.split(SEPARATOR);
    const drawn = winLineOf(MONEY_RECORD_LINE) ?? '';
    const kept = drawn.split(SEPARATOR);
    expect(measureText(whole, WIN_LINE_STYLE)).toBeGreaterThan(CANVAS.measure);
    expect(measureText(drawn, WIN_LINE_STYLE)).toBeLessThanOrEqual(CANVAS.measure);
    // What is drawn is the line's first clauses, each whole: nothing is cut and nothing reordered.
    expect(kept.length).toBeGreaterThan(0);
    expect(kept).toEqual(clauses.slice(0, kept.length));
    expect(drawn).not.toMatch(/…|\.\.\./u);
    // One more clause would leave the measure.
    const next = clauses.slice(0, kept.length + 1).join(SEPARATOR);
    expect(measureText(next, WIN_LINE_STYLE)).toBeGreaterThan(CANVAS.measure);
    // A clause too wide to stand alone leaves the canvas without a line: it is never cut to fit.
    const wide = winLineOf({
      ...MONEY_RECORD_LINE,
      result: null,
      turnout: null,
      votes: null,
      ballot: null,
      money: null,
      record:
        MONEY_RECORD_LINE.record === null
          ? null
          : {
              ...MONEY_RECORD_LINE.record,
              topicName: 'Property taxes, fair assessment and the county appraisal district',
            },
    });
    expect(wide).toBeNull();
  });

  it('says whether the drawn line states money or a record', () => {
    const drawn = (winLine: OfficeSummary['winLine'], over: Partial<OfficeSummary> = {}): boolean =>
      drawsMoneyOrRecord(officeWith({ winLine, ...over }), t, FIXTURE_CTX);
    const { money, record } = MONEY_RECORD_LINE;
    const none = { ...CIVIC_LINE, result: null, turnout: null, votes: null, ballot: null };
    const raised = {
      ...none,
      money: money === null ? null : { ...money, benchmarkCents: null },
    };
    expect(drawn(raised)).toBe(true);
    expect(drawn({ ...none, record })).toBe(true);
    expect(drawn(CIVIC_LINE)).toBe(false);
    // Both clauses are left out of a line that is too wide with them, and of an ended office.
    expect(winLineOf(MONEY_RECORD_LINE)).not.toMatch(/raised|Voted/u);
    expect(drawn(MONEY_RECORD_LINE)).toBe(false);
    expect(drawn(raised, { endedOn: '2026-01-01' })).toBe(false);
  });

  it('no win line draws nothing', () => {
    // Every clause null: the model has no line.
    expect(modelOf(RUN_AGAINST_FIXTURES.known).winLine).toBeNull();
    expect(
      winLineOf({
        ...CIVIC_LINE,
        result: null,
        turnout: null,
        votes: null,
        ballot: null,
      }),
    ).toBeNull();
    // Money and record sent null are never drawn.
    expect(winLineOf(CIVIC_LINE)).not.toMatch(/raised|Voted/u);
  });
});

describe('altText', () => {
  it('alt text sentences', () => {
    expect(altText(RUN_AGAINST_FIXTURES.known, t, FIXTURE_CTX)).toBe(KNOWN_ALT);
    expect(altTextSentences(RUN_AGAINST_FIXTURES.known, t, FIXTURE_CTX)).toEqual([
      'County Treasurer, Fixture Wren County, ZZ.',
      'Held by Carol Wynn since 2019.',
      'Pays $52,900 a year.',
      'About 2,100 votes to win.',
      'Filing closes in 12 days, on Friday, November 27, 2026.',
    ]);
    expect(altText(RUN_AGAINST_FIXTURES.allUnknown, t, FIXTURE_CTX)).toBe(
      'County Treasurer, Fixture Wren County, ZZ. Pay not known yet. Votes to win not known yet. ' +
        'Filing deadline not known yet.',
    );
    // The alt text has the title as written, though the canvas draws the office type's name.
    expect(altTextSentences(RUN_AGAINST_FIXTURES.titleNotDrawable, t, FIXTURE_CTX)[0]).toBe(
      'Fixture Treasurer of Kaʻū, Fixture Wren County, ZZ.',
    );
    // An open seat always says which of the three it is.
    const openSentence = (openSeat: OfficeSummary['openSeat']): string | undefined =>
      altTextSentences(dataOf(officeWith({ openSeat })), t, FIXTURE_CTX)[1];
    expect(openSentence('vacant')).toBe('Open seat: it is vacant.');
    expect(openSentence('term_limited')).toBe(
      'Likely open seat: by our count, the holder has reached the term limit.',
    );
    expect(openSentence('not_running')).toBe(
      'Likely open seat: the holder is not on the list of candidates.',
    );
    expect(
      altTextSentences(
        dataOf(officeWith({ filingDeadline: deadlineOn('2026-11-15') })),
        t,
        FIXTURE_CTX,
      ).at(-1),
    ).toBe('Filing closes today, hour not known.');
  });

  it('alt text unchanged', () => {
    const sentences = altTextSentences(RUN_AGAINST_FIXTURES.noHolder, t, FIXTURE_CTX);
    // The kicker is not in the alt text: the list is the held office's without its holder sentence.
    const held = altTextSentences(RUN_AGAINST_FIXTURES.known, t, FIXTURE_CTX);
    expect(held[1]).toBe('Held by Carol Wynn since 2019.');
    expect(sentences).toEqual([held[0], ...held.slice(2)]);
    expect(sentences).toHaveLength(4);
    expect(altText(RUN_AGAINST_FIXTURES.noHolder, t, FIXTURE_CTX)).not.toContain('Run for');
  });

  it('the other sentences', () => {
    const sentences = (overrides: Parameters<typeof officeWith>[0]): string[] =>
      altTextSentences(dataOf(officeWith(overrides)), t, FIXTURE_CTX);
    expect(altTextSentences(RUN_AGAINST_FIXTURES.lowConfidence, t, FIXTURE_CTX)[2]).toBe(
      'Pays about $52,900 a year.',
    );
    // The fixture seat is on a nonpartisan ballot: without a year the canvas says so, and so does this.
    expect(sentences({ featuredHolderSince: null })[1]).toBe('Carol Wynn, Nonpartisan, holds it.');
    expect(sentences({ featuredHolderSince: null, partisan: null })[1]).toBe('Held by Carol Wynn.');
    expect(
      sentences({
        payAnnualCents: null,
        payKind: 'per_meeting',
        payAmountCents: 10000,
        payPeriod: 'meeting',
      })[2],
    ).toBe('Pays $100 per meeting.');
    expect(
      sentences({
        payAnnualCents: null,
        payKind: 'stipend',
        payAmountCents: 60000,
        payPeriod: 'month',
      })[2],
    ).toBe('Pays $600 a month.');
    expect(
      sentences({
        payKind: 'stipend',
        payAnnualCents: null,
        payAmountCents: 12000,
        payPeriod: 'day',
      })[2],
    ).toBe('Pays $120 per day of service.');
    expect(sentences({ payKind: 'none' })[2]).toBe('Unpaid.');
    expect(sentences({ votesEstimated: false })[3]).toBe('2,100 votes to win.');
    expect(sentences({ filingDeadline: deadlineOn('2026-11-14') }).at(-1)).toBe(
      'Filing is closed.',
    );
    const near = { filingDeadline: deadlineOn('2026-11-19') };
    expect(
      sentences({ ...near, filingStatus: 'not_open_yet', filingOpens: '2026-11-17' }).at(-1),
    ).toBe('Filing opens Tuesday, November 17, 2026 and closes Thursday, November 19, 2026.');
    expect(sentences({ ...near, filingStatus: 'opens_not_known' }).at(-1)).toBe(
      'Filing closes Thursday, November 19, 2026.',
    );
    // The last day after the closing hour: the status is closed while the date is still today.
    expect(
      sentences({ filingDeadline: deadlineOn('2026-11-15'), filingStatus: 'closed' }).at(-1),
    ).toBe('Filing is closed.');
    expect(sentences({ filingDeadline: null, filingStatus: 'no_election' }).at(-1)).toBe(
      'Next election not known yet.',
    );
    const seat = {
      filingDeadline: null,
      filingStatus: 'no_election',
      nextElection: null,
    } as const;
    expect(sentences({ ...seat, retiredAt: '2026-10-01T00:00:00.000Z' }).at(-1)).toBe(
      'This office is no longer listed.',
    );
    expect(sentences({ ...seat, partySelection: 'caucus' }).at(-1)).toBe(
      'Filled at a party caucus, not by filing.',
    );
    expect(sentences({ ...seat, partySelection: 'party_meeting' }).at(-1)).toBe(
      'Filled at a party meeting, not by filing.',
    );
    // With an election on file only the closing date is not known.
    expect(
      sentences({
        filingDeadline: null,
        filingStatus: 'dates_not_known',
        partySelection: 'party_meeting',
      }).at(-1),
    ).toBe('Filing deadline not known yet.');
  });
});

describe('the depth cases', () => {
  const sentencesOf = (data: RunAgainstData): string[] => altTextSentences(data, t, FIXTURE_CTX);
  /** The data of a fixture with its office changed. */
  const withOffice = (
    data: RunAgainstData,
    overrides: Partial<RunAgainstData['office']>,
  ): RunAgainstData => ({ ...data, office: { ...data.office, ...overrides } });

  it('alt text names the party', () => {
    // Where the canvas's holder line names the party, the holder sentence does, in the same words.
    const noYear = withOffice(runAgainstHolderParty, { featuredHolderSince: null });
    expect(modelOf(noYear).top.holder?.line2).toBe('Democratic · holder');
    expect(sentencesOf(noYear)[1]).toBe('Carol Wynn, Democratic, holds it.');

    const green: RunAgainstData['office']['featuredHolderParty'] = {
      kind: 'party',
      key: 'green',
      name: 'Green',
      lines: [],
      sourceUrl: 'https://elections.wrencounty.example/roster',
      asOf: '2026-11-09',
      stale: false,
      conflict: false,
    };
    const withYear = withOffice(runAgainstHolderParty, { featuredHolderParty: green });
    expect(modelOf(withYear).top.holder?.line2).toBe('Green · holder since 2019');
    expect(sentencesOf(withYear)[1]).toBe('Carol Wynn, Green, has held it since 2019.');

    // Where the line has no room for the party, neither names it.
    expect(modelOf(runAgainstHolderParty).top.holder?.line2).toBe('holder since 2019');
    expect(sentencesOf(runAgainstHolderParty)[1]).toBe('Held by Carol Wynn since 2019.');
    expect(modelOf(runAgainstHolderNonpartisan).top.holder?.line2).toBe('holder since 2019');
    expect(sentencesOf(runAgainstHolderNonpartisan)[1]).toBe('Held by Carol Wynn since 2019.');
    // A party that sources differ on is said on the page only.
    const disputed = withOffice(noYear, { featuredHolderParty: { ...green, conflict: true } });
    expect(sentencesOf(disputed)[1]).toBe('Held by Carol Wynn.');
  });

  it('a pay known only as its maximum', () => {
    const model = modelOf(runAgainstPayUpTo);
    expect(model.big).toEqual({
      kind: 'figure',
      value: '$12,000',
      aboutWord: 'up to',
      caption: 'a year · about 20 hours a week',
    });
    expect(model.facts.map((fact) => fact.label)).toEqual(['Votes to win', 'Days to file']);
    expect(runAgainstFitProblems(model)).toEqual([]);
    expect(sentencesOf(runAgainstPayUpTo)[2]).toBe('Pays up to $12,000 a year.');
    const perMeeting = withOffice(runAgainstPayUpTo, {
      payMaxCents: 15000,
      payMaxPeriod: 'meeting',
      payMaxAnnualCents: null,
    });
    expect(modelOf(perMeeting).big).toMatchObject({ value: '$150', aboutWord: 'up to' });
    expect(sentencesOf(perMeeting)[2]).toBe('Pays up to $150 a meeting.');
    expect(sentencesOf(withOffice(perMeeting, { payMaxPeriod: 'month' }))[2]).toBe(
      'Pays up to $150 a month.',
    );
    expect(sentencesOf(withOffice(perMeeting, { payMaxPeriod: 'day' }))[2]).toBe(
      'Pays up to $150 per day of service.',
    );
  });

  it('a pay known only as its minimum is the first fact, and never the big number of a known count', () => {
    const model = modelOf(runAgainstPayAtLeast);
    expect(model.big).toMatchObject({ kind: 'figure', caption: 'votes to win' });
    expect(model.facts[0]).toEqual({
      kind: 'figure',
      value: '$30,000',
      aboutWord: null,
      label: 'Least pay by law',
      flag: false,
      dateLine: 'a year',
    });
    expect(model.facts[1]).toMatchObject({ label: 'Days to file' });
    expect(model.sources[0]).toMatch(/^Pay law: /);
    expect(runAgainstFitProblems(model)).toEqual([]);
    expect(sentencesOf(runAgainstPayAtLeast)).toContain(
      'By law, the pay is at least $30,000 a year.',
    );
    // A minimum of several digits is whole, never rounded to more than the law says.
    const odd = modelOf(withOffice(runAgainstPayAtLeast, { payMinCents: 17_495_000 }));
    expect(odd.facts[0]).toMatchObject({ value: '$174,950' });
    expect(runAgainstFitProblems(odd)).toEqual([]);
    for (const [period, dateLine] of [
      ['month', 'a month'],
      ['meeting', 'per meeting'],
      ['day', 'per day served'],
    ] as const) {
      const other = modelOf(withOffice(runAgainstPayAtLeast, { payMinPeriod: period }));
      expect(other.facts[0]).toMatchObject({ dateLine });
      expect(runAgainstFitProblems(other)).toEqual([]);
    }
  });

  it('with no other number the pay is not known in the big slot, over the minimum as a fact', () => {
    const bare = withOffice(runAgainstPayAtLeast, {
      votesToWin: null,
      filingDeadline: null,
      filingStatus: 'dates_not_known',
    });
    const model = modelOf(bare);
    expect(model.big).toEqual({ kind: 'unknown', phrase: 'not known yet', caption: 'pay' });
    expect(model.facts[0]).toMatchObject({ value: '$30,000', label: 'Least pay by law' });
    expect(model.facts[1]).toMatchObject({ kind: 'phrase', label: 'Days to file' });
    expect(runAgainstFitProblems(model)).toEqual([]);
  });

  it('an answer without the minimum and seat fields draws the card as it was drawn before them', () => {
    const {
      seatsKnown: _seats,
      payMinCents: _cents,
      payMinPeriod: _period,
      payMinAnnualCents: _annual,
      ...older
    } = runAgainstPayAtLeast.office;
    const data = { ...runAgainstPayAtLeast, office: older as OfficeSummary };
    const model = modelOf(data);
    expect(model.facts[0]).toMatchObject({ kind: 'phrase', label: 'Pay' });
    expect(JSON.stringify(model)).not.toMatch(/by law|Pay law|undefined|NaN/);
    expect(sentencesOf(data).join(' ')).not.toMatch(/by law|undefined|NaN/i);
  });

  it('a known pay or a maximum wins over the minimum', () => {
    const paid = withOffice(runAgainstPayAtLeast, { payAnnualCents: 5_290_000, payKind: 'salary' });
    expect(modelOf(paid).big).toMatchObject({ value: '$52,900', aboutWord: null });
    const capped = withOffice(runAgainstPayAtLeast, {
      payMaxCents: 6_000_000,
      payMaxPeriod: 'year',
    });
    expect(modelOf(capped).big).toMatchObject({ value: '$60,000', aboutWord: 'up to' });
    for (const data of [paid, capped]) {
      expect(sentencesOf(data).join(' ')).not.toContain('at least');
      expect(modelOf(data).sources.join(' ')).not.toContain('Pay law');
    }
  });

  it("president's figure", () => {
    // With the pay not known the votes take the figure tile: the electoral count under its words.
    const noPay = withOffice(runAgainstPresident, {
      payAnnualCents: null,
      payKind: null,
      payAmountCents: null,
      payPeriod: null,
      fieldMeta: {},
    });
    const model = modelOf(noPay);
    expect(model.big).toEqual({
      kind: 'figure',
      value: '270',
      aboutWord: null,
      caption: 'electoral votes win it',
    });
    expect(model.facts[0]).toMatchObject({ kind: 'phrase', label: 'Pay' });
    expect(runAgainstFitProblems(model)).toEqual([]);
    expect(sentencesOf(noPay)).toContain('270 electoral votes win it.');
    expect(sentencesOf(noPay)).not.toContain('Votes to win not known yet.');

    // The President's pay is known, so the pay is the figure and the votes are a fact. A fact
    // tile's label has no room for the catalog's words, so the tile keeps the votes to win: the
    // canvas never draws a line cut, and the alt text says what the canvas shows.
    const president = modelOf(runAgainstPresident);
    expect(president.big).toMatchObject({ value: '$400,000', caption: 'a year · full time' });
    expect(president.facts[0]).toEqual({
      kind: 'phrase',
      phrase: 'not known yet',
      label: 'Votes to win',
      dateLine: null,
    });
    expect(runAgainstFitProblems(president)).toEqual([]);
    expect(sentencesOf(runAgainstPresident)).toContain('Votes to win not known yet.');
  });

  it('an answer without the last day of the government draws the card of an office that stands', () => {
    const standing = dataOf(officeWith({}));
    const older = structuredClone(standing);
    Reflect.deleteProperty(older.office, 'endedOn');
    expect(modelOf(older)).toEqual(modelOf(standing));
    expect(altTextSentences(older, t, FIXTURE_CTX)).toEqual(
      altTextSentences(standing, t, FIXTURE_CTX),
    );
  });

  it('an office whose government has ended invites nobody to run', () => {
    // Everything that would sell it is still on the row: a margin, a pay, votes and a deadline.
    const ended = dataOf(officeWith({ endedOn: '2026-06-30', openSeat: 'vacant' }));
    const model = modelOf(ended);
    expect(model.top.electionLine).toBe('Ended Jun 30, 2026');
    expect(model.top.sticker).toBeNull();
    expect(model.big).toEqual({
      kind: 'unknown',
      phrase: 'Ended',
      caption: 'this government no longer exists',
    });
    expect(model.facts.map((fact) => fact.kind)).toEqual(['phrase', 'phrase']);
    expect(model.facts.map((fact) => fact.label)).toEqual(['Filing', 'Next election']);
    expect(model.sources).toEqual([]);
    expect(model.winLine).toBeNull();
    expect(runAgainstFitProblems(model)).toEqual([]);
    expect(altTextSentences(ended, t, FIXTURE_CTX)).toEqual([
      'County Treasurer, Fixture Wren County, ZZ.',
      'This government ended on June 30, 2026. No one can run for this office.',
    ]);
  });
});
