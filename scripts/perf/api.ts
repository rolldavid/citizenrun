// The API budgets' measuring tool (TEST-perf-api):
//   tsx scripts/perf/api.ts --base-url <url> --out-dir <dir> [--prefix <text>] [--budgets <ids>]
//     [--email <address>] [--note <text>]
//   tsx scripts/perf/api.ts --base-url <url> --visitor --out-dir <dir> [--prefix <text>]
//     [--budgets <ids>] [--note <text>]
//   tsx scripts/perf/api.ts --base-url <url> --address (--out <file> | --out-dir <dir> [--prefix <text>])
//     [--email <address>] [--note <text>]
//   tsx scripts/perf/api.ts --base-url <url> --funding --people-file <file> --out <file> [--note <text>]
//   tsx scripts/perf/api.ts --base-url <url> --records --people-file <file> --out <file> [--note <text>]
//   tsx scripts/perf/api.ts --base-url <url> --feed-arm rules|model [--models-version <v>]
//     [--no-model-setup] [--database-url <url>] (--out <file> | --out-dir <dir> [--prefix <text>])
//     [--email <address>] [--note <text>]
//   tsx scripts/perf/api.ts --base-url <url> --search-model on|off [--search-model-version <v>]
//     [--no-model-setup] [--database-url <url>] (--out <file> | --out-dir <dir> [--prefix <text>])
//     [--email <address>] [--note <text>]
//   tsx scripts/perf/api.ts --list-data-models
// The funding run (PC12C-39) reads E-FND-01 and the records run (PC12C-39) reads E-REC-01, each
// logged out, with no sign-in.
// A feed-arm run measures BUD-api-feed alone on one arm (L-feed-arm). On the stand-in it checks the
// arm of every measured snapshot in citizenrun_standin; the model arm first copies a trained version
// from the local store's e2e-data bucket into its data bucket, registers it through models.poll and
// puts it into service by writing its model_versions rows, then retires them and removes the copied
// files on every exit path. A search-model run measures BUD-api-explore alone with the search
// re-rank in service, set up and removed the same way, or with the rules order, and checks every
// search and the growth of search_log (L-search-rerank). --list-data-models counts the keys under models/ in the data bucket.
// Its output lines are `perf.<event>` with key=value fields.
// It signs in an allow-listed measurement account through the review sign-in with PERF_REVIEW_CODE
// from the environment (TC-32), through the shared helper of perf-account.ts, takes each sample
// from the Server-Timing header (TC-31) and writes one record per budget. On the local stand-in each
// account sends its own client address (D-708). A visitor run measures the office page and Explore
// with no account (D-1088), into records named <budget>-visitor.json. A record holds
// durations, counts, labels and notes only; it names no account. Importing this file runs nothing.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { createEnqueue, createPool } from '@citizenrun/db';
import {
  FEED_RANKER_MODELS,
  SEARCH_RERANK_MODEL,
  isHoldout,
  isRerankHoldout,
  normalizeQuery,
} from '@citizenrun/shared';
import { createS3Client } from '@citizenrun/shared/storage';
import { PgBoss } from 'pg-boss';
import { PERF_ACCOUNT_PATTERN, PerfAccountError, ensureOnboarded, signIn } from './perf-account.ts';
import type { ApiCall } from './perf-account.ts';
import { CAPITOLS, PERF_POINTS, PERF_STATES } from './points.ts';

export { PERF_ACCOUNT_PATTERN } from './perf-account.ts';

export type ApiBudgetId =
  | 'BUD-api-feed'
  | 'BUD-api-office'
  | 'BUD-api-explore'
  | 'BUD-api-lookup'
  | 'BUD-api-address-lookup'
  | 'PC12C-39';

/** The most people a funding run reads, in the file's order. */
export const FUNDING_PEOPLE_MAX = 100;
/** Logged-out funding.read allows 240 a minute per address (12c section 1.6). */
export const FUNDING_REQUEST_SPACING_MS = 400;
/** PC12C-39: p95 under 250 ms. */
export const FUNDING_P95_TARGET_MS = 250;
/** Each person is read this many times, in passes over the list. */
const FUNDING_PASSES = 2;

/** The budgets of a coordinate run, in the order a run measures them. */
export const COORDINATE_BUDGETS: readonly ApiBudgetId[] = [
  'BUD-api-feed',
  'BUD-api-lookup',
  'BUD-api-office',
  'BUD-api-explore',
];
/** The budgets a visitor with no account can meet (D-1088). */
export const VISITOR_BUDGETS: readonly ApiBudgetId[] = ['BUD-api-office', 'BUD-api-explore'];

export type PerfApiArgs = {
  baseUrl: string;
  /** `--out <file>`: a run of one budget only, so never a coordinate run. */
  out: string | null;
  /** `--out-dir <dir>`: one file per budget measured, named by recordPathFor. */
  outDir: string | null;
  prefix: string;
  /** `--address`: measure BUD-api-address-lookup only. */
  address: boolean;
  /** `--visitor`: measure VISITOR_BUDGETS with no sign-in. */
  visitor: boolean;
  budgets: readonly ApiBudgetId[];
  notes: readonly string[];
  /** The allow-listed account the run signs in as; never printed or written into a record. */
  email: string;
  /** `--funding`: measure E-FND-01 only (PC12C-39). */
  funding: boolean;
  /** `--records`: measure E-REC-01 only (PC12C-39). */
  records: boolean;
  /** `--people-file <path>`: one person id (uuid) per line; set with `--funding` or `--records` only. */
  peopleFile: string | null;
  /** `--feed-arm <rules|model>`: measure BUD-api-feed only, on that arm. */
  feedArm: FeedArm | null;
  /** `--models-version <v>`: required with `--feed-arm model`, refused otherwise. */
  modelsVersion: string | null;
  /** `--search-model <on|off>`: measure BUD-api-explore only, with the re-rank active or not. */
  searchModel: SearchModelSetting | null;
  /** `--search-model-version <v>`: required with `--search-model on`, refused otherwise. */
  searchModelVersion: string | null;
  /** False with `--no-model-setup` (only with a model in service): the operator set the models up. */
  modelSetup: boolean;
  /** `--database-url <url>`: the stand-in's database, where a feed-arm or search-model run checks. */
  databaseUrl: string;
  /** `--list-data-models`: count the keys under models/ in the stand-in's data bucket and exit. */
  listDataModels: boolean;
};

export type FeedArm = 'rules' | 'model';
export type SearchModelSetting = 'on' | 'off';
export const STANDIN_DATABASE = 'citizenrun_standin';
/** The seeded stack's bucket, where the proofs train. */
export const MODEL_SOURCE_BUCKET = 'e2e-data';
/** The stand-in worker's bucket, the pipeline's home (D-589). */
export const STANDIN_DATA_BUCKET = 'data';
/** L-model-cache polls every 60 s. */
export const MODEL_ARM_WAIT_MS = 61_000;
/** The search model cache reloads every 60 s. */
export const SEARCH_MODEL_WAIT_MS = 61_000;
/** The only API a run that sets models up or reads the stand-in's rows measures. */
export const STANDIN_BASE_URL = 'http://localhost:8080';
const DEFAULT_STANDIN_DATABASE_URL = `postgresql://citizenrun:citizenrun@localhost:5432/${STANDIN_DATABASE}`;
const MODELS_VERSION_PATTERN = /^[0-9]{8}-[0-9a-f]{7}$/;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);

/** A bad argument; its message names the flag and never repeats a value. */
export class PerfArgsError extends Error {}

const NOTE_MAX = 200;
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--base-url',
  '--out',
  '--out-dir',
  '--prefix',
  '--budgets',
  '--note',
  '--email',
  '--people-file',
  '--feed-arm',
  '--models-version',
  '--search-model',
  '--search-model-version',
  '--database-url',
]);

function flagName(arg: string): string {
  return arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : 'an argument that is not a flag';
}

