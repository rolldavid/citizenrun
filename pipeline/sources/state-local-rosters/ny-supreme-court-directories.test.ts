import { describe, expect, it } from 'vitest';
import { loadCountyLocalDirectoriesSync } from '../../lib/data-files.ts';
import {
  NY_SUPREME_COURT_BY_DIRECTORY,
  parseCountyLocalDirectory,
  parseNySupremeCourtJustices,
} from './county-local-directories.ts';
import { tallyToResult } from '../state-results/aggregate.ts';

describe('New York Supreme Court judicial district extraction from county directories', () => {
  it('enables Supreme Court extraction in Clinton, Oneida, Tioga, Monroe, and Erie while keeping all other skip words', () => {
    const entries = loadCountyLocalDirectoriesSync();
    const byId = new Map(entries.map((e) => [e.directory, e]));
    for (const id of Object.keys(NY_SUPREME_COURT_BY_DIRECTORY)) {
      const entry = byId.get(id);
      expect(entry, id).toBeDefined();
      expect(entry?.skip_words.includes('supreme court'), `${id} must not skip supreme court`).toBe(
        false,
      );
      // Other skip words stay intact.
      expect(entry?.skip_words.includes('county judge'), id).toBe(true);
      expect(entry?.skip_words.includes('family court'), id).toBe(true);
      expect(entry?.skip_words.includes('surrogate'), id).toBe(true);
    }
  });

  it('extracts Supreme Court justices with printed age-limited end years, strips Oneida addresses/phones, and rings mismatch alarm when count differs from seats in law', () => {
    const spec = NY_SUPREME_COURT_BY_DIRECTORY['ny-oneida-local-directory'];
    expect(spec).toBeDefined();
    if (!spec) return;

    const lines = [
      'Supreme Court Justice',
      'Hon. Jordan Avery, 200 Elizabeth St, Utica, NY 13501 (555) 111-2222 12/31/2029',
      'Ellis, Morgan (R) 2033',
      'Justice Casey Mercer 2024-2031',
      'Hon. Riley Brooks 2024', // beyond one-year reader floor before 2026-12-30 -> skipped
      'County Judge',
      'Hon. Taylor Quinn 2030', // must stop before County Judge
    ];

    const parsed = parseNySupremeCourtJustices({
      directory: 'ny-oneida-local-directory',
      spec,
      lines,
      sourceUrl: 'https://oneidacountynyvotes.gov/example.pdf',
      readOn: '2026-12-30',
    });

    expect(parsed.diagnostics.accepted).toBe(true);
    expect(parsed.diagnostics.seatsInLaw).toBe(19);
    expect(parsed.diagnostics.parsedCount).toBe(3);
    expect(parsed.diagnostics.countMismatchAlarm).toBe(true);
    expect(parsed.rows.map((r) => [r.holder?.full, r.termEnd, r.officeTitle, r.unit.kind])).toEqual(
      [
        [
          'Jordan Avery',
          '2029-12-31',
          'Justice of the Supreme Court, Fifth Judicial District',
          null,
        ],
        [
          'Morgan Ellis',
          '2033-12-31',
          'Justice of the Supreme Court, Fifth Judicial District',
          null,
        ],
        [
          'Casey Mercer',
          '2031-12-31',
          'Justice of the Supreme Court, Fifth Judicial District',
          null,
        ],
      ],
    );
    // Work addresses and phones must never appear in quotes.
    expect(
      parsed.rows.every((r) => !r.quote.includes('555') && !r.quote.includes('Elizabeth')),
    ).toBe(true);
  });

  it('refuses an over-seat Supreme Court bench list exceeding statutory seats in law', () => {
    const spec = NY_SUPREME_COURT_BY_DIRECTORY['ny-tioga-local-directory'];
    expect(spec?.seatsInLaw).toBe(11);
    if (!spec) return;

    const fakeLines = [
      'Supreme Court Justice\tJordan Avery\t2030',
      'Supreme Court Justice\tMorgan Ellis\t2030',
      'Supreme Court Justice\tCasey Mercer\t2030',
      'Supreme Court Justice\tRiley Brooks\t2030',
      'Supreme Court Justice\tTaylor Quinn\t2030',
      'Supreme Court Justice\tAvery Parker\t2030',
      'Supreme Court Justice\tDevon Reed\t2030',
      'Supreme Court Justice\tQuinn Harper\t2030',
      'Supreme Court Justice\tSkyler Walsh\t2030',
      'Supreme Court Justice\tCameron Frost\t2030',
      'Supreme Court Justice\tRowan Blake\t2030',
      'Supreme Court Justice\tSage Monroe\t2030', // 12th justice > 11 statutory seats
    ];

    const parsed = parseNySupremeCourtJustices({
      directory: 'ny-tioga-local-directory',
      spec,
      lines: fakeLines,
      sourceUrl: 'https://www.tiogacountyny.gov/example.pdf',
      readOn: '2026-12-30',
    });

    expect(parsed.diagnostics.parsedCount).toBe(12);
    expect(parsed.diagnostics.accepted).toBe(false);
    expect(parsed.diagnostics.countMismatchAlarm).toBe(true);
    expect(parsed.rows).toEqual([]);
  });

  it('includes Supreme Court rows alongside municipal rows when parseCountyLocalDirectory runs on Erie County', () => {
    const entries = loadCountyLocalDirectoriesSync();
    const erie = entries.find((e) => e.directory === 'ny-erie-local-directory');
    expect(erie).toBeDefined();
    if (!erie) return;

    const res = parseCountyLocalDirectory({
      entry: erie,
      lines: [
        'Supreme Court Justice\tJordan Avery\tCON\t2034',
        'Supreme Court Justice\tMorgan Ellis\tDEM\t2032',
      ],
      sourceUrl: 'https://elections.erie.gov/PublicOffice',
      readOn: '2026-12-30',
    });
    expect(res.diagnostics.nySupremeCourt?.district).toBe(8);
    expect(res.diagnostics.nySupremeCourt?.seatsInLaw).toBe(28);
    expect(res.diagnostics.nySupremeCourt?.accepted).toBe(true);
    expect(res.rows.map((r) => [r.holder?.full, r.officeTitle, r.termEnd])).toEqual([
      ['Jordan Avery', 'Justice of the Supreme Court, Eighth Judicial District', '2034-12-31'],
      ['Morgan Ellis', 'Justice of the Supreme Court, Eighth Judicial District', '2032-12-31'],
    ]);
  });
});

