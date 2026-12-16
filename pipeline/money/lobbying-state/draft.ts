// PIPE-money-lobbying-state "Draft" (`money-lobbying --state <ST> --draft --out <dir>`): prepares a
// state's lobbying review package. It needs the state's adapter and no
// reviewed table, reads through the adapter and the earlier stages' outputs, and writes four files
// to the folder given only: never to the bucket, never to `data/`, never a queue. A folder inside
// the repository that git does not ignore gets nothing. An official's filed name is listed only
// when its name tokens agree with exactly one current officeholder of the state; every other name
// is counted, not listed.
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { BGivenNameAliasSchema } from '@citizenrun/shared';
import { stringify } from 'yaml';
import { readStageMeta } from '../../lib/runner.ts';
import type { RunContext, StageId } from '../../lib/runner.ts';
import { repoRoot } from '../../lib/paths.ts';
import { nameTokens, tokensAgree } from '../../records/documents-match.ts';
import { stageFile } from '../build-inputs.ts';
import { normalisePacName } from '../lobbying.ts';
import { CmRowSchema } from '../types.ts';
import type { CmRow } from '../types.ts';
import { STATE_LOBBYING_ADAPTERS, lobbyingAdapterFor } from './adapters.ts';
import { loadStatePeople, lobbyingYears } from './run.ts';
import type { StatePeople } from './run.ts';
import { LobbyDatasetError } from './types.ts';
import type { LobbyEmployerYear, LobbyOfficialRecord, StateLobbyingAdapterEntry } from './types.ts';

export const DRAFT_FILES = [
  'employers.draft.yaml',
  'officials.draft.yaml',
  'not-organisation.draft.yaml',
  'summary.json',
] as const;

export type LobbyingDraftRefusal = 'no_adapter' | 'out_not_ignored';

export type LobbyingDraftDeps = {
  readonly adapters: readonly StateLobbyingAdapterEntry[];
  readonly people: (ctx: RunContext, state: string) => Promise<StatePeople>;
  /** The `cm` rows of the last `s07-money-bulk` output; empty when it has none. */
  readonly committees: (ctx: RunContext) => Promise<readonly CmRow[]>;
  /** The given names of the national alias list, lower case. */
  readonly givenNames: (ctx: RunContext) => Promise<ReadonlySet<string>>;
  /** The repository whose untracked, unignored folders the draft never writes to. */
  readonly repoRoot: string;
};

const BULK_STAGE: StageId = 's07-money-bulk';
const PEOPLE_STAGE: StageId = 's09-people';
const MONEY_SCOPE = 'US';
const CM_FILE = /^fec_cm_\d{4}$/;
const GIVEN_NAME_FILE = 'given_name_aliases';

/** The legal-form, association and government words that mark an organisation's name. */
export const ORGANISATION_WORDS: ReadonlySet<string> = new Set([
  'AGENCY',
  'ALLIANCE',
  'AMERICA',
  'AMERICAN',
  'ASSN',
  'ASSOC',
  'ASSOCIATES',
  'ASSOCIATION',
  'AUTHORITY',
  'BANK',
  'BOARD',
  'BUREAU',
  'CAUCUS',
  'CENTER',
  'CENTRE',
  'CHAMBER',
  'CITY',
  'CLUB',
  'CO',
  'COALITION',
  'COLLEGE',
  'COMMISSION',
  'COMMITTEE',
  'COMPANIES',
  'COMPANY',
  'CONFERENCE',
  'CONGRESS',
  'COOPERATIVE',
  'CORP',
  'CORPORATION',
  'COUNCIL',
  'COUNTY',
  'DEPARTMENT',
  'DEPT',
  'DISTRICT',
  'FEDERATION',
  'FOUNDATION',
  'FUND',
  'GROUP',
  'GUILD',
  'HOLDINGS',
  'HOSPITAL',
  'INC',
  'INCORPORATED',
  'INDUSTRIES',
  'INSTITUTE',
  'INTERNATIONAL',
  'LEAGUE',
  'LLC',
  'LLP',
  'LP',
  'LTD',
  'NATION',
  'NETWORK',
  'OFFICE',
  'ORGANIZATION',
  'PARTNERS',
  'PARTNERSHIP',
  'PLLC',
  'PORT',
  'SCHOOL',
  'SERVICES',
  'SOCIETY',
  'STATE',
  'SYSTEM',
  'SYSTEMS',
  'TRIBE',
  'TRIBES',
  'TRUST',
  'UNION',
  'UNIVERSITY',
]);

