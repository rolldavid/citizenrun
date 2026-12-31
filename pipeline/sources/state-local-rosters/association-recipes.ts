// Generic recipe-driven roster reader for public state municipal leagues, county/township
// associations, regional councils, and state party county-chair rosters (DN-175).
//
// Enforces all DN-175 guardrails across every recipe:
// - Every recipe MUST declare non-empty `stopWords` so staff sections are never read as elected
//   officials.
// - All 8 private databases (`ballotpedia.org`, `ballotready.org`, `cicerodata.com`, `ncsl.org`,
//   `csg.org`, `littlesis.org`, `trackaipac.com`, `legiscan.com`), `efdsearch.senate.gov`,
//   `go.boarddocs.com`, private compiled guides, and the Missouri coroners roster are strictly
//   blocked at schema validation AND runtime.
// - Undated association rosters (`hasEditionDate: false`) always emit `asOf: null` and NEVER
//   override a dated official source (`canAssociationRecipeOverride`).
// - Signal-only recipes (`confidence: 'signal_only'`, such as `ne-lonm-changes`) emit change
//   signals and NEVER emit seated `DirectoryRow` holders.
// - Personal contact data (emails, phones, street/PO addresses, social handles) is stripped
//   immediately at parse and validated through `cleanRows`.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  isIsoDate,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['association-roster-recipes'] as const;

export const ASSOCIATION_RECIPES_KEY = 'association-roster-recipes';

/**
 * Strictly blocked private compiled databases, BoardDocs, eFD, and excluded association hosts.
 * No recipe or fetched document from these hosts (or any subdomain) may ever be loaded.
 */
export const FORBIDDEN_ASSOCIATION_HOSTS: readonly string[] = Object.freeze([
  'ballotpedia.org',
  'ballotready.org',
  'cicerodata.com',
  'ncsl.org',
  'csg.org',
  'littlesis.org',
  'trackaipac.com',
  'legiscan.com',
  'efdsearch.senate.gov',
  'go.boarddocs.com',
  'mcmea.org',
  'mocoroners.org',
  'votesmart.org',
  'opensecrets.org',
  'followthemoney.org',
  'knowwho.com',
  'leadershipconnect.io',
]);

/** Explicitly excluded association recipe IDs (DN-175: Missouri coroners roster accuracy failure). */
export const BLOCKED_ASSOCIATION_RECIPE_IDS: readonly string[] = Object.freeze([
  'mo-coroners',
  'mocoroners',
  'mo-mcmea-coroners',
]);

export const ASSOCIATION_RECIPES_SOURCE: DirectorySource = {
  key: ASSOCIATION_RECIPES_KEY,
  state: 'US',
  name: 'Public League and Association Roster Recipes',
  publisher: 'State Municipal Leagues, Regional Councils, and County/Party Associations',
  url: 'https://www.gacities.com/gma-cities-districts/',
  hosts: [
    'www.gacities.com',
    'mrsc.org',
    'coronersillinois.org',
    'ohiogop.org',
    'algop.org',
    'www.marktwaincog.com',
    'www.trailsrpc.org',
    'www.mma.org',
    'www.clarioncountyato.org',
    'www.akml.org',
    'www.woodcountytownships.com',
    'www.cccsba.org',
    'www.jclcky.com',
    'www.kipda.org',
    'www.nwarpc.org',
    'metroplan.org',
    'www.lonm.org',
    'www.okdemocrats.org',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'asOf',
    'selection',
  ],
  notes:
    'One recipe-driven reader covering 17 public municipal-league, regional-council, county-association, and state-party rosters across five document shapes. Enforces stop-words, blocks private databases and Missouri coroners, strips all contact details, and never lets undated lists beat dated official sources.',
};

const MAX_BYTES = 4_000_000;

/** Extracts a normalized lowercase hostname from a URL or bare host string. */
function extractHost(urlOrHost: string): string | null {
  const trimmed = urlOrHost.trim().toLowerCase();
  if (trimmed === '') return null;
  if (trimmed.includes('://')) {
    try {
      return new URL(trimmed).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
  const hostPart = trimmed.split('/')[0]?.split(':')[0] ?? '';
  return hostPart === '' ? null : hostPart;
}

/** True when `urlOrHost` belongs to any forbidden private database or blocked association host. */
export function isForbiddenAssociationHost(urlOrHost: string): boolean {
  const host = extractHost(urlOrHost);
  if (host === null) return true;
  return FORBIDDEN_ASSOCIATION_HOSTS.some(
    (blocked) => host === blocked || host.endsWith(`.${blocked}`),
  );
}

/** True when a recipe ID refers to a blocked association source (such as Missouri coroners). */
export function isBlockedAssociationRecipeId(id: string): boolean {
  const normalized = id.trim().toLowerCase();
  if (BLOCKED_ASSOCIATION_RECIPE_IDS.includes(normalized)) return true;
  return /(?:^|[-_])mo[-_]?coroners?(?:$|[-_])|mocoroners|mcmea/iu.test(normalized);
}

const UnitKindSchema = z.enum([
  'county',
  'city',
  'town',
  'village',
  'township',
  'borough',
  'municipality',
  'school_district',
  'special_district',
]);

export const AssociationRecipeShapeSchema = z.enum([
  'title_then_name',
  'name_then_title',
  'same_line',
  'json_in_page',
  'table',
]);

export const AssociationRecipeConfidenceSchema = z.enum([
  'dated',
  'undated_association',
  'second_proof',
  'signal_only',
]);

const JsonFieldsSchema = z.strictObject({
  unit: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1),
  county: z.string().trim().min(1).optional(),
});

const HttpsUrlSchema = z.url().refine((u) => u.startsWith('https://'), 'URL must use https://');

export const AssociationRecipeSchema = z
  .strictObject({
    id: z
      .string()
      .trim()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'recipe id must be lowercase kebab-case'),
    state: z
      .string()
      .trim()
      .regex(/^[A-Z]{2}$/, 'state must be a 2-letter postal code'),
    listAddress: HttpsUrlSchema,
    additionalAddresses: z.array(HttpsUrlSchema).optional(),
    pagePattern: z.string().trim().min(1),
    discoveryMethod: z.string().trim().min(1),
    sectionMarker: z.string().trim().min(1),
    shape: AssociationRecipeShapeSchema,
    stopWords: z
      .array(z.string().trim().min(1))
      .min(
        1,
        'stopWords must contain at least one stop phrase so staff are never read as elected officials',
      ),
    skipPatterns: z.array(z.string().trim().min(1)),
    seatRule: z.string().trim().min(1),
    confidence: AssociationRecipeConfidenceSchema,
    hasEditionDate: z.boolean(),
    cadence: z.string().trim().min(1),
    alarmRule: z.string().trim().min(1),
    unitKind: UnitKindSchema.nullable().optional(),
    defaultOfficeTitle: z.string().trim().min(1).nullable().optional(),
    jsonAttribute: z.string().trim().min(1).optional(),
    jsonFields: JsonFieldsSchema.optional(),
    vacantOrAbsentMarker: z.string().trim().min(1).optional(),
  })
  .superRefine((recipe, ctx) => {
    if (isBlockedAssociationRecipeId(recipe.id)) {
      ctx.addIssue({
        code: 'custom',
        path: ['id'],
        message: `Blocked association recipe id: ${recipe.id}`,
      });
    }
    if (isForbiddenAssociationHost(recipe.listAddress)) {
      ctx.addIssue({
        code: 'custom',
        path: ['listAddress'],
        message: `Forbidden association host in listAddress: ${recipe.listAddress}`,
      });
    }
    for (let i = 0; i < (recipe.additionalAddresses?.length ?? 0); i += 1) {
      const addr = recipe.additionalAddresses?.[i];
      if (addr !== undefined && isForbiddenAssociationHost(addr)) {
        ctx.addIssue({
          code: 'custom',
          path: ['additionalAddresses', i],
          message: `Forbidden association host in additionalAddresses: ${addr}`,
        });
      }
    }
    if (recipe.confidence === 'dated' && !recipe.hasEditionDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['hasEditionDate'],
        message: 'confidence="dated" requires hasEditionDate=true',
      });
    }
    if (recipe.confidence === 'undated_association' && recipe.hasEditionDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['hasEditionDate'],
        message: 'confidence="undated_association" requires hasEditionDate=false',
      });
    }
  });

