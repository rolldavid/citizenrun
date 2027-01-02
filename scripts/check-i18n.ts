import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { z } from 'zod';
import { ERROR_CODES, NUDGE_IDS } from '@citizenrun/shared';
import { FUNDING_TEMPLATE_IDS, RECORD_TEMPLATE_IDS } from '@citizenrun/shared/record';
import {
  FEATURE_NAMESPACES,
  SCANNED_NAMESPACES,
  featureKeyFormProblem,
  featurePluralBase,
  scanFeatureCatalog,
} from './check-i18n-record.ts';
import type { FeatureNamespace, ScannedNamespace } from './check-i18n-record.ts';
import { BRAND_FORBIDDEN, brandStringIn } from './eslint/rules/no-brand-literal.ts';
import { repoRoot } from './lib/repo-root.ts';

/** Catalog values by namespace, each flattened to dot-path keys. */
export type Catalogs = Map<string, Map<string, string>>;

/** One literal key read in code. `namespace` is null when the key falls to the default namespace. */
export type Use = {
  file: string;
  line: number;
  namespace: string | null;
  key: string;
  options: readonly string[];
};

export type ProblemKind =
  | 'undefined-key'
  | 'unused-key'
  | 'plural-pair'
  | 'key-shape'
  | 'namespace'
  | 'missing-error-key'
  | 'interpolation'
  | 'brand'
  | 'advocacy'
  | 'caution'
  | 'wording'
  | 'missing-locale-key'
  | 'server-key'
  | 'on-demand-key';

export type Problem = { kind: ProblemKind; detail: string };

export type SourceText = { path: string; text: string };

