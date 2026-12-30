import { BFilingSchema, FieldMetaRowSchema } from '@citizenrun/shared';
import type { BFiling } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { holder, office, person } from '../../bundle/testing/rows.ts';
import { deriveHolders } from './holders.ts';
import type { HoldersInput } from './holders.ts';
import { result as makeResultFixture } from './zz-derive.fixtures.ts';
import {
  OfficialPartyRowSchema,
  PARTY_TIERS,
  PARTY_TIER_RANK,
  buildOfficialPartyTable,
  normalizeCanonicalParty,
  resolveOfficialParty,
  resolvePartiesForTargets,
} from './party-table.ts';
import type { OfficialPartyRow, PartyResolutionTarget } from './party-table.ts';

const CHECKED = '2026-12-20T12:00:00.000Z';

function partyRow(overrides: Partial<OfficialPartyRow> = {}): OfficialPartyRow {
  return OfficialPartyRowSchema.parse({
    person_key: null,
    state: 'OH',
    county: 'Franklin County',
    place: null,
    office_key: 'oh-franklin-county-auditor',
    office: 'Franklin County Auditor',
    office_type: 'county-row-other',
    seat: null,
    full_name: 'Morgan Vance',
    party: 'democratic',
    raw_party: 'Democratic',
    tier: 'ballot_line',
    source_url: 'https://vote.franklincountyohio.gov/results/2024-general.csv',
    quote: 'Morgan Vance (Democratic, 2024)',
    observed_on: '2024-11-05',
    checked_at: CHECKED,
    cycle: '2024',
    inference_basis: 'official_record',
    ...overrides,
  });
}

function target(overrides: Partial<PartyResolutionTarget> = {}): PartyResolutionTarget {
  return {
    personKey: 'roster:oh-franklin-auditor:morgan-vance',
    officeKey: 'oh-franklin-county-auditor',
    state: 'OH',
    county: 'Franklin County',
    place: null,
    office: 'Franklin County Auditor',
    officeTypeId: 'county-row-other',
    seat: null,
    fullName: 'Morgan Vance',
    firstName: 'Morgan',
    lastName: 'Vance',
    currentParty: null,
    officePartisan: true,
    ...overrides,
  };
}

function makeFiling(
  sourceKey: string,
  overrides: {
    readonly source?: string;
    readonly state?: string;
    readonly election_kind?: BFiling['election_kind'];
    readonly office_hint?: string | null;
    readonly raw?: Partial<BFiling['raw']>;
  } = {},
): BFiling {
  return BFilingSchema.parse({
    source_key: sourceKey,
    filing_key: sourceKey,
    source: overrides.source ?? 'oh-sos-filings',
    state: overrides.state ?? 'OH',
    election_kind: overrides.election_kind ?? 'general',
    office_hint: overrides.office_hint ?? 'oh-franklin-county-auditor',
    raw: {
      name: 'Morgan Vance',
      first_name: 'Morgan',
      middle_name: null,
      last_name: 'Vance',
      suffix: null,
      party: 'republican',
      office_text: 'County Auditor',
      district_text: null,
      jurisdiction_text: 'Franklin County',
      election_date: '2026-11-03',
      filed_on: '2026-02-04',
      status: 'filed',
      source_url: 'https://www.ohiosos.gov/elections/candidates/2026-filings.csv',
      ...overrides.raw,
    },
  });
}

