import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BFinanceFilerLinkSchema } from '@citizenrun/shared/kinds';
import { beforeAll, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { parseCcl } from '../sources/fec/ccl.ts';
import { parseCm } from '../sources/fec/cm.ts';
import { parseIeNotices } from '../sources/fec/ie-csv.ts';
import { parseCommitteeTxns } from '../sources/fec/oth.ts';
import { parseCandidateSummary, parseCommitteeSummary } from '../sources/fec/summaries.ts';
import { parseWebk } from '../sources/fec/webk.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { moneyBuildExitCode, runMoneyBuild } from './build.ts';
import {
  buildContext,
  readFundingOutput,
  rowsOf,
  writeCandidateRace,
  writeStage,
} from './build-testing.ts';
import { csvRecords } from './bulk-format.ts';
import { bodyOf, collect, fieldsOf, fixtureText, linesOf } from './bulk-test-support.ts';
import { rowsFromReads } from './raw.ts';
import type { RawRead } from './raw.ts';
import {
  AIPAC_2026,
  AIPAC_PAC,
  JOSH_FOR_JERSEY,
  MAPPING,
  RAW_NOW,
  fixtureFiling,
  rawInputs,
  rawRead,
} from './raw-testing.ts';
import { FilingHeaderEntrySchema, FilingLogEntrySchema } from './types.ts';
import type {
  BFinanceFilerLink,
  CommitteeTxnRow,
  IeNoticeRow,
  RawCheckLine,
  RawFilingCheck,
} from './types.ts';

// The worked examples of the proposal's money section that the saved samples hold, built end to
// end by `money-build`: AIPAC PAC's 22 latest 2025-26 filings cut to Josh for Jersey (the raw
// fixtures, read by path), United Democracy Project's 2025-26 and 2023-24 periodic rows and its
// 2026 notices (the spending fixtures, read by path) and the FEC bulk excerpts. A cut filing does
// not reconcile, so the raw stage output is written here from `rowsFromReads` with each filing's
// check marked reconciled, as the whole filings reconcile. The expected cents are worked by hand
// in zz-expected.json, beside the proposal's printed figures; where the filings give another
// figure, the filings' figure is asserted and the file says why. Each person is referred to by a
// made-up `filing:` key.
const EXPECTED = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '__fixtures__', 'worked-examples', 'zz-expected.json'),
    'utf8',
  ),
) as {
  examples: Record<
    string,
    {
      row: string;
      amount_net_cents?: number;
      gross_cents?: number;
      voids_cents?: number;
      voids_unloaded_cents?: number;
      net_of_every_void_cents?: number;
      count?: number;
      source_files?: number[];
      filer?: Record<string, unknown>;
      notices_after_cents?: number;
      notices_after?: string;
      proposal_dollars: number | null;
      matches_proposal: boolean | null;
    }[]
  >;
};

const GOTTHEIMER = 'H6NJ05171';
// Candidate and committee ids as the saved excerpts give them beside the names (zz-expected.json).
const UDP = 'C00799031';
const MASSIE = 'H2KY04121';
const GALLREIN = 'H6KY04171';
const WAHAB = 'H0CA15213';
const filingOf = (n: number) => `fec:zz-worked-${String(n)}`;
const personOf = (n: number) => `filing:${filingOf(n)}`;
const PERSON = personOf(1);

function link(fields: Partial<BFinanceFilerLink>): BFinanceFilerLink {
  return BFinanceFilerLinkSchema.parse({
    person_key: PERSON,
    scope: 'federal',
    cycle: 2026,
    fec_committee_id: null,
    state_filer_id: null,
    committee_name: null,
    fec_committee_type: null,
    fec_designation: null,
    link_kind: null,
    campaign_group: null,
    method: 'admin',
    reviewed_on: '2026-12-04',
    checked_at: RAW_NOW,
    ...fields,
  });
}

