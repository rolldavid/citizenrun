// The crawl registries under data/crawl-registries/ (PIPE-data-registers): one file per category of
// official site the daily crawl checks, and the terms decisions for hosts held by the terms screen
// (D-945, D-331). No entry holds a person's name, an email address or a phone number.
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

/** The registry file of each category, under `data/crawl-registries/`. */
export const REGISTRY_FILES: Readonly<Record<Exclude<CrawlCategory, 'unit'>, string>> =
  Object.freeze({
    election_authority: 'election-authorities.yaml',
    legislature: 'legislatures.yaml',
    court: 'courts.yaml',
    party: 'parties.yaml',
    finance_agency: 'finance-agencies.yaml',
    other_public: 'other-public.yaml',
  });
export const TERMS_DECISIONS_FILE = 'terms-decisions.yaml';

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
  readonly category: Exclude<CrawlCategory, 'unit'>;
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
    if (category === 'unit') {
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
