import { describe, expect, it } from 'vitest';
import {
  BJurisdictionSchema,
  BOfficeholderSchema,
  BPersonSchema,
  looksPersonal,
} from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import type { BodyOffice } from '../../stages/local/bodies.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import {
  IN_GATEWAY_BONDS,
  IN_GATEWAY_BONDS_URL,
  extractGatewayExportCsvUrl,
  parseBondDate,
  parseInGatewayBondsCsv,
  readInGatewayBonds,
} from './in-gateway-bonds.ts';
import { directoryRow, holderName } from './types.ts';

const CSV_2025 = [
  'textbox1',
  'Public Official Surety Bonds - 2025',
  '',
  'cnty_description,unit_name,Unit_type_desc,title,type,last_name,first_name,amount,start_date,end_date',
  'Howard,Town Of Russiaville,TOWN,Clerk/Treasurer,Individual Bond,Hendrix,Megan,"$30,000",01/01/2025,12/31/2026',
  'Adams,City Of Berne,CITY,Clerk/Treasurer,Individual Bond,Caffee,Kalla,"$190,000",01/01/2026,12/31/2026',
  'Adams,City Of Berne,CITY,Other,Individual Bond,South,Jessica,"$5,000",01/01/2026,12/31/2026',
  'Adams,City Of Berne,CITY,Controller,Individual Bond,Stone,Harold,"$30,000",01/01/2026,12/31/2026',
  'Adams,City Of Berne,CITY,Judge,Individual Bond,Miller,Owen,"$15,000",01/01/2026,12/31/2026',
  'Adams,City Of Decatur,CITY,Other,Blanket Bond - Position,,,"$5,000",01/01/2025,12/31/2025',
  'Adams,Adams Public Library System,LIBRARY,Treasurer,Individual Bond,Hisner,Cheryl,"$10,000",01/01/2025,12/31/2025',
  'Allen,Town Of Huntertown,TOWN,Clerk/Treasurer,Individual Bond,Sorensen,Ryan,"$30,000",01/01/2025,12/31/2026',
  'Fountain,City Of Attica,CITY,Clerk/Treasurer,Individual Bond,Baker,Lori,"$30,000",01/01/2025,12/31/2026',
  'Adams,Adams County,COUNTY,Sheriff,Individual Bond,Mawhorr,Daniel,"$30,000",01/01/2025,12/31/2025',
  'Adams,Adams County,COUNTY,Assessor,Individual Bond,Beery,Mary,"$15,000",01/01/2025,12/31/2025',
  'Adams,Blue Creek Township,TOWNSHIP,Trustee,Individual Bond,Schaefer,Monica,"$30,000",01/01/2025,12/31/2025',
  'La Porte,Town Of Kingsbury,TOWN,Clerk/Treasurer,Individual Bond,"Bessesen, Jr.",Teddy,"$15,000",01/01/2025,12/31/2025',
].join('\n');

const CSV_2026_POST_ELECTION = [
  'textbox1',
  'Public Official Surety Bonds - 2026',
  '',
  'cnty_description,unit_name,Unit_type_desc,title,type,last_name,first_name,amount,start_date,end_date',
  // Old 2026 bond for a trustee whose term ended Dec 31, 2026 -> must be skipped!
  'Adams,Blue Creek Township,TOWNSHIP,Trustee,Individual Bond,Schaefer,Monica,"$30,000",01/01/2026,12/31/2026',
  // New 2027-start bond for a trustee and sheriff -> emitted!
  'Adams,Root Township,TOWNSHIP,Trustee,Individual Bond,Heller,Jordan,"$30,000",01/01/2027,12/31/2027',
  'Adams,Adams County,COUNTY,Sheriff,Individual Bond,Mawhorr,Daniel,"$30,000",01/01/2027,12/31/2027',
  'Adams,Adams County,COUNTY,Assessor,Individual Bond,Beery,Mary,"$15,000",01/01/2027,12/31/2027',
  'Allen,Town Of Huntertown,TOWN,Clerk/Treasurer,Individual Bond,Sorensen,Ryan,"$30,000",01/01/2027,12/31/2027',
].join('\n');

