// State legislative committees and memberships from the openstates/people repository's
// `data/<st>/committees/*.yml`, read from the same tarball as `loadExecutives`. Only structural
// committee metadata, safe https links/sources and member person_id + role pairs are read; any
// contact or personal detail is dropped at parse (D-084). `parseCommitteeFile` and
// `loadStateCommittees` are the records reader (PIPE-records-committees): they also keep each
// member's name as printed, so a name with no person id can be linked by a reviewed alias.
import { SOURCE_URL_MAX, parseSafeUrl } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { openDatasetFile } from './dataset.ts';
import { COMMITTEES_PATH, loadExecutives, readTarGz } from './openstates-executive.ts';

const OCD_ORG = /^ocd-organization\/[0-9a-f-]{36}$/;
const OCD_PERSON = /^ocd-person\/[0-9a-f-]{36}$/;

export type CommitteeChamber = 'upper' | 'lower' | 'legislature';

export type CommitteeMember = {
  readonly personId: string;
  readonly role: string;
};

export type CommitteeEntry = {
  readonly id: string;
  readonly state: string;
  readonly chamber: CommitteeChamber;
  readonly name: string;
  readonly parentId: string | null;
  readonly website: string | null;
  readonly sourceUrl: string | null;
  readonly members: readonly CommitteeMember[];
};

const UrlList = z.array(z.object({ url: z.string().max(2000) })).max(100);

// z.object, not strictObject: any key not listed here is dropped at parse.
const CommitteeFileSchema = z.object({
  id: z.string().regex(OCD_ORG),
  name: z.string().min(1).max(300),
  chamber: z.enum(['upper', 'lower', 'legislature']),
  classification: z.string().max(50).optional(),
  parent: z.string().regex(OCD_ORG).nullable().optional(),
  links: UrlList.optional(),
  sources: UrlList.optional(),
  members: z
    .array(
      z.object({
        role: z.string().max(100).optional(),
        person_id: z.string().max(100).nullable().optional(),
      }),
    )
    .max(500)
    .optional(),
});

function firstHttps(list: readonly { readonly url: string }[] | undefined): string | null {
  for (const item of list ?? []) {
    const parsed = parseSafeUrl(item.url, SOURCE_URL_MAX);
    if (parsed !== null && parsed.url.startsWith('https://')) {
      return parsed.url;
    }
  }
  return null;
}

function roleRank(role: string): number {
  const lower = role.toLowerCase();
  if (
    lower === 'chair' ||
    lower === 'chairman' ||
    lower === 'chairwoman' ||
    lower === 'chairperson'
  ) {
    return 4;
  }
  if (lower.includes('co-chair') || lower.includes('cochair')) {
    return 3;
  }
  if (lower.includes('vice') || lower.includes('ranking')) {
    return 2;
  }
  if (lower !== 'member') {
    return 1;
  }
  return 0;
}

function normalizeRole(raw: string | undefined): string {
  const cleaned = (raw ?? 'member').replace(/\s+/g, ' ').trim();
  return cleaned === '' ? 'member' : cleaned.slice(0, 100);
}

/** One committee YAML file, read for structural fields only; null when invalid. */
export function parseCommittee(text: string, state: string): CommitteeEntry | null {
  let raw: unknown;
  try {
    raw = parseYaml(text, 'committee');
  } catch (error) {
    if (error instanceof DataFileError) {
      return null;
    }
    throw error;
  }
  const parsed = CommitteeFileSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const data = parsed.data;
  const name = data.name.replace(/\s+/g, ' ').trim();
  if (name === '') {
    return null;
  }
  const byPerson = new Map<string, string>();
  for (const member of data.members ?? []) {
    const personId = member.person_id?.trim() ?? '';
    if (!OCD_PERSON.test(personId)) {
      continue;
    }
    const role = normalizeRole(member.role);
    const existing = byPerson.get(personId);
    if (existing === undefined || roleRank(role) > roleRank(existing)) {
      byPerson.set(personId, role);
    }
  }
  const members: CommitteeMember[] = [...byPerson.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([personId, role]) => ({ personId, role }));
  const parentId =
    data.parent !== undefined && data.parent !== null && data.parent !== data.id
      ? data.parent
      : null;
  return {
    id: data.id,
    state: state.toUpperCase(),
    chamber: data.chamber,
    name,
    parentId,
    website: firstHttps(data.links),
    sourceUrl: firstHttps(data.sources),
    members,
  };
}