describe('5-tier authoritative party resolution engine', () => {
  it('defines strict precedence across all 5 authoritative tiers', () => {
    expect(PARTY_TIERS).toEqual([
      'ballot_line',
      'candidate_filing',
      'official_directory',
      'party_list',
      'campaign_registration',
    ]);
    expect(PARTY_TIER_RANK.ballot_line).toBeLessThan(PARTY_TIER_RANK.candidate_filing);
    expect(PARTY_TIER_RANK.candidate_filing).toBeLessThan(PARTY_TIER_RANK.official_directory);
    expect(PARTY_TIER_RANK.official_directory).toBeLessThan(PARTY_TIER_RANK.party_list);
    expect(PARTY_TIER_RANK.party_list).toBeLessThan(PARTY_TIER_RANK.campaign_registration);
  });

  it('resolves every tier individually with full provenance preserved', () => {
    const cases: readonly {
      readonly tier: OfficialPartyRow['tier'];
      readonly party: string;
      readonly rawParty: string;
      readonly isPartyOffice?: boolean;
    }[] = [
      { tier: 'ballot_line', party: 'democratic', rawParty: 'Democratic' },
      { tier: 'candidate_filing', party: 'republican', rawParty: 'REP' },
      { tier: 'official_directory', party: 'libertarian', rawParty: 'Lib' },
      { tier: 'party_list', party: 'democratic', rawParty: 'D', isPartyOffice: true },
      { tier: 'campaign_registration', party: 'green', rawParty: 'GRN' },
    ];

    for (const c of cases) {
      const outcome = resolveOfficialParty(
        [
          partyRow({
            tier: c.tier,
            party: c.party,
            raw_party: c.rawParty,
            source_url: `https://example.gov/${c.tier}.csv`,
            observed_on: '2026-03-15',
            inference_basis:
              c.tier === 'campaign_registration' ? 'explicit_self_declared' : 'official_record',
          }),
        ],
        {
          officePartisan: true,
          officeTypeId: c.isPartyOffice ? 'party-precinct-committee' : 'county-row-other',
        },
      );
      expect(outcome.status).toBe('resolved');
      if (outcome.status === 'resolved') {
        expect(outcome.party).toBe(c.party);
        expect(outcome.provenance).toEqual({
          tier: c.tier,
          source_url: `https://example.gov/${c.tier}.csv`,
          observed_on: '2026-03-15',
          raw_party: c.rawParty,
          second_source_url: null,
        });
      }
    }
  });

  it('enforces strict tier precedence (Tier 1 > Tier 2 > Tier 3 > Tier 4 > Tier 5) regardless of order', () => {
    const tier5 = partyRow({
      tier: 'campaign_registration',
      party: 'green',
      raw_party: 'Green',
      observed_on: '2026-10-01',
      source_url: 'https://www.fec.gov/data/candidates/2026',
      inference_basis: 'explicit_self_declared',
    });
    const tier3 = partyRow({
      tier: 'official_directory',
      party: 'independent',
      raw_party: 'Independent',
      observed_on: '2026-09-01',
      source_url: 'https://ohio.gov/directory/2026',
    });
    const tier2 = partyRow({
      tier: 'candidate_filing',
      party: 'republican',
      raw_party: 'Republican',
      observed_on: '2026-02-01',
      source_url: 'https://www.ohiosos.gov/filings/2026',
    });
    const tier1 = partyRow({
      tier: 'ballot_line',
      party: 'democratic',
      raw_party: 'Democratic',
      observed_on: '2024-11-05',
      source_url: 'https://vote.franklincountyohio.gov/2024-general.csv',
    });

    const out1 = resolveOfficialParty([tier5, tier3, tier2, tier1], { officePartisan: true });
    expect(out1.status).toBe('resolved');
    if (out1.status === 'resolved') {
      expect(out1.party).toBe('democratic');
      expect(out1.provenance.tier).toBe('ballot_line');
    }

    const out2 = resolveOfficialParty([tier5, tier3, tier2], { officePartisan: true });
    expect(out2.status).toBe('resolved');
    if (out2.status === 'resolved') {
      expect(out2.party).toBe('republican');
      expect(out2.provenance.tier).toBe('candidate_filing');
    }

    const out3 = resolveOfficialParty([tier5, tier3], { officePartisan: true });
    expect(out3.status).toBe('resolved');
    if (out3.status === 'resolved') {
      expect(out3.party).toBe('independent');
      expect(out3.provenance.tier).toBe('official_directory');
    }
  });

  it('breaks ties within a tier by newest observed_on date and upgrades confidence on agreeing sources', () => {
    const older = partyRow({
      tier: 'official_directory',
      party: 'republican',
      raw_party: 'R',
      observed_on: '2024-06-01',
      source_url: 'https://example.oh.gov/directory-2024',
    });
    const newer = partyRow({
      tier: 'official_directory',
      party: 'republican',
      raw_party: 'Republican',
      observed_on: '2026-04-10',
      source_url: 'https://example.oh.gov/directory-2026',
    });

    const outcome = resolveOfficialParty([older, newer], { officePartisan: true });
    expect(outcome.status).toBe('resolved');
    if (outcome.status === 'resolved') {
      expect(outcome.party).toBe('republican');
      expect(outcome.provenance.observed_on).toBe('2026-04-10');
      expect(outcome.provenance.raw_party).toBe('Republican');
      expect(outcome.provenance.source_url).toBe('https://example.oh.gov/directory-2026');
      expect(outcome.provenance.second_source_url).toBe('https://example.oh.gov/directory-2024');
      expect(outcome.proof.confidence).toBe('high');
    }
  });

  it('holds same-tier same-cycle conflicts instead of guessing, while allowing a strictly newer official cycle change', () => {
    const sameCycleDem = partyRow({
      tier: 'candidate_filing',
      party: 'democratic',
      raw_party: 'D',
      observed_on: '2026-02-01',
      cycle: '2026',
      source_url: 'https://example.oh.gov/filing-a',
    });
    const sameCycleRep = partyRow({
      tier: 'candidate_filing',
      party: 'republican',
      raw_party: 'R',
      observed_on: '2026-02-10',
      cycle: '2026',
      source_url: 'https://example.oh.gov/filing-b',
    });

    const held = resolveOfficialParty([sameCycleDem, sameCycleRep], { officePartisan: true });
    expect(held.status).toBe('conflict');
    if (held.status === 'conflict') {
      expect(held.party).toBeNull();
      expect(held.tier).toBe('candidate_filing');
      expect(held.conflicting_parties).toEqual(['democratic', 'republican']);
    }

    // Strictly newer official cycle change (2022 -> 2026) resolves cleanly.
    const olderCycleDem = partyRow({
      tier: 'ballot_line',
      party: 'democratic',
      raw_party: 'D',
      observed_on: '2022-11-08',
      cycle: '2022',
      source_url: 'https://example.oh.gov/results-2022',
    });
    const newerCycleRep = partyRow({
      tier: 'ballot_line',
      party: 'republican',
      raw_party: 'R',
      observed_on: '2026-11-03',
      cycle: '2026',
      source_url: 'https://example.oh.gov/results-2026',
    });
    const switched = resolveOfficialParty([olderCycleDem, newerCycleRep], { officePartisan: true });
    expect(switched.status).toBe('resolved');
    if (switched.status === 'resolved') {
      expect(switched.party).toBe('republican');
      expect(switched.provenance.observed_on).toBe('2026-11-03');
    }
  });

  it('enforces the Hard Nonpartisan Guard: partisan === false NEVER receives a party label', () => {
    const row = partyRow({ tier: 'ballot_line', party: 'democratic' });
    const single = resolveOfficialParty([row], { officePartisan: false });
    expect(single).toEqual({
      status: 'none',
      party: null,
      reason: 'nonpartisan_office',
    });

    const batch = resolvePartiesForTargets([target({ officePartisan: false })], [row]);
    expect(batch.fills).toEqual([]);
    expect(batch.counts.nonpartisan_skipped).toBe(1);
  });

  it('enforces Tier 4 party_list scope and rejects donor, PAC, web inference, and PII', () => {
    const partyListRow = partyRow({
      tier: 'party_list',
      party: 'republican',
      raw_party: 'Republican',
      source_url: 'https://example.org/county-gop-roster',
    });
    // Disallowed on ordinary public offices unless explicitly a party-issued officer roster.
    const blockedPublic = resolveOfficialParty([partyListRow], {
      officePartisan: true,
      officeTypeId: 'county-row-other',
    });
    expect(blockedPublic).toEqual({
      status: 'none',
      party: null,
      reason: 'disallowed_tier',
    });
    // Allowed on party-committee / party-precinct-committee offices.
    const allowedCommittee = resolveOfficialParty([partyListRow], {
      officePartisan: true,
      officeTypeId: 'party-committee',
    });
    expect(allowedCommittee.status).toBe('resolved');

    // Reject donor/PAC/web inference and personal contact info.
    const donorInferred = partyRow({
      tier: 'campaign_registration',
      inference_basis: 'donor_inferred',
      quote: 'Inferred Democratic from ActBlue donor history',
    });
    const pacInferred = partyRow({
      tier: 'campaign_registration',
      inference_basis: 'pac_inferred',
      quote: 'PAC contribution inferred Republican',
    });
    const webInferred = partyRow({
      tier: 'official_directory',
      inference_basis: 'web_inferred',
      quote: 'Third-party web profile lists Democratic',
    });
    const quoteInferenceTag = partyRow({
      tier: 'campaign_registration',
      inference_basis: 'explicit_self_declared',
      quote: 'Estimated party from PAC endorsement history',
    });
    const piiRow = partyRow({
      tier: 'official_directory',
      quote: 'Morgan Vance (D), contact sample@example.test',
    });

    const rejected = resolveOfficialParty(
      [donorInferred, pacInferred, webInferred, quoteInferenceTag, piiRow],
      { officePartisan: true },
    );
    expect(rejected).toEqual({
      status: 'none',
      party: null,
      reason: 'ineligible_evidence',
    });

    // Canonical normalization rejects nonpartisan / unknown labels.
    expect(normalizeCanonicalParty('Democratic')).toBe('democratic');
    expect(normalizeCanonicalParty('Nonpartisan')).toBeNull();
    expect(normalizeCanonicalParty('NP')).toBeNull();
    expect(normalizeCanonicalParty('')).toBeNull();
  });

  it('propagates verified party across seats ONLY for the same verified person_key and NEVER leaks across namesakes', () => {
    const samePersonRow = partyRow({
      person_key: 'openstates:ocd-person/verified-jordan-reed',
      office_key: 'oh-state-house-12',
      office: 'State Representative, District 12',
      office_type: 'state-house',
      full_name: 'Jordan Reed',
      party: 'republican',
      raw_party: 'Republican',
      tier: 'official_directory',
      source_url: 'https://ohiohouse.gov/members/roster',
      quote: 'Jordan Reed (R), District 12',
      observed_on: '2026-01-15',
    });

    const samePersonOtherPartisanSeat = target({
      personKey: 'openstates:ocd-person/verified-jordan-reed',
      officeKey: 'oh-franklin-county-commissioner',
      office: 'Franklin County Commissioner',
      officeTypeId: 'county-commission',
      fullName: 'Jordan Reed',
      firstName: 'Jordan',
      lastName: 'Reed',
      officePartisan: true,
    });
    const samePersonNonpartisanSeat = target({
      personKey: 'openstates:ocd-person/verified-jordan-reed',
      officeKey: 'oh-columbus-school-board',
      office: 'Columbus Board of Education',
      officeTypeId: 'school-board',
      fullName: 'Jordan Reed',
      firstName: 'Jordan',
      lastName: 'Reed',
      officePartisan: false,
    });
    const namesakeDifferentPerson = target({
      personKey: 'roster:oh-cuyahoga-treasurer:jordan-reed',
      officeKey: 'oh-cuyahoga-county-treasurer',
      county: 'Cuyahoga County',
      office: 'Cuyahoga County Treasurer',
      officeTypeId: 'county-treasurer',
      fullName: 'Jordan Reed',
      firstName: 'Jordan',
      lastName: 'Reed',
      officePartisan: true,
    });

    const batch = resolvePartiesForTargets(
      [samePersonOtherPartisanSeat, samePersonNonpartisanSeat, namesakeDifferentPerson],
      [samePersonRow],
    );
    expect(batch.fills).toHaveLength(1);
    expect(batch.fills[0]).toMatchObject({
      personKey: 'openstates:ocd-person/verified-jordan-reed',
      officeKey: 'oh-franklin-county-commissioner',
      party: 'republican',
      crossSeatPropagated: true,
    });
    expect(batch.counts.cross_seat_propagated).toBe(1);
    expect(batch.counts.nonpartisan_skipped).toBe(1);
  });

  it('supports primary-to-general carry and Tier 2 candidate filings end-to-end inside deriveHolders while blocking nonpartisan seats', () => {
    const SHERIFF_SLUG = 'oh-franklin-sheriff';
    const CLERK_SLUG = 'oh-franklin-clerk';
    const SCHOOL_SLUG = 'oh-columbus-school-board';

    const sheriffOffice = office(SHERIFF_SLUG, {
      jurisdiction_key: 'county:39049',
      office_type_id: 'sheriff',
      title: 'Franklin County Sheriff',
      term_years: 4,
      partisan: true,
    });
    const clerkOffice = office(CLERK_SLUG, {
      jurisdiction_key: 'county:39049',
      office_type_id: 'county-clerk',
      title: 'Franklin County Clerk',
      term_years: 4,
      partisan: true,
    });
    const schoolOffice = office(SCHOOL_SLUG, {
      jurisdiction_key: 'county:39049',
      office_type_id: 'school-board',
      title: 'Columbus School Board',
      term_years: 4,
      partisan: false,
    });

    // Primary won as Republican, then general election row has party: null (unlabeled general).
    const sheriffPrimary = makeResultFixture(SHERIFF_SLUG, '2024-03-19', {
      source_key: `${SHERIFF_SLUG}|2024-03-19|primary|republican`,
      kind: 'primary',
      party: 'republican',
      candidates: [{ name: 'Avery Mercer', party: null, votes: 4200, winner: true }],
      source_url: 'https://vote.franklincountyohio.gov/2024-primary.csv',
      checked_at: CHECKED,
    });
    const sheriffGeneralUnlabeled = makeResultFixture(SHERIFF_SLUG, '2024-11-05', {
      source_key: `${SHERIFF_SLUG}|2024-11-05|general|`,
      kind: 'general',
      party: null,
      contested: false,
      candidates: [{ name: 'Avery Mercer', party: null, votes: 9500, winner: true }],
      source_url: 'https://vote.franklincountyohio.gov/2024-general.csv',
      checked_at: CHECKED,
    });

    // Nonpartisan school board result accidentally carrying a party label MUST be stripped.
    const schoolResultWithParty = makeResultFixture(SCHOOL_SLUG, '2024-11-05', {
      source_key: `${SCHOOL_SLUG}|2024-11-05|general|`,
      kind: 'general',
      party: null,
      candidates: [{ name: 'Casey Harlan', party: 'democratic', votes: 3100, winner: true }],
      source_url: 'https://vote.franklincountyohio.gov/2024-general.csv',
      checked_at: CHECKED,
    });

    // Sitting County Clerk with empty party, resolved via Tier 2 candidate filing.
    const clerkPerson = person('roster:oh-franklin-clerk:riley-chen', {
      name: 'Riley Chen',
      first_name: 'Riley',
      last_name: 'Chen',
      party: null,
    });
    const clerkHolder = holder(CLERK_SLUG, clerkPerson.source_key);
    const clerkFiling = makeFiling('oh-sos|clerk|riley-chen', {
      office_hint: CLERK_SLUG,
      raw: {
        name: 'Riley Chen',
        first_name: 'Riley',
        last_name: 'Chen',
        party: 'democratic',
        office_text: 'Franklin County Clerk',
        district_text: null,
        filed_on: '2026-02-02',
        status: 'filed',
        source_url: 'https://www.ohiosos.gov/elections/candidates/2026.csv',
      },
    });

    const holdersInput: HoldersInput = {
      today: '2026-12-20',
      state: 'OH',
      offices: [sheriffOffice, clerkOffice, schoolOffice],
      results: [sheriffPrimary, sheriffGeneralUnlabeled, schoolResultWithParty],
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'oh-results',
      holders: [clerkHolder],
      people: new Map([[clerkPerson.source_key, clerkPerson]]),
      candidateFilings: [{ row: clerkFiling, checkedAt: CHECKED }],
    };

    const out = deriveHolders(holdersInput);

    // 1. Primary-to-general carry attached Republican to Avery Mercer on the partisan sheriff seat.
    const sheriffPerson = out.people.find((p) => p.name === 'Avery Mercer');
    expect(sheriffPerson?.party).toBe('republican');
    expect(sheriffPerson?.field_meta?.['party']?.source_url).toBe(
      'https://vote.franklincountyohio.gov/2024-primary.csv',
    );
    expect(FieldMetaRowSchema.parse(sheriffPerson?.field_meta?.['party'])).toMatchObject({
      confidence: 'low',
      derived: { rule: 'result_winner' },
    });

    // 2. Nonpartisan school board winner NEVER receives a party label.
    const schoolPerson = out.people.find((p) => p.name === 'Casey Harlan');
    expect(schoolPerson).toBeDefined();
    expect(schoolPerson?.party).toBeNull();

    // 3. Sitting Clerk filled from Tier 2 candidate filing.
    expect(out.partyFacts).toContainEqual(
      expect.objectContaining({
        table: 'people',
        key: clerkPerson.source_key,
        field: 'party',
        value: 'democratic',
      }),
    );
    expect(out.counts['party_filled_ballot_line']).toBe(1);
    expect(out.counts['party_filled_candidate_filing']).toBe(1);
  });

  it('buildOfficialPartyTable maps FEC filings to Tier 5 campaign_registration and state filings to Tier 2 candidate_filing', () => {
    const usHouse = office('oh-us-house-03', {
      jurisdiction_key: 'county:39049',
      office_type_id: 'us-house',
      title: 'U.S. Representative, District 3',
      term_years: 2,
      partisan: true,
    });
    const stateFiling = makeFiling('oh-sos|us-house-03|devon-patel', {
      source: 'oh-sos',
      office_hint: usHouse.slug,
      raw: {
        name: 'Devon Patel',
        first_name: 'Devon',
        last_name: 'Patel',
        party: 'democratic',
        office_text: 'U.S. Representative',
        district_text: '3',
        filed_on: '2026-02-01',
        status: 'filed',
        source_url: 'https://www.ohiosos.gov/filings/2026',
      },
    });
    const fecFiling = makeFiling('fec|us-house-03|devon-patel', {
      source: 'fec',
      office_hint: usHouse.slug,
      raw: {
        name: 'Devon Patel',
        first_name: 'Devon',
        last_name: 'Patel',
        party: 'democratic',
        office_text: 'U.S. House',
        district_text: '03',
        filed_on: '2025-11-15',
        status: 'filed',
        source_url: 'https://www.fec.gov/data/candidate/H6OH03999/',
      },
    });

    const table = buildOfficialPartyTable({
      state: 'OH',
      today: '2026-12-20',
      offices: [usHouse],
      filings: [
        { row: stateFiling, checkedAt: CHECKED },
        { row: fecFiling, checkedAt: CHECKED },
      ],
    });

    expect(table).toHaveLength(2);
    expect(table.find((r) => r.tier === 'candidate_filing')?.source_url).toBe(
      'https://www.ohiosos.gov/filings/2026',
    );
    expect(table.find((r) => r.tier === 'campaign_registration')?.source_url).toBe(
      'https://www.fec.gov/data/candidate/H6OH03999/',
    );
    expect(table.find((r) => r.tier === 'campaign_registration')?.inference_basis).toBe(
      'explicit_self_declared',
    );
  });

  it('keeps derived ballot_line party proofs at low confidence so FieldMetaRowSchema accepts them', () => {
    const derivedBallotRow = partyRow({
      state: 'SC',
      tier: 'ballot_line',
      party: 'republican',
      raw_party: 'REP',
      source_url: 'https://www.enr-scvotes.org/SC/2024/general.csv',
      quote: 'Morgan Vance (REP, 2024)',
      observed_on: '2024-11-05',
      derived_inputs: ['sc-county-auditor|2024-11-05|general|'],
    });
    const corroboratingRow = partyRow({
      state: 'SC',
      tier: 'official_directory',
      party: 'republican',
      raw_party: 'Republican',
      source_url: 'https://scvotes.gov/officials/roster',
      quote: 'Morgan Vance (Republican)',
      observed_on: '2025-01-10',
    });

    for (const rows of [[derivedBallotRow], [derivedBallotRow, corroboratingRow]]) {
      const outcome = resolveOfficialParty(rows, { officePartisan: true });
      expect(outcome.status).toBe('resolved');
      if (outcome.status !== 'resolved') continue;
      const parsed = FieldMetaRowSchema.parse(outcome.proof);
      expect(parsed.confidence).toBe('low');
      expect(parsed.derived).toEqual({
        rule: 'result_winner',
        inputs: ['sc-county-auditor|2024-11-05|general|'],
      });
    }
  });
});