const I18N_DIR = 'packages/shared/src/i18n';
const CATALOG_DIR = `${I18N_DIR}/en`;
/** The folder of a locale's words that only the server writes; the app's entry leaves them out. */
const SERVER_FOLDER = 'server';
/** The folder of a locale's words that the app loads with the code that draws them. */
const ON_DEMAND_FOLDER = 'on-demand';
/** The code that loads with those words: any other of the app would draw the key itself. */
const ON_DEMAND_READERS = [
  // The browser tests read the full catalogs.
  'apps/mobile/e2e/',
  'apps/mobile/src/features/messages/components/attachment-card.tsx',
  'apps/mobile/src/features/messages/components/chosen-foot.tsx',
  'apps/mobile/src/features/messages/components/emoji-panel.tsx',
  'apps/mobile/src/features/messages/components/file-size.ts',
  'apps/mobile/src/features/messages/components/group-sheet.tsx',
  'apps/mobile/src/features/messages/components/inbox-ready.tsx',
  'apps/mobile/src/features/messages/components/invitations.tsx',
  'apps/mobile/src/features/messages/components/message-attachment.tsx',
  'apps/mobile/src/features/messages/components/message-bar.tsx',
  'apps/mobile/src/features/messages/components/name-field.tsx',
  'apps/mobile/src/features/messages/components/new-chat-sheet.tsx',
  'apps/mobile/src/features/messages/components/people-picker.tsx',
  'apps/mobile/src/features/messages/components/person-line.tsx',
  'apps/mobile/src/features/messages/components/present-attachment.ts',
  'apps/mobile/src/features/messages/components/present-chat-row.ts',
  'apps/mobile/src/features/messages/components/present-door.ts',
  'apps/mobile/src/features/messages/components/present-message-rows.ts',
  'apps/mobile/src/features/messages/components/present-message.ts',
  'apps/mobile/src/features/messages/components/present-question.ts',
  'apps/mobile/src/features/messages/components/present-room.ts',
  'apps/mobile/src/features/messages/components/present-shared-item.ts',
  'apps/mobile/src/features/messages/components/present-who.ts',
  'apps/mobile/src/features/messages/components/request-footer.tsx',
  'apps/mobile/src/features/messages/components/room-bar.tsx',
  'apps/mobile/src/features/messages/components/room-composer.tsx',
  'apps/mobile/src/features/messages/components/room-list.tsx',
  'apps/mobile/src/features/messages/components/room-invited.tsx',
  'apps/mobile/src/features/messages/components/room-menus.tsx',
  'apps/mobile/src/features/messages/components/room-question.tsx',
  'apps/mobile/src/features/messages/components/room-outside.tsx',
  'apps/mobile/src/features/messages/components/room-ready.tsx',
  'apps/mobile/src/features/messages/components/sealed-request.tsx',
  'apps/mobile/src/features/messages/components/thread-app-bar.tsx',
  'apps/mobile/src/features/messages/components/thread-composer.tsx',
  'apps/mobile/src/features/messages/components/thread-dialogs.tsx',
  'apps/mobile/src/features/messages/components/thread-menus.tsx',
  'apps/mobile/src/features/messages/components/thread-ready.tsx',
  'apps/mobile/src/features/messages/components/use-thread-toast.ts',
  'apps/mobile/src/features/messages/components/video-clip.tsx',
  'apps/mobile/src/features/office/components/office-details.tsx',
  'apps/mobile/src/features/office/components/office-past-list.tsx',
  'apps/mobile/src/features/office/components/office-pay-years.tsx',
  'apps/mobile/src/features/office/components/present-office-next-states.ts',
  'apps/mobile/src/features/office/components/present-office-states.ts',
  'apps/mobile/src/features/office/components/present-office.ts',
  'apps/mobile/src/features/office/components/present-past-holders.ts',
  'apps/mobile/src/features/run/components/calendar-block.tsx',
  'apps/mobile/src/features/run/screens/left-dates-host.tsx',
  'apps/mobile/src/features/share/components/share-sheet.tsx',
  'apps/mobile/src/features/share/components/share-words.ts',
  'apps/mobile/src/features/share/components/shared-look.tsx',
  'apps/mobile/src/features/share/screens/share-window.tsx',
  'apps/mobile/src/features/dev/',
  'packages/cards/src/model/shared-card.ts',
  'packages/cards/src/model/shared-words.ts',
  'packages/shared/src/pages/office-about.ts',
  'packages/shared/src/pages/office-parts.ts',
  'packages/shared/src/pages/office-running.ts',
  'packages/shared/src/pages/office-top.ts',
  'packages/shared/src/text/no-date.ts',
  CATALOG_DIR,
] as const;
/** The code the app is built from: none of it reads a word only the server holds. */
const APP_ROOTS = ['apps/mobile/', 'packages/cards/', 'packages/shared/'] as const;
const TEST_FILE = /\.test\.tsx?$/;
/** The locales a catalog folder may hold; English is the source, the others are checked when present. */
const LOCALES = ['en', 'es'] as const;
type Locale = (typeof LOCALES)[number];
const DYNAMIC_KEYS_FILE = 'packages/shared/src/i18n/dynamic-keys.ts';
const FEATURES_DIR = 'apps/mobile/src/features';
const SCAN_ROOTS = ['apps', 'packages', 'pipeline'];
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set([
  'node_modules',
  'dist',
  '.expo',
  'ios',
  'android',
]);
// The generated folders and the catalogs.
const SKIPPED_PATHS: ReadonlySet<string> = new Set([
  'packages/shared/src/api',
  'packages/cards/src/generated',
  CATALOG_DIR,
]);

const DEFAULT_NAMESPACE = 'common';
const FIXED_NAMESPACES: ReadonlySet<string> = new Set([
  'common',
  'errors',
  'cards',
  'notifications',
  'calendar',
  'forms',
  'native',
  'feed', // what the server still writes of the feed, which has no folder in the app any more
  'post', // the same of posts
  'desks', // the desks of contact points, a catalog apart so that it can load with their block
  'unlock', // the way into private chats, a catalog apart so that it loads with its parts
  'places', // where private chats are open, the same
  'question', // what is asked about the people of a private group, the same
]);
/** The namespaces a second locale reads in English: exempt from its completeness rule. */
// OI-records-spanish
export const FALLBACK_TO_ENGLISH = ['funding', 'method', 'record'] as const;
const FALLBACK_SET: ReadonlySet<string> = new Set(FALLBACK_TO_ENGLISH);
/** Option names that are not interpolated into the text. */
const NON_INTERPOLATED: ReadonlySet<string> = new Set([
  'count',
  'ns',
  'lng',
  'defaultValue',
  'context',
  'ordinal',
  'returnObjects',
  'appName',
]);
const PLURAL = /_(?:one|other)$/;
const SEGMENT = /^[a-z][a-zA-Z0-9]*$/;
const LAST_SEGMENT = /^[a-z][a-zA-Z0-9]*(?:_about)?(?:_one|_other)?$/;
const MAX_SEGMENTS = 3;
/** The one catalog whose segments may be a nudge id, spelled as the API spells it (nudges:after_run.text). */
const NUDGE_NAMESPACE = 'nudges';
const NUDGE_ID_SET: ReadonlySet<string> = new Set(NUDGE_IDS);

