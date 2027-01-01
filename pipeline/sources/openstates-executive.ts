// Statewide executives from the openstates/people repository (D-315): the repository tarball,
// downloaded once per run with its commit recorded, and its `data/<st>/executive/*.yml` files.
// Only the listed keys are read; email, offices, image and every other key are dropped at parse.
import type { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { DatasetUnavailableError, openDatasetFile, requireDatasetFile } from './dataset.ts';

export const SOURCE_IDS = ['openstates-people'] as const;

export const OPENSTATES_PEOPLE_DATASET = 'openstates-people';
export const OPENSTATES_PEOPLE_COMMIT_URL =
  'https://api.github.com/repos/openstates/people/commits/main';
// GitHub's documented archive endpoint; it redirects to codeload.github.com (D-871).
export const OPENSTATES_PEOPLE_TARBALL =
  'https://api.github.com/repos/openstates/people/tarball/main';
const TARBALL_FILE = 'main.tar.gz';

export const EXECUTIVE_PATH = /^[^/]+\/data\/([a-z]{2})\/executive\/[^/]+\.yml$/;
/** The legislator files of the same tarball (PIPE-known-bodies step 5). */
export const LEGISLATURE_PATH = /^[^/]+\/data\/([a-z]{2})\/legislature\/[^/]+\.yml$/;
/** The committee files of the same tarball (`data/<st>/committees/*.yml`). */
export const COMMITTEES_PATH = /^[^/]+\/data\/([a-z]{2})\/committees\/[^/]+\.yml$/;
/** The municipality holder files of the same tarball (`data/<st>/municipalities/*.yml`). */
export const MUNICIPALITIES_PATH = /^[^/]+\/data\/([a-z]{2})\/municipalities\/[^/]+\.yml$/;
/** The municipality jurisdiction index of the same tarball (`data/<st>/municipalities.yml`). */
export const MUNICIPALITIES_INDEX_PATH = /^[^/]+\/data\/([a-z]{2})\/municipalities\.yml$/;
/** The files of people who no longer hold an office, of the same tarball (`data/<st>/retired/*.yml`). */
export const RETIRED_PATH = /^[^/]+\/data\/([a-z]{2})\/retired\/[^/]+\.yml$/;
/** The archive root settings file (`settings.yml`) holding per-state and congressional vacancies. */
export const SETTINGS_PATH = /^[^/]+\/settings\.yml$/;
/** Canonical source URL for the `settings.yml` vacancy register inside the `openstates/people` archive. */
export const OPENSTATES_SETTINGS_URL =
  'https://github.com/openstates/people/blob/main/settings.yml';

/** The floor of the past legislative roles kept: historical terms since 1900 are read. */
export const PAST_ROLES_FROM = '1900-01-01';
const COMMIT = /^[0-9a-f]{40}$/;

/** A tar stream that does not follow the ustar layout. The message never holds file content. */
export class TarFormatError extends Error {
  override readonly name = 'TarFormatError';
}

const BLOCK = 512;

/** Reads exact byte counts from a stream of chunks. */
class ByteReader {
  readonly #chunks: Buffer[] = [];
  #length = 0;
  #done = false;
  readonly #source: AsyncIterator<Buffer>;

  constructor(source: AsyncIterable<Buffer>) {
    this.#source = source[Symbol.asyncIterator]();
  }

  async #fill(n: number): Promise<boolean> {
    while (this.#length < n && !this.#done) {
      const next = await this.#source.next();
      if (next.done === true) {
        this.#done = true;
      } else if (next.value.length > 0) {
        this.#chunks.push(next.value);
        this.#length += next.value.length;
      }
    }
    return this.#length >= n;
  }

  #take(n: number): Buffer {
    const parts: Buffer[] = [];
    let wanted = n;
    while (wanted > 0) {
      const head = this.#chunks[0];
      if (head === undefined) {
        break;
      }
      if (head.length <= wanted) {
        parts.push(head);
        this.#chunks.shift();
        wanted -= head.length;
      } else {
        parts.push(head.subarray(0, wanted));
        this.#chunks[0] = head.subarray(wanted);
        wanted = 0;
      }
    }
    this.#length -= n - wanted;
    return parts.length === 1 && parts[0] !== undefined ? parts[0] : Buffer.concat(parts);
  }

  /** Exactly `n` bytes, or null at the end of the stream before any byte; throws when cut short. */
  async read(n: number): Promise<Buffer | null> {
    if (!(await this.#fill(n))) {
      if (this.#length === 0) {
        return null;
      }
      throw new TarFormatError('the archive ends inside an entry');
    }
    return this.#take(n);
  }

  /** Discards `n` bytes without holding them all. */
  async skip(n: number): Promise<void> {
    let left = n;
    while (left > 0) {
      if (this.#length === 0 && !(await this.#fill(1))) {
        throw new TarFormatError('the archive ends inside an entry');
      }
      const step = Math.min(left, this.#length);
      this.#take(step);
      left -= step;
    }
  }
}

function cString(block: Buffer, start: number, end: number): string {
  const slice = block.subarray(start, end);
  const nul = slice.indexOf(0);
  return (nul === -1 ? slice : slice.subarray(0, nul)).toString('utf8');
}

function octal(block: Buffer, start: number, end: number): number {
  const raw = cString(block, start, end).trim();
  if (!/^[0-7]+$/.test(raw)) {
    throw new TarFormatError('a header holds a size that is not octal');
  }
  return Number.parseInt(raw, 8);
}

/** The `key=value` records of a pax header (`<length> key=value\n` each). */
export function paxRecords(data: Buffer): ReadonlyMap<string, string> {
  const records = new Map<string, string>();
  let at = 0;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    if (space === -1) {
      break;
    }
    const length = Number.parseInt(data.subarray(at, space).toString('ascii'), 10);
    if (!Number.isInteger(length) || length <= space - at || at + length > data.length) {
      throw new TarFormatError('a pax record has a bad length');
    }
    const record = data.subarray(space + 1, at + length - 1).toString('utf8');
    const equals = record.indexOf('=');
    if (equals > 0) {
      records.set(record.slice(0, equals), record.slice(equals + 1));
    }
    at += length;
  }
  return records;
}

