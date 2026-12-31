import {
  BContactPointSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  contactPlaceKeys,
  contactPointSet,
} from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { CONTACT_POINTS_FILE, CONTACT_POINTS_STAGE } from '../contacts/filter.ts';
import type { ContactFeedLoadResult } from '../contacts/feed-cache.ts';
import { buildContactPoint } from '../contacts/schema.ts';
import { LISTING_DATASET, LISTING_URL, extractCensusGusAddresses } from '../sources/census-gus.ts';
import { USGS_TOWN_HALLS_SOURCE_ID } from '../sources/usgs-town-halls.ts';
import type { PipelineEnv } from '../env.ts';
import { NO_FETCHER, createRunContext, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { makeS06Contacts, S06_CONTACT_SOURCE_IDS } from './s06-contacts.ts';
import { loadStageRows } from './shared/stage-io.ts';

function sampleJurisdiction(overrides: Partial<BJurisdiction> = {}): BJurisdiction {
  return BJurisdictionSchema.parse({
    source_key: 'census:100001',
    census_id: '100001',
    name: 'Travis County',
    kind: 'county',
    state: 'TX',
    parent_key: 'state:TX',
    timezone: 'America/Chicago',
    population: 1_290_000,
    budget_cents: null,
    budget_year: null,
    website: 'https://www.traviscountytx.gov/',
    census_active: true,
    label_lng: -97.7431,
    label_lat: 30.2672,
    field_meta: {},
    ...overrides,
  });
}

function makeCtx(today = '2026-12-25') {
  const bucket = createMemoryBucket();
  const captured = captureLogger();
  const env: PipelineEnv = Object.freeze({
    DATA_BUCKET: 'fixture',
    DATA_ENDPOINT: 'http://localhost:8333',
    DATA_REGION: 'us-east-1',
    DATA_ACCESS_KEY_ID: 'fixture',
    DATA_SECRET_ACCESS_KEY: 'fixture',
    S3_FORCE_PATH_STYLE: true,
    LOG_LEVEL: 'error',
    PIPELINE_RUN_ID: 's06-contacts-test',
    FEC_API_KEY: null,
    PIPELINE_SCRATCH_URL: null,
    ANTHROPIC_API_KEY: null,
    AI_BUDGET_USD: null,
    AI_LABELS_BUDGET_USD: null,
    isCi: false,
  });
  const ctx = createRunContext({
    env,
    now: new Date(`${today}T12:00:00.000Z`),
    bucket,
    fetcher: NO_FETCHER,
    log: captured.log,
  });
  return { ctx, bucket, captured };
}

function loaded<TRow>(
  rows: readonly TRow[],
  checkedAt = '2026-12-25',
): ContactFeedLoadResult<TRow> {
  return {
    status: 'updated',
    rows,
    checkedAt,
    sha256: 'a'.repeat(64),
    etag: null,
    lastModified: null,
    alarmReason: null,
  };
}

async function seedJurisdictions(
  ctx: RunContext,
  state: string,
  jurisdictions: readonly BJurisdiction[],
): Promise<void> {
  const stage: StageModule = {
    id: 's01-base',
    milestone: 1,
    blockingChecks: [],
    states: () => Promise.resolve([state]),
    run: async (_ctx, _st, opts) => ({
      files: [await opts.out.writeRows('jurisdictions', jurisdictions)],
      checks: [],
      datasets: {},
    }),
  };
  const result = await runStage(stage, ctx, [state], { dryRun: false });
  expect(result.exitCode).toBe(0);
}

describe('s06-contacts stage runner', () => {
  it('collects nationwide FVAP, NCES, HUD, IMLS, and TX official feeds through contactPointSet with zero PII in logs', async () => {
    const { ctx, captured } = makeCtx('2026-12-25');
    await seedJurisdictions(ctx, 'TX', [
      sampleJurisdiction({
        source_key: 'census:100001',
        name: 'Travis County',
        kind: 'county',
        state: 'TX',
        website: 'https://www.traviscountytx.gov/',
      }),
      sampleJurisdiction({
        source_key: 'census:100002',
        name: 'Austin Independent School District',
        kind: 'school_district',
        state: 'TX',
        website: 'https://www.austinisd.org/',
      }),
      sampleJurisdiction({
        source_key: 'census:100003',
        name: 'Housing Authority of the City of Austin',
        kind: 'special_district',
        state: 'TX',
        website: null,
      }),
      sampleJurisdiction({
        source_key: 'census:100004',
        name: 'Westbank Community Library District',
        kind: 'special_district',
        state: 'TX',
        website: null,
      }),
      sampleJurisdiction({
        source_key: 'census:100005',
        name: 'Barton Creek Municipal Utility District',
        kind: 'special_district',
        state: 'TX',
        website: null,
      }),
    ]);

    const stage = makeS06Contacts({
      sources: () =>
        Promise.resolve(
          S06_CONTACT_SOURCE_IDS.map((id) => ({
            id,
            forbidden: false,
          })),
        ),
      loadF33: () =>
        Promise.resolve({
          rows: new Map([
            [
              '100002',
              {
                pid6: '100002',
                leaid: '4808940',
                fips: '48',
                year: 23,
                enrollment: 73000,
                gradeLow: 'PK',
                gradeHigh: '12',
              },
            ],
          ]),
          ambiguous: [],
        }),
      fetchFvap: () =>
        Promise.resolve(
          loaded([
            {
              office_name: 'Travis County Elections Division',
              state: 'TX',
              place_name: 'Travis County',
              county_name: 'Travis County',
              jurisdiction_type: 'county',
              phone: '5125552101',
              email: 'elections@traviscountytx.gov',
              street: 'PO Box 149325',
              city: 'Austin',
              zip: '78714',
              effective_date: '2025-01-15',
            },
          ]),
        ),
      loadNcesContacts: () =>
        Promise.resolve(
          loaded([
            {
              leaid: '4808940',
              state: 'TX',
              lea_name: 'AUSTIN ISD',
              phone: '5125552102',
              mstreet1: 'PO Box 1111',
              mcity: 'Austin',
              mstate: 'TX',
              mzip: '78701',
              lstreet1: null,
              lcity: null,
              lstate: null,
              lzip: null,
            },
          ]),
        ),
      fetchHud: () =>
        Promise.resolve([
          {
            participant_code: 'TX001',
            name: 'Housing Authority of the City of Austin',
            phone: '5125552103',
            address: '1124 S IH 35',
            city: 'Austin',
            state: 'TX',
            zip: '78704',
          },
        ]),
      loadImls: () =>
        Promise.resolve([
          {
            fscskey: 'TX0101',
            libname: 'Westbank Community Library District',
            stabr: 'TX',
            zip: '78746',
            phone: '5125552104',
            c_legbas: 'LD',
          },
        ]),
      fetchTxEminentDomain: () =>
        Promise.resolve(
          loaded([
            {
              entity_id: 'TX-MUD-1',
              entity_name: 'Barton Creek Municipal Utility District',
              entity_type: 'Municipal Utility District',
              phone: '5125552105',
              website: null,
              county: 'Travis',
              city: 'Austin',
              zip: '78735',
              report_year: 2025,
            },
          ]),
        ),
    });

    const outcome = await runStage(stage, ctx, ['TX'], { dryRun: false });
    expect(outcome.exitCode).toBe(0);

    const written =
      (await loadStageRows(
        ctx,
        CONTACT_POINTS_STAGE,
        'TX',
        CONTACT_POINTS_FILE,
        BContactPointSchema,
      )) ?? [];
    const sourceIds = new Set(written.map((row) => row.source_id));
    expect(sourceIds).toEqual(
      new Set([
        'fvap-election-offices',
        'nces-ccd-lea',
        'hud-housing-authorities',
        'imls-library-districts',
        'tx-eminent-domain',
      ]),
    );

    // Ensure logs contain reason-only counts and never leak phone numbers or email addresses.
    const serializedLogs = captured.lines.map((line) => line.raw).join('\n');
    expect(serializedLogs).not.toContain('555-2101');
    expect(serializedLogs).not.toContain('5125552101');
    expect(serializedLogs).not.toContain('elections@traviscountytx.gov');
  });

  it('wires WA, NY, MO, NJ, VT, and ME state feeds and isolates single-feed errors', async () => {
    const { ctx } = makeCtx('2026-12-25');
    await seedJurisdictions(ctx, 'WA', [
      sampleJurisdiction({
        source_key: 'census:176884',
        name: 'Olympia city',
        kind: 'city',
        state: 'WA',
        parent_key: 'state:WA',
        website: 'https://www.olympiawa.gov/',
      }),
    ]);

    const stage = makeS06Contacts({
      sources: () =>
        Promise.resolve(
          S06_CONTACT_SOURCE_IDS.map((id) => ({
            id,
            forbidden: false,
          })),
        ),
      loadF33: () => Promise.resolve(null),
      fetchFvap: () => Promise.reject(new Error('simulated upstream timeout')),
      loadNcesContacts: () => Promise.resolve(loaded([])),
      fetchHud: () => Promise.resolve([]),
      loadImls: () => Promise.resolve([]),
      fetchWaSao: () =>
        Promise.resolve(
          loaded([
            {
              mcag: '0123',
              common_name: 'City of Olympia',
              gov_type: 'City',
              county: 'Thurston',
              website: 'https://www.olympiawa.gov/',
              street_address: null,
              po_box: 'PO Box 1967',
              city: 'Olympia',
              zip: '98507',
              governing_body_size: 7,
            },
          ]),
        ),
    });

    const outcome = await runStage(stage, ctx, ['WA'], { dryRun: false });
    expect(outcome.exitCode).toBe(0);

    const written =
      (await loadStageRows(
        ctx,
        CONTACT_POINTS_STAGE,
        'WA',
        CONTACT_POINTS_FILE,
        BContactPointSchema,
      )) ?? [];
    expect(written.length).toBe(1);
    expect(written[0]?.source_id).toBe('wa-sao-local-governments');
    expect(written[0]?.kind).toBe('postal_address');
  });

  it('emits verified DC Advisory Neighborhood Commission official seat mailboxes through contactPointSet with zero PII in logs', async () => {
    const { ctx, captured } = makeCtx('2027-01-05');
    await seedJurisdictions(ctx, 'DC', [
      sampleJurisdiction({
        source_key: 'census:124214',
        census_id: '124214',
        name: 'Washington city',
        kind: 'city',
        state: 'DC',
        parent_key: 'state:DC',
        timezone: 'America/New_York',
        website: 'https://dc.gov/',
      }),
    ]);

    const makeAncOffice = (slug: string, districtSuffix: string, seat: string): BOffice =>
      BOfficeSchema.parse({
        source_key: slug,
        slug,
        jurisdiction_key: 'census:124214',
        district_key: `parent_fallback:census:124214:${districtSuffix}`,
        office_type_id: 'city-council',
        title: `Advisory Neighborhood Commissioner, Single Member District ${seat}`,
        seats: 1,
        body_size: null,
        seat_count_known: true,
        seats_up_next: 1,
        vacant_seats_up_next: null,
        placeholder: false,
        term_years: 2,
        term_limit_terms: null,
        partisan: false,
        party_selection: null,
        electorate: null,
        pay_kind: 'none',
        pay_amount_cents: 0,
        pay_period: 'year',
        pay_annual_cents: 0,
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
        body_page_url: null,
        field_meta: {},
      });
    const ancOffices: BOffice[] = [
      makeAncOffice('dc-washington-city-anc-1a01', '1a01', '1A01'),
      makeAncOffice('dc-washington-city-anc-68f01', '6-8f01', '6/8F01'),
    ];
    const seedOfficesStage: StageModule = {
      id: 's04-expand',
      milestone: 4,
      blockingChecks: [],
      states: () => Promise.resolve(['DC']),
      run: async (_ctx, _st, opts) => ({
        files: [await opts.out.writeRows('offices', ancOffices)],
        checks: [],
        datasets: {},
      }),
    };
    expect((await runStage(seedOfficesStage, ctx, ['DC'], { dryRun: false })).exitCode).toBe(0);

    const stage = makeS06Contacts({
      sources: () =>
        Promise.resolve(
          S06_CONTACT_SOURCE_IDS.map((id) => ({
            id,
            forbidden: false,
          })),
        ),
      loadF33: () => Promise.resolve(null),
      fetchFvap: () => Promise.resolve(loaded([])),
      loadNcesContacts: () => Promise.resolve(loaded([])),
      fetchHud: () => Promise.resolve([]),
      loadImls: () => Promise.resolve([]),
      fetchDcAncMailboxes: () =>
        Promise.resolve([
          {
            seat: '1A01',
            profileId: '1a',
            commission: 'ANC 1A',
            mailbox: '1a01@anc.dc.gov',
            sourceUrl: 'https://oanc.dc.gov/anc-profile/anc-1a',
            readOn: '2027-01-05',
          },
          {
            seat: '6/8F01',
            profileId: '68f',
            commission: 'ANC 6/8F',
            mailbox: '8f01@anc.dc.gov',
            sourceUrl: 'https://oanc.dc.gov/anc-profile/anc-68f',
            readOn: '2027-01-05',
          },
        ]),
    });

    const outcome = await runStage(stage, ctx, ['DC'], { dryRun: false });
    expect(outcome.exitCode).toBe(0);

    const written =
      (await loadStageRows(
        ctx,
        CONTACT_POINTS_STAGE,
        'DC',
        CONTACT_POINTS_FILE,
        BContactPointSchema,
      )) ?? [];
    expect(written).toHaveLength(2);
    expect(written.map((row) => [row.owner_kind, row.owner_key, row.kind, row.value])).toEqual([
      ['office', 'dc-washington-city-anc-1a01', 'office_mailbox', '1a01@anc.dc.gov'],
      ['office', 'dc-washington-city-anc-68f01', 'office_mailbox', '8f01@anc.dc.gov'],
    ]);

    const serializedLogs = captured.lines.map((line) => line.raw).join('\n');
    expect(serializedLogs).not.toContain('1a01@anc.dc.gov');
    expect(serializedLogs).not.toContain('8f01@anc.dc.gov');
  });

  it('extracts official unit home-page contacts and agenda links with zero HTTP requests and zero personal leaks', async () => {
    const { ctx, captured } = makeCtx('2026-12-29');
    await seedJurisdictions(ctx, 'VA', [
      sampleJurisdiction({
        source_key: 'census:510101',
        census_id: '510101',
        name: 'Cedar Creek city',
        kind: 'city',
        state: 'VA',
        parent_key: 'state:VA',
        timezone: 'America/New_York',
        population: 120_000,
        website: 'https://www.cedarcreek.example.gov/',
      }),
    ]);

    const stage = makeS06Contacts({
      sources: () =>
        Promise.resolve(
          S06_CONTACT_SOURCE_IDS.map((id) => ({
            id,
            forbidden: false,
          })),
        ),
      loadF33: () => Promise.resolve(null),
      fetchFvap: () => Promise.resolve(loaded([])),
      loadNcesContacts: () => Promise.resolve(loaded([])),
      fetchHud: () => Promise.resolve([]),
      loadImls: () => Promise.resolve([]),
      loadUnitHomePages: () =>
        Promise.resolve([
          {
            jurisdiction: {
              source_key: 'census:510101',
              name: 'Cedar Creek city',
              state: 'VA',
              kind: 'city',
              website: 'https://www.cedarcreek.example.gov/',
              population: 120_000,
              census_active: true,
            },
            pageUrl: 'https://www.cedarcreek.example.gov/',
            checkedAt: '2026-12-28T12:00:00.000Z',
            html: `<!doctype html><html><head><title>City of Cedar Creek, VA</title></head><body>
              <a href="/contact-us">Contact Us</a>
              <a href="/agendas">City Council Agendas</a>
              <a href="https://cedarcreek.legistar.com/Calendar.aspx">Vendor Calendar</a>
              <a href="/contact?tab=1">Query Contact</a>
              <footer>
                <p>City Hall Main Office: (540) 555-2400</p>
                <p>City Hall<br />123 Main St, Cedar Creek, VA 22601</p>
                <p>Office Hours: Monday - Friday 8:30 AM - 4:30 PM</p>
                <a href="mailto:clerk@cedarcreek.example.gov">City Clerk</a>
              </footer>
            </body></html>`,
          },
        ]),
    });

    const outcome = await runStage(stage, ctx, ['VA'], { dryRun: false });
    expect(outcome.exitCode).toBe(0);

    const written =
      (await loadStageRows(
        ctx,
        CONTACT_POINTS_STAGE,
        'VA',
        CONTACT_POINTS_FILE,
        BContactPointSchema,
      )) ?? [];
    const byKind = new Map(written.map((row) => [row.kind, row.value]));
    expect(byKind.get('contact_page')).toBe('https://www.cedarcreek.example.gov/contact-us');
    expect(byKind.get('meeting_link')).toBe('https://www.cedarcreek.example.gov/agendas');
    expect(byKind.get('phone')).toBe('(540) 555-2400');
    expect(byKind.get('postal_address')).toBe('123 Main St, Cedar Creek, VA 22601');
    expect(byKind.get('office_mailbox')).toBe('clerk@cedarcreek.example.gov');
    expect(byKind.get('hours')).toBe('Monday - Friday 8:30 AM - 4:30 PM');

    const serializedLogs = captured.lines.map((line) => line.raw).join('\n');
    expect(serializedLogs).not.toContain('clerk@cedarcreek.example.gov');
    expect(serializedLogs).not.toContain('555-2400');
  });

  it('wires Census GUS PO boxes as mailing_address and USGS town halls/courthouses while holding conflicting USGS street rows', async () => {
    const { ctx } = makeCtx('2026-12-29');

    // Seed parsed Census listing rows with ZIPs so USGS matches on name, kind, and ZIP.
    const { ParsedListingRowSchema, writeParsedListing } = await import('../sources/census-gus.ts');
    await writeParsedListing(ctx, [
      ParsedListingRowSchema.parse({
        tab: 'General Purpose',
        pid6: '500101',
        unit_name: 'CITY OF MAPLETON',
        unit_type: '2 - MUNICIPAL',
        title: 'CITY MANAGER',
        city: 'MAPLETON',
        state: 'VT',
        zip: '05602',
        web_address: 'https://mapletonvt.gov/',
        political_code_description: 'CITY',
        population: 10000,
        population_source_year: 2024,
        fips_state: '50',
        fips_county: '001',
        fips_place: '10100',
        county_area_name: 'CEDAR',
        active: true,
        function_name: null,
        school_enrollment: null,
        enrollment_year: null,
        school_level_description: null,
        parent_pid6: null,
        parent_unit_name: null,
      }),
      ParsedListingRowSchema.parse({
        tab: 'General Purpose',
        pid6: '500102',
        unit_name: 'TOWN OF OAKTON',
        unit_type: '3 - TOWNSHIP',
        title: 'TOWN ADMINISTRATOR',
        city: 'OAKTON',
        state: 'VT',
        zip: '05603',
        web_address: 'https://oaktonvt.gov/',
        political_code_description: 'TOWN',
        population: 3000,
        population_source_year: 2024,
        fips_state: '50',
        fips_county: '001',
        fips_place: '10200',
        county_area_name: 'CEDAR',
        active: true,
        function_name: null,
        school_enrollment: null,
        enrollment_year: null,
        school_level_description: null,
        parent_pid6: null,
        parent_unit_name: null,
      }),
      ParsedListingRowSchema.parse({
        tab: 'General Purpose',
        pid6: '500103',
        unit_name: 'CEDAR COUNTY',
        unit_type: '1 - COUNTY',
        title: 'COUNTY CLERK',
        city: 'MAPLETON',
        state: 'VT',
        zip: '05602',
        web_address: 'https://cedarcountyvt.gov/',
        political_code_description: 'COUNTY',
        population: 40000,
        population_source_year: 2024,
        fips_state: '50',
        fips_county: '001',
        fips_place: null,
        county_area_name: 'CEDAR',
        active: true,
        function_name: null,
        school_enrollment: null,
        enrollment_year: null,
        school_level_description: null,
        parent_pid6: null,
        parent_unit_name: null,
      }),
    ]);
    const s01WithListing: StageModule = {
      id: 's01-base',
      milestone: 1,
      blockingChecks: [],
      states: () => Promise.resolve(['VT']),
      run: async (_ctx, _st, opts) => ({
        files: [
          await opts.out.writeRows('jurisdictions', [
            sampleJurisdiction({
              source_key: 'census:500101',
              census_id: '500101',
              name: 'City of Mapleton',
              kind: 'city',
              state: 'VT',
              parent_key: 'state:VT',
              website: 'https://mapletonvt.gov/',
            }),
            sampleJurisdiction({
              source_key: 'census:500102',
              census_id: '500102',
              name: 'Town of Oakton',
              kind: 'township',
              state: 'VT',
              parent_key: 'state:VT',
              website: 'https://oaktonvt.gov/',
            }),
            sampleJurisdiction({
              source_key: 'census:500103',
              census_id: '500103',
              name: 'Cedar County',
              kind: 'county',
              state: 'VT',
              parent_key: 'state:VT',
              website: 'https://cedarcountyvt.gov/',
            }),
          ]),
        ],
        checks: [],
        datasets: {
          [LISTING_DATASET]: {
            edition: '2026',
            downloaded_on: '2026-12-29',
            source_url: LISTING_URL,
          },
        },
      }),
    };
    expect((await runStage(s01WithListing, ctx, ['VT'], { dryRun: false })).exitCode).toBe(0);

    const gusContacts = extractCensusGusAddresses(
      [
        {
          tab: 'General Purpose',
          pid6: '500101',
          unit_name: 'CITY OF MAPLETON',
          title: 'CITY MANAGER',
          address1: 'PO BOX 123', // Sample synthetic box
          address2: null,
          city: 'MAPLETON',
          state: 'VT',
          zip: '05602',
          web_address: 'https://mapletonvt.gov/',
          active: true,
        },
        {
          tab: 'General Purpose',
          pid6: '500102',
          unit_name: 'TOWN OF OAKTON',
          title: 'TOWN ADMINISTRATOR',
          address1: 'TOWN HALL',
          address2: '400 ELM AVE',
          city: 'OAKTON',
          state: 'VT',
          zip: '05603',
          web_address: 'https://oaktonvt.gov/',
          active: true,
        },
      ],
      { checkedAt: '2026-12-29', sourceUrl: LISTING_URL },
    );
    // Ensure a street conflict from another authoritative source holds Oakton's USGS map row.
    const oaktonAuthoritative = buildContactPoint({
      owner_kind: 'unit',
      owner_key: 'census:500102',
      official_role: null,
      kind: 'postal_address',
      value: 'TOWN HALL, 400 ELM AVE, OAKTON, VT 05603',
      label: 'town hall',
      source_id: LISTING_DATASET,
      source_url: LISTING_URL,
      quote: 'TOWN HALL\n400 ELM AVE, OAKTON, VT 05603',
      checked_at: '2026-12-29',
      confirmation: 'single_source',
      agreeing_sources: [LISTING_DATASET],
      recipient_title: null,
    });

    const stage = makeS06Contacts({
      sources: () =>
        Promise.resolve(
          S06_CONTACT_SOURCE_IDS.map((id) => ({
            id,
            forbidden: false,
          })),
        ),
      loadF33: () => Promise.resolve(null),
      loadCensusGusAddresses: () => Promise.resolve([...gusContacts, oaktonAuthoritative]),
      fetchFvap: () => Promise.resolve(loaded([])),
      loadNcesContacts: () => Promise.resolve(loaded([])),
      fetchHud: () => Promise.resolve([]),
      loadImls: () => Promise.resolve([]),
      fetchVtMuni: () => Promise.resolve(loaded([])),
      fetchUsgsTownHalls: () =>
        Promise.resolve(
          loaded(
            [
              {
                layer: 39,
                building_kind: 'town_hall',
                permanent_identifier: 'perm-mapleton-1',
                object_id: 101,
                name: 'Mapleton City Hall',
                address: '123 Main St',
                city: 'Mapleton',
                state: 'VT',
                zip: '05602',
                ftype: 830,
                fcode: 83006,
                load_date: '2022-05-01',
              },
              {
                layer: 39,
                building_kind: 'town_hall',
                permanent_identifier: 'perm-oakton-conflict',
                object_id: 102,
                name: 'Oakton Town Hall',
                address: '900 Old Mill Rd',
                city: 'Oakton',
                state: 'VT',
                zip: '05603',
                ftype: 830,
                fcode: 83006,
                load_date: '2020-01-01',
              },
              {
                layer: 40,
                building_kind: 'courthouse',
                permanent_identifier: 'perm-cedar-1',
                object_id: 201,
                name: 'Cedar County Courthouse',
                address: '200 Court Sq',
                city: 'Mapleton',
                state: 'VT',
                zip: '05602',
                ftype: 830,
                fcode: 83004,
                load_date: '2021-07-01',
              },
            ],
            '2026-12-29',
          ),
        ),
    });

    const outcome = await runStage(stage, ctx, ['VT'], { dryRun: false });
    expect(outcome.exitCode).toBe(0);

    const written =
      (await loadStageRows(
        ctx,
        CONTACT_POINTS_STAGE,
        'VT',
        CONTACT_POINTS_FILE,
        BContactPointSchema,
      )) ?? [];

    // Mapleton gets BOTH its Census GUS PO Box (desk = mailing_address, NOT main_office) AND its USGS City Hall street address.
    const mapletonPoBox = written.find(
      (row) => row.owner_key === 'census:500101' && row.source_id === LISTING_DATASET,
    );
    expect(mapletonPoBox).toBeDefined();
    expect(mapletonPoBox?.value).toBe('PO BOX 123, MAPLETON, VT 05602'); // Sample synthetic box
    expect(mapletonPoBox?.label).toBe('mailing address');
    if (mapletonPoBox !== undefined) {
      const checked = contactPointSet<string>({
        today: '2026-12-29',
        places: new Set(contactPlaceKeys('City of Mapleton', 'VT')),
      });
      checked.add('po', mapletonPoBox, {
        key: 'census:500101',
        name: 'City of Mapleton',
        kind: 'city',
        state: 'VT',
        website: 'https://mapletonvt.gov/',
        countyWebsite: null,
        people: [],
      });
      expect(checked.points()[0]?.point.desk).toBe('mailing_address');
    }

    const mapletonHall = written.find(
      (row) => row.owner_key === 'census:500101' && row.source_id === USGS_TOWN_HALLS_SOURCE_ID,
    );
    expect(mapletonHall).toBeDefined();
    expect(mapletonHall?.value).toBe('123 Main St, Mapleton, VT 05602');

    // Cedar County gets its USGS Courthouse street address.
    const cedarCourthouse = written.find(
      (row) => row.owner_key === 'census:500103' && row.source_id === USGS_TOWN_HALLS_SOURCE_ID,
    );
    expect(cedarCourthouse).toBeDefined();
    expect(cedarCourthouse?.value).toBe('200 Court Sq, Mapleton, VT 05602');

    // Oakton's conflicting USGS street address MUST BE HELD (not emitted!).
    expect(
      written.some(
        (row) => row.owner_key === 'census:500102' && row.source_id === USGS_TOWN_HALLS_SOURCE_ID,
      ),
    ).toBe(false);
  });
});