/** The catalogs whose values may never urge a vote about a person (INV-28, D-356). */
export const ADVOCACY_SCAN_NAMESPACES = ['cards', 'notifications'] as const;
/** The words of express advocacy, whole words in any case: "re-elect" counts, "election" does not. */
const ADVOCACY_WORDS = /\b(vote for|vote against|elect|defeat)\b/i;
/** The one caution sentence, under its one key (D-515). */
const CAUTION_KEY = 'common:confirmBeforeFiling';
const CAUTION_SENTENCE = 'Confirm with your election office.';
const CAUTION_PHRASE = 'confirm with your election office';
/** The keys that may hold the caution inside a longer sentence. */
const CAUTION_SENTENCE_KEYS: ReadonlySet<string> = new Set(['forms:packetNotice']);
/** The keys that hold the caution itself, in an email, and must equal it exactly. */
const CAUTION_EXACT_KEYS: ReadonlySet<string> = new Set([
  CAUTION_KEY,
  'notifications:emailDeadlineReminder.caution',
  'notifications:emailDeadlineChanged.caution',
  'notifications:emailGovernmentEnds.caution',
]);

/** The express-advocacy words in the scanned catalogs; each problem names the key and the word. */
function advocacyProblems(catalogs: Catalogs): Problem[] {
  const problems: Problem[] = [];
  for (const namespace of ADVOCACY_SCAN_NAMESPACES) {
    for (const [key, value] of catalogs.get(namespace) ?? []) {
      const found = ADVOCACY_WORDS.exec(value);
      if (found !== null) {
        problems.push({
          kind: 'advocacy',
          detail: `${namespace}:${key} uses the words "${(found[1] ?? '').toLowerCase()}" (D-356)`,
        });
      }
    }
  }
  return problems;
}

/** The caution sentence exists once, exactly, and no other wording of it is in any catalog. */
function cautionProblems(catalogs: Catalogs): Problem[] {
  const problems: Problem[] = [];
  if (catalogs.get('common')?.get('confirmBeforeFiling') === undefined) {
    problems.push({ kind: 'caution', detail: `${CAUTION_KEY} is missing (D-515)` });
  }
  for (const [namespace, catalog] of catalogs) {
    for (const [key, value] of catalog) {
      const id = `${namespace}:${key}`;
      if (CAUTION_EXACT_KEYS.has(id)) {
        if (value !== CAUTION_SENTENCE) {
          problems.push({
            kind: 'caution',
            detail: `${id} must be exactly "${CAUTION_SENTENCE}" (D-515)`,
          });
        }
        continue;
      }
      if (!CAUTION_SENTENCE_KEYS.has(id) && value.toLowerCase().includes(CAUTION_PHRASE)) {
        problems.push({
          kind: 'caution',
          detail: `${id} words the caution again; read ${CAUTION_KEY} (D-515)`,
        });
      }
    }
  }
  return problems;
}

/** Flattens a catalog object to dot-path keys and their string values. */
export function flattenCatalog(value: object, prefix = ''): Map<string, string> {
  const found = new Map<string, string>();
  const entries: [string, unknown][] = Object.entries(value);
  for (const [key, inner] of entries) {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    if (typeof inner === 'string') {
      found.set(path, inner);
    } else if (typeof inner === 'object' && inner !== null) {
      for (const [innerKey, innerValue] of flattenCatalog(inner, path)) {
        found.set(innerKey, innerValue);
      }
    }
  }
  return found;
}

/** Catalogs from plain objects, keyed by namespace. */
export function catalogsFrom(record: Readonly<Record<string, object>>): Catalogs {
  return new Map(
    Object.entries(record).map(([namespace, value]) => [namespace, flattenCatalog(value)]),
  );
}

