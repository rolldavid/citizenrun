import { describe, expect, it } from 'vitest';
import { passRows, buildFiles, fixtureRows, fundingFiles } from './bundle-testing.ts';
import type { MoneyRows, PreviousBundle } from './bundle-rows.ts';
import { citedFileNumbers, moneyFilingsFrom } from './bundle-write.ts';
import {
  GATE_10_NO_LINKS,
  checkMoneyGates,
  gate01,
  gate02,
  gate03,
  gate05,
  gate07,
  gate08,
  gate09,
  gate10,
  gate11,
  gate12,
  gate14,
  holdExpected,
  personalDataCheck,
  privateFieldNames,
  readerSelftestCheck,
  topicReferencesCheck,
} from './gates.ts';
import type { GateContext } from './gates.ts';
import { FilingFactSchema, RawCheckLineSchema } from './types.ts';
import type { BEntityTopicLink, BIssueMoneyList } from './topics.ts';
import type { BDonorEntity, BMoneyFiler, BMoneyReceipt } from './types.ts';

const NOW = '2026-12-04T12:00:00.000Z';
const FACTS = fixtureRows('pass', 'filing_facts').map((row) => FilingFactSchema.parse(row));

/** The rows as the bundle writer gates them: with the cited filings. */
function finalRows(rows: MoneyRows = passRows()): MoneyRows {
  return {
    ...rows,
    money_filings: moneyFilingsFrom(
      FACTS,
      citedFileNumbers({ receipts: rows.money_receipts, filers: rows.money_filers }),
      NOW,
    ),
  };
}

function withFiles(files: Record<string, unknown[]>): MoneyRows {
  return finalRows({ ...passRows(), ...(files as Partial<MoneyRows>) });
}

const CTX: GateContext = { currentOfficeholders: [], previous: null, files: fundingFiles() };

function failing(rows: MoneyRows, ctx: GateContext = CTX): string[] {
  return checkMoneyGates(rows, ctx)
    .filter((gate) => !gate.passed)
    .map((gate) => gate.name);
}

const R1 = 'fec:2026:C99999201:C99999101:direct';
const R2 = 'fec:2026:C99999201:C99999102:earmarked_through';
const R3 = 'fec:2026:H6ZZ01001:C99999103:ie_oppose:general';

function receipt(rows: MoneyRows, key: string): BMoneyReceipt {
  const found = rows.money_receipts.find((row) => row.source_key === key);
  if (found === undefined) throw new Error(`no fixture row ${key}`);
  return found;
}

function filer(rows: MoneyRows, key: string): BMoneyFiler {
  const found = rows.money_filers.find((row) => row.source_key === key);
  if (found === undefined) throw new Error(`no fixture filer ${key}`);
  return found;
}

