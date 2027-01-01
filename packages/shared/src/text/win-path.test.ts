import { describe, expect, it } from 'vitest';
import { office } from '../i18n/en/office.ts';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import { createI18n } from '../i18n/index.ts';
import type { OfficeWinLine, WinPath, WinRecordTopic } from '../schemas/civic.ts';
import { officeWinLineFull, winLineNotKnown, winPathFull } from '../schemas/civic.fixtures.ts';
import { recordTopicSentences, winLineText, winPathSentences } from './win-path.ts';

const t = englishT();
const LOCALE = 'en';
const ONE_SEAT = { seats: 1, seatsKnown: true, title: 'Fixture Office' };
const THREE_SEATS = { seats: 3, seatsKnown: true, title: 'Fixture Board' };
/** How an office whose number of seats is not known is sent: `seats` is 1 and says nothing (D-1111). */
const SEATS_NOT_KNOWN = { seats: 1, seatsKnown: false, title: 'Fixture Office' };

const RESULT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f90';
const PROOF = {
  sourceUrl: 'https://example.test/fixture-win-proof',
  checkedAt: '2027-01-15T10:00:00.000Z',
};

type Part<K extends keyof WinPath> = WinPath[K];

function withResult(result: Partial<Part<'result'>>): WinPath {
  return { ...winPathFull, result: { ...winPathFull.result, ...result } };
}

function withVotes(votes: Partial<Part<'votes'>>): WinPath {
  return { ...winPathFull, votes: { ...winPathFull.votes, ...votes } };
}

const GENERAL = winPathFull.result.general;
if (GENERAL === null) {
  throw new Error('The full win path fixture has a general result.');
}
const TOPIC = winPathFull.record.topics[0];
if (TOPIC === undefined) {
  throw new Error('The full win path fixture has a record topic.');
}
const LATEST_ROW = TOPIC.latest[0];
if (LATEST_ROW === undefined) {
  throw new Error('The full win path fixture has a latest record row.');
}

/** W2's result: the 2024 general, uncontested and certified. */
const W2_RESULT: Part<'result'> = {
  ...winPathFull.result,
  general: {
    ...GENERAL,
    contested: false,
    nobodyElseRan: true,
    marginVotes: null,
    marginPoints: null,
  },
  turnout: null,
};