/** Loads the catalog files of one folder; the namespace is the file name. */
async function loadFolder(dir: string): Promise<Catalogs> {
  const catalogs: Catalogs = new Map();
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .sort();
  for (const name of files) {
    const namespace = name.slice(0, -'.ts'.length);
    const loaded: unknown = await import(pathToFileURL(join(dir, name)).href);
    const exported: unknown =
      typeof loaded === 'object' && loaded !== null ? Reflect.get(loaded, namespace) : null;
    catalogs.set(
      namespace,
      typeof exported === 'object' && exported !== null
        ? flattenCatalog(exported)
        : new Map<string, string>(),
    );
  }
  return catalogs;
}

/** The words of a locale that stand apart in a folder, by namespace. */
async function loadApart(root: string, folder: string, locale: Locale = 'en'): Promise<Catalogs> {
  const dir = join(root, I18N_DIR, locale, folder);
  return existsSync(dir) ? await loadFolder(dir) : new Map();
}

/** Catalogs with the words of others joined, namespace by namespace. */
function joined(catalogs: Catalogs, others: Catalogs): Catalogs {
  const all: Catalogs = new Map(catalogs);
  for (const [namespace, words] of others) {
    all.set(namespace, new Map([...(all.get(namespace) ?? []), ...words]));
  }
  return all;
}

/** Every catalog of a locale, each with the words that stand apart from it. */
export async function loadCatalogs(root: string, locale: Locale = 'en'): Promise<Catalogs> {
  let catalogs = await loadFolder(join(root, I18N_DIR, locale));
  for (const folder of [ON_DEMAND_FOLDER, SERVER_FOLDER]) {
    catalogs = joined(catalogs, await loadApart(root, folder, locale));
  }
  return catalogs;
}

/** Words that stand apart from the catalog the app starts with, and what is said of a wrong use. */
type Apart = {
  kind: 'server-key' | 'on-demand-key';
  words: Catalogs;
  /** The end of "<file> reads <key>, ". */
  why: string;
  /** What the words' own catalog is called. */
  name: string;
  /** The app's code that may read them, by the start of its path. */
  readers: readonly string[];
};

/**
 * The words that stand apart which the app's code reads where it does not hold them, and would draw
 * the key itself, and the keys two catalogs hold. A key counts as read by a `t` call and by any text
 * that writes it with its namespace; `uses` are the calls of the files. The tests run over the full
 * catalogs. Pure.
 */
export function wordsApartProblems(
  app: Catalogs,
  { kind, words, why, name, readers }: Apart,
  files: readonly SourceText[],
  uses: readonly Use[],
  dynamicKeys: readonly string[],
): Problem[] {
  const problems: Problem[] = [];
  const usesOf = new Map<string, Use[]>();
  for (const use of uses) {
    const same = usesOf.get(use.file);
    if (same === undefined) usesOf.set(use.file, [use]);
    else same.push(use);
  }
  const reads = (file: string, id: string): void => {
    problems.push({ kind, detail: `${file} reads ${id}, ${why}` });
  };
  const isApart = (id: string): boolean => {
    const { namespace, key } = splitKey(id);
    const held = namespace ?? DEFAULT_NAMESPACE;
    return [key, `${key}_one`, `${key}_other`].some(
      (form) => words.get(held)?.has(form) === true && app.get(held)?.has(form) !== true,
    );
  };
  const appFiles = files.filter(
    ({ path }) =>
      APP_ROOTS.some((folder) => path.startsWith(folder)) &&
      !TEST_FILE.test(path) &&
      !readers.some((reader) => path.startsWith(reader)),
  );
  for (const file of appFiles) {
    const written = [...file.text.matchAll(/\b[a-z][a-zA-Z]*:[a-z][\w.]*/g)].map(([id]) => id);
    const called = (usesOf.get(file.path) ?? []).map(
      ({ namespace, key }) => `${namespace ?? DEFAULT_NAMESPACE}:${key}`,
    );
    for (const id of new Set([...written, ...called])) {
      if (isApart(id)) {
        reads(file.path, id);
      }
    }
  }
  for (const id of dynamicKeys.filter(isApart)) {
    reads(DYNAMIC_KEYS_FILE, id);
  }
  for (const [namespace, catalog] of words) {
    for (const key of catalog.keys()) {
      if (app.get(namespace)?.has(key) === true) {
        problems.push({
          kind,
          detail: `${namespace}:${key} is in the app catalog and in the ${name} one`,
        });
      }
    }
  }
  return problems;
}

const DynamicKeysSchema = z.object({
  DYNAMIC_KEYS: z.array(z.object({ key: z.string(), reason: z.string() })),
});

