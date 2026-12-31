import type { BElection, BFilingTrack } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { NoticeRow } from '../extract/stage6-files.ts';
import { settleDeadlineNotices } from './notices.ts';
import type { NoticeOffice, NoticeSettleInput } from './notices.ts';
import { election, track } from './testing/rows.ts';

// Every civic row is a ZZ fixture; every expected value is written by hand.
const TODAY = '2026-07-01';
const NOW = new Date('2026-07-01T12:00:00.000Z');
const STAGE4 = '2026-06-30T00:00:00.000Z';
const COMPUTED_AT = '2026-06-01T00:00:00.000Z';
const STATUTE_URL = 'https://example.test/zz/code';
const STATUTE_QUOTE = 'Candidates file no later than the twelfth Friday before the election.';
const CLERK_URL = 'https://example.test/zz/clerk/notice';
const CLERK_QUOTE = 'Filing closes August 14, 2026 at noon.';
const NOTICE_AT = '2026-06-20T08:00:00.000Z';
const UNIT_A = 'a'.repeat(64);
const UNIT_B = 'b'.repeat(64);
const UNIT_C = 'c'.repeat(64);

const COUNTY = 'zz-fixture-county-board-of-commissioners';
const CITY = 'zz-fixture-city-council';
const SHERIFF = 'zz-fixture-county-sheriff';
const GENERAL = `${COUNTY}|2026-11-03|general|`;

const OFFICES: ReadonlyMap<string, NoticeOffice> = new Map([
  [
    COUNTY,
    { jurisdictionKey: 'census:990001', jurisdictionKind: 'county', partisan: false, state: 'ZZ' },
  ],
  [
    CITY,
    { jurisdictionKey: 'census:990002', jurisdictionKind: 'city', partisan: false, state: 'ZZ' },
  ],
  [
    SHERIFF,
    { jurisdictionKey: 'census:990001', jurisdictionKind: 'county', partisan: true, state: 'ZZ' },
  ],
]);

function computed(electionKey: string, extra: Partial<BFilingTrack> = {}): BFilingTrack {
  return track(electionKey, {
    opens_on: '2026-08-03',
    closes_on: '2026-08-14',
    source_url: STATUTE_URL,
    quote: STATUTE_QUOTE,
    rule_citation: 'Fixture Code 1-1',
    confidence: 'medium',
    checked_at: COMPUTED_AT,
    ...extra,
  });
}

function notice(extra: Partial<NoticeRow>): NoticeRow {
  return {
    ref_kind: 'office',
    ref_key: COUNTY,
    unit_sha256: UNIT_A,
    url: CLERK_URL,
    field: 'filing_closes',
    value: '2026-08-14',
    election_date: '2026-11-03',
    evidence_kind: 'notice',
    quote: CLERK_QUOTE,
    checked_at: NOTICE_AT,
    ...extra,
  };
}

function settle(extra: Partial<NoticeSettleInput>) {
  return settleDeadlineNotices({
    today: TODAY,
    now: NOW,
    elections: [election(COUNTY, '2026-11-03')],
    tracks: [computed(GENERAL)],
    offices: OFFICES,
    notices: [],
    stage4FinishedAt: STAGE4,
    ...extra,
  });
}

function trackOf(out: { tracks: readonly BFilingTrack[] }, key: string): BFilingTrack | undefined {
  return out.tracks.find((t) => t.source_key === key);
}

function electionOf(out: { elections: readonly BElection[] }, key: string): BElection | undefined {
  return out.elections.find((e) => e.source_key === key);
}