describe('winPathSentences result', () => {
  it('W1 won by votes and points with registered turnout', () => {
    expect(winPathSentences(winPathFull, ONE_SEAT, t, LOCALE).result).toEqual([
      'Won by 5,400 votes (10.4 points) in 2024.',
      '44.1% of registered voters cast a ballot in this race.',
    ]);
  });

  it('W2 ran unopposed', () => {
    expect(
      winPathSentences({ ...winPathFull, result: W2_RESULT }, ONE_SEAT, t, LOCALE).result,
    ).toEqual(['The winner ran unopposed in 2024.']);
  });

  it('W3 an uncertified result says unofficial in the sentence', () => {
    const path = withResult({ general: { ...GENERAL, certified: false } });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      'Won by 5,400 votes (10.4 points) in 2024, unofficial.',
      '44.1% of registered voters cast a ballot in this race.',
    ]);
  });

  it('W4 the closest seat of a three-seat race', () => {
    const path = withResult({
      general: {
        ...GENERAL,
        electionDate: '2025-11-04',
        totalVotes: 9_800,
        marginVotes: 210,
        marginPoints: 2.1,
      },
      turnout: null,
    });
    expect(winPathSentences(path, THREE_SEATS, t, LOCALE).result).toEqual([
      'The closest seat was won by 210 votes (2.1 points) in 2025.',
    ]);
  });

  it('a race whose number of seats is not known is decided, never won by one person', () => {
    const said = (general: Partial<typeof GENERAL>): string | undefined => {
      const path = withResult({ general: { ...GENERAL, ...general }, turnout: null });
      return winPathSentences(path, SEATS_NOT_KNOWN, t, LOCALE).result[0];
    };
    expect(said({})).toBe('Decided by 5,400 votes (10.4 points) in 2024.');
    expect(said({ certified: false })).toBe(
      'Decided by 5,400 votes (10.4 points) in 2024, unofficial.',
    );
    expect(said({ marginPoints: null })).toBe('Decided by 5,400 votes in 2024.');
    expect(said({ marginPoints: null, certified: false })).toBe(
      'Decided by 5,400 votes in 2024, unofficial.',
    );
    const alone = { contested: false, nobodyElseRan: true };
    expect(said(alone)).toBe('The race was uncontested in 2024.');
    expect(said({ ...alone, certified: false })).toBe(
      'The race was uncontested in 2024, unofficial.',
    );
  });

  it('says only that no other candidate was listed where votes went to names not listed', () => {
    const said = (over: Partial<typeof GENERAL>, seats: typeof ONE_SEAT): string | undefined => {
      const general = { ...GENERAL, contested: false, nobodyElseRan: false, ...over };
      return winPathSentences(withResult({ general, turnout: null }), seats, t, LOCALE).result[0];
    };
    for (const seats of [ONE_SEAT, THREE_SEATS, SEATS_NOT_KNOWN]) {
      expect(said({}, seats)).toBe('No other candidate was listed in 2024.');
      expect(said({ certified: false }, seats)).toBe(
        'No other candidate was listed in 2024, unofficial.',
      );
    }
    expect(said({ nobodyElseRan: true }, ONE_SEAT)).toBe('The winner ran unopposed in 2024.');
  });

  it('W5 a retention result kept the holder', () => {
    const path = withResult({
      general: null,
      retention: {
        resultId: RESULT_ID,
        electionDate: '2024-11-05',
        yesVotes: 61_200,
        noVotes: 28_800,
        yesPoints: 68,
        certified: true,
        retained: true,
        proof: PROOF,
      },
      turnout: null,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      'Kept in office with 68.0% yes in 2024.',
    ]);
  });

  it('W6 a result nobody knows is not said', () => {
    const path = withResult({ status: 'not_known', general: null, retention: null, turnout: null });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([]);
  });

  // D-1049: the stored outcome under the state's cited threshold decides, never yes against no.
  it('a retention loss above 50% yes is not kept, unofficial when uncertified', () => {
    // Under a 60% rule, 56% yes is a loss.
    const path = withResult({
      general: null,
      retention: {
        resultId: RESULT_ID,
        electionDate: '2024-11-05',
        yesVotes: 56_000,
        noVotes: 44_000,
        yesPoints: 56,
        certified: false,
        retained: false,
        proof: PROOF,
      },
      turnout: null,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      'Not kept in office: 56.0% yes in 2024, unofficial.',
    ]);
  });

  it('a tie under an at_least 50% rule is kept', () => {
    const path = withResult({
      general: null,
      retention: {
        resultId: RESULT_ID,
        electionDate: '2024-11-05',
        yesVotes: 40_000,
        noVotes: 40_000,
        yesPoints: 50,
        certified: true,
        retained: true,
        proof: PROOF,
      },
      turnout: null,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      'Kept in office with 50.0% yes in 2024.',
    ]);
  });

  it('a retention result with no stored outcome says the yes share only', () => {
    const path = withResult({
      general: null,
      retention: {
        resultId: RESULT_ID,
        electionDate: '2024-11-05',
        yesVotes: 61_200,
        noVotes: 28_800,
        yesPoints: 68,
        certified: true,
        retained: null,
        proof: PROOF,
      },
      turnout: null,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      '68.0% yes in the 2024 retention election.',
    ]);
  });

  it('a margin with no points, and adults turnout', () => {
    const path = withResult({
      general: { ...GENERAL, marginPoints: null, marginVotes: 1 },
      turnout: {
        ballots: 3_720,
        base: 12_000,
        baseKind: 'adults',
        rateBp: 3_100,
        baseProof: PROOF,
      },
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      'Won by 1 vote in 2024.',
      'Votes in this race equalled 31.0% of adults living in the district.',
    ]);
  });

  it('a result that two sources differ on is not said at all', () => {
    expect(winPathSentences(withResult({ conflict: true }), ONE_SEAT, t, LOCALE).result).toEqual(
      [],
    );
  });

  it('a not_shown result gives nothing', () => {
    expect(
      winPathSentences(withResult({ status: 'not_shown' }), ONE_SEAT, t, LOCALE).result,
    ).toEqual([]);
  });
});

