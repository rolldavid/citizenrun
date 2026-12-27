// Civic-Data archive lead reader (CC0-1.0, https://github.com/CivicMirror/Civic-Data).
//
// Reads jurisdictions, organizations, posts, memberships, and person names from the repository
// tarball (`https://codeload.github.com/CivicMirror/Civic-Data/tar.gz/HEAD`) using streaming
// gzip/tar extraction. Strictly allowlists public civic fields and drops contact, address,
// phone, email, image, and candidacy fields at parse.
//
// IMPORTANT: Records emitted by this module are LEADS ONLY. A downstream reader must fetch and
// verify each candidate on the municipality's own official page before publishing any holder.
import type { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { openDatasetFile, requireDatasetFile } from './dataset.ts';
import { readTarGz } from './openstates-executive.ts';
import { officialUrl, words } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['civic-data'] as const;

export const CIVIC_DATA_DATASET = 'civic-data';
export const CIVIC_DATA_REPO_URL = 'https://github.com/CivicMirror/Civic-Data';
export const CIVIC_DATA_TARBALL_URL =
  'https://codeload.github.com/CivicMirror/Civic-Data/tar.gz/HEAD';
const TARBALL_FILE = 'head.tar.gz';
const DEFAULT_EDITION = 'head';
const COMMIT_SHA = /^[0-9a-f]{40}$/u;

export const CIVIC_DATA_JURISDICTION_PATH =
  /^[^/]+\/data\/us\/([a-z]{2})\/jurisdictions\/([a-z0-9-]+)\/[^/]+\.ya?ml$/u;
export const CIVIC_DATA_ORGANIZATION_PATH =
  /^[^/]+\/data\/us\/([a-z]{2})\/organizations\/([a-z0-9-]+)\/[^/]+\.ya?ml$/u;
export const CIVIC_DATA_POST_PATH =
  /^[^/]+\/data\/us\/([a-z]{2})\/posts\/([a-z0-9-]+)\/[^/]+\.ya?ml$/u;
export const CIVIC_DATA_MEMBERSHIP_PATH =
  /^[^/]+\/data\/us\/([a-z]{2})\/memberships\/([a-z0-9-]+)\/[^/]+\.ya?ml$/u;
export const CIVIC_DATA_PERSON_PATH =
  /^[^/]+\/data\/us\/([a-z]{2})\/people\/([a-z0-9-]+)\/[^/]+\.ya?ml$/u;

export type CivicDataHowSeated = 'elected' | 'appointed' | 'succeeded' | 'acting';
export type CivicDataTermEndSource = 'printed' | 'derived';
export type CivicDataPostSelectionMode = 'elected' | 'appointed' | 'mixed' | 'unknown';
export type CivicDataUnitKind = 'city' | 'town' | 'municipality';

export type CivicDataSourceRef = {
  readonly url: string;
  readonly note: string | null;
  readonly retrieved: string | null;
};

export type CivicDataJurisdiction = {
  readonly id: string;
  readonly state: string;
  readonly tier: string;
  readonly name: string;
  readonly municipalityName: string;
  readonly unitKind: CivicDataUnitKind;
  readonly divisionId: string;
  readonly classification: string;
  readonly governmentForm: string | null;
  readonly website: string | null;
  readonly officialsDirectoryUrl: string | null;
  readonly electionResultsUrl: string | null;
  readonly cmsPlatform: string | null;
  readonly sources: readonly CivicDataSourceRef[];
};

export type CivicDataOrganization = {
  readonly id: string;
  readonly state: string;
  readonly tier: string;
  readonly name: string;
  readonly jurisdictionId: string;
  readonly status: 'active' | 'inactive' | 'historical' | null;
  readonly totalSeats: number | null;
  readonly sources: readonly CivicDataSourceRef[];
};

export type CivicDataPost = {
  readonly id: string;
  readonly state: string;
  readonly tier: string;
  readonly organizationId: string;
  readonly title: string;
  readonly seats: number;
  readonly sources: readonly CivicDataSourceRef[];
};

export type CivicDataPerson = {
  readonly id: string;
  readonly state: string;
  readonly tier: string;
  readonly name: string;
  readonly verificationStatus: string | null;
};

export type CivicDataMembership = {
  readonly id: string;
  readonly state: string;
  readonly tier: string;
  readonly personId: string;
  readonly organizationId: string;
  readonly postId: string | null;
  readonly role: string;
  readonly seat: string | null;
  readonly start: string | null;
  readonly end: string | null;
  readonly termEndYear: number | null;
  readonly termEndSource: CivicDataTermEndSource | null;
  readonly termEndDerived: boolean;
  readonly howSeated: CivicDataHowSeated | null;
  readonly sources: readonly CivicDataSourceRef[];
};

/**
 * A resolved officeholder lead joined from jurisdiction, organization, post, person, and
 * membership files. Never publish directly from this record without live official-page proof.
 */
export type CivicDataLead = {
  readonly membershipId: string;
  readonly state: string;
  readonly tier: string;
  readonly jurisdictionId: string;
  readonly jurisdictionName: string;
  readonly municipalityName: string;
  readonly unitKind: CivicDataUnitKind;
  readonly organizationId: string;
  readonly organizationName: string;
  readonly postId: string | null;
  readonly postTitle: string;
  readonly postSeats: number | null;
  readonly personId: string;
  readonly personName: string;
  readonly role: string;
  readonly seat: string | null;
  readonly howSeated: CivicDataHowSeated | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly termEndYear: number | null;
  readonly termEndSource: CivicDataTermEndSource | null;
  readonly termEndDerived: boolean;
  readonly jurisdictionWebsite: string | null;
  readonly officialsDirectoryUrl: string | null;
  readonly sourceUrls: readonly string[];
  readonly retrievedOn: string | null;
};

/** Summary of one archive post and its observed membership selection mode for template checks. */
export type CivicDataPostSummary = {
  readonly state: string;
  readonly tier: string;
  readonly jurisdictionId: string;
  readonly jurisdictionName: string;
  readonly municipalityName: string;
  readonly unitKind: CivicDataUnitKind;
  readonly organizationId: string;
  readonly organizationName: string;
  readonly postId: string;
  readonly postTitle: string;
  readonly seats: number;
  readonly membershipCount: number;
  readonly selectionMode: CivicDataPostSelectionMode;
  readonly sourceUrls: readonly string[];
};

export type CivicDataArchive = {
  readonly key: string;
  readonly edition: string;
  readonly commit: string | null;
  readonly state: string;
  readonly jurisdictions: readonly CivicDataJurisdiction[];
  readonly organizations: readonly CivicDataOrganization[];
  readonly posts: readonly CivicDataPostSummary[];
  readonly leads: readonly CivicDataLead[];
  readonly invalid: number;
};

const PARTIAL_DATE_RE = /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/u;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const DERIVED_NOTE_RE =
  /\b(?:printed\+derived|derived|inferred|computed|calculated|worked\s+out\s+from)\b/iu;

const PartialDateValue = z
  .union([z.string(), z.date(), z.number().int(), z.null()])
  .transform((value) => {
    if (value === null) return null;
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    const cleaned = String(value).trim();
    return cleaned === '' ? null : cleaned;
  })
  .pipe(z.union([z.null(), z.string().regex(PARTIAL_DATE_RE)]));

const RetrievedDateValue = z.union([z.string(), z.date(), z.null()]).transform((value) => {
  if (value === null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const cleaned = value.trim();
  return ISO_DATE_RE.test(cleaned) ? cleaned : null;
});

const SourceRefSchema = z.object({
  url: z.string().min(1).max(2000),
  note: z.string().max(4000).optional(),
  retrieved: RetrievedDateValue.optional(),
});

const SourceRefListSchema = z.array(SourceRefSchema).max(50).optional();

// Use z.object (not strictObject) so unrequested keys (contact, addresses, image, candidacies,
// phone, email, fax, voter IDs) are dropped immediately at parse.
const JurisdictionSchema = z.object({
  id: z.string().min(1).max(300),
  name: z.string().min(1).max(200),
  state: z.string().regex(/^[a-z]{2}$/iu),
  division_id: z.string().min(1).max(300),
  classification: z.string().min(1).max(100),
  government_form: z.string().max(200).optional(),
  website: z.string().max(2000).optional(),
  site_intelligence: z
    .object({
      cms_platform: z.string().max(200).optional(),
      officials_directory_url: z.string().max(2000).optional(),
      election_results_url: z.string().max(2000).optional(),
    })
    .optional(),
  sources: SourceRefListSchema,
});

const OrganizationSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(300),
  jurisdiction_id: z.string().min(1).max(300),
  status: z.enum(['active', 'inactive', 'historical']).optional(),
  total_seats: z.number().int().min(1).max(500).optional(),
  sources: SourceRefListSchema,
});