function padded(size: number): number {
  return Math.ceil(size / BLOCK) * BLOCK;
}

/**
 * The files of a gzip tar stream whose path `keep` accepts, with their bytes. ustar headers
 * (name, size, type, prefix), pax `x` headers (a `path` record names the next entry), the pax
 * global `g` header (passed to `onGlobalHeader`) and GNU `L` long names; two zero blocks end it.
 */
export async function* readTarGz(
  stream: Readable,
  keep: (path: string) => boolean,
  opts: { onGlobalHeader?: (records: ReadonlyMap<string, string>) => void } = {},
): AsyncIterable<{ path: string; bytes: Uint8Array }> {
  const gunzip = createGunzip();
  stream.on('error', (error) => gunzip.destroy(error));
  const reader = new ByteReader(stream.pipe(gunzip));
  let nextPath: string | null = null;
  let zeroBlocks = 0;
  try {
    for (;;) {
      const header = await reader.read(BLOCK);
      if (header === null) {
        return;
      }
      if (header.every((byte) => byte === 0)) {
        zeroBlocks += 1;
        if (zeroBlocks === 2) {
          return;
        }
        continue;
      }
      zeroBlocks = 0;
      const size = octal(header, 124, 136);
      const type = String.fromCharCode(header[156] ?? 0);
      const name = cString(header, 0, 100);
      const prefix = cString(header, 257, 262) === 'ustar' ? cString(header, 345, 500) : '';
      const headerPath = prefix === '' ? name : `${prefix}/${name}`;
      switch (type) {
        case 'x':
        case 'g':
        case 'L': {
          const data = (await reader.read(padded(size))) ?? Buffer.alloc(0);
          const body = data.subarray(0, size);
          if (type === 'L') {
            nextPath = cString(body, 0, body.length);
          } else if (type === 'x') {
            nextPath = paxRecords(body).get('path') ?? nextPath;
          } else {
            opts.onGlobalHeader?.(paxRecords(body));
          }
          continue;
        }
        case '0':
        case '\0': {
          const path = nextPath ?? headerPath;
          nextPath = null;
          if (keep(path)) {
            const data = (await reader.read(padded(size))) ?? Buffer.alloc(0);
            yield { path, bytes: new Uint8Array(data.subarray(0, size)) };
          } else {
            await reader.skip(padded(size));
          }
          continue;
        }
        default:
          // A directory, a link or another entry type: no file content to read.
          nextPath = null;
          await reader.skip(padded(size));
      }
    }
  } finally {
    stream.unpipe(gunzip);
    gunzip.destroy();
  }
}

