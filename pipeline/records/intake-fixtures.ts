// Saves motion-rule fixtures from a restore-layout folder (DATA-records-motion-rules "Fixtures";
// D-584 item 8): each vote event becomes one Open States case in the layout the fixture runner
// parses (its vote event, vote counts, bill and bill versions, every column of each table's copy
// statement, each field as the line holds it), with a sidecar naming the original. Only aggregate
// counts may be saved from member votes and `expected.yaml` is never touched.
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { DumpTableName } from '../sources/openstates-dump/tables.ts';
import { decodeCopyField } from '../sources/openstates-dump/tables.ts';
import { writeSavedSample } from '../testing/saved-sample.ts';
import { IntakeError } from './intake-schemas.ts';
import type { ExtractMeta } from './intake-schemas.ts';
import { restoreColumns, scanRestoreTable } from './intake-source.ts';
import { isArtefactRow, resolveMemberVotes } from './openstates-build.ts';
import type { RawVote } from './openstates-build.ts';
import { stateJurisdictionId } from './openstates-jurisdictions.ts';

export type SavedFixture = {
  readonly file: string;
  readonly status: 'written' | 'unchanged';
  readonly voteId: string;
  readonly date: string;
  readonly motionText: string;
  readonly yes: number | null;
  readonly no: number | null;
  readonly bill: string | null;
};

type Line = { readonly line: string; readonly values: (string | null)[] };
type Table = { columns: readonly string[]; lines: Line[] };

const CONTENT_TYPE = 'application/json';
const TRANSFORMATIONS_MAX = 10;

const CHAMBER_CLASS: Readonly<Record<string, string>> = {
  house: 'lower',
  senate: 'upper',
  legislature: 'legislature',
};

/** The case file name of a vote: its roll-call key with `:` and `/` replaced by `_`. */
export function fixtureFileName(voteId: string): string {
  return `openstates:${voteId}`.replace(/[:/]/g, '_') + '.json';
}

/** The lines of a restored table that `keep` accepts, with every field decoded. */
async function linesOf(
  dir: string,
  table: DumpTableName,
  keep: (value: (column: string) => string | null) => boolean,
): Promise<Table> {
  const out: Table = { columns: await restoreColumns(dir, table), lines: [] };
  await scanRestoreTable(dir, table, (line, columns) => {
    const values = line.split('\t').map(decodeCopyField);
    const value = (column: string): string | null => values[columns.indexOf(column)] ?? null;
    if (keep(value)) out.lines.push({ line, values });
  });
  return out;
}

const valueOf = (table: Table, line: Line, column: string): string | null =>
  line.values[table.columns.indexOf(column)] ?? null;

function countOf(table: Table, lines: readonly Line[], option: string): number | null {
  const rows = lines.filter((line) => valueOf(table, line, 'option') === option);
  if (rows.length === 0) return null;
  return rows.reduce((sum, line) => sum + Number(valueOf(table, line, 'value') ?? '0'), 0);
}

/** Read the selected events in one pass, retaining only totals outside this function. */
async function memberTallies(dir: string, ids: ReadonlySet<string>, counts: Table) {
  const needed = new Set(ids);
  for (const row of counts.lines) {
    const option = valueOf(counts, row, 'option');
    if (option === 'yes' || option === 'no')
      needed.delete(valueOf(counts, row, 'vote_event_id') ?? '');
  }
  const totals = new Map<string, { yes: number; no: number }>();
  if (needed.size === 0) return totals;
  const votes = new Map<string, RawVote[]>();
  await scanRestoreTable(dir, 'opencivicdata_personvote', (line, columns) => {
    const fields = line.split('\t');
    const read = (column: string) => decodeCopyField(fields[columns.indexOf(column)] ?? '');
    const id = read('vote_event_id');
    if (!id || !needed.has(id)) return;
    const voterId = read('voter_id') || null;
    const list = votes.get(id) ?? [];
    list.push({
      voterId,
      option: read('option') ?? '',
      artefact: voterId === null && isArtefactRow(voterId, read('voter_name')),
    });
    votes.set(id, list);
  });
  for (const [id, list] of votes) {
    const { yes, no } = resolveMemberVotes(list).fallback;
    totals.set(id, { yes, no });
  }
  return totals;
}

/**
 * Writes one case per vote id into `data/records/motion-rules/__fixtures__/<body>/` of `repoRoot`.
 * Every check runs before anything is written: the body is a registered chamber of the state
 * (`intake.body_unknown`), every vote is in the folder (`intake.vote_not_found`) on the body's
 * chamber (`intake.body_mismatch`) with a bill (`intake.vote_without_bill`), the run knows when the
 * dump was fetched (`intake.fetched_at_unknown`), and no case file exists with other bytes
 * (`intake.fixture_exists`). A case file with the same bytes is left as it is.
 */