const PostSchema = z.object({
  id: z.string().min(1).max(200),
  organization_id: z.string().min(1).max(200),
  title: z.string().min(1).max(300),
  seats: z.number().int().min(1).max(500),
  sources: SourceRefListSchema,
});

const PersonSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  verification: z
    .object({
      status: z.string().max(50).optional(),
    })
    .optional(),
});

const MembershipSchema = z.object({
  id: z.string().min(1).max(300),
  person_id: z.string().min(1).max(200),
  organization_id: z.string().min(1).max(200),
  post_id: z.string().min(1).max(200).optional(),
  role: z.string().min(1).max(300),
  seat: z.string().max(200).optional(),
  start: PartialDateValue.optional(),
  end: PartialDateValue.optional(),
  how_seated: z.enum(['elected', 'appointed', 'succeeded', 'acting']).optional(),
  sources: SourceRefListSchema,
});

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cleanOptionalText(value: string | undefined): string | null {
  if (value === undefined) return null;
  const cleaned = words(value);
  return cleaned === '' ? null : cleaned;
}

function parseSourceRefs(raw: z.infer<typeof SourceRefListSchema>): CivicDataSourceRef[] {
  if (raw === undefined) return [];
  const out: CivicDataSourceRef[] = [];
  for (const item of raw) {
    const rawUrl = words(item.url);
    if (rawUrl === '') continue;
    const safe = officialUrl(rawUrl);
    const note = cleanOptionalText(item.note);
    out.push({
      url: safe ?? rawUrl,
      note,
      retrieved: item.retrieved ?? null,
    });
  }
  return out;
}

