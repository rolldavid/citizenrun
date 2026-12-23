// The crawl registries under data/crawl-registries/ (PIPE-data-registers): one file per category of
// official site the daily crawl checks, and the terms decisions for hosts held by the terms screen
// (D-945, D-331), and the verified additions and corrections to the discovered governing bodies
// (`governing-bodies.yaml`). No entry holds a person's name, an email address or a phone number.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  EMAIL,
  IsoDateSchema,
  PHONE,
  RefIdSchema,
  STREET_ADDRESS,
  SafeUrlSchema,
  StateCodeSchema,
  text,
} from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import type { StageId } from '../lib/runner.ts';
import { DataFileError, readYamlFile } from '../lib/yaml.ts';
import { CRAWL_CATEGORIES } from './sizing.ts';
import type { CrawlCategory } from './sizing.ts';

export { CRAWL_CATEGORIES };
export type { CrawlCategory };

/** The kinds of page the daily crawl watches; the same list as `ChangeEventSchema.page_kind` (PIPE-bucket-layout). */
export const WATCHED_PAGE_KINDS = [
  'site',
  'notice',
  'calendar',
  'roster',
  'statute',
  'candidate_list_page',
  'finance',
  'minutes',
  'agenda',
  'roll_calls',
] as const;
export type WatchedPageKind = (typeof WATCHED_PAGE_KINDS)[number];

/** PIPE-page-selection: a site's watch list holds at most 12 pages. */
export const REGISTRY_PAGES_MAX = 12;

/** The categories whose sites a registry file lists with CrawlRegistryEntrySchema. */
export type RegistryCategory = Exclude<CrawlCategory, 'unit' | 'governing_body'>;

/** The registry file of each category, under `data/crawl-registries/`. */
export const REGISTRY_FILES: Readonly<Record<RegistryCategory, string>> = Object.freeze({
  election_authority: 'election-authorities.yaml',
  legislature: 'legislatures.yaml',
  court: 'courts.yaml',
  party: 'parties.yaml',
  finance_agency: 'finance-agencies.yaml',
  other_public: 'other-public.yaml',
});
export const TERMS_DECISIONS_FILE = 'terms-decisions.yaml';
/** The verified additions and corrections to the discovered governing bodies. */
export const GOVERNING_BODIES_FILE = 'governing-bodies.yaml';

/** The folder of the registries. */
export function crawlRegistriesDir(): string {
  return join(dataDir(), 'crawl-registries');
}

/** The personal-data patterns of 08 10.1 a registry string must not match. */
const PERSONAL_PATTERNS: readonly { readonly pattern: RegExp; readonly what: string }[] = [
  { pattern: EMAIL, what: 'an email address' },
  { pattern: PHONE, what: 'a phone number' },
  { pattern: STREET_ADDRESS, what: 'a street address' },
];

/** The first personal-data pattern the value matches, or null. */
export function personalMatch(value: string): string | null {
  return PERSONAL_PATTERNS.find(({ pattern }) => pattern.test(value))?.what ?? null;
}

/** A string that refuses the personal-data patterns. */
function noPersonal<T extends z.ZodType<string>>(schema: T) {
  return schema.superRefine((value, ctx) => {
    const what = personalMatch(value);
    if (what !== null) {
      ctx.addIssue({ code: 'custom', message: `holds ${what}` });
    }
  });
}

const RegistryUrlSchema = noPersonal(SafeUrlSchema);
const HostSchema = z
  .string()
  .max(253)
  .regex(
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
    'not a lower-case host name',
  );

export const RegistryKeySchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{1,80}$/, 'not a registry key');
export const RegistryStateSchema = z.union([StateCodeSchema, z.literal('US')]);

export const WatchedPageSchema = z.strictObject({
  url: RegistryUrlSchema,
  page_kind: z.enum(WATCHED_PAGE_KINDS),
});
export type WatchedPage = z.infer<typeof WatchedPageSchema>;

/** The official list an entry was read on: its `data/sources.yaml` id and the page. */
export const ListedBySchema = z.strictObject({
  source: noPersonal(RefIdSchema.max(100)),
  page: RegistryUrlSchema,
});
export type ListedBy = z.infer<typeof ListedBySchema>;

