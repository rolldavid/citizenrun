import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { evaluateLocalTermHold } from '../../stages/local/roster-retention.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { iowaDirectories, parseIowaOfficials } from './ia.ts';
import {
  MI_MACOMB_SCHOOL_BOARDS,
  MI_MACOMB_SCHOOL_BOARDS_URL,
  MI_MACOMB_TOWNSHIPS_URL,
  parseMiMacombSchoolBoardsPdf,
  parseMiMacombTownshipsPdf,
} from './mi-county-bulk-rosters.ts';
import {
  SC_SPD_ELECTED_DIRECTORY,
  SC_SPD_FALLBACK_PDF_URL,
  parseScSpdElectedPages,
} from './sc-spd-directory.ts';
import { isTermEndBeyondReaderFloor, readerTermFloorDate } from './types.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

function line(y: number, cols: readonly [number, string][]): PdfItem[] {
  return cols.map(([x, str]) => ({ x, y, width: str.length * 5, str }));
}

const EXEMPT_FILES: ReadonlySet<string> = new Set([
  'types.ts',
  // Party committee readers and party-affiliation helpers
  'la-party-committees.ts',
  'official-affiliation.ts',
  'oh-committee.ts',
  'oh-committee-batch4.ts',
  'oh-committee-batch5.ts',
  'oh-committee-parser.ts',
  'oh-committee-save.ts',
  'oh-party-batch7.ts',
  'oh-party-batch8.ts',
  'oh-party-batch9.ts',
  'oh-party-batch14.ts',
  // Period/schedule window helpers
  'ca-county.ts',
  'ct-towns.ts',
  'il-register.ts',
  'la-parishes.ts',
  'sc-conservation.ts',
  'va-sheriffs.ts',
  'wv-officers.ts',
  // Preference/fallback, statutory handover/zero-hold, and election-winner aggregators
  'ar-county-unopposed-notices.ts',
  'az-mohave-school-boards.ts',
  'ca-la-county-elections.ts',
  'co-district-sites.ts',
  'fl-voter-focus.ts',
  'il-county-boards.ts',
  'ks-even-year-cities.ts',
  'la-judges.ts',
  'la-ldaa-attorneys.ts',
  'la-mayors.ts',
  'la-officials.ts',
  'mn-pension-boards.ts',
  'mn-town-results.ts',
  'mo-edcounsel-school-boards.ts',
  'new-england-town-reports.ts',
  'nj-fire-districts.ts',
  'nv-conservation-reports.ts',
  'nyc-council-terms.ts',
  'officer-sites.ts',
  'sd-vacancy-notices.ts',
  'vt-town-meetings-2026.ts',
]);

const REPAIRED_LIST_READERS = [
  'batch23-shared.ts',
  'fl-cdd-sites.ts',
  'il-sbe-officials.ts',
  'ks-townships.ts',
  'ma-dls-officials.ts',
  'ma-town-boards.ts',
  'mi-county-bulk-rosters.ts',
  'mn-townships-batch23.ts',
  'mt-opi-trustees.ts',
  'nj-doe-school-ethics.ts',
  'oh-boe-lookup.ts',
  'oh-county-bulk-rosters.ts',
  'open-data-works.ts',
  'sc-spd-directory.ts',
  'tx-district-directories.ts',
  'tx-tceq-water-reports.ts',
  'tx-tea-school-boards.ts',
  'vt-school-boards.ts',
  'wa-pdc-officials.ts',
] as const;

const DIRECT_TERM_COMPARISON_RE =
  /(?:\b(?:termEnd|term_end|termEndYear|activeThrough)\b[^|&;(),]*?(?:<=|>=|<(?!=)|(?<!=)>(?!=))[^|&;(),]*?\b(?:readOn|today|day|readMonth|currentYear|currentMonth|todayYear)\b|\b(?:readOn|today|day|readMonth|currentYear|currentMonth|todayYear)\b[^|&;(),]*?(?:<=|>=|<(?!=)|(?<!=)>(?!=))[^|&;(),]*?\b(?:termEnd|term_end|termEndYear|activeThrough)\b)/u;