/** Parses the run's arguments; any broken rule throws PerfArgsError. */
export function parsePerfApiArgs(argv: readonly string[]): PerfApiArgs {
  let baseUrl: string | undefined;
  let out: string | undefined;
  let outDir: string | undefined;
  let prefix: string | undefined;
  let address = false;
  let visitor = false;
  let budgetList: string | undefined;
  let email: string | undefined;
  let funding = false;
  let records = false;
  let peopleFile: string | undefined;
  let feedArmText: string | undefined;
  let modelsVersion: string | undefined;
  let searchModelText: string | undefined;
  let searchModelVersion: string | undefined;
  let databaseUrl: string | undefined;
  let noModelSetup = false;
  let listDataModels = false;
  const notes: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--no-model-setup' || arg === '--list-data-models') {
      if (arg === '--no-model-setup' ? noModelSetup : listDataModels) {
        throw new PerfArgsError(`${arg} is given twice`);
      }
      if (arg === '--no-model-setup') noModelSetup = true;
      else listDataModels = true;
      continue;
    }
    if (arg === '--address') {
      if (address) {
        throw new PerfArgsError('--address is given twice');
      }
      address = true;
      continue;
    }
    if (arg === '--visitor') {
      if (visitor) {
        throw new PerfArgsError('--visitor is given twice');
      }
      visitor = true;
      continue;
    }
    if (arg === '--funding') {
      if (funding) {
        throw new PerfArgsError('--funding is given twice');
      }
      funding = true;
      continue;
    }
    if (arg === '--records') {
      if (records) {
        throw new PerfArgsError('--records is given twice');
      }
      records = true;
      continue;
    }
    if (!VALUE_FLAGS.has(arg)) {
      throw new PerfArgsError(`unknown argument: ${flagName(arg)}`);
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new PerfArgsError(`${arg} needs a value`);
    }
    i += 1;
    if (arg === '--out-dir') {
      if (outDir !== undefined) throw new PerfArgsError('--out-dir is given twice');
      if (value.trim() === '') throw new PerfArgsError('--out-dir needs a directory');
      outDir = value;
      continue;
    }
    if (arg === '--prefix') {
      if (prefix !== undefined) throw new PerfArgsError('--prefix is given twice');
      if (value.includes('/') || value.includes('\\') || value.includes('\0')) {
        throw new PerfArgsError('--prefix must be a filename prefix');
      }
      prefix = value;
      continue;
    }
    if (arg === '--note') {
      if (value.length > NOTE_MAX) {
        throw new PerfArgsError(`--note is longer than ${String(NOTE_MAX)} characters`);
      }
      notes.push(value);
      continue;
    }
    if (arg === '--email') {
      if (email !== undefined) {
        throw new PerfArgsError('--email is given twice');
      }
      if (!PERF_ACCOUNT_PATTERN.test(value)) {
        throw new PerfArgsError(
          '--email must be perf_01@example.test or one of load_01@example.test to load_50@example.test',
        );
      }
      email = value;
      continue;
    }
    if (arg === '--people-file') {
      if (peopleFile !== undefined) {
        throw new PerfArgsError('--people-file is given twice');
      }
      peopleFile = value;
      continue;
    }
    if (arg === '--feed-arm' || arg === '--models-version' || arg === '--database-url') {
      const before =
        arg === '--feed-arm'
          ? feedArmText
          : arg === '--models-version'
            ? modelsVersion
            : databaseUrl;
      if (before !== undefined) throw new PerfArgsError(`${arg} is given twice`);
      if (arg === '--feed-arm') feedArmText = value;
      else if (arg === '--models-version') modelsVersion = value;
      else databaseUrl = value;
      continue;
    }
    if (arg === '--search-model' || arg === '--search-model-version') {
      const before = arg === '--search-model' ? searchModelText : searchModelVersion;
      if (before !== undefined) throw new PerfArgsError(`${arg} is given twice`);
      if (arg === '--search-model') searchModelText = value;
      else searchModelVersion = value;
      continue;
    }
    const seen = arg === '--base-url' ? baseUrl : arg === '--out' ? out : budgetList;
    if (seen !== undefined) {
      throw new PerfArgsError(`${arg} is given twice`);
    }
    if (arg === '--base-url') {
      baseUrl = value;
    } else if (arg === '--out') {
      out = value;
    } else {
      budgetList = value;
    }
  }

  if (visitor) {
    const refused: ReadonlyArray<readonly [string, boolean]> = [
      ['--email', email !== undefined],
      ['--address', address],
      ['--funding', funding],
      ['--records', records],
      ['--feed-arm', feedArmText !== undefined],
      ['--search-model', searchModelText !== undefined],
    ];
    for (const [flag, given] of refused) {
      if (given) throw new PerfArgsError(`--visitor is not allowed with ${flag}`);
    }
  }
  if (listDataModels) {
    if (argv.length !== 1) {
      throw new PerfArgsError('--list-data-models takes no other option');
    }
    return {
      baseUrl: '',
      out: null,
      outDir: null,
      prefix: '',
      address: false,
      visitor: false,
      budgets: [],
      notes: [],
      email: PERF_EMAIL,
      funding: false,
      records: false,
      peopleFile: null,
      feedArm: null,
      modelsVersion: null,
      searchModel: null,
      searchModelVersion: null,
      modelSetup: true,
      databaseUrl: DEFAULT_STANDIN_DATABASE_URL,
      listDataModels: true,
    };
  }
  const conflicts: ReadonlyArray<readonly [string, boolean]> = [
    ['--funding', funding],
    ['--records', records],
    ['--address', address],
    ['--budgets', budgetList !== undefined],
  ];
  const searchModel = parseSearchModelOptions({
    searchModelText,
    searchModelVersion,
    conflicts: [['--feed-arm', feedArmText !== undefined], ...conflicts],
  });
  const feedArm = parseFeedArmOptions({ feedArmText, modelsVersion, conflicts });
  if (noModelSetup && feedArm !== 'model' && searchModel !== 'on') {
    throw new PerfArgsError(
      '--no-model-setup is allowed only with --feed-arm model or --search-model on',
    );
  }
  if (databaseUrl !== undefined && feedArm === null && searchModel === null) {
    throw new PerfArgsError('--database-url is allowed only with --feed-arm or --search-model');
  }
  if (outDir !== undefined && (out !== undefined || funding || records)) {
    throw new PerfArgsError('--out-dir cannot be combined with --out, --funding or --records');
  }
  if (prefix !== undefined && outDir === undefined) {
    throw new PerfArgsError('--prefix requires --out-dir');
  }
  if (records) {
    if (address) {
      throw new PerfArgsError('--records and --address are not allowed together');
    }
    if (funding) {
      throw new PerfArgsError('--records and --funding are not allowed together');
    }
    if (budgetList !== undefined) {
      throw new PerfArgsError('--budgets is not allowed with --records');
    }
    if (peopleFile === undefined) {
      throw new PerfArgsError('--records needs --people-file');
    }
    if (out === undefined) {
      throw new PerfArgsError('--records needs --out');
    }
  }

  if (baseUrl === undefined) {
    throw new PerfArgsError('--base-url is required');
  }
  let protocol: string;
  try {
    protocol = new URL(baseUrl).protocol;
  } catch {
    throw new PerfArgsError('--base-url is not a URL');
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new PerfArgsError('--base-url must be an http: or https: URL');
  }
  try {
    environmentOf(baseUrl);
  } catch {
    throw new PerfArgsError('--base-url must be localhost, 127.0.0.1 or an https: URL');
  }
  const standInDatabaseUrl = databaseUrl ?? DEFAULT_STANDIN_DATABASE_URL;
  if ((feedArm !== null || searchModel !== null) && !noModelSetup) {
    // The answers are checked in the stand-in's own rows, so only the stand-in's API is measured.
    if (baseUrl.replace(/\/+$/, '') !== STANDIN_BASE_URL) {
      const flag = feedArm === null ? '--search-model' : '--feed-arm';
      throw new PerfArgsError(
        `--base-url must be ${STANDIN_BASE_URL} with ${flag}, unless --no-model-setup is given`,
      );
    }
    assertStandInDatabase(standInDatabaseUrl);
  }

  if (funding && address) {
    throw new PerfArgsError('--funding and --address are not allowed together');
  }
  if (funding && budgetList !== undefined) {
    throw new PerfArgsError('--budgets is not allowed with --funding');
  }
  if (funding && peopleFile === undefined) {
    throw new PerfArgsError('--funding needs --people-file');
  }
  if (!funding && !records && peopleFile !== undefined) {
    throw new PerfArgsError('--people-file is allowed only with --funding or --records');
  }
  if (address && budgetList !== undefined) {
    throw new PerfArgsError('--budgets is not allowed with --address');
  }
  const oneBudget = address || funding || records || feedArm !== null || searchModel !== null;
  if (out !== undefined && !oneBudget) {
    throw new PerfArgsError('--out is allowed only with --address; give --out-dir instead');
  }
  let budgets: readonly ApiBudgetId[];
  if (funding || records) {
    budgets = ['PC12C-39'];
  } else if (address) {
    budgets = ['BUD-api-address-lookup'];
  } else if (feedArm !== null) {
    budgets = ['BUD-api-feed'];
  } else if (searchModel !== null) {
    budgets = ['BUD-api-explore'];
  } else {
    const all = visitor ? VISITOR_BUDGETS : COORDINATE_BUDGETS;
    const ids = budgetList?.split(',') ?? all;
    budgets = all.filter((id) => ids.includes(id));
    if (budgets.length !== ids.length) {
      throw new PerfArgsError(`--budgets takes distinct ids of ${all.join(', ')}`);
    }
  }

  if (out === undefined && outDir === undefined) {
    throw new PerfArgsError('one of --out and --out-dir is required');
  }
  if (out !== undefined && !out.endsWith('.json')) {
    throw new PerfArgsError('--out must end in .json');
  }

  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    out: out ?? null,
    outDir: outDir ?? null,
    prefix: prefix ?? '',
    address,
    visitor,
    budgets,
    notes,
    email: email ?? PERF_EMAIL,
    funding,
    records,
    peopleFile: peopleFile ?? null,
    feedArm,
    modelsVersion: modelsVersion ?? null,
    searchModel,
    searchModelVersion: searchModelVersion ?? null,
    modelSetup: !noModelSetup,
    databaseUrl: standInDatabaseUrl,
    listDataModels: false,
  };
}

/** The feed-arm options' own rules; the arm, or null when the run is not a feed-arm run. */
function parseFeedArmOptions(options: {
  feedArmText: string | undefined;
  modelsVersion: string | undefined;
  conflicts: ReadonlyArray<readonly [string, boolean]>;
}): FeedArm | null {
  const { feedArmText, modelsVersion } = options;
  let feedArm: FeedArm | null = null;
  if (feedArmText !== undefined) {
    if (feedArmText !== 'rules' && feedArmText !== 'model') {
      throw new PerfArgsError('--feed-arm must be rules or model');
    }
    feedArm = feedArmText;
    for (const [flag, given] of options.conflicts) {
      if (given) throw new PerfArgsError(`--feed-arm is not allowed with ${flag}`);
    }
  }
  if (feedArm === 'model' && modelsVersion === undefined) {
    throw new PerfArgsError('--models-version is required with --feed-arm model');
  }
  if (modelsVersion !== undefined) {
    if (feedArm !== 'model') {
      throw new PerfArgsError('--models-version is allowed only with --feed-arm model');
    }
    if (!MODELS_VERSION_PATTERN.test(modelsVersion)) {
      throw new PerfArgsError(
        '--models-version must be a date and a short commit, YYYYMMDD-abcdef0',
      );
    }
  }
  return feedArm;
}

/** The search-model options' own rules; the setting, or null when the run is not one. */
function parseSearchModelOptions(options: {
  searchModelText: string | undefined;
  searchModelVersion: string | undefined;
  conflicts: ReadonlyArray<readonly [string, boolean]>;
}): SearchModelSetting | null {
  const { searchModelText, searchModelVersion } = options;
  let setting: SearchModelSetting | null = null;
  if (searchModelText !== undefined) {
    if (searchModelText !== 'on' && searchModelText !== 'off') {
      throw new PerfArgsError('--search-model must be on or off');
    }
    setting = searchModelText;
    for (const [flag, given] of options.conflicts) {
      if (given) throw new PerfArgsError(`--search-model is not allowed with ${flag}`);
    }
  }
  if (setting === 'on' && searchModelVersion === undefined) {
    throw new PerfArgsError('--search-model-version is required with --search-model on');
  }
  if (searchModelVersion !== undefined) {
    if (setting !== 'on') {
      throw new PerfArgsError('--search-model-version is allowed only with --search-model on');
    }
    if (!MODELS_VERSION_PATTERN.test(searchModelVersion)) {
      throw new PerfArgsError(
        '--search-model-version must be a date and a short commit, YYYYMMDD-abcdef0',
      );
    }
  }
  return setting;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The people file's ids: non-blank lines, each a uuid, at most the first FUNDING_PEOPLE_MAX in file order. */
export function readPeopleFile(text: string): string[] {
  const ids: string[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line === '') {
      continue;
    }
    if (!UUID.test(line)) {
      throw new PerfArgsError(`--people-file line ${String(index + 1)} is not a uuid`);
    }
    ids.push(line);
  }
  if (ids.length === 0) {
    throw new PerfArgsError('--people-file holds no person id');
  }
  return ids.slice(0, FUNDING_PEOPLE_MAX);
}

/** Every id twice, in two passes over the list, each request FUNDING_REQUEST_SPACING_MS after the previous one. */
export function fundingSchedule(
  personIds: readonly string[],
): Array<{ atMs: number; personId: string }> {
  const out: Array<{ atMs: number; personId: string }> = [];
  for (let pass = 0; pass < FUNDING_PASSES; pass += 1) {
    for (const personId of personIds) {
      out.push({ atMs: out.length * FUNDING_REQUEST_SPACING_MS, personId });
    }
  }
  return out;
}

/** The client header of a records run: the web app's, as a logged-out browser sends it. */
export const RECORDS_CLIENT = 'web';

/** One scheduled request of a people run, with the headers it sends (never a cookie or a token). */
export type PerfRequest = {
  atMs: number;
  method: 'GET';
  path: string;
  headers: Readonly<Record<string, string>>;
};

/**
 * E-REC-01 for each id (at most the first FUNDING_PEOPLE_MAX, in file order), twice in two passes
 * as the funding run does, logged out with `X-OS-Client: web`, FUNDING_REQUEST_SPACING_MS apart
 * over the whole run (record.read allows 240 a minute per address, 12c section 1.6).
 */
export function recordsSchedule(ids: readonly string[]): PerfRequest[] {
  return fundingSchedule(ids.slice(0, FUNDING_PEOPLE_MAX)).map(({ atMs, personId }) => ({
    atMs,
    method: 'GET',
    path: `/v1/people/${encodeURIComponent(personId)}/record`,
    headers: { 'X-OS-Client': RECORDS_CLIENT },
  }));
}

/** A prefixed file in the output directory, or the supplied path of a one-budget run. */
export function recordPathFor(args: PerfApiArgs, budget: ApiBudgetId): string {
  if (args.outDir !== null) {
    return join(args.outDir, `${args.prefix}${budget}${args.visitor ? '-visitor' : ''}.json`);
  }
  if (args.out === null) throw new PerfArgsError('one of --out and --out-dir is required');
  return args.out;
}

/**
 * The account's own client address on the local stand-in (D-708): 192.0.2.101 for perf_01 and
 * 192.0.2.NN for load_NN, of the documentation range of RFC 5737, so no two accounts share the
 * sign-up and code-send limits of an address.
 */
export function clientAddressFor(email: string): string {
  if (!PERF_ACCOUNT_PATTERN.test(email)) {
    throw new PerfArgsError('--email is not a measurement account');
  }
  const load = /^load_([0-9]{2})@/.exec(email)?.[1];
  return `192.0.2.${String(load === undefined ? 101 : Number(load))}`;
}

/** A visitor run's client address on the local stand-in, no account's. */
const VISITOR_CLIENT_ADDRESS = '192.0.2.201';

/** The address a run's requests name: the account's own or the visitor's locally, none on a deployed host. */
function clientAddressOf(args: PerfApiArgs): string | null {
  if (environmentOf(args.baseUrl) !== 'local') {
    return null;
  }
  return args.visitor ? VISITOR_CLIENT_ADDRESS : clientAddressFor(args.email);
}

/** The `app` entry of a Server-Timing header, in milliseconds; throws when absent. */
export function serverTimingMs(header: string | null): number {
  if (header === null) {
    throw new Error('no Server-Timing header');
  }
  for (const entry of header.split(',')) {
    const [name, ...params] = entry.split(';').map((part) => part.trim());
    if (name !== 'app') {
      continue;
    }
    for (const param of params) {
      const match = /^dur=([0-9]+(?:\.[0-9]+)?)$/.exec(param);
      if (match?.[1] !== undefined) {
        const value = Number(match[1]);
        if (Number.isFinite(value) && value >= 0) {
          return value;
        }
      }
    }
    throw new Error('the Server-Timing app entry has no duration');
  }
  throw new Error('the Server-Timing header has no app entry');
}