/** Extracts the municipality display name and kind (`city`, `town`, or `municipality`). */
export function normalizeMunicipalityFromJurisdiction(rawName: string): {
  readonly municipalityName: string;
  readonly unitKind: CivicDataUnitKind;
} {
  const cleaned = words(rawName).replace(/,\s*MA$/iu, '');
  if (/^City\s+of\s+/iu.test(cleaned)) {
    return {
      municipalityName: words(cleaned.replace(/^City\s+of\s+/iu, '')),
      unitKind: 'city',
    };
  }
  if (/^Town\s+of\s+/iu.test(cleaned)) {
    return {
      municipalityName: words(cleaned.replace(/^Town\s+of\s+/iu, '')),
      unitKind: 'town',
    };
  }
  if (/\bCity$/iu.test(cleaned)) {
    return {
      municipalityName: words(cleaned.replace(/\s+City$/iu, '')),
      unitKind: 'city',
    };
  }
  if (/\bTown$/iu.test(cleaned)) {
    return {
      municipalityName: words(cleaned.replace(/\s+Town$/iu, '')),
      unitKind: 'town',
    };
  }
  return { municipalityName: cleaned, unitKind: 'municipality' };
}

/**
 * Extracts the term-end year and classifies whether the archive's end year was printed directly
 * or derived/computed from an election cycle (e.g. `PRINTED+DERIVED` or `End derived as 2029`).
 */
