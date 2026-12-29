import { BOfficeSchema, BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { loadSources } from '../../lib/data-files.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import { loadLocalContestRules } from '../../stages/contests/rules.ts';
import { deriveHolders } from '../../stages/derive/holders.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import { claritySource, loadClarityElections } from './clarity.ts';
import type { ClarityElection } from './clarity.ts';
import {
  CLARITY_SOURCE,
  IA_CLARITY_ELECTIONS,
  SOURCE,
  SOURCE_IDS,
  iaClarityElections,
} from './ia.ts';
import { CLARITY_COUNTY_STATES, runStateResults } from './index.ts';
import { ExportSidecarSchema, exportKey } from './store.ts';
import { ResultsFormatError } from './types.ts';

const SYNTHETIC_IA_DETAIL_XML =
  '<?xml version="1.0" encoding="UTF-8"?>\r\n' +
  '<ElectionResult>\r\n' +
  '<Timestamp>12/16/2024 2:19:41 PM CST</Timestamp>\r\n' +
  '<ElectionName>2024 General Election</ElectionName>\r\n' +
  '<ElectionDate>11/5/2024</ElectionDate>\r\n' +
  '<Region>IA</Region>\r\n' +
  '<ElectionVoterTurnout totalVoters="100" ballotsCast="70" voterTurnout="70.00" />\r\n' +
  '<Contest key="1" text="United States Representative District 1" voteFor="1" isQuestion="false">' +
  '<Choice key="1" text="Fixture Candidate A" party="REP" totalVotes="40">' +
  '<VoteType name="Election Day" votes="40"><County name="Johnson" votes="20" /><County name="Scott" votes="20" /></VoteType>' +
  '</Choice>' +
  '<Choice key="2" text="Fixture Candidate B" party="DEM" totalVotes="30">' +
  '<VoteType name="Election Day" votes="30"><County name="Johnson" votes="15" /><County name="Scott" votes="15" /></VoteType>' +
  '</Choice>' +
  '</Contest>\r\n' +
  '<Contest key="2" text="State Representative District 10" voteFor="1" isQuestion="false">' +
  '<Choice key="3" text="Fixture Candidate C" party="REP" totalVotes="25">' +
  '<VoteType name="Election Day" votes="25"><County name="Polk" votes="25" /></VoteType>' +
  '</Choice>' +
  '</Contest>\r\n' +
  '</ElectionResult>\r\n';

describe('ia-sos-results', () => {
  it('a robots source makes no request', async () => {
    expect(SOURCE_IDS).toEqual(['ia-sos-results', 'ia-clarity-results']);
    expect(SOURCE).toMatchObject({
      id: 'ia-sos-results',
      state: 'IA',
      status: 'robots',
      resolver: 'inventory',
      certifiedLabel: null,
    });
    const { ctx, fetcher } = tableContext({});
    expect(await SOURCE.listDates(ctx)).toBeNull();
    expect(await SOURCE.fetchDate(ctx, '2024-11-05', null)).toBeNull();
    expect(fetcher.calls).toEqual([]);
  });

  it('no layout is known, so every file is refused', async () => {
    await expect(
      SOURCE.parse(new Uint8Array(Buffer.from('a,b\n1,2\n', 'utf8')), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });
});

describe('ia-clarity-results', () => {
  it('registers the statewide Clarity source and lists verified dates without network requests', async () => {
    expect(CLARITY_SOURCE).toMatchObject({
      id: 'ia-clarity-results',
      state: 'IA',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      severalPerDate: false,
    });
    const { ctx, fetcher } = tableContext({});
    expect(await CLARITY_SOURCE.listDates(ctx)).toEqual(
      expect.arrayContaining(['2024-11-05', '2026-11-03', '2026-12-15']),
    );
    expect(fetcher.calls).toEqual([]);
    const entry = (await loadSources()).find((s) => s.id === 'ia-clarity-results');
    expect(entry).toMatchObject({ state: 'IA', results_host: true });
    expect(entry?.hosts).toContain('results.enr.clarityelections.com');
  });

  it('merges listed YAML elections ahead of built-in IA statewide elections', async () => {
    const [first] = IA_CLARITY_ELECTIONS;
    if (first === undefined) throw new Error('expected at least one IA Clarity election');
    const override: ClarityElection = { ...first, found_on_read: '2026-12-22' };
    const merged = await iaClarityElections(() => Promise.resolve([override]));
    expect(merged[0]).toEqual(override);
    expect(merged).toHaveLength(IA_CLARITY_ELECTIONS.length);
  });

  it('fetches current_ver.txt and detailxml.zip and parses statewide Clarity detail XML', async () => {
    const zip = storedZip([
      { name: 'detail.xml', data: Buffer.from(SYNTHETIC_IA_DETAIL_XML, 'utf8') },
    ]);
    const { ctx, fetcher } = tableContext({
      'https://results.enr.clarityelections.com/IA/122322/current_ver.txt': new Uint8Array(
        Buffer.from('356043\r\n', 'utf8'),
      ),
      'https://results.enr.clarityelections.com/IA/122322/356043/reports/detailxml.zip':
        new Uint8Array(zip),
    });
    const stored = await CLARITY_SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(fetcher.calls.map((c) => c.url)).toEqual([
      'https://results.enr.clarityelections.com/IA/122322/current_ver.txt',
      'https://results.enr.clarityelections.com/IA/122322/356043/reports/detailxml.zip',
    ]);
    expect(stored).toMatchObject({
      date: '2024-11-05',
      url: 'https://results.enr.clarityelections.com/IA/122322/356043/reports/detailxml.zip',
    });
    const raw = await ctx.bucket.getBytes(stored?.objectKey ?? '');
    expect(raw).not.toBeNull();
    const tallies = await CLARITY_SOURCE.parse(raw ?? new Uint8Array(), '2024-11-05');
    expect(tallies).toHaveLength(2);
    expect(tallies.find((t) => t.contestName === 'State Representative District 10')).toMatchObject(
      {
        jurisdictionText: 'Polk',
        magnitude: 1,
        electionLabel: '2024 General Election',
      },
    );
    expect(
      tallies.find((t) => t.contestName === 'United States Representative District 1'),
    ).toMatchObject({
      jurisdictionText: null,
      magnitude: 1,
      candidates: [
        { name: 'Fixture Candidate A', partyText: 'REP', votes: 40, writeIn: false },
        { name: 'Fixture Candidate B', partyText: 'DEM', votes: 30, writeIn: false },
      ],
    });
  });

  it('falls back to json/en/summary.json when detailxml.zip is 404', async () => {
    const summaryJson = JSON.stringify([
      {
        C: 'United States Senator',
        VF: 1,
        CH: ['Fixture Candidate D', 'Fixture Candidate E', 'Write-in'],
        P: ['DEM', 'REP', ''],
        V: [520, 480, 12],
      },
      {
        C: 'State Senator District 5',
        VF: 1,
        CH: ['Fixture Candidate F (Write-In)', 'Fixture Candidate G'],
        P: ['', 'REP'],
        V: [15, 310],
      },
    ]);
    const { ctx, fetcher } = tableContext({
      'https://results.enr.clarityelections.com/IA/127077/current_ver.txt': new Uint8Array(
        Buffer.from('387428\r\n', 'utf8'),
      ),
      'https://results.enr.clarityelections.com/IA/127077/387428/json/en/summary.json':
        new Uint8Array(Buffer.from(summaryJson, 'utf8')),
    });
    const stored = await CLARITY_SOURCE.fetchDate(ctx, '2026-11-03', null);
    expect(fetcher.calls.map((c) => c.url)).toEqual([
      'https://results.enr.clarityelections.com/IA/127077/current_ver.txt',
      'https://results.enr.clarityelections.com/IA/127077/387428/reports/detailxml.zip',
      'https://results.enr.clarityelections.com/IA/127077/387428/json/en/summary.json',
    ]);
    expect(stored).toMatchObject({
      date: '2026-11-03',
      url: 'https://results.enr.clarityelections.com/IA/127077/387428/json/en/summary.json',
    });
    const raw = await ctx.bucket.getBytes(stored?.objectKey ?? '');
    expect(raw).not.toBeNull();
    const tallies = await CLARITY_SOURCE.parse(raw ?? new Uint8Array(), '2026-11-03');
    expect(tallies).toHaveLength(2);
    expect(tallies.find((t) => t.contestName === 'United States Senator')).toMatchObject({
      jurisdictionText: null,
      magnitude: 1,
      writeInTotal: 12,
      candidates: [
        { name: 'Fixture Candidate D', partyText: 'DEM', votes: 520, writeIn: false },
        { name: 'Fixture Candidate E', partyText: 'REP', votes: 480, writeIn: false },
      ],
    });
    expect(tallies.find((t) => t.contestName === 'State Senator District 5')).toMatchObject({
      candidates: [
        { name: 'Fixture Candidate F', partyText: null, votes: 15, writeIn: true },
        { name: 'Fixture Candidate G', partyText: 'REP', votes: 310, writeIn: false },
      ],
    });
  });
});

describe('ia county clarity-enr extension councils and hospital trustees', () => {
  it('registers all 99 Iowa counties for 2024 and 2026 in CLARITY_COUNTY_STATES', async () => {
    expect(CLARITY_COUNTY_STATES).toContain('IA');
    const all = await loadClarityElections();
    const iaCounty = all.filter((e) => e.state === 'IA' && e.county_fips !== null);
    expect(iaCounty).toHaveLength(198);
    expect(new Set(iaCounty.map((e) => e.county_fips)).size).toBe(99);
    expect([...new Set(iaCounty.map((e) => e.election_date))].sort()).toEqual([
      '2024-11-05',
      '2026-11-03',
    ]);
    expect(iaCounty.filter((e) => e.county_fips === '19141').map((e) => e.site_url)).toEqual([
      "https://electionresults.iowa.gov/IA/O'Brien/122393/",
      "https://electionresults.iowa.gov/IA/O'Brien/127148/",
    ]);
  });

  it('keeps regular and vacancy contests apart and stacks 7 hospital trustees and 9 extension seats without double-counting sourced rosters', async () => {
    const rules = (await loadLocalContestRules()).filter(
      (rule) => rule.state === 'IA' && rule.source === 'clarity-enr',
    );
    const adairKey = 'census:190001';
    const greeneKey = 'census:190073';
    const units = [
      {
        key: adairKey,
        kind: 'county' as const,
        name: 'Adair County',
        folded: foldUnitName('Adair County', []),
        countyGeoids: ['19001'],
        active: true,
      },
      {
        key: greeneKey,
        kind: 'county' as const,
        name: 'Greene County',
        folded: foldUnitName('Greene County', []),
        countyGeoids: ['19073'],
        active: true,
      },
    ];
    const adairExt = 'ia-adair-county-agricultural-extension-council';
    const adairHosp = 'ia-adair-county-hospital-trustees';
    const greeneExt = 'ia-greene-county-agricultural-extension-council';
    const greeneHosp = 'ia-greene-county-hospital-trustees';
    const officeRefs = [
      {
        slug: adairExt,
        identity: `${adairKey}|county-agricultural-extension-council|tiger:county:19001`,
        jurisdiction_key: adairKey,
        office_type_id: 'special-district-other',
        district_key: 'tiger:county:19001',
        title: 'Adair County Agricultural Extension Council',
      },
      {
        slug: adairHosp,
        identity: `${adairKey}|county-public-hospital-trustees|tiger:county:19001`,
        jurisdiction_key: adairKey,
        office_type_id: 'hospital-district-board',
        district_key: 'tiger:county:19001',
        title: 'Adair County Hospital Trustees',
      },
      {
        slug: greeneExt,
        identity: `${greeneKey}|county-agricultural-extension-council|tiger:county:19073`,
        jurisdiction_key: greeneKey,
        office_type_id: 'special-district-other',
        district_key: 'tiger:county:19073',
        title: 'Greene County Agricultural Extension Council',
      },
      {
        slug: greeneHosp,
        identity: `${greeneKey}|county-public-hospital-trustees|tiger:county:19073`,
        jurisdiction_key: greeneKey,
        office_type_id: 'hospital-district-board',
        district_key: 'tiger:county:19073',
        title: 'Greene County Hospital Trustees',
      },
    ];
    const parseContext: ParseContext = {
      state: 'IA',
      today: '2026-12-26',
      checkedAt: '2026-12-26T12:00:00.000Z',
      jurisdictions: units.map((u) => ({
        key: u.key,
        name: u.name,
        kind: 'county',
        parentKey: 'state:IA',
      })),
      districts: [
        { key: 'tiger:county:19001', jurisdictionKey: adairKey, name: 'Adair County' },
        { key: 'tiger:county:19073', jurisdictionKey: greeneKey, name: 'Greene County' },
      ],
      offices: officeRefs.map((ref) => ({
        slug: ref.slug,
        title: ref.title,
        officeTypeId: ref.office_type_id,
        districtKey: ref.district_key,
        jurisdictionKey: ref.jurisdiction_key,
        seats: ref.office_type_id === 'hospital-district-board' ? 7 : 9,
        placeholder: false,
      })),
      elections: officeRefs.map((ref) => ({
        key: `${ref.slug}|2026-11-03|general|`,
        officeSlug: ref.slug,
        date: '2026-11-03',
        kind: 'general',
        party: null,
      })),
      tracks: [],
      officeholders: [],
    };
    const certificationByElectionKey = new Map(
      parseContext.elections.map((e) => [e.key, '2026-11-10']),
    );
    const countySource = claritySource('IA', 'county', () => Promise.resolve([]));
    const { ctx } = tableContext({}, '2026-12-26T12:00:00.000Z');

    const putSummary = async (
      date: string,
      fips: string,
      slug: string,
      id: string,
      ver: string,
      contests: readonly unknown[],
    ) => {
      const bytes = new Uint8Array(Buffer.from(JSON.stringify(contests), 'utf8'));
      const key = exportKey(countySource, date, '2026-12-26', `${fips}-${id}-summary.json`);
      const written = await ctx.bucket.putBytes(key, bytes, 'application/json');
      await ctx.bucket.putJson(
        `${key}.json`,
        {
          url: `https://electionresults.iowa.gov/IA/${slug}/${id}/${ver}/json/en/summary.json`,
          fetched_at: '2026-12-26T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    // Adair 2024: 3 hospital trustees + 4 extension members.
    await putSummary('2024-11-05', '19001', 'Adair', '122323', '354568', [
      {
        C: 'Adair County Hospital Trustee',
        VF: 3,
        CH: ['Ada One', 'Ada Two', 'Ada Three', 'Write-in'],
        V: [500, 480, 460, 5],
      },
      {
        C: 'County Agricultural Extension Council',
        VF: 4,
        CH: ['Ext OldOne', 'Ext OldTwo', 'Ext OldThree', 'Ext OldFour', 'Write-in'],
        V: [600, 590, 580, 570, 5],
      },
    ]);
    // Adair 2026: 4 hospital trustees + 5 regular extension + 1 vacancy extension on the same day.
    await putSummary('2026-11-03', '19001', 'Adair', '127078', '386381', [
      {
        C: 'County Hospital Trustee',
        VF: 4,
        CH: ['Ada Four', 'Ada Five', 'Ada Six', 'Ada Seven', 'Ada RunnerUp', 'Write-in'],
        V: [700, 690, 680, 670, 300, 5],
      },
      {
        C: 'County Agricultural Extension Council',
        VF: 5,
        CH: ['Ext NewOne', 'Ext NewTwo', 'Ext NewThree', 'Ext NewFour', 'Ext NewFive', 'Write-in'],
        V: [710, 705, 700, 695, 690, 5],
      },
      {
        C: 'County Agricultural Extension Council To Fill a Vacancy',
        VF: 1,
        CH: ['Ext VacancyWinner', 'Write-in'],
        V: [650, 5],
      },
    ]);
    // Greene 2024 + 2026: 4 + 3 = 7 hospital trustees; 4 + 5 = 9 extension council (no vacancy).
    await putSummary('2024-11-05', '19073', 'Greene', '122359', '355053', [
      {
        C: 'Greene County Hospital Trustee',
        VF: 4,
        CH: ['Grn One', 'Grn Two', 'Grn Three', 'Grn Four', 'Write-in'],
        V: [500, 490, 480, 470, 5],
      },
      {
        C: 'County Agricultural Extension Council',
        VF: 4,
        CH: ['Grn ExtA', 'Grn ExtB', 'Grn ExtC', 'Grn ExtD', 'Write-in'],
        V: [500, 490, 480, 470, 5],
      },
    ]);
    await putSummary('2026-11-03', '19073', 'Greene', '127114', '386729', [
      {
        C: 'County Hospital Trustee',
        VF: 3,
        CH: ['Grn Five', 'Grn Six', 'Grn Seven', 'Write-in'],
        V: [700, 690, 680, 5],
      },
      {
        C: 'County Agricultural Extension Council',
        VF: 5,
        CH: ['Grn ExtE', 'Grn ExtF', 'Grn ExtG', 'Grn ExtH', 'Grn ExtI', 'Write-in'],
        V: [700, 690, 680, 670, 660, 5],
      },
    ]);

    const outcome = await runStateResults(ctx, 'IA', {
      parseContext,
      certificationByElectionKey,
      inventory: { rules, units, offices: officeRefs },
      archivedCertification: () => '2024-11-12',
      sources: [countySource],
    });

    // Both regular and vacancy Adair extension contests survive with distinct source keys and certify.
    const adairExtRows = outcome.rows.filter((r) => r.office_key === adairExt);
    expect(adairExtRows.map((r) => [r.election_date, r.kind, r.certified])).toEqual([
      ['2024-11-05', 'general', true],
      ['2026-11-03', 'general', true],
      ['2026-11-03', 'special', true],
    ]);

    // Derive holders on 2027-01-04 (after the Iowa Code 39.8 term start on 2027-01-02).
    const rollJan2 = {
      kind: 'roll' as const,
      month: 1,
      day: 1,
      skip: 'sunday_or_holiday' as const,
      year_offset: 1,
    };
    const bOffices = officeRefs.map((ref) => {
      const seats = ref.office_type_id === 'hospital-district-board' ? 7 : 9;
      return BOfficeSchema.parse({
        source_key: ref.slug,
        slug: ref.slug,
        jurisdiction_key: ref.jurisdiction_key,
        district_key: ref.district_key,
        office_type_id: ref.office_type_id,
        title: ref.title,
        seats,
        body_size: seats,
        seats_up_next: null,
        vacant_seats_up_next: null,
        term_years: 4,
        term_limit_terms: null,
        partisan: false,
        party_selection: null,
        electorate: null,
        pay_kind: 'none',
        pay_amount_cents: 0,
        pay_period: 'year',
        pay_annual_cents: 0,
        pay_max_cents: null,
        pay_max_period: null,
        pay_change_note: null,
        benefits: [],
        hours_per_week: null,
        full_time: null,
        meeting_times: [],
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility: [],
        placeholder: false,
        field_meta: {},
      });
    });
    const termStarts = new Map(bOffices.map((o) => [o.slug, rollJan2]));

    // Before Jan 2 handover (2026-12-26): 2026 winners stay pending as elects for 2027-01-02.
    const beforeHandover = deriveHolders({
      today: '2026-12-26',
      state: 'IA',
      offices: bOffices,
      termStarts,
      results: outcome.rows,
      resultsCheckedAt: '2026-12-26T12:00:00.000Z',
      datasetOf: () => 'clarity-enr',
      holders: [],
      people: new Map(),
    });
    expect(
      beforeHandover.elects
        .filter((e) => e.office_key === adairHosp)
        .every((e) => e.takes_office_on === '2027-01-02'),
    ).toBe(true);
    expect(beforeHandover.officeholders.filter((h) => h.office_key === adairHosp)).toHaveLength(3);

    // On 2027-01-04: Adair and Greene each seat 7 hospital trustees; Greene extension seats 9;
    // Adair extension seats its 5 regular 2026 winners (2027-01-02 -> 2031-01-02) while holding
    // the quarantined 2024 cohort and never assigning the vacancy winner a full 2031 term.
    const afterHandover = deriveHolders({
      today: '2027-01-04',
      state: 'IA',
      offices: bOffices,
      termStarts,
      results: outcome.rows,
      resultsCheckedAt: '2026-12-26T12:00:00.000Z',
      datasetOf: () => 'clarity-enr',
      holders: [],
      people: new Map(),
    });
    expect(afterHandover.officeholders.filter((h) => h.office_key === adairHosp)).toHaveLength(7);
    expect(afterHandover.officeholders.filter((h) => h.office_key === greeneHosp)).toHaveLength(7);
    expect(afterHandover.officeholders.filter((h) => h.office_key === greeneExt)).toHaveLength(9);
    const adairExtHolders = afterHandover.officeholders.filter((h) => h.office_key === adairExt);
    expect(adairExtHolders).toHaveLength(5);
    expect(
      adairExtHolders.every((h) => h.since === '2027-01-02' && h.term_end === '2031-01-02'),
    ).toBe(true);

    // When a current sourced extension roster already covers Greene, seats are never double-counted.
    const sourcedPerson = BPersonSchema.parse({
      source_key: 'directory:ia-extension:greene-1',
      slug: 'grn-exte-1',
      name: 'Grn ExtE',
      first_name: 'Grn',
      middle_name: null,
      last_name: 'ExtE',
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: {
        created_by: 'bundle',
        key: 'directory:ia-extension:greene-1',
        datasets: ['ia-extension-0'],
      },
    });
    const sourcedHolder = BOfficeholderSchema.parse({
      source_key: `${greeneExt}|${sourcedPerson.source_key}|`,
      office_key: greeneExt,
      person_key: sourcedPerson.source_key,
      seat_label: null,
      since: '2027-01-02',
      until: null,
      term_end: '2031-01-02',
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {
        person: {
          source_url: 'https://www.extension.iastate.edu/greene/extension-council',
          quote: 'Grn ExtE (2030)',
          confidence: 'high',
          checked_at: '2027-01-03T00:00:00.000Z',
        },
      },
    });
    const withSourced = deriveHolders({
      today: '2027-01-04',
      state: 'IA',
      offices: bOffices,
      termStarts,
      results: outcome.rows,
      resultsCheckedAt: '2026-12-26T12:00:00.000Z',
      datasetOf: () => 'clarity-enr',
      holders: [sourcedHolder],
      people: new Map([[sourcedPerson.source_key, sourcedPerson]]),
    });
    // Partial-board reconciliation supersedes the already-seated sourced member (Grn ExtE) and
    // writes all five certified 2026 winners without double-counting the sourced row.
    const greeneDerived = withSourced.officeholders.filter((h) => h.office_key === greeneExt);
    expect(greeneDerived).toHaveLength(5);
    expect(
      greeneDerived.every((h) =>
        h.field_meta['since']?.derived?.inputs.includes(sourcedHolder.source_key),
      ),
    ).toBe(true);
  });
});