/** The ceil(0.95 n)-th smallest sample (1-based); throws on an empty list. */
export function nearestRankP95(samplesMs: readonly number[]): number {
  if (samplesMs.length === 0) {
    throw new Error('no samples');
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const value = sorted[Math.ceil(0.95 * sorted.length) - 1];
  if (value === undefined) {
    throw new Error('no samples');
  }
  return value;
}

/** A record's environment label, from the base URL (a record is always labelled). */
export function environmentOf(baseUrl: string): 'local' | 'staging' {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new PerfArgsError('--base-url is not a URL');
  }
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
    return 'local';
  }
  if (url.protocol === 'https:') {
    return 'staging';
  }
  throw new PerfArgsError('--base-url must be localhost, 127.0.0.1 or an https: URL');
}

export type DeviceInfo = {
  kind: 'host' | 'railway';
  model: string | null;
  cpu: string | null;
  memoryGb: number | null;
};

export type RunMeta = {
  date: string;
  gitSha: string;
  environment: 'local' | 'staging';
  device: DeviceInfo;
  notes: readonly string[];
  /** The route a PC12C-39 run measured, when it is E-REC-01 (the records run). */
  route?: 'E-REC-01';
  /** Set when the run signed in no account (D-1088). */
  viewer?: 'visitor';
};

export type PartStat = { sampleSize: number; samples: number[]; p95Ms: number };

export type PerfRecord = {
  budget: ApiBudgetId;
  date: string;
  gitSha: string;
  environment: 'local' | 'staging';
  device: DeviceInfo;
  method: string;
  route?: 'E-REC-01';
  viewer?: 'visitor';
  sampleSize: number;
  samples: number[];
  statistic: { kind: 'nearest-rank p95'; valueMs: number };
  target: { lt: number; unit: 'ms' };
  pass: boolean;
  parts: Readonly<Record<string, PartStat>> | null;
  notes: readonly string[];
};

export const TARGET_MS: Readonly<Record<ApiBudgetId, number>> = {
  'BUD-api-feed': 300,
  'BUD-api-office': 150,
  'BUD-api-explore': 250,
  'BUD-api-lookup': 100,
  'BUD-api-address-lookup': 2_000,
  'PC12C-39': FUNDING_P95_TARGET_MS,
};

const METHOD: Readonly<Record<ApiBudgetId, string>> = {
  'BUD-api-feed':
    'GET /v1/feed?refresh=1 at the first 10 points of points.ts, 6 builds each 31 s apart, server time from Server-Timing',
  'BUD-api-office':
    'GET /v1/offices/:idOrSlug for the 100 offices of the first two pages of GET /v1/offices?scope=nation&sort=opportunity&limit=50, each requested twice; server time from Server-Timing',
  'BUD-api-explore':
    'GET /v1/offices for each of the 10 combinations of the sorts opportunity, impact, ease, pay and deadline with the scopes state and nation, 20 times each (state scope cycling through the ten measurement states), and GET /v1/search for the first 40 fixture questions five times, with the account holding five issues, two starred; server time from Server-Timing; the statistic is the larger of the two parts',
  'BUD-api-lookup':
    'PUT /v1/me/location with coordinates at the 20 measurement points, each checked through GET /v1/offices?scope=mine; server time from Server-Timing',
  'BUD-api-address-lookup':
    'PUT /v1/me/location with the street addresses of the ten capitols, each checked through GET /v1/offices?scope=mine; server time from Server-Timing',
  'PC12C-39':
    'GET /v1/people/:id/money with no cookie for up to 100 people of the people file, each requested twice in two passes, 400 ms apart; server time from Server-Timing',
};

const RECORDS_METHOD =
  'E-REC-01: GET /v1/people/:id/record with no cookie and X-OS-Client: web for up to 100 people of the people file, each requested twice in two passes, 400 ms apart; server time from Server-Timing';

/** The method of a visitor's record: the account's own requests, with no account. */
function visitorMethod(budget: ApiBudgetId): string {
  return METHOD[budget]
    .replace('the first two pages of', 'the first pages of')
    .replace(', with the account holding five issues, two starred', ', with no account')
    .replace(', each requested twice;', ', each requested twice with no account;');
}

/** A budget's record; the explore record's value is the larger of its search and list p95. */
export function buildRecord(
  budget: ApiBudgetId,
  samplesMs: readonly number[],
  meta: RunMeta,
  parts?: Readonly<Record<string, PartStat>>,
): PerfRecord {
  let valueMs: number;
  if (budget === 'BUD-api-explore') {
    const search = parts?.search;
    const list = parts?.list;
    if (search === undefined || list === undefined) {
      throw new Error('the explore record needs its search and list parts');
    }
    valueMs = Math.max(search.p95Ms, list.p95Ms);
  } else {
    valueMs = nearestRankP95(samplesMs);
  }
  const target = TARGET_MS[budget];
  return {
    budget,
    date: meta.date,
    gitSha: meta.gitSha,
    environment: meta.environment,
    device: meta.device,
    method:
      meta.route === 'E-REC-01'
        ? RECORDS_METHOD
        : meta.viewer === 'visitor'
          ? visitorMethod(budget)
          : METHOD[budget],
    ...(meta.route === undefined ? {} : { route: meta.route }),
    ...(meta.viewer === undefined ? {} : { viewer: meta.viewer }),
    sampleSize: samplesMs.length,
    samples: [...samplesMs],
    statistic: { kind: 'nearest-rank p95', valueMs },
    target: { lt: target, unit: 'ms' },
    pass: valueMs < target,
    parts: parts ?? null,
    notes: [...meta.notes],
  };
}

/**
 * True when there is at least one ordinary office and every one's state is `expected`. A special
 * district, such as an electric cooperative, can serve a county of the neighbouring state, so its
 * offices don't count.
 */
export function mineStateCheck(
  items: readonly { state: string; level: string }[],
  expected: string,
): boolean {
  const ordinary = items.filter((item) => item.level !== 'special');
  return ordinary.length > 0 && ordinary.every((item) => item.state === expected);
}

export const PERF_CLIENT = 'ios/1.4.0';
/** TC-32's measurement account, the default of `--email`. */
export const PERF_EMAIL = 'perf_01@example.test';

/** The first 40 queries of the search fixture, in order. */
export const PERF_SEARCH_QUESTIONS: readonly string[] = [
  'Who sets my electric rates?',
  'Who decides my electric rates?',
  'who controls how much electricity costs',
  'why is my light bill so expensive',
  'electrc rates',
  'who sets my electirc rates',
  'who decides my power bill',
  'who approves a data center',
  'who pays for grid upgrades for data centers',
  'who decides what gets built in my neighborhood',
  'who can stop rent increases',
  'who handles evictions',
  'who decides whether to prosecute',
  'who can fire the police chief',
  'who controls the cops',
  'who runs the county jail',
  'who sets bail',
  'who gives tax breaks to corporations',
  'who approves tax breaks that cut school funding',
  'who decides my property value',
  'how do I appeal my property assessment',
  'who sets the property tax rate',
  'who can raise the minimum wage in my city',
  'who enforces wage theft laws',
  'who negotiates pay for city workers',
  'who runs the public hospital',
  'who approves health insurance rate hikes',
  'who can pass medicare for all in my state',
  'who votes on military aid',
  'who hires the school superintendent',
  'who sets statewide school standards',
  'who decides water rates for big users',
  'who sets bus fares',
  'who funds bike lanes',
  'who runs elections in my county',
  'who enforces campaign finance law in my state',
  'who sets campaign contribution limits in my city',
  "who chooses the party's candidates",
  'who picks poll workers',
  "who invests the state's money",
];

/** BUD-api-explore's sorts. */
export const LIST_SORTS = ['opportunity', 'impact', 'ease', 'pay', 'deadline'] as const;
/** BUD-api-explore's scopes. */
export const LIST_SCOPES = ['state', 'nation'] as const;

/**
 * The pause from the start of one request of a kind to the start of the next, inside each policy
 * per UTC minute: me.location 10, search 60, explore_list 120 and civic_read 600.
 */
export const SPACING_MS = {
  location: 6_500,
  search: 1_050,
  list: 550,
  office: 110,
  // One replica allows an address with no account 120 a minute, half of civic_read's limit.
  visitorOffice: 520,
} as const;

type PaceKind = keyof typeof SPACING_MS;

export type PerfDeps = {
  /** Reads the people file of a funding run; the file system when absent. */
  readText?: (path: string) => Promise<string>;
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  nowMs: () => number;
  /** The wall clock, which the search holdout is drawn by; the system's when absent. */
  now?: () => Date;
  env: Readonly<Record<string, string | undefined>>;
  writeFile: (path: string, text: string) => Promise<void>;
  print: (line: string) => void;
  /** Prints an argument error on standard error; `print` when absent. */
  printError?: (line: string) => void;
  gitSha: () => string;
  device: (environment: 'local' | 'staging') => DeviceInfo;
  /** The database, store and queue of a feed-arm or search-model run or of --list-data-models. */
  feedArm?: FeedArmPorts;
};

const EXIT_PASS = 0;
const EXIT_MISS = 1;
const EXIT_ARGS = 2;
const EXIT_SIGN_IN = 3;
const EXIT_MEASURE = 4;

const ISSUES_PICKED = 5;
const ISSUES_STARRED = 2;
const LOOKUP_ROUNDS = 20;
const FEED_POINTS = 10;
const BUILDS_PER_POINT = 6;
const FIRST_BUILD_DELAY_MS = 1_000;
// BUD-api-feed: one build per 30 seconds (snapshotMinIntervalSeconds) plus one second
const FEED_BUILD_INTERVAL_MS = 31_000;
const OFFICE_PAGE = 50;
const OFFICE_SLUGS = 100;
const OFFICE_PASSES = 2;
const SEARCH_PASSES = 5;
const MINE_LIMIT = 50;

export type ScheduledCall = { atMs: number; kind: 'location' | 'feed'; pointIndex: number };

/** Offsets from the first location update, including the gap between build groups. */
export function locationSchedule(pointCount: number): ScheduledCall[] {
  if (!Number.isInteger(pointCount) || pointCount < 0 || pointCount > LOOKUP_ROUNDS) {
    throw new RangeError('invalid location count');
  }
  const calls: ScheduledCall[] = [];
  let atMs = 0;
  for (let pointIndex = 0; pointIndex < pointCount; pointIndex += 1) {
    calls.push({ atMs, kind: 'location', pointIndex });
    if (pointIndex >= FEED_POINTS) {
      atMs += SPACING_MS.location;
      continue;
    }
    for (let build = 0; build < BUILDS_PER_POINT; build += 1) {
      calls.push({ atMs: atMs + FIRST_BUILD_DELAY_MS, kind: 'feed', pointIndex });
      atMs += FEED_BUILD_INTERVAL_MS;
    }
  }
  return calls;
}

const RATE_LIMIT_HINT =
  'check SPACING_MS, or wait for the next UTC day for location calls (20 a day)';

/** A measurement that stopped; its message holds no value of a request. */
class MeasureError extends Error {}

type Answer = { status: number; body: unknown; timing: string | null };

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function errorCodeOf(body: unknown): string {
  const code = field(field(body, 'error'), 'code');
  return typeof code === 'string' ? code : 'no_error_code';
}

function itemsOf(body: unknown): unknown[] {
  const items = field(body, 'items');
  if (!Array.isArray(items)) {
    throw new MeasureError('a list answered without items');
  }
  return items;
}

function stringField(value: unknown, key: string): string {
  const text = field(value, key);
  if (typeof text !== 'string') {
    throw new MeasureError(`an answer lacks the string field ${key}`);
  }
  return text;
}

function wallClock(deps: PerfDeps): Date {
  return deps.now?.() ?? new Date();
}

/** The API client of one run: one request at a time, paced per kind, never an Origin or a cookie. */
class Client {
  private token: string | null = null;
  private readonly lastStart = new Map<PaceKind, number>();
  /** The wall-clock time the last request was sent. */
  sentAt: Date | null = null;

  private readonly baseUrl: string;
  private readonly deps: PerfDeps;
  private readonly clientAddress: string | null;

  /** `clientAddress` is sent as x-real-ip on every request; null sends none. */
  constructor(baseUrl: string, deps: PerfDeps, clientAddress: string | null) {
    this.baseUrl = baseUrl;
    this.deps = deps;
    this.clientAddress = clientAddress;
  }

  signedIn(token: string): void {
    this.token = token;
  }

  private async pace(kind: PaceKind): Promise<void> {
    const last = this.lastStart.get(kind);
    if (last !== undefined) {
      // A timer may wake a little early, so wait again until the whole spacing has passed.
      for (let left = last + SPACING_MS[kind] - this.deps.nowMs(); left > 0;) {
        await this.deps.sleep(left);
        left = last + SPACING_MS[kind] - this.deps.nowMs();
      }
    }
    this.lastStart.set(kind, this.deps.nowMs());
  }