export function classifyTermEnd(
  end: string | null,
  sources: readonly CivicDataSourceRef[],
): {
  readonly termEndYear: number | null;
  readonly termEndSource: CivicDataTermEndSource | null;
  readonly termEndDerived: boolean;
} {
  if (end === null || !PARTIAL_DATE_RE.test(end)) {
    return { termEndYear: null, termEndSource: null, termEndDerived: false };
  }
  const year = Number.parseInt(end.slice(0, 4), 10);
  if (!Number.isInteger(year) || year < 1900 || year > 2100) {
    return { termEndYear: null, termEndSource: null, termEndDerived: false };
  }
  const isDerived = sources.some((src) => src.note !== null && DERIVED_NOTE_RE.test(src.note));
  return {
    termEndYear: year,
    termEndSource: isDerived ? 'derived' : 'printed',
    termEndDerived: isDerived,
  };
}

function parseYamlSafe(text: string, label: string): unknown {
  try {
    return parseYaml(text, label);
  } catch (error) {
    if (error instanceof DataFileError) return null;
    throw error;
  }
}

/** Parses one Civic-Data jurisdiction YAML file; returns null when invalid. */
export function parseCivicDataJurisdiction(
  text: string,
  state: string,
  tier: string,
): CivicDataJurisdiction | null {
  const raw = parseYamlSafe(text, 'civic-data-jurisdiction');
  if (raw === null) return null;
  const parsed = JurisdictionSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  const name = words(data.name);
  if (name === '' || looksPersonal(name)) return null;
  const { municipalityName, unitKind } = normalizeMunicipalityFromJurisdiction(name);
  return {
    id: data.id.trim(),
    state: state.toUpperCase(),
    tier,
    name,
    municipalityName,
    unitKind,
    divisionId: data.division_id.trim(),
    classification: data.classification.trim(),
    governmentForm: cleanOptionalText(data.government_form),
    website: officialUrl(data.website),
    officialsDirectoryUrl: officialUrl(data.site_intelligence?.officials_directory_url),
    electionResultsUrl: officialUrl(data.site_intelligence?.election_results_url),
    cmsPlatform: cleanOptionalText(data.site_intelligence?.cms_platform),
    sources: parseSourceRefs(data.sources),
  };
}

/** Parses one Civic-Data organization YAML file; returns null when invalid. */
export function parseCivicDataOrganization(
  text: string,
  state: string,
  tier: string,
): CivicDataOrganization | null {
  const raw = parseYamlSafe(text, 'civic-data-organization');
  if (raw === null) return null;
  const parsed = OrganizationSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  const name = words(data.name);
  if (name === '' || looksPersonal(name)) return null;
  return {
    id: data.id.trim(),
    state: state.toUpperCase(),
    tier,
    name,
    jurisdictionId: data.jurisdiction_id.trim(),
    status: data.status ?? null,
    totalSeats: data.total_seats ?? null,
    sources: parseSourceRefs(data.sources),
  };
}

/** Parses one Civic-Data post YAML file; returns null when invalid. */
export function parseCivicDataPost(
  text: string,
  state: string,
  tier: string,
): CivicDataPost | null {
  const raw = parseYamlSafe(text, 'civic-data-post');
  if (raw === null) return null;
  const parsed = PostSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  const title = words(data.title);
  if (title === '' || looksPersonal(title)) return null;
  return {
    id: data.id.trim(),
    state: state.toUpperCase(),
    tier,
    organizationId: data.organization_id.trim(),
    title,
    seats: data.seats,
    sources: parseSourceRefs(data.sources),
  };
}

/**
 * Parses one Civic-Data person YAML file strictly on `id`, `name`, and `verification.status`.
 * Contact details, emails, phones, addresses, images, and candidacies are dropped at parse.
 */
export function parseCivicDataPerson(
  text: string,
  state: string,
  tier: string,
): CivicDataPerson | null {
  const raw = parseYamlSafe(text, 'civic-data-person');
  if (raw === null) return null;
  const parsed = PersonSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  const name = words(data.name);
  if (name === '' || looksPersonal(name)) return null;
  return {
    id: data.id.trim(),
    state: state.toUpperCase(),
    tier,
    name,
    verificationStatus: cleanOptionalText(data.verification?.status),
  };
}