export type AssociationRecipe = z.infer<typeof AssociationRecipeSchema>;

const BlockedSourceNoteSchema = z.strictObject({
  id: z.string().trim().min(1),
  reason: z.string().trim().min(1),
});

export const AssociationRecipeCatalogSchema = z.strictObject({
  schemaVersion: z.literal(1),
  blockedHosts: z.array(z.string().trim().min(1)).min(1),
  blockedRecipeIds: z.array(z.string().trim().min(1)).min(1),
  blockedSources: z.array(BlockedSourceNoteSchema).min(1),
  recipes: z.array(AssociationRecipeSchema).min(1),
});

export type AssociationRecipeCatalog = z.infer<typeof AssociationRecipeCatalogSchema>;

export type AssociationDocumentInput = {
  readonly content: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly unitName?: string | null;
  readonly unitKind?: DirectoryUnitKind | null;
  readonly county?: string | null;
  readonly editionDate?: string | null;
};

export type AssociationChangeSignal = {
  readonly recipeId: string;
  readonly state: string;
  readonly unitName: string;
  readonly officeTitle: string | null;
  readonly kind: 'directory_change';
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly quote: string;
};

export type AssociationRecipeParseResult = {
  readonly recipeId: string;
  readonly rows: readonly DirectoryRow[];
  readonly signals: readonly AssociationChangeSignal[];
  readonly droppedContact: number;
  readonly skippedStaff: number;
  readonly stoppedAt: string | null;
  readonly unreadLines: readonly string[];
};

/**
 * Precedence rule from DN-175:
 * - Signal-only recipes NEVER seat or override holders.
 * - An undated association list (`hasEditionDate: false` or `confidence: 'undated_association'`)
 *   NEVER overrides an existing source that has a date.
 */
export function canAssociationRecipeOverride(
  recipe: Pick<AssociationRecipe, 'confidence' | 'hasEditionDate'>,
  existingSourceHasDate: boolean,
): boolean {
  if (recipe.confidence === 'signal_only') return false;
  if (existingSourceHasDate && !recipe.hasEditionDate) return false;
  if (existingSourceHasDate && recipe.confidence === 'undated_association') return false;
  return true;
}

const BUILTIN_STAFF_TITLE_RE =
  /\b(?:city\s+clerk|town\s+clerk|village\s+clerk|county\s+clerk|district\s+clerk|deputy\s+clerk|clerk(?:-treasurer)?|superintendent|city\s+manager|town\s+manager|village\s+manager|county\s+manager|administrator|city\s+administrator|town\s+administrator|township\s+administrator|executive\s+director|student\s+(?:board\s+member|representative|trustee|member)|^student$|solicitor|city\s+attorney|town\s+attorney|police\s+chief|fire\s+chief|road\s+superintendent|roadmaster|zoning\s+inspector|public\s+works|finance\s+director|human\s+resources|secretary|assistant|receptionist|facilities|utilities|deputy\s+coroner)\b/iu;

const ELECTED_TITLE_RE =
  /\b(?:mayor(?:\s+pro\s+tem)?|vice[\s-]*mayor|council\s*(?:member|man|woman|person|president)?|alder(?:man|woman|person)|select\s*(?:board|man|woman|person)|selectboard|trustee|fiscal\s+officer|supervisor|commissioner|assembly(?:\s+member)?|board\s+(?:member|president|vice\s+president|chair(?:man|woman|person)?|clerk)|coroner|chair(?:man|woman|person)?|vice[\s-]*chair(?:man|woman|person)?|auditor|tax\s+collector|school\s+board|board\s+of\s+education)\b/iu;

const CONTACT_TOKEN_RE =
  /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}|https?:\/\/\S+|\b(?:p\.?\s*o\.?\s*box|po\s+box)\s+\d+|\b\d{1,5}\s+[A-Za-z0-9.\s]{2,30}\s+(?:st(?:reet)?|ave(?:nue)?|rd|road|dr(?:ive)?|ln|lane|blvd|boulevard|hwy|highway|ct|court|way|pl(?:ace)?|cir(?:cle)?|pkwy|parkway)\b|@[a-z0-9_]{2,}|\b(?:facebook|twitter|instagram|linkedin)\.com\/\S+)/giu;

const SOCIAL_OR_CONTACT_LINE_RE =
  /^(?:phone|tel(?:ephone)?|fax|e-?mail|mail|address|mailing\s+address|street\s+address|website|web|facebook|twitter|x|instagram|population|map\s+of)\s*[:–—-]/iu;

const SKIP_CONTACT_KEYWORDS = new Set([
  'mail',
  'email',
  'phone',
  'fax',
  'address',
  'po box',
  'facebook',
  'x',
  'twitter',
  'instagram',
  'http',
  'website',
]);

function compileSkipPatterns(patterns: readonly string[]): readonly RegExp[] {
  const compiled: RegExp[] = [];
  for (const raw of patterns) {
    const trimmed = raw.trim();
    if (trimmed === '' || SKIP_CONTACT_KEYWORDS.has(trimmed.toLowerCase())) continue;
    try {
      const hasRegexMeta = /[\\[\]().+*?^$|]/u.test(trimmed);
      const expr = hasRegexMeta
        ? trimmed
        : `\\b${trimmed.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`;
      compiled.push(new RegExp(expr, 'iu'));
    } catch {
      // Ignore malformed pattern strings rather than crashing on literal skip labels.
    }
  }
  return compiled;
}

function matchesStopWord(line: string, stopWords: readonly string[]): string | null {
  const normalized = words(line).toLowerCase();
  if (normalized === '') return null;
  for (const stop of stopWords) {
    const target = words(stop).toLowerCase();
    const isMultiWord = target.includes(' ');
    if (
      normalized === target ||
      normalized.startsWith(`${target}:`) ||
      normalized.startsWith(`${target} -`) ||
      normalized.startsWith(`${target} —`) ||
      normalized.startsWith(`${target} –`) ||
      (isMultiWord && (normalized.startsWith(`${target} `) || normalized.includes(target)))
    ) {
      return stop;
    }
  }
  return null;
}

function matchesStaffOrSkip(text: string, skipRes: readonly RegExp[]): boolean {
  const cleaned = words(text);
  if (cleaned === '') return false;
  if (BUILTIN_STAFF_TITLE_RE.test(cleaned)) return true;
  return skipRes.some((re) => re.test(cleaned));
}

function stripContactDetails(text: string): { readonly text: string; readonly stripped: boolean } {
  let stripped = false;
  let out = text.replace(CONTACT_TOKEN_RE, () => {
    stripped = true;
    return ' ';
  });
  // Drop trailing phone/email/fax/social label fragments once their value is removed.
  out = out.replace(
    /\b(?:phone|tel|fax|email|e-mail|address|facebook|twitter|x)\s*[:–—-]\s*$/giu,
    () => {
      stripped = true;
      return '';
    },
  );
  const collapsed = words(out).replace(/^[,;:\-–—|\s]+|[,;:\-–—|\s]+$/gu, '');
  if (collapsed !== words(text)) stripped = true;
  return { text: collapsed, stripped };
}

function cleanUnitName(raw: string): string {
  return words(raw)
    .replace(/^(?:city|town|village|borough|township)\s+of\s+/iu, '')
    .replace(
      /,\s*(?:missouri|mo|kentucky|ky|arkansas|ar|ohio|oh|alabama|al|georgia|ga|illinois|il|oklahoma|ok|nebraska|ne|massachusetts|ma|pennsylvania|pa|california|ca|washington|wa|alaska|ak)\.?$/iu,
      '',
    )
    .trim();
}