/** AIPAC PAC's raw rows, its checks line and its filings' headers. */
async function aipacRaw() {
  const reads: RawRead[] = [];
  for (const n of AIPAC_2026) {
    const whole = n === 2032495 || n === 2037312;
    const read = rawRead(
      AIPAC_PAC,
      2026,
      n,
      await fixtureFiling(AIPAC_PAC, n),
      whole ? ['SB23', 'SA16'] : ['SB23'],
    );
    // A cut file with no row to Josh for Jersey keeps only its summary line and reads no row.
    if (!('error' in read)) {
      reads.push(read);
    }
  }
  const { rows } = rowsFromReads(
    reads,
    MAPPING,
    rawInputs({
      recipientLinks: (recipient) =>
        recipient === JOSH_FOR_JERSEY ? { recipientKind: 'campaign' } : null,
    }),
    RAW_NOW,
  );
  const checks: RawFilingCheck[] = reads
    .map((read) => {
      const line23 = read.read.checks.find((check) => check.line === '23')?.summaryCents ?? 0;
      const earmark = read.read.rows.reduce(
        (sum, row) => sum + (row.type === 'SB23' && !row.memo && row.earmarkText ? row.cents : 0),
        0,
      );
      const header = read.read.header;
      return {
        fileNumber: read.fileNumber,
        form: header.form as RawFilingCheck['form'],
        coverageFrom: header.coverageFrom ?? '',
        coverageThrough: header.coverageThrough ?? '',
        amends: header.amendsFileNumber,
        line23Cents: line23,
        // The whole filing's rows equal its line 23; the rows cut away are counted as own.
        rowsCents: line23,
        rows: read.read.rows.length,
        ownCents: line23 - earmark,
        earmarkCents: earmark,
        line16Cents: null,
        line16RowsCents: null,
      };
    })
    .sort((a, b) => a.fileNumber - b.fileNumber);
  const line: RawCheckLine = {
    committeeId: AIPAC_PAC,
    cycle: 2026,
    outcome: 'reconciled',
    checks,
    through: checks.reduce(
      (latest, c) => (c.coverageThrough > latest ? c.coverageThrough : latest),
      '',
    ),
    gapAfter: null,
    fileNumbers: checks.map((check) => check.fileNumber),
    ownCents: checks.reduce((sum, check) => sum + check.ownCents, 0),
    earmarkCents: checks.reduce((sum, check) => sum + check.earmarkCents, 0),
    line16Cents: null,
  };
  // The raw stage caches each read filing's header (PIPE-money-raw).
  const headers = reads.map((read) =>
    FilingHeaderEntrySchema.parse({
      fileNumber: read.fileNumber,
      committeeId: AIPAC_PAC,
      form: read.read.header.form,
      reportCode: read.read.header.reportType,
      coverageFrom: read.read.header.coverageFrom,
      coverageThrough: read.read.header.coverageThrough,
      amends: read.read.header.amendsFileNumber,
      readAt: RAW_NOW,
    }),
  );
  return { rows, line, headers };
}

const MONEY_FIXTURES = join(import.meta.dirname, '__fixtures__');

/** A saved sample of another money fixture folder, read by path through its sidecar. */
async function moneyText(folder: string, name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(MONEY_FIXTURES, folder, name))).bytes).toString(
    'utf8',
  );
}

let receipts: Record<string, unknown>[] = [];
let filers: Record<string, unknown>[] = [];
let facts: Record<string, unknown>[] = [];
let notices: IeNoticeRow[] = [];