/** Parses one Civic-Data membership YAML file, classifying printed vs derived term ends. */
export function parseCivicDataMembership(
  text: string,
  state: string,
  tier: string,
): CivicDataMembership | null {
  const raw = parseYamlSafe(text, 'civic-data-membership');
  if (raw === null) return null;
  const parsed = MembershipSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  const role = words(data.role);
  if (role === '' || looksPersonal(role)) return null;
  const seat = cleanOptionalText(data.seat);
  if (seat !== null && looksPersonal(seat)) return null;
  const sources = parseSourceRefs(data.sources);
  const end = data.end ?? null;
  const { termEndYear, termEndSource, termEndDerived } = classifyTermEnd(end, sources);
  return {
    id: data.id.trim(),
    state: state.toUpperCase(),
    tier,
    personId: data.person_id.trim(),
    organizationId: data.organization_id.trim(),
    postId: data.post_id?.trim() ?? null,
    role,
    seat,
    start: data.start ?? null,
    end,
    termEndYear,
    termEndSource,
    termEndDerived,
    howSeated: data.how_seated ?? null,
    sources,
  };
}

function collectSafeUrls(...lists: readonly (readonly CivicDataSourceRef[])[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const ref of list) {
      const safe = officialUrl(ref.url);
      if (safe !== null && !seen.has(safe)) {
        seen.add(safe);
        out.push(safe);
      }
    }
  }
  return out;
}

function latestRetrievedDate(sources: readonly CivicDataSourceRef[]): string | null {
  let latest: string | null = null;
  for (const ref of sources) {
    if (ref.retrieved !== null && (latest === null || ref.retrieved > latest)) {
      latest = ref.retrieved;
    }
  }
  return latest;
}

function summarizeSelectionMode(
  memberships: readonly CivicDataMembership[],
): CivicDataPostSelectionMode {
  if (memberships.length === 0) return 'unknown';
  const modes = new Set<CivicDataHowSeated>();
  for (const m of memberships) {
    if (m.howSeated !== null) modes.add(m.howSeated);
  }
  if (modes.size === 0) return 'unknown';
  if (modes.size === 1) {
    if (modes.has('elected')) return 'elected';
    if (modes.has('appointed')) return 'appointed';
    return 'unknown';
  }
  return 'mixed';
}

export type ParseCivicDataOptions = {
  readonly state?: string | undefined;
  readonly tiers?: readonly string[] | undefined;
};

/**
 * Streams a Civic-Data `.tar.gz` archive and resolves cross-linked leads and post summaries for
 * the requested state (defaults to `'MA'`) and tiers (defaults to `['municipal']`).
 */