describe('checkMoneyGates on the passing fixture', () => {
  it('passes gates 1 to 14, in order', () => {
    const gates = checkMoneyGates(finalRows(), CTX);
    expect(gates.map((gate) => gate.name)).toEqual([
      'money_gate_01',
      'money_gate_02',
      'money_gate_03',
      'money_gate_04',
      'money_gate_05',
      'money_gate_06',
      'money_gate_07',
      'money_gate_08',
      'money_gate_09',
      'money_gate_10',
      'money_gate_11',
      'money_gate_12',
      'money_gate_13',
      'money_gate_14',
    ]);
    expect(gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(gates[13]).toEqual({
      name: 'money_gate_14',
      passed: true,
      detail: 'no_previous_bundle',
    });
  });

  it('runs money_gate_10 over the two listed fixture links and passes', () => {
    const rows = finalRows();
    expect(rows.entity_topic_links).toHaveLength(2);
    const gate = checkMoneyGates(rows, CTX).find((g) => g.name === 'money_gate_10');
    expect(gate).toEqual({ name: 'money_gate_10', passed: true, detail: 'checked 2 rows' });
  });
});

describe('each variant breaks exactly its gate', () => {
  const VARIANTS = [
    ['01', 'money_receipts'],
    ['02', 'money_receipts'],
    ['03', 'money_filers'],
    ['04', 'donor_entities'],
    ['05', 'money_receipts'],
    ['06', 'money_receipts'],
    ['07', 'money_receipts'],
    ['08', 'donor_entity_names'],
    ['09', 'donor_entities'],
    ['11', 'money_scopes'],
    ['12', 'money_person_cycles'],
    ['13', 'money_comparisons'],
  ] as const;

  it.each(VARIANTS)('money_gate_%s fails alone', (nn, file) => {
    const rows = withFiles(buildFiles({ nn, file }));
    // The gate 09 variant makes the listed committee of a fixture topic link a platform, which
    // money_gate_10 refuses as well (a platform is never listed).
    expect(failing(rows)).toEqual(
      nn === '09' ? ['money_gate_09', 'money_gate_10'] : [`money_gate_${nn}`],
    );
  });

  it("names the failing row's key in the detail, never its content", () => {
    const rows = withFiles(buildFiles({ nn: '01', file: 'money_receipts' }));
    const gate = checkMoneyGates(rows, CTX).find((g) => g.name === 'money_gate_01');
    expect(gate?.detail).toContain(R1);
    expect(gate?.detail).not.toContain('example.org');
  });

  it('gate 11 names the scope with its topic lines live', () => {
    const rows = withFiles(buildFiles({ nn: '11', file: 'money_scopes' }));
    const gate = checkMoneyGates(rows, CTX).find((g) => g.name === 'money_gate_11');
    expect(gate).toMatchObject({ passed: false });
    expect(gate?.detail).toContain('federal');
  });
});

describe('the boundaries', () => {
  it('gate 3: a complete filer at exactly 0.1% passes and one cent above fails', () => {
    const rows = finalRows();
    const f = filer(rows, 'fec:C99999101|2026');
    f.line23_summary_cents = 1_000_000;
    f.line23_itemised_cents = 1_001_000;
    expect(gate03(rows).passed).toBe(true);
    f.line23_itemised_cents = 1_001_001;
    expect(gate03(rows).passed).toBe(false);
    f.line23_itemised_cents = 999_000;
    expect(gate03(rows).passed).toBe(true);
    f.line23_itemised_cents = 998_999;
    expect(gate03(rows).passed).toBe(false);
  });

  it('gate 3: a complete filer or spending status with a null summary or itemised figure fails', () => {
    for (const field of ['line23_summary_cents', 'line23_itemised_cents'] as const) {
      const rows = finalRows();
      filer(rows, 'fec:C99999101|2026')[field] = null;
      expect(gate03(rows).passed, field).toBe(false);
    }
    for (const field of ['ie_summary_cents', 'ie_itemised_cents'] as const) {
      const rows = finalRows();
      filer(rows, 'fec:C99999103|2026')[field] = null;
      expect(gate03(rows).passed, field).toBe(false);
    }
  });

  it('gate 3: a reconciled filing within its recorded tolerance passes and beyond it fails', () => {
    const rows = finalRows();
    const f = filer(rows, 'fec:C99999102|2026');
    const filing = f.raw_filings?.[0];
    if (filing === undefined) throw new Error('fixture has a raw filing');
    f.tolerance_bp = 10; // 0.1% of 1,234,500 cents is 1,234.5
    filing.line23_cents = 1_234_500 + 1_234;
    expect(gate03(rows).passed).toBe(true);
    filing.line23_cents = 1_234_500 + 1_236;
    expect(gate03(rows).passed).toBe(false);
  });

  it('gate 5: $50,000,000.00 passes and one cent more fails', () => {
    const rows = finalRows();
    receipt(rows, R3).max_single_cents = 5_000_000_000;
    expect(gate05(rows).passed).toBe(true);
    receipt(rows, R3).max_single_cents = 5_000_000_001;
    expect(gate05(rows).passed).toBe(false);
  });

  it('gate 7: an earmarked count of 5 passes and 4 fails', () => {
    const rows = finalRows();
    receipt(rows, R2).count = 5;
    expect(gate07(rows).passed).toBe(true);
    receipt(rows, R2).count = 4;
    expect(gate07(rows).passed).toBe(false);
  });

  it('gate 7: a small group row with an amount or any link but the committee page fails', () => {
    const rows = finalRows();
    const row = receipt(rows, R2);
    Object.assign(row, {
      amount_net_cents: null,
      gross_cents: null,
      voids_cents: null,
      refunds_cents: null,
      voids_unloaded_cents: null,
      count: null,
      count_kind: 'none',
      small_group: true,
      source_files: null,
      source_url: 'https://www.fec.gov/data/committee/C99999102/?cycle=2026',
    });
    expect(gate07(rows).passed).toBe(true);
    row.source_url = 'https://docquery.fec.gov/cgi-bin/forms/C99999102/1000002/';
    expect(gate07(rows).passed).toBe(false);
  });

  it('gate 14: a 5.0% fall gives hold_expected false and a 5.1% fall gives true; it always passes', () => {
    expect(holdExpected(950, 1000)).toBe(false);
    expect(holdExpected(949, 1000)).toBe(true);
    const base = receipt(finalRows(), 'fec:2024:C99999201:C99999101:direct');
    const copies = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...base,
        source_key: `${base.source_key}:${String(i)}`,
      }));
    const previous = (n: number): PreviousBundle =>
      ({
        version: '20261127T120000Z-money',
        created_at: '2026-11-27T12:00:00.000Z',
        manifest: null,
        rows: {
          donor_entities: [],
          entity_links: [],
          money_receipts: copies(n),
          label_changes: [],
        },
      }) as unknown as PreviousBundle;
    for (const [staged, hold] of [
      [950, false],
      [949, true],
    ] as const) {
      const rows = { ...finalRows(), money_receipts: copies(staged) };
      const gate = gate14(rows, previous(1000));
      expect(gate.passed).toBe(true);
      const detail = JSON.parse(gate.detail) as { hold_expected: boolean; cycles: unknown[] };
      expect(detail.hold_expected).toBe(hold);
      expect(detail.cycles).toEqual([
        { scope: 'federal', cycle: 2024, staged, previous: 1000, hold_expected: hold },
      ]);
    }
  });
});

describe('the other checks', () => {
  it('personal_data names the file, key and field of a hit, never the value', () => {
    const rows = finalRows();
    const entity = rows.donor_entities.find((e) => e.source_key === 'fec:C99999101');
    if (entity === undefined) throw new Error('fixture entity');
    entity.name_as_filed = 'Fixture Action PAC 100 Main Street';
    const check = personalDataCheck(rows);
    expect(check.passed).toBe(false);
    expect(check.detail).toContain('donor_entities fec:C99999101 name_as_filed');
    expect(check.detail).not.toContain('Main Street');
    expect(failing(rows)).toContain('money_gate_08');
  });

  it('fec_reader_selftest passes and lists the reader faults', () => {
    const lines = fixtureRows('pass', 'checks_2026').map((row) => RawCheckLineSchema.parse(row));
    const check = readerSelftestCheck(lines);
    expect(check.passed).toBe(true);
    const detail = JSON.parse(check.detail) as Record<string, unknown>;
    expect(detail).toMatchObject({
      committees: 2,
      filings: 1,
      outcomes: { reconciled: 1, reader_error: 1 },
      faults: 1,
      fault_committees: ['C99999104:2026'],
    });
  });

  it('no money schema has a field named for a transaction id, memo, purpose or lobbyist name', () => {
    expect(privateFieldNames()).toEqual([]);
  });

  it('gate 13 recomputes with the same builder: a changed median or a missing row fails', () => {
    const rows = finalRows();
    rows.money_comparisons = rows.money_comparisons.filter(
      (c) => c.source_key !== 'fec:C99999103|2026|ie_oppose|all',
    );
    expect(failing(rows)).toEqual(['money_gate_13']);
  });
});