function sanitizeHolder(raw: string): HolderName | null {
  const stripped = stripContactDetails(raw)
    .text.replace(/^(?:hon(?:orable)?\.?|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu, '')
    .replace(/\([^)]*\)/gu, '')
    .replace(
      /,\s*(?:mayor|vice[\s-]*mayor|mayor\s+pro\s+tem|president|vice\s+president|chair(?:man|woman|person)?|clerk|trustee|member|commissioner|supervisor|fiscal\s+officer)\s*$/iu,
      '',
    )
    .trim();
  if (stripped === '' || looksPersonal(stripped)) return null;
  if (BUILTIN_STAFF_TITLE_RE.test(stripped)) return null;
  return holderName(stripped);
}

function htmlToLines(content: string): string[] {
  const trimmed = content.trim();
  if (!/<[a-z][\s\S]*>/iu.test(trimmed)) {
    return trimmed
      .split(/\r?\n/u)
      .map((line) => words(line))
      .filter((line) => line !== '');
  }
  const $ = load(trimmed);
  $('script, style, noscript, svg').remove();
  $('br').replaceWith('\n');
  $('h1, h2, h3, h4, h5, h6, p, li, tr, div, section, article, dt, dd').each((_, el) => {
    $(el).prepend('\n').append('\n');
  });
  return $.root()
    .text()
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => line !== '');
}

function extractTermRange(line: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
} {
  const match = /\b(?:term\s*[:–—-]?\s*)?(20\d{2})\s*[-–—to/]+\s*(20\d{2})\b/iu.exec(line);
  if (!match?.[1] || !match[2]) return { termStart: null, termEnd: null };
  return { termStart: match[1], termEnd: match[2] };
}

function computeAsOf(
  recipe: AssociationRecipe,
  editionDate: string | null | undefined,
): string | null {
  if (!recipe.hasEditionDate) return null;
  if (editionDate === undefined || editionDate === null) return null;
  const trimmed = editionDate.trim();
  return isIsoDate(trimmed) ? trimmed : null;
}

function resolveUnit(
  recipe: AssociationRecipe,
  doc: AssociationDocumentInput,
  overrideName?: string | null,
  overrideCounty?: string | null,
): {
  readonly state: string;
  readonly name: string;
  readonly kind: DirectoryUnitKind | null;
  readonly county: string | null;
} {
  const name = cleanUnitName(overrideName ?? doc.unitName ?? '');
  return {
    state: recipe.state,
    name: name !== '' ? name : recipe.state,
    kind: doc.unitKind ?? recipe.unitKind ?? null,
    county: overrideCounty ?? doc.county ?? null,
  };
}