export async function parseCivicDataTarGz(
  stream: Readable,
  opts?: ParseCivicDataOptions,
): Promise<Omit<CivicDataArchive, 'key' | 'edition'>> {
  const targetState = (opts?.state ?? 'MA').toLowerCase();
  const tierSet =
    opts?.tiers !== undefined && opts.tiers.length > 0
      ? new Set(opts.tiers.map((t) => t.toLowerCase()))
      : new Set(['municipal']);

  const jurisdictionsById = new Map<string, CivicDataJurisdiction>();
  const organizationsById = new Map<string, CivicDataOrganization>();
  const postsById = new Map<string, CivicDataPost>();
  const peopleById = new Map<string, CivicDataPerson>();
  const memberships: CivicDataMembership[] = [];
  const global: { comment: string | null } = { comment: null };
  let invalid = 0;

  const keep = (path: string): boolean => {
    const match =
      CIVIC_DATA_JURISDICTION_PATH.exec(path) ??
      CIVIC_DATA_ORGANIZATION_PATH.exec(path) ??
      CIVIC_DATA_POST_PATH.exec(path) ??
      CIVIC_DATA_MEMBERSHIP_PATH.exec(path) ??
      CIVIC_DATA_PERSON_PATH.exec(path);
    if (match === null) return false;
    const st = match[1]?.toLowerCase() ?? '';
    const tier = match[2]?.toLowerCase() ?? '';
    return st === targetState && tierSet.has(tier);
  };

  const entries = readTarGz(stream, keep, {
    onGlobalHeader(records) {
      global.comment = records.get('comment') ?? null;
    },
  });

  for await (const entry of entries) {
    const text = Buffer.from(entry.bytes).toString('utf8');
    let m: RegExpExecArray | null;
    if ((m = CIVIC_DATA_JURISDICTION_PATH.exec(entry.path)) !== null) {
      const jur = parseCivicDataJurisdiction(text, m[1] ?? targetState, m[2] ?? 'municipal');
      if (jur === null) invalid += 1;
      else jurisdictionsById.set(jur.id, jur);
    } else if ((m = CIVIC_DATA_ORGANIZATION_PATH.exec(entry.path)) !== null) {
      const org = parseCivicDataOrganization(text, m[1] ?? targetState, m[2] ?? 'municipal');
      if (org === null) invalid += 1;
      else organizationsById.set(org.id, org);
    } else if ((m = CIVIC_DATA_POST_PATH.exec(entry.path)) !== null) {
      const post = parseCivicDataPost(text, m[1] ?? targetState, m[2] ?? 'municipal');
      if (post === null) invalid += 1;
      else postsById.set(post.id, post);
    } else if ((m = CIVIC_DATA_PERSON_PATH.exec(entry.path)) !== null) {
      const person = parseCivicDataPerson(text, m[1] ?? targetState, m[2] ?? 'municipal');
      if (person === null) invalid += 1;
      else peopleById.set(person.id, person);
    } else if ((m = CIVIC_DATA_MEMBERSHIP_PATH.exec(entry.path)) !== null) {
      const mem = parseCivicDataMembership(text, m[1] ?? targetState, m[2] ?? 'municipal');
      if (mem === null) invalid += 1;
      else memberships.push(mem);
    }
  }

  const membershipsByPost = new Map<string, CivicDataMembership[]>();
  const leads: CivicDataLead[] = [];

  for (const mem of memberships) {
    if (mem.postId !== null) {
      const bucket = membershipsByPost.get(mem.postId);
      if (bucket === undefined) membershipsByPost.set(mem.postId, [mem]);
      else bucket.push(mem);
    }

    const person = peopleById.get(mem.personId);
    const org = organizationsById.get(mem.organizationId);
    if (person === undefined || org === undefined) {
      invalid += 1;
      continue;
    }
    const jur = jurisdictionsById.get(org.jurisdictionId);
    if (jur === undefined) {
      invalid += 1;
      continue;
    }
    const post = mem.postId !== null ? (postsById.get(mem.postId) ?? null) : null;
    const sourceUrls = collectSafeUrls(mem.sources, post?.sources ?? [], org.sources);
    if (jur.officialsDirectoryUrl !== null && !sourceUrls.includes(jur.officialsDirectoryUrl)) {
      sourceUrls.push(jur.officialsDirectoryUrl);
    }

    leads.push({
      membershipId: mem.id,
      state: jur.state,
      tier: mem.tier,
      jurisdictionId: jur.id,
      jurisdictionName: jur.name,
      municipalityName: jur.municipalityName,
      unitKind: jur.unitKind,
      organizationId: org.id,
      organizationName: org.name,
      postId: post?.id ?? mem.postId,
      postTitle: post?.title ?? mem.role,
      postSeats: post?.seats ?? null,
      personId: person.id,
      personName: person.name,
      role: mem.role,
      seat: mem.seat,
      howSeated: mem.howSeated,
      termStart: mem.start,
      termEnd: mem.end,
      termEndYear: mem.termEndYear,
      termEndSource: mem.termEndSource,
      termEndDerived: mem.termEndDerived,
      jurisdictionWebsite: jur.website,
      officialsDirectoryUrl: jur.officialsDirectoryUrl,
      sourceUrls,
      retrievedOn: latestRetrievedDate(mem.sources),
    });
  }

  const posts: CivicDataPostSummary[] = [];
  for (const post of postsById.values()) {
    const org = organizationsById.get(post.organizationId);
    if (org === undefined) continue;
    const jur = jurisdictionsById.get(org.jurisdictionId);
    if (jur === undefined) continue;
    const postMemberships = membershipsByPost.get(post.id) ?? [];
    const sourceUrls = collectSafeUrls(
      post.sources,
      org.sources,
      ...postMemberships.map((m) => m.sources),
    );
    posts.push({
      state: jur.state,
      tier: post.tier,
      jurisdictionId: jur.id,
      jurisdictionName: jur.name,
      municipalityName: jur.municipalityName,
      unitKind: jur.unitKind,
      organizationId: org.id,
      organizationName: org.name,
      postId: post.id,
      postTitle: post.title,
      seats: post.seats,
      membershipCount: postMemberships.length,
      selectionMode: summarizeSelectionMode(postMemberships),
      sourceUrls,
    });
  }

  const jurisdictions = [...jurisdictionsById.values()].sort((a, b) => byteOrder(a.id, b.id));
  const organizations = [...organizationsById.values()].sort((a, b) => byteOrder(a.id, b.id));
  posts.sort((a, b) => byteOrder(a.postId, b.postId));
  leads.sort(
    (a, b) =>
      byteOrder(a.municipalityName, b.municipalityName) ||
      byteOrder(a.postTitle, b.postTitle) ||
      byteOrder(a.personName, b.personName) ||
      byteOrder(a.membershipId, b.membershipId),
  );

  const commit = global.comment !== null && COMMIT_SHA.test(global.comment) ? global.comment : null;
  return {
    commit,
    state: targetState.toUpperCase(),
    jurisdictions,
    organizations,
    posts,
    leads,
    invalid,
  };
}

