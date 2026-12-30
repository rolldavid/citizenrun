import type { CandidacyView } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { HEADLINE_FIXTURES } from '../__fixtures__/headline.fixtures.ts';
import { FIXTURE_CTX, FIXTURE_FIVE_DAYS } from '../__fixtures__/office.fixtures.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { deadlineOn, t } from '../regions/testing/support.ts';
import { headlineFitProblems, layoutHeadline } from '../templates/headline.tsx';
import type { NewFilingData } from './card-data.ts';
import { altText, altTextSentences, buildNewFilingModel } from './new-filing.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const ctx = FIXTURE_CTX;
const data = HEADLINE_FIXTURES.newFiling;

function withCandidacy(overrides: Partial<CandidacyView>): NewFilingData {
  return { ...data, candidacy: { ...data.candidacy, ...overrides } };
}

/** The bottom of a model that must hold facts. */
function factsOf(input: NewFilingData) {
  const model = buildNewFilingModel(input, t, ctx);
  if (model === null || model.bottom.kind !== 'facts') {
    throw new Error('Expected a canvas with facts.');
  }
  return model.bottom;
}

describe('CARD-new-filing', () => {
  it('a filing for the fixture office', () => {
    expect(buildNewFilingModel(data, t, ctx)).toEqual({
      // The office's lead issue leads the kind.
      kicker: { issueId: 'property-taxes', label: 'New filing' },
      top: {
        kind: 'statement',
        text: 'Someone filed for County Treasurer.',
        steps: 'headlineFiling',
      },
      middle: {
        kind: 'person',
        name: 'Fixture Luis Marrero',
        tag: 'Filed',
        date: 'Nov 9',
        illustrationId: 'county-treasurer',
      },
      bottom: {
        kind: 'facts',
        facts: [
          {
            kind: 'figure',
            value: '3',
            aboutWord: null,
            label: 'Filings on file',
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
        sources: ['Filings: elections.fixture.test, Nov 9.', 'Confirm with your election office.'],
      },
    });
  });

  it('the tag follows the status, within its twelve characters', () => {
    for (const [status, tag] of [
      ['filed', 'Filed'],
      ['qualified', 'Qualified'],
      ['on_ballot', 'On ballot'],
      ['advanced', 'Advanced'],
      ['won', 'Won'],
      ['lost', 'Lost'],
    ] as const) {
      const model = buildNewFilingModel(withCandidacy({ status }), t, ctx);
      expect(model?.middle, status).toMatchObject({ kind: 'person', tag });
      expect(Array.from(tag).length, status).toBeLessThanOrEqual(12);
      expect(model === null ? ['no canvas'] : headlineFitProblems(model), status).toEqual([]);
    }
  });

  it('a committee alone, a withdrawal and a disqualification are no filing', () => {
    for (const status of ['committee_registered', 'withdrawn', 'disqualified'] as const) {
      expect(buildNewFilingModel(withCandidacy({ status }), t, ctx), status).toBeNull();
    }
  });

  it('the name is folded for the canvas and left off when nothing of it can be drawn', () => {
    const person = data.candidacy.person;
    const folded = buildNewFilingModel(
      withCandidacy({ person: { ...person, name: 'Fixture Mǎ Lin' } }),
      t,
      ctx,
    );
    expect(folded?.middle).toMatchObject({ name: 'Fixture Ma Lin' });
    const none = buildNewFilingModel(
      withCandidacy({ person: { ...person, name: '🙂🙂' } }),
      t,
      ctx,
    );
    expect(none?.middle).toMatchObject({ kind: 'person', name: null, tag: 'Filed' });
    if (none === null) {
      throw new Error('Expected a canvas.');
    }
    expect(layoutHeadline(none).person?.name).toBeNull();
    // The alt text says the name as written.
    expect(
      altText(withCandidacy({ person: { ...person, name: 'Fixture Mǎ Lin' } }), t, ctx).startsWith(
        'Fixture Mǎ Lin filed for County Treasurer, ',
      ),
    ).toBe(true);
  });

  it('a title the face cannot draw gives way to the office type in the statement', () => {
    const office = { ...data.office, title: 'County Treasurer 🙂' };
    expect(buildNewFilingModel({ ...data, office }, t, ctx)?.top).toMatchObject({
      text: 'Someone filed for County Treasurer.',
    });
    // The alt text keeps the title as written.
    expect(altText({ ...data, office }, t, ctx)).toContain('filed for County Treasurer 🙂, ');
  });

  it('a day beside the tag is the day of what the tag says', () => {
    const qualified = withCandidacy({
      status: 'qualified',
      statusHistory: [
        { status: 'filed', on: '2026-11-09', dayKnown: true, sourceUrl: null },
        { status: 'qualified', on: '2026-12-20', dayKnown: false, sourceUrl: null },
      ],
    });
    expect(buildNewFilingModel(qualified, t, ctx)?.middle).toMatchObject({
      tag: 'Qualified',
      date: null,
    });
    // The alt text says the filing, and its day.
    expect(altTextSentences(qualified, t, ctx)[0]).toMatch(
      / filed for .*, on November 9, 2026\.$/u,
    );
  });

  it('the alt text says a filing of a filing alone, over every status', () => {
    const at = 'County Treasurer, Fixture Wren County, ZZ';
    const said: Record<CandidacyView['status'], string> = {
      committee_registered: `Fixture Luis Marrero registered a campaign committee for ${at}, on November 9, 2026.`,
      filed: `Fixture Luis Marrero filed for ${at}, on November 9, 2026.`,
      qualified: `Fixture Luis Marrero filed for ${at}, on November 9, 2026.`,
      on_ballot: `Fixture Luis Marrero filed for ${at}, on November 9, 2026.`,
      advanced: `Fixture Luis Marrero filed for ${at}, on November 9, 2026.`,
      won: `Fixture Luis Marrero filed for ${at}, on November 9, 2026.`,
      lost: `Fixture Luis Marrero filed for ${at}, on November 9, 2026.`,
      // A list tells who is no longer on it, not why.
      withdrawn: `Fixture Luis Marrero is no longer running for ${at}.`,
      disqualified: `Fixture Luis Marrero was disqualified from the race for ${at}.`,
    };
    for (const [status, sentence] of Object.entries(said) as [CandidacyView['status'], string][]) {
      const first = status === 'committee_registered' ? status : 'filed';
      const statusHistory: CandidacyView['statusHistory'] = [
        { status: first, on: '2026-11-09', dayKnown: true, sourceUrl: null },
        ...(first === status
          ? []
          : [{ status, on: '2026-12-20', dayKnown: false, sourceUrl: null }]),
      ];
      const input = withCandidacy({ status, statusHistory, filedOn: '2026-11-09' });
      expect(altTextSentences(input, t, ctx)[0], status).toBe(sentence);
    }
    const undated = withCandidacy({
      status: 'committee_registered',
      statusHistory: [],
      filedOn: null,
    });
    expect(altTextSentences(undated, t, ctx)[0]).toBe(
      `Fixture Luis Marrero registered a campaign committee for ${at}.`,
    );
  });

  it('a candidacy that began as a committee has no day of filing', () => {
    // Its stored day is the day the committee was registered.
    const began = withCandidacy({
      statusHistory: [
        { status: 'committee_registered', on: '2026-10-05', dayKnown: true, sourceUrl: null },
        { status: 'filed', on: '2026-11-12', dayKnown: false, sourceUrl: null },
      ],
      filedOn: '2026-10-05',
    });
    expect(buildNewFilingModel(began, t, ctx)?.middle).toMatchObject({ tag: 'Filed', date: null });
    expect(altText(began, t, ctx)).not.toContain('October 5');
    expect(factsOf(began).sources[0]).toBe('Filings: elections.fixture.test.');
  });

  it('the day it was filed is beside the tag, or nothing is', () => {
    expect(
      buildNewFilingModel(withCandidacy({ filedOn: '2026-10-30' }), t, ctx)?.middle,
    ).toMatchObject({ date: 'Oct 30' });
    const undated = buildNewFilingModel(withCandidacy({ filedOn: null }), t, ctx);
    expect(undated?.middle).toMatchObject({ date: null });
    if (undated === null) {
      throw new Error('Expected a canvas.');
    }
    expect(layoutHeadline(undated).person?.date).toBeNull();
  });

  it('filed so far is the count, or not known yet', () => {
    expect(factsOf({ ...data, filedCount: 0 }).facts[0]).toMatchObject({
      kind: 'figure',
      value: '0',
    });
    expect(factsOf({ ...data, filedCount: 1 }).facts[0]).toMatchObject({
      value: '1',
      label: 'Filing on file',
    });
    expect(factsOf({ ...data, filedCount: 12400 }).facts[0]).toMatchObject({ value: '12.4K' });
    expect(factsOf({ ...data, filedCount: null }).facts[0]).toEqual({
      kind: 'phrase',
      phrase: 'not known yet',
      label: 'Filings on file',
      dateLine: null,
    });
  });

  it("days to file is the office card's fact: flagged at seven days, a phrase when it cannot be counted", () => {
    const soon = {
      ...data,
      office: { ...data.office, filingDeadline: deadlineOn(FIXTURE_FIVE_DAYS) },
    };
    expect(factsOf(soon).facts[1]).toMatchObject({
      value: '5',
      flag: true,
      dateLine: 'closes Fri, Nov 20',
    });
    const closed = {
      ...data,
      office: { ...data.office, filingDeadline: null, filingStatus: 'closed' as const },
    };
    expect(factsOf(closed).facts[1]).toEqual({
      kind: 'phrase',
      phrase: 'closed',
      label: 'Filing',
      dateLine: null,
    });
  });

  it('the source line names the publisher and the newest status date', () => {
    // The status is the last entry, whatever day it was filed.
    const won = withCandidacy({
      status: 'won',
      statusHistory: [
        { status: 'filed', on: '2026-11-09', dayKnown: true, sourceUrl: null },
        { status: 'won', on: '2026-11-12', dayKnown: true, sourceUrl: null },
      ],
    });
    // One character more in the date, and the host gives way: the line stays within its 39.
    expect(factsOf(won).sources).toEqual([
      'Filings: fixture.test, Nov 12.',
      'Confirm with your election office.',
    ]);
    // A date of another year prints its year, and the publisher gives way to it.
    const lastYear = withCandidacy({
      statusHistory: [{ status: 'filed', on: '2025-12-30', dayKnown: true, sourceUrl: null }],
      filedOn: '2025-12-30',
    });
    expect(factsOf(lastYear).sources[0]).toBe('Filings: fixture.test, Dec 30, 2025.');
    // A long host is shortened so the date is never cut.
    const longHost = withCandidacy({
      sourceUrl: 'https://filings.fixture-county-board-of-elections.test/candidates',
    });
    expect(factsOf(longHost).sources[0]).toBe('Filings: fixture-county-board-…, Nov 9.');
    for (const input of [data, won, lastYear, longHost]) {
      for (const line of factsOf(input).sources) {
        expect(Array.from(line).length, line).toBeLessThanOrEqual(39);
      }
    }
  });

  it('with no link the line says only that the filings are public', () => {
    expect(factsOf(withCandidacy({ sourceUrl: null })).sources).toEqual([
      'Public filings, Nov 9.',
      'Confirm with your election office.',
    ]);
    // A link that is not https names no publisher.
    expect(
      factsOf(withCandidacy({ sourceUrl: 'http://elections.fixture.test/x' })).sources[0],
    ).toBe('Public filings, Nov 9.');
  });

  it('the source line never takes the day the list was read', () => {
    // The list was read on Dec 20 and names no day for the status.
    const statusHistory: CandidacyView['statusHistory'] = [
      { status: 'qualified', on: '2026-12-20', dayKnown: false, sourceUrl: null },
    ];
    const read = { status: 'qualified', statusHistory } as const;
    expect(factsOf(withCandidacy({ ...read, filedOn: '2026-11-09' })).sources[0]).toBe(
      'Filings: elections.fixture.test, Nov 9.',
    );
    expect(factsOf(withCandidacy({ ...read, filedOn: null })).sources[0]).toBe(
      'Filings: elections.fixture.test.',
    );
    expect(factsOf(withCandidacy({ ...read, filedOn: null, sourceUrl: null })).sources[0]).toBe(
      'Public filings.',
    );
  });

  it('with no status entry the line takes the day it was filed, and with neither it names the source alone', () => {
    expect(factsOf(withCandidacy({ statusHistory: [], filedOn: '2026-11-02' })).sources).toEqual([
      'Filings: elections.fixture.test, Nov 2.',
      'Confirm with your election office.',
    ]);
    expect(factsOf(withCandidacy({ statusHistory: [], filedOn: null })).sources).toEqual([
      'Filings: elections.fixture.test.',
      'Confirm with your election office.',
    ]);
  });

  it('alt text: who filed for what and when, then the deadline', () => {
    expect(altTextSentences(data, t, ctx)).toEqual([
      'Fixture Luis Marrero filed for County Treasurer, Fixture Wren County, ZZ, on November 9, 2026.',
      'Filing closes in 12 days, on Friday, November 27, 2026.',
    ]);
    expect(altText(withCandidacy({ filedOn: null }), t, ctx)).toBe(
      'Fixture Luis Marrero filed for County Treasurer, Fixture Wren County, ZZ. Filing closes in 12 days, on Friday, November 27, 2026.',
    );
  });

  it('nothing is said about the person but the filing', () => {
    const words = [
      ...altTextSentences(data, t, ctx),
      JSON.stringify(buildNewFilingModel(data, t, ctx)),
    ].join(' ');
    for (const phrase of ['vote for', 'elect ', 'defeat', 'vote against']) {
      expect(words.toLowerCase(), phrase).not.toContain(phrase);
    }
  });

  it('a sixty-character title takes a smaller step and ends over the drawing', () => {
    const long = HEADLINE_FIXTURES.newFilingLongOffice;
    expect(Array.from(long.office.title).length).toBe(60);
    const model = buildNewFilingModel(long, t, ctx);
    if (model === null) {
      throw new Error('Expected a canvas.');
    }
    const layout = layoutHeadline(model);
    expect(layout.statement.cut).toBe(false);
    expect(layout.statement.size).toBeLessThan(112);
    expect(layout.statement.lines.map((line) => line.text).join(' ')).toBe(
      'Someone filed for Fixture Regional Water and Sanitation District Board Members.',
    );
    expect(headlineFitProblems(model)).toEqual([]);
  });
});