beforeAll(async () => {
  await resetStorage();
  const { bucket } = await getTestBucket('data');
  const { ctx } = buildContext(bucket);
  const csv = async <T>(
    name: string,
    dataset: string,
    parse: (rows: AsyncIterable<Record<string, string>>) => AsyncIterable<T>,
  ) => collect(parse(csvRecords(bodyOf(await fixtureText(name)), await fieldsOf(dataset))));
  const cmFields = await fieldsOf('fec-cm');
  const pas2Fields = await fieldsOf('fec-pas2');
  const pas2 = async (text: string, cycle: number) =>
    collect(parseCommitteeTxns(linesOf(text), 'pas2', cycle, pas2Fields));
  const pas2_2024 = await pas2(await moneyText('spending', 'pas224-udp-massie.txt'), 2024);
  const pas2_2026 = await pas2(
    await moneyText('spending', 'pas226-united-democracy-project.txt'),
    2026,
  );
  // United Democracy Project's 24E and 24A rows carry no transaction date, so a monthly report's
  // end is not known from its code alone: the filings log gives it, from the spending folder's
  // coverage map, with each report's code as its rows give it and the form of a type O filer.
  const coverage = JSON.parse(
    readFileSync(join(MONEY_FIXTURES, 'spending', 'zz-coverage.json'), 'utf8'),
  ) as Record<string, string>;
  const reportOf = new Map<number, CommitteeTxnRow>(
    [...pas2_2024, ...pas2_2026].map((r) => [r.fileNumber, r]),
  );
  notices = await collect(
    parseIeNotices(
      csvRecords(
        bodyOf(
          await moneyText('spending', 'independent_expenditure_2026-united-democracy-project.csv'),
        ),
        await fieldsOf('fec-ie'),
      ),
      2026,
    ),
  );
  const filingsLog = Object.entries(coverage).flatMap(([n, through]) => {
    const r = reportOf.get(Number(n));
    return r === undefined
      ? []
      : [
          FilingLogEntrySchema.parse({
            committeeId: r.committeeId,
            fileNumber: r.fileNumber,
            form: 'F3X',
            reportType: r.reportType,
            coverageFrom: null,
            coverageThrough: through,
            filedOn: null,
            seenAt: RAW_NOW,
          }),
        ];
  });
  await ctx.bucket.putBytes(
    bucketKeys.fundingStateKey('filings.ndjson.gz'),
    encodeNdjsonGz(filingsLog),
    'application/gzip',
  );
  await writeStage(ctx, 's07-money-bulk', 'US', {
    fec_cm_2024: await collect(
      parseCm(linesOf(await moneyText('spending', 'cm24.txt')), 2024, cmFields),
    ),
    fec_cm_2026: await collect(parseCm(linesOf(await fixtureText('cm26.txt')), 2026, cmFields)),
    fec_cn_2024: [],
    fec_cn_2026: [],
    fec_ccl_2024: [],
    fec_ccl_2026: await collect(
      parseCcl(linesOf(await fixtureText('ccl26.txt')), 2026, await fieldsOf('fec-ccl')),
    ),
    fec_pas2_2024: pas2_2024,
    fec_pas2_2026: pas2_2026,
    fec_oth_2024: [],
    fec_oth_2026: [],
    fec_webk_2024: [],
    fec_webk_2026: await collect(
      parseWebk(linesOf(await fixtureText('webk26.txt')), 2026, await fieldsOf('fec-webk')),
    ),
    fec_committee_summary_2024: [],
    fec_committee_summary_2026: await csv(
      'committee_summary_2026.excerpt.csv',
      'fec-committee-summary',
      (rows) => parseCommitteeSummary(rows, 2026),
    ),
    fec_candidate_summary_2024: [],
    fec_candidate_summary_2026: await csv(
      'candidate_summary_2026.excerpt.csv',
      'fec-candidate-summary',
      (rows) => parseCandidateSummary(rows, 2026),
    ),
    fec_ie_2024: [],
    fec_ie_2026: notices,
    fec_comm_costs_2024: [],
    fec_comm_costs_2026: [],
    fec_ec_2024: [],
    fec_ec_2026: [],
    fec_lobbyist: [],
  });
  const candidates = [GOTTHEIMER, MASSIE, GALLREIN, WAHAB];
  await writeCandidateRace(
    ctx,
    candidates.map((candidateId, i) => ({ key: filingOf(i + 1), candidateId })),
  );
  await writeStage(ctx, 's07-money-links', 'US', {
    links: [
      link({
        source_key: `${PERSON}|${GOTTHEIMER}|2026`,
        filer_kind: 'fec_candidate',
        fec_candidate_id: GOTTHEIMER,
      }),
      link({
        source_key: `${PERSON}|${JOSH_FOR_JERSEY}|2026`,
        filer_kind: 'fec_committee',
        fec_candidate_id: GOTTHEIMER,
        fec_committee_id: JOSH_FOR_JERSEY,
        committee_name: 'JOSH FOR JERSEY',
        fec_committee_type: 'H',
        fec_designation: 'P',
        link_kind: 'campaign',
        campaign_group: 'house',
      }),
      ...[MASSIE, GALLREIN, WAHAB].map((candidate, i) =>
        link({
          person_key: personOf(i + 2),
          source_key: `${personOf(i + 2)}|${candidate}|2026`,
          filer_kind: 'fec_candidate',
          fec_candidate_id: candidate,
        }),
      ),
      link({
        person_key: personOf(2),
        source_key: `${personOf(2)}|${MASSIE}|2024`,
        cycle: 2024,
        filer_kind: 'fec_candidate',
        fec_candidate_id: MASSIE,
      }),
    ],
    checked: [],
    unregistered: [],
    queue: [],
  });
  await writeStage(ctx, 's07-money-conduits', 'US', {});
  const raw = await aipacRaw();
  await writeStage(ctx, 's07-money-raw', 'US', {
    rows_2024: [],
    rows_2026: raw.rows,
    checks_2024: [],
    checks_2026: [raw.line],
  });
  for (const header of raw.headers) {
    await ctx.bucket.putJson(
      bucketKeys.filingHeaderKey(header.fileNumber),
      header,
      FilingHeaderEntrySchema,
    );
  }
  const result = await runMoneyBuild(ctx, { spendingOnly: false });
  expect(moneyBuildExitCode(result)).toBe(0);
  const out = await readFundingOutput(bucket);
  const windows = rowsOf(out.text, 'money_person_cycles');
  for (const [i] of candidates.entries()) {
    expect(windows).toContainEqual(
      expect.objectContaining({
        person_key: personOf(i + 1),
        cycle: 2026,
        scope: 'federal',
      }),
    );
  }
  expect(windows).toContainEqual(
    expect.objectContaining({
      person_key: personOf(2),
      cycle: 2024,
      scope: 'federal',
    }),
  );
  receipts = rowsOf(out.text, 'money_receipts');
  filers = rowsOf(out.text, 'money_filers');
  facts = rowsOf(out.text, 'filing_facts');
}, 120_000);