describe('Indiana Gateway Public Official Surety Bonds reader', () => {
  it('parses bond dates and SSRS export URLs cleanly', () => {
    expect(parseBondDate('01/01/2027')).toBe('2027-01-01');
    expect(parseBondDate('12/31/2025')).toBe('2025-12-31');
    expect(parseBondDate('')).toBeNull();
    expect(
      extractGatewayExportCsvUrl(
        '{"ExportUrlBase":"/Reserved.ReportViewerWebControl.axd?ReportSession=abc\\u0026Format="}',
      ),
    ).toBe(
      'https://gateway.ifionline.org/Reserved.ReportViewerWebControl.axd?ReportSession=abc&Format=CSV',
    );
  });

  it('emits odd-year small-town clerk-treasurers from 2025 bonds and NEVER emits 2025 sheriff, assessor, trustee, or 2026-ballot towns', () => {
    const parsed = parseInGatewayBondsCsv(CSV_2025, {
      sourceUrl: IN_GATEWAY_BONDS_URL,
      readOn: '2026-12-27',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.reportYear).toBe(2025);

    expect(
      parsed?.rows.map((r) => [
        r.unit.county,
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.holder?.full,
        r.termStart,
        r.termEnd,
      ]),
    ).toEqual([
      ['Adams County', 'Berne', 'city', 'Clerk-Treasurer', 'Kalla Caffee', null, null],
      ['Howard County', 'Russiaville', 'town', 'Clerk-Treasurer', 'Megan Hendrix', null, null],
      ['LaPorte County', 'Kingsbury', 'town', 'Clerk-Treasurer', 'Teddy Bessesen Jr.', null, null],
    ]);

    // Never stores annual bond expiration as termEnd and never leaks personal contact text.
    for (const row of parsed?.rows ?? []) {
      expect(row.termEnd).toBeNull();
      expect(looksPersonal(row.quote)).toBe(false);
    }
    // Sheriff, Assessor, Trustee, Huntertown (2026 town), Attica (2026 city) were all skipped.
    expect(parsed?.skippedPre2027BallotSeat).toBe(5);
  });

  it('admits township trustees, county officers, and 2026-ballot towns ONLY when bond starts on or after 2027-01-01', () => {
    const parsed = parseInGatewayBondsCsv(CSV_2026_POST_ELECTION, {
      sourceUrl: IN_GATEWAY_BONDS_URL,
      readOn: '2027-03-06',
    });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.holder?.full,
        r.termStart,
        r.termEnd,
      ]),
    ).toEqual([
      ['Adams County', 'county', 'County Assessor', 'Mary Beery', '2027-01-01', null],
      ['Adams County', 'county', 'County Sheriff', 'Daniel Mawhorr', '2027-01-01', null],
      ['Root Township', 'township', 'Trustee', 'Jordan Heller', '2027-01-01', null],
      ['Huntertown', 'town', 'Clerk-Treasurer', 'Ryan Sorensen', '2027-01-01', null],
    ]);
    // Pre-2027 Blue Creek Township trustee row was excluded.
    expect(parsed?.skippedPre2027BallotSeat).toBe(1);
  });

  it('merges multiple filing years via readInGatewayBonds with newest filing taking precedence', async () => {
    const ctx = { today: '2027-03-06' } as unknown as RunContext;
    const read = await readInGatewayBonds(ctx, {
      reportYears: [2026, 2025],
      fetchCsv: async (_ctx, year) =>
        Promise.resolve({
          csv: year === 2026 ? CSV_2026_POST_ELECTION : CSV_2025,
          url: IN_GATEWAY_BONDS_URL,
        }),
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(IN_GATEWAY_BONDS.key);
      // 4 post-2026 rows + 3 odd-year 2025 municipal clerk-treasurers.
      expect(read.rows).toHaveLength(7);
    }
  });

  it('fills an empty clerk-treasurer seat, corroborates a matching holder, and ALWAYS yields to a newer entry or certified winner', () => {
    const unit = BJurisdictionSchema.parse({
      source_key: 'census:180001',
      state: 'IN',
      kind: 'city',
      name: 'Russiaville town',
      parent_key: null,
      census_id: '180001',
      census_active: true,
      timezone: 'America/Indiana/Indianapolis',
      website: null,
      population: 1314,
      budget_cents: null,
      budget_year: null,
      label_lng: -86.27,
      label_lat: 40.42,
      field_meta: {},
    });
    const slug = 'in-russiaville-town-clerk-treasurer';
    const office: BodyOffice = {
      slug,
      jurisdictionKey: unit.source_key,
      officeTypeId: 'city-officer',
      seats: 1,
      label: null,
      title: 'Russiaville town Clerk-Treasurer',
    };
    const records = new Map<
      string,
      Pick<BOffice, 'title' | 'placeholder'> & { readonly seats: number }
    >([[slug, { title: 'Russiaville town Clerk-Treasurer', placeholder: false, seats: 1 }]]);

    const bondParsed = parseInGatewayBondsCsv(CSV_2025, {
      sourceUrl: IN_GATEWAY_BONDS_URL,
      readOn: '2026-12-27',
    });
    const bondRow = bondParsed?.rows.find((r) => r.unit.name === 'Russiaville');
    if (bondRow === undefined) throw new Error('missing Russiaville bond row');
    const bondHolder = directoryHolderOf(bondRow);
    if (bondHolder === null) throw new Error('missing Russiaville directory holder');

    // 1. Empty seat -> bond fills it cleanly.
    const placedBondOnly = placeDirectoryRows({
      rows: [bondHolder],
      units: [unit],
      offices: [office],
      records,
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });
    const filledEmpty = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slug, 1]]),
      holdings: placedBondOnly.holdings,
      derived: [],
    });
    expect(filledEmpty.people.map((p) => p.name)).toEqual(['Megan Hendrix']);

    // 2. Newer directory entry (`in-audit-officials`) names a different person -> newer entry WINS (no blanking!).
    const newerName = holderName('Taylor Brooks');
    if (newerName === null) throw new Error('bad name');
    const auditHolder = directoryHolderOf(
      directoryRow({
        directory: 'in-audit-officials',
        unit: { state: 'IN', name: 'Russiaville', kind: 'town', county: null },
        officeTitle: 'Clerk-Treasurer',
        holder: newerName,
        selection: 'elected',
        sourceUrl: 'https://audit.sboa.in.gov/WebReports/99001A.pdf',
        quote: 'Russiaville | Clerk-Treasurer | Taylor Brooks',
        readOn: '2026-12-27',
      }),
    );
    if (auditHolder === null) throw new Error('missing audit holder');

    const placedBoth = placeDirectoryRows({
      rows: [bondHolder, auditHolder],
      units: [unit],
      offices: [office],
      records,
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });
    const newerWins = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slug, 1]]),
      holdings: placedBoth.holdings,
      derived: [],
    });
    expect(newerWins.people.map((p) => p.name)).toEqual(['Taylor Brooks']);
    expect(newerWins.officeholders).toHaveLength(1);

    // 3. Certified election winner already seated -> winner WINS and is never blanked by stale bond row!
    const winnerPerson = BPersonSchema.parse({
      source_key: 'winner:in-russiaville:jordan-cole',
      slug: 'jordan-cole',
      name: 'Jordan Cole',
      first_name: 'Jordan',
      middle_name: null,
      last_name: 'Cole',
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: 'winner:in-russiaville', datasets: ['results'] },
    });
    const winnerHolder = BOfficeholderSchema.parse({
      source_key: `${slug}|${winnerPerson.source_key}|2024-01-01`,
      office_key: slug,
      person_key: winnerPerson.source_key,
      seat_label: null,
      since: '2024-01-01',
      until: null,
      term_end: '2028-01-01',
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {
        person: {
          source_url: 'https://indianavoters.in.gov/results',
          quote: 'Russiaville Clerk-Treasurer winner: Jordan Cole',
          checked_at: '2026-12-20T00:00:00.000Z',
          confidence: 'medium',
        },
      },
    });
    const winnerWins = mergeRosterHolders({
      people: [winnerPerson],
      officeholders: [winnerHolder],
      seats: new Map([[slug, 1]]),
      holdings: placedBondOnly.holdings,
      derived: [],
    });
    expect(winnerWins.officeholders).toHaveLength(1);
    expect(winnerWins.officeholders[0]?.person_key).toBe(winnerPerson.source_key);
  });
});