export type ExecutivePerson = {
  id: string;
  /** The postal code of the folder the file was read from (`data/<st>/executive/`). */
  state: string;
  name: string;
  givenName: string | null;
  familyName: string | null;
  party: string | null;
  roles: readonly {
    type: string;
    startDate: string | null;
    endDate: string | null;
    /** A legislative role's district label, as the file states it; absent when it states none. */
    district?: string;
  }[];
  links: readonly string[];
  sources: readonly string[];
  otherNames?: readonly string[];
  /** Wikidata Q-id when declared by the person file's `ids` or `other_identifiers`. */
  wikidataQid?: string;
  /** Bioguide id when declared by the person file's `other_identifiers`. */
  bioguideId?: string;
};

const FULL_ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PARTIAL_DATE = /^\d{4}(?:-\d{2})?$/;

const DateValue = z
  .union([z.string(), z.date()])
  .transform((value) => (typeof value === 'string' ? value : value.toISOString().slice(0, 10)))
  .pipe(z.string().regex(FULL_ISO_DATE));
// Partial dates (year or year-month) stay undated rather than guessing a calendar day.
const RoleDateValue = z
  .union([z.string(), z.date(), z.number().int(), z.null()])
  .transform((value) => {
    if (value === null) return null;
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    const text = String(value).trim();
    if (text === '' || PARTIAL_DATE.test(text)) return null;
    return text;
  })
  .pipe(z.union([z.null(), z.string().regex(FULL_ISO_DATE)]));
const PartyEndDateValue = z.union([DateValue, z.string().regex(PARTIAL_DATE), z.number().int()]);
const UrlList = z.array(z.object({ url: z.string().max(2000) })).max(100);

// z.object, not strictObject: the keys this module does not read are dropped at parse.
const ExecutiveFileSchema = z.object({
  id: z.string().regex(/^ocd-person\/[0-9a-f-]{36}$/),
  name: z.string().min(1).max(200),
  given_name: z.string().max(100).optional(),
  family_name: z.string().max(100).optional(),
  party: z
    .array(z.object({ name: z.string().max(100), end_date: PartyEndDateValue.optional() }))
    .max(20)
    .optional(),
  roles: z
    .array(
      z.object({
        type: z.string().max(100),
        start_date: RoleDateValue.optional(),
        end_date: RoleDateValue.optional(),
        district: z
          .union([z.string().max(100), z.int()])
          .transform((value) => String(value).trim())
          .optional(),
      }),
    )
    .max(100)
    .optional(),
  links: UrlList.optional(),
  sources: UrlList.optional(),
  other_names: z
    .array(z.object({ name: z.string().min(1).max(200) }))
    .max(50)
    .optional(),
  ids: z
    .object({
      wikidata: z
        .string()
        .regex(/^Q\d+$/)
        .optional(),
    })
    .optional(),
  other_identifiers: z
    .array(
      z.object({
        scheme: z.string().max(100),
        identifier: z.string().max(100),
      }),
    )
    .max(50)
    .optional(),
});