function row(match: Record<string, unknown>): Record<string, unknown> {
  const found = receipts.filter((r) => Object.entries(match).every(([k, v]) => r[k] === v));
  expect(found, JSON.stringify(match)).toHaveLength(1);
  return found[0] ?? {};
}

function expected(example: string, index: number) {
  const value = EXPECTED.examples[example]?.[index];
  if (value === undefined) {
    throw new Error(`no expected row ${example} ${String(index)}`);
  }
  return value;
}

const dollars = (cents: number) => Math.round(cents / 100);

/** Asserts a spending row against its expected entry: the exact cents, then the printed dollars. */
function spendingRow(example: string, index: number): Record<string, unknown> {
  const want = expected(example, index);
  const found = row({ source_key: want.row });
  expect(found['committee_id']).toBe(UDP);
  expect(found['gross_cents']).toBe(want.gross_cents);
  expect(found['voids_cents']).toBe(want.voids_cents);
  expect(found['amount_net_cents']).toBe(want.amount_net_cents);
  expect(found['source_files']).toEqual(want.source_files);
  expect(found['built_from']).toBe('bulk_pas2');
  if (want.proposal_dollars !== null) {
    expect(dollars(Number(found['amount_net_cents']))).toBe(want.proposal_dollars);
  }
  return found;
}

