import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  AZ_MOHAVE_CANCELLATIONS_2026_URL,
  AZ_MOHAVE_SCHOOL_BOARDS,
  AZ_MOHAVE_SCHOOL_BOARDS_URL,
  SOURCE_IDS,
  parseAzMohaveAppointmentsHtml,
  parseAzMohaveCancellationLines,
  parseAzMohaveCancellationsPdfText,
  parseAzMohaveResultsLines,
  parseAzMohaveSchoolBoardsHtml,
  parseMohaveTermDetails,
  parseMohaveTermEnd,
  readAzMohaveSchoolBoards,
  reconcileMohaveAppointments,
} from './az-mohave-school-boards.ts';
import { rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<!doctype html>
<html>
<body>
  <div class="repeatable accordion tab-basic">
    <a class="accordion-title">Lake Havasu Unified School District #1</a>
    <div class="info repeatable-content collapse">
      <div class="text">
        <table>
          <tr>
            <th>Name</th>
            <th>Official Email</th>
            <th>Election Type</th>
            <th>Term Length</th>
            <th>Term Expiration</th>
            <th>Year Elected</th>
          </tr>
          <tr>
            <td>David Rose</td>
            <td>drose@lhusd.example.org</td>
            <td>Elected</td>
            <td>4</td>
            <td>2028</td>
            <td>2024</td>
          </tr>
          <tr>
            <td>Lisa Roman</td>
            <td>lroman@lhusd.example.org</td>
            <td>Elected</td>
            <td>4</td>
            <td>2026</td>
            <td>2022</td>
          </tr>
          <tr>
            <td>Michael Kurn</td>
            <td>mkurn@lhusd.example.org</td>
            <td>Appointed</td>
            <td>4</td>
            <td>2026</td>
            <td>N/A</td>
          </tr>
        </table>
      </div>
    </div>
  </div>
  <div class="repeatable accordion tab-basic">
    <a class="accordion-title">Owens School District #6</a>
    <div class="info repeatable-content collapse">
      <div class="text">
        <table>
          <tr>
            <th>Name</th>
            <th>Official Email</th>
            <th>Election Type</th>
            <th>Term Length</th>
            <th>Term Expiration</th>
            <th>Year Elected</th>
          </tr>
          <tr>
            <td>Frank Dazzo</td>
            <td>fdazzo@owens.example.org</td>
            <td>Appointed as if Elected</td>
            <td>4</td>
            <td>2028</td>
            <td>2024</td>
          </tr>
          <tr>
            <td>Dr. Sheila Barnett</td>
            <td>sbarnett@owens.example.org</td>
            <td>Appointed</td>
            <td>2</td>
            <td>This open seat in the 2026 election to fill remaining 2 years of original 4 year term that ends in 2028</td>
            <td>N/A</td>
          </tr>
          <tr>
            <td>Vacant</td>
            <td></td>
            <td></td>
            <td>2</td>
            <td>2028</td>
            <td></td>
          </tr>
        </table>
      </div>
    </div>
  </div>
  <div class="repeatable accordion tab-basic">
    <a class="accordion-title">Western Arizona Vocational Education (WAVE) #50</a>
    <div class="info repeatable-content collapse">
      <div class="text">
        <table>
          <tr>
            <th>School District</th>
            <th>Name</th>
            <th>Official Email</th>
            <th>Election Type</th>
            <th>Term Length</th>
            <th>Term Expiration</th>
            <th>Year Elected</th>
          </tr>
          <tr>
            <td>Lake Havasu seat</td>
            <td>Sarah Hall</td>
            <td>shall@wave.example.org</td>
            <td>Appointed as if Elected</td>
            <td>4</td>
            <td>2028</td>
            <td>2024</td>
          </tr>
          <tr>
            <td>Colorado River seat</td>
            <td>Amanda Amann</td>
            <td>aamann@wave.example.org</td>
            <td>Appointed</td>
            <td>2</td>
            <td>This open seat in the 2026 election will be a 4 year term</td>
            <td>N/A</td>
          </tr>
          <tr>
            <td>Kingman seat</td>
            <td>Dr. Pat Taylor</td>
            <td>ptaylor@wave.example.org</td>
            <td>Appointed</td>
            <td>4</td>
            <td>2028</td>
            <td>N/A</td>
          </tr>
        </table>
      </div>
    </div>
  </div>
</body>
</html>`;

function schoolUnit(sourceKey: string, name: string): BJurisdiction {
  return {
    source_key: sourceKey,
    kind: 'school_district',
    name,
    state: 'AZ',
    census_id: sourceKey.replace('census:', ''),
    parent_key: null,
    population: null,
    website: null,
    timezone: 'America/Phoenix',
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  };
}

describe('az-mohave-school-boards', () => {
  it('exports source metadata and parses Mohave term expiration strings without misreading 2026 open seats as 2028', () => {
    expect(SOURCE_IDS).toEqual(['az-mohave-school-boards']);
    expect(parseMohaveTermEnd('2028')).toBe('2028-12-31');
    expect(parseMohaveTermEnd('2026')).toBe('2026-12-31');
    expect(
      parseMohaveTermEnd(
        'This open seat in the 2026 election to fill remaining 2 years of original 4 year term that ends in 2028',
      ),
    ).toBe('2026-12-31');
    expect(parseMohaveTermEnd('This open seat in the 2026 election will be a 4 year term')).toBe(
      '2026-12-31',
    );
  });

  it('strips email columns, excludes 2026-ending and vacant seats, and retains active post-2026 rows', () => {
    const parsed = parseAzMohaveSchoolBoardsHtml(SAMPLE_HTML, {
      sourceUrl: AZ_MOHAVE_SCHOOL_BOARDS_URL,
      readOn: '2026-12-26',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows).toHaveLength(4);

    for (const row of parsed?.rows ?? []) {
      expect(row.directory).toBe(AZ_MOHAVE_SCHOOL_BOARDS.key);
      expect(row.unit.state).toBe('AZ');
      expect(row.unit.kind).toBe('school_district');
      expect(row.unit.county).toBe('Mohave');
      expect(row.termEnd).toBe('2028-12-31');
      expect(row.quote).not.toContain('@');
      expect(rowCarriesContact(row)).toBe(false);
    }

    const rose = parsed?.rows.find((r) => r.holder?.full === 'David Rose');
    expect(rose?.termStart).toBe('2025-01-01');
    expect(rose?.termYears).toBe(4);
    expect(rose?.selection).toBe('elected');

    const dazzo = parsed?.rows.find((r) => r.holder?.full === 'Frank Dazzo');
    expect(dazzo?.selection).toBe('elected');

    const taylor = parsed?.rows.find((r) => r.holder?.full === 'Pat Taylor');
    expect(taylor?.unit.name).toBe('Western Arizona Vocational Education District #50');
    expect(taylor?.seat).toBe('Kingman seat');
    expect(taylor?.selection).toBe('appointed');
    expect(taylor?.termStart).toBeNull();
  });

  it('filters expired rows out of preserved snapshots on fetch failure', async () => {
    const parsed = parseAzMohaveSchoolBoardsHtml(SAMPLE_HTML, {
      sourceUrl: AZ_MOHAVE_SCHOOL_BOARDS_URL,
      readOn: '2026-12-26',
    });
    const activeRows = parsed?.rows ?? [];
    const run = scriptedRun(() => undefined);

    const firstActive = activeRows[0];
    expect(firstActive).toBeDefined();
    if (firstActive === undefined) return;

    const preserved = await readAzMohaveSchoolBoards(
      { ...run.ctx, today: '2027-01-02' },
      {
        previousRows: [
          ...activeRows,
          {
            ...firstActive,
            holder: {
              full: 'Lisa Roman',
              first: 'Lisa',
              middle: null,
              last: 'Roman',
              suffix: null,
              nickname: null,
            },
            termEnd: '2026-12-31',
          },
        ],
      },
    );
    expect(preserved.kind).toBe('ok');
    if (preserved.kind === 'ok') {
      expect(preserved.rows.some((r) => r.holder?.full === 'Lisa Roman')).toBe(false);
      expect(preserved.rows).toHaveLength(4);
      expect(preserved.failed).toEqual([AZ_MOHAVE_SCHOOL_BOARDS_URL]);
    }
  });

  it('expires cached 2026-ending rows immediately on 2027-01-01 without a 60-day hold in s09-local', () => {
    const parsed = parseAzMohaveSchoolBoardsHtml(SAMPLE_HTML, {
      sourceUrl: AZ_MOHAVE_SCHOOL_BOARDS_URL,
      readOn: '2026-12-26',
    });
    const roseRow = parsed?.rows.find((r) => r.holder?.full === 'David Rose');
    expect(roseRow).toBeDefined();
    if (roseRow === undefined) return;
    const active = directoryHolderOf(roseRow);
    expect(active).not.toBeNull();
    if (active === null) return;
    const ended = {
      ...active,
      name: 'Lisa Roman',
      first: 'Lisa',
      last: 'Roman',
      term_end: '2026-12-31',
    };

    const placed = placeDirectoryRows({
      today: '2027-01-01',
      checkedAt: '2026-12-26T12:00:00.000Z',
      rows: [active, ended],
      units: [schoolUnit('census:100301', 'Lake Havasu Unified School District')],
      offices: [
        {
          slug: 'az/lake-havasu-usd/governing-board',
          jurisdictionKey: 'census:100301',
          officeTypeId: 'school-board',
          seats: 5,
          label: null,
        },
      ],
    });

    expect(placed.holdings.map((h) => h.name)).toEqual(['David Rose']);
  });

  it('parses Mohave 2026 school cancellation PDF text, handles write-in suffix, counts open seats, and rejects district names as persons', () => {
    const cancelText = [
      '2026 SCHOOL DISTRICT GOVERNING BOARD ELECTION CANCELLATIONS',
      'Hackberry Elementary School District #3',
      'Avery Mercer\t4 Year Term',
      'Quinn Halstead - write in\t2 Year Term',
      'Mohave Valley Elementary School District #16',
      'Colorado River\t4 Year Term',
      'Rowan Dawson\t4 Year Term',
      'No Candidate - 1 seat open',
      'Owens-Whitney Elementary School District #6',
      'No Candidates Filed (2 seats)',
    ].join('\n');

    const res = parseAzMohaveCancellationsPdfText(cancelText, {
      sourceUrl: AZ_MOHAVE_CANCELLATIONS_2026_URL,
      readOn: '2026-12-29',
      electionYear: 2026,
    });

    expect(res.openSeats).toBe(3);
    expect(res.rows.map((r) => [r.unit.name, r.holder?.full, r.termYears, r.termEnd])).toEqual([
      ['Hackberry Elementary School District', 'Avery Mercer', 4, '2030-12-31'],
      ['Hackberry Elementary School District', 'Quinn Halstead', 2, '2028-12-31'],
      ['Mohave Valley Elementary School District', 'Rowan Dawson', 4, '2030-12-31'],
    ]);
    expect(res.rows.some((r) => r.holder?.full.includes('Colorado River'))).toBe(false);
  });

  it('expands colspan expiration notes, preserves outgoing rows and original-vs-interim term ends, and holds appointment collisions', () => {
    expect(
      parseMohaveTermDetails(
        'This open seat in the 2026 election to fill remaining 2 years of original 4 year term that ends in 2028',
      ),
    ).toEqual({
      interimTermEnd: '2026-12-31',
      originalTermEnd: '2028-12-31',
      remainderYears: 2,
      isOpenInElection: true,
    });

    const colspanHtml = `<!doctype html><html><body>
      <div class="repeatable accordion tab-basic">
        <a class="accordion-title">Western Arizona Vocational Education (WAVE) #50</a>
        <div class="info repeatable-content collapse">
          <table>
            <tr>
              <th>School District</th><th>Name</th><th>Official Email</th>
              <th>Election Type</th><th>Term Length</th><th>Term Expiration</th><th>Year Elected</th>
            </tr>
            <tr>
              <td>Kingman seat</td><td>Alice Mercer</td><td>amercer@wave.example.test</td>
              <td>Appointed</td><td>4</td>
              <td colspan="2">This open seat in the 2026 election will be a 4 year term</td>
            </tr>
            <tr>
              <td>Colorado River seat</td><td>Vacant</td><td></td>
              <td></td><td>2</td>
              <td colspan="2">This open seat in the 2026 election to fill remaining 2 years of original 4 year term that ends in 2028</td>
            </tr>
            <tr>
              <td>Lake Havasu seat</td><td>Brian Holloway</td><td>bholloway@wave.example.test</td>
              <td>Elected</td><td>4</td><td>2028</td><td>2024</td>
            </tr>
          </table>
        </div>
      </div>
    </body></html>`;

    const parsed = parseAzMohaveSchoolBoardsHtml(colspanHtml, {
      sourceUrl: AZ_MOHAVE_SCHOOL_BOARDS_URL,
      readOn: '2026-12-30',
    });
    expect(parsed?.rows.map((r) => r.holder?.full)).toEqual(['Brian Holloway']);
    expect(parsed?.outgoing).toEqual([
      expect.objectContaining({
        name: 'Alice Mercer',
        seat: 'Kingman seat',
        interimTermEnd: '2026-12-31',
        originalTermEnd: null,
        requiresRemainderContest: false,
      }),
      expect.objectContaining({
        name: null,
        isVacancy: true,
        seat: 'Colorado River seat',
        interimTermEnd: '2026-12-31',
        originalTermEnd: '2028-12-31',
        requiresRemainderContest: true,
      }),
    ]);

    const apptHtml = `<table>
      <tr>
        <th>District</th><th>Region</th><th>Appointee</th><th>Replaced</th>
        <th>Appointment Date</th><th>Next Election</th><th>Interim Term End</th><th>Original Term End</th>
      </tr>
      <tr>
        <td>WAVE #50</td><td>Kingman seat</td><td>Alice Mercer</td><td>Claire Park</td>
        <td>02/10/2026</td><td>2026</td><td>12/31/2026</td><td>12/31/2028</td>
      </tr>
    </table>`;
    const appts = parseAzMohaveAppointmentsHtml(apptHtml);
    expect(appts).toHaveLength(1);
    expect(appts[0]).toMatchObject({
      district: 'Western Arizona Vocational Education District #50',
      appointeeName: 'Alice Mercer',
      interimTermEnd: '2026-12-31',
      originalTermEnd: '2028-12-31',
      requiresRemainderContest: true,
    });

    const reconciled = reconcileMohaveAppointments(appts, parsed?.outgoing ?? []);
    expect(reconciled[0]).toMatchObject({
      status: 'held_conflict',
      conflictReason: 'remainder_period_assigned_to_separate_vacant_row',
    });
  });

  it('anchors WAVE heading so regional candidates never shift to Valentine, separates region and duration cells, and preserves Topock full+partial contests', () => {
    const cancelLines = [
      'Valentine Elementary School District #22',
      'No candidates filed - 4 Year Term',
      'No candidates filed - 2 Year Term',
      'Western Arizona Vocational Education (WAVE) #50',
      'Alice Mercer - 4 Year Term Region - Kingman',
      'Brian Holloway (Write-In) - 4 Year Term Region: Lake Havasu',
      'No candidates filed - 4 Year Term Region - Colorado River',
      'No candidates filed - 2 Year Term Region - Colorado River',
      'Elena Vance - 4 Year Term Region - Unknown Valley',
      'Page 2 of 2',
      'Littlefield Unified School District #9',
      'Claire Morales - 2 Year Unexpired Term',
    ];

    const parsed = parseAzMohaveCancellationLines(cancelLines, {
      electionYear: 2026,
      asOf: '2026-12-30',
    });
    expect(parsed.valid).toBe(true);
    expect(parsed.unclassified).toEqual([]);

    // Zero named candidates under Valentine; both WAVE regional candidates stay under WAVE!
    expect(parsed.candidates.filter((c) => c.district.includes('Valentine'))).toEqual([]);
    const waveCands = parsed.candidates.filter(
      (c) => c.district === 'Western Arizona Vocational Education District #50',
    );
    expect(waveCands).toEqual([
      expect.objectContaining({
        name: 'Alice Mercer',
        region: 'Kingman',
        durationYears: 4,
        writeIn: false,
        termStart: '2027-01-01',
        termEnd: '2030-12-31',
        status: 'pending_qualification',
      }),
      expect.objectContaining({
        name: 'Brian Holloway',
        region: 'Lake Havasu',
        durationYears: 4,
        writeIn: true,
        termStart: '2027-01-01',
        termEnd: '2030-12-31',
        status: 'pending_qualification',
      }),
    ]);

    // Unknown WAVE region goes to review instead of guessing.
    expect(parsed.held).toHaveLength(1);
    expect(parsed.held[0]?.reason).toBe('unknown_region:Unknown Valley');

    // Individual coded no-filer events preserved for both 4-year and 2-year seats.
    expect(parsed.noFilerEvents).toHaveLength(4);
    expect(parsed.noFilerEvents.map((e) => [e.district, e.region, e.durationYears])).toEqual([
      ['Valentine Elementary School District #22', null, 4],
      ['Valentine Elementary School District #22', null, 2],
      ['Western Arizona Vocational Education District #50', 'Colorado River', 4],
      ['Western Arizona Vocational Education District #50', 'Colorado River', 2],
    ]);

    // Littlefield 2-year remainder candidate recovered cleanly after page break boundary.
    expect(parsed.candidates.find((c) => c.name === 'Claire Morales')).toMatchObject({
      district: 'Littlefield Unified School District #9',
      durationYears: 2,
      termStart: '2027-01-01',
      termEnd: '2028-12-31',
    });

    // Topock full (4-year, Vote For 2) and partial (2-year, Vote For 1) summary results stay separate.
    const topockResults = parseAzMohaveResultsLines([
      'Topock Elementary School District #12 Governing Board Member 4 Year Term',
      'Vote For 2',
      'David Park        412',
      'Frank Rivera      388',
      'Grace Patel       290',
      'Write-In Totals    10',
      'Total           1,100',
      'Topock Elementary School District #12 Governing Board Member 2 Year Term',
      'Vote For 1',
      'Henry Solis       515',
      'Irene Lin         420',
      'Write-In Totals     5',
      'Total             940',
    ]);
    expect(topockResults).toHaveLength(2);
    expect(topockResults[0]).toMatchObject({
      district: 'Topock Elementary School District #12',
      durationYears: 4,
      voteFor: 2,
      status: 'verified',
      aboveCutoff: ['David Park', 'Frank Rivera'],
    });
    expect(topockResults[1]).toMatchObject({
      district: 'Topock Elementary School District #12',
      durationYears: 2,
      voteFor: 1,
      status: 'verified',
      aboveCutoff: ['Henry Solis'],
    });
  });
});