async function loadDynamicKeys(root: string): Promise<string[]> {
  const loaded: unknown = await import(pathToFileURL(join(root, DYNAMIC_KEYS_FILE)).href);
  return DynamicKeysSchema.parse(loaded).DYNAMIC_KEYS.map((entry) => entry.key);
}

function folders(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/** Every `.ts` and `.tsx` file under apps, packages and pipeline, without generated folders. */
export function listSourceFiles(root: string): string[] {
  const found: string[] = [];
  const visit = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      const rel = relative(root, path).split(sep).join('/');
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name) && !SKIPPED_PATHS.has(rel)) {
          visit(path);
        }
      } else if (/\.tsx?$/.test(entry.name)) {
        found.push(rel);
      }
    }
  };
  for (const scanRoot of SCAN_ROOTS) {
    visit(join(root, scanRoot));
  }
  return found.sort();
}

function literalText(node: ts.Node | undefined): string | null {
  if (
    node !== undefined &&
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
  ) {
    return node.text;
  }
  return null;
}

function propertyNameText(name: ts.PropertyName): string | null {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.text;
  }
  return null;
}

/** The option names of an object literal, and the namespace its `ns` option names. */
function readOptions(node: ts.Expression | undefined): {
  names: string[];
  namespace: string | null;
} {
  if (node === undefined || !ts.isObjectLiteralExpression(node)) {
    return { names: [], namespace: null };
  }
  const names: string[] = [];
  let namespace: string | null = null;
  for (const property of node.properties) {
    if (ts.isShorthandPropertyAssignment(property)) {
      names.push(property.name.text);
    } else if (ts.isPropertyAssignment(property)) {
      const name = propertyNameText(property.name);
      if (name !== null) {
        names.push(name);
        if (name === 'ns') {
          namespace = literalText(property.initializer);
        }
      }
    }
  }
  return { names, namespace };
}

function isTranslateCall(node: ts.CallExpression): boolean {
  const callee = node.expression;
  return (
    (ts.isIdentifier(callee) && callee.text === 't') ||
    (ts.isPropertyAccessExpression(callee) && callee.name.text === 't')
  );
}

function splitKey(written: string): { namespace: string | null; key: string } {
  const colon = written.indexOf(':');
  return colon === -1
    ? { namespace: null, key: written }
    : { namespace: written.slice(0, colon), key: written.slice(colon + 1) };
}

/**
 * What stands in every file that reads a key: a `t` that begins a call, however the call is written,
 * or an `i18nKey`. A file without either is not parsed. It matches some text that is no call too.
 */