const blankToNull = (value: string | undefined): string | null => {
  const trimmed = value?.replace(/\s+/g, ' ').trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

/** One executive file, read for the listed keys only; null when it does not parse or match. */
export function parseExecutive(text: string, state: string): ExecutivePerson | null {
  let raw: unknown;
  try {
    raw = parseYaml(text, 'executive');
  } catch (error) {
    if (error instanceof DataFileError) {
      return null;
    }
    throw error;
  }
  const parsed = ExecutiveFileSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const file = parsed.data;
  const party = file.party?.find((entry) => entry.end_date === undefined)?.name;
  const rawWikidata =
    file.ids?.wikidata ??
    file.other_identifiers?.find((entry) => entry.scheme.trim().toLowerCase() === 'wikidata')
      ?.identifier;
  const wikidataQid =
    rawWikidata !== undefined && /^Q\d+$/u.test(rawWikidata.trim())
      ? rawWikidata.trim()
      : undefined;
  const rawBioguide = file.other_identifiers?.find(
    (entry) => entry.scheme.trim().toLowerCase() === 'bioguide',
  )?.identifier;
  const bioguideId =
    rawBioguide !== undefined && /^[A-Z]\d{6}$/u.test(rawBioguide.trim())
      ? rawBioguide.trim()
      : undefined;
  return {
    id: file.id,
    state: state.toUpperCase(),
    name: file.name.replace(/\s+/g, ' ').trim(),
    givenName: blankToNull(file.given_name),
    familyName: blankToNull(file.family_name),
    party: blankToNull(party),
    roles: (file.roles ?? []).map((role) => ({
      type: role.type,
      startDate: role.start_date ?? null,
      endDate: role.end_date ?? null,
      ...(role.district === undefined || role.district === '' ? {} : { district: role.district }),
    })),
    links: (file.links ?? []).map((link) => link.url),
    sources: (file.sources ?? []).map((source) => source.url),
    otherNames: (file.other_names ?? [])
      .map((entry) => entry.name.replace(/\s+/g, ' ').trim())
      .filter((entry) => entry !== ''),
    ...(wikidataQid === undefined ? {} : { wikidataQid }),
    ...(bioguideId === undefined ? {} : { bioguideId }),
  };
}

export type ExecutiveOfficeType =
  | 'governor'
  | 'lieutenant_governor'
  | 'secretary-of-state'
  | 'attorney-general'
  | 'mayor'
  | 'state-treasurer'
  | 'auditor'
  | 'agriculture-commissioner'
  | 'insurance-commissioner'
  | 'labor-commissioner'
  | 'superintendent'
  | 'utility-commission'
  | 'oil-gas-land-commission';

/** The office type of an Open States executive role, or null for every other role. */
export function executiveOfficeType(roleType: string): ExecutiveOfficeType | null {
  switch (roleType.trim().toLowerCase()) {
    case 'governor':
      return 'governor';
    case 'lt_governor':
    case 'lieutenant governor':
      return 'lieutenant_governor';
    case 'secretary of state':
    case 'secretary_of_state':
      return 'secretary-of-state';
    case 'attorney general':
    case 'attorney_general':
      return 'attorney-general';
    case 'mayor':
      return 'mayor';
    case 'treasurer':
    case 'state treasurer':
    case 'state_treasurer':
    case 'comptroller':
    case 'controller':
      return 'state-treasurer';
    case 'auditor':
    case 'state auditor':
    case 'state_auditor':
    case 'auditor general':
      return 'auditor';
    case 'agriculture commissioner':
    case 'commissioner of agriculture':
    case 'agriculture_commissioner':
      return 'agriculture-commissioner';
    case 'insurance commissioner':
    case 'commissioner of insurance':
    case 'insurance_commissioner':
      return 'insurance-commissioner';
    case 'labor commissioner':
    case 'commissioner of labor':
    case 'labor_commissioner':
      return 'labor-commissioner';
    case 'superintendent of public instruction':
    case 'state superintendent':
    case 'superintendent_of_public_instruction':
      return 'superintendent';
    case 'public service commissioner':
    case 'public utilities commissioner':
    case 'public utility commissioner':
      return 'utility-commission';
    case 'land commissioner':
    case 'railroad commissioner':
    case 'commissioner of public lands':
      return 'oil-gas-land-commission';
    default:
      return null;
  }
}

/** Default days to hold an executive or municipal role past its end date when no successor is current. */
export const EXECUTIVE_HOLD_DAYS = 60;

/** A role is current when it has not ended before `today` and has started by `today`. */
export function isCurrentRole(
  role: {
    startDate: string | null;
    endDate: string | null;
    partialStartDate?: string | null;
    partialEndDate?: string | null;
  },
  today: string,
): boolean {
  if (role.endDate !== null && role.endDate < today) {
    return false;
  }
  if (
    role.partialEndDate !== undefined &&
    role.partialEndDate !== null &&
    role.partialEndDate < today.slice(0, role.partialEndDate.length)
  ) {
    return false;
  }
  if (role.startDate !== null && role.startDate > today) {
    return false;
  }
  if (
    role.partialStartDate !== undefined &&
    role.partialStartDate !== null &&
    role.partialStartDate > today.slice(0, role.partialStartDate.length)
  ) {
    return false;
  }
  return true;
}

/**
 * True when a role has ended before `today` (or before `effectiveEndDate` if supplied),
 * has started by `today`, and is still within `holdDays` calendar days of its end date.
 */
export function isWithinRoleHold(
  role: { startDate: string | null; endDate: string | null },
  today: string,
  holdDays: number = EXECUTIVE_HOLD_DAYS,
  effectiveEndDate?: string | null,
): boolean {
  const endDate = effectiveEndDate ?? role.endDate;
  if (endDate === null || endDate >= today) {
    return false;
  }
  if (role.startDate !== null && role.startDate > today) {
    return false;
  }
  const elapsed = roleDay(today) - roleDay(endDate);
  return elapsed > 0 && elapsed <= holdDays;
}

const CommitSchema = z.object({
  sha: z.string().regex(COMMIT),
  commit: z
    .object({
      committer: z.object({ date: z.string().optional() }).optional(),
      author: z.object({ date: z.string().optional() }).optional(),
    })
    .optional(),
});

/** Only a failed revision lookup permits checking a previous approved archive.
 * A successful lookup naming a different edition must never fall back. */
export class PeopleRevisionUnavailable extends DatasetUnavailableError {}

async function headCommit(ctx: RunContext): Promise<{ sha: string; commitDate: string | null }> {
  const result = await ctx.fetcher.fetch({ url: OPENSTATES_PEOPLE_COMMIT_URL, class: 'api' });
  if (result.kind !== 'ok') {
    if (
      result.kind === 'error' &&
      result.reason === 'http_status' &&
      (result.status === 403 || result.status === 429 || (result.status ?? 0) >= 500)
    ) {
      throw new PeopleRevisionUnavailable(OPENSTATES_PEOPLE_DATASET, result.reason);
    }
    throw new DatasetUnavailableError(
      OPENSTATES_PEOPLE_DATASET,
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  let sha: string | null = null;
  let commitDate: string | null = null;
  if (bytes !== null) {
    try {
      const parsed = CommitSchema.safeParse(JSON.parse(Buffer.from(bytes).toString('utf8')));
      if (parsed.success) {
        sha = parsed.data.sha;
        commitDate =
          parsed.data.commit?.committer?.date ?? parsed.data.commit?.author?.date ?? null;
      }
    } catch {
      sha = null;
    }
  }
  if (sha === null) {
    throw new DatasetUnavailableError(OPENSTATES_PEOPLE_DATASET, 'commit_unreadable');
  }
  return { sha, commitDate };
}

export type Executives = {
  readonly key: string;
  /** The edition the file is stored under: the commit the GitHub API named. */
  readonly edition: string;
  /** The commit the tarball holds: its pax global `comment`, else the edition. */
  readonly commit: string;
  /** Timestamp of the head commit from the GitHub API, when present. */
  readonly commitDate?: string | null;
  readonly people: readonly ExecutivePerson[];
  /** Executive files that did not parse or match. */
  readonly invalid: number;
};

// Per bucket, so two test contexts with one run id never share a result.
const memo = new WeakMap<object, Map<string, Promise<Executives>>>();

async function load(ctx: RunContext): Promise<Executives> {
  const { sha: edition, commitDate } = await headCommit(ctx);
  const key = await requireDatasetFile(ctx, {
    dataset: OPENSTATES_PEOPLE_DATASET,
    edition,
    url: OPENSTATES_PEOPLE_TARBALL,
    file: TARBALL_FILE,
  });
  const global: { comment: string | null } = { comment: null };
  const people: ExecutivePerson[] = [];
  let invalid = 0;
  const entries = readTarGz(await openDatasetFile(ctx, key), (path) => EXECUTIVE_PATH.test(path), {
    onGlobalHeader(records) {
      global.comment = records.get('comment') ?? null;
    },
  });
  for await (const entry of entries) {
    const state = EXECUTIVE_PATH.exec(entry.path)?.[1] ?? '';
    const person = parseExecutive(Buffer.from(entry.bytes).toString('utf8'), state);
    if (person === null) {
      invalid += 1;
    } else {
      people.push(person);
    }
  }
  let commit = edition;
  const named = global.comment;
  if (named !== null && COMMIT.test(named) && named !== edition) {
    ctx.log.info('openstates_people.commit_moved', { edition, commit: named });
    commit = named;
  }
  people.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    key,
    edition,
    commit,
    ...(commitDate === null ? {} : { commitDate }),
    people,
    invalid,
  };
}

/**
 * Every executive file of the repository at the current `main` commit, read once per run id.
 * Throws DatasetUnavailableError when the commit or the tarball cannot be had and no earlier copy
 * of that edition exists.
 */
export function loadExecutives(ctx: RunContext): Promise<Executives> {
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

const LEGISLATIVE_ROLE: ReadonlySet<string> = new Set(['upper', 'lower', 'legislature']);
/** A gap longer than this between one role's end and the next role's start breaks a run (A9). */
const PAST_ROLE_GAP_DAYS = 31;

/** Whether an Open States role type is a seat in a legislature (`upper`, `lower`, `legislature`). */
export function isLegislativeRole(type: string): boolean {
  return LEGISLATIVE_ROLE.has(type.trim().toLowerCase());
}

type Role = ExecutivePerson['roles'][number];

function roleDay(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / 86_400_000;
}

function sameSeat(a: Role, b: Role): boolean {
  return (
    a.type.trim().toLowerCase() === b.type.trim().toLowerCase() &&
    a.district !== undefined &&
    a.district === b.district
  );
}

/**
 * A person's past legislative roles: historical roles in a legislature that ended on or after
 * PAST_ROLES_FROM and before `today` (plus undated legislative roles of retired people), less the
 * roles of the unbroken run of one seat that ends with a current role, which the current holding
 * covers (a gap of more than 31 days breaks a run).
 */
export function pastLegislativeRoles(
  person: ExecutivePerson & { readonly folder?: 'retired' | 'legislature' },
  today: string,
  opts: { readonly retired?: boolean } = {},
): readonly Role[] {
  const ordered = person.roles
    .filter((role) => isLegislativeRole(role.type))
    .sort((a, b) => {
      const left = a.startDate ?? '';
      const right = b.startDate ?? '';
      return left < right ? -1 : left > right ? 1 : 0;
    });
  const isRetired = opts.retired ?? person.folder === 'retired';
  const inCurrentRun = new Set<Role>();
  if (!isRetired) {
    ordered.forEach((role, at) => {
      if (!isCurrentRole(role, today)) {
        return;
      }
      let first = role;
      for (let i = at - 1; i >= 0; i -= 1) {
        const previous = ordered[i];
        if (
          previous === undefined ||
          !sameSeat(previous, first) ||
          previous.endDate === null ||
          first.startDate === null ||
          roleDay(first.startDate) - roleDay(previous.endDate) > PAST_ROLE_GAP_DAYS
        ) {
          break;
        }
        inCurrentRun.add(previous);
        first = previous;
      }
    });
  }
  return ordered.filter((role) => {
    if (inCurrentRun.has(role)) return false;
    if (role.endDate === null) {
      return isRetired && (role.startDate === null || role.startDate < today);
    }
    return (
      role.endDate >= PAST_ROLES_FROM &&
      role.endDate < today &&
      (role.startDate === null || role.startDate <= role.endDate)
    );
  });
}

/** A person of the `retired/` or `legislature/` files, with the folder the file was read from. */
export type PastLegislator = ExecutivePerson & { readonly folder: 'retired' | 'legislature' };

export type PastLegislators = {
  /** The tarball's dataset key and the commit it holds, as `loadExecutives` read them. */
  readonly key: string;
  readonly edition: string;
  readonly commit: string;
  /**
   * The people of the `retired/` and `legislature/` files with a past legislative role
   * (`pastLegislativeRoles`), each read as `parseExecutive` reads a file, by id.
   */
  readonly people: readonly PastLegislator[];
  /** Files of the two folders that did not parse or match. */
  readonly invalid: number;
};

const pastMemo = new WeakMap<object, Map<string, Promise<PastLegislators>>>();

async function loadPast(ctx: RunContext): Promise<PastLegislators> {
  const executives = await loadExecutives(ctx);
  const byId = new Map<string, PastLegislator>();
  const seen = new Set<string>();
  let invalid = 0;
  const entries = readTarGz(
    await openDatasetFile(ctx, executives.key),
    (path) => RETIRED_PATH.test(path) || LEGISLATURE_PATH.test(path),
  );
  for await (const entry of entries) {
    const retired = RETIRED_PATH.exec(entry.path);
    const state = (retired ?? LEGISLATURE_PATH.exec(entry.path))?.[1] ?? '';
    if (state === 'us') {
      // Congress's past members come from congress-legislators, keyed by their bioguide ids.
      continue;
    }
    const person = parseExecutive(Buffer.from(entry.bytes).toString('utf8'), state);
    if (person === null) {
      invalid += 1;
      continue;
    }
    // One ID in multiple person files cannot establish which history to use.
    if (seen.has(person.id)) {
      byId.delete(person.id);
      invalid += 1;
      continue;
    }
    seen.add(person.id);
    const folder = retired === null ? 'legislature' : 'retired';
    if (pastLegislativeRoles(person, ctx.today, { retired: folder === 'retired' }).length > 0) {
      byId.set(person.id, { ...person, folder });
    }
  }
  const people = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    key: executives.key,
    edition: executives.edition,
    commit: executives.commit,
    people,
    invalid,
  };
}

/**
 * The people of the Open States people tarball (`retired/` and `legislature/`) who left a seat in
 * a legislature on or after PAST_ROLES_FROM, read from the copy `loadExecutives` stored, once per
 * run id. Throws DatasetUnavailableError as `loadExecutives` does.
 */
export function loadPastLegislators(ctx: RunContext): Promise<PastLegislators> {
  let runs = pastMemo.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    pastMemo.set(ctx.bucket, runs);
  }
  let pending = runs.get(ctx.runId);
  if (pending === undefined) {
    const started = loadPast(ctx);
    const memo = runs;
    started.catch(() => memo.delete(ctx.runId));
    runs.set(ctx.runId, started);
    pending = started;
  }
  return pending;
}

/** Floor for past governor terms retained from Open States files. */
export const PAST_GOVERNOR_ROLES_FROM = '2017-01-01';

/**
 * A person's past governor roles: ended `governor` roles on or after `PAST_GOVERNOR_ROLES_FROM`
 * that do not belong to an unbroken current governor run. When `includeEndedToday` is true, roles
 * whose `endDate === today` are included so handover-day transitions can retain the outgoing
 * governor as soon as a successor takes office.
 */
export function pastGovernorRoles(
  person: ExecutivePerson & { readonly folder?: 'retired' | 'executive' | 'legislature' },
  today: string,
  opts: { readonly retired?: boolean; readonly includeEndedToday?: boolean } = {},
): readonly Role[] {
  const ordered = person.roles
    .filter((role) => executiveOfficeType(role.type) === 'governor')
    .sort((a, b) => {
      const left = a.startDate ?? '';
      const right = b.startDate ?? '';
      return left < right ? -1 : left > right ? 1 : 0;
    });
  const isRetired = opts.retired ?? person.folder === 'retired';
  const includeEndedToday = opts.includeEndedToday ?? false;
  const inCurrentRun = new Set<Role>();
  if (!isRetired) {
    ordered.forEach((role, at) => {
      const ongoing =
        (role.startDate === null || role.startDate <= today) &&
        (role.endDate === null ||
          (includeEndedToday ? role.endDate > today : role.endDate >= today));
      if (!ongoing) {
        return;
      }
      inCurrentRun.add(role);
      let first = role;
      for (let i = at - 1; i >= 0; i -= 1) {
        const previous = ordered[i];
        if (
          previous === undefined ||
          previous.endDate === null ||
          first.startDate === null ||
          roleDay(first.startDate) - roleDay(previous.endDate) > PAST_ROLE_GAP_DAYS
        ) {
          break;
        }
        inCurrentRun.add(previous);
        first = previous;
      }
    });
  }
  return ordered.filter((role) => {
    if (inCurrentRun.has(role)) return false;
    if (role.endDate === null) return false;
    const endedInTime = includeEndedToday ? role.endDate <= today : role.endDate < today;
    return (
      role.endDate >= PAST_GOVERNOR_ROLES_FROM &&
      endedInTime &&
      (role.startDate === null || role.startDate <= role.endDate)
    );
  });
}

/**
 * Merges consecutive ended governor roles separated by at most `PAST_ROLE_GAP_DAYS` into single
 * continuous `[since, until]` spans, while preserving non-consecutive tenures as distinct spans.
 */
export function mergeGovernorRoleSpans(
  roles: readonly Role[],
): readonly { readonly since: string | null; readonly until: string }[] {
  const ordered = roles
    .filter((role): role is Role & { readonly endDate: string } => role.endDate !== null)
    .sort((a, b) => {
      const left = a.startDate ?? '';
      const right = b.startDate ?? '';
      return left < right
        ? -1
        : left > right
          ? 1
          : a.endDate < b.endDate
            ? -1
            : a.endDate > b.endDate
              ? 1
              : 0;
    });
  const spans: { since: string | null; until: string }[] = [];
  for (const role of ordered) {
    const prev = spans.at(-1);
    if (
      prev !== undefined &&
      role.startDate !== null &&
      roleDay(role.startDate) - roleDay(prev.until) <= PAST_ROLE_GAP_DAYS &&
      role.endDate >= prev.until
    ) {
      prev.until = role.endDate;
      continue;
    }
    spans.push({ since: role.startDate, until: role.endDate });
  }
  return spans;
}

/** A person of `retired/`, `executive/`, or `legislature/` with at least one ended governor role. */
export type PastGovernor = ExecutivePerson & {
  readonly folder: 'retired' | 'executive' | 'legislature';
};

export type PastGovernors = {
  readonly key: string;
  readonly edition: string;
  readonly commit: string;
  readonly people: readonly PastGovernor[];
  readonly invalid: number;
};

const pastGovernorMemo = new WeakMap<object, Map<string, Promise<PastGovernors>>>();

async function loadPastGovs(ctx: RunContext): Promise<PastGovernors> {
  const executives = await loadExecutives(ctx);
  const byId = new Map<string, PastGovernor>();
  const seen = new Set<string>();
  let invalid = 0;

  for (const person of executives.people) {
    if (person.state === 'US') continue;
    seen.add(person.id);
    if (pastGovernorRoles(person, ctx.today, { includeEndedToday: true }).length > 0) {
      byId.set(person.id, { ...person, folder: 'executive' });
    }
  }

  const entries = readTarGz(
    await openDatasetFile(ctx, executives.key),
    (path) => RETIRED_PATH.test(path) || LEGISLATURE_PATH.test(path),
  );
  for await (const entry of entries) {
    const retired = RETIRED_PATH.exec(entry.path);
    const state = (retired ?? LEGISLATURE_PATH.exec(entry.path))?.[1] ?? '';
    if (state === 'us') continue;
    const person = parseExecutive(Buffer.from(entry.bytes).toString('utf8'), state);
    if (person === null) {
      invalid += 1;
      continue;
    }
    if (seen.has(person.id)) {
      byId.delete(person.id);
      invalid += 1;
      continue;
    }
    seen.add(person.id);
    const folder = retired === null ? 'legislature' : 'retired';
    if (
      pastGovernorRoles(person, ctx.today, {
        retired: folder === 'retired',
        includeEndedToday: true,
      }).length > 0
    ) {
      byId.set(person.id, { ...person, folder });
    }
  }
  const people = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    key: executives.key,
    edition: executives.edition,
    commit: executives.commit,
    people,
    invalid,
  };
}

/**
 * Every person in the Open States tarball (`executive/`, `retired/`, `legislature/`) who holds an
 * ended governor role on or after `PAST_GOVERNOR_ROLES_FROM` (including roles ending on `today`),
 * read from the copy `loadExecutives` stored, once per run id.
 */
export function loadPastGovernors(ctx: RunContext): Promise<PastGovernors> {
  let runs = pastGovernorMemo.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    pastGovernorMemo.set(ctx.bucket, runs);
  }
  let pending = runs.get(ctx.runId);
  if (pending === undefined) {
    const started = loadPastGovs(ctx);
    const memo = runs;
    started.catch(() => memo.delete(ctx.runId));
    runs.set(ctx.runId, started);
    pending = started;
  }
  return pending;
}
