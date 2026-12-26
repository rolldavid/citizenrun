import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { stateJudgeSeatsBatch2 } from '../../stages/local/state-judges-batch2.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import {
  AZ_MARICOPA_JUSTICE_PRECINCTS,
  AZ_MARICOPA_JUSTICES,
  AZ_MARICOPA_JUSTICES_URL,
  isAzMaricopaJusticesTermRefreshDue,
  maricopaJusticeOfficeTitle,
  normalizeMaricopaPrecinct,
  parseAzMaricopaJusticesHtml,
} from './az-maricopa-justices.ts';

function cardHtml(
  judgeTitle: string,
  precinctLabel: string,
  phone = '555-010-2000',
  bioHref = '/about-us/our-judges/sample',
): string {
  return `
    <div class="jc-padding-wrap jc-card">
      <div class="jc-card-wrap">
        <div class="jc-card-body">
          <h3 class="jc-card-title h3 mt-0">${judgeTitle}</h3>
          <p class="jc-card-text">
            <span>${precinctLabel}</span>
          </p>
          <p class="jc-court-desk">Court Phone: ${phone}</p>
          <p class="jc-court-mobile">Court Phone<br /> ${phone}</p>
          <p><a class="jc-bio-link" href="${bioHref}">Learn More</a></p>
        </div>
      </div>
    </div>
  `;
}