export type Committees = {
  readonly key: string;
  readonly edition: string;
  readonly commit: string;
  readonly committees: readonly CommitteeEntry[];
  readonly invalid: number;
};

const memo = new WeakMap<object, Map<string, Promise<Committees>>>();

async function load(ctx: RunContext): Promise<Committees> {
  const executives = await loadExecutives(ctx);
  const byId = new Map<string, CommitteeEntry>();
  let invalid = 0;
  const entries = readTarGz(await openDatasetFile(ctx, executives.key), (path) =>
    COMMITTEES_PATH.test(path),
  );
  for await (const entry of entries) {
    const state = COMMITTEES_PATH.exec(entry.path)?.[1] ?? '';
    const committee = parseCommittee(Buffer.from(entry.bytes).toString('utf8'), state);
    if (committee === null || byId.has(committee.id)) {
      invalid += 1;
    } else {
      byId.set(committee.id, committee);
    }
  }
  const committees = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    key: executives.key,
    edition: executives.edition,
    commit: executives.commit,
    committees,
    invalid,
  };
}

/** Every committee file of `openstates/people` at `loadExecutives`'s commit, once per run id. */
export function loadCommittees(ctx: RunContext): Promise<Committees> {
  let runs = memo.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    memo.set(ctx.bucket, runs);
  }
  let pending = runs.get(ctx.runId);
  if (pending === undefined) {
    const started = load(ctx);
    runs.set(ctx.runId, started);
    started.catch(() => runs.delete(ctx.runId));
    pending = started;
  }
  return pending;
}

// ---- The records reader (PIPE-records-committees) ---------------------------------------------

/**
 * The committee files of the people tarball: `<root>/data/<st>/committees/<name>.yml`, capturing
 * the folder's two-letter code. The repository has such a folder for the states, the District,
 * Puerto Rico and `us` (Congress, whose committees come from congress-legislators instead).
 */
export const COMMITTEE_PATH: RegExp = COMMITTEES_PATH;

/** The repository's Congress folder; never read as a state. */
export const CONGRESS_FOLDER = 'us';

/** The repository's page base at a commit; a file's page is this, `/` and its path. */
export function repositoryCommitUrl(commit: string): string {
  return `https://github.com/openstates/people/blob/${commit}`;
}

export type StateCommitteeMember = {
  /** As the file prints it, whitespace runs collapsed and trimmed. */
  readonly name: string;
  /** The file's title, trimmed; null when absent or blank. */
  readonly role: string | null;
  /** `ocd-person/<uuid>` when the file gives it. */
  readonly personId: string | null;
};

export type StateCommittee = {
  /** `ocd-organization/<uuid>`. */
  readonly orgId: string;
  /** The upper-case code of the folder the file was read from. */
  readonly state: string;
  readonly chamber: 'upper' | 'lower' | 'legislature';
  readonly classification: 'committee' | 'subcommittee';
  readonly parentOrgId: string | null;
  /** As written, whitespace runs collapsed and trimmed. */
  readonly name: string;
  /** The first https `links` URL. */
  readonly url: string | null;
  /** The first https `sources` URL. */
  readonly sourceUrl: string | null;
  /** The file's path in the repository (`data/<st>/committees/<name>.yml`); null when not read from it. */
  readonly path: string | null;
  readonly members: readonly StateCommitteeMember[];
};

// The organization id in the UUID form the committee key admits (L-record-keys).
const OCD_ORG_UUID =
  /^ocd-organization\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// z.object, not strictObject: every key not listed (email, phone, address, offices, extras,