function parseTitleThenName(
  recipe: AssociationRecipe,
  doc: AssociationDocumentInput,
  asOf: string | null,
  skipRes: readonly RegExp[],
): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedStaff: number;
  readonly stoppedAt: string | null;
  readonly unreadLines: string[];
} {
  const lines = htmlToLines(doc.content);
  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let droppedContact = 0;
  let skippedStaff = 0;
  let stoppedAt: string | null = null;

  const markerLower = recipe.sectionMarker.toLowerCase();
  const isDynamicMarker = markerLower.includes('<');
  let started = isDynamicMarker;
  if (!started) {
    const markerIdx = lines.findIndex((line) => line.toLowerCase().includes(markerLower));
    if (markerIdx === -1) {
      started = true;
    } else {
      lines.splice(0, markerIdx + 1);
      started = true;
    }
  }

  let activeUnit: string | null = doc.unitName ?? null;
  let activeCounty: string | null = doc.county ?? null;
  let pendingTitle: string | null = null;
  const seenPairs = new Set<string>();

  for (const rawLine of lines) {
    const stopHit = matchesStopWord(rawLine, recipe.stopWords);
    if (stopHit !== null) {
      stoppedAt = stopHit;
      break;
    }
    if (SOCIAL_OR_CONTACT_LINE_RE.test(rawLine)) {
      droppedContact += 1;
      pendingTitle = null;
      continue;
    }
    const scrubbed = stripContactDetails(rawLine);
    if (scrubbed.stripped) droppedContact += 1;
    const line = scrubbed.text;
    if (line === '') continue;

    // County heading like "Baldwin County" (al-republican-county-chairs)
    const countyHeading = /^([A-Za-z][A-Za-z.\s'-]{1,40}\s+County)$/iu.exec(line);
    if (countyHeading?.[1]) {
      activeUnit = countyHeading[1];
      activeCounty = countyHeading[1];
      pendingTitle = null;
      continue;
    }

    // Inline "Title: Name" (e.g. "Chairman: Alex Mercer" or "Mayor: Jordan Vance")
    const inlineMatch = /^([A-Za-z][A-Za-z\s/-]{2,45}):\s*(.+)$/u.exec(line);
    if (inlineMatch?.[1] && inlineMatch[2]) {
      const title = words(inlineMatch[1]);
      const namePart = words(inlineMatch[2]);
      if (matchesStaffOrSkip(title, skipRes) || matchesStaffOrSkip(namePart, skipRes)) {
        skippedStaff += 1;
        pendingTitle = null;
        continue;
      }
      if (ELECTED_TITLE_RE.test(title)) {
        const parsedHolder = sanitizeHolder(namePart);
        if (parsedHolder !== null) {
          const officeTitle =
            /^chair(?:man|woman|person)?$/iu.test(title) && recipe.defaultOfficeTitle
              ? recipe.defaultOfficeTitle
              : title;
          const unit = resolveUnit(recipe, doc, activeUnit, activeCounty);
          const dedupKey = `${unit.name}|${officeTitle}|${parsedHolder.full}`.toLowerCase();
          if (!seenPairs.has(dedupKey)) {
            seenPairs.add(dedupKey);
            rows.push(
              directoryRow({
                directory: ASSOCIATION_RECIPES_KEY,
                unit,
                officeTitle,
                bodyName: /mayor\s+pro\s+tem|council/iu.test(officeTitle) ? 'City Council' : null,
                holder: parsedHolder,
                role: /mayor\s+pro\s+tem/iu.test(officeTitle) ? 'Mayor Pro Tem' : null,
                selection: 'elected',
                asOf,
                sourceUrl: doc.sourceUrl,
                quote: `${recipe.id} (${unit.name}): ${officeTitle} — ${parsedHolder.full}`,
                readOn: doc.readOn,
              }),
            );
          }
        }
      }
      pendingTitle = null;
      continue;
    }

    if (matchesStaffOrSkip(line, skipRes)) {
      skippedStaff += 1;
      pendingTitle = null;
      continue;
    }

    if (pendingTitle === null) {
      if (ELECTED_TITLE_RE.test(line)) {
        pendingTitle = line;
      } else {
        unreadLines.push(line);
      }
      continue;
    }

    // If two title lines appear back-to-back, treat the newer line as the title.
    if (ELECTED_TITLE_RE.test(line) && sanitizeHolder(line) === null) {
      pendingTitle = line;
      continue;
    }

    const parsedHolder = sanitizeHolder(line);
    if (parsedHolder === null) {
      unreadLines.push(line);
      pendingTitle = null;
      continue;
    }

    const officeTitle = /mayor\s+pro\s+tem/iu.test(pendingTitle)
      ? (recipe.defaultOfficeTitle ?? 'City Council')
      : pendingTitle;
    const role = /mayor\s+pro\s+tem/iu.test(pendingTitle) ? 'Mayor Pro Tem' : null;
    const unit = resolveUnit(recipe, doc, activeUnit, activeCounty);
    const dedupKey = `${unit.name}|${officeTitle}|${parsedHolder.full}`.toLowerCase();
    if (!seenPairs.has(dedupKey)) {
      seenPairs.add(dedupKey);
      rows.push(
        directoryRow({
          directory: ASSOCIATION_RECIPES_KEY,
          unit,
          officeTitle,
          bodyName: /council|board/iu.test(officeTitle) ? officeTitle : null,
          holder: parsedHolder,
          role,
          selection: 'elected',
          asOf,
          sourceUrl: doc.sourceUrl,
          quote: `${recipe.id} (${unit.name}): ${pendingTitle} — ${parsedHolder.full}`,
          readOn: doc.readOn,
        }),
      );
    }
    pendingTitle = null;
  }

  return { rows, droppedContact, skippedStaff, stoppedAt, unreadLines };
}

function parseNameThenTitle(
  recipe: AssociationRecipe,
  doc: AssociationDocumentInput,
  asOf: string | null,
  skipRes: readonly RegExp[],
): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedStaff: number;
  readonly stoppedAt: string | null;
  readonly unreadLines: string[];
} {
  const lines = htmlToLines(doc.content);
  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let droppedContact = 0;
  let skippedStaff = 0;
  let stoppedAt: string | null = null;

  let pendingName: HolderName | null = null;
  let activeHeadingTitle: string | null = null;
  const seenKeys = new Set<string>();

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const stopHit = matchesStopWord(rawLine, recipe.stopWords);
    if (stopHit !== null) {
      stoppedAt = stopHit;
      break;
    }
    if (SOCIAL_OR_CONTACT_LINE_RE.test(rawLine)) {
      droppedContact += 1;
      continue;
    }
    const scrubbed = stripContactDetails(rawLine);
    if (scrubbed.stripped) droppedContact += 1;
    const line = scrubbed.text;
    if (line === '') continue;

    if (matchesStaffOrSkip(line, skipRes)) {
      skippedStaff += 1;
      pendingName = null;
      activeHeadingTitle = null;
      continue;
    }

    // Pattern A: "<County> County Coroner" following a person's name line (il-coroners)
    const countyCoronerMatch = /^([A-Za-z][A-Za-z.\s'-]{1,40}\s+County)\s+(Coroner)$/iu.exec(line);
    if (countyCoronerMatch?.[1] && pendingName !== null) {
      const countyName = words(countyCoronerMatch[1]);
      const unit = resolveUnit(recipe, doc, countyName, countyName);
      const key = `${unit.name}|County Coroner|${pendingName.full}`.toLowerCase();
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        rows.push(
          directoryRow({
            directory: ASSOCIATION_RECIPES_KEY,
            unit,
            officeTitle: 'County Coroner',
            holder: pendingName,
            selection: 'elected',
            asOf,
            sourceUrl: doc.sourceUrl,
            quote: `${recipe.id} (${countyName}): ${pendingName.full} — ${countyName} Coroner`,
            readOn: doc.readOn,
          }),
        );
      }
      pendingName = null;
      continue;
    }

    // Pattern B: Post heading followed by Name and optional "Term: YYYY-YYYY" (pa-clarion-townships)
    if (ELECTED_TITLE_RE.test(line) && sanitizeHolder(line) === null && pendingName === null) {
      activeHeadingTitle = line;
      continue;
    }

    if (pendingName !== null && ELECTED_TITLE_RE.test(line)) {
      const term = extractTermRange(line);
      if (isTermEndBeyondReaderFloor(term.termEnd, doc.readOn)) {
        pendingName = null;
        continue;
      }
      const titleClean = words(line.replace(/\bterm\b.*$/iu, ''));
      const unit = resolveUnit(recipe, doc);
      const key = `${unit.name}|${titleClean}|${pendingName.full}`.toLowerCase();
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        rows.push(
          directoryRow({
            directory: ASSOCIATION_RECIPES_KEY,
            unit,
            officeTitle: titleClean,
            holder: pendingName,
            termStart: term.termStart,
            termEnd: term.termEnd,
            selection: 'elected',
            asOf: asOf ?? (recipe.hasEditionDate && term.termEnd !== null ? doc.readOn : null),
            sourceUrl: doc.sourceUrl,
            quote: `${recipe.id} (${unit.name}): ${pendingName.full} — ${titleClean}${term.termEnd ? ` (${term.termStart ?? ''}-${term.termEnd})` : ''}`,
            readOn: doc.readOn,
          }),
        );
      }
      pendingName = null;
      continue;
    }

    const candidate = sanitizeHolder(line);
    if (candidate !== null) {
      if (activeHeadingTitle !== null) {
        // Peek ahead for a "Term: YYYY-YYYY" line
        const nextLine = lines[i + 1] ?? '';
        const term = extractTermRange(nextLine);
        if (term.termStart !== null || term.termEnd !== null) {
          i += 1;
        }
        // Drop terms that ended strictly beyond the one-year reader floor.
        if (isTermEndBeyondReaderFloor(term.termEnd, doc.readOn)) {
          continue;
        }
        const unit = resolveUnit(recipe, doc);
        const key = `${unit.name}|${activeHeadingTitle}|${candidate.full}`.toLowerCase();
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          rows.push(
            directoryRow({
              directory: ASSOCIATION_RECIPES_KEY,
              unit,
              officeTitle: activeHeadingTitle,
              holder: candidate,
              termStart: term.termStart,
              termEnd: term.termEnd,
              selection: 'elected',
              asOf: asOf ?? (recipe.hasEditionDate && term.termEnd !== null ? doc.readOn : null),
              sourceUrl: doc.sourceUrl,
              quote: `${recipe.id} (${unit.name}): ${activeHeadingTitle} — ${candidate.full}${term.termEnd ? ` (Term ${term.termStart ?? ''}-${term.termEnd})` : ''}`,
              readOn: doc.readOn,
            }),
          );
        }
        continue;
      }
      pendingName = candidate;
      continue;
    }

    unreadLines.push(line);
  }

  return { rows, droppedContact, skippedStaff, stoppedAt, unreadLines };
}

