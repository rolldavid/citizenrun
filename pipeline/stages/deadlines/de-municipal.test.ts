import { describe, expect, it } from 'vitest';
import { rulesFor } from '@citizenrun/rules';
import { DE_CHARTER_FILING_RULES } from '@citizenrun/rules/states/de/charter-filing';
import type { BElection } from '@citizenrun/shared';
import { VERIFIED_DE_SOLICITATION_NOTICES_2027 } from '../../sources/de-municipal-notices.ts';
import { readLocalCycles } from '../expand/local-cycles.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { deadlinesState } from './deadlines-state.ts';

const NOW = new Date('2026-12-27T12:00:00.000Z');
const TODAY = '2026-12-27';

function deTownRef(input: {
  readonly slug: string;
  readonly unitKey: string;
  readonly officeTypeId?: string;
  readonly scheduled?: boolean;
}): OfficeRefRow {
  return {
    slug: input.slug,
    identity: `${input.unitKey}|${input.scheduled ? 'dover-council-at-large' : 'placeholder'}|tiger:place:1000000`,
    origin: 's04-expand',
    template_key: input.scheduled ? 'dover-council-at-large' : null,
    office_type_id: input.officeTypeId ?? 'city-council',
    jurisdiction_key: input.unitKey,
    jurisdiction_kind: 'city',
    district_key: 'tiger:place:1000000',
    county_geoid: '10001',
    party: null,
    party_selection: null,
    partisan: false,
    schedule: input.scheduled ? 'de_muni_charter' : null,
    track_set: input.scheduled ? 'de_muni_charter' : null,
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: 5,
    term_years: 2,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
  };
}

function deElection(slug: string, electionDate: string): BElection {
  return {
    source_key: `${slug}|${electionDate}|general|`,
    office_key: slug,
    election_date: electionDate,
    kind: 'general',
    party: null,
    turnout_class: 'standalone_local',
    deadline_conflict: null,
    elects_outright: true,
    field_meta: {},
  };
}

