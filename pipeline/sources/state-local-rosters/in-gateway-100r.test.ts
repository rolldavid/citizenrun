import { describe, expect, it } from 'vitest';
import type { BOffice, BResult } from '@citizenrun/shared';
import { jurisdiction, office } from '../../bundle/testing/rows.ts';
import { deriveHolders } from '../../stages/derive/holders.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import {
  IN_GATEWAY_100R_FIELDS,
  IN_GATEWAY_100R_URL,
  buildIn100RFallbackHolders,
  classifyIn100ROffice,
  extractIn100RPayRecords,
  extractReportViewerCsvExportUrl,
  extractReportViewerFields,
  extractTownshipOptions,
  parseIn100RCsv,
  toIn100RPayRegisterRecords,
} from './in-gateway-100r.ts';

const JAN_1_START: TermStartRule = {
  month: 1,
  day: 1,
  nth_weekday: null,
  year_offset: 1,
};

const SSRS_SAMPLE_CSV = [
  'Textbox1,Textbox2,Textbox3,Textbox4,Textbox5,Textbox6',
  'Comp_2025,"Rivera, Alex",Township Board,Board Member,"$1,800.00","$0.00"',
  'Comp_2025,"Chen, Blair",Township Board,President of Board,"$1,800.00","$0.00"',
  'Comp_2025,"Diaz, Casey",Township Board,Secretary of Board,"$1,800.00","$0.00"',
  'Comp_2025,"Fox, Dana",Township Trustee,Trustee,"$12,500.00","$0.00"',
  'Comp_2025,"Grant, Ellis",Administration,Clerk,"$4,200.00","$0.00"',
  'Comp_2025,"Hayes, Morgan",Township Assistance,Township Assistance Investigator,"$18,500.00","$0.00"',
  'Comp_2025,"Irwin, Pat",Administration,Deputy Trustee,"$9,000.00","$0.00"',
  'Comp_2025,"Jones, Riley",Fire Department,Firefighter,"$25,000.00","$0.00"',
  'Comp_2025,"Kim, Sam",Cemetery,Cemetery Maintenance,"$3,100.00","$0.00"',
  'Comp_2025,"Lee, Taylor",Trustee Office,Secretary,"$2,500.00","$0.00"',
].join('\n');

function certifiedBoardResult(
  slug: string,
  electionDate: string,
  winners: readonly { name: string; votes: number }[],
): BResult {
  return {
    source_key: `${slug}|${electionDate}|general|`,
    office_key: slug,
    election_key: null,
    election_date: electionDate,
    kind: 'general',
    party: null,
    turnout_class: 'midterm_general',
    total_votes: winners.reduce((s, w) => s + w.votes, 0),
    winner_votes: winners.at(-1)?.votes ?? null,
    margin_votes: null,
    contested: true,
    candidates: winners.map((w) => ({
      name: w.name,
      party: 'republican',
      votes: w.votes,
      winner: true,
    })),
    certified: true,
    yes_votes: null,
    no_votes: null,
    retained: null,
    takes_office_on: null,
    takes_office_basis: null,
    source_url: 'https://enr.indianavoters.in.gov/archive/2026General/data/settings.json',
    checked_at: '2026-12-20T00:00:00.000Z',
  };
}