/** The site's terms as the listing package read them (D-331 rule 6). */
export const RegistryTermsSchema = z
  .strictObject({
    url: RegistryUrlSchema.nullable(),
    read_on: IsoDateSchema,
    decision: z.enum(['allow', 'no_terms_found']),
  })
  .superRefine((terms, ctx) => {
    if (terms.decision === 'allow' && terms.url === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['url'],
        message: 'terms read as allow need their url',
      });
    }
    if (terms.decision === 'no_terms_found' && terms.url !== null) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'no terms found has no url' });
    }
  });

export const CrawlRegistryEntrySchema = z.strictObject({
  key: noPersonal(RegistryKeySchema),
  state: RegistryStateSchema,
  name: noPersonal(text(200)),
  site: RegistryUrlSchema,
  pages: z.array(WatchedPageSchema).max(REGISTRY_PAGES_MAX),
  listed_by: ListedBySchema,
  read_on: IsoDateSchema,
  terms: RegistryTermsSchema,
  notes: noPersonal(text(1000)).optional(),
});
export type CrawlRegistryEntry = z.infer<typeof CrawlRegistryEntrySchema>;

/** One registry file: an array of entries whose keys are unique in the file. */
export const CrawlRegistryFileSchema = z
  .array(CrawlRegistryEntrySchema)
  .max(20_000)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of entries.entries()) {
      if (seen.has(entry.key)) {
        ctx.addIssue({ code: 'custom', path: [index, 'key'], message: 'a duplicate key' });
      }
      seen.add(entry.key);
    }
  });

/** The orchestrator's decision on a host the terms screen held (ruling R1 of D-945). */
export const TermsDecisionSchema = z.strictObject({
  host: HostSchema,
  decision: z.enum(['allow', 'refuse']),
  sentence: noPersonal(text(1000)),
  read_on: IsoDateSchema,
});
export type TermsDecision = z.infer<typeof TermsDecisionSchema>;

export const TermsDecisionsFileSchema = z
  .array(TermsDecisionSchema)
  .max(50_000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    for (const [index, row] of rows.entries()) {
      if (seen.has(row.host)) {
        ctx.addIssue({ code: 'custom', path: [index, 'host'], message: 'a duplicate host' });
      }
      seen.add(row.host);
    }
  });

/** A registry entry with the category of the file it is listed in. */
export type CategorisedEntry = {
  readonly category: RegistryCategory;
  readonly entry: CrawlRegistryEntry;
};

export type CrawlRegistries = {
  readonly entries: readonly CategorisedEntry[];
  readonly termsDecisions: readonly TermsDecision[];
};

/**
 * Refuses a key listed in more than one registry file: each problem names both files and the key,
 * never another value.
 */
export function checkKeysAcrossFiles(
  files: readonly { readonly file: string; readonly entries: readonly CrawlRegistryEntry[] }[],
): void {
  const firstFile = new Map<string, string>();
  const problems: string[] = [];
  for (const { file, entries } of files) {
    for (const entry of entries) {
      const earlier = firstFile.get(entry.key);
      if (earlier === undefined) {
        firstFile.set(entry.key, file);
      } else if (earlier !== file) {
        problems.push(`${file}: the key ${entry.key} is already listed in ${earlier}`);
      }
    }
  }
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
}

/**
 * Every registry file present in `dir` and its terms decisions, validated; a missing file is an
 * empty list. Throws DataFileError with every problem.
 */
export async function loadCrawlRegistries(
  dir: string = crawlRegistriesDir(),
): Promise<CrawlRegistries> {
  const files: {
    file: string;
    category: CategorisedEntry['category'];
    entries: CrawlRegistryEntry[];
  }[] = [];
  const problems: string[] = [];
  for (const category of CRAWL_CATEGORIES) {
    if (category === 'unit' || category === 'governing_body') {
      continue;
    }
    const file = REGISTRY_FILES[category];
    const path = join(dir, file);
    if (!existsSync(path)) {
      continue;
    }
    try {
      files.push({ file, category, entries: await readYamlFile(path, CrawlRegistryFileSchema) });
    } catch (error) {
      if (error instanceof DataFileError) {
        problems.push(...error.problems);
        continue;
      }
      throw error;
    }
  }
  let termsDecisions: TermsDecision[] = [];
  const termsPath = join(dir, TERMS_DECISIONS_FILE);
  if (existsSync(termsPath)) {
    try {
      termsDecisions = await readYamlFile(termsPath, TermsDecisionsFileSchema);
    } catch (error) {
      if (error instanceof DataFileError) {
        problems.push(...error.problems);
      } else {
        throw error;
      }
    }
  }
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  checkKeysAcrossFiles(files);
  return {
    entries: files.flatMap(({ category, entries }) =>
      entries.map((entry) => ({ category, entry })),
    ),
    termsDecisions,
  };
}

