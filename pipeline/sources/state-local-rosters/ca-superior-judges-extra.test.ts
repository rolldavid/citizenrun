import { describe, expect, it } from 'vitest';
import {
  CA_BUTTE_JUDGES,
  CA_GLENN_JUDGES,
  CA_PLACER_JUDGES,
  CA_SANTACLARA_JUDGES,
  CA_SF_JUDGES,
  CA_TUOLUMNE_JUDGES,
  discoverCaButteOrderPdfUrl,
  discoverCaSfAssignmentsUrl,
  parseCaButteJudgesLines,
  parseCaGlennJudgesHtml,
  parseCaPlacerJudgesHtml,
  parseCaSantaClaraJudgesHtml,
  parseCaSfJudgesHtml,
  parseCaTuolumneJudgesHtml,
} from './ca-superior-judges-extra.ts';

describe('California six-county Superior Court judicial readers', () => {
  it('discovers the newest San Francisco judicial assignments URL from menu links and parses judges while dropping commissioners, vacant rows, and phones', () => {
    const homeHtml = `
      <nav>
        <a href="/general-information/judicial-assignments-2025">2025 Assignments</a>
        <a href="/general-information/judicial-assignments-2027">2027 Assignments</a>
        <a href="/general-information/judicial-assignments-2026">2026 Assignments</a>
      </nav>
    `;
    expect(discoverCaSfAssignmentsUrl(homeHtml)).toBe(
      'https://sf.courts.ca.gov/general-information/judicial-assignments-2027',
    );

    const tableHtml = `
      <table>
        <tr><th>DEPT</th><th>JUDICIAL OFFICER</th><th>DESIGNATION</th><th>COURTROOM PHONE NUMBER</th></tr>
        <tr><td>206</td><td>Hon. Jordan Avery</td><td>Presiding Judge</td><td>(555) 111-2222</td></tr>
        <tr><td>302</td><td>Judge Morgan Ellis</td><td>Civil</td><td>(555) 222-3333</td></tr>
        <tr><td>404</td><td>Commissioner Casey Mercer</td><td>Family Law</td><td>(555) 333-4444</td></tr>
        <tr><td>501</td><td>Vacant</td><td>Civil</td><td>(555) 444-5555</td></tr>
        <tr><td>502</td><td>Hon. Riley Brooks (Visiting)</td><td>Trial</td><td>(555) 555-6666</td></tr>
      </table>
    `;
    const parsed = parseCaSfJudgesHtml(tableHtml, {
      sourceUrl: 'https://sf.courts.ca.gov/general-information/judicial-assignments-2027',
      readOn: '2026-12-30',
    });
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.role, r.unit.kind])).toEqual([
      ['Jordan Avery', 'Department 206', 'Presiding Judge', null],
      ['Morgan Ellis', 'Department 302', null, null],
    ]);
    expect(parsed?.rows.every((r) => r.directory === CA_SF_JUDGES.key)).toBe(true);
    expect(
      parsed?.rows.every((r) => r.officeTitle === 'San Francisco County Superior Court Judge'),
    ).toBe(true);
    expect(parsed?.rows.every((r) => !r.quote.includes('555'))).toBe(true);
  });

  it('parses Santa Clara courthouse department pages and skips commissioners and vacant departments', () => {
    const html = `
      <main>
        <h3>List of Departments/Courtrooms and Judicial Officers</h3>
        <p><strong>Department 1: Honorable Taylor Quinn</strong></p>
        <p><strong>Department 2: Honorable Avery Parker</strong></p>
        <p><strong>Department 3: Commissioner Devon Reed</strong></p>
        <p><strong>Department 4: Vacant</strong></p>
      </main>
    `;
    const parsed = parseCaSantaClaraJudgesHtml(html, {
      sourceUrl: 'https://santaclara.courts.ca.gov/location/downtown-superior-court-dts',
      readOn: '2026-12-30',
    });
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.unit.name])).toEqual([
      ['Avery Parker', 'Department 2', 'Santa Clara County'],
      ['Taylor Quinn', 'Department 1', 'Santa Clara County'],
    ]);
    expect(parsed?.rows.every((r) => r.directory === CA_SANTACLARA_JUDGES.key)).toBe(true);
  });

  it('parses Placer County Judicial Directory table while skipping commissioners', () => {
    const html = `
      <table>
        <tr><th>Judicial Officers</th><th>Departments</th></tr>
        <tr><td>Honorable Quinn Harper, Presiding Judge</td><td>Department 1</td></tr>
        <tr><td>Honorable Skyler Walsh</td><td>Department 2</td></tr>
        <tr><td>Commissioner Cameron Frost</td><td>Department 3</td></tr>
      </table>
    `;
    const parsed = parseCaPlacerJudgesHtml(html, {
      sourceUrl: CA_PLACER_JUDGES.url,
      readOn: '2026-12-30',
    });
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.role])).toEqual([
      ['Quinn Harper', 'Department 1', 'Presiding Judge'],
      ['Skyler Walsh', 'Department 2', null],
    ]);
  });

  it('discovers the newest Butte County annual order PDF and parses judge lines while skipping commissioners', () => {
    const html = `
      <main>
        <a href="/system/files/general/bcsc-2026-ao-01-order-2026-court-assignments.pdf">2026 Order</a>
        <a href="/system/files/general/bcsc-2027-ao-01-order-2027-court-assignments.pdf">2027 Order</a>
      </main>
    `;
    expect(discoverCaButteOrderPdfUrl(html)).toBe(
      'https://www.butte.courts.ca.gov/system/files/general/bcsc-2027-ao-01-order-2027-court-assignments.pdf',
    );

    const lines = [
      'SUPERIOR COURT OF CALIFORNIA, COUNTY OF BUTTE',
      'Dept. 1 - Honorable Rowan Blake, Presiding Judge',
      'Department 2 - Judge Sage Monroe',
      'Department 3 - Commissioner Pat Referee',
      'Department 4 - Vacant',
    ];
    const parsed = parseCaButteJudgesLines(lines, {
      sourceUrl:
        'https://www.butte.courts.ca.gov/system/files/general/bcsc-2027-ao-01-order-2027-court-assignments.pdf',
      readOn: '2026-12-30',
    });
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.role])).toEqual([
      ['Rowan Blake', 'Department 1', 'Presiding Judge'],
      ['Sage Monroe', 'Department 2', null],
    ]);
    expect(parsed?.rows.every((r) => r.directory === CA_BUTTE_JUDGES.key)).toBe(true);
  });

  it('parses Tuolumne and Glenn Superior Court headings while excluding commissioners and former judges', () => {
    const tuolumneHtml = `
      <main>
        <h3>Honorable Jordan Avery, Presiding Judge</h3>
        <h3>Honorable Morgan Ellis, Assistant Presiding Judge</h3>
        <h3>Honorable Casey Mercer, Judge</h3>
        <h3>Honorable Riley Brooks, Judge</h3>
        <h3>Honorable Taylor Quinn, Commissioner</h3>
      </main>
    `;
    const tuolumne = parseCaTuolumneJudgesHtml(tuolumneHtml, {
      sourceUrl: CA_TUOLUMNE_JUDGES.url,
      readOn: '2026-12-30',
    });
    expect(tuolumne?.rows).toHaveLength(4);
    expect(tuolumne?.rows.some((r) => r.holder?.full === 'Taylor Quinn')).toBe(false);

    const glennHtml = `
      <main>
        <h3>Honorable Avery Parker</h3>
        <h3>Honorable Devon Reed</h3>
        <h3>Commissioner Quinn Harper</h3>
        <h2>Former Judges</h2>
        <h3>Honorable Skyler Walsh</h3>
      </main>
    `;
    const glenn = parseCaGlennJudgesHtml(glennHtml, {
      sourceUrl: CA_GLENN_JUDGES.url,
      readOn: '2026-12-30',
    });
    expect(glenn?.rows.map((r) => r.holder?.full)).toEqual(['Avery Parker', 'Devon Reed']);
    expect(glenn?.rows.every((r) => r.directory === CA_GLENN_JUDGES.key)).toBe(true);
  });

  it('places San Francisco (state-level), Santa Clara (county-level), and NY Supreme Court JD 5 rows via stateJudgeSeatsBatch2', async () => {
    const { BOfficeSchema } = await import('@citizenrun/shared');
    const { OfficeRefRowSchema } = await import('../../stages/shared/office-ref.ts');
    const { stateJudgeSeatsBatch2 } = await import('../../stages/local/state-judges-batch2.ts');

    const baseOffice = (overrides: Record<string, unknown>) =>
      BOfficeSchema.parse({
        source_key: 'ca-sf-superior',
        slug: 'ca-sf-superior',
        jurisdiction_key: 'state:CA',
        district_key: 'state:CA',
        office_type_id: 'trial-judge',
        title: 'San Francisco County Superior Court Judge',
        placeholder: false,
        seats: 52,
        body_size: 52,
        seats_up_next: null,
        vacant_seats_up_next: null,
        term_years: 6,
        term_limit_terms: null,
        partisan: false,
        party_selection: null,
        electorate: null,
        pay_annual_cents: null,
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_change_note: null,
        benefits: null,
        hours_per_week: null,
        full_time: null,
        meeting_times: null,
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility: null,
        field_meta: {},
        ...overrides,
      });

    const baseRef = (overrides: Record<string, unknown>) =>
      OfficeRefRowSchema.parse({
        slug: 'ca-sf-superior',
        identity: 'state:CA|superior-court-san-francisco|state:CA',
        origin: 's04-expand',
        template_key: 'superior-court-san-francisco',
        office_type_id: 'trial-judge',
        jurisdiction_key: 'state:CA',
        jurisdiction_kind: 'state',
        district_key: 'state:CA',
        county_geoid: null,
        party: null,
        party_selection: null,
        partisan: false,
        schedule: null,
        track_set: null,
        stagger: [],
        stagger_group: null,
        seats: 52,
        body_size: 52,
        term_years: 6,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: 52,
        population: 800000,
        ...overrides,
      });

    const sfOffice = baseOffice({});
    const sfRef = baseRef({});
    const nyOffice = baseOffice({
      source_key: 'ny-supreme-court-jd-5',
      slug: 'ny-supreme-court-jd-5',
      jurisdiction_key: 'state:NY',
      district_key: 'county_union:NY:jd-5',
      title: 'Justice of the Supreme Court, Fifth Judicial District',
      seats: 19,
      body_size: 19,
      term_years: 14,
      partisan: true,
    });
    const nyRef = baseRef({
      slug: 'ny-supreme-court-jd-5',
      identity: 'state:NY|supreme-court-jd-5|county_union:NY:jd-5',
      template_key: 'supreme-court-jd-5',
      jurisdiction_key: 'state:NY',
      district_key: 'county_union:NY:jd-5',
      seats: 19,
      body_size: 19,
      term_years: 14,
      template_seats: 19,
      partisan: true,
    });

    const caPlaced = stateJudgeSeatsBatch2({
      read: {
        source: 'directories',
        state: 'CA',
        read_on: '2026-12-30',
        read_at: '2026-12-30T10:00:00.000Z',
        payload: {
          outcomes: { 'ca-sf-judges': 'ok' },
          rows: [
            {
              directory: 'ca-sf-judges',
              unit_name: 'California',
              unit_kind: null,
              unit_county: null,
              office_title: 'San Francisco County Superior Court Judge',
              body_name: 'Superior Court of California, County of San Francisco',
              seat: 'Department 206',
              name: 'Jordan Avery',
              first: 'Jordan',
              middle: null,
              last: 'Avery',
              suffix: null,
              role: 'Presiding Judge',
              term_start: null,
              term_end: null,
              term_years: null,
              body_size: null,
              meeting_schedule: null,
              unit_site: null,
              body_page: null,
              source_url: 'https://sf.courts.ca.gov/general-information/judicial-assignments-2026',
              quote: 'San Francisco County Superior Court Judge (Department 206): Jordan Avery',
              read_on: '2026-12-30',
            },
          ],
          retained_checks: {},
        },
      },
      now: new Date('2026-12-30T12:00:00.000Z'),
      refs: [sfRef],
      records: new Map([[sfOffice.slug, sfOffice]]),
      units: [],
      blocked: new Set(),
    });
    expect(caPlaced.map((h) => [h.officeKey, h.name, h.seatLabel])).toEqual([
      ['ca-sf-superior', 'Jordan Avery', 'Department 206'],
    ]);

    const nyPlaced = stateJudgeSeatsBatch2({
      read: {
        source: 'directories',
        state: 'NY',
        read_on: '2026-12-30',
        read_at: '2026-12-30T10:00:00.000Z',
        payload: {
          outcomes: { 'ny-oneida-local-directory': 'ok' },
          rows: [
            {
              directory: 'ny-oneida-local-directory',
              unit_name: 'New York',
              unit_kind: null,
              unit_county: null,
              office_title: 'Justice of the Supreme Court, Fifth Judicial District',
              body_name: 'New York State Supreme Court',
              seat: null,
              name: 'Morgan Ellis',
              first: 'Morgan',
              middle: null,
              last: 'Ellis',
              suffix: null,
              role: null,
              roster_party: 'Republican',
              term_start: null,
              term_end: '2033-12-31',
              term_years: null,
              body_size: null,
              meeting_schedule: null,
              unit_site: null,
              body_page: null,
              source_url: 'https://oneidacountynyvotes.gov/example.pdf',
              quote:
                'Justice of the Supreme Court, Fifth Judicial District: Morgan Ellis (term ends 2033)',
              read_on: '2026-12-30',
            },
          ],
          retained_checks: {},
        },
      },
      now: new Date('2026-12-30T12:00:00.000Z'),
      refs: [nyRef],
      records: new Map([[nyOffice.slug, nyOffice]]),
      units: [],
      blocked: new Set(),
    });
    expect(nyPlaced.map((h) => [h.officeKey, h.name, h.termEnd])).toEqual([
      ['ny-supreme-court-jd-5', 'Morgan Ellis', '2033-12-31'],
    ]);
  });
});