// Hand-made topic rows on fixture committees (the C99999xxx range): rule P's gates.
const IDENTITY_TERMS = [
  'ISRAELI',
  'PALESTINIAN',
  'JEWISH',
  'ARAB',
  'MUSLIM',
  'IRANIAN',
  'LEBANESE',
];
const ISSUES = [
  'rent-housing',
  'utility-bills',
  'data-centers-ai',
  'climate',
  'corporate-subsidies',
  'property-taxes',
  'wages-workers',
  'policing-justice',
  'healthcare',
  'medicare-for-all',
  'schools',
  'water-land',
  'transit',
  'voting-access',
  'money-in-politics',
  'nominations',
  'public-money',
  'defund-israel',
  'foreign-wars',
];
const TOPIC_CTX: GateContext = { ...CTX, identityTerms: IDENTITY_TERMS, issueIds: ISSUES };

function entity(id: string, name: string, over: Partial<BDonorEntity> = {}): BDonorEntity {
  const base = passRows().donor_entities[0];
  if (base === undefined) throw new Error('no fixture entity');
  return {
    ...base,
    source_key: `fec:${id}`,
    fec_committee_id: id,
    name_as_filed: name,
    display_name: null,
    display_name_on: null,
    ...over,
  };
}

function nameLink(
  id: string,
  term: string,
  over: Partial<BEntityTopicLink> = {},
): BEntityTopicLink {
  return {
    source_key: `fec:${id}|defund-israel`,
    entity_key: `fec:${id}`,
    issue_id: 'defund-israel',
    basis: 'name',
    term,
    quote: null,
    quote_url: null,
    quote_read_on: null,
    saved_copy_sha256: null,
    connected_org_name: null,
    connected_org_source: null,
    status: 'listed',
    method: 'term_scan',
    reviewed_on: '2026-11-20',
    ...over,
  };
}

function topicRows(entities: BDonorEntity[], links: BEntityTopicLink[]): MoneyRows {
  const rows = finalRows();
  return {
    ...rows,
    donor_entities: [...rows.donor_entities, ...entities],
    entity_topic_links: links,
  };
}

function gate10Of(rows: MoneyRows) {
  return gate10(rows, IDENTITY_TERMS);
}

function list(issueId: string, over: Partial<BIssueMoneyList> = {}): BIssueMoneyList {
  return {
    source_key: issueId,
    issue_id: issueId,
    subject: `Fixture subject of ${issueId}`,
    scan_terms: ['FIXTURE'],
    exclusions: [],
    queued_count: 0,
    listed_count: 0,
    rejected_count: 0,
    equal_treatment: null,
    approved_on: '2026-11-25',
    rubric_version: '2026.1',
    checked_at: NOW,
    ...over,
  };
}

/** The passing rows with topic lines live for `federal` and the given issue lists. */
function liveRows(lists: BIssueMoneyList[], live = true): MoneyRows {
  const rows = finalRows();
  return {
    ...rows,
    money_scopes: rows.money_scopes.map((scope) => ({ ...scope, topic_lines_live: live })),
    issue_money_lists: lists,
  };
}

const closedLists = () => ISSUES.map((id) => list(id));