describe('winPathSentences votes', () => {
  it('W7 one figure, with no range and no score of ours', () => {
    expect(winPathSentences(winPathFull, ONE_SEAT, t, LOCALE).votes).toEqual([
      'About 2,200 votes should win it next time.',
    ]);
  });

  it('W8 the same figure worked out from results, and a primary that decides', () => {
    const path = withVotes({
      votesToWin: 4_523,
      votesLow: null,
      votesHigh: null,
      estimated: false,
      basis: 'results',
      ease: 46,
      easeConfidence: 'high',
      decidedIn: 'primary',
      openSeat: null,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).votes).toEqual([
      'About 4,523 votes should win it next time.',
      'The primary decides this one.',
    ]);
  });

  it('an open seat a source tells of, never one worked out by counting terms', () => {
    const said = (openSeat: Part<'votes'>['openSeat']): string[] =>
      winPathSentences(withVotes({ votesToWin: null, openSeat }), ONE_SEAT, t, LOCALE).votes;
    expect(said('vacant')).toEqual(['The seat is vacant.']);
    expect(said('not_running')).toEqual([
      'The incumbent is not on the list of candidates for the next vote.',
    ]);
    expect(said('term_limited')).toEqual([]);
  });

  it('votes to win nobody knows are not said', () => {
    const path = withVotes({ status: 'not_known', votesToWin: null });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).votes).toEqual([]);
  });
});

describe('what it takes to win an office', () => {
  it('says nothing of the money or the record of its holder, nor what a filing costs', () => {
    const said = winPathSentences(winPathFull, ONE_SEAT, t, LOCALE);
    expect(Object.keys(said)).toEqual(['result', 'votes']);
    expect(Object.values(said).flat().join(' ')).not.toMatch(/Fixture Holder|raised|Voted|fee/);
  });
});

describe('recordTopicSentences', () => {
  it('W12 the count and the latest vote', () => {
    expect(recordTopicSentences('Fixture Holder', TOPIC, t, LOCALE)).toEqual([
      'Fixture Holder has 7 recorded votes on Housing costs.',
      'Voted yes on H.R. 1834, "A bill", on January 8, 2026.',
    ]);
    // With nobody to say it of, the rows alone.
    expect(recordTopicSentences(null, TOPIC, t, LOCALE)).toEqual([
      'Voted yes on H.R. 1834, "A bill", on January 8, 2026.',
    ]);
  });

  it('says no number where no vote is under the topic: the rest stands alone', () => {
    const ownWords = {
      quote: 'Rents are too high.',
      sourceUrl: 'https://example.test/fixture-quote',
      sourceDomain: 'example.test',
      pageDate: '2026-02-01',
    };
    const topic: WinRecordTopic = { ...TOPIC, listedCount: 0, latest: [], ownWords };
    const said = recordTopicSentences('Fixture Holder', topic, t, LOCALE);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('Rents are too high.');
    expect(said.join(' ')).not.toMatch(/recorded vote/u);
  });

  it('a sponsored bill, executive and local rows, and own words quoted verbatim', () => {
    const topic: WinRecordTopic = {
      ...TOPIC,
      listedCount: 1,
      latest: [
        { ...LATEST_ROW, kind: 'sponsored', option: null, identifier: 'S. 12', title: 'B bill' },
        { ...LATEST_ROW, kind: 'executive', option: null, identifier: 'EO 4', title: 'C order' },
        { ...LATEST_ROW, kind: 'local_vote', option: 'not_voting', identifier: 'Item 7' },
        { ...LATEST_ROW, kind: 'vote', option: null, identifier: 'H.R. 9' },
      ],
      ownWords: {
        quote: '  Rents are  too high.',
        sourceUrl: 'https://example.test/fixture-quote',
        sourceDomain: 'example.test',
        pageDate: '2026-02-01',
      },
    };
    expect(recordTopicSentences('Fixture Holder', topic, t, LOCALE)).toEqual([
      'Fixture Holder has 1 recorded vote on Housing costs.',
      'Sponsored S. 12, "B bill", on January 8, 2026.',
      'Sponsored EO 4, "C order", on January 8, 2026.',
      'Voted not voting on Item 7, "A bill", on January 8, 2026.',
      'Has said: "  Rents are  too high." (February 1, 2026).',
    ]);
  });
});