// ---------------------------------------------------------------------------------------------
// Governing bodies (the `governing_body` category): one row per county, city, township, school
// district or special district governing body, with the pages of the body on its official site.

/** The stage whose output lists the discovered bodies: `stage-out/s09-bodies/<ST>/`. */
export const BODIES_STAGE: StageId = 's09-bodies';
/** The discovered bodies, one row per body (`bodies.ndjson.gz`). */
export const BODIES_FILE = 'bodies';
/** What discovery found for each unit it read, one row per unit (`units.ndjson.gz`). */
export const BODY_UNITS_FILE = 'units';

/** What a body's page is for. */
export const GOVERNING_BODY_ROLES = [
  'home',
  'members',
  'meetings',
  'compensation',
  'contact',
] as const;
export type GoverningBodyRole = (typeof GOVERNING_BODY_ROLES)[number];

/** The watched page kind of each role: a members page is a roster, every other page a site page. */
export const BODY_ROLE_PAGE_KIND: Readonly<Record<GoverningBodyRole, WatchedPageKind>> =
  Object.freeze({
    home: 'site',
    members: 'roster',
    meetings: 'site',
    compensation: 'site',
    contact: 'site',
  });

/** The site or meeting platform a body's pages are published with, known by its markers. */
export const BODY_PLATFORMS = [
  'civicplus',
  'granicus',
  'revize',
  'legistar',
  'primegov',
  'escribe',
  'municode',
  'finalsite',
  'edlio',
  'apptegy',
  'blackboard',
  'schoolmessenger',
  'parentsquare',
  'townweb',
  'wordpress',
  'drupal',
  'boarddocs',
  'civicweb',
  'civicclerk',
  'other',
] as const;
export type BodyPlatform = (typeof BODY_PLATFORMS)[number];

/** Platforms a body is recorded on but that are never crawled (D-331). */
export const FORBIDDEN_BODY_PLATFORMS = [
  'boarddocs',
  'civicweb',
  'civicclerk',
  'municode',
] as const;
export type ForbiddenBodyPlatform = (typeof FORBIDDEN_BODY_PLATFORMS)[number];

/** Only the meeting domains of each forbidden platform, including their subdomains. */
const FORBIDDEN_PLATFORM_DOMAINS: readonly (readonly [string, ForbiddenBodyPlatform])[] = [
  ['boarddocs.com', 'boarddocs'],
  ['civicweb.net', 'civicweb'],
  ['civicclerk.com', 'civicclerk'],
  ['municodemeetings.com', 'municode'],
  ['meetings.municode.com', 'municode'],
];

/** The forbidden platform a host belongs to, or null. */
export function forbiddenPlatformOf(host: string): ForbiddenBodyPlatform | null {
  const lower = host.toLowerCase().replace(/\.$/, '');
  for (const [domain, platform] of FORBIDDEN_PLATFORM_DOMAINS) {
    if (lower === domain || lower.endsWith(`.${domain}`)) {
      return platform;
    }
  }
  return null;
}

/** The forbidden platform a URL is on, or null (a URL that does not parse is on none). */
export function forbiddenPlatformOfUrl(url: string): ForbiddenBodyPlatform | null {
  try {
    return forbiddenPlatformOf(new URL(url).hostname);
  } catch {
    return null;
  }
}

/** Where a body's site was found. */
export const BODY_FOUND_VIA = [
  'unit_website',
  'census_listing',
  'state_directory',
  'legistar',
  'nces',
  'civic_platform',
  'dotgov',
  'registry',
] as const;
export type BodyFoundVia = (typeof BODY_FOUND_VIA)[number];

/**
 * A word every governing body's name holds. A name without one (a person's name, a department) is
 * refused.
 */