describe('money_gate_10 (rule P)', () => {
  it('gate 10 passes with no topic links', () => {
    expect(gate10Of({ ...finalRows(), entity_topic_links: [] })).toEqual({
      name: 'money_gate_10',
      passed: true,
      detail: GATE_10_NO_LINKS,
    });
    expect(GATE_10_NO_LINKS).toBe('no topic links');
  });

  it('gate 10 refuses an identity term as a name basis', () => {
    const link = nameLink('C99999501', 'ISRAELI');
    const rows = topicRows([entity('C99999501', 'FIXTURE ISRAELI AMERICAN PAC')], [link]);
    const gate = gate10Of(rows);
    expect(gate.passed).toBe(false);
    expect(gate.detail).toContain(link.source_key);
    // The same term outside the identity list is contained in the name and passes.
    expect(gate10(rows, []).passed).toBe(true);
  });

  it("gate 10 refuses a name term absent from the committee's names", () => {
    const link = nameLink('C99999502', 'PALESTINE');
    const gate = gate10Of(topicRows([entity('C99999502', 'FIXTURE ISRAEL POLICY PAC')], [link]));
    expect(gate.passed).toBe(false);
    expect(gate.detail).toContain(link.source_key);
    const named = nameLink('C99999502', 'ISRAEL');
    expect(
      gate10Of(topicRows([entity('C99999502', 'FIXTURE ISRAEL POLICY PAC')], [named])).passed,
    ).toBe(true);
  });

  it('gate 10 accepts a name term contained only in a filed spelling, never inside a longer word', () => {
    const rows = topicRows(
      [entity('C99999503', 'FIXTURE AMERICA PAC')],
      [nameLink('C99999503', 'ISRAEL')],
    );
    expect(gate10Of(rows).passed).toBe(false);
    const spelled = {
      ...rows,
      donor_entity_names: [
        ...rows.donor_entity_names,
        {
          source_key: 'fec:C99999503|FIXTURE PRO-ISRAEL AMERICA PAC',
          entity_key: 'fec:C99999503',
          spelling: 'FIXTURE PRO-ISRAEL AMERICA PAC',
          source: 'fec_master' as const,
        },
      ],
    };
    expect(gate10Of(spelled).passed).toBe(true);
    const longer = topicRows(
      [entity('C99999504', 'FIXTURE ISRAELI COALITION PAC')],
      [nameLink('C99999504', 'ISRAEL')],
    );
    expect(gate10(longer, []).passed).toBe(false);
  });

  it('gate 10 refuses listed party, candidate, leadership and platform committees', () => {
    const entities = [
      entity('C99999511', 'FIXTURE ISRAEL PARTY COMMITTEE', { fec_committee_type: 'Y' }),
      entity('C99999512', 'FIXTURE ISRAEL FOR CONGRESS', { fec_committee_type: 'H' }),
      entity('C99999513', 'FIXTURE ISRAEL LEADERSHIP PAC', { fec_designation: 'D' }),
      entity('C99999514', 'FIXTURE ISRAEL GIVING PLATFORM', {
        is_platform: true,
        platform_basis: 'own_words',
      }),
    ];
    const links = ['C99999511', 'C99999512', 'C99999513', 'C99999514'].map((id) =>
      nameLink(id, 'ISRAEL'),
    );
    const gate = gate10Of(topicRows(entities, links));
    expect(gate.passed).toBe(false);
    expect(gate.detail.startsWith('4 failing of 4')).toBe(true);
    for (const link of links) expect(gate.detail).toContain(link.source_key);
  });

  it('gate 10 lets a withdrawn party committee row pass', () => {
    const rows = topicRows(
      [entity('C99999511', 'FIXTURE ISRAEL PARTY COMMITTEE', { fec_committee_type: 'Y' })],
      [nameLink('C99999511', 'ISRAEL', { status: 'withdrawn' })],
    );
    expect(gate10Of(rows).passed).toBe(true);
  });

  it('gate 10 refuses an own-words row without its saved copy', () => {
    const quote = 'Fixture words about a fixture cause.';
    const own = nameLink('C99999521', 'ISRAEL', {
      basis: 'own_statement',
      term: null,
      quote,
      quote_url: 'https://fixture-own.example.test/about',
      quote_read_on: '2026-11-18',
      saved_copy_sha256: null,
    });
    const gate = gate10Of(topicRows([entity('C99999521', 'FIXTURE CAUSE PAC')], [own]));
    expect(gate.passed).toBe(false);
    expect(gate.detail).toContain(own.source_key);
    expect(gate.detail).not.toContain(quote);
    const connected = {
      ...own,
      basis: 'connected_org_statement' as const,
      saved_copy_sha256: 'a'.repeat(64),
    };
    expect(
      gate10Of(topicRows([entity('C99999521', 'FIXTURE CAUSE PAC')], [connected])).passed,
    ).toBe(false);
  });
});

describe('money_gate_11 and money_gate_12 with topic lines', () => {
  const gate11Of = (rows: MoneyRows) => gate11(rows, ISSUES);

  it('gate 11 refuses a live flag with a queued committee', () => {
    const lists = closedLists().map((l) =>
      l.issue_id === 'climate' ? { ...l, queued_count: 1 } : l,
    );
    const gate = gate11Of(liveRows(lists));
    expect(gate.passed).toBe(false);
    expect(gate.detail).toContain('federal');
  });

  it('gate 11 refuses a live flag with 18 of 19 issues', () => {
    expect(gate11Of(liveRows(closedLists().slice(1))).passed).toBe(false);
    expect(gate11Of(liveRows([])).passed).toBe(false);
  });

  it('gate 11 refuses a live flag with an unapproved block', () => {
    const lists = closedLists().map((l) =>
      l.issue_id === 'transit' ? { ...l, approved_on: null } : l,
    );
    expect(gate11Of(liveRows(lists)).passed).toBe(false);
  });

  it('gate 11 passes a live flag when every queue is closed and every block approved', () => {
    expect(gate11Of(liveRows(closedLists()))).toMatchObject({ passed: true });
    expect(failing(liveRows(closedLists()), TOPIC_CTX)).toEqual([]);
  });

  it('gate 11 passes any queue state while the flag is off', () => {
    const open = closedLists()
      .slice(2)
      .map((l) => ({ ...l, queued_count: 4, approved_on: null }));
    expect(gate11Of(liveRows(open, false)).passed).toBe(true);
  });

  it('gate 11 refuses a live state scope with no topics match date or a federal scope that is off', () => {
    const rows = liveRows(closedLists());
    const federal = rows.money_scopes[0];
    if (federal === undefined) throw new Error('no fixture scope');
    const state = { ...federal, source_key: 'NC', scope: 'NC', topics_matched_on: null };
    expect(gate11Of({ ...rows, money_scopes: [federal, state] }).detail).toContain('NC');
    const matched = { ...state, topics_matched_on: '2026-11-30' };
    expect(gate11Of({ ...rows, money_scopes: [federal, matched] }).passed).toBe(true);
    expect(
      gate11Of({ ...rows, money_scopes: [{ ...federal, topic_lines_live: false }, matched] })
        .passed,
    ).toBe(false);
  });

  it('gate 12 rejects a covered and an uncovered candidate in one race with topic lines live', () => {
    const rows = liveRows(closedLists());
    const [covered] = rows.money_person_cycles.filter((p) => p.cycle === 2026);
    if (covered === undefined) throw new Error('no fixture person cycle');
    const race = 'us-house-zz-01|2026-11-03|general|';
    const other = {
      ...covered,
      source_key: 'bioguide:Z000002|federal|2026',
      person_key: 'bioguide:Z000002',
      linked_committees: [],
      candidate_ids: [],
      coverage: 'no_committee_link' as const,
      election_key: race,
    };
    const raced = {
      ...rows,
      money_person_cycles: [
        ...rows.money_person_cycles.map((p) => (p === covered ? { ...p, election_key: race } : p)),
        other,
      ],
    };
    const gate = gate12(raced);
    expect(gate.passed).toBe(false);
    expect(gate.detail).toContain('bioguide:Z000002|federal|2026');
    expect(failing(raced, TOPIC_CTX)).toEqual(['money_gate_12']);
  });
});