  /** Sends one request; `route` is the route pattern, the only part of a request ever printed. */
  async send(
    method: 'GET' | 'POST' | 'PUT',
    route: string,
    path: string,
    options: { body?: unknown; pace?: PaceKind; headers?: Readonly<Record<string, string>> } = {},
  ): Promise<Answer> {
    if (options.pace !== undefined) {
      await this.pace(options.pace);
    }
    const headers: Record<string, string> = { 'X-OS-Client': PERF_CLIENT, ...options.headers };
    if (this.clientAddress !== null) {
      headers['x-real-ip'] = this.clientAddress;
    }
    if (this.token !== null) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    this.sentAt = wallClock(this.deps);
    let response: Response;
    try {
      response = await this.deps.fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        redirect: 'manual',
      });
    } catch {
      throw new MeasureError(`${method} ${route} failed: no answer`);
    }
    const text = await response.text();
    let body: unknown = null;
    if (text !== '') {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return { status: response.status, body, timing: response.headers.get('Server-Timing') };
  }

  /** Sends one request that must answer `expected`; otherwise the run stops (exit 4). */
  async expect(
    expected: number,
    method: 'GET' | 'POST' | 'PUT',
    route: string,
    path: string,
    options: { body?: unknown; pace?: PaceKind } = {},
  ): Promise<Answer> {
    const answer = await this.send(method, route, path, options);
    if (answer.status !== expected) {
      const line = `${method} ${route} answered ${String(answer.status)} ${errorCodeOf(answer.body)}`;
      throw new MeasureError(answer.status === 429 ? `${line}; ${RATE_LIMIT_HINT}` : line);
    }
    return answer;
  }
}

function sampleOf(answer: Answer, method: string, route: string): number {
  try {
    return serverTimingMs(answer.timing);
  } catch {
    throw new MeasureError(`${method} ${route} answered without a Server-Timing app duration`);
  }
}

function partOf(samples: number[]): PartStat {
  return { sampleSize: samples.length, samples, p95Ms: nearestRankP95(samples) };
}

/** The shared sign-in's view of the client: the auth routes are fixed paths, so the path is the route. */
function apiCallOf(client: Client): ApiCall {
  return async (method, path, body) => {
    const answer = await client.send(method, path, path, body === undefined ? {} : { body });
    return { status: answer.status, body: answer.body };
  };
}

/** Sets the account's issues to the first five of the reference list, the first two starred (E-ME-09). */
async function setIssues(client: Client): Promise<void> {
  const answer = await client.expect(200, 'GET', '/v1/issues', '/v1/issues');
  const issues = itemsOf(answer.body)
    .map((item) => ({ id: stringField(item, 'id'), sort: Number(field(item, 'sort')) }))
    .sort((a, b) => a.sort - b.sort)
    .slice(0, ISSUES_PICKED);
  if (issues.length < ISSUES_PICKED) {
    throw new MeasureError('GET /v1/issues answered fewer than five issues');
  }
  await client.expect(200, 'PUT', '/v1/me/issues', '/v1/me/issues', {
    body: {
      issues: issues.map((issue, i) => ({ issueId: issue.id, starred: i < ISSUES_STARRED })),
    },
  });
}

/** The location update, its sample, and the check that the viewer's offices lie in `state`. */
async function locate(
  client: Client,
  body: Record<string, unknown>,
  index: number,
  state: string,
): Promise<number> {
  const answer = await client.expect(200, 'PUT', '/v1/me/location', '/v1/me/location', {
    body,
    pace: 'location',
  });
  if (field(answer.body, 'outcome') !== 'matched') {
    throw new MeasureError(`point ${String(index)} did not resolve to ${state}`);
  }
  const sample = sampleOf(answer, 'PUT', '/v1/me/location');
  const mine = await client.expect(
    200,
    'GET',
    '/v1/offices',
    `/v1/offices?scope=mine&limit=${String(MINE_LIMIT)}`,
    { pace: 'list' },
  );
  const items = itemsOf(mine.body).map((item) => ({
    state: stringField(item, 'state'),
    level: stringField(item, 'level'),
  }));
  if (!mineStateCheck(items, state)) {
    throw new MeasureError(`point ${String(index)} did not resolve to ${state}`);
  }
  return sample;
}

/** Where a run stands in its schedule, and the snapshots it has built. */
type FeedPace = {
  /** When the last call started, and its offset in the schedule. */
  start: number;
  offset: number;
  /** When the last build's answer arrived; null before the first. */
  builtAt: number | null;
  readonly snapshotIds: Set<string>;
};

function startPace(deps: PerfDeps): FeedPace {
  return { start: deps.nowMs(), offset: 0, builtAt: null, snapshotIds: new Set() };
}

/**
 * Waits until the call is due. A slow response shifts later calls forward: a run never catches up.
 * The API reuses a snapshot by its own clock, so a build waits the whole interval from the last
 * build's answer: that snapshot was made before it, however late its request arrived.
 */
async function waitForCall(deps: PerfDeps, pace: FeedPace, call: ScheduledCall): Promise<void> {
  const due = pace.start + call.atMs - pace.offset;
  await sleepUntil(
    deps,
    call.kind === 'feed' && pace.builtAt !== null
      ? Math.max(due, pace.builtAt + FEED_BUILD_INTERVAL_MS)
      : due,
  );
  pace.start = deps.nowMs();
  pace.offset = call.atMs;
}

/** One feed build with a snapshot the run has not seen; a MeasureError otherwise. */
async function buildFeed(
  client: Client,
  deps: PerfDeps,
  pace: FeedPace,
): Promise<{ answer: Awaited<ReturnType<Client['send']>>; snapshotId: string }> {
  const answer = await client.send('GET', '/v1/feed', '/v1/feed?refresh=1');
  pace.builtAt = deps.nowMs();
  if (answer.status !== 200) {
    throw new MeasureError(
      `GET /v1/feed answered ${String(answer.status)} ${errorCodeOf(answer.body)}`,
    );
  }
  const snapshotId = field(answer.body, 'snapshotId');
  if (
    typeof snapshotId !== 'string' ||
    snapshotId.trim() === '' ||
    pace.snapshotIds.has(snapshotId)
  ) {
    throw new MeasureError('feed build skipped: the snapshot did not change');
  }
  pace.snapshotIds.add(snapshotId);
  return { answer, snapshotId };
}

async function measureCoordinates(
  client: Client,
  deps: PerfDeps,
  budgets: readonly ApiBudgetId[],
  save: (budget: ApiBudgetId, samples: number[]) => Promise<void>,
): Promise<void> {
  const lookup = budgets.includes('BUD-api-lookup');
  const feed = budgets.includes('BUD-api-feed');
  if (lookup) deps.print('perf:api: measuring BUD-api-lookup');
  if (feed) deps.print('perf:api: measuring BUD-api-feed');
  const locations: number[] = [];
  const builds: number[] = [];
  const pace = startPace(deps);
  for (const call of locationSchedule(lookup ? LOOKUP_ROUNDS : FEED_POINTS)) {
    if (feed) {
      await waitForCall(deps, pace, call);
    } else if (call.kind === 'feed') {
      continue;
    }
    if (call.kind === 'location') {
      const point = PERF_POINTS[call.pointIndex];
      if (!point) throw new MeasureError('missing measurement point');
      const body = { lat: point.lat, lng: point.lng, precision: 'exact' };
      locations.push(await locate(client, body, point.index, point.state));
      continue;
    }
    const { answer } = await buildFeed(client, deps, pace);
    builds.push(sampleOf(answer, 'GET', '/v1/feed'));
    if (builds.length === FEED_POINTS * BUILDS_PER_POINT) {
      await save('BUD-api-feed', builds);
    }
  }
  if (lookup) await save('BUD-api-lookup', locations);
}

async function measureAddress(client: Client): Promise<{ samples: number[] }> {
  const samples: number[] = [];
  for (const [index, capitol] of CAPITOLS.entries()) {
    samples.push(await locate(client, { address: capitol.address }, index, capitol.state));
  }
  return { samples };
}