describe('Indiana Gateway Form 100R reader', () => {
  it('parses ReportViewer form fields, filters township dropdown options, and extracts CSV export URL', () => {
    const html = `
      <form>
        <input type="hidden" name="__VIEWSTATE" value="abc123==" />
        <input type="text" name="unused" value="val" />
        <select name="${IN_GATEWAY_100R_FIELDS.unit}">
          <option value="0">-- Select --</option>
          <option value="101" selected>Blue Creek Township</option>
          <option value="102">Decatur Civil City</option>
          <option value="103">French Township</option>
          <option value="104">North Adams Community Schools</option>
        </select>
        <script>var cfg = {"ExportUrlBase":"/Reserved.ReportViewerWebControl.axd?OpType=Export\\u0026Format="};</script>
      </form>
    `;
    const fields = extractReportViewerFields(html);
    expect(fields['__VIEWSTATE']).toBe('abc123==');
    expect(fields[IN_GATEWAY_100R_FIELDS.unit]).toBe('101');
    expect(extractTownshipOptions(html)).toEqual([
      { name: 'Blue Creek Township', value: '101' },
      { name: 'French Township', value: '103' },
    ]);
    expect(extractReportViewerCsvExportUrl(html)).toBe(
      'https://gateway.ifionline.org/Reserved.ReportViewerWebControl.axd?OpType=Export&Format=CSV',
    );
  });

  it('strictly classifies elected township officials and excludes all non-elected staff titles and pay', () => {
    // Elected titles accepted
    for (const [title, dept, expected] of [
      ['Board Member', 'Township Board', 'township_board'],
      ['Advisory Board', 'Township', 'township_board'],
      ['President of Board', 'Township Board', 'township_board'],
      ['Secretary of Board', 'Township Board', 'township_board'],
      ['Chairman', 'Township Board', 'township_board'],
      ['Member', 'Board', 'township_board'],
      ['Secretary', 'Township Board', 'township_board'],
      ['Trustee', 'Township Trustee', 'trustee'],
      ['Township Trustee', '', 'trustee'],
      ['Township Assessor', 'Assessor', 'assessor'],
    ] as const) {
      expect(classifyIn100ROffice(title, dept), `${title}/${dept}`).toBe(expected);
    }

    // Staff / non-elected employee titles explicitly excluded
    for (const [title, dept] of [
      ['Clerk', 'Administration'],
      ['Clerical', 'Office'],
      ['Deputy/Clerk', 'Trustee'],
      ['Deputy Trustee', 'Trustee'],
      ['Township Assistance Investigator', 'Assistance'],
      ['Admin', 'Administration'],
      ['Firefighter', 'Fire'],
      ['Cemetery Maintenance', 'Cemetery'],
      ['Township Attorney', 'Legal'],
      ['Bookkeeper', 'Finance'],
      ['Secretary', 'Trustee Office'],
      ['Secretary', 'Fire Department'],
      ['Library Trustee', 'Library'],
      ['Deputy Assessor', 'Assessor'],
      ['', 'Township Board'],
    ] as const) {
      expect(classifyIn100ROffice(title, dept), `${title}/${dept}`).toBeNull();
    }

    const parsed = parseIn100RCsv(SSRS_SAMPLE_CSV, {
      county: 'Adams',
      township: 'Blue Creek Township',
      year: 2025,
      readOn: '2026-12-25',
    });
    expect(parsed.officials).toHaveLength(4);
    expect(parsed.excludedStaffCount).toBe(6);
    expect(parsed.droppedInvalidCount).toBe(0);
    expect(parsed.officials.map((row) => [row.office, row.holder.full])).toEqual([
      ['township_board', 'Alex Rivera'],
      ['township_board', 'Blair Chen'],
      ['township_board', 'Casey Diaz'],
      ['trustee', 'Dana Fox'],
    ]);
    // Staff pay must never enter extracted elected pay records.
    const pay = extractIn100RPayRecords(parsed.officials);
    expect(pay.records).toHaveLength(2);
    expect(pay.records.map((r) => [r.office, r.amountCents, r.memberCount])).toEqual([
      ['township_board', 180_000, 3],
      ['trustee', 1_250_000, 1],
    ]);
    const registerRows = toIn100RPayRegisterRecords(pay.records);
    expect(registerRows).toHaveLength(2);
    expect(registerRows[0]).toMatchObject({
      year: 2025,
      unit: { name: 'Blue Creek Township', county: 'Adams', kind: 'township' },
      position: 'Township Board',
      rate: { kind: 'salary', amount_cents: 180_000, period: 'year' },
    });
  });

  it('withholds board pay when members show differing amounts and withholds split-year single-seat pay', () => {
    const mixedCsv = [
      'Employee Name,Department,Job Title,Total Compensation',
      '"Rivera, Alex",Township Board,Board Member,"$1,800.00"',
      '"Chen, Blair",Township Board,Board Member,"$1,800.00"',
      '"Diaz, Casey",Township Board,Board President,"$2,100.00"',
      '"Fox, Dana",Township Trustee,Trustee,"$6,000.00"',
      '"Grant, Ellis",Township Trustee,Trustee,"$6,000.00"',
      '"Hayes, Morgan",Administration,Clerk,"$3,500.00"',
    ].join('\n');
    const parsed = parseIn100RCsv(mixedCsv, {
      county: 'Dearborn',
      township: 'Clay Township',
      year: 2025,
      readOn: '2026-12-25',
    });
    expect(parsed.officials).toHaveLength(5);
    expect(parsed.excludedStaffCount).toBe(1);
    const pay = extractIn100RPayRecords(parsed.officials);
    expect(pay.records).toEqual([]);
    expect(pay.skippedMixedPay).toBe(1);
    expect(pay.skippedSplitSingleSeat).toBe(1);
  });

  it('seats certified winners FIRST, uses 100R ONLY for uncontested boards or unambiguous empty seats, and joins by county+township', () => {
    const adamsCounty = jurisdiction('census:180001', {
      kind: 'county',
      name: 'Adams County',
      state: 'IN',
    });
    const allenCounty = jurisdiction('census:180002', {
      kind: 'county',
      name: 'Allen County',
      state: 'IN',
    });
    // Two namesake "Jackson Township" units in different counties + one "Blue Creek Township" in Adams.
    const jacksonAdams = jurisdiction('census:180101', {
      kind: 'township',
      name: 'Jackson township',
      state: 'IN',
      parent_key: adamsCounty.source_key,
    });
    const jacksonAllen = jurisdiction('census:180102', {
      kind: 'township',
      name: 'Jackson township',
      state: 'IN',
      parent_key: allenCounty.source_key,
    });
    const blueCreekAdams = jurisdiction('census:180103', {
      kind: 'township',
      name: 'Blue Creek township',
      state: 'IN',
      parent_key: adamsCounty.source_key,
    });

    const boardPartial: BOffice = office('in-adams-blue-creek-township-board', {
      title: 'Blue Creek township Board',
      jurisdiction_key: blueCreekAdams.source_key,
      district_key: 'tiger:cousub:1800100001',
      office_type_id: 'township-board',
      seats: 3,
      term_years: 4,
    });
    const boardNoContest: BOffice = office('in-adams-jackson-township-board', {
      title: 'Jackson township Board',
      jurisdiction_key: jacksonAdams.source_key,
      district_key: 'tiger:cousub:1800100002',
      office_type_id: 'township-board',
      seats: 3,
      term_years: 4,
    });
    const boardFullWinners: BOffice = office('in-allen-jackson-township-board', {
      title: 'Jackson township Board',
      jurisdiction_key: jacksonAllen.source_key,
      district_key: 'tiger:cousub:1800300002',
      office_type_id: 'township-board',
      seats: 3,
      term_years: 4,
    });

    const blueCreekRows = parseIn100RCsv(SSRS_SAMPLE_CSV, {
      county: 'Adams',
      township: 'Blue Creek Township',
      year: 2025,
      readOn: '2026-12-25',
    }).officials;
    const jacksonAdamsRows = parseIn100RCsv(
      [
        'Employee Name,Department,Job Title,Total Compensation',
        '"Park, Quinn",Township Board,Board Member,"$1,200.00"',
        '"Reed, Avery",Township Board,Board Member,"$1,200.00"',
        '"Shaw, Jordan",Township Board,Board Member,"$1,200.00"',
      ].join('\n'),
      { county: 'Adams', township: 'Jackson Township', year: 2025, readOn: '2026-12-25' },
    ).officials;
    const jacksonAllenRows = parseIn100RCsv(
      [
        'Employee Name,Department,Job Title,Total Compensation',
        '"OldOne, Pat",Township Board,Board Member,"$1,200.00"',
        '"OldTwo, Chris",Township Board,Board Member,"$1,200.00"',
        '"OldThree, Jamie",Township Board,Board Member,"$1,200.00"',
      ].join('\n'),
      { county: 'Allen', township: 'Jackson Township', year: 2025, readOn: '2026-12-25' },
    ).officials;

    const { candidates } = buildIn100RFallbackHolders({
      officials: [...blueCreekRows, ...jacksonAdamsRows, ...jacksonAllenRows],
      units: [adamsCounty, allenCounty, jacksonAdams, jacksonAllen, blueCreekAdams],
      offices: [boardPartial, boardNoContest, boardFullWinners],
      checkedAt: '2027-01-15T12:00:00.000Z',
    });

    const derived = deriveHolders({
      today: '2027-01-15',
      state: 'IN',
      offices: [boardPartial, boardNoContest, boardFullWinners],
      termStarts: new Map([
        [boardPartial.slug, JAN_1_START],
        [boardNoContest.slug, JAN_1_START],
        [boardFullWinners.slug, JAN_1_START],
      ]),
      results: [
        // Partial winners on Blue Creek: 2 winners (Alex Rivera + Blair Chen re-elected), 1 empty seat -> Casey Diaz fills it!
        certifiedBoardResult(boardPartial.slug, '2026-11-03', [
          { name: 'Alex Rivera', votes: 310 },
          { name: 'Blair Chen', votes: 295 },
        ]),
        // Full 3 winners on Allen Jackson: 3 new winners -> 100R old members NEVER override or clash!
        certifiedBoardResult(boardFullWinners.slug, '2026-11-03', [
          { name: 'NewOne Winner', votes: 420 },
          { name: 'NewTwo Winner', votes: 390 },
          { name: 'NewThree Winner', votes: 350 },
        ]),
      ],
      resultsCheckedAt: '2026-12-20T00:00:00.000Z',
      datasetOf: () => 'in-results',
      holders: [],
      people: new Map(),
      fallbackHolders: candidates,
    });

    const namesOf = (slug: string) =>
      derived.officeholders
        .filter((h) => h.office_key === slug)
        .map((h) => derived.people.find((p) => p.source_key === h.person_key)?.name ?? '')
        .sort();

    // 1. Blue Creek (2 winners + 1 unambiguous 100R holdover): winners seated first, 100R fills seat 3.
    expect(namesOf(boardPartial.slug)).toEqual(['Alex Rivera', 'Blair Chen', 'Casey Diaz']);
    expect(
      derived.officeholders
        .filter((h) => h.office_key === boardPartial.slug)
        .map((h) => [h.person_key.split(':')[0], h.field_meta['person']?.source_url])
        .sort(),
    ).toEqual([
      ['fallback', IN_GATEWAY_100R_URL],
      ['result', 'https://enr.indianavoters.in.gov/archive/2026General/data/settings.json'],
      ['result', 'https://enr.indianavoters.in.gov/archive/2026General/data/settings.json'],
    ]);

    // 2. Adams Jackson (no contest): all 3 Form 100R members fill the uncontested board.
    expect(namesOf(boardNoContest.slug)).toEqual(['Avery Reed', 'Jordan Shaw', 'Quinn Park']);

    // 3. Allen Jackson (3 certified winners): certified winners strictly win; ZERO 100R rows override!
    expect(namesOf(boardFullWinners.slug)).toEqual([
      'NewOne Winner',
      'NewThree Winner',
      'NewTwo Winner',
    ]);
    expect(derived.conflicts).toEqual([]);
  });
});