describe('topic_references', () => {
  it('passes the fixture links and fails a dangling entity, an unknown issue and an issue twice', () => {
    const rows = finalRows();
    const keys = new Set(rows.donor_entities.map((e) => e.source_key));
    expect(
      topicReferencesCheck(rows.entity_topic_links, keys, rows.issue_money_lists, ISSUES).passed,
    ).toBe(true);
    const dangling = nameLink('C99999599', 'ISRAEL');
    const check = topicReferencesCheck(
      [...rows.entity_topic_links, dangling],
      keys,
      [...rows.issue_money_lists, list('climate'), list('not-an-issue')],
      ISSUES,
    );
    expect(check.name).toBe('topic_references');
    expect(check.passed).toBe(false);
    expect(check.detail).toContain(dangling.source_key);
    expect(check.detail).toContain('issue_money_lists:climate');
    expect(check.detail).toContain('issue_money_lists:not-an-issue');
  });
});

function bundledRow(over: Partial<BMoneyReceipt> = {}): BMoneyReceipt {
  const base = receipt(finalRows(), R1);
  return {
    ...base,
    source_key: 'fec:2026:C99999201:C99999101:bundled_3l',
    channel: 'bundled_3l',
    built_from: 'raw_form3l',
    earmark_text: false,
    amount_net_cents: 500_000,
    gross_cents: 500_000,
    voids_cents: 0,
    refunds_cents: 0,
    refund_source: null,
    count: null,
    count_kind: 'none',
    small_group: false,
    source_files: [1000001],
    source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99999201/1000001/',
    filer_status: 'complete',
    ...over,
  };
}

describe('Form 3L and platform totals in the money gates', () => {
  it('a bundled_3l row whose bundler has no filer row for its period fails money_gate_01', () => {
    const rows = finalRows();
    const withRow = { ...rows, money_receipts: [...rows.money_receipts, bundledRow()] };
    expect(gate01(withRow).passed).toBe(true);
    const missingFiler = {
      ...withRow,
      money_filers: withRow.money_filers.filter((f) => f.source_key !== 'fec:C99999101|2026'),
    };
    const gate = gate01(missingFiler);
    expect(gate.passed).toBe(false);
    expect(gate.detail).toContain('fec:2026:C99999201:C99999101:bundled_3l');
  });

  it("a bundled_3l row whose filer_status differs from the bundler's line23_status fails money_gate_02", () => {
    const rows = finalRows();
    const mismatched = bundledRow({ filer_status: 'lagging' });
    const withRow = { ...rows, money_receipts: [...rows.money_receipts, mismatched] };
    const gate = gate02(withRow);
    expect(gate.passed).toBe(false);
    expect(gate.detail).toContain(mismatched.source_key);
    const matched = { ...rows, money_receipts: [...rows.money_receipts, bundledRow()] };
    expect(gate02(matched).passed).toBe(true);
  });

  it('two bundled_3l rows for one recipient, bundler and period fail money_gate_05', () => {
    const rows = finalRows();
    const first = bundledRow();
    const second = bundledRow({ source_key: 'fec:2026:C99999201:C99999101:bundled_3l:dup' });
    const gate = gate05({ ...rows, money_receipts: [...rows.money_receipts, first, second] });
    expect(gate.passed).toBe(false);
    expect(gate.detail).toContain(first.source_key);
    expect(gate.detail).toContain(second.source_key);
  });

  it('form3l_lobbyist_count 4 fails money_gate_07, and cents with a null count fails it', () => {
    const rows = finalRows();
    const cycle = rows.money_person_cycles[0];
    if (cycle === undefined) throw new Error('no fixture person cycle');
    cycle.form3l_lobbyist_count = 5;
    cycle.form3l_lobbyist_cents = 500_000;
    expect(gate07(rows).passed).toBe(true);

    cycle.form3l_lobbyist_count = 4;
    const countFour = gate07(rows);
    expect(countFour.passed).toBe(false);
    expect(countFour.detail).toContain(cycle.source_key);

    cycle.form3l_lobbyist_count = null;
    cycle.form3l_lobbyist_cents = 500_000;
    const nullCount = gate07(rows);
    expect(nullCount.passed).toBe(false);
    expect(nullCount.detail).toContain(cycle.source_key);
  });

  it('a platform_totals entry with contribution_count 4 fails money_gate_07', () => {
    const rows = finalRows();
    const cycle = rows.money_person_cycles[0];
    if (cycle === undefined) throw new Error('no fixture person cycle');
    cycle.platform_totals = [
      { entity_key: 'fec:C99999801', amount_cents: 250_000, contribution_count: 5 },
    ];
    expect(gate07(rows).passed).toBe(true);
    cycle.platform_totals = [
      { entity_key: 'fec:C99999801', amount_cents: 250_000, contribution_count: 4 },
    ];
    const gate = gate07(rows);
    expect(gate.passed).toBe(false);
    expect(gate.detail).toContain(`${cycle.source_key}|fec:C99999801`);
    expect(gate.detail).not.toContain('250000');
  });

  it('a platform_totals entry whose entity_key is not a staged entity with is_platform true fails money_gate_09, and one whose entity is flagged passes', () => {
    const rows = finalRows();
    const cycle = rows.money_person_cycles[0];
    if (cycle === undefined) throw new Error('no fixture person cycle');
    cycle.platform_totals = [
      { entity_key: 'fec:C99999801', amount_cents: 300_000, contribution_count: 6 },
    ];
    // Absent from donor_entities -> fails money_gate_09.
    const absent = gate09(rows);
    expect(absent.passed).toBe(false);
    expect(absent.detail).toContain(`${cycle.source_key}|fec:C99999801`);
    expect(absent.detail).not.toContain('300000');

    // Present in donor_entities with is_platform false -> still fails money_gate_09.
    const unflagged = {
      ...rows,
      donor_entities: [
        ...rows.donor_entities,
        entity('C99999801', 'FIXTURE PLATFORM PAC', { is_platform: false }),
      ],
    };
    expect(gate09(unflagged).passed).toBe(false);

    // Flagged is_platform true -> passes money_gate_09 (and has no money_receipts row).
    const flagged = {
      ...rows,
      donor_entities: [
        ...rows.donor_entities,
        entity('C99999801', 'FIXTURE PLATFORM PAC', {
          is_platform: true,
          platform_basis: 'recipient_count',
        }),
      ],
    };
    expect(gate09(flagged).passed).toBe(true);
  });
});