async function measureOffice(client: Client, pace: PaceKind): Promise<{ samples: number[] }> {
  const slugs: string[] = [];
  let cursor: string | null = null;
  // A visitor's pages are shorter than the limit asked for.
  while (slugs.length < OFFICE_SLUGS) {
    const query: string =
      `scope=nation&sort=opportunity&limit=${String(OFFICE_PAGE)}` +
      (cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`);
    const answer = await client.expect(200, 'GET', '/v1/offices', `/v1/offices?${query}`, {
      pace: 'list',
    });
    slugs.push(...itemsOf(answer.body).map((item) => stringField(item, 'slug')));
    const next = field(answer.body, 'nextCursor');
    cursor = typeof next === 'string' ? next : null;
    if (cursor === null) {
      break;
    }
  }
  if (slugs.length < OFFICE_SLUGS) {
    throw new MeasureError(
      `the first pages of GET /v1/offices held ${String(slugs.length)} offices, fewer than ${String(OFFICE_SLUGS)}`,
    );
  }
  const chosen = slugs.slice(0, OFFICE_SLUGS);
  const samples: number[] = [];
  for (let pass = 0; pass < OFFICE_PASSES; pass += 1) {
    for (const slug of chosen) {
      const answer = await client.expect(
        200,
        'GET',
        '/v1/offices/:idOrSlug',
        `/v1/offices/${encodeURIComponent(slug)}`,
        { pace },
      );
      samples.push(sampleOf(answer, 'GET', '/v1/offices/:idOrSlug'));
    }
  }
  return { samples };
}

const LIST_ROUNDS = 20;

/** What a search-model run checks around and at each search of the explore measurement. */
type SearchWatch = {
  begin: () => Promise<void>;
  answered: (question: string, sentAt: Date, body: unknown) => void;
  end: () => Promise<void>;
};

async function measureExplore(
  client: Client,
  watch: SearchWatch | null = null,
): Promise<{ samples: number[]; parts: Record<string, PartStat> }> {
  const byCombination = new Map<string, number[]>();
  for (const sort of LIST_SORTS) {
    for (const scope of LIST_SCOPES) {
      byCombination.set(`list:${sort}/${scope}`, []);
    }
  }
  const listSamples: number[] = [];
  for (let round = 0; round < LIST_ROUNDS; round += 1) {
    const state = PERF_STATES[round % PERF_STATES.length] ?? '';
    for (const sort of LIST_SORTS) {
      for (const scope of LIST_SCOPES) {
        const query = `scope=${scope}&sort=${sort}` + (scope === 'state' ? `&state=${state}` : '');
        const answer = await client.expect(200, 'GET', '/v1/offices', `/v1/offices?${query}`, {
          pace: 'list',
        });
        const sample = sampleOf(answer, 'GET', '/v1/offices');
        listSamples.push(sample);
        byCombination.get(`list:${sort}/${scope}`)?.push(sample);
      }
    }
  }
  await watch?.begin();
  const searchSamples: number[] = [];
  for (let pass = 0; pass < SEARCH_PASSES; pass += 1) {
    for (const question of PERF_SEARCH_QUESTIONS) {
      const answer = await client.expect(
        200,
        'GET',
        '/v1/search',
        `/v1/search?q=${encodeURIComponent(question)}`,
        { pace: 'search' },
      );
      searchSamples.push(sampleOf(answer, 'GET', '/v1/search'));
      if (watch !== null && client.sentAt !== null) {
        watch.answered(question, client.sentAt, answer.body);
      }
    }
  }
  await watch?.end();
  const parts: Record<string, PartStat> = {
    search: partOf(searchSamples),
    list: partOf(listSamples),
  };
  for (const [key, samples] of byCombination) {
    parts[key] = partOf(samples);
  }
  return { samples: [...searchSamples, ...listSamples], parts };
}

/** A people answer that is not 200: the run stops with exit 1, naming the request's index only. */
class PeopleAnswerError extends Error {}

/** Sleeps until `deps.nowMs()` reaches `at`; a timer may wake a little early, so it waits again. */
async function sleepUntil(deps: PerfDeps, at: number): Promise<void> {
  for (let left = at - deps.nowMs(); left > 0; left = at - deps.nowMs()) {
    await deps.sleep(left);
  }
}

/** What a people run reads: E-FND-01 (`--funding`) or E-REC-01 (`--records`). */
type PeopleRun = {
  route: string;
  schedule: (personIds: readonly string[]) => PerfRequest[];
  /** How a stopped request is named: never by its id. */
  requestLabel: (index: number) => string;
  meta: Pick<RunMeta, 'route'>;
};

const FUNDING_RUN: PeopleRun = {
  route: '/v1/people/:id/money',
  schedule: (personIds) =>
    fundingSchedule(personIds).map(({ atMs, personId }) => ({
      atMs,
      method: 'GET',
      path: `/v1/people/${encodeURIComponent(personId)}/money`,
      headers: {},
    })),
  requestLabel: (index) => `request ${String(index + 1)}`,
  meta: {},
};

const RECORDS_RUN: PeopleRun = {
  route: '/v1/people/:id/record',
  schedule: recordsSchedule,
  requestLabel: (index) => `request index ${String(index)}`,
  meta: { route: 'E-REC-01' },
};

/** Each scheduled request, logged out, never sooner than the schedule's spacing after the previous request. */
async function measurePeople(
  client: Client,
  deps: PerfDeps,
  run: PeopleRun,
  personIds: readonly string[],
): Promise<number[]> {
  const samples: number[] = [];
  const start = deps.nowMs();
  let last: number | null = null;
  for (const [index, request] of run.schedule(personIds).entries()) {
    await sleepUntil(
      deps,
      Math.max(start + request.atMs, last === null ? start : last + FUNDING_REQUEST_SPACING_MS),
    );
    last = deps.nowMs();
    const answer = await client.send(request.method, run.route, request.path, {
      headers: request.headers,
    });
    if (answer.status !== 200) {
      throw new PeopleAnswerError(
        `GET ${run.route} ${run.requestLabel(index)} answered ${String(answer.status)} ${errorCodeOf(answer.body)}`,
      );
    }
    samples.push(sampleOf(answer, 'GET', run.route));
  }
  return samples;
}

/** A people run (PC12C-39, funding or records): no sign-in; 0 pass, 1 a miss or an answer that is not 200, 2 a bad people file, 4 a measurement failed. */
async function runPeople(args: PerfApiArgs, deps: PerfDeps, run: PeopleRun): Promise<number> {
  let personIds: string[];
  try {
    const read = deps.readText ?? ((path: string) => readFile(path, 'utf8'));
    let text: string;
    try {
      text = await read(args.peopleFile ?? '');
    } catch {
      throw new PerfArgsError('--people-file cannot be read');
    }
    personIds = readPeopleFile(text);
  } catch (error) {
    if (error instanceof PerfArgsError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_ARGS;
    }
    throw error;
  }
  const environment = environmentOf(args.baseUrl);
  const meta: RunMeta = {
    date: new Date().toISOString(),
    gitSha: deps.gitSha(),
    environment,
    device: deps.device(environment),
    notes: args.notes,
    ...run.meta,
  };
  const client = new Client(args.baseUrl, deps, null);
  const budget: ApiBudgetId = 'PC12C-39';
  deps.print(`perf:api: measuring ${budget} over ${String(personIds.length)} people`);
  let samples: number[];
  try {
    samples = await measurePeople(client, deps, run, personIds);
  } catch (error) {
    if (error instanceof PeopleAnswerError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_MISS;
    }
    if (error instanceof MeasureError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_MEASURE;
    }
    throw error;
  }
  const record = buildRecord(budget, samples, meta);
  await deps.writeFile(recordPathFor(args, budget), `${JSON.stringify(record, null, 2)}\n`);
  deps.print(
    `${budget} p95 ${String(record.statistic.valueMs)} ms (target under ${String(record.target.lt)} ms): ${record.pass ? 'pass' : 'miss'}`,
  );
  return record.pass ? EXIT_PASS : EXIT_MISS;
}

// ---- Feed-arm runs (BUD-api-feed on one arm, L-feed-arm) ----

export type PerfStopReason = 'holdout_account' | 'personalize_off' | 'utc_day_end';

/** A run that could not measure what it was asked to; it stops having changed nothing. */
export class PerfStop extends Error {
  readonly reason: PerfStopReason;

  constructor(reason: PerfStopReason) {
    super(`perf.stop reason=${reason}`);
    this.reason = reason;
  }
}

/** PerfArgsError unless the URL is a Postgres database named citizenrun_standin on this machine. */
export function assertStandInDatabase(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new PerfArgsError('--database-url is not a URL');
  }
  // The driver lets a query name another host, so an address with one is refused.
  if (
    (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') ||
    !LOCAL_HOSTS.has(parsed.hostname) ||
    parsed.pathname !== `/${STANDIN_DATABASE}` ||
    parsed.search !== ''
  ) {
    throw new PerfArgsError(
      `--database-url must be the ${STANDIN_DATABASE} database on localhost or 127.0.0.1`,
    );
  }
}

/** PerfArgsError unless the object store's endpoint is on this machine. */
export function assertLocalStore(endpoint: string): void {
  let hostname: string;
  try {
    hostname = new URL(endpoint).hostname;
  } catch {
    throw new PerfArgsError('DATA_ENDPOINT is not a URL');
  }
  if (!LOCAL_HOSTS.has(hostname)) {
    throw new PerfArgsError('DATA_ENDPOINT must be localhost or 127.0.0.1');
  }
}

/** The BUD-api-feed part of locationSchedule(20): its first ten points, each with six builds. */
export function feedOnlySchedule(): ScheduledCall[] {
  return locationSchedule(FEED_POINTS);
}

/** The model version a model-arm snapshot records (L-feed-arm). */
export function rankerVersionString(version: string): string {
  return `${version}+${version}+${version}`;
}

const MODEL_FILES = ['model', 'metrics', 'parity'] as const;

function objectKeys(name: string, version: string): string[] {
  return MODEL_FILES.map((file) => `models/${name}/${version}/${file}.json`);
}

/** The nine keys of a version's three feed models. */
export function modelObjectKeys(version: string): string[] {
  return FEED_RANKER_MODELS.flatMap((name) => objectKeys(name, version));
}

function rejectedKey(name: string, version: string): string {
  return `models/${name}/${version}/rejected.json`;
}

/** Throws PerfStop when the model arm would not serve this account (L-feed-arm). */
export function checkMeasuringAccount(
  me: { id: string; personalize: boolean },
  arm: FeedArm,
): void {
  if (arm !== 'model') {
    return;
  }
  if (isHoldout(me.id)) {
    throw new PerfStop('holdout_account');
  }
  if (!me.personalize) {
    throw new PerfStop('personalize_off');
  }
}

/** True when a feed_snapshots row is on the expected arm with the expected version. */
export function snapshotArmMatches(
  expected: { arm: FeedArm; modelVersion: string | null },
  row: { arm: string; model_version: string | null },
): boolean {
  return row.arm === expected.arm && row.model_version === expected.modelVersion;
}

type FeedModelName = (typeof FEED_RANKER_MODELS)[number];

export type FeedArmRecordKeys = {
  arm: FeedArm;
  modelVersion: string | null;
  models?: Record<FeedModelName, { version: string; bytes: number; trees: number }>;
  armCheck: 'feed_snapshots' | 'by-rule';
  modelsSource?: string;
  modelsBytesSource?: 'stored';
};

/** The record's keys, then the arm's keys in a fixed order. */
export function withFeedArm(
  record: PerfRecord,
  keys: FeedArmRecordKeys,
): PerfRecord & FeedArmRecordKeys {
  return {
    ...record,
    arm: keys.arm,
    modelVersion: keys.modelVersion,
    ...(keys.models === undefined ? {} : { models: keys.models }),
    armCheck: keys.armCheck,
    ...(keys.modelsSource === undefined ? {} : { modelsSource: keys.modelsSource }),
    ...(keys.modelsBytesSource === undefined ? {} : { modelsBytesSource: keys.modelsBytesSource }),
  };
}

export const SYNTHETIC_MODELS_SOURCE = 'synthetic training data on the seeded stack';

export type QueryRow = Record<string, unknown>;

/** One statement on the stand-in's database. */
export type FeedArmQuery = (
  text: string,
  params?: readonly unknown[],
) => Promise<{ rows: QueryRow[]; rowCount: number }>;

export type FeedArmDb = {
  query: FeedArmQuery;
  /** Runs `body` inside one transaction: committed when it resolves, rolled back when it throws. */
  transaction: (body: (query: FeedArmQuery) => Promise<void>) => Promise<void>;
  close: () => Promise<void>;
};

export type FeedArmStore = {
  /** The object's bytes, or null when the key does not exist. */
  get: (bucket: string, key: string) => Promise<Uint8Array | null>;
  put: (bucket: string, key: string, body: Uint8Array) => Promise<void>;
  remove: (bucket: string, keys: readonly string[]) => Promise<void>;
  /** Every key under the prefix, following continuation tokens. */
  list: (bucket: string, prefix: string) => Promise<string[]>;
};

export type StoreConfig = {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
};

/** What a feed-arm run touches outside the API: the stand-in's database, the store and the queue. */
export type FeedArmPorts = {
  openDb: (databaseUrl: string) => FeedArmDb;
  openStore: (config: StoreConfig) => FeedArmStore;
  /** Sends one models.poll job with `{}` through a send-only queue on the database. */
  enqueueModelsPoll: (databaseUrl: string) => Promise<void>;
  /** Runs `handler` on SIGINT or SIGTERM, then the process exits 130; returns the uninstaller. */
  onSignal: (handler: () => Promise<void>) => () => void;
};

const STORE_DEFAULTS = {
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'osdev',
  DATA_SECRET_ACCESS_KEY: 'osdev-secret-key',
} as const;

/** The object store from the environment, each value defaulting to the compose store's public one. */
export function storeConfigOf(env: Readonly<Record<string, string | undefined>>): StoreConfig {
  const value = (name: keyof typeof STORE_DEFAULTS): string => {
    const set = env[name];
    return set === undefined || set === '' ? STORE_DEFAULTS[name] : set;
  };
  const pathStyle = env.S3_FORCE_PATH_STYLE;
  return {
    endpoint: value('DATA_ENDPOINT'),
    region: value('DATA_REGION'),
    accessKeyId: value('DATA_ACCESS_KEY_ID'),
    secretAccessKey: value('DATA_SECRET_ACCESS_KEY'),
    forcePathStyle: pathStyle === undefined || pathStyle === '' ? true : pathStyle === 'true',
  };
}

const EXIT_STOP = 5;
const EXIT_FAILED = 1;
const REGISTER_POLL_MS = 5_000;
const REGISTER_WAIT_MS = 5 * 60_000;

type Fields = Readonly<Record<string, string | number | boolean>>;

function perfLine(event: string, fields: Fields = {}): string {
  return [
    `perf.${event}`,
    ...Object.entries(fields).map(([key, value]) => `${key}=${String(value)}`),
  ].join(' ');
}

/** A word for a failure line, made from a message that holds no value of a request. */
function reasonWord(message: string): string {
  return message.replace(/[^A-Za-z0-9_./:-]+/g, '_').slice(0, 120);
}

/** A failed step of a feed-arm run: `perf.failed step=<step> reason=<reason>` and its exit code. */
class FeedArmFailure extends Error {
  readonly step: string;
  readonly reason: string;
  readonly exitCode: number;
  readonly fields: Fields;

  constructor(step: string, reason: string, exitCode: number, fields: Fields = {}) {
    super(perfLine('failed', { step, reason, ...fields }));
    this.step = step;
    this.reason = reason;
    this.exitCode = exitCode;
    this.fields = fields;
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** The measured builds of a feed-arm run, each checked by `check` before its sample is kept. */
async function measureFeedBuilds(
  client: Client,
  deps: PerfDeps,
  check: ((snapshotId: string, build: number) => Promise<void>) | null,
): Promise<number[]> {
  const builds: number[] = [];
  const pace = startPace(deps);
  for (const call of feedOnlySchedule()) {
    await waitForCall(deps, pace, call);
    if (call.kind === 'location') {
      const point = PERF_POINTS[call.pointIndex];
      if (!point) throw new MeasureError('missing measurement point');
      await locate(
        client,
        { lat: point.lat, lng: point.lng, precision: 'exact' },
        point.index,
        point.state,
      );
      continue;
    }
    const { answer, snapshotId } = await buildFeed(client, deps, pace);
    const sample = sampleOf(answer, 'GET', '/v1/feed');
    if (check !== null) {
      await check(snapshotId, builds.length + 1);
    }
    builds.push(sample);
  }
  return builds;
}

/** `GET /v1/me`: the account's id and its personalisation switch (E-ME-01); never printed. */
async function readMe(client: Client): Promise<{ id: string; personalize: boolean }> {
  const answer = await client.expect(200, 'GET', '/v1/me', '/v1/me');
  const id = field(answer.body, 'id');
  const personalize = field(answer.body, 'personalize');
  if (typeof id !== 'string' || typeof personalize !== 'boolean') {
    throw new MeasureError('GET /v1/me answered without id or personalize');
  }
  return { id, personalize };
}

/** The database's clock in milliseconds since the epoch. */
async function dbNowMs(db: FeedArmDb): Promise<number> {
  const rows = (
    await db.query('select (extract(epoch from clock_timestamp()) * 1000)::float8 as ms')
  ).rows as Array<{ ms: number | string }>;
  return Number(rows[0]?.ms);
}

/** Waits until the database's clock reaches `atMs`. */
async function waitForDbTime(db: FeedArmDb, deps: PerfDeps, atMs: number): Promise<void> {
  for (let left = atMs - (await dbNowMs(db)); left > 0; left = atMs - (await dbNowMs(db))) {
    await deps.sleep(left);
  }
}

const ACTIVE_MODELS =
  "select name, version from model_versions where status = 'active' and name = any($1)";

/** The number of trees of a gbdt-v1 file. */
function treesOf(step: string, name: string, bytes: Uint8Array): number {
  const trees = field(JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown, 'trees');
  if (!Array.isArray(trees)) {
    throw new FeedArmFailure(step, 'model_without_trees', EXIT_FAILED, { name });
  }
  return trees.length;
}

type ModelSizes = { models: NonNullable<FeedArmRecordKeys['models']>; stored: boolean };

/** Bytes and tree count of each model: from the e2e-data copy, else from the stored row. */
async function modelSizes(
  db: FeedArmDb,
  store: FeedArmStore,
  version: string,
): Promise<ModelSizes> {
  const models: Partial<Record<FeedModelName, { version: string; bytes: number; trees: number }>> =
    {};
  let stored = false;
  for (const name of FEED_RANKER_MODELS) {
    const bytes = await store.get(MODEL_SOURCE_BUCKET, `models/${name}/${version}/model.json`);
    if (bytes !== null) {
      models[name] = { version, bytes: bytes.length, trees: treesOf('record', name, bytes) };
      continue;
    }
    const rows = (
      await db.query(
        `select jsonb_array_length(model -> 'trees') as trees, octet_length(model::text) as bytes
         from model_versions where name = $1 and version = $2`,
        [name, version],
      )
    ).rows as Array<{
      trees: number | string | null;
      bytes: number | string | null;
    }>;
    const row = rows[0];
    if (row?.trees == null || row.bytes == null) {
      throw new FeedArmFailure('record', 'model_missing', EXIT_FAILED, { name });
    }
    models[name] = { version, bytes: Number(row.bytes), trees: Number(row.trees) };
    stored = true;
  }
  return { models: models as ModelSizes['models'], stored };
}

/** The compose store of this machine; null, with the failure printed, when the endpoint is not local. */
function openLocalStore(ports: FeedArmPorts, deps: PerfDeps): FeedArmStore | null {
  const config = storeConfigOf(deps.env);
  try {
    assertLocalStore(config.endpoint);
  } catch (error) {
    if (error instanceof PerfArgsError) {
      deps.print(perfLine('failed', { step: 'args', reason: 'store_not_local' }));
      return null;
    }
    throw error;
  }
  return ports.openStore(config);
}

/** --list-data-models: the number of keys under models/ in the stand-in's data bucket. */
async function runListDataModels(deps: PerfDeps): Promise<number> {
  const ports = deps.feedArm;
  if (ports === undefined) throw new Error('feed-arm ports are missing');
  const store = openLocalStore(ports, deps);
  if (store === null) return EXIT_ARGS;
  const keys = await store.list(STANDIN_DATA_BUCKET, 'models/');
  deps.print(perfLine('data_models', { keys: keys.length }));
  return EXIT_PASS;
}

type ModelRunState = {
  copiedKeys: string[];
  activatedNames: string[];
  registeredNames: string[];
};

/**
 * Retires what this run activated, removes what it copied and any rejected.json its registration
 * wrote, then counts the keys left under models/ in the data bucket.
 */
async function modelTeardown(
  db: FeedArmDb,
  store: FeedArmStore,
  version: string,
  state: ModelRunState,
  deps: PerfDeps,
): Promise<void> {
  let deactivated = 0;
  let removed = 0;
  let left: number | string = 'unknown';
  if (state.activatedNames.length > 0) {
    try {
      const result = await db.query(
        "update model_versions set status = 'retired', retired_at = now() where name = any($1) and status = 'active'",
        [state.activatedNames],
      );
      deactivated = result.rowCount;
    } catch {
      deps.print(perfLine('failed', { step: 'teardown', reason: 'deactivate_failed' }));
    }
  }
  const keys = [
    ...state.copiedKeys,
    ...state.registeredNames.map((name) => rejectedKey(name, version)),
  ];
  if (keys.length > 0) {
    try {
      await store.remove(STANDIN_DATA_BUCKET, keys);
      removed = state.copiedKeys.length;
    } catch {
      deps.print(perfLine('failed', { step: 'teardown', reason: 'remove_failed' }));
    }
  }
  try {
    left = (await store.list(STANDIN_DATA_BUCKET, 'models/')).length;
  } catch {
    deps.print(perfLine('failed', { step: 'teardown', reason: 'list_failed' }));
  }
  deps.print(perfLine('teardown', { deactivated, removed, data_model_keys: left }));
}

/** Copies the version's missing models from e2e-data into data; returns the names it must register. */
async function copyModels(
  db: FeedArmDb,
  store: FeedArmStore,
  allNames: readonly string[],
  version: string,
  state: ModelRunState,
): Promise<string[]> {
  const toRegister: string[] = [];
  for (const name of allNames) {
    const rows = (
      await db.query(
        'select model is not null as has_model from model_versions where name = $1 and version = $2',
        [name, version],
      )
    ).rows as Array<{ has_model: boolean }>;
    const row = rows[0];
    if (row !== undefined) {
      if (!row.has_model) throw new FeedArmFailure('copy', 'model_missing', EXIT_FAILED, { name });
      continue;
    }
    if ((await store.get(MODEL_SOURCE_BUCKET, rejectedKey(name, version))) !== null) {
      throw new FeedArmFailure('copy', 'source_missing', EXIT_FAILED, { name });
    }
    const files: Array<{ key: string; bytes: Uint8Array }> = [];
    for (const key of objectKeys(name, version)) {
      const bytes = await store.get(MODEL_SOURCE_BUCKET, key);
      if (bytes === null) throw new FeedArmFailure('copy', 'source_missing', EXIT_FAILED, { name });
      files.push({ key, bytes });
    }
    for (const { key, bytes } of files) {
      const target = await store.get(STANDIN_DATA_BUCKET, key);
      if (target !== null) {
        if (!sameBytes(target, bytes)) {
          throw new FeedArmFailure('copy', 'target_differs', EXIT_FAILED, { name });
        }
        // An earlier run stopped before its teardown; this run's teardown removes it.
        state.copiedKeys.push(key);
        continue;
      }
      await store.put(STANDIN_DATA_BUCKET, key, bytes);
      state.copiedKeys.push(key);
    }
    toRegister.push(name);
  }
  return toRegister;
}

/** One models.poll, then waits for every named model's row of the version (J-models.poll). */
async function registerModels(
  db: FeedArmDb,
  store: FeedArmStore,
  ports: FeedArmPorts,
  databaseUrl: string,
  allNames: readonly string[],
  version: string,
  names: readonly string[],
  state: ModelRunState,
  deps: PerfDeps,
): Promise<void> {
  state.registeredNames.push(...names);
  await ports.enqueueModelsPoll(databaseUrl);
  deps.print(perfLine('enqueued', { job: 'models.poll' }));
  const deadline = deps.nowMs() + REGISTER_WAIT_MS;
  for (;;) {
    const rows = (
      await db.query(
        'select name, version, status, id from model_versions where name = any($1) and version = $2',
        [allNames, version],
      )
    ).rows as Array<{ name: string }>;
    if (rows.length === allNames.length) {
      deps.print(perfLine('registered', { models: rows.length, version }));
      return;
    }
    for (const name of names) {
      if ((await store.get(STANDIN_DATA_BUCKET, rejectedKey(name, version))) !== null) {
        throw new FeedArmFailure('register', 'rejected', EXIT_FAILED, { name });
      }
    }
    if (deps.nowMs() >= deadline) {
      throw new FeedArmFailure('register', 'timeout', EXIT_FAILED);
    }
    await deps.sleep(REGISTER_POLL_MS);
  }
}

/** Puts the version into service by its rows, in the names' order; returns tActivated. */
async function activateModels(
  db: FeedArmDb,
  allNames: readonly string[],
  version: string,
  state: ModelRunState,
  deps: PerfDeps,
): Promise<number> {
  for (const name of allNames) {
    let changed = 0;
    await db.transaction(async (query) => {
      await query(
        "update model_versions set status = 'retired', retired_at = now() where name = $1 and status = 'active'",
        [name],
      );
      const result = await query(
        `update model_versions set status = 'active', activated_at = now(), retired_at = null
          where id = (select id from model_versions where name = $1 and version = $2)
            and model is not null`,
        [name, version],
      );
      changed = result.rowCount;
      if (changed !== 1) {
        throw new FeedArmFailure('activate', 'model_missing', EXIT_FAILED, { name });
      }
    });
    state.activatedNames.push(name);
  }
  const tActivated = await dbNowMs(db);
  const rows = (await db.query(ACTIVE_MODELS, [allNames])).rows as Array<{
    name: string;
    version: string;
  }>;
  for (const name of allNames) {
    if (!rows.some((row) => row.name === name && row.version === version)) {
      throw new FeedArmFailure('activate', 'not_active', EXIT_FAILED, { name });
    }
  }
  deps.print(perfLine('activated', { models: allNames.length, version }));
  return tActivated;
}

/** A per-build check that the snapshot's row in citizenrun_standin is on the expected arm. */
function armCheck(
  db: FeedArmDb,
  expected: { arm: FeedArm; modelVersion: string | null },
): (snapshotId: string, build: number) => Promise<void> {
  return async (snapshotId, build) => {
    const rows = (
      await db.query('select arm, model_version from feed_snapshots where id = $1', [snapshotId])
    ).rows as Array<{ arm: string; model_version: string | null }>;
    const row = rows[0];
    if (row === undefined || !snapshotArmMatches(expected, row)) {
      throw new FeedArmFailure('measure', 'arm_mismatch', EXIT_FAILED, { build });
    }
  };
}

/** The stand-in serves none of the names, and the API answered for an account of this database. */
async function preflight(
  db: FeedArmDb,
  names: readonly string[],
  email: string,
  meId: string,
): Promise<void> {
  const active = await db.query(ACTIVE_MODELS, [names]);
  if (active.rows.length > 0) {
    throw new FeedArmFailure('preflight', 'models_active', EXIT_ARGS);
  }
  const rows = (await db.query('select id from users where email = $1', [email])).rows as Array<{
    id: string;
  }>;
  if (rows[0]?.id.toLowerCase() !== meId.toLowerCase()) {
    throw new FeedArmFailure('preflight', 'api_database_mismatch', EXIT_ARGS);
  }
}

/** Waits until a model run's teardown has reached every cache: `waitMs` after the newest retirement. */
async function waitOutRetirement(
  db: FeedArmDb,
  deps: PerfDeps,
  names: readonly string[],
  waitMs: number,
): Promise<void> {
  const rows = (
    await db.query(
      `select (extract(epoch from max(retired_at)) * 1000)::float8 as ms
       from model_versions where name = any($1) and retired_at is not null`,
      [names],
    )
  ).rows as Array<{ ms: number | string | null }>;
  const retiredMs = rows[0]?.ms;
  if (retiredMs !== null && retiredMs !== undefined) {
    await waitForDbTime(db, deps, Number(retiredMs) + waitMs);
  }
}

/**
 * Copies, registers and activates the version of every name, waits for the API's cache, runs
 * `measure`, and tears down on every exit path; a failure is reported after the teardown.
 */
async function withModelsInService(
  run: {
    db: FeedArmDb;
    store: FeedArmStore;
    ports: FeedArmPorts;
    databaseUrl: string;
    names: readonly string[];
    version: string;
    waitMs: number;
    deps: PerfDeps;
  },
  measure: (setStep: (step: string) => void) => Promise<void>,
  failed: (error: unknown, step: string) => number,
): Promise<number> {
  const { db, store, ports, databaseUrl, names, version, waitMs, deps } = run;
  const state: ModelRunState = { copiedKeys: [], activatedNames: [], registeredNames: [] };
  let teardown: Promise<void> | null = null;
  const runTeardown = (): Promise<void> => {
    teardown ??= modelTeardown(db, store, version, state, deps);
    return teardown;
  };
  const uninstall = ports.onSignal(runTeardown);
  let step = 'copy';
  try {
    const toRegister = await copyModels(db, store, names, version, state);
    if (toRegister.length > 0) {
      step = 'register';
      await registerModels(db, store, ports, databaseUrl, names, version, toRegister, state, deps);
    }
    step = 'activate';
    const tActivated = await activateModels(db, names, version, state, deps);
    deps.print(perfLine('wait', { ms: waitMs }));
    await waitForDbTime(db, deps, tActivated + waitMs);
    step = 'measure';
    await measure((next) => {
      step = next;
    });
  } catch (error) {
    await runTeardown();
    return failed(error, step);
  } finally {
    await runTeardown();
    uninstall();
  }
  return EXIT_PASS;
}

/** Signs the measuring account in; false, with the failure printed, when the API refuses it. */
async function signInForRun(
  client: Client,
  email: string,
  code: string,
  deps: PerfDeps,
): Promise<boolean> {
  try {
    const token = await signIn(apiCallOf(client), email, code, 'ios');
    if (token === null) throw new PerfAccountError('sign-in failed: 200 no_token');
    client.signedIn(token);
  } catch (error) {
    if (error instanceof PerfAccountError || error instanceof MeasureError) {
      deps.print(perfLine('failed', { step: 'sign_in', reason: reasonWord(error.message) }));
      return false;
    }
    throw error;
  }
  deps.print(perfLine('signed_in'));
  return true;
}

/** A feed-arm run: 0 once the record is written (pass or miss), 1 a failed step, 2 arguments or preflight, 3 sign-in, 4 a request failed, 5 the account cannot measure the arm. */
async function runFeedArm(args: PerfApiArgs, arm: FeedArm, deps: PerfDeps): Promise<number> {
  const code = deps.env.PERF_REVIEW_CODE;
  if (code === undefined || !/^[0-9]{6}$/.test(code)) {
    deps.print(perfLine('failed', { step: 'sign_in', reason: 'no_review_code' }));
    return EXIT_SIGN_IN;
  }
  const ports = deps.feedArm;
  if (args.modelSetup && ports === undefined) throw new Error('feed-arm ports are missing');
  const version = args.modelsVersion;
  if (arm === 'model' && version === null) throw new Error('the model arm needs a version');
  let store: FeedArmStore | null = null;
  if (arm === 'model' && args.modelSetup && ports !== undefined) {
    store = openLocalStore(ports, deps);
    if (store === null) return EXIT_ARGS;
  }

  const environment = environmentOf(args.baseUrl);
  const meta: RunMeta = {
    date: new Date().toISOString(),
    gitSha: deps.gitSha(),
    environment,
    device: deps.device(environment),
    notes: args.notes,
  };
  const client = new Client(args.baseUrl, deps, clientAddressOf(args));
  if (!(await signInForRun(client, args.email, code, deps))) return EXIT_SIGN_IN;

  let me: { id: string; personalize: boolean };
  try {
    const onboarding = await ensureOnboarded(apiCallOf(client), { point: null });
    if (!onboarding.stepsTaken.includes('set-issues')) {
      await setIssues(client);
    }
    me = await readMe(client);
  } catch (error) {
    if (error instanceof MeasureError || error instanceof PerfAccountError) {
      deps.print(perfLine('failed', { step: 'account', reason: reasonWord(error.message) }));
      return EXIT_MEASURE;
    }
    throw error;
  }
  try {
    checkMeasuringAccount(me, arm);
  } catch (error) {
    if (error instanceof PerfStop) {
      deps.print(perfLine('stop', { reason: error.reason }));
      return EXIT_STOP;
    }
    throw error;
  }
  deps.print(perfLine('account', { arm, checked: true }));

  const save = async (samples: number[], keys: FeedArmRecordKeys): Promise<void> => {
    const record = withFeedArm(buildRecord('BUD-api-feed', samples, meta), keys);
    await deps.writeFile(
      recordPathFor(args, 'BUD-api-feed'),
      `${JSON.stringify(record, null, 2)}\n`,
    );
    deps.print(
      perfLine('record', {
        budget: 'BUD-api-feed',
        arm,
        samples: samples.length,
        p95_ms: record.statistic.valueMs,
        target_ms: record.target.lt,
        result: record.pass ? 'pass' : 'miss',
      }),
    );
  };
  const failed = (error: unknown, step: string): number => {
    if (error instanceof FeedArmFailure) {
      deps.print(error.message);
      return error.exitCode;
    }
    if (error instanceof MeasureError || error instanceof PerfAccountError) {
      deps.print(perfLine('failed', { step, reason: reasonWord(error.message) }));
      return EXIT_MEASURE;
    }
    deps.print(perfLine('failed', { step, reason: 'exception' }));
    return EXIT_FAILED;
  };

  if (!args.modelSetup) {
    // The operator confirmed three active versions; the account was checked by rule above.
    try {
      const samples = await measureFeedBuilds(client, deps, null);
      await save(samples, {
        arm,
        modelVersion: version === null ? null : rankerVersionString(version),
        armCheck: 'by-rule',
      });
    } catch (error) {
      return failed(error, 'measure');
    }
    return EXIT_PASS;
  }
  if (ports === undefined) throw new Error('feed-arm ports are missing');

  const db = ports.openDb(args.databaseUrl);
  try {
    let step = 'preflight';
    try {
      await preflight(db, FEED_RANKER_MODELS, args.email, me.id);
    } catch (error) {
      return failed(error, step);
    }
    deps.print(perfLine('preflight', { active_feed_models: 0 }));

    if (arm === 'rules' || version === null || store === null) {
      try {
        // A model run's teardown reaches the cache within a minute (L-model-cache).
        await waitOutRetirement(db, deps, FEED_RANKER_MODELS, MODEL_ARM_WAIT_MS);
        step = 'measure';
        const samples = await measureFeedBuilds(
          client,
          deps,
          armCheck(db, { arm: 'rules', modelVersion: null }),
        );
        await save(samples, { arm: 'rules', modelVersion: null, armCheck: 'feed_snapshots' });
      } catch (error) {
        return failed(error, step);
      }
      return EXIT_PASS;
    }

    const modelStore = store;
    return await withModelsInService(
      {
        db,
        store: modelStore,
        ports,
        databaseUrl: args.databaseUrl,
        names: FEED_RANKER_MODELS,
        version,
        waitMs: MODEL_ARM_WAIT_MS,
        deps,
      },
      async (setStep) => {
        const expected = { arm: 'model' as const, modelVersion: rankerVersionString(version) };
        const samples = await measureFeedBuilds(client, deps, armCheck(db, expected));
        setStep('record');
        const sizes = await modelSizes(db, modelStore, version);
        await save(samples, {
          arm: 'model',
          modelVersion: expected.modelVersion,
          models: sizes.models,
          armCheck: 'feed_snapshots',
          modelsSource: SYNTHETIC_MODELS_SOURCE,
          ...(sizes.stored ? { modelsBytesSource: 'stored' as const } : {}),
        });
      },
      failed,
    );
  } finally {
    await db.close();
  }
}

// ---- Search-model runs (BUD-api-explore with the re-rank or the rules order, L-search-rerank) ----

/** The three keys of a version's search re-rank model. */
export function searchModelObjectKeys(version: string): string[] {
  return objectKeys(SEARCH_RERANK_MODEL, version);
}

export type RerankExpectation = 'reranked' | 'holdout' | 'rules';

/** How a search sent at `at` must have been served. */
export function rerankExpectation(
  question: string,
  at: Date,
  setting: SearchModelSetting,
): RerankExpectation {
  if (setting === 'off') {
    return 'rules';
  }
  const normalized = normalizeQuery(question);
  return normalized !== null && isRerankHoldout(normalized, at) ? 'holdout' : 'reranked';
}

/** True when the answer's searchId is what the expectation says: a rules-order search that shows an office is logged, a re-ranked one never. */
export function rerankCheck(
  expect: RerankExpectation,
  officeItems: number,
  searchId: string | null,
): boolean {
  return expect === 'reranked' || officeItems === 0 ? searchId === null : searchId !== null;
}

/** True in the last hour of the UTC day: the holdout is drawn per date, so a run must not cross midnight. */
export function nearUtcDayEnd(now: Date): boolean {
  return now.getUTCHours() >= 23;
}

export type RerankTally = {
  searches: number;
  reranked: number;
  holdout: number;
  holdoutLogged: number;
  noOffices: number;
  /** The growth of search_log over the search part; absent when the run reads no database. */
  logDelta?: number;
};

export type SearchModelRecordKeys = {
  searchModel: SearchModelSetting;
  searchModelVersion: string | null;
  searchModelFile?: { bytes: number; trees: number };
  rerankCheck?: RerankTally;
  modelsSource?: string;
};

/** The record's keys, then the search model's keys in a fixed order. */
export function withSearchModel(
  record: PerfRecord,
  keys: SearchModelRecordKeys,
): PerfRecord & SearchModelRecordKeys {
  return {
    ...record,
    searchModel: keys.searchModel,
    searchModelVersion: keys.searchModelVersion,
    ...(keys.searchModelFile === undefined ? {} : { searchModelFile: keys.searchModelFile }),
    ...(keys.rerankCheck === undefined ? {} : { rerankCheck: keys.rerankCheck }),
    ...(keys.modelsSource === undefined ? {} : { modelsSource: keys.modelsSource }),
  };
}

async function searchLogRows(db: FeedArmDb): Promise<number> {
  const rows = (await db.query('select count(*)::int as n from search_log')).rows as Array<{
    n: number;
  }>;
  const n = rows[0]?.n;
  if (n === undefined) throw new FeedArmFailure('measure', 'log_unreadable', EXIT_FAILED);
  return n;
}

/** Checks every search against its expectation and, with a database, search_log's growth. */
function watchSearches(
  setting: SearchModelSetting,
  db: FeedArmDb | null,
): { watch: SearchWatch; tally: RerankTally } {
  const tally: RerankTally = {
    searches: 0,
    reranked: 0,
    holdout: 0,
    holdoutLogged: 0,
    noOffices: 0,
  };
  let logged = 0;
  let before = 0;
  return {
    tally,
    watch: {
      begin: async () => {
        if (db !== null) before = await searchLogRows(db);
      },
      answered: (question, sentAt, body) => {
        tally.searches += 1;
        const expected = rerankExpectation(question, sentAt, setting);
        const offices = itemsOf(body).filter((item) => field(item, 'kind') === 'office').length;
        const searchId = field(body, 'searchId');
        if (
          (searchId !== null && typeof searchId !== 'string') ||
          !rerankCheck(expected, offices, searchId)
        ) {
          throw new FeedArmFailure('measure', 'rerank_mismatch', EXIT_FAILED, {
            sample: tally.searches,
          });
        }
        if (searchId !== null) logged += 1;
        if (offices === 0) tally.noOffices += 1;
        else if (expected === 'reranked') tally.reranked += 1;
        else if (expected === 'holdout') {
          tally.holdout += 1;
          if (searchId !== null) tally.holdoutLogged += 1;
        }
      },
      end: async () => {
        if (db === null) return;
        const delta = (await searchLogRows(db)) - before;
        if (delta !== logged) {
          throw new FeedArmFailure('measure', 'log_mismatch', EXIT_FAILED, { delta, logged });
        }
        tally.logDelta = delta;
      },
    },
  };
}

/** Gives a viewer with no district the first measurement point, so search reads their districts. */
async function ensureLocated(client: Client): Promise<void> {
  const answer = await client.expect(200, 'GET', '/v1/me/districts', '/v1/me/districts');
  const districts = field(answer.body, 'districts');
  if (!Array.isArray(districts)) {
    throw new MeasureError('GET /v1/me/districts answered without districts');
  }
  if (districts.length > 0) {
    return;
  }
  const point = PERF_POINTS[0];
  if (!point) throw new MeasureError('missing measurement point');
  await locate(
    client,
    { lat: point.lat, lng: point.lng, precision: 'exact' },
    point.index,
    point.state,
  );
}

/** A search-model run: 0 once the record is written (pass or miss), 1 a failed step, 2 arguments or preflight, 3 sign-in, 4 a request failed, 5 too near the end of the UTC day. */
async function runSearchModel(
  args: PerfApiArgs,
  setting: SearchModelSetting,
  deps: PerfDeps,
): Promise<number> {
  if (setting === 'on' && nearUtcDayEnd(wallClock(deps))) {
    deps.print(new PerfStop('utc_day_end').message);
    return EXIT_STOP;
  }
  const code = deps.env.PERF_REVIEW_CODE;
  if (code === undefined || !/^[0-9]{6}$/.test(code)) {
    deps.print(perfLine('failed', { step: 'sign_in', reason: 'no_review_code' }));
    return EXIT_SIGN_IN;
  }
  const ports = deps.feedArm;
  if (args.modelSetup && ports === undefined) throw new Error('feed-arm ports are missing');
  const version = args.searchModelVersion;
  if (setting === 'on' && version === null) throw new Error('the search model needs a version');
  let store: FeedArmStore | null = null;
  if (setting === 'on' && args.modelSetup && ports !== undefined) {
    store = openLocalStore(ports, deps);
    if (store === null) return EXIT_ARGS;
  }

  const environment = environmentOf(args.baseUrl);
  const meta: RunMeta = {
    date: wallClock(deps).toISOString(),
    gitSha: deps.gitSha(),
    environment,
    device: deps.device(environment),
    notes: args.notes,
  };
  const failed = (error: unknown, step: string): number => {
    if (error instanceof FeedArmFailure) {
      deps.print(error.message);
      return error.exitCode;
    }
    if (error instanceof MeasureError || error instanceof PerfAccountError) {
      deps.print(perfLine('failed', { step, reason: reasonWord(error.message) }));
      return EXIT_MEASURE;
    }
    // A library's error is named by its class only: its message may hold a value.
    const reason = error instanceof Error ? reasonWord(error.constructor.name) : 'exception';
    deps.print(perfLine('failed', { step, reason }));
    return EXIT_FAILED;
  };

  const client = new Client(args.baseUrl, deps, clientAddressOf(args));
  if (!(await signInForRun(client, args.email, code, deps))) return EXIT_SIGN_IN;
  let meId: string;
  try {
    await setIssues(client);
    await ensureLocated(client);
    meId = (await readMe(client)).id;
  } catch (error) {
    return failed(error, 'account');
  }
  deps.print(perfLine('account', { search_model: setting, checked: true }));

  /** Measures the budget, checking every search, and writes the record. */
  const measure = async (
    db: FeedArmDb | null,
    file: { bytes: number; trees: number } | null,
  ): Promise<void> => {
    const { watch, tally } = watchSearches(setting, db);
    const { samples, parts } = await measureExplore(client, watch);
    const record = withSearchModel(buildRecord('BUD-api-explore', samples, meta, parts), {
      searchModel: setting,
      searchModelVersion: version,
      ...(file === null ? {} : { searchModelFile: file }),
      ...(setting === 'on' ? { rerankCheck: tally } : {}),
      ...(file === null ? {} : { modelsSource: SYNTHETIC_MODELS_SOURCE }),
    });
    await deps.writeFile(
      recordPathFor(args, 'BUD-api-explore'),
      `${JSON.stringify(record, null, 2)}\n`,
    );
    deps.print(perfLine('searches', tally));
    deps.print(
      perfLine('record', {
        budget: 'BUD-api-explore',
        search_model: setting,
        samples: samples.length,
        search_p95_ms: parts.search?.p95Ms ?? 'none',
        list_p95_ms: parts.list?.p95Ms ?? 'none',
        target_ms: record.target.lt,
        result: record.pass ? 'pass' : 'miss',
      }),
    );
  };

  if (!args.modelSetup) {
    // The operator activated the version; every search is still checked by its answer.
    try {
      await measure(null, null);
    } catch (error) {
      return failed(error, 'measure');
    }
    return EXIT_PASS;
  }
  if (ports === undefined) throw new Error('feed-arm ports are missing');

  const names = [SEARCH_RERANK_MODEL];
  const db = ports.openDb(args.databaseUrl);
  try {
    let step = 'preflight';
    let file: { bytes: number; trees: number } | null = null;
    try {
      await preflight(db, names, args.email, meId);
      deps.print(perfLine('preflight', { active_search_models: 0 }));
      if (version === null || store === null) {
        await waitOutRetirement(db, deps, names, SEARCH_MODEL_WAIT_MS);
        step = 'measure';
        await measure(db, null);
        return EXIT_PASS;
      }
      step = 'copy';
      const bytes = await store.get(
        MODEL_SOURCE_BUCKET,
        `models/${SEARCH_RERANK_MODEL}/${version}/model.json`,
      );
      if (bytes === null) {
        throw new FeedArmFailure('copy', 'source_missing', EXIT_FAILED, {
          name: SEARCH_RERANK_MODEL,
        });
      }
      file = { bytes: bytes.length, trees: treesOf('copy', SEARCH_RERANK_MODEL, bytes) };
    } catch (error) {
      return failed(error, step);
    }
    return await withModelsInService(
      {
        db,
        store,
        ports,
        databaseUrl: args.databaseUrl,
        names,
        version,
        waitMs: SEARCH_MODEL_WAIT_MS,
        deps,
      },
      () => measure(db, file),
      failed,
    );
  } finally {
    await db.close();
  }
}

/** The ports of a real run: a pg pool, the S3 client and a send-only pg-boss. */
export function realFeedArmPorts(): FeedArmPorts {
  return {
    openDb: (databaseUrl) => {
      const pool = createPool(databaseUrl, { max: 2, applicationName: 'perf-api' });
      const query: FeedArmQuery = async (text, params = []) => {
        const result = await pool.query<QueryRow>(text, [...params]);
        return { rows: result.rows, rowCount: result.rowCount ?? 0 };
      };
      return {
        query,
        transaction: async (body) => {
          const connection = await pool.connect();
          try {
            await connection.query('begin');
            await body(async (text, params = []) => {
              const result = await connection.query<QueryRow>(text, [...params]);
              return { rows: result.rows, rowCount: result.rowCount ?? 0 };
            });
            await connection.query('commit');
          } catch (error) {
            await connection.query('rollback').catch(() => undefined);
            throw error;
          } finally {
            connection.release();
          }
        },
        close: () => pool.end(),
      };
    },
    openStore: (config) => {
      const client = createS3Client(config);
      return {
        get: async (bucket, key) => {
          try {
            const answer = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
            return (await answer.Body?.transformToByteArray()) ?? null;
          } catch (error) {
            const name = field(error, 'name');
            if (name === 'NoSuchKey' || name === 'NotFound') return null;
            throw error;
          }
        },
        put: async (bucket, key, body) => {
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: body,
              ContentType: 'application/json',
            }),
          );
        },
        remove: async (bucket, keys) => {
          // DeleteObjects takes at most 1,000 keys.
          for (let start = 0; start < keys.length; start += 1_000) {
            await client.send(
              new DeleteObjectsCommand({
                Bucket: bucket,
                Delete: {
                  Objects: keys.slice(start, start + 1_000).map((Key) => ({ Key })),
                  Quiet: true,
                },
              }),
            );
          }
        },
        list: async (bucket, prefix) => {
          const keys: string[] = [];
          let token: string | undefined;
          do {
            const page = await client.send(
              new ListObjectsV2Command({
                Bucket: bucket,
                Prefix: prefix,
                ContinuationToken: token,
              }),
            );
            for (const object of page.Contents ?? []) {
              if (object.Key !== undefined) keys.push(object.Key);
            }
            token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
          } while (token !== undefined);
          return keys;
        },
      };
    },
    enqueueModelsPoll: async (databaseUrl) => {
      const boss = new PgBoss({
        connectionString: databaseUrl,
        supervise: false,
        schedule: false,
        migrate: false,
        max: 2,
        application_name: 'perf-api',
      });
      boss.on('error', () => undefined);
      await boss.start();
      try {
        // A null answer means a run is already queued, which counts as sent.
        await createEnqueue(boss)('models.poll', {});
      } finally {
        await boss.stop({ graceful: true, timeout: 5_000 });
      }
    },
    onSignal: (handler) => {
      const onSignal = (): void => {
        void handler().finally(() => {
          process.exit(130);
        });
      };
      process.once('SIGINT', onSignal);
      process.once('SIGTERM', onSignal);
      return () => {
        process.off('SIGINT', onSignal);
        process.off('SIGTERM', onSignal);
      };
    },
  };
}

/** Runs the measurement and returns the exit code: 0 all pass, 1 a budget missed, 2 bad arguments, 3 sign-in failed, 4 a measurement failed; a feed-arm run's codes are runFeedArm's and a search-model run's are runSearchModel's. */
export async function main(argv: readonly string[], deps: PerfDeps): Promise<number> {
  let args: PerfApiArgs;
  try {
    args = parsePerfApiArgs(argv);
  } catch (error) {
    if (error instanceof PerfArgsError) {
      (deps.printError ?? deps.print)(`perf:api: ${error.message}`);
      return EXIT_ARGS;
    }
    throw error;
  }
  if (args.listDataModels) {
    return runListDataModels(deps);
  }
  if (args.feedArm !== null) {
    return runFeedArm(args, args.feedArm, deps);
  }
  if (args.searchModel !== null) {
    return runSearchModel(args, args.searchModel, deps);
  }
  if (args.funding) {
    return runPeople(args, deps, FUNDING_RUN);
  }
  if (args.records) {
    return runPeople(args, deps, RECORDS_RUN);
  }
  const code = deps.env.PERF_REVIEW_CODE;
  if (!args.visitor && (code === undefined || !/^[0-9]{6}$/.test(code))) {
    deps.print('perf:api: PERF_REVIEW_CODE is not set');
    return EXIT_SIGN_IN;
  }

  const environment = environmentOf(args.baseUrl);
  const meta: RunMeta = {
    date: new Date().toISOString(),
    gitSha: deps.gitSha(),
    environment,
    device: deps.device(environment),
    notes: args.notes,
    ...(args.visitor ? { viewer: 'visitor' as const } : {}),
  };
  const client = new Client(args.baseUrl, deps, clientAddressOf(args));

  if (!args.visitor) {
    try {
      const token = await signIn(apiCallOf(client), args.email, code ?? '', 'ios');
      if (token === null) {
        throw new PerfAccountError('sign-in failed: 200 no_token');
      }
      client.signedIn(token);
    } catch (error) {
      if (error instanceof PerfAccountError || error instanceof MeasureError) {
        deps.print(`perf:api: ${error.message}`);
        return EXIT_SIGN_IN;
      }
      throw error;
    }
    deps.print('perf:api: signed in');
  }

  const misses: ApiBudgetId[] = [];
  async function save(
    budget: ApiBudgetId,
    samples: number[],
    parts?: Readonly<Record<string, PartStat>>,
  ) {
    const record = buildRecord(budget, samples, meta, parts);
    await deps.writeFile(recordPathFor(args, budget), `${JSON.stringify(record, null, 2)}\n`);
    deps.print(
      `${budget} p95 ${String(record.statistic.valueMs)} ms (target under ${String(record.target.lt)} ms): ${record.pass ? 'pass' : 'miss'}`,
    );
    if (!record.pass) misses.push(budget);
  }
  try {
    if (!args.visitor) {
      // Feed reads require completed onboarding. Skipping location here saves all 20 updates.
      const onboarding = await ensureOnboarded(apiCallOf(client), { point: null });
      if (!args.address && !onboarding.stepsTaken.includes('set-issues')) {
        await setIssues(client);
      }
    }
    if (args.budgets.includes('BUD-api-feed') || args.budgets.includes('BUD-api-lookup')) {
      await measureCoordinates(client, deps, args.budgets, save);
    }
    for (const budget of args.budgets) {
      if (budget === 'BUD-api-feed' || budget === 'BUD-api-lookup') continue;
      deps.print(`perf:api: measuring ${budget}`);
      if (budget === 'BUD-api-explore') {
        const { samples, parts } = await measureExplore(client);
        await save(budget, samples, parts);
      } else {
        const { samples } =
          budget === 'BUD-api-office'
            ? await measureOffice(client, args.visitor ? 'visitorOffice' : 'office')
            : await measureAddress(client);
        await save(budget, samples);
      }
    }
  } catch (error) {
    if (error instanceof MeasureError || error instanceof PerfAccountError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_MEASURE;
    }
    throw error;
  }
  return misses.length > 0 ? EXIT_MISS : EXIT_PASS;
}

/** The measuring machine: the host's model, processor and memory locally, never its name (D-411). */
export function deviceFor(environment: 'local' | 'staging'): DeviceInfo {
  if (environment === 'staging') {
    return { kind: 'railway', model: null, cpu: null, memoryGb: null };
  }
  let model: string | null = null;
  if (process.platform === 'darwin') {
    try {
      model = execFileSync('sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim() || null;
    } catch {
      model = null;
    }
  }
  return {
    kind: 'host',
    model,
    cpu: cpus()[0]?.model ?? null,
    memoryGb: Math.round(totalmem() / 2 ** 30),
  };
}

/** Writes one record, creating its folder first: a fresh checkout has no perf-results/. */
export async function writeRecordFile(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const deps: PerfDeps = {
    fetch: globalThis.fetch,
    sleep: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    nowMs: () => performance.now(),
    env: process.env,
    writeFile: writeRecordFile,
    print: (line) => {
      console.log(line);
    },
    printError: (line) => {
      console.error(line);
    },
    gitSha: () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    device: deviceFor,
    feedArm: realFeedArmPorts(),
  };
  process.exitCode = await main(process.argv.slice(2), deps);
}