// other_names, jurisdiction and the rest) is dropped at parse (rule 8).
const StateCommitteeFileSchema = z.object({
  id: z.string().regex(OCD_ORG_UUID),
  name: z.string().min(1).max(300),
  chamber: z.enum(['upper', 'lower', 'legislature']),
  classification: z.enum(['committee', 'subcommittee']),
  parent: z.string().regex(OCD_ORG_UUID).nullable().optional(),
  links: UrlList.optional(),
  sources: UrlList.optional(),
  members: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        role: z.string().max(200).nullable().optional(),
        person_id: z.string().regex(OCD_PERSON).nullable().optional(),
      }),
    )
    .max(500)
    .optional(),
});

function collapsed(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

// U+0000 to U+001F and U+007F, which the bundle's text check refuses.
function hasControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * One committee file, read for the listed keys only. Null for a file the schema refuses: not
 * YAML, an unknown chamber or classification, a malformed organization or person id, a
 * subcommittee with no parent or a committee with one, or a name with a control character. The
 * caller counts it.
 */
export function parseCommitteeFile(
  text: string,
  state: string,
  path: string | null = null,
): StateCommittee | null {
  let raw: unknown;
  try {
    raw = parseYaml(text, 'committee');
  } catch (error) {
    if (error instanceof DataFileError) {
      return null;
    }
    throw error;
  }
  const parsed = StateCommitteeFileSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const file = parsed.data;
  const name = collapsed(file.name);
  const parentOrgId = file.parent ?? null;
  if (
    name === '' ||
    hasControl(name) ||
    parentOrgId === file.id ||
    (file.classification === 'subcommittee') !== (parentOrgId !== null)
  ) {
    return null;
  }
  const members: StateCommitteeMember[] = [];
  for (const member of file.members ?? []) {
    const memberName = collapsed(member.name);
    if (memberName === '') {
      return null;
    }
    const role = collapsed(member.role ?? '');
    members.push({
      name: memberName,
      role: role === '' ? null : role,
      personId: member.person_id ?? null,
    });
  }
  return {
    orgId: file.id,
    state: state.toUpperCase(),
    chamber: file.chamber,
    classification: file.classification,
    parentOrgId,
    name,
    url: firstHttps(file.links),
    sourceUrl: firstHttps(file.sources),
    path,
    members,
  };
}

export type StateCommittees = {
  /** The commit the tarball holds (`loadExecutives`' commit). */
  readonly commit: string;
  /** Sorted by organization id. */
  readonly committees: readonly StateCommittee[];
  /** Files of the requested states that did not parse, and repeated organization ids. */
  readonly refused: number;
};

/**
 * The committee files of `states` (two-letter codes, any case) from the people tarball at
 * `loadExecutives`' commit, which downloads it once per run; this streams the stored copy and
 * keeps only the requested folders. The Congress folder is never read. Throws
 * DatasetUnavailableError as `loadExecutives` does.
 */
export async function loadStateCommittees(
  ctx: RunContext,
  states: readonly string[],
): Promise<StateCommittees> {
  const wanted = new Set(
    states.map((state) => state.toLowerCase()).filter((state) => state !== CONGRESS_FOLDER),
  );
  const executives = await loadExecutives(ctx);
  const folderOf = (path: string): string | null => COMMITTEE_PATH.exec(path)?.[1] ?? null;
  const byId = new Map<string, StateCommittee>();
  let refused = 0;
  const entries = readTarGz(await openDatasetFile(ctx, executives.key), (path) => {
    const folder = folderOf(path);
    return folder !== null && wanted.has(folder);
  });
  for await (const entry of entries) {
    const committee = parseCommitteeFile(
      Buffer.from(entry.bytes).toString('utf8'),
      folderOf(entry.path) ?? '',
      entry.path.slice(entry.path.indexOf('/') + 1),
    );
    if (committee === null || byId.has(committee.orgId)) {
      refused += 1;
    } else {
      byId.set(committee.orgId, committee);
    }
  }
  if (refused > 0) {
    ctx.log.warn('openstates_committees.refused', { refused });
  }
  const committees = [...byId.values()].sort((a, b) =>
    a.orgId < b.orgId ? -1 : a.orgId > b.orgId ? 1 : 0,
  );
  return { commit: executives.commit, committees, refused };
}