const MAY_READ_A_KEY = /(?<![\w$])t\s*(?:\(|<|\?\.|\/[/*])|i18nKey/;

/**
 * The literal keys each file reads: the first argument of `t(...)` and `<anything>.t(...)`, and
 * `i18nKey` attributes, in the file's `useTranslation('<namespace>')` namespace when unprefixed.
 */
export function collectUses(files: readonly SourceText[]): Use[] {
  const uses: Use[] = [];
  for (const file of files) {
    if (!MAY_READ_A_KEY.test(file.text)) {
      continue;
    }
    const kind = file.path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const source = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true, kind);
    let fileNamespace: string | null = null;
    const found: {
      written: string;
      node: ts.Node;
      options: string[];
      optionNamespace: string | null;
    }[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        if (ts.isIdentifier(callee) && callee.text === 'useTranslation' && fileNamespace === null) {
          const first = node.arguments[0];
          fileNamespace =
            first !== undefined && ts.isArrayLiteralExpression(first)
              ? literalText(first.elements[0])
              : literalText(first);
        } else if (isTranslateCall(node)) {
          const written = literalText(node.arguments[0]);
          if (written !== null) {
            const objectArgument = node.arguments
              .slice(1, 3)
              .find((argument) => ts.isObjectLiteralExpression(argument));
            const options = readOptions(objectArgument);
            found.push({
              written,
              node,
              options: options.names,
              optionNamespace: options.namespace,
            });
          }
        }
      } else if (
        ts.isJsxAttribute(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === 'i18nKey'
      ) {
        const initializer = node.initializer;
        const written =
          initializer !== undefined && ts.isJsxExpression(initializer)
            ? literalText(initializer.expression)
            : literalText(initializer);
        if (written !== null) {
          found.push({ written, node, options: [], optionNamespace: null });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    for (const item of found) {
      const { namespace, key } = splitKey(item.written);
      uses.push({
        file: file.path,
        line: source.getLineAndCharacterOfPosition(item.node.getStart(source)).line + 1,
        namespace: namespace ?? item.optionNamespace ?? fileNamespace,
        key,
        options: item.options,
      });
    }
  }
  return uses;
}

function hasKey(catalog: Map<string, string> | undefined, key: string): boolean {
  return (
    catalog !== undefined &&
    (catalog.has(key) || catalog.has(`${key}_one`) || catalog.has(`${key}_other`))
  );
}

/** The values a key resolves to: the key itself, or its plural forms. */
function valuesOf(catalog: Map<string, string> | undefined, key: string): string[] {
  if (catalog === undefined) {
    return [];
  }
  return [key, `${key}_one`, `${key}_other`]
    .map((candidate) => catalog.get(candidate))
    .filter((value) => value !== undefined);
}

function interpolates(value: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\{\\{\\s*${escaped}\\s*(?:,[^}]*)?\\}\\}`).test(value);
}

const FEATURE_SET: ReadonlySet<string> = new Set(FEATURE_NAMESPACES);
const SCANNED_SET: ReadonlySet<string> = new Set(SCANNED_NAMESPACES);

function isFeatureNamespace(namespace: string): namespace is FeatureNamespace {
  return FEATURE_SET.has(namespace);
}

function isScannedNamespace(namespace: string): namespace is ScannedNamespace {
  return SCANNED_SET.has(namespace);
}

/** A key base in template-id form, by namespace (CTL-108). */
const TEMPLATE_FORM: Readonly<Record<string, RegExp>> = {
  record: /^record\.[a-z0-9]+(_[a-z0-9]+)*$/,
  funding: /^money\.[a-z0-9]+(_[a-z0-9]+)*$/,
};
const TEMPLATE_IDS: Readonly<Record<string, ReadonlySet<string>>> = {
  record: new Set(RECORD_TEMPLATE_IDS),
  funding: new Set(FUNDING_TEMPLATE_IDS),
};
/** The one context key of the catalogs and the id it is a form of. */
const CONTEXT_FORMS: ReadonlyMap<string, string> = new Map([
  ['money.not_shown_item_no_total', 'money.not_shown_item'],
]);

/** Null when a key base in template-id form names a template id, else the problem's detail. */
function templateIdProblem(namespace: string, base: string): string | null {
  const form = TEMPLATE_FORM[namespace];
  const ids = TEMPLATE_IDS[namespace];
  if (form === undefined || ids === undefined || !form.test(base)) {
    return null;
  }
  return ids.has(CONTEXT_FORMS.get(base) ?? base)
    ? null
    : `${namespace}:${base} is not a template id`;
}

/** The nested-phrase families: whole phrases with no count, so no key of theirs is a plural form. */
const NESTED_PHRASE_FAMILIES: readonly string[] = [
  'fecKind.',
  'committeeKind.',
  'electionIn.',
  'electionYear.',
  'changeReason.',
  'labelValue.',
];

/**
 * A key's plural base. A whole template id that ends in `_one` or `_other` (`money.limit_other`) and
 * a nested-phrase key (`committeeKind.pac_other`) are not plural forms; every other key splits as
 * featurePluralBase splits it.
 */
function pluralBaseOf(
  namespace: string,
  key: string,
): { base: string; plural: 'one' | 'other' | null } {
  if (
    TEMPLATE_IDS[namespace]?.has(key) === true ||
    NESTED_PHRASE_FAMILIES.some((family) => key.startsWith(family))
  ) {
    return { base: key, plural: null };
  }
  return featurePluralBase(key);
}

/** An FEC code of one capital letter, the spelling of an enumerated value the API sends. */
const FEC_CODE_SEGMENT = /^[A-Z]$/;

/**
 * Whether a `ui.` label's last segment is a one-letter FEC code (a designation or an organization
 * type), which keeps the code's spelling as any enumerated last segment does.
 */
function isFecCodeLabel(namespace: FeatureNamespace, base: string): boolean {
  const segments = base.split('.');
  const last = segments.pop() ?? '';
  return (
    segments[0] === 'ui' &&
    FEC_CODE_SEGMENT.test(last) &&
    featureKeyFormProblem(namespace, `${segments.join('.')}.other`) === null
  );
}

/**
 * The key forms, the plural pairs and the wording scan of the record, funding and method
 * catalogs of one locale (CTL-108). Pure.
 */
export function checkFeatureCatalogs(locale: Locale, catalogs: Catalogs): Problem[] {
  const problems: Problem[] = [];
  const where = locale === 'en' ? '' : ` (${locale})`;
  for (const [namespace, catalog] of catalogs) {
    if (isFeatureNamespace(namespace)) {
      for (const key of catalog.keys()) {
        const id = `${namespace}:${key}`;
        const { base, plural } = pluralBaseOf(namespace, key);
        if (plural === 'one' && !catalog.has(`${base}_other`)) {
          problems.push({ kind: 'plural-pair', detail: `${id}${where} has no ${base}_other` });
        }
        if (plural === 'other' && !catalog.has(`${base}_one`)) {
          problems.push({ kind: 'plural-pair', detail: `${id}${where} has no ${base}_one` });
        }
        const reason = featureKeyFormProblem(namespace, key);
        if (reason !== null && !isFecCodeLabel(namespace, base)) {
          problems.push({ kind: 'key-shape', detail: `${id}${where} ${reason}` });
        }
        const notTemplate = templateIdProblem(namespace, base);
        if (notTemplate !== null) {
          problems.push({ kind: 'key-shape', detail: `${notTemplate}${where}` });
        }
      }
    }
    if (isScannedNamespace(namespace)) {
      for (const line of scanFeatureCatalog(namespace, locale, Object.fromEntries(catalog))) {
        problems.push({ kind: 'wording', detail: `${line}${where}` });
      }
    }
  }
  return problems;
}

function shapeIsValid(namespace: string, key: string): boolean {
  const segments = key.split('.');
  if (segments.length > MAX_SEGMENTS) {
    return false;
  }
  return segments.every(
    (segment, index) =>
      (namespace === NUDGE_NAMESPACE && NUDGE_ID_SET.has(segment)) ||
      (index === segments.length - 1 ? LAST_SEGMENT.test(segment) : SEGMENT.test(segment)),
  );
}

/** The checks of the catalog rules, over loaded catalogs and the keys code reads. Pure. */
export function checkCatalogs(
  catalogs: Catalogs,
  uses: readonly Use[],
  registryCodes: readonly string[],
  brand: readonly string[],
  context: { features: readonly string[]; dynamicKeys: readonly string[] },
): Problem[] {
  const problems: Problem[] = [];
  const codes = new Set(registryCodes);
  const dynamic = new Set(context.dynamicKeys);
  const features = new Set(context.features);
  const used = new Set<string>();

  for (const use of uses) {
    const namespace = use.namespace ?? DEFAULT_NAMESPACE;
    const catalog = catalogs.get(namespace);
    used.add(`${namespace}:${use.key}`);
    if (!hasKey(catalog, use.key)) {
      problems.push({
        kind: 'undefined-key',
        detail: `${use.file}:${String(use.line)} reads ${namespace}:${use.key}, which no catalog defines`,
      });
      continue;
    }
    const values = valuesOf(catalog, use.key);
    for (const name of use.options) {
      if (!NON_INTERPOLATED.has(name) && !values.every((value) => interpolates(value, name))) {
        problems.push({
          kind: 'interpolation',
          detail: `${use.file}:${String(use.line)} passes ${name} to ${namespace}:${use.key}, whose text has no {{${name}}}`,
        });
      }
    }
  }

  for (const [namespace, catalog] of catalogs) {
    if (!FIXED_NAMESPACES.has(namespace) && !features.has(namespace)) {
      problems.push({
        kind: 'namespace',
        detail: `catalog ${namespace} matches no feature folder and no fixed namespace`,
      });
    }
    for (const [key, value] of catalog) {
      const id = `${namespace}:${key}`;
      const isRegistryKey = namespace === 'errors' && codes.has(key);
      const base = key.replace(PLURAL, '');
      const isUsed = used.has(id) || used.has(`${namespace}:${base}`);
      if (!isUsed && namespace !== 'native' && !dynamic.has(id) && !isRegistryKey) {
        problems.push({ kind: 'unused-key', detail: `${id} is defined but never read` });
      }
      // The feature catalogs have their own key forms and pairs (checkFeatureCatalogs).
      const general = !isFeatureNamespace(namespace);
      if (general && key.endsWith('_one') && !catalog.has(`${base}_other`)) {
        problems.push({ kind: 'plural-pair', detail: `${id} has no ${base}_other` });
      }
      if (general && key.endsWith('_other') && !catalog.has(`${base}_one`)) {
        problems.push({ kind: 'plural-pair', detail: `${id} has no ${base}_one` });
      }
      if (general && !isRegistryKey && !shapeIsValid(namespace, key)) {
        problems.push({
          kind: 'key-shape',
          detail: `${id} must be at most three camelCase segments, with an optional _about, _one or _other suffix`,
        });
      }
      const found = brandStringIn(value, brand);
      if (found !== null) {
        problems.push({ kind: 'brand', detail: `${id} writes "${found}"; use {{appName}}` });
      }
    }
  }

  const errors = catalogs.get('errors');
  for (const code of registryCodes) {
    if (errors?.has(code) !== true) {
      problems.push({
        kind: 'missing-error-key',
        detail: `errors:${code} is missing for an error code`,
      });
    }
  }
  problems.push(
    ...advocacyProblems(catalogs),
    ...cautionProblems(catalogs),
    ...checkFeatureCatalogs('en', catalogs),
  );
  return problems;
}

/**
 * A second locale's catalogs hold every key of the English ones, except the namespaces that read
 * English there (FALLBACK_TO_ENGLISH). Pure.
 */
export function missingLocaleKeys(locale: Locale, english: Catalogs, other: Catalogs): Problem[] {
  const problems: Problem[] = [];
  for (const [namespace, catalog] of english) {
    if (FALLBACK_SET.has(namespace)) {
      continue;
    }
    const translated = other.get(namespace);
    for (const key of catalog.keys()) {
      if (translated?.has(key) !== true) {
        problems.push({
          kind: 'missing-locale-key',
          detail: `${namespace}:${key} is missing from the ${locale} catalogs`,
        });
      }
    }
  }
  return problems;
}

/** Every catalog problem in the repository. */
export async function findProblems(root: string): Promise<Problem[]> {
  const catalogs = await loadCatalogs(root);
  const files = listSourceFiles(root).map((path) => ({
    path,
    text: readFileSync(join(root, path), 'utf8'),
  }));
  const uses = collectUses(files);
  const dynamicKeys = await loadDynamicKeys(root);
  const problems = checkCatalogs(catalogs, uses, Object.keys(ERROR_CODES), BRAND_FORBIDDEN, {
    features: folders(join(root, FEATURES_DIR)),
    dynamicKeys,
  });
  // A key's own text in the dynamic list is reported with the list, once.
  const code = files.filter(({ path }) => path !== DYNAMIC_KEYS_FILE);
  const first = await loadFolder(join(root, CATALOG_DIR));
  const onDemand = await loadApart(root, ON_DEMAND_FOLDER);
  problems.push(
    ...wordsApartProblems(
      joined(first, onDemand),
      {
        kind: 'server-key',
        words: await loadApart(root, SERVER_FOLDER),
        why: 'which only the server holds',
        name: 'server',
        readers: [],
      },
      code,
      uses,
      dynamicKeys,
    ),
    ...wordsApartProblems(
      first,
      {
        kind: 'on-demand-key',
        words: onDemand,
        why: 'which has not loaded there',
        name: 'on-demand',
        readers: ON_DEMAND_READERS,
      },
      code,
      uses,
      dynamicKeys,
    ),
  );
  // A second locale holds every key but those of FALLBACK_TO_ENGLISH, and its record, funding and
  // method catalogs pass the same key forms and scan.
  const present = new Set(folders(join(root, I18N_DIR)));
  for (const locale of LOCALES) {
    if (locale !== 'en' && present.has(locale)) {
      const other = await loadCatalogs(root, locale);
      problems.push(
        ...missingLocaleKeys(locale, catalogs, other),
        ...checkFeatureCatalogs(locale, other),
      );
    }
  }
  return problems;
}

/** Prints each problem on one line; the exit code is 1 when there is any. */
export async function main(root: string = repoRoot()): Promise<number> {
  const problems = await findProblems(root);
  for (const problem of problems) {
    console.log(`${problem.kind}: ${problem.detail}`);
  }
  return problems.length === 0 ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