// Hand-made state rows beside the federal passing set: one reviewed ZZ donor, a state filer's link,
// one state_direct row, its person cycle and the ZZ scope; and the same in scope LA by name match.
const ZZ_PERSON = 'openstates:ocd-person/zz-fixture-0001';
const ZZ_DONOR = 'state:ZZ:fixture-builders-association';
const ZZ_ROW = `ZZ:2026:ZZ-F-100:${ZZ_DONOR}:state_direct`;

function stateRows(
  state: 'ZZ' | 'LA' = 'ZZ',
  method: 'state_rule' | 'name_match' = 'state_rule',
): MoneyRows {
  const rows = finalRows();
  const [federal] = rows.money_scopes;
  const [entity] = rows.donor_entities;
  const link = rows.finance_filer_links.find((l) => l.filer_kind === 'fec_committee');
  const row = receipt(rows, R1);
  const [cycle] = rows.money_person_cycles;
  if (federal === undefined || entity === undefined || link === undefined || cycle === undefined) {
    throw new Error('no fixture rows');
  }
  const donor = ZZ_DONOR.replace('ZZ', state);
  const filerId = `${state}-F-100`;
  const personKey = ZZ_PERSON.replace('zz-', `${state.toLowerCase()}-`);
  const scope = {
    ...federal,
    source_key: state,
    scope: state,
    window_rule: 'latest_campaign' as const,
    rule_m: null,
    official_hosts: ['fixture.example'],
    state_site_url: 'https://fixture.example/search',
  };
  const stateLink = {
    ...link,
    source_key: `${personKey}|${state}:${filerId}|2026`,
    person_key: personKey,
    scope: state,
    cycle: 2026,
    filer_kind: 'state_filer' as const,
    fec_candidate_id: null,
    fec_committee_id: null,
    state_filer_id: filerId,
    committee_name: 'Andrew Fixture',
    fec_committee_type: null,
    fec_designation: null,
    campaign_group: null,
    method,
    reviewed_on: method === 'state_rule' ? '2026-05-01' : null,
  };
  const stateRow: BMoneyReceipt = {
    ...row,
    source_key: ZZ_ROW.replace(/ZZ/g, state),
    scope: state,
    cycle: 2026,
    committee_id: null,
    recipient_committee_id: null,
    state_filer_id: filerId,
    entity_key: donor,
    channel: 'state_direct',
    source_files: null,
    source_url: 'https://fixture.example/report/R100-3',
    filer_status: 'complete',
    matched_by_name: method === 'name_match',
  };
  const stateCycle = {
    ...cycle,
    source_key: `${personKey}|${state}|2026`,
    person_key: personKey,
    scope: state,
    cycle: 2026,
    election_key: null,
    linked_committees: [{ filer_id: filerId, link_kind: 'campaign' as const }],
    candidate_ids: [],
    coverage: 'covered' as const,
  };
  return {
    ...rows,
    money_scopes: [...rows.money_scopes, scope],
    donor_entities: [...rows.donor_entities, { ...entity, source_key: donor }],
    finance_filer_links: [...rows.finance_filer_links, stateLink],
    money_receipts: [...rows.money_receipts, stateRow],
    money_person_cycles: [...rows.money_person_cycles, stateCycle],
  };
}

function changeRow(rows: MoneyRows, key: string, change: Partial<BMoneyReceipt>): MoneyRows {
  return {
    ...rows,
    money_receipts: rows.money_receipts.map((r) =>
      r.source_key === key ? { ...r, ...change } : r,
    ),
  };
}