export const BODY_NAME_WORD =
  /\b(?:council|board|commission|commissioners|supervisors|trustees|directors|alder(?:m[ae]n|wom[ae]n|persons)|select(?:m[ae]n|wom[ae]n|persons)|select\s?board|council(?:l)?ors|councilmembers|legislature|legislators|freeholders|fiscal court|commissioners'? court|quorum court|police jury|school committee|township committee|burgesses|representatives|assembly)\b/i;

const BodyNameSchema = noPersonal(text(200)).refine(
  (name) => BODY_NAME_WORD.test(name),
  'does not name a governing body',
);

/** A unit's key as stage 1 writes it: `census:<PID6>`. */
export const BodyUnitKeySchema = z.string().regex(/^census:\d{6}$/, 'not a unit key');

const BodyUrlSchema = RegistryUrlSchema.refine(
  (url) => forbiddenPlatformOfUrl(url) === null,
  'on a platform that is not crawled',
);

export const GoverningBodyPageSchema = z
  .strictObject({
    url: BodyUrlSchema,
    page_kind: z.enum(WATCHED_PAGE_KINDS),
    role: z.enum(GOVERNING_BODY_ROLES),
  })
  .superRefine((page, ctx) => {
    if (page.page_kind !== BODY_ROLE_PAGE_KIND[page.role]) {
      ctx.addIssue({
        code: 'custom',
        path: ['page_kind'],
        message: `a ${page.role} page is watched as ${BODY_ROLE_PAGE_KIND[page.role]}`,
      });
    }
  });
export type GoverningBodyPage = z.infer<typeof GoverningBodyPageSchema>;

const governingBodyFields = {
  unit_key: BodyUnitKeySchema,
  office_type_ids: z.array(RefIdSchema).min(1).max(10),
  name: BodyNameSchema,
  site: BodyUrlSchema,
  platform: z.enum(BODY_PLATFORMS),
  pages: z.array(GoverningBodyPageSchema).min(1).max(REGISTRY_PAGES_MAX),
  found_via: z.enum(BODY_FOUND_VIA),
  read_on: IsoDateSchema,
  terms: RegistryTermsSchema,
};

function checkBody(
  body: {
    readonly office_type_ids: readonly string[];
    readonly pages: readonly GoverningBodyPage[];
  },
  ctx: z.RefinementCtx,
): void {
  const ids = new Set<string>();
  body.office_type_ids.forEach((id, index) => {
    if (ids.has(id)) {
      ctx.addIssue({ code: 'custom', path: ['office_type_ids', index], message: 'listed twice' });
    }
    ids.add(id);
  });
  const urls = new Set<string>();
  body.pages.forEach((page, index) => {
    if (urls.has(page.url)) {
      ctx.addIssue({ code: 'custom', path: ['pages', index, 'url'], message: 'listed twice' });
    }
    urls.add(page.url);
  });
}

/** One row of `stage-out/s09-bodies/<ST>/bodies.ndjson.gz`: a discovered governing body. */
export const GoverningBodyRowSchema = z.strictObject(governingBodyFields).superRefine(checkBody);
export type GoverningBodyRow = z.infer<typeof GoverningBodyRowSchema>;

// Older discoveries could include Municode meeting pages alongside the unit's own pages.
// Validate the original shape (including duplicates and role checks) before dropping only
// those links. A blocked site still fails. A unit with no pages left needs rediscovery.
const StoredBodyPageSchema = GoverningBodyPageSchema.safeExtend({ url: RegistryUrlSchema });
export const StoredGoverningBodySchema = GoverningBodyRowSchema.safeExtend({
  pages: z.array(StoredBodyPageSchema).min(1).max(REGISTRY_PAGES_MAX),
})
  .transform((row) => {
    const pages = row.pages.filter((page) => forbiddenPlatformOfUrl(page.url) !== 'municode');
    return pages.length === 0 ? null : { ...row, pages };
  })
  .pipe(GoverningBodyRowSchema.nullable());

/** One entry of `governing-bodies.yaml`: a verified body that adds to or corrects a discovered one. */
export const GoverningBodyEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    ...governingBodyFields,
    notes: noPersonal(text(1000)).optional(),
  })
  .superRefine(checkBody);
export type GoverningBodyEntry = z.infer<typeof GoverningBodyEntrySchema>;

/** `governing-bodies.yaml`: at most one entry per unit. */
export const GoverningBodiesFileSchema = z
  .array(GoverningBodyEntrySchema)
  .max(50_000)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of entries.entries()) {
      if (seen.has(entry.unit_key)) {
        ctx.addIssue({ code: 'custom', path: [index, 'unit_key'], message: 'a duplicate unit' });
      }
      seen.add(entry.unit_key);
    }
  });

/** `governing-bodies.yaml` validated; a missing file is an empty list. Throws DataFileError. */
export async function loadGoverningBodies(
  dir: string = crawlRegistriesDir(),
): Promise<readonly GoverningBodyEntry[]> {
  const path = join(dir, GOVERNING_BODIES_FILE);
  if (!existsSync(path)) {
    return [];
  }
  return readYamlFile(path, GoverningBodiesFileSchema);
}
