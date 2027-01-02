// DATA-records-daily: `data/records/daily/<st>.yaml`, one file per state whose records are read
// daily (D-945). Each names the state's Open States jurisdiction and sessions (from the dump's
// `opencivicdata_legislativesession` rows), the legislature's own roll-call listing with the
// own-site parser that reads it or why none is built, and the bodies of bodies.yaml it feeds.
// Problems name the file and the value's path, never the value.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import { BodyKeySchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { loadRecordsBodies } from '../lib/data-files-records.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { stateJurisdictionId } from './openstates-jurisdictions.ts';
import {
  collectProblems,
  dataFileLabel,
  deepFreeze,
  parseDataFile,
  readIfPresentSync,
  yamlFilesSync,
} from '../lib/data-files-yaml.ts';
import { DataFileError } from '../lib/yaml.ts';

/** The folder of the daily files under the data folder. */
export const DAILY_DIR = join('records', 'daily');

/** The folder of the own-site parsers, from the repository root; a parser `<id>` is `<id>.ts` there. */
export const DAILY_PARSERS_DIR = join('pipeline', 'records', 'daily', 'parsers');

/**
 * The own-site and native roll-call parsers that exist (DATA-records-daily): ordered with
 * Washington and North Carolina followed by the native parsers in session-opening order.
 */
export const DAILY_PARSER_IDS = [
  'wa-lws',
  'nc-votes',
  'nh-rollcalls',
  'ca-pubinfo',
  'dc-council',
  'nd-rollcalls',
  'pa-rollcalls',
  'mo-journal',
  'ny-openleg',
  'ar-votes',
  'tx-journal',
  'va-lis',
  'fl-votes',
  'oh-lis',
  'or-odata',
  'nj-votes',
  'wi-votes',
  'sd-api',
  'wy-odata',
  'mt-api',
  'ri-votes',
  'vt-json',
  'ne-votes',
  'id-votes',
  'sc-votes',
  'wv-votes',
  'nm-votes',
  'ms-votes',
  'ky-votes',
  'ia-votes',
  'de-votes',
  'mn-votes',
  'md-votes',
  'nv-votes',
  'me-rollcalls',
  'mi-journals',
  'co-votes',
  'la-votes',
  'ut-journals',
  'ma-journals',
  'ak-journals',
  'ks-votes',
  'tn-votes',
] as const;
export type DailyParserId = (typeof DAILY_PARSER_IDS)[number];

/** The formats a legislature publishes its roll calls in at its listing (DATA-records-daily). */
export const DAILY_SOURCE_FORMATS = ['html', 'xml', 'json', 'pdf', 'soap_xml'] as const;

/**
 * Chambers a daily file may name before bodies.yaml registers them: the two chambers of each of
 * six states whose legislatures are added later. Once registered, bodies.yaml decides.
 */
export const CHAMBERS_REGISTERED_LATER: readonly string[] = [
  'al-house',
  'al-senate',
  'ga-house',
  'ga-senate',
  'ma-house',
  'ma-senate',
  'me-house',
  'me-senate',
  'nh-house',
  'nh-senate',
  'ut-house',
  'ut-senate',
];

function issue(ctx: z.RefinementCtx, path: PropertyKey[], message: string): void {
  ctx.addIssue({ code: 'custom', path, message });
}

const HostSchema = z
  .string()
  .max(253)
  .regex(
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
    'not a lower-case host name',
  );

/** An Open States session as the dump's `opencivicdata_legislativesession` row gives it. */
const DailySessionSchema = z
  .strictObject({
    /** The row's `identifier`: the API's `session` parameter. */
    id: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[A-Za-z0-9][A-Za-z0-9 _.-]*$/, 'not an Open States session identifier'),
    name: z.string().min(1).max(200),
    start: IsoDateSchema,
    end: IsoDateSchema.nullable(),
  })
  .superRefine((session, ctx) => {
    if (session.end !== null && session.end < session.start) {
      issue(ctx, ['end'], 'the session ends before it starts');
    }
  });

const OpenStatesBlockSchema = z
  .strictObject({
    jurisdiction: z
      .string()
      .regex(
        /^ocd-jurisdiction\/country:us\/(?:state|district):[a-z]{2}\/government$/,
        'not a state or district ocd-jurisdiction id',
      ),
    sessions: z.array(DailySessionSchema).min(1).max(40),
  })
  .superRefine((block, ctx) => {
    const seen = new Set<string>();
    block.sessions.forEach((session, i) => {
      if (seen.has(session.id)) issue(ctx, ['sessions', i, 'id'], 'duplicate session id');
      seen.add(session.id);
    });
  });