describe('settleDeadlineNotices', () => {
  it('an equal scraped closing date gives both at High', () => {
    const out = settle({ notices: [notice({})] });
    expect(trackOf(out, `${GENERAL}|nonpartisan`)).toEqual({
      ...computed(GENERAL),
      basis: 'both',
      confidence: 'high',
      source_url: CLERK_URL,
      quote: CLERK_QUOTE,
      rule_citation: 'Fixture Code 1-1',
      checked_at: NOTICE_AT,
      // The opening date keeps the statute's proof, now as its own entry.
      field_meta: {
        opens_on: {
          source_url: STATUTE_URL,
          quote: STATUTE_QUOTE,
          confidence: 'medium',
          checked_at: COMPUTED_AT,
          rule_citation: 'Fixture Code 1-1',
        },
      },
    });
    expect(electionOf(out, GENERAL)?.deadline_conflict).toBeNull();
    expect(out.counts).toEqual({ notice_matched: 1 });
  });

  it('a different scraped date writes a conflict and keeps the earlier date at Low', () => {
    const earlier = settle({ notices: [notice({ value: '2026-08-07' })] });
    expect(trackOf(earlier, `${GENERAL}|nonpartisan`)).toMatchObject({
      closes_on: '2026-08-07',
      confidence: 'low',
      basis: 'scraped',
      source_url: CLERK_URL,
      quote: CLERK_QUOTE,
      rule_citation: null,
      checked_at: NOTICE_AT,
    });
    expect(electionOf(earlier, GENERAL)?.deadline_conflict).toEqual([
      {
        track: 'nonpartisan',
        field: 'closes_on',
        computed: { value: '2026-08-14', rule_citation: 'Fixture Code 1-1' },
        scraped: {
          value: '2026-08-07',
          source_url: CLERK_URL,
          quote: CLERK_QUOTE,
          checked_at: NOTICE_AT,
        },
      },
    ]);
    expect(earlier.counts).toEqual({ deadline_conflict: 1 });

    // A later scraped date never moves the deadline out.
    const later = settle({ notices: [notice({ value: '2026-08-21' })] });
    expect(trackOf(later, `${GENERAL}|nonpartisan`)).toMatchObject({
      closes_on: '2026-08-14',
      confidence: 'low',
      basis: 'computed',
      source_url: STATUTE_URL,
      quote: STATUTE_QUOTE,
      rule_citation: 'Fixture Code 1-1',
      checked_at: COMPUTED_AT,
    });
    expect(electionOf(later, GENERAL)?.deadline_conflict).toHaveLength(1);
    expect(electionOf(later, GENERAL)?.deadline_conflict?.[0]?.scraped.value).toBe('2026-08-21');
  });

  it('ignores an undated scraped deadline more than 365 days before the next election', () => {
    // Regression for a statutory Colorado town (such as Nederland) voting 2028-04-04 whose
    // statutory deadline is 2028-01-24: an undated 2026-12-28 notice (>15 months prior) must not
    // attach to or overwrite the 2028 regular election's filing deadline.
    const nederland = 'co-nederland-town-board-of-trustees';
    const nextElection = `${nederland}|2028-04-04|general|`;
    const offices = new Map<string, NoticeOffice>([
      [
        nederland,
        {
          jurisdictionKey: 'census:080001',
          jurisdictionKind: 'city',
          partisan: false,
          state: 'CO',
        },
      ],
    ]);
    const out = settleDeadlineNotices({
      today: '2026-12-25',
      now: new Date('2026-12-25T12:00:00.000Z'),
      elections: [election(nederland, '2028-04-04')],
      tracks: [
        computed(nextElection, {
          opens_on: null,
          closes_on: '2028-01-24',
          petition_opens: '2028-01-04',
          petition_due: '2028-01-24',
          rule_citation: 'C.R.S. 31-10-302(6)',
        }),
      ],
      offices,
      notices: [
        notice({
          ref_key: nederland,
          field: 'filing_closes',
          value: '2026-12-28',
          election_date: null,
          quote: 'Filing closes December 28, 2026.',
        }),
      ],
      stage4FinishedAt: STAGE4,
    });
    expect(trackOf(out, `${nextElection}|nonpartisan`)?.closes_on).toBe('2028-01-24');
    expect(electionOf(out, nextElection)?.deadline_conflict).toBeNull();
    expect(out.counts['notice_unmatched']).toBe(1);
  });

  it('an opening date notice goes into field_meta', () => {
    const out = settle({ notices: [notice({ field: 'filing_opens', value: '2026-08-03' })] });
    expect(trackOf(out, `${GENERAL}|nonpartisan`)).toEqual({
      ...computed(GENERAL),
      basis: 'both',
      field_meta: {
        opens_on: {
          source_url: CLERK_URL,
          quote: CLERK_QUOTE,
          confidence: 'high',
          checked_at: NOTICE_AT,
          rule_citation: 'Fixture Code 1-1',
        },
      },
    });
  });

  it('a closing time is set only with its date', () => {
    const out = settle({
      notices: [
        // No closing date from this unit: the hour belongs to no known date.
        notice({ unit_sha256: UNIT_B, field: 'filing_closes_time', value: '17:00' }),
        // This unit's closing date lost to the computed one, so its hour is not used either.
        notice({ unit_sha256: UNIT_C, value: '2026-08-21' }),
        notice({ unit_sha256: UNIT_C, field: 'filing_closes_time', value: '16:30' }),
      ],
    });
    expect(trackOf(out, `${GENERAL}|nonpartisan`)?.closes_time).toBeNull();
    expect(trackOf(out, `${GENERAL}|nonpartisan`)?.field_meta['closes_time']).toBeUndefined();
    expect(out.counts['notice_time_without_date']).toBe(2);
  });

  it('a closing time of noon from a notice with no computed time is medium', () => {
    const out = settle({
      notices: [notice({}), notice({ field: 'filing_closes_time', value: '12:00' })],
    });
    const settled = trackOf(out, `${GENERAL}|nonpartisan`);
    expect(settled?.closes_time).toBe('12:00');
    expect(settled?.field_meta['closes_time']).toEqual({
      source_url: CLERK_URL,
      quote: CLERK_QUOTE,
      confidence: 'medium',
      checked_at: NOTICE_AT,
    });
    expect(settled?.basis).toBe('both');
  });

  it('a contest key maps to every election of its scope', () => {
    const cityGeneral = `${CITY}|2026-11-03|general|`;
    const out = settle({
      elections: [election(COUNTY, '2026-11-03'), election(CITY, '2026-11-03')],
      tracks: [computed(GENERAL), computed(cityGeneral)],
      notices: [
        notice({
          ref_kind: 'contest',
          ref_key: 'contest|2026-11-03|general|nonpartisan|county',
          election_date: null,
        }),
      ],
    });
    expect(trackOf(out, `${GENERAL}|nonpartisan`)?.basis).toBe('both');
    expect(trackOf(out, `${GENERAL}|nonpartisan`)?.confidence).toBe('high');
    expect(trackOf(out, `${cityGeneral}|nonpartisan`)).toEqual(computed(cityGeneral));
  });

  describe('write-in dates on a local general election notice', () => {
    const writeIn = computed(GENERAL, {
      source_key: `${GENERAL}|write_in`,
      track: 'write_in',
      opens_on: null,
      closes_on: '2026-10-23',
      closes_time: '12:00',
    });
    const tracks = [computed(GENERAL), writeIn];

    function windowFor(kind: 'write_in' | 'nonpartisan', extra: Partial<NoticeRow> = {}) {
      const ref = {
        ref_kind: 'contest' as const,
        ref_key: `contest|2026-11-03|general|${kind}|jur:census:990001`,
        election_date: null,
      };
      return [
        notice({
          ...ref,
          field: 'filing_opens',
          value: '2026-08-03',
          quote: 'Filing opens August 3.',
          ...extra,
        }),
        notice({ ...ref, ...extra }),
        notice({ ...ref, field: 'filing_closes_time', value: '12:00', ...extra }),
      ];
    }

    it('keeps the ordinary window off a different write-in track when the same proof is repeated', () => {
      const ordinary = windowFor('nonpartisan');
      const copied = windowFor('write_in');
      const out = settle({ tracks, notices: [...copied, ...ordinary] });
      expect(trackOf(out, writeIn.source_key)).toEqual(writeIn);
      expect(trackOf(out, `${GENERAL}|nonpartisan`)).toMatchObject({
        basis: 'both',
        closes_on: '2026-08-14',
        closes_time: '12:00',
      });
      expect(electionOf(out, GENERAL)?.deadline_conflict).toBeNull();
      expect(out.counts['notice_repeated_write_in_window']).toBe(1);
      expect(settle({ tracks, notices: [...ordinary, ...copied] })).toEqual(out);
    });

    it.each(['Write-in', 'Write‑in', 'Write in'])(
      'keeps explicit %s proof and the earlier-date conflict',
      (term) => {
        const extra = {
          quote: `${term} and all other candidates file August 3 through August 14 at noon.`,
        };
        const out = settle({
          tracks,
          notices: [...windowFor('nonpartisan', extra), ...windowFor('write_in', extra)],
        });
        expect(trackOf(out, writeIn.source_key)).toMatchObject({
          opens_on: '2026-08-03',
          closes_on: '2026-08-14',
          confidence: 'low',
        });
        expect(electionOf(out, GENERAL)?.deadline_conflict).toHaveLength(1);
      },
    );

    it('keeps independent evidence even when it reports the same dates', () => {
      const out = settle({
        tracks,
        notices: [...windowFor('nonpartisan'), ...windowFor('write_in', { unit_sha256: UNIT_B })],
      });
      expect(trackOf(out, writeIn.source_key)?.closes_on).toBe('2026-08-14');
      expect(electionOf(out, GENERAL)?.deadline_conflict).toHaveLength(1);
    });

    it('retains an independent closing date when no opening date was quoted', () => {
      const out = settle({
        tracks,
        notices: [...windowFor('nonpartisan'), ...windowFor('write_in').slice(1)],
      });
      expect(trackOf(out, writeIn.source_key)?.closes_on).toBe('2026-08-14');
      expect(electionOf(out, GENERAL)?.deadline_conflict).toHaveLength(1);
    });

    it('leaves a shared statutory window eligible for corroboration', () => {
      const out = settle({
        tracks: [computed(GENERAL), { ...writeIn, closes_on: '2026-08-14' }],
        notices: [...windowFor('nonpartisan'), ...windowFor('write_in')],
      });
      expect(trackOf(out, writeIn.source_key)).toMatchObject({
        opens_on: '2026-08-03',
        closes_on: '2026-08-14',
        basis: 'both',
        confidence: 'high',
      });
    });

    it('settles a separately quoted time on the same unit only with its own closing date', () => {
      const ref = {
        ref_kind: 'contest' as const,
        ref_key: 'contest|2026-11-03|general|write_in|jur:census:990001',
        quote: 'The later filing period ends October 23 at 5 p.m.',
      };
      const ownTime = notice({ ...ref, field: 'filing_closes_time', value: '17:00' });
      const ownDate = notice({ ...ref, field: 'filing_closes', value: '2026-10-23' });
      const notices = [...windowFor('nonpartisan'), ...windowFor('write_in'), ownTime];
      const input = { tracks: [computed(GENERAL), { ...writeIn, closes_time: null }] };
      const out = settle({ ...input, notices: [...notices, ownDate] });
      expect(trackOf(out, writeIn.source_key)).toMatchObject({
        opens_on: null,
        closes_on: '2026-10-23',
        closes_time: '17:00',
        field_meta: { closes_time: { quote: ref.quote } },
      });
      expect(electionOf(out, GENERAL)?.deadline_conflict).toBeNull();
      const unpaired = settle({ ...input, notices });
      expect(trackOf(unpaired, writeIn.source_key)?.closes_time).toBeNull();
      expect(unpaired.counts['notice_time_without_date']).toBe(1);
    });

    it('keeps a separate write-in notice when a copied window is rejected', () => {
      const independent = notice({
        ref_kind: 'contest',
        ref_key: 'contest|2026-11-03|general|write_in|jur:census:990001',
        unit_sha256: UNIT_B,
        value: '2026-10-23',
        quote: 'Write-in filing closes October 23.',
      });
      const out = settle({
        tracks,
        notices: [...windowFor('nonpartisan'), ...windowFor('write_in'), independent],
      });
      expect(trackOf(out, writeIn.source_key)).toMatchObject({
        opens_on: null,
        closes_on: '2026-10-23',
        basis: 'both',
        confidence: 'high',
      });
      expect(electionOf(out, GENERAL)?.deadline_conflict).toBeNull();
    });
  });

  it("an office notice with no date targets the next election's first track", () => {
    const past = `${COUNTY}|2025-11-04|general|`;
    const primary = `${COUNTY}|2026-11-03|primary|`;
    const next = `${COUNTY}|2027-11-02|general|`;
    const independent: BFilingTrack = {
      ...computed(GENERAL),
      source_key: `${GENERAL}|independent`,
      track: 'independent',
    };
    const out = settle({
      elections: [
        election(COUNTY, '2025-11-04'),
        election(COUNTY, '2026-11-03', { source_key: primary, kind: 'primary' }),
        election(COUNTY, '2026-11-03'),
        election(COUNTY, '2027-11-02'),
      ],
      tracks: [computed(past), computed(primary), independent, computed(GENERAL), computed(next)],
      notices: [notice({ election_date: null })],
    });
    expect(trackOf(out, `${GENERAL}|nonpartisan`)?.basis).toBe('both');
    for (const key of [`${GENERAL}|independent`, `${past}|nonpartisan`, `${primary}|nonpartisan`]) {
      expect(trackOf(out, key)?.basis).toBe('computed');
    }
    expect(trackOf(out, `${next}|nonpartisan`)).toEqual(computed(next));
  });

  it('a scanned notice drives nothing', () => {
    const out = settle({ notices: [notice({ evidence_kind: 'scanned', value: '2026-08-07' })] });
    expect(trackOf(out, `${GENERAL}|nonpartisan`)).toEqual(computed(GENERAL));
    expect(electionOf(out, GENERAL)?.deadline_conflict).toBeNull();
    expect(out.counts).toEqual({ notice_scanned: 1 });
  });

  it('a contest date mismatch is left out', () => {
    const before = election(COUNTY, '2026-11-03');
    const out = settle({
      elections: [before],
      notices: [
        notice({
          ref_kind: 'contest',
          ref_key: 'contest|2026-11-03|general|nonpartisan|county',
          field: 'election_date',
          value: '2026-11-04',
          election_date: null,
        }),
      ],
    });
    expect(electionOf(out, GENERAL)).toEqual(before);
    expect(out.counts).toEqual({ notice_date_mismatch: 1 });
  });

  it('more than 20 conflicts are counted', () => {
    const dates = Array.from({ length: 22 }, (_, i) =>
      new Date(Date.UTC(2026, 7, 15 + i)).toISOString().slice(0, 10),
    );
    expect(dates[0]).toBe('2026-08-15');
    expect(dates[21]).toBe('2026-09-05');
    const out = settle({
      tracks: [computed(GENERAL, { opens_on: null })],
      notices: dates.map((value, i) =>
        notice({ value, unit_sha256: i.toString(16).padStart(64, '0') }),
      ),
    });
    expect(electionOf(out, GENERAL)?.deadline_conflict).toHaveLength(20);
    expect(out.counts).toEqual({ deadline_conflict: 22, conflict_overflow: 2 });
    expect(trackOf(out, `${GENERAL}|nonpartisan`)?.closes_on).toBe('2026-08-14');
  });

  it('an equal election date notice raises the election date to high and never changes it', () => {
    const statute = {
      source_url: 'https://example.test/zz/schedule',
      quote:
        'The general election is held on the first Tuesday after the first Monday in November.',
      confidence: 'medium' as const,
      checked_at: COMPUTED_AT,
    };
    const out = settle({
      elections: [election(COUNTY, '2026-11-03', { field_meta: { election_date: statute } })],
      notices: [notice({ field: 'election_date', value: '2026-11-03' })],
    });
    const settled = electionOf(out, GENERAL);
    expect(settled?.election_date).toBe('2026-11-03');
    expect(settled?.field_meta['election_date']).toEqual({
      source_url: 'https://example.test/zz/schedule',
      quote:
        'The general election is held on the first Tuesday after the first Monday in November.',
      confidence: 'high',
      checked_at: NOTICE_AT,
    });
    expect(out.settledElectionDates).toEqual([GENERAL]);
  });

  it("a nonpartisan office's unknown election is created with a scraped nonpartisan track at medium", () => {
    const opensQuote = 'Filing opens January 4, 2027.';
    const closesQuote = 'Filing closes January 29, 2027.';
    const dateQuote = 'The municipal election is April 6, 2027.';
    const out = settle({
      notices: [
        notice({
          ref_key: CITY,
          field: 'election_date',
          value: '2027-04-06',
          election_date: '2027-04-06',
          quote: dateQuote,
        }),
        notice({
          ref_key: CITY,
          field: 'filing_opens',
          value: '2027-01-04',
          election_date: '2027-04-06',
          quote: opensQuote,
        }),
        notice({
          ref_key: CITY,
          field: 'filing_closes',
          value: '2027-01-29',
          election_date: '2027-04-06',
          quote: closesQuote,
        }),
      ],
    });
    const key = `${CITY}|2027-04-06|general|`;
    expect(out.createdElections).toEqual([
      {
        source_key: key,
        office_key: CITY,
        election_date: '2027-04-06',
        kind: 'general',
        party: null,
        // An April date in a year that is not a presidential year (D-329).
        turnout_class: 'spring_local',
        deadline_conflict: null,
        // A notice gives no rules value (D-1016 A3).
        elects_outright: null,
        field_meta: {
          election_date: {
            source_url: CLERK_URL,
            quote: dateQuote,
            confidence: 'medium',
            checked_at: NOTICE_AT,
          },
        },
      },
    ]);
    expect(out.createdTracks).toEqual([
      {
        source_key: `${key}|nonpartisan`,
        election_key: key,
        track: 'nonpartisan',
        opens_on: '2027-01-04',
        closes_on: '2027-01-29',
        closes_time: null,
        petition_opens: null,
        petition_due: null,
        fee_cents: null,
        signatures: null,
        where_to_file: null,
        basis: 'scraped',
        source_url: CLERK_URL,
        quote: closesQuote,
        rule_citation: null,
        confidence: 'medium',
        checked_at: NOTICE_AT,
        field_meta: {
          opens_on: {
            source_url: CLERK_URL,
            quote: opensQuote,
            confidence: 'medium',
            checked_at: NOTICE_AT,
          },
        },
      },
    ]);
    expect(out.counts['notice_created']).toBe(1);
  });

  it("a partisan office's is not", () => {
    const out = settle({
      notices: [
        notice({
          ref_key: SHERIFF,
          field: 'election_date',
          value: '2027-04-06',
          election_date: '2027-04-06',
        }),
        notice({
          ref_key: SHERIFF,
          field: 'filing_closes',
          value: '2027-01-29',
          election_date: '2027-04-06',
        }),
      ],
    });
    expect(out.createdElections).toEqual([]);
    expect(out.createdTracks).toEqual([]);
    expect(out.counts).toEqual({ notice_unmatched: 2 });
  });

  it('a settled track that would close after its election is dropped', () => {
    const out = settle({
      tracks: [computed(GENERAL, { opens_on: null, closes_on: null })],
      notices: [notice({ value: '2026-11-10' })],
    });
    expect(trackOf(out, `${GENERAL}|nonpartisan`)).toBeUndefined();
    expect(out.counts['rule_implausible']).toBe(1);
  });

  it('ignores scraped dates more than 90 days from a computed deadline while keeping closer shifts', () => {
    const baseTrack = computed(GENERAL, { opens_on: '2026-05-19', closes_on: '2026-07-28' });
    // 120 days earlier than computed closes_on -> ignored as unmatched; computed track unchanged.
    const far = settle({
      tracks: [baseTrack],
      notices: [notice({ field: 'filing_closes', value: '2026-03-30' })],
    });
    expect(far.counts['notice_unmatched']).toBe(1);
    expect(trackOf(far, `${GENERAL}|nonpartisan`)?.closes_on).toBe('2026-07-28');
    expect(electionOf(far, GENERAL)?.deadline_conflict).toBeNull();

    // 56 days earlier (e.g. June 2 vs July 28 early primary window) -> still settled normally.
    const near = settle({
      tracks: [baseTrack],
      notices: [notice({ field: 'filing_closes', value: '2026-06-02' })],
    });
    expect(near.counts['notice_unmatched']).toBeUndefined();
    expect(near.counts['deadline_conflict']).toBe(1);
    expect(trackOf(near, `${GENERAL}|nonpartisan`)?.closes_on).toBe('2026-06-02');
  });

  it('ignores appointment and vacancy application quotes while keeping special-election candidate filing notices', () => {
    const baseTrack = computed(GENERAL, { opens_on: null, closes_on: null });
    const appointmentQuotes = [
      'Application deadline for the council seat is August 1, 2026.',
      'Submit a letter of interest to the clerk by August 1, 2026.',
      'Letters must be received by August 1, 2026 to be considered.',
      'Board will appoint a replacement to fill the vacancy by August 1, 2026.',
    ];
    for (const quote of appointmentQuotes) {
      const out = settle({
        tracks: [baseTrack],
        notices: [notice({ field: 'filing_closes', value: '2026-08-01', quote })],
      });
      expect(out.counts['notice_unmatched'], quote).toBe(1);
      expect(trackOf(out, `${GENERAL}|nonpartisan`)?.closes_on, quote).toBeNull();
    }

    const specialElection = settle({
      tracks: [baseTrack],
      notices: [
        notice({
          field: 'filing_closes',
          value: '2026-08-01',
          quote:
            'Candidate filing for the special election to fill the District 2 vacancy closes August 1, 2026.',
        }),
      ],
    });
    expect(specialElection.counts['notice_filled']).toBe(1);
    expect(trackOf(specialElection, `${GENERAL}|nonpartisan`)?.closes_on).toBe('2026-08-01');
  });

  it('clears opening_basis not_set_by_law when a filing_opens notice supplies an opening date', () => {
    const openNotSet = computed(GENERAL, {
      opens_on: null,
      opening_basis: 'not_set_by_law',
      closes_on: '2026-08-14',
      field_meta: {
        opens_on: {
          source_url: STATUTE_URL,
          quote: 'The statute sets no filing opening date.',
          confidence: 'medium',
          checked_at: COMPUTED_AT,
          rule_citation: 'Fixture Code 1-1',
        },
      },
    });
    const out = settle({
      tracks: [openNotSet],
      notices: [
        notice({
          field: 'filing_opens',
          value: '2026-07-20',
          quote: 'Filing opens July 20, 2026.',
        }),
      ],
    });
    const settled = trackOf(out, `${GENERAL}|nonpartisan`);
    expect(settled?.opens_on).toBe('2026-07-20');
    expect(settled?.opening_basis).toBeUndefined();
    expect(settled?.closes_on).toBe('2026-08-14');
    expect(out.heldRows).toEqual([]);
    expect(out.counts['notice_filled']).toBe(1);

    // Without a filing_opens notice, opening_basis stays not_set_by_law.
    const closeOnly = settle({
      tracks: [openNotSet],
      notices: [notice({ field: 'filing_closes', value: '2026-08-14' })],
    });
    expect(trackOf(closeOnly, `${GENERAL}|nonpartisan`)?.opening_basis).toBe('not_set_by_law');
    expect(trackOf(closeOnly, `${GENERAL}|nonpartisan`)?.opens_on).toBeNull();
  });

  it('preserves a valid computed window when a scraped closing notice falls before opens_on', () => {
    const lawful = computed(GENERAL, { opens_on: '2026-08-03', closes_on: '2026-08-14' });
    const out = settle({
      tracks: [lawful],
      notices: [notice({ field: 'filing_closes', value: '2026-07-15' })],
    });
    expect(trackOf(out, `${GENERAL}|nonpartisan`)).toEqual(lawful);
    expect(electionOf(out, GENERAL)?.deadline_conflict).toBeNull();
    expect(out.counts['rule_implausible']).toBe(1);
    expect(out.heldRows).toEqual([]);
  });

  it('drops an inverted window on a newly created notice election without throwing', () => {
    const out = settle({
      notices: [
        notice({
          ref_key: CITY,
          field: 'election_date',
          value: '2027-04-06',
          election_date: '2027-04-06',
        }),
        notice({
          ref_key: CITY,
          field: 'filing_opens',
          value: '2027-02-10',
          election_date: '2027-04-06',
          quote: 'Filing opens February 10, 2027.',
        }),
        notice({
          ref_key: CITY,
          field: 'filing_closes',
          value: '2027-01-29',
          election_date: '2027-04-06',
          quote: 'Filing closes January 29, 2027.',
        }),
      ],
    });
    expect(out.createdElections).toEqual([]);
    expect(out.createdTracks).toEqual([]);
    expect(out.counts['rule_implausible']).toBe(1);
  });

  it('holds back a schema-invalid settled track without throwing and restores the original track', () => {
    const validOriginal = computed(GENERAL, { opens_on: '2026-08-03', closes_on: '2026-08-14' });
    const out = settle({
      tracks: [validOriginal],
      notices: [
        notice({
          field: 'filing_closes',
          value: '2026-08-10',
          url: 'http://insecure.example.test/clerk',
        }),
      ],
    });
    expect(trackOf(out, `${GENERAL}|nonpartisan`)).toEqual(validOriginal);
    expect(out.counts['row_held']).toBe(1);
    expect(out.heldRows).toEqual([
      expect.objectContaining({
        file: 'filing_tracks',
        state: 'ZZ',
        source_key: `${GENERAL}|nonpartisan`,
      }),
    ]);
  });

  it('preserves a law-derived petition window when a scraped notice would make the track implausible', () => {
    const petitionTrack = computed(GENERAL, {
      opens_on: null,
      closes_on: null,
      petition_opens: '2026-06-01',
      petition_due: '2026-08-01',
    });
    const out = settle({
      tracks: [petitionTrack],
      notices: [notice({ field: 'filing_closes', value: '2026-11-10' })],
    });
    expect(trackOf(out, `${GENERAL}|nonpartisan`)).toEqual(petitionTrack);
    expect(out.counts['rule_implausible']).toBe(1);
  });

  it('keeps a closing time when the same unit supplies the settled closing date on another ref or corroborates a statutory closing time (WI/MO)', () => {
    const statutory = computed(GENERAL, {
      opens_on: '2026-12-01',
      closes_on: '2027-01-05',
      closes_time: '17:00',
    });
    const springElection = `${COUNTY}|2027-04-06|general|`;
    const springTrack = {
      ...statutory,
      source_key: `${springElection}|nonpartisan`,
      election_key: springElection,
    };
    // Case 1: WI/MO notice supplies statutory 17:00 closing time without repeating filing_closes.
    const corroborated = settleDeadlineNotices({
      today: '2026-12-15',
      now: new Date('2026-12-15T12:00:00.000Z'),
      elections: [election(COUNTY, '2027-04-06')],
      tracks: [springTrack],
      offices: OFFICES,
      notices: [
        notice({
          unit_sha256: UNIT_B,
          field: 'filing_closes_time',
          value: '17:00',
          election_date: '2027-04-06',
          quote: 'Nomination papers are due no later than 5:00 p.m.',
        }),
      ],
      stage4FinishedAt: STAGE4,
    });
    expect(trackOf(corroborated, `${springElection}|nonpartisan`)?.closes_time).toBe('17:00');
    expect(
      trackOf(corroborated, `${springElection}|nonpartisan`)?.field_meta['closes_time']?.confidence,
    ).toBe('high');
    expect(corroborated.counts['notice_time_without_date']).toBeUndefined();

    // Case 2: Local earlier closing time (16:30) explicitly quotes the statutory closing date.
    const earlierLocal = settleDeadlineNotices({
      today: '2026-12-15',
      now: new Date('2026-12-15T12:00:00.000Z'),
      elections: [election(COUNTY, '2027-04-06')],
      tracks: [springTrack],
      offices: OFFICES,
      notices: [
        notice({
          unit_sha256: UNIT_B,
          field: 'filing_closes_time',
          value: '16:30',
          election_date: '2027-04-06',
          quote: 'Filing closes January 5, 2027 at 4:30 p.m.',
        }),
      ],
      stage4FinishedAt: STAGE4,
    });
    expect(trackOf(earlierLocal, `${springElection}|nonpartisan`)?.closes_time).toBe('16:30');
    expect(earlierLocal.counts['notice_time_without_date']).toBeUndefined();

    // Case 3: Same page emits filing_closes on contest ref and filing_closes_time on office ref.
    const crossRef = settle({
      notices: [
        notice({
          unit_sha256: UNIT_B,
          ref_kind: 'contest',
          ref_key: 'contest|2026-11-03|general|nonpartisan|county',
          field: 'filing_closes',
          value: '2026-08-14',
          election_date: null,
        }),
        notice({
          unit_sha256: UNIT_B,
          ref_kind: 'office',
          ref_key: COUNTY,
          field: 'filing_closes_time',
          value: '12:00',
          election_date: '2026-11-03',
        }),
      ],
    });
    expect(trackOf(crossRef, `${GENERAL}|nonpartisan`)?.closes_time).toBe('12:00');
    expect(crossRef.counts['notice_time_without_date']).toBeUndefined();
  });
});