describe('roster reader one-year term-end floor and repo guard', () => {
  it('computes the one-year floor across full ISO dates, year-months, bare years, and leap days', () => {
    expect(readerTermFloorDate('2027-01-05')).toBe('2026-01-05');
    expect(readerTermFloorDate('2028-02-29')).toBe('2027-02-28');

    expect(isTermEndBeyondReaderFloor(null, '2027-01-05')).toBe(false);
    expect(isTermEndBeyondReaderFloor('2026-12-31', '2027-01-05')).toBe(false);
    expect(isTermEndBeyondReaderFloor('2026-01-05', '2027-01-05')).toBe(false);
    expect(isTermEndBeyondReaderFloor('2026-01-04', '2027-01-05')).toBe(true);
    expect(isTermEndBeyondReaderFloor('2024-12-31', '2027-01-05')).toBe(true);

    expect(isTermEndBeyondReaderFloor('2026-11', '2027-01-05')).toBe(false);
    expect(isTermEndBeyondReaderFloor('2026-01', '2027-01-05')).toBe(false);
    expect(isTermEndBeyondReaderFloor('2025-12', '2027-01-05')).toBe(true);

    expect(isTermEndBeyondReaderFloor('2026', '2027-01-05')).toBe(false);
    expect(isTermEndBeyondReaderFloor('2025', '2027-01-05')).toBe(true);
    expect(isTermEndBeyondReaderFloor('2024', '2027-01-05')).toBe(true);
  });

  it('prevents non-exempt roster readers from comparing termEnd directly against the read day', () => {
    const dir = import.meta.dirname;
    for (const reader of REPAIRED_LIST_READERS) {
      expect(EXEMPT_FILES.has(reader), `${reader} must not be exempt`).toBe(false);
    }

    const violations: string[] = [];
    for (const file of readdirSync(dir).sort()) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts') || EXEMPT_FILES.has(file)) continue;
      const lines = readFileSync(join(dir, file), 'utf8').split('\n');
      for (const [idx, raw] of lines.entries()) {
        const trimmed = raw.trim().replaceAll('=>', ' ');
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
        if (DIRECT_TERM_COMPARISON_RE.test(trimmed)) {
          violations.push(`${file}:${String(idx + 1)}: ${raw.trim()}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('retains 2026 Macomb County MI school board and township rows on 2027-01-05 while dropping >1-year-old rows', () => {
    const schoolPage: PdfItem[] = [
      item(117, 740, 'MACOMB COUNTY SCHOOL BOARD MEMBERS - 2026'),
      item(25, 710, 'PINECREST AREA SCHOOLS (6 year terms)'),
      item(25, 690, 'Jordan Mercer'),
      item(228, 690, '123 Main St, Sample Twp 48047'),
      item(31, 678, 'Term ending 12/31/2026'),
      item(25, 655, 'Elena Brooks'),
      item(228, 655, '456 Oak Ave, Sample Twp 48047'),
      item(31, 643, 'Term ending 12/31/2028'),
      item(25, 620, 'Morgan Former'),
      item(228, 620, '789 Pine Rd, Sample Twp 48047'),
      item(31, 608, 'Term ending 12/31/2024'),
      item(25, 585, 'Casey Stale'),
      item(228, 585, '101 Elm St, Sample Twp 48047'),
      item(31, 573, 'Term ending 12/31/2025'),
    ];
    const read = parseMiMacombSchoolBoardsPdf([schoolPage], {
      sourceUrl: MI_MACOMB_SCHOOL_BOARDS_URL,
      readOn: '2027-01-05',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Elena Brooks', '2028-12-31'],
      ['Jordan Mercer', '2026-12-31'],
    ]);

    // Stage 9 places both rows on 2027-01-05 and marks Jordan Mercer as past-term.
    const unit = jurisdiction('census:999801', {
      name: 'Pinecrest Area Schools',
      kind: 'school_district',
      state: 'MI',
      census_active: true,
    });
    const target = office('mi-pinecrest-board', {
      office_type_id: 'school-board',
      title: 'Pinecrest Area Schools Board of Education',
      district_key: `school:${unit.source_key}`,
      jurisdiction_key: unit.source_key,
      seats: 7,
    });
    const ref = officeRef(target.slug, {
      template_key: 'school-board-member',
      county_geoid: '26099',
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'school_district',
      office_type_id: target.office_type_id,
      district_key: target.district_key,
      seats: 7,
    });
    const placed = placeDirectoryRows({
      rows: read.rows.map(directoryHolderOf).filter((r) => r !== null),
      checkedAt: '2027-01-05T08:00:00.000Z',
      today: '2027-01-05',
      units: [unit],
      refs: [ref],
      records: new Map([[target.slug, target]]),
      offices: [bodyOfficeOf(target)],
      outcomes: { [MI_MACOMB_SCHOOL_BOARDS.key]: 'ok' },
    });
    expect(placed.holdings.map((h) => [h.name, h.termEnd, h.termEndedOn ?? null])).toEqual([
      ['Elena Brooks', '2028-12-31', null],
      ['Jordan Mercer', '2026-12-31', '2026-12-31'],
    ]);

    const twpPage: PdfItem[] = [
      item(217, 740, 'TOWNSHIP OFFICIALS'),
      item(28, 700, 'Oakview Twp.'),
      item(101, 680, 'Supervisor'),
      item(148, 680, 'Marcus Chen'),
      item(195, 680, '(R)'),
      item(255, 680, 'term ending 2026'),
      item(120, 660, 'Clerk'),
      item(148, 660, 'Nora Patel'),
      item(195, 660, '(D)'),
      item(255, 660, 'term ending 2028'),
      item(109, 640, 'Trustees'),
      item(148, 640, 'Robin Past'),
      item(200, 640, '(R)'),
      item(255, 640, 'term ending 2024'),
    ];
    const twpRead = parseMiMacombTownshipsPdf([twpPage], {
      sourceUrl: MI_MACOMB_TOWNSHIPS_URL,
      readOn: '2027-01-05',
    });
    expect(twpRead.kind).toBe('ok');
    if (twpRead.kind !== 'ok') return;
    expect(twpRead.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Nora Patel', '2028'],
      ['Marcus Chen', '2026'],
    ]);
  });

  it('retains late-2026 South Carolina SPD rows on 2027-01-05 and places them marked past-term while dropping 2024/2025 rows', () => {
    const pages: readonly (readonly PdfItem[])[] = [
      [
        ...line(760, [[40, 'Special Purpose Districts by County']]),
        ...line(730, [[40, 'Aiken County']]),
        ...line(710, [[40, 'Sample Valley Water and Sewer District, SPD # 901']]),
        ...line(690, [
          [80, 'Board of Directors:'],
          [180, 'Selection Method:'],
          [270, 'Elected by Residents'],
        ]),
        ...line(670, [
          [80, 'Board Member'],
          [300, 'Term'],
          [420, 'Title'],
        ]),
        ...line(650, [
          [80, 'Avery Sample'],
          [300, '12/31/2026'],
          [420, 'Chairman'],
        ]),
        ...line(630, [
          [80, 'Robin Example'],
          [300, '06/30/2030'],
          [420, 'Commissioner'],
        ]),
        ...line(610, [
          [80, 'Taylor Ancient'],
          [300, '06/30/2024'],
          [420, 'Commissioner'],
        ]),
        ...line(590, [
          [80, 'Morgan Older'],
          [300, '12/31/2025'],
          [420, 'Commissioner'],
        ]),
        ...line(570, [[80, 'Address and Contact Information:']]),
        ...line(550, [[80, '123 Main St, Sample SC 29801 | 555-0199 | info@example.invalid']]),
      ],
    ];

    const parsed = parseScSpdElectedPages(pages, {
      sourceUrl: SC_SPD_FALLBACK_PDF_URL,
      readOn: '2027-01-05',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.stats.droppedExpired).toBe(2);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Avery Sample', '2026-12-31'],
      ['Robin Example', '2030-06-30'],
    ]);

    const unit = jurisdiction('census:999802', {
      name: 'Sample Valley Water and Sewer District',
      kind: 'special_district',
      state: 'SC',
      census_active: true,
    });
    const target = office('sc-sample-valley-water', {
      office_type_id: 'special-district-other',
      title: 'Sample Valley Water and Sewer District Water and Sewer Commissioner',
      district_key: `county_approx:${unit.source_key}`,
      jurisdiction_key: unit.source_key,
      seats: 5,
    });
    const ref = officeRef(target.slug, {
      template_key: 'water-and-sewer-district-commissioner',
      county_geoid: '45003',
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'special_district',
      office_type_id: target.office_type_id,
      district_key: target.district_key,
      seats: 5,
    });
    const placed = placeDirectoryRows({
      rows: (parsed?.rows ?? []).map(directoryHolderOf).filter((r) => r !== null),
      checkedAt: '2027-01-05T08:00:00.000Z',
      today: '2027-01-05',
      units: [unit],
      refs: [ref],
      records: new Map([[target.slug, target]]),
      offices: [bodyOfficeOf(target)],
      outcomes: { [SC_SPD_ELECTED_DIRECTORY.key]: 'ok' },
    });
    expect(placed.holdings.map((h) => [h.name, h.termEnd, h.termEndedOn ?? null])).toEqual([
      ['Avery Sample', '2026-12-31', '2026-12-31'],
      ['Robin Example', '2030-06-30', null],
    ]);
  });

  it('keeps Iowa 2026 county names past January 1 until 1 March and marks them past-term in stage 9', () => {
    const source = iowaDirectories.find((d) => d.kind === 'county' && d.fips === '19001');
    if (!source) throw new Error('missing fixture county');
    const html = `<title>${source.title}</title><h1>Elected Officials County</h1><div class="filterDiv"><h2>Countywide Elected Officials</h2><div class="officialInfo"><div class="offRow"><div class="offInfo"><div class="offName"><b><a href="/">Treasurer</a></b><br>Sky Sample<span class="officialParty officialPartyD">D</span></div></div><div class="offTerm">Term Ends: 2026<a class="termLengthInfo"></a><div class="termLengthDescription">Term Length: 4 Years</div></div></div></div></div>`;

    for (const day of ['2027-01-01', '2027-01-02', '2027-01-05', '2027-03-01']) {
      const parsed = parseIowaOfficials(html, source, day);
      expect(parsed.kind, day).toBe('ok');
      if (parsed.kind !== 'ok') continue;
      expect(
        parsed.rows.map((r) => [r.holder?.full, r.termEnd]),
        day,
      ).toEqual([['Sky Sample', '2026']]);
      expect(evaluateLocalTermHold(parsed.rows[0]?.termEnd ?? null, day)).toEqual({
        status: 'held',
        termEndedOn: '2026-12-31',
      });
    }

    const mar2 = parseIowaOfficials(html, source, '2027-03-02');
    expect(mar2.kind).toBe('ok');
    if (mar2.kind === 'ok') {
      expect(mar2.rows).toEqual([]);
    }
  });
});
