import { describe, expect, it } from 'vitest';
import { isPublicPartyReader } from './official-affiliation.ts';
import {
  MT_SILVER_BOW_PARTY_SOURCES,
  MT_SILVER_BOW_PRECINCT_COMMITTEE,
  SILVER_BOW_MT_PRECINCTS,
  SOURCE_IDS,
  parseMtSilverBowPartyLines,
} from './mt-silver-bow-party.ts';
import { rowCarriesContact } from './types.ts';

const PDF_URL = MT_SILVER_BOW_PRECINCT_COMMITTEE.url;
const TODAY = '2026-12-27';

// Mirrors the exact verified Butte-Silver Bow 2026 Federal Primary Election filing list format.
const SAMPLE_SILVER_BOW_LINES = [
  'Candidates Filed for 2026 Federal Primary Election: (updated 3/5/26) (*Incumbent)',
  'Commissioner District 1:',
  'Alex Sample*',
  'Precinct Committee People: Republican',
  'Robert Dwyer – Precinct 1.1 Committeeman',
  'E.A. “Andy” Johnson – Precinct 2.1 Committeeman',
  'Luwaana Johnson – Precinct 2.1 Committeewoman',
  'Rev. Gerald “Jerry” Kennedy – Precinct 10.2 Committeeman',
  'T “Shayana” Russell-Scott – Precinct 10.1 Committeewoman',
  'Todd Steiger – Precinct 12.10N Committeeman',
  'Suzzann Nordwick – Precinct 12.10N Committeewoman',
  'Joel Arnoldi – 12.10S Committeeman',
  'Precinct Committee People: Democrat',
  'Pat Noonan – Precinct 2.1 Committeeman',
  'Elva Francene Archibald – Precinct 2.1 Committeewoman',
  'Myles Keogh Stricker – Precinct 12.10S Committeeman',
];

describe('Silver Bow County, Montana precinct committee filings', () => {
  it('exports source metadata and stays excluded from isPublicPartyReader', () => {
    expect(SOURCE_IDS).toEqual(['mt-silver-bow-precinct-committee']);
    expect(MT_SILVER_BOW_PARTY_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(SILVER_BOW_MT_PRECINCTS).toHaveLength(31);
    expect(isPublicPartyReader(SOURCE_IDS[0])).toBe(false);
  });

  it('seats sole filers, strips honorifics, marks non-filed seats without ever saying vacant, and drops zero PII', () => {
    const read = parseMtSilverBowPartyLines(SAMPLE_SILVER_BOW_LINES, PDF_URL, TODAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    // 31 precincts * 2 parties * 2 sexes = 124 total seats (11 sole filers + 113 no candidate filed).
    expect(read.rows).toHaveLength(124);
    expect(read.counts.holders).toBe(11);
    expect(read.counts.droppedContact).toBe(0);

    const repHolders = read.rows.filter((r) => r.holder !== null && r.party === 'republican');
    const demHolders = read.rows.filter((r) => r.holder !== null && r.party === 'democratic');
    expect(repHolders).toHaveLength(8);
    expect(demHolders).toHaveLength(3);

    // Strips Rev. honorific and handles missing "Precinct" word on 12.10S.
    expect(repHolders.find((r) => r.seat === '10.2')?.holder?.full).toBe('Gerald "Jerry" Kennedy');
    expect(repHolders.find((r) => r.seat === '12.10S')?.holder?.full).toBe('Joel Arnoldi');
    expect(repHolders.find((r) => r.seat === '10.1')?.officeTitle).toBe(
      'Precinct Committee Representative (Female)',
    );
    expect(
      demHolders.find((r) => r.seat === '2.1' && r.officeTitle?.includes('Male'))?.holder?.full,
    ).toBe('Pat Noonan');

    // Non-filed seats must NEVER use the word "vacant".
    const nonFiled = read.rows.filter((r) => r.holder === null);
    expect(nonFiled).toHaveLength(113);
    for (const row of nonFiled) {
      expect(row.role).toBe('No candidate filed');
      expect(row.quote).not.toMatch(/vacant/iu);
      expect(row.role).not.toMatch(/vacant/iu);
    }

    for (const row of read.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.asOf).toBe('2026-03-05');
    }
  });

  it('omits contested seats with two filers and fails closed on unknown precincts or pre-deadline lists', () => {
    const contested = [
      ...SAMPLE_SILVER_BOW_LINES.slice(0, 5),
      'Second Candidate – Precinct 1.1 Committeeman',
      ...SAMPLE_SILVER_BOW_LINES.slice(5),
    ];
    const read = parseMtSilverBowPartyLines(contested, PDF_URL, TODAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    // Contested seat 1.1 Republican Male is neither seated as sole filer nor marked "No candidate filed".
    expect(
      read.rows.find(
        (r) => r.party === 'republican' && r.seat === '1.1' && r.officeTitle?.includes('(Male)'),
      ),
    ).toBeUndefined();

    // Unknown precinct code fails closed.
    const badPrecinct = [...SAMPLE_SILVER_BOW_LINES, 'Jordan Example – Precinct 99.9 Committeeman'];
    expect(parseMtSilverBowPartyLines(badPrecinct, PDF_URL, TODAY).kind).toBe('format');

    // Pre-deadline list (before March 5, 2026) fails closed.
    const early = SAMPLE_SILVER_BOW_LINES.map((l) => l.replace('3/5/26', '3/2/26'));
    expect(parseMtSilverBowPartyLines(early, PDF_URL, TODAY).kind).toBe('format');
  });
});