describe('winLineText', () => {
  it('W15 the line of an unopposed office, without the money and the record the answer sends', () => {
    expect(officeWinLineFull.money).not.toBeNull();
    expect(officeWinLineFull.record).not.toBeNull();
    expect(winLineText(officeWinLineFull, t, LOCALE)).toBe(
      'Unopposed in 2024 · 31.0% turnout · About 2,200 votes to win · File by March 3, 2027',
    );
    const alone: OfficeWinLine = { ...winLineNotKnown, money: officeWinLineFull.money };
    expect(winLineText(alone, t, LOCALE)).toBeNull();
  });

  it('says no more than that nobody else was listed where the answer does not bear out more', () => {
    const said = (verdict: object): string | null => {
      const result = { kind: 'unopposed' as const, year: 2024, certified: true, ...verdict };
      return winLineText({ ...winLineNotKnown, result } as OfficeWinLine, t, LOCALE);
    };
    expect(said({ nobodyElseRan: true })).toBe('Unopposed in 2024');
    expect(said({ nobodyElseRan: false })).toBe('Nobody else listed in 2024');
    // From before the verdict was sent.
    expect(said({})).toBe('Nobody else listed in 2024');
  });

  it('W16 every part null gives null', () => {
    expect(winLineText(winLineNotKnown, t, LOCALE)).toBeNull();
  });

  it('the line of a race whose number of seats is not known', () => {
    const result = {
      kind: 'margin' as const,
      year: 2024,
      marginVotes: 5_400,
      marginPoints: 10.4,
      seats: null,
      certified: true,
    };
    expect(winLineText({ ...winLineNotKnown, result }, t, LOCALE)).toBe(
      'Decided by 5,400 votes in 2024',
    );
  });

  it('a margin, a retention and votes from results; a fee and signatures alone say nothing', () => {
    const line: OfficeWinLine = {
      ...officeWinLineFull,
      result: {
        kind: 'margin',
        year: 2024,
        marginVotes: 5_400,
        marginPoints: 10.4,
        seats: 1,
        certified: true,
      },
      turnout: null,
      votes: { votesToWin: 4_523, estimated: false },
      ballot: { deadline: null, feeCents: 0, signatures: 1 },
    };
    expect(winLineText(line, t, LOCALE)).toBe('Won by 5,400 votes in 2024 · 4,523 votes to win');
    const said = (over: Partial<OfficeWinLine>): string | null =>
      winLineText({ ...winLineNotKnown, ...over }, t, LOCALE);
    expect(said({ ballot: { deadline: null, feeCents: 5_000, signatures: 1_200 } })).toBeNull();
    expect(said({ result: { kind: 'retained', year: 2024, yesPoints: 68, certified: true } })).toBe(
      'Kept with 68.0% yes in 2024',
    );
    expect(
      said({ result: { kind: 'not_retained', year: 2022, yesPoints: 41.5, certified: true } }),
    ).toBe('Not kept in 2022');
    // D-1049: with no stored outcome, the yes share and nothing about the outcome.
    expect(
      said({ result: { kind: 'retention', year: 2024, yesPoints: 56, certified: true } }),
    ).toBe('56.0% yes in the 2024 retention');
  });

  it('the separator is a middle dot between spaces', () => {
    expect(t('office:winPath.line.separator')).toBe(' · ');
  });
});