function parseSameLine(
  recipe: AssociationRecipe,
  doc: AssociationDocumentInput,
  asOf: string | null,
  skipRes: readonly RegExp[],
): {
  readonly rows: DirectoryRow[];
  readonly signals: AssociationChangeSignal[];
  readonly droppedContact: number;
  readonly skippedStaff: number;
  readonly stoppedAt: string | null;
  readonly unreadLines: string[];
} {
  const lines = htmlToLines(doc.content);
  const rows: DirectoryRow[] = [];
  const signals: AssociationChangeSignal[] = [];
  const unreadLines: string[] = [];
  let droppedContact = 0;
  let skippedStaff = 0;
  let stoppedAt: string | null = null;

  const markerLower = recipe.sectionMarker.toLowerCase();
  if (
    !markerLower.includes('<') &&
    !markerLower.includes('line') &&
    markerLower !== 'municipality' &&
    !markerLower.includes('agency')
  ) {
    const markerIdx = lines.findIndex((line) => line.toLowerCase().includes(markerLower));
    if (markerIdx !== -1) {
      lines.splice(0, markerIdx + 1);
    }
  }

  let activeUnit: string | null = doc.unitName ?? null;
  const seenKeys = new Set<string>();

  for (const rawLine of lines) {
    const stopHit = matchesStopWord(rawLine, recipe.stopWords);
    if (stopHit !== null) {
      stoppedAt = stopHit;
      break;
    }
    if (SOCIAL_OR_CONTACT_LINE_RE.test(rawLine)) {
      droppedContact += 1;
      continue;
    }

    // Signal-only change feeds (ne-lonm-changes): NEVER emit seated DirectoryRow holders.
    if (recipe.confidence === 'signal_only') {
      const scrubbed = stripContactDetails(rawLine);
      if (scrubbed.stripped) droppedContact += 1;
      const line = scrubbed.text;
      if (line === '') continue;
      if (matchesStaffOrSkip(line, skipRes)) {
        skippedStaff += 1;
        continue;
      }
      const parts = line
        .split(/\s*[|,]\s*/u)
        .map((p) => words(p))
        .filter(Boolean);
      const unitCandidate = parts[0] ?? doc.unitName ?? recipe.state;
      const officeCandidate = parts[1] ?? null;
      if (officeCandidate !== null && matchesStaffOrSkip(officeCandidate, skipRes)) {
        skippedStaff += 1;
        continue;
      }
      if (!looksPersonal(line)) {
        signals.push({
          recipeId: recipe.id,
          state: recipe.state,
          unitName: cleanUnitName(unitCandidate) || recipe.state,
          officeTitle: officeCandidate,
          kind: 'directory_change',
          sourceUrl: doc.sourceUrl,
          readOn: doc.readOn,
          quote: `${recipe.id}: directory update signal for ${cleanUnitName(unitCandidate) || recipe.state}${officeCandidate ? ` (${officeCandidate})` : ''}`,
        });
      }
      continue;
    }

    // Louisville cities: "City of <Name> - Mayor <Name>, <street address>" -> drop after first comma!
    if (recipe.id === 'ky-louisville-cities') {
      const cityMatch = /^City\s+of\s+([A-Za-z0-9.'\s-]+?)\s*[-–—:]\s*(.+)$/iu.exec(rawLine);
      if (cityMatch?.[1] && cityMatch[2]) {
        const cityName = words(cityMatch[1]);
        const beforeComma = words(cityMatch[2].split(',')[0] ?? '');
        if (cityMatch[2].includes(',')) droppedContact += 1;
        const mayorNameRaw = beforeComma.replace(/^Mayor\s*[:–—-]?\s*/iu, '');
        if (matchesStaffOrSkip(beforeComma, skipRes)) {
          skippedStaff += 1;
          continue;
        }
        const parsed = sanitizeHolder(mayorNameRaw);
        if (parsed !== null) {
          const unit = resolveUnit(recipe, doc, cityName, doc.county ?? 'Jefferson County');
          rows.push(
            directoryRow({
              directory: ASSOCIATION_RECIPES_KEY,
              unit,
              officeTitle: 'Mayor',
              holder: parsed,
              selection: 'elected',
              asOf,
              sourceUrl: doc.sourceUrl,
              quote: `${recipe.id} (${cityName}): Mayor ${parsed.full}`,
              readOn: doc.readOn,
            }),
          );
        }
        continue;
      }
    }

    const scrubbed = stripContactDetails(rawLine);
    if (scrubbed.stripped) droppedContact += 1;
    const line = scrubbed.text;
    if (line === '') continue;

    // AR regional councils: keep only Mayor lines, dropping any delegate after comma or slash
    // before applying skipPatterns (since the discarded delegate tail may contain "Delegate").
    if (recipe.id === 'ar-regional-councils') {
      if (!/\bMayor\b/iu.test(line)) {
        if (matchesStaffOrSkip(line, skipRes)) {
          skippedStaff += 1;
        } else {
          unreadLines.push(line);
        }
        continue;
      }
      // Form 1 (nwarpc): "City of Springdale - Mayor Alex Mercer / Delegate Jordan Vance"
      const agencyFirst = /^([^:–—-]+?)\s*[-–—:]\s*Mayor\s+(.+)$/iu.exec(line);
      if (agencyFirst?.[1] && agencyFirst[2]) {
        const cityName = cleanUnitName(agencyFirst[1]);
        const primaryPerson = words(agencyFirst[2].split(/[,/]/u)[0] ?? '');
        const parsed = sanitizeHolder(primaryPerson);
        if (parsed !== null) {
          const unit = resolveUnit(recipe, doc, cityName);
          rows.push(
            directoryRow({
              directory: ASSOCIATION_RECIPES_KEY,
              unit,
              officeTitle: 'Mayor',
              holder: parsed,
              selection: 'elected',
              asOf,
              sourceUrl: doc.sourceUrl,
              quote: `${recipe.id} (${cityName}): Mayor ${parsed.full}`,
              readOn: doc.readOn,
            }),
          );
        }
        continue;
      }
      // Form 2 (metroplan): "Mayor Alex Mercer, Little Rock"
      const mayorFirst = /^Mayor\s+([^,/]+?)\s*,\s*([^,/]+)$/iu.exec(line);
      if (mayorFirst?.[1] && mayorFirst[2]) {
        const parsed = sanitizeHolder(mayorFirst[1]);
        const cityName = cleanUnitName(mayorFirst[2]);
        if (parsed !== null && cityName !== '') {
          const unit = resolveUnit(recipe, doc, cityName);
          rows.push(
            directoryRow({
              directory: ASSOCIATION_RECIPES_KEY,
              unit,
              officeTitle: 'Mayor',
              holder: parsed,
              selection: 'elected',
              asOf,
              sourceUrl: doc.sourceUrl,
              quote: `${recipe.id} (${cityName}): Mayor ${parsed.full}`,
              readOn: doc.readOn,
            }),
          );
        }
        continue;
      }
    }

    if (matchesStaffOrSkip(line, skipRes)) {
      skippedStaff += 1;
      continue;
    }

    // Town/City heading line like "Bowling Green, Missouri" or "City of Shelbyville"
    const townStateHeading =
      /^([A-Za-z][A-Za-z.\s'-]{1,40}),\s*(?:Missouri|Kentucky|Arkansas|Ohio)\.?$/iu.exec(line);
    if (townStateHeading?.[1]) {
      activeUnit = cleanUnitName(townStateHeading[1]);
      continue;
    }
    const cityOfHeading = /^(?:City|Town|Village)\s+of\s+([A-Za-z][A-Za-z.\s'-]{1,40})$/iu.exec(
      line,
    );
    if (cityOfHeading?.[1]) {
      activeUnit = words(cityOfHeading[1]);
      continue;
    }

    // "Mayor: Alex Mercer" or "Chairman: Jordan Vance" or "Mayor Alex Mercer"
    const titleColonName =
      /^(Mayor(?:\s+Pro\s+Tem)?|Chairman|Chairwoman|Chairperson|Trustee|Fiscal\s+Officer|Council\s*Member)\s*[:–—-]\s*(.+)$/iu.exec(
        line,
      );
    if (titleColonName?.[1] && titleColonName[2]) {
      const title = words(titleColonName[1]);
      const parsed = sanitizeHolder(titleColonName[2]);
      if (parsed !== null) {
        const unit = resolveUnit(recipe, doc, activeUnit);
        const key = `${unit.name}|${title}|${parsed.full}`.toLowerCase();
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          rows.push(
            directoryRow({
              directory: ASSOCIATION_RECIPES_KEY,
              unit,
              officeTitle: title,
              holder: parsed,
              selection: 'elected',
              asOf,
              sourceUrl: doc.sourceUrl,
              quote: `${recipe.id} (${unit.name}): ${title} — ${parsed.full}`,
              readOn: doc.readOn,
            }),
          );
        }
      }
      continue;
    }

    // "Name, Title" or "Name - Title" (e.g. "Alex Mercer, Trustee" or "Casey Lin - Fiscal Officer")
    const nameTitleMatch = /^([^,–—-]+?)\s*(?:,|[-–—])\s*(.+)$/u.exec(line);
    if (nameTitleMatch?.[1] && nameTitleMatch[2]) {
      const left = words(nameTitleMatch[1]);
      const right = words(nameTitleMatch[2]);
      if (matchesStaffOrSkip(left, skipRes) || matchesStaffOrSkip(right, skipRes)) {
        skippedStaff += 1;
        continue;
      }
      let title: string | null = null;
      let parsed: HolderName | null = null;
      if (ELECTED_TITLE_RE.test(right)) {
        title = right;
        parsed = sanitizeHolder(left);
      } else if (ELECTED_TITLE_RE.test(left)) {
        title = left;
        parsed = sanitizeHolder(right);
      }
      if (title !== null && parsed !== null) {
        const unit = resolveUnit(recipe, doc, activeUnit);
        const key = `${unit.name}|${title}|${parsed.full}`.toLowerCase();
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          rows.push(
            directoryRow({
              directory: ASSOCIATION_RECIPES_KEY,
              unit,
              officeTitle: title,
              holder: parsed,
              selection: 'elected',
              asOf,
              sourceUrl: doc.sourceUrl,
              quote: `${recipe.id} (${unit.name}): ${parsed.full}, ${title}`,
              readOn: doc.readOn,
            }),
          );
        }
        continue;
      }
    }

    // Bare "Mayor <Name>"
    const bareMayor = /^Mayor\s+([A-Za-z][A-Za-z.'\s-]{2,50})$/iu.exec(line);
    if (bareMayor?.[1]) {
      const parsed = sanitizeHolder(bareMayor[1]);
      if (parsed !== null) {
        const unit = resolveUnit(recipe, doc, activeUnit);
        const key = `${unit.name}|Mayor|${parsed.full}`.toLowerCase();
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          rows.push(
            directoryRow({
              directory: ASSOCIATION_RECIPES_KEY,
              unit,
              officeTitle: 'Mayor',
              holder: parsed,
              selection: 'elected',
              asOf,
              sourceUrl: doc.sourceUrl,
              quote: `${recipe.id} (${unit.name}): Mayor ${parsed.full}`,
              readOn: doc.readOn,
            }),
          );
        }
        continue;
      }
    }

    unreadLines.push(line);
  }

  return { rows, signals, droppedContact, skippedStaff, stoppedAt, unreadLines };
}

const UnknownArraySchema = z.array(z.unknown());

function coerceJsonArray(parsed: unknown): readonly unknown[] | null {
  const direct = UnknownArraySchema.safeParse(parsed);
  if (direct.success) return direct.data;
  if (parsed !== null && typeof parsed === 'object') {
    for (const val of Object.values(parsed as Record<string, unknown>)) {
      const nested = UnknownArraySchema.safeParse(val);
      if (nested.success) return nested.data;
    }
  }
  return null;
}

function extractJsonArrayFromDocument(
  recipe: AssociationRecipe,
  content: string,
): readonly unknown[] | null {
  const trimmed = content.trim();
  // Case 1: HTML attribute like `data-data="[...]"` (wa-mrsc-city-officials)
  if (recipe.jsonAttribute !== undefined && /<[a-z][\s\S]*>/iu.test(trimmed)) {
    const $ = load(trimmed);
    const attrVal = $(`[${recipe.jsonAttribute}]`).first().attr(recipe.jsonAttribute);
    if (attrVal !== undefined) {
      try {
        return coerceJsonArray(JSON.parse(attrVal));
      } catch {
        return null;
      }
    }
  }
  // Case 2: Raw JSON array or object containing an array (oh-republican-county-chairs)
  try {
    const coerced = coerceJsonArray(JSON.parse(trimmed));
    if (coerced !== null) return coerced;
  } catch {
    // Fall through to inline script JSON extraction.
  }
  const scriptJson = /\[[\s\S]*\]/u.exec(trimmed);
  if (scriptJson?.[0]) {
    try {
      return coerceJsonArray(JSON.parse(scriptJson[0]));
    } catch {
      return null;
    }
  }
  return null;
}

function readStringField(
  record: Record<string, unknown>,
  preferredKey: string | undefined,
  fallbacks: readonly string[],
): string | null {
  const keys = preferredKey !== undefined ? [preferredKey, ...fallbacks] : [...fallbacks];
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return words(value);
    }
  }
  return null;
}

function parseJsonInPage(
  recipe: AssociationRecipe,
  doc: AssociationDocumentInput,
  asOf: string | null,
  skipRes: readonly RegExp[],
): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedStaff: number;
  readonly stoppedAt: string | null;
  readonly unreadLines: string[];
} {
  const items = extractJsonArrayFromDocument(recipe, doc.content);
  if (items === null) {
    return { rows: [], droppedContact: 0, skippedStaff: 0, stoppedAt: null, unreadLines: [] };
  }

  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let droppedContact = 0;
  let skippedStaff = 0;
  let stoppedAt: string | null = null;
  const seenKeys = new Set<string>();

  for (const item of items) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;

    // Count dropped contact fields so callers can verify zero PII retention.
    for (const k of Object.keys(rec)) {
      if (
        /^(?:email|mail|phone|telephone|fax|address|facebook|twitter|x|instagram|social)$/iu.test(k)
      ) {
        const val = rec[k];
        if (typeof val === 'string' && val.trim() !== '') {
          droppedContact += 1;
        }
      }
    }

    const rawUnit = readStringField(rec, recipe.jsonFields?.unit, [
      'CityName',
      'city',
      'county',
      'name',
      'unit',
    ]);
    const rawTitle =
      readStringField(rec, recipe.jsonFields?.title, ['Title', 'title', 'office', 'position']) ??
      recipe.defaultOfficeTitle ??
      null;
    const rawName = readStringField(rec, recipe.jsonFields?.name, [
      'FullName',
      'chair',
      'holder',
      'person',
    ]);
    const rawCounty = readStringField(rec, recipe.jsonFields?.county, ['County', 'county']);

    const checkStop = rawTitle ?? rawUnit ?? '';
    const stopHit = matchesStopWord(checkStop, recipe.stopWords);
    if (stopHit !== null) {
      stoppedAt = stopHit;
      break;
    }

    if (rawTitle !== null && matchesStaffOrSkip(rawTitle, skipRes)) {
      skippedStaff += 1;
      continue;
    }
    if (rawName === null) {
      if (rawUnit !== null) unreadLines.push(rawUnit);
      continue;
    }

    const parsedHolder = sanitizeHolder(rawName);
    if (parsedHolder === null) {
      unreadLines.push(`${rawUnit ?? ''}: ${rawName}`.trim());
      continue;
    }

    const unitName = cleanUnitName(rawUnit ?? doc.unitName ?? '');
    const unit = resolveUnit(
      recipe,
      doc,
      unitName,
      rawCounty ?? (recipe.unitKind === 'county' ? unitName : doc.county),
    );
    const officeTitle = rawTitle ?? recipe.defaultOfficeTitle ?? 'Official';
    const key = `${unit.name}|${officeTitle}|${parsedHolder.full}`.toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    rows.push(
      directoryRow({
        directory: ASSOCIATION_RECIPES_KEY,
        unit,
        officeTitle,
        bodyName: /council|board/iu.test(officeTitle) ? officeTitle : null,
        holder: parsedHolder,
        selection: 'elected',
        asOf,
        sourceUrl: doc.sourceUrl,
        quote: `${recipe.id} (${unit.name}): ${officeTitle} — ${parsedHolder.full}`,
        readOn: doc.readOn,
      }),
    );
  }

  return { rows, droppedContact, skippedStaff, stoppedAt, unreadLines };
}