describe('finance gate receipt index', () => {
  it('checks every matching person on the same fiscal identity and rejects a stale index', () => {
    const rows = stateRows();
    const link = rows.finance_filer_links.find((l) => l.filer_kind === 'state_filer');
    if (!link) throw Error('missing fixture');
    const other = { ...link, person_key: 'fixture-other-person' };
    expect(gate12(rows).passed).toBe(true);
    rows.finance_filer_links.push({ ...other, cycle: other.cycle + 2 }, { ...other, scope: 'NY' });
    expect(gate12(rows).passed).toBe(true);
    rows.finance_filer_links.push(other);
    expect(gate12(rows).passed).toBe(false);
    rows.finance_filer_links.reverse();
    expect(gate12(rows).passed).toBe(false);
    expect(gate01(rows).passed).toBe(true);
    rows.finance_filer_links.splice(
      0,
      rows.finance_filer_links.length,
      ...rows.finance_filer_links.filter(
        (l) => l.filer_kind !== 'state_filer' || l.scope !== link.scope || l.cycle !== link.cycle,
      ),
    );
    expect(gate01(rows).passed).toBe(false);
  });
  it('must not let another link type or an invalid designation confirm a recipient', () => {
    const rows = passRows();
    const link = rows.finance_filer_links.find((l) => l.filer_kind === 'fec_committee');
    if (!link) throw Error('missing fixture');
    const changed = {
      ...rows,
      finance_filer_links: rows.finance_filer_links.map((l) =>
        l.filer_kind === 'fec_committee' ? { ...l, fec_designation: null } : l,
      ),
    };
    const result = gate01(changed);
    expect(result.passed).toBe(false);
    expect(result.detail).toContain(
      rows.money_receipts.find((r) => r.channel === 'direct')?.source_key,
    );
  });
});

