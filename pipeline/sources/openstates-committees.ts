// State legislative committees and memberships from the openstates/people repository's
// `data/<st>/committees/*.yml`, read from the same tarball as `loadExecutives`. Only structural
// committee metadata, safe https links/sources and member person_id + role pairs are read; any
// contact or personal detail is dropped at parse (D-084).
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