describe('the worked examples', () => {
  it('Gottheimer: AIPAC PAC direct $10,000 in 2 contributions; earmarked $807,764.06 in 603 with a $650.00 void unloaded, $807,114.06 net of every void', () => {
    const direct = expected('gottheimer', 0);
    const own = row({
      committee_id: AIPAC_PAC,
      recipient_committee_id: JOSH_FOR_JERSEY,
      channel: 'direct',
    });
    expect(own['source_key']).toBe(direct.row);
    expect(own['amount_net_cents']).toBe(direct.amount_net_cents);
    expect(own['count']).toBe(direct.count);
    expect(dollars(Number(own['amount_net_cents']))).toBe(direct.proposal_dollars);

    const earmarked = expected('gottheimer', 1);
    const through = row({
      committee_id: AIPAC_PAC,
      recipient_committee_id: JOSH_FOR_JERSEY,
      channel: 'earmarked_through',
    });
    expect(through['source_key']).toBe(earmarked.row);
    expect(through['amount_net_cents']).toBe(earmarked.amount_net_cents);
    expect(through['voids_unloaded_cents']).toBe(earmarked.voids_unloaded_cents);
    expect(through['count']).toBe(earmarked.count);
    expect(through['small_group']).toBe(false);
    expect(through['filer_status']).toBe('reconciled');
    const netOfEveryVoid =
      Number(through['amount_net_cents']) - Number(through['voids_unloaded_cents']);
    expect(netOfEveryVoid).toBe(earmarked.net_of_every_void_cents);
    expect(dollars(netOfEveryVoid)).toBe(earmarked.proposal_dollars);
    // The row's own net and count differ from the proposal's (zz-expected.json says why).
    expect(dollars(Number(through['amount_net_cents']))).not.toBe(earmarked.proposal_dollars);
    expect(earmarked.matches_proposal).toBe(false);
  });

  it("Gottheimer: AIPAC PAC's filer row is reconciled from its raw filings, and every cited filing has its facts", () => {
    const filer = filers.find((f) => f['source_key'] === `fec:${AIPAC_PAC}|2026`);
    expect(filer).toMatchObject({ line23_status: 'reconciled', itemised_from: 'raw' });
    const cited = new Set<number>();
    for (const r of receipts) {
      for (const n of (r['source_files'] as number[] | null) ?? []) {
        cited.add(n);
      }
    }
    expect(cited.size).toBeGreaterThan(0);
    const known = new Set(facts.map((f) => f['fileNumber']));
    for (const n of cited) {
      expect(known.has(n), String(n)).toBe(true);
    }
  });

  it('Massie and Gallrein: United Democracy Project ie_oppose $3,576,966 in the 2026 primary and ie_support $579,316; the $1,860 adjustment in the 2023-24 row', () => {
    const massie = spendingRow('massie_gallrein', 0);
    expect(massie).toMatchObject({
      candidate_id: MASSIE,
      channel: 'ie_oppose',
      cycle: 2026,
      filer_status: 'partial',
    });
    const gallrein = spendingRow('massie_gallrein', 1);
    expect(gallrein).toMatchObject({ candidate_id: GALLREIN, channel: 'ie_support', cycle: 2026 });
    // The 2024 primary row carries the 2026-filed adjustment; nothing of it is netted in 2025-26.
    const adjusted = spendingRow('massie_gallrein', 2);
    expect(adjusted).toMatchObject({ candidate_id: MASSIE, cycle: 2024, election_year: 2024 });
    expect(Number(adjusted['voids_cents']) / 100).toBe(1860);
  });

  it("Massie: United Democracy Project's spender facts as the saved files give them, and the proposal's $638,685 of notices after 2026-10-14 in the same notices", () => {
    const want = expected('massie_gallrein', 3);
    const filer = filers.find((f) => f['source_key'] === `fec:${UDP}|2026`);
    expect(filer).toMatchObject(want.filer ?? {});
    // The build's cut-off is the spender's latest periodic report in the saved files (2026-08-31);
    // the proposal's is 2026-10-14. Its notices after that date sum to the proposal's figure.
    const after = notices
      .filter(
        (n) =>
          n.spenderId === UDP &&
          (n.disseminationDate ?? n.expenditureDate ?? '') > (want.notices_after ?? ''),
      )
      .reduce((sum, n) => sum + n.amountCents, 0);
    expect(after).toBe(want.notices_after_cents);
    expect(dollars(after)).toBe(want.proposal_dollars);
  });

  it('Wahab: United Democracy Project ie_oppose $1,642,138 in the 2026 primary', () => {
    const wahab = spendingRow('wahab_mejia', 0);
    expect(wahab).toMatchObject({
      candidate_id: WAHAB,
      channel: 'ie_oppose',
      cycle: 2026,
      filer_status: 'partial',
    });
  });
});