function parseTable(
  recipe: AssociationRecipe,
  doc: AssociationDocumentInput,
  asOf: string | null,
  skipRes: readonly RegExp[],
): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedStaff: number;
  readonly stoppedAt: string | null;
  readonly unreadLines: string[];
} {
  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let droppedContact = 0;
  let skippedStaff = 0;
  let stoppedAt: string | null = null;
  const seenKeys = new Set<string>();

  type TableRowCells = readonly string[];
  const tableRows: TableRowCells[] = [];
  let currentContextHeading: string | null = doc.unitName ?? null;
  let currentOfficeHeading: string | null = recipe.defaultOfficeTitle ?? null;

  if (/<table\b/iu.test(doc.content)) {
    const $ = load(doc.content);
    $('script, style, noscript').remove();

    // Walk headings and table rows in document order so stopWords headings halt table parsing.
    $('h1, h2, h3, h4, caption, tr').each((_, el) => {
      if (stoppedAt !== null) return;
      const tag = el.tagName.toLowerCase();
      if (tag !== 'tr') {
        const headingText = words($(el).text());
        const stopHit = matchesStopWord(headingText, recipe.stopWords);
        if (stopHit !== null) {
          stoppedAt = stopHit;
          return;
        }
        if (headingText !== '') {
          if (
            ELECTED_TITLE_RE.test(headingText) &&
            !/\b(?:district|county|town|city)\b/iu.test(headingText)
          ) {
            currentOfficeHeading = headingText;
          } else {
            currentContextHeading = cleanUnitName(headingText);
          }
        }
        return;
      }

      const cells = $(el)
        .find('th, td')
        .map((__, cell) => words($(cell).text()))
        .get()
        .filter((c) => c !== '');
      if (cells.length === 0) return;

      const joined = cells.join(' ');
      const stopHit = matchesStopWord(joined, recipe.stopWords);
      if (stopHit !== null) {
        stoppedAt = stopHit;
        return;
      }
      // Skip header rows
      if (
        $(el).find('th').length === cells.length &&
        /\b(?:name|member|official|title|post|role|county|district|town|city|office|status)\b/iu.test(
          joined,
        )
      ) {
        return;
      }
      tableRows.push([currentContextHeading ?? '', currentOfficeHeading ?? '', ...cells]);
    });
  } else {
    // Plain-text / pipe / tab table fallback
    for (const rawLine of doc.content.split(/\r?\n/u)) {
      const stopHit = matchesStopWord(rawLine, recipe.stopWords);
      if (stopHit !== null) {
        stoppedAt = stopHit;
        break;
      }
      const cells = rawLine
        .split(/\t|\s*\|\s*|\s{3,}/u)
        .map((c) => words(c))
        .filter((c) => c !== '');
      if (cells.length === 0) continue;
      if (cells.length === 1 && cells[0] !== undefined) {
        if (ELECTED_TITLE_RE.test(cells[0])) {
          currentOfficeHeading = cells[0];
        } else {
          currentContextHeading = cleanUnitName(cells[0]);
        }
        continue;
      }
      tableRows.push([currentContextHeading ?? '', currentOfficeHeading ?? '', ...cells]);
    }
  }

  for (const rowWithCtx of tableRows) {
    const ctxUnit = rowWithCtx[0] ?? '';
    const ctxOffice = rowWithCtx[1] ?? '';
    const cells = rowWithCtx.slice(2);
    if (cells.length === 0) continue;

    // Special absent/no-county-party marker (ok-democratic-county-parties)
    if (recipe.vacantOrAbsentMarker !== undefined) {
      const markerLower = recipe.vacantOrAbsentMarker.toLowerCase();
      if (cells.some((c) => c.toLowerCase().includes(markerLower))) {
        const unitCell = cells[0] ?? ctxUnit;
        const unitName = cleanUnitName(unitCell);
        const unit = resolveUnit(
          recipe,
          doc,
          unitName,
          recipe.unitKind === 'county' ? unitName : doc.county,
        );
        const officeTitle = recipe.defaultOfficeTitle ?? 'County Chair';
        const key = `${unit.name}|${officeTitle}|absent`.toLowerCase();
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          rows.push(
            directoryRow({
              directory: ASSOCIATION_RECIPES_KEY,
              unit,
              officeTitle,
              holder: null,
              vacant: true,
              selection: 'elected',
              asOf,
              sourceUrl: doc.sourceUrl,
              quote: `${recipe.id} (${unit.name}): no county party on the state list`,
              readOn: doc.readOn,
            }),
          );
        }
        continue;
      }
    }

    // Scrub contact data from every cell first.
    const cleanCells: string[] = [];
    for (const cell of cells) {
      const scrubbed = stripContactDetails(cell);
      if (scrubbed.stripped) droppedContact += 1;
      if (scrubbed.text !== '') cleanCells.push(scrubbed.text);
    }
    if (cleanCells.length === 0) continue;

    // Drop staff / superintendent / student / facilities rows
    if (cleanCells.some((c) => matchesStaffOrSkip(c, skipRes))) {
      // For AK two-column sheets, skip only the facilities cell rather than the whole row
      if (
        recipe.id === 'ak-aml-city-sheets' &&
        cleanCells[0] !== undefined &&
        !matchesStaffOrSkip(cleanCells[0], skipRes)
      ) {
        cleanCells.splice(1);
      } else {
        skippedStaff += 1;
        continue;
      }
    }

    // Detect two names on one line (ca-contra-costa-school-boards change indicator -> skip seating)
    if (
      recipe.id === 'ca-contra-costa-school-boards' &&
      cleanCells.some((c) => /\s\/\s|\band\b/iu.test(c))
    ) {
      unreadLines.push(cleanCells.join(' | '));
      continue;
    }

    let rowUnit = ctxUnit !== '' ? ctxUnit : (doc.unitName ?? '');
    let rowOffice = ctxOffice !== '' ? ctxOffice : (recipe.defaultOfficeTitle ?? 'Board Member');
    let rowRole: string | null = null;
    let parsedHolder: HolderName | null = null;

    if (cleanCells.length === 1 && cleanCells[0] !== undefined) {
      parsedHolder = sanitizeHolder(cleanCells[0]);
    } else if (
      cleanCells.length === 2 &&
      cleanCells[0] !== undefined &&
      cleanCells[1] !== undefined
    ) {
      const first = cleanCells[0];
      const second = cleanCells[1];
      if (/\b(?:county|district|city|town|village)\b/iu.test(first)) {
        rowUnit = cleanUnitName(first);
        parsedHolder = sanitizeHolder(second);
      } else if (ELECTED_TITLE_RE.test(first) && sanitizeHolder(second) !== null) {
        rowOffice = first;
        parsedHolder = sanitizeHolder(second);
      } else {
        parsedHolder = sanitizeHolder(first);
        if (
          /\b(?:president|vice\s+president|chair(?:man|woman|person)?|vice\s+chair|clerk)\b/iu.test(
            second,
          )
        ) {
          rowRole = second;
        } else if (ELECTED_TITLE_RE.test(second)) {
          rowOffice = second;
        }
      }
    } else if (cleanCells.length >= 3) {
      // 3+ cells: typically [Unit, Office/Role, Name] or [Unit, Name, Role]
      const [c0 = '', c1 = '', c2 = ''] = cleanCells;
      if (
        /\b(?:county|district|city|town|village|school|unified|union)\b/iu.test(c0) ||
        rowUnit === ''
      ) {
        rowUnit = cleanUnitName(c0);
        const h1 = sanitizeHolder(c1);
        const h2 = sanitizeHolder(c2);
        if (h2 !== null && ELECTED_TITLE_RE.test(c1)) {
          rowOffice = c1;
          parsedHolder = h2;
        } else if (h1 !== null) {
          parsedHolder = h1;
          if (/\b(?:president|vice\s+president|chair|clerk|member|trustee)\b/iu.test(c2)) {
            rowRole = c2;
          }
        }
      } else {
        const h0 = sanitizeHolder(c0);
        if (h0 !== null) {
          parsedHolder = h0;
          if (ELECTED_TITLE_RE.test(c1)) rowOffice = c1;
        }
      }
    }

    if (parsedHolder === null) {
      unreadLines.push(cleanCells.join(' | '));
      continue;
    }

    const unit = resolveUnit(
      recipe,
      doc,
      rowUnit,
      recipe.unitKind === 'county' ? cleanUnitName(rowUnit) : doc.county,
    );
    const key = `${unit.name}|${rowOffice}|${parsedHolder.full}`.toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    rows.push(
      directoryRow({
        directory: ASSOCIATION_RECIPES_KEY,
        unit,
        officeTitle: rowOffice,
        bodyName: /board|council|assembly/iu.test(rowOffice) ? rowOffice : null,
        holder: parsedHolder,
        role: rowRole,
        selection: 'elected',
        asOf,
        sourceUrl: doc.sourceUrl,
        quote: `${recipe.id} (${unit.name}): ${rowOffice} — ${parsedHolder.full}${rowRole ? ` (${rowRole})` : ''}`,
        readOn: doc.readOn,
      }),
    );
  }

  return { rows, droppedContact, skippedStaff, stoppedAt, unreadLines };
}

