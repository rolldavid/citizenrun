import { getTableColumns } from 'drizzle-orm';
import type { Table } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  campaignLinks,
  contactPoints,
  elections,
  electorContests,
  financeReportDeadlines,
  filingTracks,
  forms,
  officePayYears,
  officePowers,
  offices,
  results,
  searchSynonyms,
} from '../schema/civic.ts';
import { districtRegistrations, districts, jurisdictions } from '../schema/geo.ts';
import {
  candidacies,
  candidacyFilings,
  committeeMemberships,
  givenNameAliases,
  legislativeCommittees,
  officeholders,
  officePastTerms,
  people,
  personAliases,
  personFacts,
  unmatchedFilings,
} from '../schema/people.ts';
import { declarations } from '../schema/social.ts';
import { powers } from '../schema/reference.ts';
import { KEY_COLUMNS, LOADER_COLUMNS, RETIRING_TABLES, columnType } from './columns.ts';
import type { LoaderTable } from './columns.ts';

const TABLES: { readonly [T in LoaderTable]: Table } = {
  jurisdictions,
  districts,
  district_registrations: districtRegistrations,
  offices,
  office_powers: officePowers,
  office_pay_years: officePayYears,
  elections,
  filing_tracks: filingTracks,
  people,
  person_aliases: personAliases,
  given_name_aliases: givenNameAliases,
  officeholders,
  results,
  powers,
  search_synonyms: searchSynonyms,
  forms,
  elector_contests: electorContests,
  finance_report_deadlines: financeReportDeadlines,
  campaign_links: campaignLinks,
  legislative_committees: legislativeCommittees,
  contact_points: contactPoints,
  person_facts: personFacts,
  office_past_terms: officePastTerms,
  committee_memberships: committeeMemberships,
  candidacies,
  candidacy_filings: candidacyFilings,
  unmatched_filings: unmatchedFilings,
  declarations,
};

function columnNames(table: Table): string[] {
  return Object.values(getTableColumns(table)).map((column) => column.name);
}

const NEVER_RECORDED = [
  'claimed_by',
  'donate_url',
  'volunteer_url',
  'pending_links',
  'photo_pending_key',
  'overrides',
  'search',
  'geom',
  'geom_hash',
  'outline_svg',
  'outline_bbox',
  'label_point',
  'updated_at',
  'next_election_id',
  'next_filing_deadline',
  'completeness',
  'name_key',
  'merged_into',
  // The score columns of J-score.offices.
  'scale',
  'pivot',
  'term_factor',
  'ease',
  'ease_inputs',
  'ease_confidence',
  'entrenched',
  'decided_in',
  'votes_to_win',
  'votes_low',
  'votes_high',
  'votes_estimated',
  'effort',
  'rank_base',
  'pay_sort_cents',
  'pay_sort_basis',
  'term_pay_cents',
  'effective_hourly_cents',
  'pay_factor',
  'relevance_basis',
  'confidence_factor',
  'overall_base',
  'retention_only',
];

