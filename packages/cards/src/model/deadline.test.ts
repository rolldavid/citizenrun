import type { ElectionView, FieldMeta, FilingTrack, OfficeSummary } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_CTX, FIXTURE_OFFICE } from '../__fixtures__/office.fixtures.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { t } from '../regions/testing/support.ts';
import type { DeadlineData } from './card-data.ts';
import { altText, altTextSentences, buildDeadlineModel } from './deadline.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const ZONE = 'America/Los_Angeles';
const CHECKED_AT = '2026-11-09T15:00:00Z';

/** The track whose closing date is the election's deadline: five days after the fixtures' instant. */
const TRACK: FilingTrack = {
  id: 'fixture-track-1',
  track: 'party_primary',
  opensOn: '2026-10-01',
  openingBasis: null,
  closesOn: '2026-11-20',
  closesTime: null,
  timezone: ZONE,
  petitionOpens: null,
  petitionDue: null,
  feeCents: 5000,
  signatures: 250,
  whereToFile: null,
  basis: 'scraped',
  sourceUrl: 'https://www.sos.example/calendar',
  quote: null,
  ruleCitation: null,
  confidence: 'high',
  checkedAt: CHECKED_AT,
  fieldMeta: {},
};

const ELECTION: ElectionView = {
  id: 'fixture-election-1',
  officeId: FIXTURE_OFFICE.id,
  electionDate: '2027-04-06',
  electionDateMeta: null,
  kind: 'general',
  party: null,
  turnoutClass: 'midterm_general',
  filingOpens: '2026-10-01',
  filingDeadline: { date: '2026-11-20', time: null, timezone: ZONE },
  petitionDue: null,
  deadlineBasis: 'scraped',
  deadlineConflict: null,
  filingStatus: 'open',
  tracks: [TRACK],
  candidatesCount: 0,
};