/**
 * Parses one association or league roster page using its validated recipe across all 5 shapes
 * (`title_then_name`, `name_then_title`, `same_line`, `json_in_page`, `table`).
 *
 * Throws if the recipe fails `AssociationRecipeSchema` validation (e.g. missing `stopWords`,
 * blocked recipe ID, or forbidden host) or if `document.sourceUrl` targets a forbidden host.
 */
export function parseAssociationRecipeDocument(
  recipeInput: AssociationRecipe,
  document: AssociationDocumentInput,
): AssociationRecipeParseResult {
  const recipe = AssociationRecipeSchema.parse(recipeInput);

  if (
    !document.sourceUrl.startsWith('https://') ||
    isForbiddenAssociationHost(document.sourceUrl)
  ) {
    throw new Error(`Forbidden or unsafe association sourceUrl: ${document.sourceUrl}`);
  }
  if (!isIsoDate(document.readOn)) {
    throw new Error(`Invalid readOn ISO date: ${document.readOn}`);
  }

  const asOf = computeAsOf(recipe, document.editionDate);
  const skipRes = compileSkipPatterns(recipe.skipPatterns);

  let rawRows: DirectoryRow[] = [];
  let signals: AssociationChangeSignal[] = [];
  let droppedContact = 0;
  let skippedStaff = 0;
  let stoppedAt: string | null = null;
  let unreadLines: string[] = [];

  switch (recipe.shape) {
    case 'title_then_name': {
      const res = parseTitleThenName(recipe, document, asOf, skipRes);
      rawRows = res.rows;
      droppedContact = res.droppedContact;
      skippedStaff = res.skippedStaff;
      stoppedAt = res.stoppedAt;
      unreadLines = res.unreadLines;
      break;
    }
    case 'name_then_title': {
      const res = parseNameThenTitle(recipe, document, asOf, skipRes);
      rawRows = res.rows;
      droppedContact = res.droppedContact;
      skippedStaff = res.skippedStaff;
      stoppedAt = res.stoppedAt;
      unreadLines = res.unreadLines;
      break;
    }
    case 'same_line': {
      const res = parseSameLine(recipe, document, asOf, skipRes);
      rawRows = res.rows;
      signals = res.signals;
      droppedContact = res.droppedContact;
      skippedStaff = res.skippedStaff;
      stoppedAt = res.stoppedAt;
      unreadLines = res.unreadLines;
      break;
    }
    case 'json_in_page': {
      const res = parseJsonInPage(recipe, document, asOf, skipRes);
      rawRows = res.rows;
      droppedContact = res.droppedContact;
      skippedStaff = res.skippedStaff;
      stoppedAt = res.stoppedAt;
      unreadLines = res.unreadLines;
      break;
    }
    case 'table': {
      const res = parseTable(recipe, document, asOf, skipRes);
      rawRows = res.rows;
      droppedContact = res.droppedContact;
      skippedStaff = res.skippedStaff;
      stoppedAt = res.stoppedAt;
      unreadLines = res.unreadLines;
      break;
    }
  }

  // Signal-only recipes NEVER seat holders.
  if (recipe.confidence === 'signal_only') {
    return {
      recipeId: recipe.id,
      rows: [],
      signals,
      droppedContact,
      skippedStaff,
      stoppedAt,
      unreadLines: withoutContact(unreadLines),
    };
  }

  const cleaned = cleanRows(rawRows);
  return {
    recipeId: recipe.id,
    rows: cleaned.rows,
    signals,
    droppedContact: droppedContact + cleaned.droppedContact,
    skippedStaff,
    stoppedAt,
    unreadLines: withoutContact(unreadLines),
  };
}