/** True when `outDir` lies outside `root`, or inside it in a path git ignores. */
export function draftFolderAllowed(outDir: string, root: string): boolean {
  const target = resolve(outDir);
  const rel = relative(resolve(root), target);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    return true;
  }
  if (rel === '') {
    return false;
  }
  try {
    execFileSync('git', ['check-ignore', '-q', '--no-index', target], {
      cwd: root,
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

/** Upper-case words of a spelling: NFKD, marks removed, every other character a space. */
function words(spelling: string): string[] {
  return spelling
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(' ')
    .filter((word) => word !== '');
}

/**
 * A proposal for the reviewer, never a decision: a spelling of two or three words that opens with
 * a listed given name, or one that carries no organisation word.
 */
export function notOrganisationReason(
  spelling: string,
  givenNames: ReadonlySet<string>,
): 'given_and_family_name' | 'no_organisation_word' | null {
  const tokens = words(spelling);
  const first = tokens[0];
  if (
    first !== undefined &&
    tokens.length >= 2 &&
    tokens.length <= 3 &&
    givenNames.has(first.toLowerCase())
  ) {
    return 'given_and_family_name';
  }
  return tokens.some((token) => ORGANISATION_WORDS.has(token)) ? null : 'no_organisation_word';
}

/** The `cm` rows of every cycle the last `s07-money-bulk` output holds. */
export async function lastBulkCommittees(ctx: RunContext): Promise<CmRow[]> {
  const meta = await readStageMeta(ctx.bucket, BULK_STAGE, MONEY_SCOPE);
  const rows: CmRow[] = [];
  for (const file of meta?.files ?? []) {
    if (!CM_FILE.test(file.name)) continue;
    for (const row of (await stageFile(ctx, BULK_STAGE, file.name, CmRowSchema)) ?? []) {
      rows.push(row);
    }
  }
  return rows;
}

/** The given names of the national alias list as stage 9 wrote it (B-given_name_aliases). */
export async function aliasGivenNames(ctx: RunContext): Promise<ReadonlySet<string>> {
  const names = new Set<string>();
  const meta = await readStageMeta(ctx.bucket, PEOPLE_STAGE, MONEY_SCOPE);
  if (meta === null || !meta.files.some((file) => file.name === GIVEN_NAME_FILE)) {
    ctx.log.warn('money_lobbying.input_missing', {
      stage: PEOPLE_STAGE,
      state: MONEY_SCOPE,
      file: GIVEN_NAME_FILE,
    });
    return names;
  }
  const rows = await stageFile(ctx, PEOPLE_STAGE, GIVEN_NAME_FILE, BGivenNameAliasSchema);
  for (const row of rows ?? []) {
    names.add(row.canonical);
    names.add(row.alias);
  }
  return names;
}

export function defaultLobbyingDraftDeps(): LobbyingDraftDeps {
  return {
    adapters: STATE_LOBBYING_ADAPTERS,
    people: loadStatePeople,
    committees: lastBulkCommittees,
    givenNames: aliasGivenNames,
    repoRoot: repoRoot(),
  };
}

const byteOrder = (a: string, b: string): number =>
  Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

export type LobbyingDraftSummary = {
  readonly version: 1;
  readonly state: string;
  readonly adapter: string;
  readonly years: readonly number[];
  readonly employer_keys: number;
  readonly employer_spellings: number;
  readonly official_records: number;
  readonly officials_listed: number;
  readonly officials_counted: number;
  readonly not_organisation: number;
  readonly fec_committees_read: number;
  readonly people_input: 'read' | 'missing';
  readonly requests: number;
  readonly dropped: readonly { readonly reason: string; readonly count: number }[];
};

export type LobbyingDraftResult =
  | { readonly refused: LobbyingDraftRefusal }
  | { readonly failed: { readonly dataset: string; readonly reason: string } }
  | { readonly written: readonly string[]; readonly summary: LobbyingDraftSummary };

type EmployerDraft = {
  key: string;
  spellings: string[];
  employer_ids: string[];
  years: number[];
  compensation_cents: number;
  expenses_cents: number;
  total_cents: number;
  fec_committees: { committee_id: string; name: string; cycle: number }[];
};

function employerDrafts(
  employerYears: readonly LobbyEmployerYear[],
  officials: readonly LobbyOfficialRecord[],
  committees: readonly CmRow[],
): EmployerDraft[] {
  const newest = new Map<string, CmRow>();
  for (const row of [...committees].sort((a, b) => b.cycle - a.cycle)) {
    if (!newest.has(row.committeeId)) newest.set(row.committeeId, row);
  }
  const byName = new Map<string, CmRow[]>();
  for (const row of newest.values()) {
    const key = normalisePacName(row.name);
    if (key === '') continue;
    byName.set(key, [...(byName.get(key) ?? []), row]);
  }
  const drafts = new Map<
    string,
    { spellings: Set<string>; ids: Set<string>; years: Set<number>; comp: number; exp: number }
  >();
  const add = (spelling: string, id: string, year: number, comp: number, exp: number): void => {
    const key = normalisePacName(spelling);
    if (key === '') return;
    const draft = drafts.get(key) ?? {
      spellings: new Set<string>(),
      ids: new Set<string>(),
      years: new Set<number>(),
      comp: 0,
      exp: 0,
    };
    draft.spellings.add(spelling);
    draft.ids.add(id);
    draft.years.add(year);
    draft.comp += comp;
    draft.exp += exp;
    drafts.set(key, draft);
  };
  for (const row of employerYears) {
    add(
      row.employerNameAsFiled,
      row.employerId,
      row.year,
      row.compensationCents ?? 0,
      row.expensesCents ?? 0,
    );
  }
  for (const record of officials) {
    add(record.employerNameAsFiled, record.employerId, record.year, 0, 0);
  }
  return [...drafts]
    .map(([key, draft]) => ({
      key,
      spellings: [...draft.spellings].sort(byteOrder),
      employer_ids: [...draft.ids].sort(byteOrder),
      years: [...draft.years].sort((a, b) => a - b),
      compensation_cents: draft.comp,
      expenses_cents: draft.exp,
      total_cents: draft.comp + draft.exp,
      fec_committees: (byName.get(key) ?? [])
        .map((row) => ({ committee_id: row.committeeId, name: row.name, cycle: row.cycle }))
        .sort((a, b) => byteOrder(a.committee_id, b.committee_id)),
    }))
    .sort((a, b) => b.total_cents - a.total_cents || byteOrder(a.key, b.key));
}

/** Each official record whose filed name's tokens agree with exactly one current officeholder. */
function officialDrafts(
  officials: readonly LobbyOfficialRecord[],
  people: StatePeople,
): { listed: Record<string, unknown>[]; counted: number } {
  const current = new Map<string, { name: string; offices: Set<string>; tokens: string[] }>();
  for (const term of people.terms) {
    if (term.until !== null || term.name === null) continue;
    const found = current.get(term.personKey) ?? {
      name: term.name,
      offices: new Set<string>(),
      tokens: nameTokens(term.name),
    };
    found.offices.add(term.officeKey);
    current.set(term.personKey, found);
  }
  const listed: Record<string, unknown>[] = [];
  let counted = 0;
  for (const record of officials) {
    const tokens = nameTokens(record.officialNameAsFiled);
    const agreeing = [...current].filter(([, person]) => tokensAgree(tokens, person.tokens));
    const only = agreeing.length === 1 ? agreeing[0] : undefined;
    if (only === undefined) {
      counted += 1;
      continue;
    }
    const [personKey, person] = only;
    listed.push({
      record_id: record.recordId,
      year: record.year,
      filed_name: record.officialNameAsFiled,
      filed_role: record.roleText,
      employer_as_filed: record.employerNameAsFiled,
      proposed_person_key: personKey,
      person_offices: [...person.offices].sort(byteOrder),
      shared_tokens: tokens.filter((token) => person.tokens.includes(token)),
      entry_if_approved: {
        person_key: personKey,
        filed_names: [record.officialNameAsFiled],
        role_text: record.roleText,
      },
      source_url: record.sourceUrl,
    });
  }
  listed.sort(
    (a, b) =>
      byteOrder(String(a['proposed_person_key']), String(b['proposed_person_key'])) ||
      byteOrder(String(a['record_id']), String(b['record_id'])),
  );
  return { listed, counted };
}

/** The draft of one state's review package, written to `outDir` only. */
export async function draftStateLobbying(
  ctx: RunContext,
  state: string,
  outDir: string,
  deps: LobbyingDraftDeps = defaultLobbyingDraftDeps(),
): Promise<LobbyingDraftResult> {
  const entry = lobbyingAdapterFor(state, deps.adapters);
  if (entry === null) {
    ctx.log.info('money_lobbying.refused', { state, reason: 'no_adapter', draft: true });
    return { refused: 'no_adapter' };
  }
  if (!draftFolderAllowed(outDir, deps.repoRoot)) {
    ctx.log.info('money_lobbying.refused', { state, reason: 'out_not_ignored', draft: true });
    return { refused: 'out_not_ignored' };
  }
  const adapter = entry.create();
  const years = lobbyingYears(ctx.today);
  const employerYears: LobbyEmployerYear[] = [];
  const officials: LobbyOfficialRecord[] = [];
  try {
    for await (const row of adapter.employerYears(ctx, years)) employerYears.push(row);
    for await (const record of adapter.officialRecords(ctx, years)) officials.push(record);
  } catch (error) {
    if (!(error instanceof LobbyDatasetError)) throw error;
    ctx.log.warn('money_lobbying.dataset_failed', {
      state,
      dataset: error.dataset,
      reason: error.reason,
      draft: true,
    });
    return { failed: { dataset: error.dataset, reason: error.reason } };
  }
  const people = await deps.people(ctx, state);
  const committees = await deps.committees(ctx);
  const givenNames = await deps.givenNames(ctx);
  const employers = employerDrafts(employerYears, officials, committees);
  const officialList = officialDrafts(officials, people);
  const spellings = [...new Set(employers.flatMap((draft) => draft.spellings))].sort(byteOrder);
  const notOrganisation = spellings.flatMap((spelling) => {
    const reason = notOrganisationReason(spelling, givenNames);
    return reason === null ? [] : [{ spelling, reason }];
  });
  const report = adapter.report();
  const summary: LobbyingDraftSummary = {
    version: 1,
    state,
    adapter: adapter.id,
    years,
    employer_keys: employers.length,
    employer_spellings: spellings.length,
    official_records: officials.length,
    officials_listed: officialList.listed.length,
    officials_counted: officialList.counted,
    not_organisation: notOrganisation.length,
    fec_committees_read: committees.length,
    people_input: people.missing.length === 0 ? 'read' : 'missing',
    requests: report.requests,
    dropped: report.rowsDropped,
  };
  await mkdir(outDir, { recursive: true });
  const contents: Readonly<Record<(typeof DRAFT_FILES)[number], string>> = {
    'employers.draft.yaml': stringify({ state, years, employers }),
    'officials.draft.yaml': stringify({ state, years, officials: officialList.listed }),
    'not-organisation.draft.yaml': stringify({ state, not_organisation: notOrganisation }),
    'summary.json': `${JSON.stringify(summary, null, 2)}\n`,
  };
  const written: string[] = [];
  for (const name of DRAFT_FILES) {
    const path = join(outDir, name);
    await writeFile(path, contents[name]);
    written.push(path);
  }
  return { written, summary };
}