describe('the loader columns', () => {
  it('records the filing match writes with their keys', () => {
    expect(KEY_COLUMNS.candidacies).toEqual(['id']);
    expect(KEY_COLUMNS.candidacy_filings).toEqual(['filing_key']);
    expect(KEY_COLUMNS.unmatched_filings).toEqual(['id']);
    expect(KEY_COLUMNS.declarations).toEqual(['id']);
    expect(columnType('candidacy_filings', 'filing_key')).toBe('text');
    const names = (table: LoaderTable): string[] =>
      LOADER_COLUMNS[table].map((column) => column.name);
    expect(names('candidacies')).toEqual(['status', 'status_history']);
    expect(names('candidacy_filings')).toEqual([
      'status',
      'source_url',
      'last_seen_at',
      'gone_at',
      'missed_at',
    ]);
    expect(names('declarations')).toEqual(['ended_at']);
    expect(names('unmatched_filings')).toEqual([
      'filing_key',
      'kind',
      'source',
      'state',
      'raw',
      'reason',
      'suggested',
    ]);
    for (const table of ['candidacies', 'candidacy_filings', 'unmatched_filings'] as const) {
      expect(RETIRING_TABLES).not.toContain(table);
    }
    // A user id, a score or an admin's decision is never recorded.
    for (const name of ['user_id', 'match_confidence', 'decided_by', 'features', 'overrides']) {
      for (const table of ['candidacies', 'unmatched_filings', 'declarations'] as const) {
        expect(names(table), `${table}.${name}`).not.toContain(name);
      }
    }
  });

  it('every recorded column exists', () => {
    for (const [table, drizzleTable] of Object.entries(TABLES) as [LoaderTable, Table][]) {
      const names = columnNames(drizzleTable);
      for (const column of LOADER_COLUMNS[table]) {
        expect(names, `${table}.${column.name}`).toContain(column.name);
      }
      for (const key of KEY_COLUMNS[table]) {
        expect(names, `${table}.${key}`).toContain(key);
      }
    }
  });

  it('covers results, powers and search_synonyms with their key forms', () => {
    expect(Object.keys(TABLES)).toEqual(
      expect.arrayContaining(['results', 'powers', 'search_synonyms']),
    );
    expect(KEY_COLUMNS.results).toEqual(['id']);
    expect(KEY_COLUMNS.powers).toEqual(['id']);
    expect(KEY_COLUMNS.search_synonyms).toEqual(['term']);
    expect(columnType('powers', 'id')).toBe('text');
    expect(columnType('results', 'id')).toBe('uuid');
    expect(columnType('search_synonyms', 'term')).toBe('text');
    // The loader writes only phrases on powers: never search, name or description (T-powers).
    expect(LOADER_COLUMNS.powers.map((column) => column.name)).toEqual(['phrases']);
    expect(LOADER_COLUMNS.search_synonyms.map((column) => column.name)).toEqual(['expands_to']);
    expect(RETIRING_TABLES).not.toContain('results');
  });

  it('records every forms column but id and created_at', () => {
    expect(KEY_COLUMNS.forms).toEqual(['id']);
    expect(RETIRING_TABLES).not.toContain('forms');
    const recorded = LOADER_COLUMNS.forms.map((column) => column.name);
    expect(recorded).toHaveLength(14);
    expect([...recorded, 'id', 'created_at'].sort()).toEqual(columnNames(forms).sort());
  });

  it('records every elector contest column but id and created_at', () => {
    expect(KEY_COLUMNS.elector_contests).toEqual(['id']);
    expect(RETIRING_TABLES).not.toContain('elector_contests');
    const recorded = LOADER_COLUMNS.elector_contests.map((column) => column.name);
    expect(recorded).toHaveLength(17);
    expect([...recorded, 'id', 'created_at'].sort()).toEqual(columnNames(electorContests).sort());
    expect(columnType('elector_contests', 'candidates')).toBe('jsonb');
    expect(columnType('elector_contests', 'ballot_tracks')).toBe('jsonb');
    expect(columnType('elector_contests', 'electoral_votes')).toBe('int');
    expect(columnType('elector_contests', 'election_id')).toBe('uuid');
  });

  it('records every registration column but id and created_at, and retires the rows', () => {
    expect(KEY_COLUMNS.district_registrations).toEqual(['id']);
    expect(RETIRING_TABLES).toContain('district_registrations');
    const recorded = LOADER_COLUMNS.district_registrations.map((column) => column.name);
    expect(recorded).toHaveLength(10);
    expect([...recorded, 'id', 'created_at'].sort()).toEqual(
      columnNames(districtRegistrations).sort(),
    );
    expect(columnType('district_registrations', 'as_of')).toBe('date');
    expect(columnType('district_registrations', 'registered')).toBe('int');
    expect(columnType('district_registrations', 'active')).toBe('int');
    expect(columnType('district_registrations', 'district_id')).toBe('uuid');
    expect(columnType('district_registrations', 'checked_at')).toBe('timestamptz');
  });

  it('contact_points are keyed by id, retired and recorded whole (D-1125)', () => {
    expect(KEY_COLUMNS.contact_points).toEqual(['id']);
    expect(RETIRING_TABLES).toContain('contact_points');
    const recorded = LOADER_COLUMNS.contact_points.map((column) => column.name);
    expect(['id', ...recorded, 'created_at'].sort()).toEqual(columnNames(contactPoints).sort());
    expect(columnType('contact_points', 'checked_at')).toBe('date');
    expect(columnType('contact_points', 'office_type_id')).toBe('text');
  });

  it('records every pay year column but created_at, keyed by office, year and period, and deletes the rows', () => {
    expect(KEY_COLUMNS.office_pay_years).toEqual(['office_id', 'year', 'period']);
    expect(RETIRING_TABLES).not.toContain('office_pay_years');
    const recorded = LOADER_COLUMNS.office_pay_years.map((column) => column.name);
    expect(recorded).toHaveLength(8);
    expect([...recorded, 'created_at'].sort()).toEqual(columnNames(officePayYears).sort());
    expect(columnType('office_pay_years', 'office_id')).toBe('uuid');
    expect(columnType('office_pay_years', 'year')).toBe('int');
    expect(columnType('office_pay_years', 'period')).toBe('text');
    expect(columnType('office_pay_years', 'amount_cents')).toBe('bigint');
    expect(columnType('office_pay_years', 'checked_at')).toBe('timestamptz');
  });

  it('records the term end, its proof and the retention columns', () => {
    const holder = LOADER_COLUMNS.officeholders.map((column) => [column.name, column.type]);
    expect(holder).toEqual(
      expect.arrayContaining([
        ['term_end', 'date'],
        ['term_ended_on', 'date'],
        ['field_meta', 'jsonb'],
      ]),
    );
    const result = LOADER_COLUMNS.results.map((column) => [column.name, column.type]);
    expect(result).toEqual(
      expect.arrayContaining([
        ['yes_votes', 'int'],
        ['no_votes', 'int'],
        ['retained', 'bool'],
        ['takes_office_on', 'date'],
        ['takes_office_basis', 'text'],
      ]),
    );
  });

  it('records the pay maximum beside the pay columns', () => {
    const office = LOADER_COLUMNS.offices.map((column) => [column.name, column.type]);
    expect(office).toEqual(
      expect.arrayContaining([
        ['pay_change_note', 'text'],
        ['pay_max_cents', 'bigint'],
        ['pay_max_period', 'text'],
        ['pay_max_annual_cents', 'bigint'],
      ]),
    );
    expect(columnType('offices', 'pay_max_cents')).toBe('bigint');
    expect(columnType('offices', 'pay_max_period')).toBe('text');
    expect(columnType('offices', 'pay_max_annual_cents')).toBe('bigint');
  });

  it('records the pay minimum', () => {
    expect(columnType('offices', 'pay_min_cents')).toBe('bigint');
    expect(columnType('offices', 'pay_min_period')).toBe('text');
    expect(columnType('offices', 'pay_min_annual_cents')).toBe('bigint');
  });

  it('records whether the number of seats is known', () => {
    expect(columnType('offices', 'seats_known')).toBe('bool');
  });

  it('records the body-level record count of an office as an integer', () => {
    const office = LOADER_COLUMNS.offices.map((column) => [column.name, column.type]);
    expect(office).toContainEqual(['record_activity', 'int']);
    expect(columnType('offices', 'record_activity')).toBe('int');
  });

  it("records the government's full-time equivalent employment beside the budget", () => {
    const jurisdiction = LOADER_COLUMNS.jurisdictions.map((column) => [column.name, column.type]);
    expect(jurisdiction).toEqual(
      expect.arrayContaining([
        ['budget_year', 'int'],
        ['government_employees_fte', 'int'],
        ['government_employees_year', 'int'],
      ]),
    );
    expect(columnType('jurisdictions', 'government_employees_fte')).toBe('int');
    expect(columnType('jurisdictions', 'government_employees_year')).toBe('int');
  });

  it("records a government's last day and its successor", () => {
    expect(columnType('jurisdictions', 'ended_on')).toBe('date');
    expect(columnType('jurisdictions', 'successor_id')).toBe('uuid');
  });

  it("records the .gov name registered to a unit's county", () => {
    expect(columnType('jurisdictions', 'county_gov_site')).toBe('text');
  });

  it('records what a budget figure is', () => {
    expect(columnType('jurisdictions', 'budget_basis')).toBe('text');
  });

  it("records the proof of a person's party", () => {
    const person = LOADER_COLUMNS.people.map((column) => [column.name, column.type]);
    expect(person).toEqual(expect.arrayContaining([['field_meta', 'jsonb']]));
    expect(columnType('people', 'field_meta')).toBe('jsonb');
  });

  it('nothing private is recorded', () => {
    for (const table of Object.keys(TABLES) as LoaderTable[]) {
      const recorded = LOADER_COLUMNS[table].map((column) => column.name);
      for (const name of NEVER_RECORDED) {
        expect(recorded, `${table} records ${name}`).not.toContain(name);
      }
    }
    // The headline columns are derived by L-headline-deadline, so a revert recomputes them.
    const electionColumns = LOADER_COLUMNS.elections.map((column) => column.name);
    for (const name of [
      'filing_opens',
      'filing_deadline',
      'filing_deadline_time',
      'petition_due',
      'deadline_basis',
    ]) {
      expect(electionColumns).not.toContain(name);
    }
  });

  it('records every finance report and campaign link column but id, and retires their rows', () => {
    for (const [table, drizzleTable] of [
      ['finance_report_deadlines', financeReportDeadlines],
      ['campaign_links', campaignLinks],
    ] as const) {
      expect(KEY_COLUMNS[table]).toEqual(['id']);
      expect(RETIRING_TABLES).toContain(table);
      const recorded = LOADER_COLUMNS[table].map((column) => column.name);
      expect([...recorded, 'id'].sort()).toEqual(columnNames(drizzleTable).sort());
    }
    expect(columnType('finance_report_deadlines', 'office_type_ids')).toBe('text[]');
    expect(columnType('finance_report_deadlines', 'calendar_agrees')).toBe('bool');
    expect(columnType('campaign_links', 'person_id')).toBe('uuid');
    expect(columnType('campaign_links', 'reachable')).toBe('bool');
  });

  it('records no column twice and keeps the key columns of the retiring tables', () => {
    for (const table of Object.keys(TABLES) as LoaderTable[]) {
      const recorded = LOADER_COLUMNS[table].map((column) => column.name);
      expect(new Set(recorded).size).toBe(recorded.length);
    }
    for (const table of RETIRING_TABLES) {
      const recorded = LOADER_COLUMNS[table].map((column) => column.name);
      expect(recorded).toContain('source_key');
      expect(recorded).toContain('retired_at');
      expect(KEY_COLUMNS[table]).toEqual(['id']);
    }
    expect(LOADER_COLUMNS.person_aliases).toEqual([]);
  });
});