/** Loads and validates `data/association-roster-recipes.json`. */
export async function loadAssociationRosterRecipes(
  customDataDir?: string,
): Promise<AssociationRecipeCatalog> {
  const dir = customDataDir ?? dataDir();
  const text = await readFile(join(dir, 'association-roster-recipes.json'), 'utf8');
  const raw: unknown = JSON.parse(text);
  const catalog = AssociationRecipeCatalogSchema.parse(raw);

  // Enforce unique recipe IDs across the catalog.
  const seenIds = new Set<string>();
  for (const recipe of catalog.recipes) {
    if (seenIds.has(recipe.id)) {
      throw new Error(`Duplicate association recipe id: ${recipe.id}`);
    }
    seenIds.add(recipe.id);
  }
  return catalog;
}

export type AssociationRecipePageTarget = {
  readonly url: string;
  readonly unitName?: string | null;
  readonly unitKind?: DirectoryUnitKind | null;
  readonly county?: string | null;
  readonly editionDate?: string | null;
};

/**
 * Fetches and parses one public league/association recipe by `recipeId`, returning a standard
 * `DirectoryRead`. Refuses blocked recipe IDs or forbidden hosts before any network call is made.
 */
export async function readAssociationRecipeRoster(
  ctx: RunContext,
  recipeId: string,
  pages?: readonly AssociationRecipePageTarget[],
  customDataDir?: string,
): Promise<DirectoryRead> {
  if (isBlockedAssociationRecipeId(recipeId)) {
    return {
      kind: 'refused',
      directory: ASSOCIATION_RECIPES_KEY,
      url: `blocked-recipe://${recipeId}`,
      status: null,
    };
  }

  const catalog = await loadAssociationRosterRecipes(customDataDir);
  const recipe = catalog.recipes.find((r) => r.id === recipeId);
  if (recipe === undefined) {
    return {
      kind: 'not_found',
      directory: ASSOCIATION_RECIPES_KEY,
      url: `recipe://${recipeId}`,
    };
  }

  const targets: readonly AssociationRecipePageTarget[] =
    pages !== undefined && pages.length > 0
      ? pages
      : [
          { url: recipe.listAddress },
          ...(recipe.additionalAddresses ?? []).map((url) => ({ url })),
        ];

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const target of targets) {
    if (isForbiddenAssociationHost(target.url)) {
      refused.push(target.url);
      continue;
    }
    const fetched = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: recipe.state,
    });
    if (fetched.kind === 'refused') {
      refused.push(target.url);
      continue;
    }
    if (fetched.kind === 'deferred') {
      if (documents === 0) return readFailure(ASSOCIATION_RECIPES_KEY, fetched);
      break;
    }
    if (fetched.kind !== 'ok') {
      failed.push(target.url);
      continue;
    }

    documents += 1;
    const text = new TextDecoder().decode(fetched.bytes);
    const parsed = parseAssociationRecipeDocument(recipe, {
      content: text,
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
      unitName: target.unitName ?? null,
      unitKind: target.unitKind ?? null,
      county: target.county ?? null,
      editionDate: target.editionDate ?? null,
    });
    allRows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
    unreadLines.push(...parsed.unreadLines);
  }

  if (documents === 0 && refused.length > 0) {
    return {
      kind: 'refused',
      directory: ASSOCIATION_RECIPES_KEY,
      url: refused[0] ?? recipe.listAddress,
      status: null,
    };
  }

  const cleaned = cleanRows(allRows);
  const safeUnread = withoutContact(unreadLines);
  return {
    kind: 'ok',
    directory: ASSOCIATION_RECIPES_KEY,
    rows: cleaned.rows,
    counts: countsOf(
      cleaned.rows,
      documents,
      droppedContact + cleaned.droppedContact,
      safeUnread.length,
    ),
    refused,
    failed,
    unreadLines: safeUnread,
  };
}