const LOW: FieldMeta = {
  sourceUrl: null,
  quote: null,
  confidence: 'low',
  checkedAt: CHECKED_AT,
  ruleCitation: null,
  asOf: '2026-11-09',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

function data(
  election: Partial<ElectionView> = {},
  rest: { trigger?: DeadlineData['trigger']; office?: Partial<OfficeSummary> } = {},
): DeadlineData {
  return {
    office: { ...FIXTURE_OFFICE, ...rest.office },
    election: { ...ELECTION, ...election },
    trigger: rest.trigger ?? 'closing',
    pinned: false,
  };
}

function withTrack(track: Partial<FilingTrack>, office: Partial<OfficeSummary> = {}): DeadlineData {
  return data({ tracks: [{ ...TRACK, ...track }] }, { office });
}

function deadlineOn(date: string, time: string | null = null): Partial<ElectionView> {
  return { filingDeadline: { date, time, timezone: ZONE } };
}

describe('buildDeadlineModel', () => {
  it('five days to the deadline', () => {
    expect(buildDeadlineModel(data(), t, FIXTURE_CTX)).toEqual({
      kickerLabel: 'Filing deadline',
      days: 5,
      today: null,
      open: true,
      caption: 'days left to file',
      closes: 'Filing closes Fri, Nov 20',
      office: 'County Treasurer',
      place: 'Fixture Wren County, ZZ · election Apr 6, 2027',
      facts: [
        {
          kind: 'figure',
          value: '250',
          aboutWord: null,
          label: 'Signatures needed',
          flag: false,
          dateLine: null,
        },
        {
          kind: 'figure',
          value: '$50',
          aboutWord: null,
          label: 'Filing fee',
          flag: false,
          dateLine: null,
        },
      ],
      sources: ['sos.example, Nov 9. High confidence.', 'Confirm with your election office.'],
    });
  });

  it('null with no deadline, or one that has passed', () => {
    expect(buildDeadlineModel(data({ filingDeadline: null }), t, FIXTURE_CTX)).toBeNull();
    expect(buildDeadlineModel(data(deadlineOn('2026-11-14')), t, FIXTURE_CTX)).toBeNull();
    expect(altTextSentences(data({ filingDeadline: null }), t, FIXTURE_CTX)).toEqual([]);
  });

  it('the last day is said and not counted, with its hour or that nobody knows it', () => {
    const last = data(deadlineOn('2026-11-15'));
    expect(buildDeadlineModel(last, t, FIXTURE_CTX)).toMatchObject({
      days: 0,
      today: 'Today',
      caption: 'last day to file',
      closes: 'Filing closes Sun, Nov 15, hour not known',
    });
    const said = altText(last, t, FIXTURE_CTX);
    expect(said).toMatch(/^Today is the last day to file for /u);
    expect(said).toContain('Filing closes Sunday, November 15, 2026, hour not known.');
    expect(said).not.toMatch(/\b0 days/u);
    const timed = buildDeadlineModel(data(deadlineOn('2026-11-15', '17:00')), t, FIXTURE_CTX);
    expect(timed?.closes).toBe('Filing closes Sun, Nov 15 at 5:00 pm Pacific');
    const one = buildDeadlineModel(data(deadlineOn('2026-11-16')), t, FIXTURE_CTX);
    expect(one?.caption).toBe('day left to file');
  });

  it('stops a cached countdown at the local closing minute even if the status is still open', () => {
    const item = data(deadlineOn('2026-11-15', '09:00'));
    const before = { ...FIXTURE_CTX, now: new Date('2026-11-15T16:59:59Z') };
    expect(buildDeadlineModel(item, t, before)?.days).toBe(0);
    expect(buildDeadlineModel(item, t, FIXTURE_CTX)).toBeNull();
    expect(altText(item, t, FIXTURE_CTX)).toBe('');
  });

  it('omits the countdown and its alt text when filing is already closed today', () => {
    const item = data({ ...deadlineOn('2026-11-15'), filingStatus: 'closed' });
    expect(buildDeadlineModel(item, t, FIXTURE_CTX)).toBeNull();
    expect(altTextSentences(item, t, FIXTURE_CTX)).toEqual([]);
  });

  it('counts until local midnight when the source gives no closing hour', () => {
    const item = data(deadlineOn('2026-11-15'));
    const at = (instant: string) =>
      buildDeadlineModel(item, t, { ...FIXTURE_CTX, now: new Date(instant) });
    expect(at('2026-11-16T07:59:59Z')?.days).toBe(0);
    expect(at('2026-11-16T08:00:00Z')).toBeNull();
  });

  it('counts no days left to file before filing opens, and does once its day has come', () => {
    const item = data({ filingOpens: '2026-11-16', filingStatus: 'not_open_yet' });
    expect(buildDeadlineModel(item, t, FIXTURE_CTX)).toBeNull();
    expect(altTextSentences(item, t, FIXTURE_CTX)).toEqual([]);
    const opened = { ...FIXTURE_CTX, now: new Date('2026-11-16T08:00:00Z') };
    expect(buildDeadlineModel(item, t, opened)).toMatchObject({
      days: 4,
      caption: 'days left to file',
    });
  });

  it('counts to the closing day in neutral words where the opening is not known', () => {
    const item = data({ filingOpens: null, filingStatus: 'opens_not_known' });
    expect(buildDeadlineModel(item, t, FIXTURE_CTX)).toMatchObject({
      days: 5,
      caption: 'days to go',
      open: false,
      closes: 'Filing closes Fri, Nov 20',
    });
    expect(altTextSentences(item, t, FIXTURE_CTX)[0]).toBe(
      'Filing for County Treasurer, Fixture Wren County, ZZ, closes in 5 days.',
    );
    // The law sets no opening: filing is open, and the days to file are counted.
    const noOpening = data({ filingOpens: null, filingStatus: 'open' });
    expect(buildDeadlineModel(noOpening, t, FIXTURE_CTX)?.caption).toBe('days left to file');
  });

  it('the kicker by trigger', () => {
    expect(buildDeadlineModel(data({}, { trigger: 'closing' }), t, FIXTURE_CTX)?.kickerLabel).toBe(
      'Filing deadline',
    );
    expect(buildDeadlineModel(data({}, { trigger: 'opened' }), t, FIXTURE_CTX)?.kickerLabel).toBe(
      'Filing is open',
    );
  });

  it('the closing line with and without a time', () => {
    expect(
      buildDeadlineModel(data(deadlineOn('2026-11-20', '17:00')), t, FIXTURE_CTX)?.closes,
    ).toBe('Filing closes Fri, Nov 20 at 5:00 pm Pacific');
    expect(buildDeadlineModel(data(), t, FIXTURE_CTX)?.closes).toBe('Filing closes Fri, Nov 20');
  });

  it('the headline track is chosen by date', () => {
    const early: FilingTrack = {
      ...TRACK,
      id: 'fixture-track-0',
      closesOn: '2026-11-18',
      signatures: 100,
    };
    const model = buildDeadlineModel(data({ tracks: [early, TRACK] }), t, FIXTURE_CTX);
    expect(model?.facts[0]).toMatchObject({ value: '250' });
  });

  it('the facts', () => {
    // The fee comes from the office when the track has none.
    expect(
      buildDeadlineModel(withTrack({ feeCents: null }, { filingFeeCents: 7500 }), t, FIXTURE_CTX)
        ?.facts[1],
    ).toMatchObject({ kind: 'figure', value: '$75' });
    expect(buildDeadlineModel(withTrack({ feeCents: 0 }), t, FIXTURE_CTX)?.facts[1]).toMatchObject({
      kind: 'figure',
      value: '$0',
    });
    expect(
      buildDeadlineModel(withTrack({ feeCents: null }, { filingFeeCents: null }), t, FIXTURE_CTX)
        ?.facts[1],
    ).toEqual({ kind: 'phrase', phrase: 'not known yet', label: 'Filing fee', dateLine: null });
    expect(buildDeadlineModel(withTrack({ signatures: null }), t, FIXTURE_CTX)?.facts[0]).toEqual({
      kind: 'phrase',
      phrase: 'not known yet',
      label: 'Signatures needed',
      dateLine: null,
    });
    expect(
      buildDeadlineModel(
        withTrack({ signatures: 12_500, fieldMeta: { signatures: LOW } }),
        t,
        FIXTURE_CTX,
      )?.facts[0],
    ).toMatchObject({ kind: 'figure', value: '12.5K', aboutWord: 'about' });
  });

  it('no headline track', () => {
    const model = buildDeadlineModel(
      data({ tracks: [{ ...TRACK, closesOn: '2026-11-18' }] }),
      t,
      FIXTURE_CTX,
    );
    expect(model?.facts[0]).toMatchObject({ kind: 'phrase', label: 'Signatures needed' });
    expect(model?.facts[1]).toMatchObject({ kind: 'figure', value: '$50' });
    expect(model?.sources).toEqual(['Confirm with your election office.']);
  });

  it('keeps only the caution when a link has no usable publisher', () => {
    const item = withTrack({ sourceUrl: 'http://elections.fixture.test/calendar' });
    expect(buildDeadlineModel(item, t, FIXTURE_CTX)?.sources).toEqual([
      'Confirm with your election office.',
    ]);
  });

  it('the source line by confidence', () => {
    expect(
      buildDeadlineModel(withTrack({ confidence: 'medium' }), t, FIXTURE_CTX)?.sources[0],
    ).toBe('sos.example, Nov 9. Medium confidence.');
    expect(buildDeadlineModel(withTrack({ confidence: 'low' }), t, FIXTURE_CTX)?.sources[0]).toBe(
      'sos.example, Nov 9. Low confidence.',
    );
    expect(
      buildDeadlineModel(withTrack({ sourceUrl: null, basis: 'computed' }), t, FIXTURE_CTX)
        ?.sources[0],
    ).toBe('State law, Nov 9. High confidence.');
    // A date read from a page whose address is kept back does not come from the law.
    expect(buildDeadlineModel(withTrack({ sourceUrl: null }), t, FIXTURE_CTX)?.sources).toEqual([
      'Confirm with your election office.',
    ]);
  });

  it('keeps the publisher recognizable beside a checked date from an earlier year', () => {
    const lastYear = '2025-11-09T15:00:00Z';
    const sourceUrl = 'https://www.examplecounty.example/elections';
    const lines = (['high', 'medium', 'low'] as const).map(
      (confidence) =>
        buildDeadlineModel(
          withTrack({ confidence, sourceUrl, checkedAt: lastYear }),
          t,
          FIXTURE_CTX,
        )?.sources[0],
    );
    // The full wording leaves "exam…" at most; the shorter one keeps the date and the confidence.
    expect(lines).toEqual([
      'examplecounty…, Nov 9, 2025. High conf.',
      'examplecoun…, Nov 9, 2025. Medium conf.',
      'examplecounty.…, Nov 9, 2025. Low conf.',
    ]);
    for (const line of lines) expect(Array.from(line ?? '').length).toBeLessThanOrEqual(39);
    // A short publisher is whole in the shorter wording; this year's date keeps the full one.
    expect(
      buildDeadlineModel(withTrack({ confidence: 'medium', checkedAt: lastYear }), t, FIXTURE_CTX)
        ?.sources[0],
    ).toBe('sos.example, Nov 9, 2025. Medium conf.');
    expect(
      buildDeadlineModel(withTrack({ confidence: 'medium' }), t, FIXTURE_CTX)?.sources[0],
    ).toBe('sos.example, Nov 9. Medium confidence.');
  });
});

describe('deadline alt text', () => {
  it('each sentence', () => {
    expect(altTextSentences(data(), t, FIXTURE_CTX)).toEqual([
      '5 days left to file for County Treasurer, Fixture Wren County, ZZ.',
      'Filing closes Friday, November 20, 2026.',
      '250 signatures needed.',
      'The filing fee is $50.',
      'Confirm with your election office.',
    ]);
    expect(
      altText(
        data({
          ...deadlineOn('2026-11-16', '17:00'),
          tracks: [{ ...TRACK, closesOn: '2026-11-16', signatures: 1, feeCents: 0 }],
        }),
        t,
        FIXTURE_CTX,
      ),
    ).toBe(
      '1 day left to file for County Treasurer, Fixture Wren County, ZZ. ' +
        'Filing closes Monday, November 16, 2026 at 5:00 pm Pacific. 1 signature needed. ' +
        'There is no filing fee. Confirm with your election office.',
    );
    expect(
      altTextSentences(
        withTrack({ signatures: null, feeCents: null }, { filingFeeCents: null }),
        t,
        FIXTURE_CTX,
      ),
    ).toEqual([
      '5 days left to file for County Treasurer, Fixture Wren County, ZZ.',
      'Filing closes Friday, November 20, 2026.',
      'Signatures needed not known yet.',
      'Filing fee not known yet.',
      'Confirm with your election office.',
    ]);
  });
});