describe('az-maricopa-justices', () => {
  it('parses all 26 precincts including North Valley Justice Court and drops court phone lines', () => {
    const html = AZ_MARICOPA_JUSTICE_PRECINCTS.map((precinct, idx) => {
      const label =
        precinct === 'North Valley' ? 'North Valley Justice Court' : `${precinct} Precinct`;
      const name =
        idx === 0
          ? 'Judge Jordan &quot;Jay&quot; Mercer'
          : `Judge Avery ${String.fromCharCode(65 + idx)}ldridge`;
      const phone = `555-010-${String(2000 + idx)}`;
      return cardHtml(name, label, phone);
    }).join('\n');

    const result = parseAzMaricopaJusticesHtml(html, {
      sourceUrl: AZ_MARICOPA_JUSTICES_URL,
      readOn: '2026-12-26',
    });
    expect(result).not.toBeNull();
    expect(result?.unread).toEqual([]);
    expect(result?.rows).toHaveLength(26);

    const aguaFria = result?.rows.find((r) => r.seat === 'Agua Fria Precinct');
    expect(aguaFria?.officeTitle).toBe('Justice of the Peace, Maricopa County, Agua Fria Precinct');
    expect(aguaFria?.holder?.full).toBe('Jordan "Jay" Mercer');
    expect(aguaFria?.holder?.nickname).toBe('Jay');

    const northValley = result?.rows.find((r) => r.seat === 'North Valley Precinct');
    expect(northValley?.officeTitle).toBe(
      'Justice of the Peace, Maricopa County, North Valley Precinct',
    );
    expect(northValley?.quote).toContain('North Valley Justice Court');

    // No court phone number may appear anywhere in emitted rows.
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(/555-010-\d{4}/u);
    expect(serialized).not.toMatch(/Court Phone/iu);
  });

  it('skips vacant, pro tem, and unrecognized precinct cards', () => {
    const html = [
      cardHtml('Judge Casey Morgan', 'East Mesa Precinct', '555-019-0001'),
      cardHtml('Vacant Seat', 'West Mesa Precinct', '555-019-0002'),
      cardHtml('Judge Pro Tem Taylor Reid', 'Kyrene Precinct', '555-019-0003'),
      cardHtml('Judge Robin Ellis', 'Unknown Valley Precinct', '555-019-0004'),
    ].join('\n');

    const result = parseAzMaricopaJusticesHtml(html, {
      sourceUrl: AZ_MARICOPA_JUSTICES_URL,
      readOn: '2026-12-26',
    });
    expect(result?.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['East Mesa Precinct', 'Casey Morgan'],
    ]);
    expect(result?.unread).toEqual([
      'West Mesa Precinct | unparseable_name',
      'Kyrene Precinct | unparseable_name',
      'unrecognized_precinct:Unknown Valley Precinct',
    ]);
  });

  it('normalizes precinct variants and returns null on empty HTML', () => {
    expect(normalizeMaricopaPrecinct('North Valley Justice Court')).toBe('North Valley');
    expect(normalizeMaricopaPrecinct('Arcadia-Biltmore Precinct')).toBe('Arcadia-Biltmore');
    expect(normalizeMaricopaPrecinct('McDowell Mountain Precinct')).toBe('McDowell Mountain');
    expect(normalizeMaricopaPrecinct('Not A Precinct')).toBeNull();
    expect(
      parseAzMaricopaJusticesHtml('<div>empty</div>', {
        sourceUrl: AZ_MARICOPA_JUSTICES_URL,
        readOn: '2026-12-26',
      }),
    ).toBeNull();
  });

  it('triggers a fresh read on 1 January of odd-numbered years when the stored read is older', () => {
    expect(isAzMaricopaJusticesTermRefreshDue('2026-12-26T12:00:00.000Z', '2026-12-31')).toBe(
      false,
    );
    expect(isAzMaricopaJusticesTermRefreshDue('2026-12-26T12:00:00.000Z', '2027-01-01')).toBe(true);
    expect(isAzMaricopaJusticesTermRefreshDue('2027-01-01T08:00:00.000Z', '2027-01-02')).toBe(
      false,
    );
    expect(isAzMaricopaJusticesTermRefreshDue('2027-12-20T08:00:00.000Z', '2028-01-01')).toBe(
      false,
    );
    expect(isAzMaricopaJusticesTermRefreshDue('2028-12-28T08:00:00.000Z', '2029-01-01')).toBe(true);
  });

  it('places sitting precinct justices onto exact non-placeholder offices via stateJudgeSeatsBatch2', () => {
    const title = maricopaJusticeOfficeTitle('North Valley');
    const slug = 'az-maricopa-county-justice-of-the-peace-north-valley-precinct';
    const unit: BJurisdiction = {
      source_key: 'census:160815',
      state: 'AZ',
      kind: 'county',
      name: 'Maricopa County',
      census_id: '160815',
      census_active: true,
      parent_key: 'state:AZ',
      population: 4_500_000,
      timezone: 'America/Phoenix',
      budget_cents: null,
      budget_year: null,
      website: 'https://www.maricopa.gov/',
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };
    const office: BOffice = {
      source_key: slug,
      slug,
      jurisdiction_key: unit.source_key,
      district_key: 'tiger:county:04013',
      office_type_id: 'justice-of-the-peace',
      title,
      placeholder: false,
      seats: 1,
      seats_up_next: null,
      vacant_seats_up_next: null,
      body_size: null,
      term_years: 4,
      term_limit_terms: null,
      partisan: true,
      party_selection: null,
      electorate: null,
      pay_annual_cents: null,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_change_note: null,
      pay_max_cents: null,
      pay_max_period: null,
      pay_max_annual_cents: null,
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
    };
    const ref: OfficeRefRow = {
      slug,
      identity: `${unit.source_key}:justice-of-the-peace-maricopa-north-valley:tiger:county:04013`,
      origin: 's04-expand',
      template_key: 'justice-of-the-peace-maricopa-north-valley',
      office_type_id: 'justice-of-the-peace',
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'county',
      district_key: 'tiger:county:04013',
      county_geoid: '04013',
      party: null,
      party_selection: null,
      partisan: true,
      schedule: 'az_court_justice',
      track_set: 'az_court_partisan',
      stagger: [],
      stagger_group: null,
      seats: 1,
      body_size: null,
      term_years: 4,
      pay_annual_cents: null,
      pay_range: null,
      template_seats: 1,
      population: 4_500_000,
    };

    const holdings = stateJudgeSeatsBatch2({
      read: {
        state: 'AZ',
        source: 'directories',
        read_on: '2027-01-02',
        read_at: '2027-01-02T10:00:00.000Z',
        payload: {
          outcomes: { [AZ_MARICOPA_JUSTICES.key]: 'ok' },
          attempted_at: { [AZ_MARICOPA_JUSTICES.key]: '2027-01-02T10:00:00.000Z' },
          rows: [
            {
              directory: AZ_MARICOPA_JUSTICES.key,
              unit_name: 'Maricopa County',
              unit_kind: 'county',
              office_title: title,
              body_name: null,
              seat: 'North Valley Precinct',
              name: 'Morgan Vance',
              first: 'Morgan',
              middle: null,
              last: 'Vance',
              suffix: null,
              role: null,
              term_start: null,
              term_end: null,
              term_years: null,
              body_size: null,
              meeting_schedule: null,
              unit_site: null,
              body_page: null,
              source_url: AZ_MARICOPA_JUSTICES_URL,
              quote: `${title} | Judge Morgan Vance (North Valley Justice Court)`,
              read_on: '2027-01-02',
            },
          ],
        },
      },
      now: new Date('2027-01-02T12:00:00.000Z'),
      refs: [ref],
      records: new Map([[slug, office]]),
      units: [unit],
      blocked: new Set(),
    });

    expect(holdings).toHaveLength(1);
    expect(holdings[0]).toMatchObject({
      directory: AZ_MARICOPA_JUSTICES.key,
      officeKey: slug,
      name: 'Morgan Vance',
    });
  });
});