describe('the win path keys', () => {
  function winPathValues(): string[] {
    const values: string[] = [];
    const visit = (value: unknown): void => {
      if (typeof value === 'string') {
        values.push(value);
      } else if (typeof value === 'object' && value !== null) {
        Object.values(value).forEach(visit);
      }
    };
    visit(office.winPath);
    return values;
  }

  it('no win path value tells the reader how to vote', () => {
    const banned = /vote for|vote against|you should|support them|\bbest\b|\bworst\b/i;
    for (const value of winPathValues()) {
      expect(value).not.toMatch(banned);
    }
  });

  it('every key used exists in the catalog', () => {
    const used = new Set<string>();
    const recording: TFunction = (key, vars) => {
      used.add(key);
      return t(key, vars);
    };
    const i18n = createI18n();
    const paths: WinPath[] = [
      winPathFull,
      { ...winPathFull, result: W2_RESULT },
      withResult({ general: { ...GENERAL, certified: false } }),
      withResult({
        general: { ...GENERAL, contested: false, nobodyElseRan: true, certified: false },
      }),
      ...[true, false].map((certified) =>
        withResult({ general: { ...GENERAL, contested: false, nobodyElseRan: false, certified } }),
      ),
      withResult({ general: { ...GENERAL, marginPoints: null } }),
      withResult({ general: { ...GENERAL, marginPoints: null, certified: false } }),
      withResult({
        turnout: { ballots: 1, base: 2, baseKind: 'adults', rateBp: 5_000, baseProof: PROOF },
      }),
      withVotes({ decidedIn: 'primary', openSeat: 'vacant' }),
      withVotes({ openSeat: 'not_running' }),
    ];
    for (const path of paths) {
      winPathSentences(path, ONE_SEAT, recording, LOCALE);
      winPathSentences(path, THREE_SEATS, recording, LOCALE);
      winPathSentences(path, SEATS_NOT_KNOWN, recording, LOCALE);
    }
    winPathSentences(
      withResult({
        general: null,
        retention: {
          resultId: RESULT_ID,
          electionDate: '2024-11-05',
          yesVotes: 1,
          noVotes: 2,
          yesPoints: 33.3,
          certified: true,
          retained: false,
          proof: PROOF,
        },
      }),
      ONE_SEAT,
      recording,
      LOCALE,
    );
    for (const certified of [true, false]) {
      for (const retained of [true, false, null]) {
        winPathSentences(
          withResult({
            general: null,
            retention: {
              resultId: RESULT_ID,
              electionDate: '2024-11-05',
              yesVotes: 2,
              noVotes: 2,
              yesPoints: 50,
              certified,
              retained,
              proof: PROOF,
            },
          }),
          ONE_SEAT,
          recording,
          LOCALE,
        );
      }
    }
    winPathSentences(
      withResult({ general: { ...GENERAL, certified: false } }),
      THREE_SEATS,
      recording,
      LOCALE,
    );
    recordTopicSentences(
      'Fixture Holder',
      {
        ...TOPIC,
        latest: [
          ...(['yes', 'no', 'present', 'abstain', 'absent', 'excused', 'not_voting'] as const).map(
            (option) => ({ ...LATEST_ROW, option }),
          ),
          { ...LATEST_ROW, kind: 'sponsored', option: null },
        ],
        ownWords: {
          quote: 'Fixture quote.',
          sourceUrl: 'https://example.test/fixture-quote',
          sourceDomain: 'example.test',
          pageDate: '2026-02-01',
        },
      },
      recording,
      LOCALE,
    );
    const lines: OfficeWinLine[] = [
      officeWinLineFull,
      {
        ...officeWinLineFull,
        result: {
          kind: 'margin',
          year: 2024,
          marginVotes: 2,
          marginPoints: null,
          seats: 1,
          certified: true,
        },
        votes: { votesToWin: 10, estimated: false },
      },
      {
        ...officeWinLineFull,
        result: { kind: 'retained', year: 2024, yesPoints: 60, certified: true },
      },
      {
        ...winLineNotKnown,
        result: { kind: 'not_retained', year: 2024, yesPoints: 40, certified: true },
      },
      {
        ...winLineNotKnown,
        result: {
          kind: 'margin',
          year: 2024,
          marginVotes: 2,
          marginPoints: null,
          seats: null,
          certified: true,
        },
      },
      {
        ...winLineNotKnown,
        result: { kind: 'retention', year: 2024, yesPoints: 56, certified: true },
      },
      {
        ...winLineNotKnown,
        result: { kind: 'unopposed', year: 2024, nobodyElseRan: false, certified: true },
      },
    ];
    for (const line of lines) {
      winLineText(line, recording, LOCALE);
    }

    for (const key of used) {
      expect(i18n.exists(key) || i18n.exists(key, { count: 2 }), key).toBe(true);
    }
    // Every win path key of the catalog is one the function can return.
    const defined = new Set<string>();
    const visit = (value: unknown, prefix: string): void => {
      if (typeof value === 'string') {
        defined.add(`office:${prefix.replace(/_(?:one|other)$/, '')}`);
      } else if (typeof value === 'object' && value !== null) {
        for (const [key, child] of Object.entries(value)) {
          visit(child, `${prefix}.${key}`);
        }
      }
    };
    visit(office.winPath, 'winPath');
    for (const key of defined) {
      expect(used.has(key), key).toBe(true);
    }
  });
});