describe('state rows in the money gates', () => {
  it('a state_direct row with no money_filers row, a state link, null source_files and an official host passes gates 01, 02, 05 and 12', () => {
    for (const rows of [stateRows(), stateRows('LA', 'name_match')]) {
      expect(rows.money_filers.some((f) => f.entity_key.startsWith('state:'))).toBe(false);
      for (const result of [gate01(rows), gate02(rows), gate05(rows), gate12(rows)]) {
        expect(result, result.name).toMatchObject({ passed: true });
      }
    }
  });

  it('a federal row with no filer still fails gate 01', () => {
    const rows = stateRows();
    const entityKey = receipt(rows, R1).entity_key;
    const without = {
      ...rows,
      money_filers: rows.money_filers.filter((f) => f.entity_key !== entityKey),
    };
    expect(gate01(without).passed).toBe(false);
    expect(gate01(without).detail).toContain(R1);
    expect(gate01(without).detail).not.toContain(ZZ_ROW);
  });

  it('gate 01 fails a state row with source_files set, with no state link of its cycle, or whose entity is missing', () => {
    const rows = stateRows();
    expect(gate01(changeRow(rows, ZZ_ROW, { source_files: [1000001] })).detail).toContain(ZZ_ROW);
    expect(gate01(changeRow(rows, ZZ_ROW, { cycle: 2024 })).passed).toBe(false);
    expect(gate01(changeRow(rows, ZZ_ROW, { state_filer_id: 'ZZ-F-999' })).passed).toBe(false);
    expect(gate01(changeRow(rows, ZZ_ROW, { entity_key: 'state:ZZ:fixture-absent' })).passed).toBe(
      false,
    );
    // A federal link is no state link, even with the same id.
    const federalOnly = {
      ...rows,
      finance_filer_links: rows.finance_filer_links.map((l) =>
        l.scope === 'ZZ' ? { ...l, filer_kind: 'fec_committee' as const } : l,
      ),
    };
    expect(gate01(federalOnly).detail).toContain(ZZ_ROW);
  });

  it("gate 01 fails a state row whose source_url host is not in its scope's official_hosts, and one of a scope the bundle does not carry", () => {
    const rows = stateRows();
    const off = changeRow(rows, ZZ_ROW, { source_url: 'https://www.fec.gov/data/' });
    expect(gate01(off).detail).toContain(ZZ_ROW);
    const noScope = { ...rows, money_scopes: rows.money_scopes.filter((s) => s.scope !== 'ZZ') };
    expect(gate01(noScope).detail).toContain(ZZ_ROW);
  });

  it('gate 01 fails a name_match row without matched_by_name and a state_rule row with it', () => {
    const la = stateRows('LA', 'name_match');
    const laRow = ZZ_ROW.replace(/ZZ/g, 'LA');
    expect(gate01(changeRow(la, laRow, { matched_by_name: false })).detail).toContain(laRow);
    const rule = stateRows('LA', 'state_rule');
    expect(gate01(rule).passed).toBe(true);
    expect(gate01(changeRow(rule, laRow, { matched_by_name: true })).detail).toContain(laRow);
  });

  it('gate 02 passes a complete state row with no filer and fails a partial one', () => {
    const rows = stateRows();
    expect(gate02(rows).passed).toBe(true);
    const partial = gate02(changeRow(rows, ZZ_ROW, { filer_status: 'partial' }));
    expect(partial.passed).toBe(false);
    expect(partial.detail).toContain(ZZ_ROW);
    expect(gate02(changeRow(rows, ZZ_ROW, { filer_status: 'reconciled' })).passed).toBe(false);
  });

  it('gate 05: two state_ie rows differing only in position pass, and two equal ones fail', () => {
    const rows = stateRows();
    const base = receipt(rows, ZZ_ROW);
    const ie = (position: 'support' | 'oppose', key: string): BMoneyReceipt => ({
      ...base,
      source_key: key,
      channel: 'state_ie',
      recipient_kind: null,
      position,
      election_year: 2026,
      count: null,
      count_kind: 'none',
    });
    const support = ie('support', `ZZ:2026:ZZ-F-100:${ZZ_DONOR}:state_ie:support`);
    const oppose = ie('oppose', `ZZ:2026:ZZ-F-100:${ZZ_DONOR}:state_ie:oppose`);
    const both = { ...rows, money_receipts: [...rows.money_receipts, support, oppose] };
    expect(gate05(both).passed).toBe(true);
    const twice = {
      ...rows,
      money_receipts: [
        ...rows.money_receipts,
        support,
        { ...oppose, position: 'support' as const },
      ],
    };
    expect(gate05(twice).passed).toBe(false);
  });

  it('gate 11 fails a live state scope with no topics_matched_on, or with one while the federal scope is off', () => {
    const rows = stateRows();
    const live = (federal: boolean, matched: string | null): MoneyRows => ({
      ...rows,
      issue_money_lists: rows.issue_money_lists.map((l) => ({
        ...l,
        queued_count: 0,
        approved_on: '2026-11-30',
      })),
      money_scopes: rows.money_scopes.map((s) =>
        s.scope === 'federal'
          ? { ...s, topic_lines_live: federal }
          : { ...s, topic_lines_live: true, topics_matched_on: matched },
      ),
    });
    const issues = rows.issue_money_lists.map((l) => l.issue_id);
    expect(gate11(live(true, null), issues).detail).toContain('ZZ');
    expect(gate11(live(false, '2026-11-30'), issues).detail).toContain('ZZ');
    expect(gate11(live(true, '2026-11-30'), issues).passed).toBe(true);
    // The row check behind it is gate 11's subject, so gate 08 does not name the scope for it.
    const unmatched = live(true, null);
    expect(gate08(unmatched, personalDataCheck(unmatched)).detail).not.toContain('money_scopes:ZZ');
  });

  it('gate 12 fails a state receipt whose person has no person cycle of its scope and cycle, and a state race covered for one candidate only; a covered state cycle needs no federal campaign link', () => {
    const rows = stateRows();
    expect(gate12(rows).passed).toBe(true);
    const noCycle = {
      ...rows,
      money_person_cycles: rows.money_person_cycles.filter((p) => p.scope !== 'ZZ'),
    };
    expect(gate12(noCycle).detail).toContain(ZZ_ROW);
    const otherCycle = {
      ...rows,
      money_person_cycles: rows.money_person_cycles.map((p) =>
        p.scope === 'ZZ' ? { ...p, cycle: 2024, source_key: `${ZZ_PERSON}|ZZ|2024` } : p,
      ),
    };
    expect(gate12(otherCycle).detail).toContain(ZZ_ROW);
    const race = 'zz-house-district-1|2026-11-03|general|';
    const [mine] = rows.money_person_cycles.filter((p) => p.scope === 'ZZ');
    if (mine === undefined) throw new Error('no state cycle');
    const rival = {
      ...mine,
      source_key: 'filing:zz-sos:evan-fixturely|ZZ|2026',
      person_key: 'filing:zz-sos:evan-fixturely',
      linked_committees: [],
      coverage: 'race_pending' as const,
      election_key: race,
    };
    const raced = {
      ...rows,
      money_person_cycles: [
        ...rows.money_person_cycles.map((p) => (p === mine ? { ...p, election_key: race } : p)),
        rival,
      ],
    };
    expect(gate12(raced).detail).toContain('filing:zz-sos:evan-fixturely|ZZ|2026');
    const allPending = {
      ...raced,
      money_person_cycles: raced.money_person_cycles.map((p) =>
        p.election_key === race ? { ...p, coverage: 'race_pending' as const } : p,
      ),
    };
    expect(gate12(allPending).passed).toBe(true);
  });

  it("gate 14 is computed per scope: a 5.1% fall of a state scope's closed cycle holds and the federal cycles are judged apart", () => {
    const rows = stateRows();
    const base = receipt(rows, ZZ_ROW);
    const copies = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...base,
        source_key: `${base.source_key}:${String(i)}`,
        cycle: 2024,
      }));
    const federal = rows.money_receipts.filter((r) => r.scope === 'federal');
    const previous = {
      version: '20261127T120000Z-money',
      created_at: '2026-11-27T12:00:00.000Z',
      manifest: null,
      rows: {
        donor_entities: [],
        entity_links: [],
        money_receipts: [...federal, ...copies(1000)],
        label_changes: [],
      },
    } as unknown as PreviousBundle;
    type Detail = {
      hold_expected: boolean;
      cycles: {
        scope: string;
        cycle: number;
        staged: number;
        previous: number;
        hold_expected: boolean;
      }[];
    };
    const detailOf = (staged: number) => {
      const gate = gate14({ ...rows, money_receipts: [...federal, ...copies(staged)] }, previous);
      expect(gate.passed).toBe(true);
      return JSON.parse(gate.detail) as Detail;
    };
    const fell = detailOf(949);
    expect(fell.hold_expected).toBe(true);
    expect(fell.cycles).toContainEqual({
      scope: 'ZZ',
      cycle: 2024,
      staged: 949,
      previous: 1000,
      hold_expected: true,
    });
    expect(fell.cycles.filter((c) => c.scope === 'federal').every((c) => !c.hold_expected)).toBe(
      true,
    );
    expect(detailOf(950).hold_expected).toBe(false);
  });
});