const OwnSourceSchema = z
  .strictObject({
    host: HostSchema,
    listing_url: SafeUrlSchema,
    format: z.enum(DAILY_SOURCE_FORMATS),
    parser: z.enum(DAILY_PARSER_IDS).nullable(),
    reason: z.string().min(1).max(300).nullable(),
  })
  .superRefine((source, ctx) => {
    let host: string | null = null;
    try {
      host = new URL(source.listing_url).hostname;
    } catch {
      host = null;
    }
    if (host !== source.host) {
      issue(ctx, ['host'], "not the listing URL's host");
    }
    if ((source.parser === null) === (source.reason === null)) {
      issue(ctx, ['reason'], 'a reason is given exactly when no parser is named');
    }
  });

export const DailyRecordsFileSchema = z
  .strictObject({
    state: StateCodeSchema,
    openstates: OpenStatesBlockSchema,
    own_source: OwnSourceSchema,
    chambers: z.array(BodyKeySchema).min(1).max(4),
  })
  .superRefine((file, ctx) => {
    const st = file.state.toLowerCase();
    if (file.openstates.jurisdiction !== stateJurisdictionId(file.state)) {
      issue(ctx, ['openstates', 'jurisdiction'], "not the state's jurisdiction");
    }
    const seen = new Set<string>();
    file.chambers.forEach((chamber, i) => {
      if (!chamber.startsWith(`${st}-`)) issue(ctx, ['chambers', i], 'not a body of the state');
      if (seen.has(chamber)) issue(ctx, ['chambers', i], 'duplicate chamber');
      seen.add(chamber);
    });
  });
export type DailyRecordsFile = z.infer<typeof DailyRecordsFileSchema>;

export type LoadDailyFilesOptions = {
  /** True when parser `id`'s module exists; by default `<repoRoot>/pipeline/records/daily/parsers/<id>.ts`. */
  readonly parserModuleExists?: (id: DailyParserId) => boolean;
  /** bodies.yaml's entries; read from `<repoRoot>/data/` when absent. */
  readonly bodies?: readonly RecordsBodyEntry[] | null;
};

/** The default parser check: the module file is on disk in `parsers/` or `parsers/native/`. */
function parserFileExists(repoRoot: string): (id: DailyParserId) => boolean {
  return (id) =>
    existsSync(join(repoRoot, DAILY_PARSERS_DIR, `${id}.ts`)) ||
    existsSync(join(repoRoot, DAILY_PARSERS_DIR, 'native', `${id}.ts`));
}

/** Parses one daily file's text; the file must be named `<st>.yaml` after its state. */
export function parseDailyFile(text: string, path: string): DailyRecordsFile {
  const file = parseDataFile(text, path, DailyRecordsFileSchema);
  const name = path.split(/[\\/]/).pop() ?? '';
  if (name !== `${file.state.toLowerCase()}.yaml`) {
    throw new DataFileError([
      `${dataFileLabel(path)}: state: the file is not named after its state`,
    ]);
  }
  return file;
}

/** The problems of one valid file against the parsers that exist and the registered bodies. */
function crossFileProblems(
  file: DailyRecordsFile,
  label: string,
  parserExists: (id: DailyParserId) => boolean,
  bodyKeys: ReadonlySet<string>,
): string[] {
  const problems: string[] = [];
  const parser = file.own_source.parser;
  if (parser !== null && !parserExists(parser)) {
    problems.push(`${label}: own_source.parser: the parser has no module`);
  }
  file.chambers.forEach((chamber, i) => {
    if (!bodyKeys.has(chamber) && !CHAMBERS_REGISTERED_LATER.includes(chamber)) {
      problems.push(
        `${label}: chambers[${String(i)}]: not a key of data/records/bodies.yaml nor a chamber registered later`,
      );
    }
  });
  return problems;
}

/**
 * Every `data/records/daily/<st>.yaml` under `repoRoot`, by state code, each valid, its parser's
 * module present and its chambers known. An absent folder is an empty map. Throws one
 * DataFileError listing every problem.
 */
export function loadDailyFiles(
  repoRoot: string,
  opts: LoadDailyFilesOptions = {},
): ReadonlyMap<string, DailyRecordsFile> {
  const dataDir = join(repoRoot, 'data');
  const folder = join(dataDir, DAILY_DIR);
  const parserExists = opts.parserModuleExists ?? parserFileExists(repoRoot);
  const bodies = opts.bodies === undefined ? loadRecordsBodies(dataDir) : opts.bodies;
  const bodyKeys = new Set((bodies ?? []).map((entry) => entry.key));
  const out = new Map<string, DailyRecordsFile>();
  collectProblems(yamlFilesSync(folder), (name) => {
    const path = join(folder, name);
    const text = readIfPresentSync(path) ?? '';
    const file = parseDailyFile(text, path);
    const problems = crossFileProblems(file, dataFileLabel(path), parserExists, bodyKeys);
    if (problems.length > 0) throw new DataFileError(problems);
    out.set(file.state, deepFreeze(file));
  });
  return out;
}