export type LoadCivicDataOptions = ParseCivicDataOptions & {
  readonly edition?: string | undefined;
  readonly tarballUrl?: string | undefined;
};

const memo = new WeakMap<object, Map<string, Promise<CivicDataArchive>>>();

async function loadArchive(
  ctx: RunContext,
  opts?: LoadCivicDataOptions,
): Promise<CivicDataArchive> {
  const edition = opts?.edition ?? DEFAULT_EDITION;
  const tarballUrl = opts?.tarballUrl ?? CIVIC_DATA_TARBALL_URL;
  const key = await requireDatasetFile(ctx, {
    dataset: CIVIC_DATA_DATASET,
    edition,
    url: tarballUrl,
    file: TARBALL_FILE,
  });
  const parsed = await parseCivicDataTarGz(await openDatasetFile(ctx, key), opts);
  return {
    key,
    edition,
    ...parsed,
  };
}

/**
 * Downloads (with conditional caching) and parses the Civic-Data archive tarball for the given
 * state and tiers once per run id. Throws `DatasetUnavailableError` when unavailable.
 */
export function loadCivicDataLeads(
  ctx: RunContext,
  opts?: LoadCivicDataOptions,
): Promise<CivicDataArchive> {
  let runs = memo.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    memo.set(ctx.bucket, runs);
  }
  const stateKey = (opts?.state ?? 'MA').toUpperCase();
  const tiersKey = (opts?.tiers ?? ['municipal'])
    .map((t) => t.toLowerCase())
    .sort()
    .join(',');
  const editionKey = opts?.edition ?? DEFAULT_EDITION;
  const urlKey = opts?.tarballUrl ?? CIVIC_DATA_TARBALL_URL;
  const cacheKey = `${ctx.runId}|${stateKey}|${tiersKey}|${editionKey}|${urlKey}`;
  let pending = runs.get(cacheKey);
  if (pending === undefined) {
    const started = loadArchive(ctx, opts);
    runs.set(cacheKey, started);
    started.catch(() => runs.delete(cacheKey));
    pending = started;
  }
  return pending;
}