export async function saveMotionRuleFixtures(input: {
  repoRoot: string;
  restoreDir: string;
  meta: ExtractMeta;
  state: string;
  body: string;
  voteIds: readonly string[];
}): Promise<SavedFixture[]> {
  const entry = (loadRecordsFiles(input.repoRoot).bodies ?? []).find(
    (body) => body.key === input.body && body.state === input.state,
  );
  const chamber = input.body.split('-').at(-1) ?? '';
  if (entry === undefined || CHAMBER_CLASS[chamber] === undefined) {
    throw new IntakeError('intake.body_unknown');
  }
  const ids = new Set(input.voteIds);
  const dir = input.restoreDir;

  const events = await linesOf(dir, 'opencivicdata_voteevent', (v) => ids.has(v('id') ?? ''));
  const byId = new Map(events.lines.map((line) => [valueOf(events, line, 'id') ?? '', line]));
  if (input.voteIds.some((id) => !byId.has(id))) {
    throw new IntakeError('intake.vote_not_found');
  }
  const jurisdiction = stateJurisdictionId(input.state);
  const orgs = await linesOf(
    dir,
    'opencivicdata_organization',
    (v) => v('jurisdiction_id') === jurisdiction && v('classification') === CHAMBER_CLASS[chamber],
  );
  const chamberOrgs = new Set(orgs.lines.map((line) => valueOf(orgs, line, 'id') ?? ''));
  for (const line of byId.values()) {
    if (!chamberOrgs.has(valueOf(events, line, 'organization_id') ?? '')) {
      throw new IntakeError('intake.body_mismatch');
    }
  }
  const billIds = new Set<string>();
  for (const line of byId.values()) {
    const bill = valueOf(events, line, 'bill_id');
    if (bill === null || bill === '') throw new IntakeError('intake.vote_without_bill');
    billIds.add(bill);
  }
  const fetchedAt = input.meta.fetched_at;
  if (fetchedAt === null) throw new IntakeError('intake.fetched_at_unknown');

  const counts = await linesOf(dir, 'opencivicdata_votecount', (v) =>
    ids.has(v('vote_event_id') ?? ''),
  );
  const tallies = await memberTallies(dir, ids, counts);
  const bills = await linesOf(dir, 'opencivicdata_bill', (v) => billIds.has(v('id') ?? ''));
  const versions = await linesOf(dir, 'opencivicdata_billversion', (v) =>
    billIds.has(v('bill_id') ?? ''),
  );

  const target = join(
    input.repoRoot,
    'data',
    'records',
    'motion-rules',
    '__fixtures__',
    input.body,
  );
  const planned: {
    path: string;
    bytes: Uint8Array;
    saved: SavedFixture;
    transformations: string[];
  }[] = [];
  for (const voteId of input.voteIds) {
    const event = byId.get(voteId);
    if (event === undefined) throw new IntakeError('intake.vote_not_found');
    const billId = valueOf(events, event, 'bill_id') ?? '';
    const bill = bills.lines.find((line) => valueOf(bills, line, 'id') === billId);
    if (bill === undefined) throw new IntakeError('intake.vote_without_bill');
    const ownCounts = counts.lines.filter(
      (line) => valueOf(counts, line, 'vote_event_id') === voteId,
    );
    const ownVersions = versions.lines.filter(
      (line) => valueOf(versions, line, 'bill_id') === billId,
    );
    const tally = tallies.get(voteId);
    const doc = {
      voteevent: { columns: events.columns, row: event.values },
      votecount: { columns: counts.columns, rows: ownCounts.map((line) => line.values) },
      bill: { columns: bills.columns, row: bill.values },
      billversion: { columns: versions.columns, rows: ownVersions.map((line) => line.values) },
      ...(tally ? { member_tally: tally } : {}),
    };
    const bytes = new TextEncoder().encode(`${JSON.stringify(doc, null, 2)}\n`);
    const transformations: string[] = [];
    for (const [table, n] of [
      ['opencivicdata_voteevent', 1],
      ['opencivicdata_votecount', ownCounts.length],
      ['opencivicdata_bill', 1],
      ['opencivicdata_billversion', ownVersions.length],
    ] as const) {
      if (n === 0) continue;
      const original = input.meta.tables[table]?.original_sha256;
      if (original === undefined) throw new IntakeError('intake.original_unknown');
      transformations.push(
        `kept the ${String(n)} lines of ${table} for vote event ${voteId} (original ${original})`,
      );
    }
    if (tally) {
      const original = input.meta.tables['opencivicdata_personvote']?.original_sha256;
      if (original === undefined) throw new IntakeError('intake.original_unknown');
      transformations.push(
        `derived aggregate yes/no counts from opencivicdata_personvote (original ${original})`,
      );
    }
    const file = fixtureFileName(voteId);
    const path = join(target, file);
    let status: SavedFixture['status'] = 'written';
    if (existsSync(path)) {
      if (!Buffer.from(await readFile(path)).equals(Buffer.from(bytes))) {
        throw new IntakeError('intake.fixture_exists');
      }
      status = 'unchanged';
    }
    planned.push({
      path,
      bytes,
      transformations: transformations.slice(0, TRANSFORMATIONS_MAX),
      saved: {
        file,
        status,
        voteId,
        date: (valueOf(events, event, 'start_date') ?? '').slice(0, 10),
        motionText: valueOf(events, event, 'motion_text') ?? '',
        yes: countOf(counts, ownCounts, 'yes') ?? tally?.yes ?? null,
        no: countOf(counts, ownCounts, 'no') ?? tally?.no ?? null,
        bill: valueOf(bills, bill, 'identifier'),
      },
    });
  }

  const originalSha256 = input.meta.tables['opencivicdata_voteevent']?.original_sha256;
  if (originalSha256 === undefined) throw new IntakeError('intake.original_unknown');
  await mkdir(target, { recursive: true });
  for (const item of planned) {
    if (item.saved.status === 'unchanged') continue;
    await writeSavedSample(item.path, item.bytes, {
      url: input.meta.url,
      fetchedAt,
      contentType: CONTENT_TYPE,
      originalSha256,
      transformations: item.transformations,
    });
  }
  return planned.map((item) => item.saved);
}