describe('Delaware municipal deadlines in Stage 5', () => {
  it('produces charter and solicitation notice tracks for Camden, Frederica, Frankford, Ellendale, Dover, Ocean View, Slaughter Beach, Little Creek, and Bethel', () => {
    const deRules = rulesFor('DE');
    expect(deRules).not.toBeNull();

    const refs: OfficeRefRow[] = [
      deTownRef({ slug: 'de-camden-town', unitKey: 'census:124144' }),
      deTownRef({ slug: 'de-frederica-town', unitKey: 'census:161522' }),
      deTownRef({ slug: 'de-frankford-town', unitKey: 'census:101819' }),
      deTownRef({ slug: 'de-ellendale-town', unitKey: 'census:124151' }),
      deTownRef({
        slug: 'de-city-council-member-at-large-dover-city',
        unitKey: 'census:207645',
        scheduled: true,
      }),
      deTownRef({ slug: 'de-ocean-view-town', unitKey: 'census:212958' }),
      deTownRef({ slug: 'de-slaughter-beach-town', unitKey: 'census:184693' }),
      deTownRef({ slug: 'de-little-creek-town', unitKey: 'census:189794' }),
      deTownRef({ slug: 'de-bethel-town', unitKey: 'census:124150' }),
    ];

    const elections: BElection[] = [
      deElection('de-camden-town', '2027-02-27'),
      deElection('de-frederica-town', '2027-03-06'),
      deElection('de-frankford-town', '2027-02-06'),
      deElection('de-ellendale-town', '2027-01-02'),
      deElection('de-city-council-member-at-large-dover-city', '2027-04-20'),
      deElection('de-ocean-view-town', '2027-04-10'),
      deElection('de-slaughter-beach-town', '2027-07-03'),
      deElection('de-little-creek-town', '2027-03-06'),
      deElection('de-bethel-town', '2027-02-20'),
    ];

    const out = deadlinesState({
      state: 'DE',
      today: TODAY,
      now: NOW,
      elections,
      refs,
      placeholders: new Set(refs.filter((r) => r.schedule === null).map((r) => r.slug)),
      rules: deRules,
      newestRetrievedOn: '2026-12-27',
      deSolicitationNotices: VERIFIED_DE_SOLICITATION_NOTICES_2027,
    });

    expect(out.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
    expect(out.tracks).toHaveLength(9);

    const byOffice = new Map(out.tracks.map((t) => [t.election_key.split('|')[0] ?? '', t]));

    // Camden & Frederica: close 2027-01-29 (last Friday of January), open 2026-12-07.
    expect(byOffice.get('de-camden-town')).toMatchObject({
      opens_on: '2026-12-07',
      closes_on: '2027-01-29',
      closes_time: null,
      where_to_file: 'Town Hall',
    });
    expect(byOffice.get('de-frederica-town')).toMatchObject({
      opens_on: '2026-12-07',
      closes_on: '2027-01-29',
      closes_time: null,
      where_to_file: 'Secretary of the Town Council, at Town Hall',
    });

    // Frankford: posted solicitation notice closes 2027-01-15 at 16:30.
    expect(byOffice.get('de-frankford-town')).toMatchObject({
      closes_on: '2027-01-15',
      closes_time: '16:30',
      rule_citation: '15 Del. C. § 7555(a)',
    });

    // Ellendale: posted solicitation notice (2026-12-10 14:00) beats charter (2026-12-23).
    expect(byOffice.get('de-ellendale-town')).toMatchObject({
      closes_on: '2026-12-10',
      closes_time: '14:00',
      signatures: 0,
      rule_citation: '15 Del. C. § 7555(a)',
    });

    // Dover: modeled non-placeholder office gets both track and headline facts.
    expect(byOffice.get('de-city-council-member-at-large-dover-city')).toMatchObject({
      opens_on: '2027-01-04',
      closes_on: '2027-01-29',
      closes_time: '16:30',
      signatures: 10,
      where_to_file: 'City Clerk',
    });
    expect(
      out.facts
        .filter((f) => f.key === 'de-city-council-member-at-large-dover-city')
        .map((f) => [f.field, f.value]),
    ).toEqual([
      ['signatures_required', 10],
      ['where_to_file', 'City Clerk'],
    ]);

    // Ocean View: $50.00 charter filing fee (5000 cents).
    expect(byOffice.get('de-ocean-view-town')).toMatchObject({
      closes_on: '2027-02-24',
      fee_cents: 5000,
      where_to_file: 'Board of Elections',
    });

    // Slaughter Beach & Little Creek.
    expect(byOffice.get('de-slaughter-beach-town')).toMatchObject({
      closes_on: '2027-06-04',
      closes_time: '17:00',
    });
    expect(byOffice.get('de-little-creek-town')).toMatchObject({
      opens_on: '2027-02-15',
      closes_on: '2027-03-01',
      closes_time: '16:30',
    });

    // Bethel: no charter entry in DE_CHARTER_FILING_RULES, supplied by posted notice.
    expect(byOffice.get('de-bethel-town')).toMatchObject({
      closes_on: '2027-01-13',
      closes_time: '15:00',
      rule_citation: '15 Del. C. § 7555(a)',
    });
  });

  it('produces plausible filing tracks across all dated Delaware charter towns in data/local-cycles/de.yaml', async () => {
    const deRules = rulesFor('DE');
    expect(deRules).not.toBeNull();
    const localRows = await readLocalCycles('DE');
    const heldTownDates = new Map<string, string>();
    for (const row of localRows) {
      if (
        row.status === 'held' &&
        row.election_date !== undefined &&
        row.office_type_id === 'city-council' &&
        !heldTownDates.has(row.unit_key)
      ) {
        heldTownDates.set(row.unit_key, row.election_date);
      }
    }

    const refs: OfficeRefRow[] = [];
    const elections: BElection[] = [];
    for (const rule of DE_CHARTER_FILING_RULES) {
      const date = heldTownDates.get(rule.unitKey);
      if (date === undefined) continue;
      const slug = `de-${rule.slug}-town`;
      refs.push(deTownRef({ slug, unitKey: rule.unitKey }));
      elections.push(deElection(slug, date));
    }

    const out = deadlinesState({
      state: 'DE',
      today: TODAY,
      now: NOW,
      elections,
      refs,
      placeholders: new Set(refs.map((r) => r.slug)),
      rules: deRules,
      newestRetrievedOn: '2026-12-27',
      deSolicitationNotices: VERIFIED_DE_SOLICITATION_NOTICES_2027,
    });

    expect(out.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
    // 46 entries in DE_CHARTER_FILING_RULES minus 3 without a 2027 table date (Ardencroft, Delmar,
    // Kenton), minus 2 cancelled in 2027 (Magnolia, Greenwood), minus 2 notice-only charters with
    // no 2027 notice posted yet (Smyrna, Viola) = 39 held 2027 towns with closing dates (38 charter
    // formulas + Frankford's live Candidate Solicitation Notice).
    expect(out.tracks).toHaveLength(39);
    expect(out.counts.rule_implausible).toBe(0);
  });
});