describe('State-aware party normalization in results aggregation', () => {
  it('maps NY CON to conservative, SC CON to constitution, and non-party tokens to null', () => {
    const nyResult = tallyToResult({
      tally: {
        contestName: 'Town Supervisor',
        jurisdictionText: 'Oakfield',
        districtText: null,
        partyText: null,
        electionLabel: null,
        magnitude: 1,
        writeInTotal: 0,
        candidates: [
          { name: 'Jordan Avery', partyText: 'CON', votes: 1200, writeIn: false },
          { name: 'Morgan Ellis', partyText: 'NA', votes: 800, writeIn: false },
          { name: 'Casey Mercer', partyText: 'Vacant', votes: 100, writeIn: false },
        ],
      },
      officeSlug: 'ny-oakfield-town-supervisor',
      electionKey: 'ny-oakfield-town-supervisor|2025-11-04|general',
      electionDate: '2025-11-04',
      kind: 'general',
      party: null,
      turnoutClass: 'odd_year_general',
      magnitude: 1,
      certified: true,
      sourceUrl: 'https://elections.ny.gov/example',
      checkedAt: '2026-12-30T12:00:00.000Z',
    });
    expect('skipped' in nyResult).toBe(false);
    if (!('skipped' in nyResult)) {
      expect(nyResult.candidates?.map((c) => [c.name, c.party])).toEqual([
        ['Jordan Avery', 'conservative'],
        ['Morgan Ellis', null],
        ['Casey Mercer', null],
      ]);
    }

    const scResult = tallyToResult({
      tally: {
        contestName: 'County Auditor',
        jurisdictionText: 'Oak County',
        districtText: null,
        partyText: null,
        electionLabel: null,
        magnitude: 1,
        writeInTotal: 0,
        candidates: [
          { name: 'Riley Brooks', partyText: 'CON', votes: 1500, writeIn: false },
          { name: 'Taylor Quinn', partyText: 'INC', votes: 900, writeIn: false },
        ],
      },
      officeSlug: 'sc-oak-county-auditor',
      electionKey: 'sc-oak-county-auditor|2024-11-05|general',
      electionDate: '2024-11-05',
      kind: 'general',
      party: null,
      turnoutClass: 'odd_year_general',
      magnitude: 1,
      certified: true,
      sourceUrl: 'https://scvotes.gov/example',
      checkedAt: '2026-12-30T12:00:00.000Z',
    });
    expect('skipped' in scResult).toBe(false);
    if (!('skipped' in scResult)) {
      expect(scResult.candidates?.map((c) => [c.name, c.party])).toEqual([
        ['Riley Brooks', 'constitution'],
        ['Taylor Quinn', null],
      ]);
    }
  });
});
