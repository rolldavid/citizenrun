// OPS-bootstrap: what the infrastructure file cannot do (D-020, D-131). Run by hand, never in CI:
//   pnpm exec tsx scripts/railway-bootstrap.ts --env staging|production [--only <step>]
//     [--db-service <service>] [--rotate <KEY>] [--dry-run]
// Every secret travels on standard input, never in an argument, and is never printed.
import { spawn } from 'node:child_process';
import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  pbkdf2Sync,
  randomBytes as cryptoRandomBytes,
} from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { GetBucketCorsCommand, PutBucketCorsCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { BRAND, goHost, mailHost, parseAndroidCertFingerprints } from '@citizenrun/shared';
import type { BrandVariant } from '@citizenrun/shared';
import { createS3Client } from '@citizenrun/shared/storage';
import { z } from 'zod';
import { mediaCorsRules } from './lib/cors.ts';
import { repoRoot } from './lib/repo-root.ts';

export const STEP_NAMES = [
  'preflight',
  'environment',
  'apply',
  'generate-secrets',
  'seal',
  'owner-values',
  'database',
  'key-log',
  'bucket-cors',
  'usage-limits',
  'service-config-fallbacks',
  'volume-backups',
  'tokens',
  'redeploy',
  'report',
] as const;

export type StepName = (typeof STEP_NAMES)[number];

/** Runs only when `--only` names it: an environment has no key log until its owner wants one. */
const ONLY_BY_NAME: ReadonlySet<StepName> = new Set(['key-log']);

/** The two environments of the one Railway project (D-026). */
export type RailwayEnvironment = 'staging' | 'production';
type EnvName = RailwayEnvironment;
type RotateKey =
  | 'APP_SECRET'
  | 'RESEND_API_KEY'
  | 'BACKUP_PUBLIC_KEY'
  | 'APPLE_PRIVATE_KEY'
  | 'REVIEW_SIGNIN_CODE'
  | 'GEO_API_KEY'
  | 'RESEND_WEBHOOK_SECRET'
  | 'EXPO_ACCESS_TOKEN'
  | 'ANTHROPIC_API_KEY'
  | 'ANTHROPIC_API_KEY_2';

export type BootstrapArgs = {
  env: EnvName;
  only: StepName | null;
  dbService: string;
  rotate: RotateKey | null;
  dryRun: boolean;
};

const USAGE =
  'pnpm exec tsx scripts/railway-bootstrap.ts --env staging|production [--only <step>] [--db-service <service>] [--rotate <KEY>] [--dry-run]';

/** A command-line mistake; the script prints one usage line and exits 2. */
export class UsageError extends Error {
  override name = 'UsageError';
}

/** The owner inputs file is not valid; the message names keys, never values. */
export class InputsFileError extends Error {
  override name = 'InputsFileError';
}

/** A failure whose message is safe to print: it names keys, services and markers only. */
class StepError extends Error {
  override name = 'StepError';
}

// A sealed owner value cannot be read back, so step 6 replaces one only when it is named here.
// APP_SECRET_PREVIOUS is not: once set it stays (a second rotation needs a decision).
const ROTATE_KEYS: readonly RotateKey[] = [
  'APP_SECRET',
  'RESEND_API_KEY',
  'BACKUP_PUBLIC_KEY',
  'APPLE_PRIVATE_KEY',
  'REVIEW_SIGNIN_CODE',
  'GEO_API_KEY',
  'RESEND_WEBHOOK_SECRET',
  'EXPO_ACCESS_TOKEN',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_API_KEY_2',
];

function isStepName(value: string): value is StepName {
  return (STEP_NAMES as readonly string[]).includes(value);
}

function isRotateKey(value: string): value is RotateKey {
  return (ROTATE_KEYS as readonly string[]).includes(value);
}

/** Parses the command line; throws UsageError for an unknown flag, step or key, or a missing `--env`. */
export function parseBootstrapArgs(argv: readonly string[]): BootstrapArgs {
  let env: EnvName | null = null;
  let only: StepName | null = null;
  let dbService: string | null = null;
  let rotate: RotateKey | null = null;
  let dryRun = false;
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index] ?? '';
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const flag = eq === -1 ? raw : raw.slice(0, eq);
    if (seen.has(flag)) {
      throw new UsageError(`${flag} is given twice`);
    }
    seen.add(flag);
    if (flag === '--dry-run') {
      if (eq !== -1) {
        throw new UsageError('--dry-run takes no value');
      }
      dryRun = true;
      continue;
    }
    if (!['--env', '--only', '--db-service', '--rotate'].includes(flag)) {
      throw new UsageError(`unknown argument ${flag.startsWith('--') ? flag : 'given'}`);
    }
    let value: string | undefined;
    if (eq === -1) {
      index += 1;
      value = argv[index];
    } else {
      value = raw.slice(eq + 1);
    }
    if (value === undefined || value === '' || value.startsWith('--')) {
      throw new UsageError(`${flag} needs a value`);
    }
    switch (flag) {
      case '--env':
        if (value !== 'staging' && value !== 'production') {
          throw new UsageError('--env must be staging or production');
        }
        env = value;
        break;
      case '--only':
        if (!isStepName(value)) {
          throw new UsageError('--only names no step of this script');
        }
        only = value;
        break;
      case '--db-service':
        if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(value)) {
          throw new UsageError('--db-service must be a service name');
        }
        dbService = value;
        break;
      default:
        if (!isRotateKey(value)) {
          throw new UsageError(`--rotate takes ${ROTATE_KEYS.join(', ')}`);
        }
        rotate = value;
    }
  }
  if (env === null) {
    throw new UsageError('--env is required');
  }
  return { env, only, dbService: dbService ?? 'postgres', rotate, dryRun };
}

// ---------------------------------------------------------------------------------------------
// The owner inputs file (PC9-18).

type InputKeyRow = { readonly ownerInput: string; readonly setByThisVersion: boolean };

const INPUT_KEY_ROWS = {
  RAILWAY_PROJECT_ID: { ownerInput: 'OI-railway', setByThisVersion: true },
  RAILWAY_WORKSPACE: { ownerInput: 'OI-railway', setByThisVersion: true },
  MAIL_HOST: { ownerInput: 'OI-domain', setByThisVersion: true },
  ADMIN_EMAILS: { ownerInput: 'OI-admin-emails', setByThisVersion: true },
  RESEND_API_KEY: { ownerInput: 'OI-resend', setByThisVersion: true },
  BACKUP_PUBLIC_KEY_FILE: { ownerInput: 'OI-backup-key', setByThisVersion: true },
  CLAIMS_EMAIL: { ownerInput: 'OI-admin-emails', setByThisVersion: true },
  APPLE_TEAM_ID: { ownerInput: 'OI-apple-developer', setByThisVersion: true },
  APPLE_KEY_ID: { ownerInput: 'OI-apple-identifiers', setByThisVersion: true },
  APPLE_PRIVATE_KEY_FILE: { ownerInput: 'OI-apple-identifiers', setByThisVersion: true },
  GOOGLE_CLIENT_IDS: { ownerInput: 'OI-google-oauth', setByThisVersion: true },
  EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: { ownerInput: 'OI-google-oauth', setByThisVersion: true },
  REVIEW_SIGNIN_EMAILS: { ownerInput: 'OI-store-submission', setByThisVersion: true },
  REVIEW_SIGNIN_CODE: { ownerInput: 'OI-store-submission', setByThisVersion: true },
  APP_SECRET_PREVIOUS: { ownerInput: 'rotation', setByThisVersion: true },
  GEO_API_KEY: { ownerInput: 'OI-geoapify', setByThisVersion: true },
  FEC_API_KEY: { ownerInput: 'OI-datagov-key', setByThisVersion: true },
  // Copied to the GitHub staging Environment only, never to a Railway service (step 12).
  ANTHROPIC_PIPELINE_API_KEY: { ownerInput: 'OI-anthropic-workspaces', setByThisVersion: true },
  ANTHROPIC_SCREENING_API_KEY: { ownerInput: 'OI-anthropic-workspaces', setByThisVersion: true },
  // The optional second key of each place (D-1155).
  ANTHROPIC_PIPELINE_API_KEY_2: { ownerInput: 'OI-anthropic-workspaces', setByThisVersion: true },
  ANTHROPIC_SCREENING_API_KEY_2: { ownerInput: 'OI-anthropic-workspaces', setByThisVersion: true },
  RESEND_WEBHOOK_SECRET: { ownerInput: 'OI-resend-webhook', setByThisVersion: true },
  EXPO_ACCESS_TOKEN: { ownerInput: 'OI-expo-push', setByThisVersion: true },
  ANDROID_CERT_FINGERPRINTS: { ownerInput: 'OI-play-fingerprint', setByThisVersion: true },
  APP_STORE_URL: { ownerInput: 'OI-store-records', setByThisVersion: true },
  PLAY_STORE_URL: { ownerInput: 'OI-store-records', setByThisVersion: true },
} as const satisfies Record<string, InputKeyRow>;

type InputKey = keyof typeof INPUT_KEY_ROWS;

/**
 * Every key of the inputs file, its owner input and whether this version writes it anywhere. The
 * flag is read as a boolean, not a literal: a later key enters as false until its milestone.
 */
export const INPUT_KEYS: Readonly<Record<InputKey, InputKeyRow>> = INPUT_KEY_ROWS;

function isInputKey(value: string): value is InputKey {
  return Object.hasOwn(INPUT_KEYS, value);
}

const PRINTABLE_KEY = /^[A-Z][A-Z0-9_]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOST = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`);

function isAddress(value: string): boolean {
  const at = value.indexOf('@');
  return (
    value.length <= 254 &&
    at > 0 &&
    at === value.lastIndexOf('@') &&
    at < value.length - 1 &&
    !/\s/.test(value)
  );
}

const oneLine = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !/[\r\n]/.test(value));

/** An absolute `https:` URL on one line with no white space: a store listing (D-167). */
const httpsUrl = z
  .string()
  .max(2048)
  .refine((value) => {
    if (/\s/.test(value) || !URL.canParse(value)) {
      return false;
    }
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname !== '';
  });

/**
 * The comma-separated SHA-256 fingerprints, normalised as the API reads them: each trimmed and
 * upper-cased, joined with `,` (D-166). A malformed list is an issue on the key, never its value.
 */
const certFingerprints = z
  .string()
  .max(4096)
  .transform((value, ctx) => {
    const parsed = parseAndroidCertFingerprints(value);
    if (parsed === null || parsed === 'malformed') {
      ctx.addIssue({ code: 'custom', message: 'malformed' });
      return z.NEVER;
    }
    return parsed.join(',');
  });

const REVIEW_PAIR_MESSAGE = 'REVIEW_SIGNIN_EMAILS and REVIEW_SIGNIN_CODE must be given together';
const APPLE_SET_MESSAGE =
  'APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY_FILE must be given together (OI-apple-identifiers)';
const WEB_CLIENT_MESSAGE = 'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID must be one of GOOGLE_CLIENT_IDS';
const CLAIMS_EMAIL_MESSAGE = 'CLAIMS_EMAIL is not an email address (OI-admin-emails)';
/** Messages that name keys only, printed as they are. */
const CROSS_KEY_MESSAGES: ReadonlySet<string> = new Set([
  REVIEW_PAIR_MESSAGE,
  APPLE_SET_MESSAGE,
  WEB_CLIENT_MESSAGE,
  CLAIMS_EMAIL_MESSAGE,
]);
const APPLE_KEYS = ['APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY_FILE'] as const;
// One OAuth client id: no comma and no white space.
const CLIENT_ID = '[^,\\s]+';

export const InputsFileSchema = z
  .strictObject({
    RAILWAY_PROJECT_ID: z.string().regex(UUID).optional(),
    // The workspace's id or name, passed to `railway init --workspace` (D-831).
    RAILWAY_WORKSPACE: oneLine.optional(),
    MAIL_HOST: z.string().regex(HOST).optional(),
    ADMIN_EMAILS: z
      .string()
      .max(5200)
      .refine((value) => {
        const list = value.split(',').map((item) => item.trim());
        return list.length >= 1 && list.length <= 20 && list.every(isAddress);
      })
      .optional(),
    RESEND_API_KEY: z.string().min(1).max(512).regex(/^\S+$/).optional(),
    BACKUP_PUBLIC_KEY_FILE: oneLine.optional(),
    CLAIMS_EMAIL: z.string().refine(isAddress, { message: CLAIMS_EMAIL_MESSAGE }).optional(),
    APPLE_TEAM_ID: oneLine.optional(),
    APPLE_KEY_ID: oneLine.optional(),
    APPLE_PRIVATE_KEY_FILE: oneLine.optional(),
    GOOGLE_CLIENT_IDS: z
      .string()
      .max(4096)
      .regex(new RegExp(`^${CLIENT_ID}(?:,${CLIENT_ID})*$`))
      .optional(),
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: z
      .string()
      .max(512)
      .regex(new RegExp(`^${CLIENT_ID}$`))
      .optional(),
    REVIEW_SIGNIN_EMAILS: oneLine.optional(),
    REVIEW_SIGNIN_CODE: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    APP_SECRET_PREVIOUS: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    GEO_API_KEY: oneLine.optional(),
    FEC_API_KEY: oneLine.optional(),
    ANTHROPIC_PIPELINE_API_KEY: oneLine.optional(),
    // Printable, no space, as the worker reads it; set on the worker as ANTHROPIC_API_KEY (D-283).
    ANTHROPIC_SCREENING_API_KEY: z
      .string()
      .regex(/^[\x21-\x7E]{20,512}$/)
      .optional(),
    ANTHROPIC_PIPELINE_API_KEY_2: oneLine.optional(),
    ANTHROPIC_SCREENING_API_KEY_2: z
      .string()
      .regex(/^[\x21-\x7E]{20,512}$/)
      .optional(),
    // The signing secret Resend shows for a webhook: `whsec_` and base64, as the API reads it.
    RESEND_WEBHOOK_SECRET: z
      .string()
      .regex(/^whsec_[A-Za-z0-9+/]{20,200}={0,2}$/)
      .optional(),
    // Printable, no space, as the worker reads it.
    EXPO_ACCESS_TOKEN: z
      .string()
      .regex(/^[\x21-\x7E]{16,512}$/)
      .optional(),
    ANDROID_CERT_FINGERPRINTS: certFingerprints.optional(),
    APP_STORE_URL: httpsUrl.optional(),
    PLAY_STORE_URL: httpsUrl.optional(),
  })
  .superRefine((inputs, ctx) => {
    if ((inputs.REVIEW_SIGNIN_EMAILS === undefined) !== (inputs.REVIEW_SIGNIN_CODE === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['REVIEW_SIGNIN_EMAILS'],
        message: REVIEW_PAIR_MESSAGE,
      });
    }
    const appleGiven = APPLE_KEYS.filter((key) => inputs[key] !== undefined).length;
    if (appleGiven !== 0 && appleGiven !== APPLE_KEYS.length) {
      ctx.addIssue({ code: 'custom', path: ['APPLE_TEAM_ID'], message: APPLE_SET_MESSAGE });
    }
    const web = inputs.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    if (web !== undefined && !(inputs.GOOGLE_CLIENT_IDS?.split(',') ?? []).includes(web)) {
      ctx.addIssue({
        code: 'custom',
        path: ['EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID'],
        message: WEB_CLIENT_MESSAGE,
      });
    }
  });

export type Inputs = z.infer<typeof InputsFileSchema>;

function unquote(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    if ((first === '"' || first === "'") && value.endsWith(first)) {
      return value.slice(1, -1);
    }
  }
  return value;
}

/** Parses `.env.railway.<env>`; throws InputsFileError naming keys (or a line number), never values. */
export function parseInputsFile(text: string): Inputs {
  const values: Record<string, string> = {};
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (match === null) {
      throw new InputsFileError(`inputs file line ${String(index + 1)} is not KEY=value`);
    }
    const key = match[1] ?? '';
    if (!isInputKey(key)) {
      // Only a name shaped like a key is printed: a wrapped or swapped line could hold a value.
      throw new InputsFileError(
        PRINTABLE_KEY.test(key)
          ? `inputs file: unknown key ${key}`
          : `inputs file line ${String(index + 1)} has an unknown key`,
      );
    }
    if (seen.has(key)) {
      throw new InputsFileError(`inputs file: ${key} is given twice`);
    }
    seen.add(key);
    const value = unquote((match[2] ?? '').trim());
    // An empty project id is the line the first run leaves for it to fill in (D-849).
    if (key === 'RAILWAY_PROJECT_ID' && value === '') {
      continue;
    }
    values[key] = value;
  }
  const parsed = InputsFileSchema.safeParse(values);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => {
      if (CROSS_KEY_MESSAGES.has(issue.message)) {
        return issue.message;
      }
      return `${String(issue.path[0] ?? 'a key')} is not valid`;
    });
    throw new InputsFileError(`inputs file: ${[...new Set(problems)].join('; ')}`);
  }
  return parsed.data;
}

// ---------------------------------------------------------------------------------------------
// Pure helpers.

/** The SCRAM-SHA-256 StoredKey and ServerKey of a password (RFC 7677; PC9-02). */
export function scramKeys(
  password: string,
  salt: Buffer,
  iterations: number,
): { storedKey: Buffer; serverKey: Buffer } {
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  return {
    storedKey: createHash('sha256').update(clientKey).digest(),
    serverKey: createHmac('sha256', salted).update('Server Key').digest(),
  };
}

/** A PostgreSQL SCRAM-SHA-256 verifier; 16 random salt bytes and 4096 iterations by default. */
export function scramVerifier(password: string, salt?: Buffer, iterations?: number): string {
  const saltBytes = salt ?? cryptoRandomBytes(16);
  const rounds = iterations ?? 4096;
  const { storedKey, serverKey } = scramKeys(password, saltBytes, rounds);
  return `SCRAM-SHA-256$${String(rounds)}:${saltBytes.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

type DbRole = 'api' | 'worker' | 'backup' | 'admin';

const ROLE_MARKERS: Record<DbRole, string> = {
  api: '{{API_VERIFIER}}',
  worker: '{{WORKER_VERIFIER}}',
  backup: '{{BACKUP_VERIFIER}}',
  admin: '{{ADMIN_VERIFIER}}',
};

const ROLE_NAMES: Record<DbRole, string> = {
  api: 'app_api',
  worker: 'app_worker',
  backup: 'app_backup',
  admin: 'app_admin',
};

const ROLE_PASSWORD_KEYS: Record<DbRole, string> = {
  api: 'API_DB_PASSWORD',
  worker: 'WORKER_DB_PASSWORD',
  backup: 'BACKUP_DB_PASSWORD',
  admin: 'ADMIN_DB_PASSWORD',
};

const DB_ROLES: readonly DbRole[] = ['api', 'worker', 'backup', 'admin'];

function fillSomeMarkers(sql: string, verifiers: Partial<Record<DbRole, string>>): string {
  let out = sql;
  for (const role of DB_ROLES) {
    const value = verifiers[role];
    if (value === undefined) {
      continue;
    }
    const marker = ROLE_MARKERS[role];
    if (!out.includes(marker)) {
      throw new StepError(`roles.sql has no ${marker}`);
    }
    if (/['\\\r\n]/.test(value) || value.includes('{{')) {
      throw new StepError(`the value for ${marker} contains a character it must not contain`);
    }
    out = out.split(marker).join(value);
  }
  if (out.includes('{{')) {
    throw new StepError('roles.sql still holds a {{ marker after replacement');
  }
  return out;
}

/** Replaces the four verifier markers of roles.sql; throws naming the marker, never the value. */
export function fillRoleMarkers(
  sql: string,
  verifiers: { api: string; worker: string; backup: string; admin: string },
): string {
  return fillSomeMarkers(sql, verifiers);
}

/** Removes ` password '{{<ROLE>_VERIFIER}}'` from each named role's `alter role` line. */
export function stripRolePasswords(sql: string, roles: readonly DbRole[]): string {
  let out = sql;
  for (const role of roles) {
    out = out.split(` password '${ROLE_MARKERS[role]}'`).join('');
  }
  return out;
}

/** The sender of every email: `<display name> <login@<mail host>>` (PC9-11). */
export function composeEmailFrom(displayName: string, mailHost: string): string {
  return `${displayName} <login@${mailHost}>`;
}

/**
 * The origins the media bucket's CORS rule allows: the environment's site and admin hosts, and the
 * local web origin on staging only (D-143, D-798).
 */
export function mediaCorsOrigins(
  env: EnvName,
  host: string | null,
  adminHost: string | null,
): string[] {
  if (host === null) {
    throw new Error(`brand.json: variants.${env}.host is not set`);
  }
  const origins = [`https://${host}`];
  if (adminHost !== null) {
    origins.push(`https://${adminHost}`);
  }
  if (env === 'staging') {
    origins.push('http://localhost:8081');
  }
  return origins;
}

type OwnerValueService = 'api' | 'worker' | 'admin' | 'backup';

export type OwnerValueTarget = {
  /** The Railway variable step 6 sets. */
  readonly variable: string;
  readonly services: readonly OwnerValueService[];
  /** The inputs-file key it comes from. */
  readonly source: InputKey;
  /** The key's value itself, the contents of the file it names, or composed from it. */
  readonly from: 'value' | 'file' | 'composed';
  readonly sealed: boolean;
  /** The owner inputs that give it; none for a value set only for a rotation. */
  readonly ownerInputs: readonly string[];
};

/** Where step 6 puts each owner value (OPS-vars); step 5 seals the rows marked sealed. */
export const OWNER_VALUE_TARGETS = [
  {
    variable: 'RESEND_API_KEY',
    services: ['api', 'worker', 'admin'],
    source: 'RESEND_API_KEY',
    from: 'value',
    sealed: true,
    ownerInputs: ['OI-resend'],
  },
  {
    variable: 'EMAIL_FROM',
    services: ['api', 'worker', 'admin'],
    source: 'MAIL_HOST',
    from: 'composed',
    sealed: false,
    ownerInputs: ['OI-resend', 'OI-domain'],
  },
  {
    variable: 'ADMIN_EMAILS',
    services: ['api', 'worker', 'admin'],
    source: 'ADMIN_EMAILS',
    from: 'value',
    sealed: false,
    ownerInputs: ['OI-admin-emails'],
  },
  {
    // D-798; the admin claim screen shows it (D-801).
    variable: 'CLAIMS_EMAIL',
    services: ['api', 'admin'],
    source: 'CLAIMS_EMAIL',
    from: 'value',
    sealed: false,
    ownerInputs: ['OI-admin-emails'],
  },
  {
    variable: 'BACKUP_PUBLIC_KEY',
    services: ['backup'],
    source: 'BACKUP_PUBLIC_KEY_FILE',
    from: 'file',
    sealed: false,
    ownerInputs: ['OI-backup-key'],
  },
  {
    variable: 'APPLE_TEAM_ID',
    services: ['api', 'worker'],
    source: 'APPLE_TEAM_ID',
    from: 'value',
    sealed: false,
    ownerInputs: ['OI-apple-identifiers'],
  },
  {
    variable: 'APPLE_KEY_ID',
    services: ['api', 'worker'],
    source: 'APPLE_KEY_ID',
    from: 'value',
    sealed: false,
    ownerInputs: ['OI-apple-identifiers'],
  },
  {
    variable: 'APPLE_PRIVATE_KEY',
    services: ['api', 'worker'],
    source: 'APPLE_PRIVATE_KEY_FILE',
    from: 'file',
    sealed: true,
    ownerInputs: ['OI-apple-identifiers'],
  },
  {
    variable: 'GOOGLE_CLIENT_IDS',
    services: ['api'],
    source: 'GOOGLE_CLIENT_IDS',
    from: 'value',
    sealed: false,
    ownerInputs: ['OI-google-oauth'],
  },
  {
    variable: 'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID',
    services: ['api'],
    source: 'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID',
    from: 'value',
    sealed: false,
    ownerInputs: ['OI-google-oauth'],
  },
  {
    variable: 'REVIEW_SIGNIN_EMAILS',
    services: ['api'],
    source: 'REVIEW_SIGNIN_EMAILS',
    from: 'value',
    sealed: false,
    ownerInputs: ['OI-store-submission'],
  },
  {
    variable: 'REVIEW_SIGNIN_CODE',
    services: ['api'],
    source: 'REVIEW_SIGNIN_CODE',
    from: 'value',
    sealed: true,
    ownerInputs: ['OI-store-submission'],
  },
  {
    variable: 'APP_SECRET_PREVIOUS',
    services: ['api', 'worker', 'admin'],
    source: 'APP_SECRET_PREVIOUS',
    from: 'value',
    sealed: true,
    ownerInputs: [],
  },
  {
    variable: 'GEO_API_KEY',
    services: ['api'],
    source: 'GEO_API_KEY',
    from: 'value',
    sealed: true,
    ownerInputs: ['OI-geoapify'],
  },
  {
    variable: 'RESEND_WEBHOOK_SECRET',
    services: ['api'],
    source: 'RESEND_WEBHOOK_SECRET',
    from: 'value',
    sealed: true,
    ownerInputs: ['OI-resend-webhook'],
  },
  {
    variable: 'EXPO_ACCESS_TOKEN',
    services: ['worker'],
    source: 'EXPO_ACCESS_TOKEN',
    from: 'value',
    sealed: true,
    ownerInputs: ['OI-expo-push'],
  },
  {
    // The screening workspace's key; the pipeline's key never reaches Railway (D-283).
    variable: 'ANTHROPIC_API_KEY',
    services: ['worker'],
    source: 'ANTHROPIC_SCREENING_API_KEY',
    from: 'value',
    sealed: true,
    ownerInputs: ['OI-anthropic-workspaces'],
  },
  {
    // The optional second key, asked when the other one is refused for money (D-1155).
    variable: 'ANTHROPIC_API_KEY_2',
    services: ['worker'],
    source: 'ANTHROPIC_SCREENING_API_KEY_2',
    from: 'value',
    sealed: true,
    ownerInputs: ['OI-anthropic-workspaces'],
  },
  {
    // The link files and the go host (D-166); the web build reads the store pair by reference.
    variable: 'ANDROID_CERT_FINGERPRINTS',
    services: ['api'],
    source: 'ANDROID_CERT_FINGERPRINTS',
    from: 'value',
    sealed: false,
    ownerInputs: ['OI-play-fingerprint'],
  },
  {
    variable: 'APP_STORE_URL',
    services: ['api'],
    source: 'APP_STORE_URL',
    from: 'value',
    sealed: false,
    ownerInputs: ['OI-store-records'],
  },
  {
    variable: 'PLAY_STORE_URL',
    services: ['api'],
    source: 'PLAY_STORE_URL',
    from: 'value',
    sealed: false,
    ownerInputs: ['OI-store-records'],
  },
] as const satisfies readonly OwnerValueTarget[];

type OwnerValueRow = (typeof OWNER_VALUE_TARGETS)[number];

// Staging's review pair holds the perf and load accounts, which are not an owner input there.
const REVIEW_SOURCES: ReadonlySet<InputKey> = new Set([
  'REVIEW_SIGNIN_EMAILS',
  'REVIEW_SIGNIN_CODE',
]);
const STAGING_REVIEW_LABEL = 'the perf account, not an owner input on staging';
const STAGING_REVIEW_SKIP =
  'REVIEW_SIGNIN_EMAILS: staging needs the perf account; write REVIEW_SIGNIN_EMAILS=perf_01@example.test and a six-digit REVIEW_SIGNIN_CODE into .env.railway.staging (RB-infra)';

/** What a skipped or absent owner value is waiting on, named by id, never by value. */
function waitingOn(env: EnvName, source: InputKey, ownerInputs: readonly string[]): string {
  if (env === 'staging' && REVIEW_SOURCES.has(source)) {
    return STAGING_REVIEW_LABEL;
  }
  return ownerInputs.length === 0 ? 'rotation only' : ownerInputs.join(', ');
}

/** The variables a person seals in the dashboard once they are set (OPS-vars). */
export const SEALED: readonly { service: string; key: string }[] = [
  { service: 'postgres', key: 'POSTGRES_PASSWORD' },
  { service: 'postgres', key: 'API_DB_PASSWORD' },
  { service: 'postgres', key: 'WORKER_DB_PASSWORD' },
  { service: 'postgres', key: 'BACKUP_DB_PASSWORD' },
  { service: 'postgres', key: 'ADMIN_DB_PASSWORD' },
  { service: 'api', key: 'APP_SECRET' },
  { service: 'worker', key: 'APP_SECRET' },
  { service: 'admin', key: 'APP_SECRET' },
  { service: 'api', key: 'KEY_LOG_NAME_SECRET' },
  { service: 'worker', key: 'KEY_LOG_NAME_SECRET' },
  { service: 'worker', key: 'KEY_LOG_SIGNING_KEY' },
  { service: 'worker', key: 'KEY_LOG_DB_PASSWORD' },
  { service: 'api', key: 'CHAT_STORE_KEYS' },
  ...OWNER_VALUE_TARGETS.filter((row) => row.sealed).flatMap((row) =>
    row.services.map((service) => ({ service, key: row.variable })),
  ),
];

export const ENV_NAMES = {
  staging: { tokenSecret: 'RAILWAY_TOKEN_STAGING', readyVariable: 'RAILWAY_STAGING_READY' },
  production: {
    tokenSecret: 'RAILWAY_TOKEN_PRODUCTION',
    readyVariable: 'RAILWAY_PRODUCTION_READY',
  },
} as const;

/** The repository variable that switches an environment's workflow jobs on (PC9-42). */
export function readyVariable(
  env: RailwayEnvironment,
): 'RAILWAY_STAGING_READY' | 'RAILWAY_PRODUCTION_READY' {
  return ENV_NAMES[env].readyVariable;
}

/** The GitHub secret holding an environment's Railway project token (OPS-gh-secrets). */
export function projectTokenSecret(
  env: RailwayEnvironment,
): 'RAILWAY_TOKEN_STAGING' | 'RAILWAY_TOKEN_PRODUCTION' {
  return ENV_NAMES[env].tokenSecret;
}

/** An inputs-file key an environment is never created without, and the owner input giving it. */
export interface RequiredInput {
  readonly key: string;
  readonly ownerInput: string;
}

function required(key: InputKey): RequiredInput {
  return { key, ownerInput: INPUT_KEYS[key].ownerInput };
}

/** The inputs an environment is never created without (D-557). */
export const ENVIRONMENT_INPUTS: readonly RequiredInput[] = [
  required('MAIL_HOST'),
  required('ADMIN_EMAILS'),
  required('RESEND_API_KEY'),
  required('BACKUP_PUBLIC_KEY_FILE'),
];

/** Production adds the project id and the two keys its code requires (D-557). */
export const PRODUCTION_INPUTS: readonly RequiredInput[] = [
  required('RAILWAY_PROJECT_ID'),
  ...ENVIRONMENT_INPUTS,
  required('EXPO_ACCESS_TOKEN'),
  required('ANTHROPIC_SCREENING_API_KEY'),
];

/** The required inputs whose value is absent or empty, in table order. */
export function missingInputs(
  env: RailwayEnvironment,
  inputs: Readonly<Record<string, string | undefined>>,
): readonly RequiredInput[] {
  const table = env === 'production' ? PRODUCTION_INPUTS : ENVIRONMENT_INPUTS;
  return table.filter((input) => {
    const value = inputs[input.key];
    return value === undefined || value === '';
  });
}

/** Keys whose value must differ between the environments (PC9-37, PC9-04; CTL-31). */
export const SEPARATE_PER_ENVIRONMENT = [
  'RESEND_API_KEY',
  'EXPO_ACCESS_TOKEN',
  'BACKUP_PUBLIC_KEY_FILE',
] as const;

/**
 * The keys production gives the same value as staging, in the order of SEPARATE_PER_ENVIRONMENT;
 * the key file is compared by its trimmed contents, not its path. Never returns a value.
 */
export function reusedStagingValues(
  production: Readonly<Record<string, string | undefined>>,
  staging: Readonly<Record<string, string | undefined>> | null,
  readText: (path: string) => string,
): readonly string[] {
  if (staging === null) {
    return [];
  }
  const contents = (path: string): string | null => {
    try {
      return readText(path).trim();
    } catch {
      return null;
    }
  };
  return SEPARATE_PER_ENVIRONMENT.filter((key) => {
    const ours = production[key];
    const theirs = staging[key];
    if (ours === undefined || theirs === undefined || ours === '' || theirs === '') {
      return false;
    }
    if (key === 'BACKUP_PUBLIC_KEY_FILE') {
      const text = contents(ours);
      return text !== null && text === contents(theirs);
    }
    return ours === theirs;
  });
}

/** Everything step 12 writes to the `production` GitHub Environment, by name (OPS-gh-secrets). */
export const PRODUCTION_GITHUB_VALUES = {
  secrets: [
    'RAILWAY_TOKEN_PRODUCTION',
    'DATA_ACCESS_KEY_ID',
    'DATA_SECRET_ACCESS_KEY',
    'HOME_DATA_ACCESS_KEY_ID',
    'HOME_DATA_SECRET_ACCESS_KEY',
  ],
  variables: [
    'DATA_BUCKET',
    'DATA_ENDPOINT',
    'DATA_REGION',
    'HOME_DATA_BUCKET',
    'HOME_DATA_ENDPOINT',
    'HOME_DATA_REGION',
  ],
} as const;

/**
 * Whether step 2 deletes the default environment `production`: only in a staging run that created
 * `staging` itself, and only while `production` holds no service (null: no `production` exists).
 */
export function deletesDefaultEnvironment(state: {
  readonly env: RailwayEnvironment;
  readonly createdStagingThisRun: boolean;
  readonly productionHoldsService: boolean | null;
}): boolean {
  return (
    state.env === 'staging' && state.createdStagingThisRun && state.productionHoldsService === false
  );
}

/** Where step 4 records the values it generates; each environment has its own file (PC9-18). */
export function generatedSecretsPath(env: RailwayEnvironment, home: string, slug: string): string {
  return join(home, '.config', slug, `secrets-${env}.json`);
}

/**
 * The environments whose `data` bucket values step 12 copies into their GitHub Environment, for
 * the pipeline workflows (D-133). Each run copies its own environment's values; a production run
 * also copies the home's (HOME_DATA_COPIES).
 */
export const DATA_COPY_ENVIRONMENTS = ['staging', 'production'] as const;

type DataCopy = { name: string; kind: 'variable' | 'secret'; value: keyof BucketCredentials };

/** The `data` bucket values step 12 copies: plain variables first, then the two keys as secrets. */
const DATA_COPIES: readonly DataCopy[] = [
  { name: 'DATA_BUCKET', kind: 'variable', value: 'bucket' },
  { name: 'DATA_ENDPOINT', kind: 'variable', value: 'endpoint' },
  { name: 'DATA_REGION', kind: 'variable', value: 'region' },
  { name: 'DATA_ACCESS_KEY_ID', kind: 'secret', value: 'accessKeyId' },
  { name: 'DATA_SECRET_ACCESS_KEY', kind: 'secret', value: 'secretAccessKey' },
];

/** The environment whose `data` bucket is the pipeline's home (PIPE-bucket-layout). */
const HOME_ENVIRONMENT = 'staging';

/**
 * The home bucket's values, for production's GitHub Environment only: its promote jobs read the
 * finished edition there, and its pull jobs write production's report exports into it
 * (PIPE-promote). Railway has one read-write key pair for each bucket and environment.
 */
const HOME_DATA_COPIES: readonly DataCopy[] = DATA_COPIES.map((copy) => ({
  ...copy,
  name: `HOME_${copy.name}`,
}));

/** Fields OPS-check-iac-fields moved out of railway.ts; step 10 sets each with the CLI. */
export const IAC_FIELD_FALLBACKS: readonly { service: string; path: string; value: string }[] = [];

// ---------------------------------------------------------------------------------------------
// Running.

export type BucketCredentials = {
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export type BootstrapIo = {
  readonly repoRoot: string;
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly out: (line: string) => void;
  readonly prompt?: (question: string, options: { hidden: boolean }) => Promise<string | null>;
  readonly randomBytes?: (size: number) => Buffer;
  readonly createS3?: (credentials: BucketCredentials) => S3Client;
  readonly fetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
};

type Tool = 'railway' | 'gh';
type CliResult = { code: number; stdout: string; stderr: string };
type Outcome = 'ok' | 'skip' | 'owner-check' | 'fail';

type Ctx = {
  readonly args: BootstrapArgs;
  readonly io: BootstrapIo;
  readonly variant: BrandVariant;
  readonly prompt: (question: string, options: { hidden: boolean }) => Promise<string | null>;
  readonly randomBytes: (size: number) => Buffer;
  readonly createS3: (credentials: BucketCredentials) => S3Client;
  readonly fetch: typeof fetch;
  readonly sleep: (ms: number) => Promise<void>;
  inputs: Inputs;
  publicKeyPem: string | null;
  /** The contents of APPLE_PRIVATE_KEY_FILE, read and checked by preflight. */
  applePrivateKeyPem: string | null;
  /** Values generated in this run, by variable name (one APP_SECRET for the three services). */
  readonly generated: Map<string, string>;
  /** Values set on Railway in this run, by `<service>/<KEY>`. */
  readonly setInRun: Map<string, string>;
  readonly ownerChecks: string[];
  corsVerified: boolean;
  limitsVerified: boolean;
  readyVariableSet: boolean;
  /** Step 12 passed the project token to GitHub in this run (in a dry run: printed the command). */
  tokenSetInRun: boolean;
  /** Step 12 set the five `data` values in the GitHub Environment in this run. */
  dataValuesSet: boolean;
  /** Step 12 set the five values of the pipeline's home in production's GitHub Environment. */
  homeValuesSet: boolean;
  /** Step 12 found no `GOOGLE_SERVICES_JSON` secret in the staging GitHub Environment. */
  firebaseSecretAbsent: boolean;
  /** The staging values of step 12 the GitHub Environment holds after this run, by name. */
  readonly githubValues: Map<StagingGithubName, 'set' | 'skipped'>;
  /** Set by the first run's `environment` step: the project was created and the run ends. */
  stopRun: boolean;
  /** What to do before running again, set by a step that fails and knows the likely cause. */
  failHint: string | null;
  /** The command to run next after a run that did not fail, when one is needed (D-840). */
  nextNote: string | null;
};

class StepPrinter {
  failed = false;
  private readonly ctx: Ctx;
  private readonly step: StepName;

  constructor(ctx: Ctx, step: StepName) {
    this.ctx = ctx;
    this.step = step;
  }

  line(outcome: Outcome, detail: string): void {
    if (outcome === 'fail') {
      this.failed = true;
    }
    if (outcome === 'owner-check') {
      this.ctx.ownerChecks.push(detail);
    }
    this.ctx.io.out(`${this.step} ${outcome} ${detail}`);
  }
}

/** The command that runs the bootstrap again for this environment, with `--only <step>` when given. */
function bootstrapCommand(ctx: Ctx, only: StepName | null): string {
  const parts = ['pnpm exec tsx scripts/railway-bootstrap.ts', '--env', ctx.args.env];
  if (only !== null) {
    parts.push('--only', only);
  }
  if (ctx.args.dbService !== 'postgres') {
    parts.push('--db-service', ctx.args.dbService);
  }
  if (ctx.args.dryRun) {
    parts.push('--dry-run');
  }
  return parts.join(' ');
}

// The CLI refuses `redeploy` while the newest deployment is still building or deploying.
function waitHint(ctx: Ctx, service: string): string {
  return `wait until pnpm exec railway deployment list --service ${service} --environment ${ctx.args.env} shows no ${service} deployment building or deploying (the CLI refuses a redeploy until then)`;
}

function plainEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined) {
      result[name] = value;
    }
  }
  return result;
}

function spawnTool(
  ctx: Ctx,
  tool: Tool,
  args: readonly string[],
  stdin?: string,
): Promise<CliResult> {
  return new Promise((resolvePromise) => {
    const child = spawn(tool, args, {
      shell: false,
      cwd: ctx.io.repoRoot,
      env: plainEnv(ctx.io.env),
      stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', () => {
      resolvePromise({ code: 127, stdout: '', stderr: '' });
    });
    child.on('close', (code) => {
      resolvePromise({
        code: code ?? 1,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
    if (stdin !== undefined && child.stdin !== null) {
      child.stdin.on('error', () => undefined);
      child.stdin.end(stdin);
    }
  });
}

// The names of staging's GitHub variables, without a value.
const STAGING_VARIABLE_NAMES = ['variable', 'list', '--env', 'staging', '--json', 'name'] as const;

/**
 * The only commands a dry run runs: they change nothing on Railway or GitHub and return no value.
 * The link changes only this machine's CLI link, and the environment list and the names of
 * staging's variables let the dry run take the branch a real run would.
 */
function runsInDryRun(tool: Tool, args: readonly string[]): boolean {
  const [first, second] = args;
  if (tool === 'gh') {
    return (
      (args.length === 2 && first === 'auth' && second === 'status') ||
      args.join(' ') === STAGING_VARIABLE_NAMES.join(' ')
    );
  }
  return (
    (args.length === 1 && (first === '--version' || first === 'whoami')) ||
    first === 'link' ||
    (first === 'environment' && second === 'list')
  );
}

/**
 * The one way this script runs a CLI: no shell, `io.env`. A dry run prints every other command,
 * a read included (a credential or a variable value is never fetched), and answers it empty.
 */
async function cli(
  ctx: Ctx,
  tool: Tool,
  args: readonly string[],
  options: { stdin?: string; mutating: boolean },
): Promise<CliResult> {
  const mutating = options.mutating || (tool === 'railway' && args[0] === 'ssh');
  if (ctx.args.dryRun && (mutating || !runsInDryRun(tool, args))) {
    const suffix = options.stdin === undefined ? '' : ' (stdin <redacted>)';
    ctx.io.out(`dry-run ${tool} ${args.join(' ')}${suffix}`);
    return { code: 0, stdout: '', stderr: '' };
  }
  return spawnTool(ctx, tool, args, options.stdin);
}

function parseJson<T>(schema: z.ZodType<T>, text: string): T | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// Lenient shapes of the CLI's JSON: extra fields are ignored, a changed shape is "unexpected output".
const NamedArray = z.array(z.looseObject({ name: z.string() }));
const VariableEntries = z.array(
  z.looseObject({ name: z.string().optional(), key: z.string().optional(), value: z.unknown() }),
);
const VariableMap = z.record(z.string(), z.unknown());
const DeploymentList = z.array(
  z.looseObject({
    status: z.string(),
    id: z.string().optional(),
    createdAt: z.string().optional(),
  }),
);
const ProjectCreated = z.looseObject({
  id: z.string().optional(),
  projectId: z.string().optional(),
  project: z.looseObject({ id: z.string() }).optional(),
});
const LooseRecord = z.record(z.string(), z.unknown());

/** Names listed on a service, each with its readable value or null when withheld (sealed). */
type VariableList = Map<string, string | null>;

function readable(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function toVariableList(text: string): VariableList | null {
  const entries = parseJson(VariableEntries, text);
  if (entries !== null) {
    const list: VariableList = new Map();
    for (const entry of entries) {
      const name = entry.name ?? entry.key;
      if (name === undefined) {
        return null;
      }
      list.set(name, readable(entry.value));
    }
    return list;
  }
  const map = parseJson(VariableMap, text);
  if (map === null) {
    return null;
  }
  return new Map(Object.entries(map).map(([name, value]) => [name, readable(value)]));
}

async function readVariables(
  ctx: Ctx,
  out: StepPrinter,
  service: string,
): Promise<VariableList | null> {
  const args = ['variable', 'list', '--service', service, '--environment', ctx.args.env, '--json'];
  const result = await cli(ctx, 'railway', args, { mutating: false });
  if (ctx.args.dryRun) {
    // Printed, not run: a dry run reads no value and takes every name as absent.
    return new Map();
  }
  if (result.code !== 0) {
    out.line('fail', `variable list --service ${service}: exit ${String(result.code)}`);
    return null;
  }
  const list = toVariableList(result.stdout);
  if (list === null) {
    out.line('fail', `variable list --service ${service}: unexpected output`);
  }
  return list;
}

async function setVariable(
  ctx: Ctx,
  out: StepPrinter,
  service: string,
  key: string,
  value: string,
): Promise<boolean> {
  const args = [
    'variable',
    'set',
    key,
    '--stdin',
    '--service',
    service,
    '--environment',
    ctx.args.env,
    '--skip-deploys',
  ];
  const result = await cli(ctx, 'railway', args, { stdin: value, mutating: true });
  if (result.code !== 0) {
    out.line('fail', `variable set ${key} on ${service}: exit ${String(result.code)}`);
    return false;
  }
  ctx.setInRun.set(`${service}/${key}`, value);
  return true;
}

type Deployment = { status: string; id: string | null; createdAt: string | null };

async function readDeployments(
  ctx: Ctx,
  service: string,
  extra: readonly string[] = [],
): Promise<Deployment[] | null> {
  const args = [
    'deployment',
    'list',
    '--service',
    service,
    '--environment',
    ctx.args.env,
    '--json',
    ...extra,
  ];
  const result = await cli(ctx, 'railway', args, { mutating: false });
  if (ctx.args.dryRun) {
    // Printed, not run: a dry run takes the service as never deployed.
    return [];
  }
  if (result.code !== 0) {
    return null;
  }
  const list = parseJson(DeploymentList, result.stdout);
  if (list === null) {
    return null;
  }
  return list.map((item) => ({
    status: item.status.toUpperCase(),
    id: item.id ?? null,
    createdAt: item.createdAt ?? null,
  }));
}

/** The newest deployment: by `createdAt` when every entry has one, otherwise the first listed. */
function newest(list: readonly Deployment[]): Deployment | null {
  if (list.length === 0) {
    return null;
  }
  if (list.every((item) => item.createdAt !== null)) {
    return (
      [...list].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))[0] ?? null
    );
  }
  return list[0] ?? null;
}

// A deployment made after `than`: a later `createdAt`, else another id; with neither, assumed so.
function isNewer(deployment: Deployment, than: Deployment): boolean {
  if (deployment.createdAt !== null && than.createdAt !== null) {
    return deployment.createdAt > than.createdAt;
  }
  if (deployment.id !== null && than.id !== null) {
    return deployment.id !== than.id;
  }
  return true;
}

function secretsFilePath(ctx: Ctx): string {
  return generatedSecretsPath(ctx.args.env, ctx.io.home, BRAND.slug);
}

function readSecretsFile(ctx: Ctx): Record<string, string> {
  const path = secretsFilePath(ctx);
  if (!existsSync(path)) {
    return {};
  }
  const parsed = parseJson(z.record(z.string(), z.string()), readFileSync(path, 'utf8'));
  if (parsed === null) {
    throw new StepError('the generated-secrets file cannot be read');
  }
  return parsed;
}

function writeSecretsFile(ctx: Ctx, values: ReadonlyMap<string, string>): void {
  const path = secretsFilePath(ctx);
  const folder = dirname(path);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  chmodSync(folder, 0o700);
  const merged = { ...readSecretsFile(ctx), ...Object.fromEntries(values) };
  writeFileSync(path, `${JSON.stringify(merged, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

function resolveKeyPath(ctx: Ctx, path: string): string {
  if (path.startsWith('~/')) {
    return join(ctx.io.home, path.slice(2));
  }
  return resolve(ctx.io.repoRoot, path);
}

// ---------------------------------------------------------------------------------------------
// Steps.

async function preflight(ctx: Ctx): Promise<boolean> {
  const out = new StepPrinter(ctx, 'preflight');
  const env = ctx.io.env;
  if (env.RAILWAY_TOKEN !== undefined && env.RAILWAY_API_TOKEN !== undefined) {
    out.line('fail', 'RAILWAY_TOKEN and RAILWAY_API_TOKEN are both set; unset RAILWAY_TOKEN');
    return false;
  }
  if (env.RAILWAY_API_TOKEN === undefined && !ctx.args.dryRun) {
    out.line('fail', 'RAILWAY_API_TOKEN is not set (OI-railway)');
    return false;
  }
  const version = await cli(ctx, 'railway', ['--version'], { mutating: false });
  if (version.code !== 0 || !version.stdout.includes('5.74.0')) {
    out.line('fail', 'the railway CLI is not 5.74.0');
  }
  const whoami = await cli(ctx, 'railway', ['whoami'], { mutating: false });
  if (whoami.code !== 0) {
    // A workspace or project token cannot run the CLI's `me` query (D-831).
    const hint =
      env.RAILWAY_API_TOKEN === undefined
        ? ''
        : '; RAILWAY_API_TOKEN may be a workspace or project token: use an account token created with "No workspace"';
    out.line('fail', `railway whoami: exit ${String(whoami.code)} (OI-railway)${hint}`);
  }
  const gh = await cli(ctx, 'gh', ['auth', 'status'], { mutating: false });
  if (gh.code !== 0) {
    out.line('fail', `gh auth status: exit ${String(gh.code)} (OI-github-actions)`);
  }
  const inputsPath = join(ctx.io.repoRoot, `.env.railway.${ctx.args.env}`);
  if (existsSync(inputsPath)) {
    try {
      ctx.inputs = parseInputsFile(readFileSync(inputsPath, 'utf8'));
    } catch (error) {
      if (!(error instanceof InputsFileError)) {
        throw error;
      }
      out.line('fail', error.message);
    }
  } else {
    out.line('skip', `no inputs file .env.railway.${ctx.args.env}`);
  }
  checkReviewAddresses(ctx, out);
  const keyFile = ctx.inputs.BACKUP_PUBLIC_KEY_FILE;
  if (keyFile !== undefined) {
    const pem = readPublicKey(resolveKeyPath(ctx, keyFile));
    if (pem === null) {
      out.line('fail', 'BACKUP_PUBLIC_KEY_FILE (OI-backup-key) is not an RSA 4096 public key file');
    } else {
      ctx.publicKeyPem = pem;
    }
  }
  const appleKeyFile = ctx.inputs.APPLE_PRIVATE_KEY_FILE;
  if (appleKeyFile !== undefined) {
    const pem = readApplePrivateKey(resolveKeyPath(ctx, appleKeyFile));
    if (pem === null) {
      out.line(
        'fail',
        'APPLE_PRIVATE_KEY_FILE (OI-apple-identifiers) is not a P-256 EC private key file',
      );
    } else {
      ctx.applePrivateKeyPem = pem;
    }
  }
  for (const key of Object.keys(ctx.inputs)) {
    if (isInputKey(key) && !INPUT_KEYS[key].setByThisVersion) {
      out.line(
        'skip',
        `${key} (${INPUT_KEYS[key].ownerInput}): not set by this version of the bootstrap`,
      );
    }
  }
  if (brandRepository() === null) {
    out.line('fail', 'brand.json: github.repository is not set');
  }
  if (ctx.variant.host === null) {
    out.line('fail', `brand.json: variants.${ctx.args.env}.host is not set (OI-domain)`);
  }
  if (ctx.variant.adminHost === null) {
    out.line('fail', `brand.json: variants.${ctx.args.env}.adminHost is not set (OI-domain)`);
  }
  if (ctx.args.env === 'production') {
    checkProductionInputs(ctx, out);
  }
  if (!out.failed) {
    out.line('ok', `ready for ${ctx.args.env}${ctx.args.dryRun ? ' (dry run)' : ''}`);
  }
  return !out.failed;
}

/**
 * Production's own preflight checks (D-557, PC9-11, CTL-31): every required input is given, the
 * mail host is the brand's one sending host, and no separate value is staging's. Each line names a
 * key and its owner input or plan choice, never a value.
 */
function checkProductionInputs(ctx: Ctx, out: StepPrinter): void {
  const file = `.env.railway.${ctx.args.env}`;
  for (const missing of missingInputs('production', ctx.inputs)) {
    out.line('fail', `${missing.key} missing from ${file} (${missing.ownerInput})`);
  }
  const given = ctx.inputs.MAIL_HOST;
  if (given !== undefined) {
    let expected: string | null;
    try {
      expected = mailHost();
    } catch {
      expected = null;
    }
    if (expected === null) {
      out.line('fail', 'brand.json: domain is not set (OI-domain)');
    } else if (given !== expected) {
      out.line('fail', 'MAIL_HOST is not mailHost() of brand.json (PC9-11)');
    }
  }
  const stagingPath = join(ctx.io.repoRoot, '.env.railway.staging');
  if (!existsSync(stagingPath)) {
    out.line('skip', 'reuse check skipped, no .env.railway.staging');
    return;
  }
  let staging: Inputs;
  try {
    staging = parseInputsFile(readFileSync(stagingPath, 'utf8'));
  } catch (error) {
    if (!(error instanceof InputsFileError)) {
      throw error;
    }
    out.line('fail', `.env.railway.staging: ${error.message}`);
    return;
  }
  const readText = (path: string): string => readFileSync(resolveKeyPath(ctx, path), 'utf8');
  for (const key of reusedStagingValues(ctx.inputs, staging, readText)) {
    const choice = key === 'BACKUP_PUBLIC_KEY_FILE' ? 'PC9-04' : 'PC9-37';
    out.line('fail', `${key} equals staging's value; production needs its own (${choice})`);
  }
}

/** The measurement account staging's review pair must hold (10 TC-32). */
export const PERF_ACCOUNT = 'perf_01@example.test';
// The fixture domain of the measurement accounts, which the API refuses on production (CTL-21).
const FIXTURE_DOMAIN = '@example.test';

/** Preflight's two rules for the review pair; neither line prints an address of the inputs file. */
function checkReviewAddresses(ctx: Ctx, out: StepPrinter): void {
  const listed = ctx.inputs.REVIEW_SIGNIN_EMAILS;
  if (listed === undefined) {
    return;
  }
  const addresses = listed.split(',').map((address) => address.trim().toLowerCase());
  if (ctx.args.env === 'staging' && !addresses.includes(PERF_ACCOUNT)) {
    out.line('fail', `REVIEW_SIGNIN_EMAILS on staging must include ${PERF_ACCOUNT} (TC-32)`);
  }
  if (
    ctx.args.env === 'production' &&
    addresses.some((address) => address.endsWith(FIXTURE_DOMAIN))
  ) {
    out.line('fail', 'REVIEW_SIGNIN_EMAILS on production holds a fixture address (CTL-21)');
  }
}

/** `github.repository` of brand.json, read as the nullable value the owner may not have given. */
function brandRepository(): string | null {
  return BRAND.github.repository;
}

/** The PEM text of an RSA 4096 public key file, or null; a private key file is refused. */
function readPublicKey(path: string): string | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  if (!text.includes('-----BEGIN PUBLIC KEY-----') || text.includes('PRIVATE KEY')) {
    return null;
  }
  try {
    const key = createPublicKey(text);
    if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails?.modulusLength !== 4096) {
      return null;
    }
  } catch {
    return null;
  }
  return text;
}

/** The PEM text of a Sign in with Apple key (`.p8`): an EC private key on the P-256 curve, or null. */
function readApplePrivateKey(path: string): string | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  try {
    const key = createPrivateKey(text);
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      return null;
    }
  } catch {
    return null;
  }
  return text;
}

/** Environment entries from a list, `{ environments: [...] }` or `{ environments: { edges: [{ node }] } }`. */
function environmentsOf(value: unknown): Record<string, unknown>[] | null {
  let list: unknown = value;
  const outer = LooseRecord.safeParse(value);
  if (!Array.isArray(value) && outer.success) {
    list = outer.data.environments ?? outer.data.edges;
    const inner = LooseRecord.safeParse(list);
    if (!Array.isArray(list) && inner.success) {
      list = inner.data.edges;
    }
  }
  if (!Array.isArray(list)) {
    return null;
  }
  const entries: Record<string, unknown>[] = [];
  for (const item of list) {
    const record = LooseRecord.safeParse(item);
    if (!record.success) {
      return null;
    }
    const node = LooseRecord.safeParse(record.data.node);
    entries.push(node.success ? node.data : record.data);
  }
  return entries;
}

function nameOf(environment: Record<string, unknown>): string | null {
  return typeof environment.name === 'string' ? environment.name : null;
}

/** How many services an environment entry holds, or null when the entry does not say. */
function serviceCount(environment: Record<string, unknown>): number | null {
  for (const field of ['serviceInstances', 'services']) {
    const value = environment[field];
    if (Array.isArray(value)) {
      return value.length;
    }
    const record = LooseRecord.safeParse(value);
    if (record.success && Array.isArray(record.data.edges)) {
      return record.data.edges.length;
    }
  }
  return null;
}

/** How many services `railway status` shows in one environment, or null when it does not say. */
async function statusServiceCount(
  ctx: Ctx,
  projectId: string,
  environment: string,
): Promise<number | null> {
  const status = await cli(
    ctx,
    'railway',
    ['status', '--project', projectId, '--environment', environment, '--json'],
    { mutating: false },
  );
  if (status.code !== 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(status.stdout);
  } catch {
    return null;
  }
  const environments = environmentsOf(parsed);
  const found = environments?.find((item) => nameOf(item) === environment);
  return found === undefined ? null : serviceCount(found);
}

async function productionServiceCount(
  ctx: Ctx,
  fromList: Record<string, unknown>,
  projectId: string,
): Promise<number | null> {
  return serviceCount(fromList) ?? statusServiceCount(ctx, projectId, 'production');
}

async function stepEnvironment(ctx: Ctx, out: StepPrinter): Promise<void> {
  const env = ctx.args.env;
  const projectId = ctx.inputs.RAILWAY_PROJECT_ID;
  if (projectId === undefined) {
    const workspace = ctx.inputs.RAILWAY_WORKSPACE;
    const init = await cli(
      ctx,
      'railway',
      [
        'init',
        '--name',
        BRAND.slug,
        ...(workspace === undefined ? [] : ['--workspace', workspace]),
        '--json',
      ],
      { mutating: true },
    );
    if (ctx.args.dryRun) {
      out.line(
        'ok',
        `dry-run: no project created; RAILWAY_PROJECT_ID is not in .env.railway.${env}`,
      );
      ctx.stopRun = true;
      return;
    }
    if (init.code !== 0) {
      const hint =
        workspace === undefined && /--workspace/.test(init.stderr)
          ? ': the account has more than one workspace; set RAILWAY_WORKSPACE in the inputs file'
          : '';
      out.line('fail', `railway init: exit ${String(init.code)}${hint}`);
      return;
    }
    const created = parseJson(ProjectCreated, init.stdout);
    const id = created?.id ?? created?.projectId ?? created?.project?.id;
    if (id === undefined || !UUID.test(id)) {
      out.line('fail', 'railway init: unexpected output');
      return;
    }
    out.line(
      'ok',
      `project created; add RAILWAY_PROJECT_ID=${id} to .env.railway.${env} and run again`,
    );
    ctx.stopRun = true;
    return;
  }
  // Linked by environment name: outside a terminal the CLI refuses a plain link once the project
  // holds two environments. The plain link answers while the project holds only one, which is the
  // case when the environment this run creates does not exist yet.
  const byName = await cli(ctx, 'railway', ['link', '--project', projectId, '--environment', env], {
    mutating: false,
  });
  if (byName.code !== 0) {
    const plain = await cli(ctx, 'railway', ['link', '--project', projectId], { mutating: false });
    if (plain.code !== 0) {
      out.line('fail', `railway link: exit ${String(plain.code)} (OI-railway)`);
      return;
    }
  }
  const listResult = await cli(ctx, 'railway', ['environment', 'list', '--json'], {
    mutating: false,
  });
  let listValue: unknown = null;
  try {
    listValue = JSON.parse(listResult.stdout);
  } catch {
    listValue = null;
  }
  const environments = listResult.code === 0 ? environmentsOf(listValue) : null;
  if (environments === null || environments.some((item) => nameOf(item) === null)) {
    out.line('fail', 'environment list: unexpected output');
    return;
  }
  if (environments.some((item) => nameOf(item) === env)) {
    // A production run reuses an environment that exists, the empty default one included.
    out.line('ok', env === 'production' ? 'production exists, reused' : `${env} exists`);
    return;
  }
  const missing = missingInputs(env, ctx.inputs);
  if (missing.length > 0) {
    const named = missing.map((input) => `${input.key} (${input.ownerInput})`).join(', ');
    out.line('fail', `environment not created: missing ${named}`);
    return;
  }
  const created = await cli(ctx, 'railway', ['environment', 'new', env], { mutating: true });
  if (created.code !== 0) {
    out.line('fail', `environment new ${env}: exit ${String(created.code)}`);
    return;
  }
  if (env === 'production') {
    out.line(
      'ok',
      ctx.args.dryRun ? 'dry-run: would log production created' : 'production created',
    );
  } else {
    out.line('ok', ctx.args.dryRun ? `dry-run: ${env} not created` : `created ${env}`);
  }
  // `env` was absent when the step started, so this run created it.
  const defaultEnvironment =
    env === 'staging' ? environments.find((item) => nameOf(item) === 'production') : undefined;
  let productionHoldsService: boolean | null = null;
  if (defaultEnvironment !== undefined) {
    const count = await productionServiceCount(ctx, defaultEnvironment, projectId);
    if (count === null) {
      out.line('owner-check', 'delete the empty default environment production');
      return;
    }
    productionHoldsService = count > 0;
  }
  const createdStagingThisRun = env === 'staging';
  if (!deletesDefaultEnvironment({ env, createdStagingThisRun, productionHoldsService })) {
    if (productionHoldsService === true) {
      out.line('skip', 'production holds services and stays');
    }
    return;
  }
  const deleted = await cli(ctx, 'railway', ['environment', 'delete', 'production', '--yes'], {
    mutating: true,
  });
  if (deleted.code !== 0) {
    out.line('fail', `environment delete production: exit ${String(deleted.code)}`);
    return;
  }
  out.line(
    'ok',
    ctx.args.dryRun
      ? 'dry-run: the empty default environment production not deleted'
      : 'deleted the empty default environment production',
  );
  return;
}

/**
 * Applies the file. The apply that creates a service leaves its `source.checkSuites` false, and a
 * second apply sets it (D-848), so a first apply that created a service, or one whose effect on
 * the service count cannot be read, is followed by a second. Then adds the custom domains, which
 * the file cannot declare (D-849).
 */
async function stepApply(ctx: Ctx, out: StepPrinter): Promise<void> {
  if (!(await applyConfig(ctx, out))) {
    return;
  }
  if (ctx.args.env === 'production' && !(await checkProductionApply(ctx, out))) {
    return;
  }
  await addCustomDomains(ctx, out);
}

/**
 * An apply in a second environment has reported success and created nothing, so a production
 * apply is followed by a plan that must show no difference. Resolves false when it does.
 */
async function checkProductionApply(ctx: Ctx, out: StepPrinter): Promise<boolean> {
  const plan = await cli(
    ctx,
    'railway',
    ['config', 'plan', '--environment', ctx.args.env, '--detailed-exit-code'],
    { mutating: false },
  );
  if (ctx.args.dryRun) {
    out.line('skip', 'dry-run: config plan after the apply');
    return true;
  }
  if (plan.code !== 0) {
    out.line('fail', `config plan after the apply: exit ${String(plan.code)}`);
    return false;
  }
  out.line('ok', 'config plan after the apply shows no difference');
  return true;
}

/** Resolves false when an apply failed. */
async function applyConfig(ctx: Ctx, out: StepPrinter): Promise<boolean> {
  const env = ctx.args.env;
  const projectId = ctx.inputs.RAILWAY_PROJECT_ID;
  const count = async (): Promise<number | null> =>
    projectId === undefined || ctx.args.dryRun ? null : statusServiceCount(ctx, projectId, env);
  const apply = (): Promise<CliResult> =>
    cli(ctx, 'railway', ['config', 'apply', '--environment', env, '--yes'], { mutating: true });

  const before = await count();
  const first = await apply();
  if (first.code !== 0) {
    out.line('fail', `config apply: exit ${String(first.code)}`);
    return false;
  }
  if (ctx.args.dryRun) {
    out.line('ok', 'dry-run: config not applied');
    return true;
  }
  const after = await count();
  if (before !== null && after !== null && after <= before) {
    out.line('ok', 'config applied');
    return true;
  }
  const second = await apply();
  if (second.code !== 0) {
    out.line('fail', `config apply (second): exit ${String(second.code)}`);
    return false;
  }
  const why =
    before === null || after === null
      ? 'the service count could not be read'
      : `the first apply created ${String(after - before)} service(s)`;
  out.line('ok', `config applied twice: ${why}`);
  return true;
}

const SERVICE_PORT = 8080; // D-130

/**
 * Each custom domain: its service, the brand variant key its host derives from, and whether it is
 * that host's open-in-app host `go.<host>` (D-167, D-798, D-801, D-849).
 */
const CUSTOM_DOMAINS = [
  { service: 'api', hostKey: 'host', go: false },
  { service: 'api', hostKey: 'host', go: true },
  { service: 'admin', hostKey: 'adminHost', go: false },
] as const;

/** One DNS record the owner enters at the DNS provider. */
export type DnsRecord = { type: string; name: string; value: string };

function normalHost(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/, '');
}

function collectStrings(value: unknown, into: Set<string>): void {
  if (typeof value === 'string') {
    into.add(normalHost(value));
    try {
      into.add(normalHost(new URL(value).hostname));
    } catch {
      // not a URL
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectStrings(item, into);
    }
    return;
  }
  if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) {
      collectStrings(item, into);
    }
  }
}

/**
 * The host names `railway domain list --json` shows, or null for output it cannot read. The JSON's
 * shape is not documented, so every string in it counts (a URL by its host name); the text the CLI
 * prints for a service with no domain counts as an empty list.
 */
export function listedHosts(text: string): Set<string> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return /no domains found/i.test(text) ? new Set() : null;
  }
  const hosts = new Set<string>();
  collectStrings(value, hosts);
  return hosts;
}

const DNS_TYPE = /^(?:DNS_RECORD_TYPE_)?([A-Z]+)$/;
const DNS_TYPES = new Set(['A', 'AAAA', 'CNAME', 'TXT', 'NS', 'MX', 'CAA']);
const DNS_FIELD = /^[\x21-\x7e]{1,1024}$/;

function dnsType(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = DNS_TYPE.exec(value.trim().toUpperCase());
  const type = match?.[1];
  return type !== undefined && DNS_TYPES.has(type) ? type : null;
}

function firstString(record: Record<string, unknown>, names: readonly string[]): string | null {
  for (const name of names) {
    const value = record[name];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }
  return null;
}

function collectRecords(value: unknown, into: DnsRecord[]): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectRecords(item, into);
    }
    return;
  }
  if (typeof value !== 'object' || value === null) {
    return;
  }
  const record = value as Record<string, unknown>; // a JSON object, read field by field
  const type = dnsType(record.recordType ?? record.record_type ?? record.type);
  const name = firstString(record, [
    'hostlabel',
    'hostLabel',
    'host_label',
    'name',
    'host',
    'fqdn',
  ]);
  const required = firstString(record, ['requiredValue', 'required_value', 'value']);
  if (type !== null && name !== null && required !== null) {
    into.push({ type, name, value: required });
    return;
  }
  for (const item of Object.values(record)) {
    collectRecords(item, into);
  }
}

/**
 * The DNS records `railway domain <host> --json` returns, or null when none can be read. The JSON
 * is read leniently (the GraphQL names `recordType`, `hostlabel` and `requiredValue`, or snake or
 * plain forms); output that is not JSON is read as the CLI's "DNS records:" table.
 */
export function dnsRecordsOf(text: string): DnsRecord[] | null {
  const found: DnsRecord[] = [];
  let value: unknown;
  let isJson = true;
  try {
    value = JSON.parse(text);
  } catch {
    isJson = false;
  }
  if (isJson) {
    collectRecords(value, found);
  } else {
    for (const line of text.split(/\r?\n/)) {
      const cells = line.replace(/[│|]/g, ' ').trim().split(/\s+/);
      if (cells.length !== 3) {
        continue;
      }
      const type = dnsType(cells[0]);
      const [, name = '', required = ''] = cells;
      if (type !== null && DNS_FIELD.test(name) && DNS_FIELD.test(required)) {
        found.push({ type, name, value: required });
      }
    }
  }
  const unique = new Map<string, DnsRecord>();
  for (const record of found) {
    if (!DNS_FIELD.test(record.name) || !DNS_FIELD.test(record.value)) {
      return null;
    }
    unique.set(`${record.type} ${record.name} ${record.value}`, record);
  }
  return unique.size === 0 ? null : [...unique.values()];
}

/** Adds each service's custom domain that `railway domain list` does not show (D-849). */
async function addCustomDomains(ctx: Ctx, out: StepPrinter): Promise<void> {
  const env = ctx.args.env;
  // Each service's list is read once: the api's holds both its host and its go host.
  const lists = new Map<string, Set<string>>();
  for (const { service, hostKey, go } of CUSTOM_DOMAINS) {
    const base = ctx.variant[hostKey];
    if (base === null) {
      out.line('fail', `brand.json: variants.${env}.${hostKey} is not set (OI-domain)`);
      return;
    }
    const host = go ? goHost(env) : base;
    if (!ctx.args.dryRun) {
      // A dry run applied nothing, so the service may not exist yet: it reads no list.
      let hosts = lists.get(service) ?? null;
      if (hosts === null) {
        const listed = await cli(
          ctx,
          'railway',
          ['domain', 'list', '--service', service, '--environment', env, '--json'],
          { mutating: false },
        );
        if (listed.code !== 0) {
          out.line('fail', `domain list --service ${service}: exit ${String(listed.code)}`);
          return;
        }
        hosts = listedHosts(listed.stdout);
        if (hosts === null) {
          out.line('fail', `domain list --service ${service}: unexpected output`);
          return;
        }
        lists.set(service, hosts);
      }
      if (hosts.has(normalHost(host))) {
        out.line('ok', `domain ${host} exists`);
        continue;
      }
    }
    const created = await cli(
      ctx,
      'railway',
      [
        'domain',
        host,
        '--service',
        service,
        '--port',
        String(SERVICE_PORT),
        '--environment',
        env,
        '--json',
      ],
      { mutating: true },
    );
    if (created.code !== 0) {
      out.line('fail', `domain ${host} --service ${service}: exit ${String(created.code)}`);
      return;
    }
    if (ctx.args.dryRun) {
      out.line(
        'ok',
        `dry-run: domain ${host} not added; it is added when railway domain list does not show it`,
      );
      continue;
    }
    out.line('ok', `domain ${host} added`);
    // Public DNS records, not secrets: the owner enters them at the DNS provider, DNS only.
    const records = dnsRecordsOf(created.stdout);
    if (records === null) {
      out.line(
        'owner-check',
        `dns ${host}: read the records with railway domain status ${host} --service ${service} --environment ${env}`,
      );
      continue;
    }
    for (const record of records) {
      out.line('owner-check', `dns ${record.type} ${record.name} ${record.value}`);
    }
  }
}

const POSTGRES_SECRETS = [
  'POSTGRES_PASSWORD',
  'API_DB_PASSWORD',
  'WORKER_DB_PASSWORD',
  'BACKUP_DB_PASSWORD',
  'ADMIN_DB_PASSWORD',
] as const;
const APP_SERVICES = ['api', 'worker', 'admin'] as const;

async function stepGenerateSecrets(ctx: Ctx, out: StepPrinter): Promise<void> {
  const lists = new Map<string, VariableList>();
  for (const service of ['postgres', ...APP_SERVICES]) {
    const list = await readVariables(ctx, out, service);
    if (list === null) {
      return;
    }
    lists.set(service, list);
  }
  const listed = (service: string, key: string): boolean => lists.get(service)?.has(key) === true;
  if (ctx.args.rotate === 'APP_SECRET') {
    if (!APP_SERVICES.every((service) => listed(service, 'APP_SECRET_PREVIOUS'))) {
      out.line('fail', '--rotate APP_SECRET needs APP_SECRET_PREVIOUS on api, worker and admin');
      return;
    }
  }
  const absent: { service: string; key: string }[] = POSTGRES_SECRETS.filter(
    (key) => !listed('postgres', key),
  ).map((key) => ({ service: 'postgres', key }));
  const secretOn = APP_SERVICES.filter((service) => listed(service, 'APP_SECRET'));
  const secretOff = APP_SERVICES.filter((service) => !listed(service, 'APP_SECRET'));
  for (const service of secretOff) {
    absent.push({ service, key: 'APP_SECRET' });
  }
  if (absent.length > 0) {
    const history = await readDeployments(ctx, 'api', ['--limit', '1000']);
    if (history === null) {
      out.line('fail', 'deployment list --service api: unexpected output');
      return;
    }
    const first = absent[0];
    if (first !== undefined && history.some((item) => item.status === 'SUCCESS')) {
      out.line(
        'fail',
        `${first.key} is not listed on ${first.service} but api has deployed; refusing to generate (RB-infra)`,
      );
      return;
    }
  }
  const [missingOne] = secretOff;
  if (secretOn.length > 0 && missingOne !== undefined) {
    out.line(
      'fail',
      `APP_SECRET is on ${secretOn.join(' and ')} but not on ${missingOne}: set it from the password manager (RB-infra)`,
    );
    return;
  }
  const values = new Map<string, string>();
  for (const key of POSTGRES_SECRETS) {
    if (!listed('postgres', key)) {
      values.set(key, ctx.randomBytes(32).toString('base64url'));
    }
  }
  if (secretOn.length === 0 || ctx.args.rotate === 'APP_SECRET') {
    values.set('APP_SECRET', ctx.randomBytes(32).toString('hex'));
  }
  for (const key of POSTGRES_SECRETS) {
    if (listed('postgres', key)) {
      out.line('skip', `${key} on postgres present`);
    }
  }
  if (!values.has('APP_SECRET')) {
    out.line('skip', 'APP_SECRET on api, worker and admin present');
  }
  if (values.size === 0) {
    return;
  }
  // The record is written before anything is set, so a value Railway holds is never lost.
  if (ctx.args.dryRun) {
    ctx.io.out(`dry-run write ${secretsFilePath(ctx)} (${[...values.keys()].join(', ')})`);
  } else {
    writeSecretsFile(ctx, values);
  }
  for (const [key, value] of values) {
    ctx.generated.set(key, value);
    const services = key === 'APP_SECRET' ? APP_SERVICES : (['postgres'] as const);
    for (const service of services) {
      if (!(await setVariable(ctx, out, service, key, value))) {
        return;
      }
    }
    out.line('ok', `generated ${key} on ${services.join(', ')}`);
  }
}

function knownValue(ctx: Ctx, service: string, key: string): string | null {
  const setNow = ctx.setInRun.get(`${service}/${key}`);
  if (setNow !== undefined) {
    return setNow;
  }
  const row = OWNER_VALUE_TARGETS.find((target) => target.variable === key);
  if (row !== undefined) {
    return ownerValue(ctx, row);
  }
  return ctx.generated.get(key) ?? readSecretsFile(ctx)[key] ?? null;
}

async function stepSeal(ctx: Ctx, out: StepPrinter): Promise<void> {
  const services = [...new Set(SEALED.map((row) => row.service))];
  const lists = new Map<string, VariableList>();
  for (const service of services) {
    const list = await readVariables(ctx, out, service);
    if (list === null) {
      return;
    }
    lists.set(service, list);
  }
  const rows = SEALED.filter(
    (row) =>
      lists.get(row.service)?.has(row.key) === true ||
      ctx.setInRun.has(`${row.service}/${row.key}`),
  );
  if (rows.length === 0) {
    out.line('skip', 'no sealed variable is set');
    return;
  }
  ctx.io.out(`seal variables ${rows.map((row) => `${row.service}/${row.key}`).join(' ')}`);
  const answer = ctx.args.dryRun
    ? null
    : await ctx.prompt(
        "Seal these variables in the dashboard (service, Variables, the variable's menu, Seal). Done? [y/N]",
        { hidden: false },
      );
  if (answer?.trim().toLowerCase() !== 'y') {
    for (const row of rows) {
      out.line('owner-check', `seal ${row.service}/${row.key}`);
    }
    return;
  }
  const after = new Map<string, VariableList>();
  for (const service of services) {
    const list = await readVariables(ctx, out, service);
    if (list === null) {
      return;
    }
    after.set(service, list);
  }
  for (const row of rows) {
    const shown = after.get(row.service)?.get(row.key) ?? null;
    const known = knownValue(ctx, row.service, row.key);
    // A value still returned is sealed only when it differs from the one known; with nothing to
    // compare it with, the owner checks it (D-831).
    if (shown !== null && (known === null || shown === known)) {
      out.line('owner-check', `seal ${row.service}/${row.key}`);
    } else {
      out.line('ok', `sealed ${row.service}/${row.key}`);
    }
  }
}

/** The value step 6 sets for a row, or null when the inputs file does not give it. */
function ownerValue(ctx: Ctx, row: OwnerValueRow): string | null {
  const given = ctx.inputs[row.source];
  if (given === undefined) {
    return null;
  }
  switch (row.from) {
    case 'composed':
      return composeEmailFrom(ctx.variant.displayName, given); // EMAIL_FROM from MAIL_HOST
    case 'file':
      return row.source === 'APPLE_PRIVATE_KEY_FILE' ? ctx.applePrivateKeyPem : ctx.publicKeyPem;
    case 'value':
      return given;
  }
}

/** The worker's monthly screening budget in US dollars where Railway holds none yet (D-283, PC9-41). */
export const WORKER_AI_BUDGET_USD = { staging: '1', production: '8' } as const satisfies Record<
  RailwayEnvironment,
  string
>;
/** The worker asks its second key first, so the pipeline and the worker do not empty one key together. */
export const WORKER_AI_KEY_ORDER = '2,1';

/**
 * Sets a variable of the worker that Railway does not hold yet. A value that is there is a person's
 * choice and stays, whatever it is: no flag replaces it.
 */
async function setWhereAbsent(
  ctx: Ctx,
  out: StepPrinter,
  worker: VariableList,
  name: 'AI_BUDGET_USD' | 'AI_KEY_ORDER',
  value: string,
  condition = '',
): Promise<boolean> {
  if (ctx.args.dryRun) {
    // A dry run does not read Railway's variables, so it cannot say which case it is.
    out.line('skip', `dry-run: ${name} on worker is set only where it is absent${condition}`);
    return true;
  }
  if (worker.has(name)) {
    out.line('skip', `${name} on worker is kept`);
    return true;
  }
  if (!(await setVariable(ctx, out, 'worker', name, value))) {
    return false;
  }
  out.line('ok', `set ${name} on worker`);
  return true;
}

async function stepOwnerValues(ctx: Ctx, out: StepPrinter): Promise<void> {
  const lists = new Map<string, VariableList>();
  for (const row of OWNER_VALUE_TARGETS) {
    const value = ownerValue(ctx, row);
    if (value === null) {
      if (ctx.args.env === 'staging' && row.variable === 'REVIEW_SIGNIN_EMAILS') {
        out.line('skip', STAGING_REVIEW_SKIP);
        continue;
      }
      // A composed value is skipped for want of its one source key, named by that key's input.
      const missing =
        row.from === 'composed' ? [INPUT_KEYS[row.source].ownerInput] : row.ownerInputs;
      out.line('skip', `${row.variable} (${waitingOn(ctx.args.env, row.source, missing)})`);
      continue;
    }
    for (const service of row.services) {
      let list = lists.get(service);
      if (list === undefined) {
        const read = await readVariables(ctx, out, service);
        if (read === null) {
          return;
        }
        list = read;
        lists.set(service, list);
      }
      const rotating = ctx.args.rotate === row.variable;
      if (list.has(row.variable)) {
        const current = list.get(row.variable) ?? null;
        if (current === value) {
          out.line('skip', `${row.variable} unchanged on ${service}`);
          continue;
        }
        if ((current === null || row.sealed) && !rotating) {
          out.line(
            'skip',
            `${row.variable} on ${service} is kept; pass --rotate ${row.variable} to replace it`,
          );
          continue;
        }
      }
      if (!(await setVariable(ctx, out, service, row.variable, value))) {
        return;
      }
      out.line('ok', `set ${row.variable} on ${service}`);
      if (row.sealed) {
        // The seal step runs before this one, so a sealed value set here is left to seal.
        out.line('owner-check', `seal ${service}/${row.variable}`);
      }
    }
  }
  const worker = lists.get('worker') ?? (await readVariables(ctx, out, 'worker'));
  if (worker === null) {
    return;
  }
  const budget = WORKER_AI_BUDGET_USD[ctx.args.env];
  if (!(await setWhereAbsent(ctx, out, worker, 'AI_BUDGET_USD', budget))) {
    return;
  }
  // The order means something only with a second key, which may be on Railway alone: a dry run
  // cannot see that and states the condition.
  if (
    ctx.args.dryRun ||
    ctx.inputs.ANTHROPIC_SCREENING_API_KEY_2 !== undefined ||
    worker.has('ANTHROPIC_API_KEY_2')
  ) {
    const condition = ' and a second key is there';
    await setWhereAbsent(ctx, out, worker, 'AI_KEY_ORDER', WORKER_AI_KEY_ORDER, condition);
  }
}

const ROLES_SQL = join('packages', 'db', 'sql', 'roles.sql');
const PSQL = ['psql', '-U', 'citizenrun', '-d', 'citizenrun', '-v', 'ON_ERROR_STOP=1', '-X', '-q'];
// The three checks run as one query on standard input, so the three reads take one round trip.
const SETTINGS_QUERY =
  "select current_setting('shared_buffers'), current_setting('max_connections'), postgis_full_version();\n";

function sshArgs(ctx: Ctx, command: readonly string[]): string[] {
  return ['ssh', '--service', ctx.args.dbService, '--environment', ctx.args.env, '--', ...command];
}

// `railway ssh` at 5.74.0 names this command when no SSH key of the account is registered.
const SSH_KEY_MISSING = /ssh keys add/i;

type Readiness = 'ready' | 'down' | 'no-ssh-key';

async function pgIsReady(ctx: Ctx, out: StepPrinter): Promise<Readiness> {
  const args = sshArgs(ctx, ['pg_isready', '-U', 'citizenrun', '-d', 'citizenrun']);
  const result = await cli(ctx, 'railway', args, { mutating: true });
  if (result.code === 0) {
    return 'ready';
  }
  if (SSH_KEY_MISSING.test(result.stderr)) {
    out.line(
      'fail',
      'railway ssh has no registered SSH key: run pnpm exec railway ssh keys add in your terminal (RB-infra)',
    );
    return 'no-ssh-key';
  }
  return 'down';
}

async function waitForDatabase(ctx: Ctx, out: StepPrinter): Promise<boolean> {
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    const readiness = await pgIsReady(ctx, out);
    if (readiness !== 'down') {
      return readiness === 'ready';
    }
    if (attempt < 30) {
      await ctx.sleep(10_000);
    }
  }
  out.line('fail', `pg_isready on ${ctx.args.dbService} did not answer after 30 tries`);
  return false;
}

/** Redeploys the database service, waits for the new deployment, then for `pg_isready` (D-831). */
async function redeployDatabase(ctx: Ctx, out: StepPrinter): Promise<boolean> {
  const service = ctx.args.dbService;
  const before = await readDeployments(ctx, service);
  if (before === null) {
    out.line('fail', `deployment list --service ${service}: unexpected output`);
    return false;
  }
  const redeploy = await cli(
    ctx,
    'railway',
    ['redeploy', '--service', service, '--environment', ctx.args.env, '--yes'],
    { mutating: true },
  );
  if (redeploy.code !== 0) {
    out.line('fail', `redeploy ${service}: exit ${String(redeploy.code)}`);
    ctx.failHint = waitHint(ctx, service);
    return false;
  }
  // The redeploy returns before the new instance runs; the old one may still answer (D-831).
  if (!(await waitForDeployment(ctx, out, service, newest(before)))) {
    return false;
  }
  return waitForDatabase(ctx, out);
}

/**
 * Waits until the database answers. A new environment's first apply starts the database before
 * step 4 sets its passwords, and a variable set with --skip-deploys reaches it only through a new
 * deployment, so when it does not answer and api has never deployed, it is redeployed once (D-840).
 */
async function startDatabase(ctx: Ctx, out: StepPrinter): Promise<boolean> {
  const service = ctx.args.dbService;
  const first = await pgIsReady(ctx, out);
  if (first !== 'down') {
    return first === 'ready';
  }
  const history = await readDeployments(ctx, 'api', ['--limit', '1000']);
  if (history === null) {
    out.line('fail', 'deployment list --service api: unexpected output');
    return false;
  }
  if (history.some((item) => item.status === 'SUCCESS')) {
    // A live environment's database is never restarted by this step.
    if (await waitForDatabase(ctx, out)) {
      return true;
    }
    ctx.failHint = `api has deployed, so the step does not redeploy ${service}: read pnpm exec railway logs --service ${service} --environment ${ctx.args.env}`;
    return false;
  }
  if (!(await redeployDatabase(ctx, out))) {
    return false;
  }
  out.line('ok', `${service} did not answer; redeployed with its variables, and it answers`);
  return true;
}

type Settings = { sharedBuffers: string; maxConnections: string; postgis: string };

async function readSettings(ctx: Ctx, out: StepPrinter): Promise<Settings | null> {
  const result = await cli(ctx, 'railway', sshArgs(ctx, [...PSQL, '-A', '-t']), {
    stdin: SETTINGS_QUERY,
    mutating: true,
  });
  const [sharedBuffers, maxConnections, ...rest] = result.stdout.trim().split('|');
  const postgis = rest.join('|');
  if (
    result.code !== 0 ||
    sharedBuffers === undefined ||
    maxConnections === undefined ||
    postgis === ''
  ) {
    out.line('fail', `settings query on ${ctx.args.dbService}: exit ${String(result.code)}`);
    return null;
  }
  return { sharedBuffers, maxConnections, postgis };
}

async function stepDatabase(ctx: Ctx, out: StepPrinter): Promise<void> {
  if (ctx.args.dryRun) {
    out.line(
      'skip',
      `dry-run: pg_isready, and a redeploy of ${ctx.args.dbService} on a new environment when it does not answer`,
    );
  } else if (!(await startDatabase(ctx, out))) {
    return;
  }
  const stored = readSecretsFile(ctx);
  const verifiers: Partial<Record<DbRole, string>> = {};
  const unknown: DbRole[] = [];
  for (const role of DB_ROLES) {
    const key = ROLE_PASSWORD_KEYS[role];
    const password = ctx.generated.get(key) ?? stored[key];
    if (password === undefined) {
      unknown.push(role);
    } else {
      verifiers[role] = scramVerifier(password);
    }
  }
  const template = readFileSync(join(ctx.io.repoRoot, ROLES_SQL), 'utf8');
  const sql = fillSomeMarkers(stripRolePasswords(template, unknown), verifiers);
  for (const role of unknown) {
    out.line('ok', `password kept for ${ROLE_NAMES[role]}`);
  }
  const applied = await cli(ctx, 'railway', sshArgs(ctx, PSQL), { stdin: sql, mutating: true });
  if (applied.code !== 0) {
    out.line('fail', `roles.sql on ${ctx.args.dbService}: exit ${String(applied.code)}`);
    return;
  }
  if (ctx.args.dryRun) {
    out.line('skip', 'dry-run: show shared_buffers, show max_connections, postgis_full_version()');
    return;
  }
  out.line('ok', `roles.sql applied on ${ctx.args.dbService}`);
  let settings = await readSettings(ctx, out);
  if (settings === null) {
    return;
  }
  if (settings.sharedBuffers !== '512MB') {
    if (!(await redeployDatabase(ctx, out))) {
      return;
    }
    settings = await readSettings(ctx, out);
    if (settings === null) {
      return;
    }
    if (settings.sharedBuffers !== '512MB') {
      out.line('fail', `shared_buffers is ${settings.sharedBuffers} after the redeploy, not 512MB`);
      return;
    }
  }
  out.line('ok', 'shared_buffers 512MB');
  if (settings.maxConnections !== '100') {
    out.line('fail', `max_connections is ${settings.maxConnections}, not 100`);
    return;
  }
  out.line('ok', 'max_connections 100');
  out.line('ok', `postgis_full_version ${settings.postgis}`);
}

const KEY_LOG_SQL = join('packages', 'db', 'sql', 'key-log.sql');
const KEY_LOG_VARIABLES = [
  { service: 'api', key: 'KEY_LOG_NAME_SECRET' },
  { service: 'worker', key: 'KEY_LOG_NAME_SECRET' },
  { service: 'worker', key: 'KEY_LOG_SIGNING_KEY' },
] as const;
/** The password of the log's writer, on the worker alone. Unlike the two secrets it can be made anew. */
const KEY_LOG_PASSWORD = 'KEY_LOG_DB_PASSWORD';
const KEY_LOG_MARKER = '{{KEY_LOG_WRITER_VERIFIER}}';

/**
 * Makes the key log's database with its two roles and gives the services its secrets. The secrets are
 * made once: a log that has names in it can never take others. When some are missing they come out of the
 * generated-secrets file or the password manager, and are never made anew. The writer's password is made
 * whenever the worker has none, so a run on an environment that has a log adds that and leaves the rest.
 */
async function stepKeyLog(ctx: Ctx, out: StepPrinter): Promise<void> {
  const lists = new Map<string, VariableList>();
  for (const service of ['api', 'worker']) {
    const list = await readVariables(ctx, out, service);
    if (list === null) {
      return;
    }
    lists.set(service, list);
  }
  const missing = KEY_LOG_VARIABLES.filter(({ service, key }) => !lists.get(service)?.has(key));
  const stored = readSecretsFile(ctx);
  const isFirst = missing.length === KEY_LOG_VARIABLES.length;
  const made = new Map<string, string>();
  for (const { service, key } of missing) {
    if (stored[key] === undefined && !made.has(key)) {
      if (!isFirst) {
        out.line(
          'fail',
          `${key} is not listed on ${service}, and the log has its secrets already: set it from the password manager`,
        );
        return;
      }
      made.set(key, ctx.randomBytes(32).toString('base64'));
    }
  }
  const hasPassword = lists.get('worker')?.has(KEY_LOG_PASSWORD) === true;
  if (!hasPassword && stored[KEY_LOG_PASSWORD] === undefined) {
    made.set(KEY_LOG_PASSWORD, ctx.randomBytes(32).toString('base64url'));
  }
  // One that nobody wrote down here stays as it is, as with the roles of the application.
  const password = made.get(KEY_LOG_PASSWORD) ?? stored[KEY_LOG_PASSWORD];
  const template = readFileSync(join(ctx.io.repoRoot, KEY_LOG_SQL), 'utf8');
  const sql =
    password === undefined
      ? template.replace(` password '${KEY_LOG_MARKER}'`, () => '')
      : template.replace(KEY_LOG_MARKER, () => scramVerifier(password));
  if (sql.includes('{{')) {
    throw new StepError('key-log.sql still holds a {{ marker after replacement');
  }
  const applied = await cli(ctx, 'railway', sshArgs(ctx, PSQL), { stdin: sql, mutating: true });
  if (applied.code !== 0) {
    out.line('fail', `key-log.sql on ${ctx.args.dbService}: exit ${String(applied.code)}`);
    return;
  }
  out.line('ok', `key-log.sql applied on ${ctx.args.dbService}`);
  if (made.size > 0) {
    // Written down before anything is set, as in generate-secrets.
    if (ctx.args.dryRun) {
      ctx.io.out(`dry-run write ${secretsFilePath(ctx)} (${[...made.keys()].join(', ')})`);
    } else {
      writeSecretsFile(ctx, made);
    }
  }
  for (const { service, key } of KEY_LOG_VARIABLES) {
    if (!missing.some((row) => row.service === service && row.key === key)) {
      out.line('skip', `${key} on ${service} present`);
      continue;
    }
    if (!(await setVariable(ctx, out, service, key, made.get(key) ?? stored[key] ?? ''))) {
      return;
    }
    out.line('ok', `${key} on ${service} set`);
  }
  if (hasPassword || password === undefined) {
    out.line('skip', `${KEY_LOG_PASSWORD} on worker present`);
  } else if (await setVariable(ctx, out, 'worker', KEY_LOG_PASSWORD, password)) {
    out.line('ok', `${KEY_LOG_PASSWORD} on worker set`);
  } else {
    return;
  }
  ctx.nextNote =
    'put the two secrets and the password into the password manager and seal them (--only seal), deploy worker and api, then turn protected_key_log on (RB-key-log)';
}

function pick(record: Record<string, unknown>, names: readonly string[]): string | null {
  for (const name of names) {
    const value = record[name];
    if (typeof value === 'string' && value !== '') {
      return value;
    }
  }
  return null;
}

/** Bucket credentials from either the variable names (`ACCESS_KEY_ID`) or camel case. */
function toCredentials(text: string): BucketCredentials | null {
  const record = parseJson(LooseRecord, text);
  if (record === null) {
    return null;
  }
  const bucket = pick(record, ['BUCKET', 'bucketName', 'bucket']);
  const endpoint = pick(record, ['ENDPOINT', 'endpoint']);
  const region = pick(record, ['REGION', 'region']);
  const accessKeyId = pick(record, ['ACCESS_KEY_ID', 'accessKeyId']);
  const secretAccessKey = pick(record, ['SECRET_ACCESS_KEY', 'secretAccessKey']);
  if (
    bucket === null ||
    endpoint === null ||
    region === null ||
    accessKeyId === null ||
    secretAccessKey === null
  ) {
    return null;
  }
  return { bucket, endpoint, region, accessKeyId, secretAccessKey };
}

const CorsRuleShape = z.looseObject({
  AllowedOrigins: z.array(z.string()).optional(),
  AllowedMethods: z.array(z.string()).optional(),
  AllowedHeaders: z.array(z.string()).optional(),
  ExposeHeaders: z.array(z.string()).optional(),
  MaxAgeSeconds: z.number().optional(),
});

/** CORS rules as comparable JSON: the five fields, each list sorted, the rules sorted. */
function canonicalCors(rules: unknown): string | null {
  const parsed = z.array(CorsRuleShape).safeParse(rules);
  if (!parsed.success) {
    return null;
  }
  const sorted = (list: readonly string[] | undefined): string[] => [...(list ?? [])].sort();
  return JSON.stringify(
    parsed.data
      .map((rule) =>
        JSON.stringify({
          AllowedOrigins: sorted(rule.AllowedOrigins),
          AllowedMethods: sorted(rule.AllowedMethods),
          AllowedHeaders: sorted(rule.AllowedHeaders),
          ExposeHeaders: sorted(rule.ExposeHeaders),
          MaxAgeSeconds: rule.MaxAgeSeconds ?? null,
        }),
      )
      .sort(),
  );
}

async function stepBucketCors(ctx: Ctx, out: StepPrinter): Promise<void> {
  const host = ctx.variant.host;
  if (host === null) {
    out.line('fail', `brand.json: variants.${ctx.args.env}.host is not set (OI-domain)`);
    return;
  }
  const origins = mediaCorsOrigins(ctx.args.env, host, ctx.variant.adminHost);
  const rules = mediaCorsRules(origins);
  const result = await cli(
    ctx,
    'railway',
    ['bucket', 'credentials', '-b', 'media', '-e', ctx.args.env, '--json'],
    { mutating: false },
  );
  if (ctx.args.dryRun) {
    // The credentials command was printed, not run: a dry run fetches no credential.
    ctx.io.out('dry-run s3 PutBucketCors media');
    out.line('skip', `dry-run: origins ${JSON.stringify(origins)}`);
    out.line('skip', 'dry-run: GetBucketCors comparison');
    return;
  }
  if (result.code !== 0) {
    out.line('fail', `bucket credentials -b media: exit ${String(result.code)}`);
    return;
  }
  const credentials = toCredentials(result.stdout);
  if (credentials === null) {
    out.line('fail', 'bucket credentials -b media: unexpected output');
    return;
  }
  const client = ctx.createS3(credentials);
  try {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: credentials.bucket,
        CORSConfiguration: { CORSRules: rules.CORSRules },
      }),
    );
  } catch (error) {
    out.line('fail', `PutBucketCors on media: ${error instanceof Error ? error.name : 'error'}`);
    return;
  }
  let current: unknown;
  try {
    current = (await client.send(new GetBucketCorsCommand({ Bucket: credentials.bucket })))
      .CORSRules;
  } catch (error) {
    out.line('fail', `GetBucketCors on media: ${error instanceof Error ? error.name : 'error'}`);
    return;
  }
  const expected = canonicalCors(rules.CORSRules);
  if (expected === null || canonicalCors(current) !== expected) {
    out.line('fail', 'GetBucketCors on media does not return the rules set');
    return;
  }
  ctx.corsVerified = true;
  out.line('ok', 'media CORS set and verified');
}

// Workspace limits are whole dollars; the agent limit is in cents. A null limit is one not set.
const UsageLimitStatus = z.looseObject({
  workspaceUsage: z
    .looseObject({
      usageLimit: z
        .looseObject({
          softLimit: z.number().nullable(),
          hardLimit: z.number().nullable(),
        })
        .nullable(),
    })
    .nullable(),
  agentUsage: z.looseObject({ hardLimitCents: z.number().nullable() }),
});

/** The Railway workspace's hard monthly spending limit in US dollars (D-027). */
export const WORKSPACE_HARD_LIMIT_USD = 150;

async function stepUsageLimits(ctx: Ctx, out: StepPrinter): Promise<void> {
  const commands = [
    [
      'usage',
      'limit',
      'set',
      '--target',
      'workspace',
      '--soft',
      '80',
      '--hard',
      String(WORKSPACE_HARD_LIMIT_USD),
    ],
    ['usage', 'limit', 'set', '--target', 'agent', '--hard', '0'],
  ];
  for (const args of commands) {
    const result = await cli(ctx, 'railway', args, { mutating: true });
    if (result.code !== 0) {
      out.line('fail', `usage limit set --target ${args[4] ?? ''}: exit ${String(result.code)}`);
      return;
    }
  }
  if (ctx.args.dryRun) {
    out.line('skip', 'dry-run: usage limit status');
    return;
  }
  const status = await cli(ctx, 'railway', ['usage', 'limit', 'status', '--json'], {
    mutating: false,
  });
  const limits = status.code === 0 ? parseJson(UsageLimitStatus, status.stdout) : null;
  if (limits === null) {
    out.line('fail', 'usage limit status: unexpected output');
    return;
  }
  const workspace = limits.workspaceUsage?.usageLimit ?? null;
  if (
    workspace?.softLimit !== 80 ||
    workspace.hardLimit !== WORKSPACE_HARD_LIMIT_USD ||
    limits.agentUsage.hardLimitCents !== 0
  ) {
    out.line(
      'fail',
      `usage limit status does not show 80, ${String(WORKSPACE_HARD_LIMIT_USD)} and the agent limit 0`,
    );
    return;
  }
  ctx.limitsVerified = true;
  out.line('ok', `workspace soft 80 and hard ${String(WORKSPACE_HARD_LIMIT_USD)}, agent hard 0`);
}

async function stepServiceConfigFallbacks(ctx: Ctx, out: StepPrinter): Promise<void> {
  if (IAC_FIELD_FALLBACKS.length === 0) {
    out.line('skip', 'no fallback field recorded');
    return;
  }
  for (const field of IAC_FIELD_FALLBACKS) {
    const result = await cli(
      ctx,
      'railway',
      [
        'environment',
        'edit',
        '--environment',
        ctx.args.env,
        '--service-config',
        field.service,
        field.path,
        field.value,
      ],
      { mutating: true },
    );
    if (result.code !== 0) {
      out.line(
        'fail',
        `environment edit ${field.service} ${field.path}: exit ${String(result.code)}`,
      );
      return;
    }
    out.line('ok', `set ${field.service} ${field.path}`);
  }
  if (ctx.args.dryRun) {
    out.line('skip', 'dry-run: config plan');
    return;
  }
  const plan = await cli(
    ctx,
    'railway',
    ['config', 'plan', '--environment', ctx.args.env, '--detailed-exit-code'],
    { mutating: false },
  );
  if (plan.code !== 0) {
    out.line('fail', `config plan: exit ${String(plan.code)}`);
    return;
  }
  out.line('ok', 'config plan shows no difference');
}

async function stepVolumeBackups(ctx: Ctx, out: StepPrinter): Promise<void> {
  const answer = ctx.args.dryRun
    ? null
    : await ctx.prompt(
        'Turn on the Daily and Weekly backup schedules of the postgres volume (service postgres, Volume, Backups). Done? [y/N]',
        { hidden: false },
      );
  if (answer?.trim().toLowerCase() === 'y') {
    out.line('ok', `volume backups on for ${ctx.args.env}`);
    return;
  }
  out.line('owner-check', `volume backups for ${ctx.args.env}`);
}

function isDataCopyEnvironment(env: EnvName): boolean {
  return (DATA_COPY_ENVIRONMENTS as readonly EnvName[]).includes(env);
}

// The project token part of step 12; false when setting it failed.
async function setProjectToken(ctx: Ctx, out: StepPrinter): Promise<boolean> {
  const env = ctx.args.env;
  const tokenSecret = projectTokenSecret(env);
  // Asked in a dry run too, so a rehearsal shows the command; the dry run sends the token nowhere.
  const answer = await ctx.prompt(
    `Create a project token named github-actions-${env} scoped to ${env} (Project settings, Tokens) and paste it (empty to leave it for later):`,
    { hidden: true },
  );
  const token = answer?.trim() ?? '';
  if (token === '') {
    out.line('owner-check', `project token github-actions-${env}`);
    if (!ctx.args.dryRun) {
      ctx.nextNote = `when the owner has made the project token github-actions-${env}, run: ${bootstrapCommand(ctx, 'tokens')}, then: ${bootstrapCommand(ctx, 'redeploy')}`;
    }
    return true;
  }
  const result = await cli(ctx, 'gh', ['secret', 'set', tokenSecret, '--env', env], {
    stdin: token,
    mutating: true,
  });
  if (result.code !== 0) {
    out.line('fail', `gh secret set ${tokenSecret}: exit ${String(result.code)}`);
    return false;
  }
  ctx.tokenSetInRun = true;
  if (ctx.args.dryRun) {
    out.line('skip', `dry-run: ${tokenSecret} not set`);
    return true;
  }
  out.line('ok', `${tokenSecret} set in the GitHub Environment ${env}`);
  if (ctx.args.only === 'tokens') {
    // Only step 13 sets the ready variable, so an owner step finished later is followed by it.
    ctx.nextNote = `run: ${bootstrapCommand(ctx, 'redeploy')} (step 13 sets ${readyVariable(env)})`;
  }
  return true;
}

/** The `data` values step 12 copies for an environment; production's are named by PRODUCTION_GITHUB_VALUES. */
function dataCopies(env: EnvName): readonly DataCopy[] {
  if (env !== 'production') {
    return DATA_COPIES;
  }
  const allowed: Record<'variable' | 'secret', readonly string[]> = {
    variable: PRODUCTION_GITHUB_VALUES.variables,
    secret: PRODUCTION_GITHUB_VALUES.secrets,
  };
  return DATA_COPIES.filter((copy) => allowed[copy.kind].includes(copy.name));
}

// One bucket's values into the run's own GitHub Environment, each on standard input; false on
// failure. A dry run has no credentials to pass on: it prints the commands.
async function writeCopies(
  ctx: Ctx,
  out: StepPrinter,
  copies: readonly DataCopy[],
  credentials: BucketCredentials | null,
): Promise<boolean> {
  const env = ctx.args.env;
  for (const copy of copies) {
    const set = await cli(ctx, 'gh', [copy.kind, 'set', copy.name, '--env', env], {
      stdin: credentials === null ? '' : credentials[copy.value],
      mutating: true,
    });
    if (set.code !== 0) {
      out.line('fail', `gh ${copy.kind} set ${copy.name}: exit ${String(set.code)}`);
      return false;
    }
  }
  const names = copies.map((copy) => copy.name).join(', ');
  out.line(
    ctx.args.dryRun ? 'skip' : 'ok',
    ctx.args.dryRun ? `dry-run: ${names} not set` : `${names} set in the GitHub Environment ${env}`,
  );
  return true;
}

// The run's own `data` bucket into its GitHub Environment; false on failure.
async function copyDataValues(ctx: Ctx, out: StepPrinter): Promise<boolean> {
  const env = ctx.args.env;
  if (!isDataCopyEnvironment(env)) {
    return true;
  }
  const result = await cli(
    ctx,
    'railway',
    ['bucket', 'credentials', '-b', 'data', '-e', env, '--json'],
    {
      mutating: false,
    },
  );
  // A dry run printed the credentials command without running it: it has no value to pass on.
  let credentials: BucketCredentials | null = null;
  if (!ctx.args.dryRun) {
    if (result.code !== 0) {
      out.line('fail', `bucket credentials -b data: exit ${String(result.code)}`);
      return false;
    }
    credentials = toCredentials(result.stdout);
    if (credentials === null) {
      out.line('fail', 'bucket credentials -b data: unexpected output');
      return false;
    }
  }
  if (!(await writeCopies(ctx, out, dataCopies(env), credentials))) {
    return false;
  }
  ctx.dataValuesSet = !ctx.args.dryRun;
  return true;
}

// The pipeline's home bucket into production's GitHub Environment; false when a write failed. A
// home that cannot be read is left open: nothing is written, and the rest of the run goes on.
async function copyHomeDataValues(ctx: Ctx, out: StepPrinter): Promise<boolean> {
  if (ctx.args.env !== 'production') {
    return true;
  }
  const result = await cli(
    ctx,
    'railway',
    ['bucket', 'credentials', '-b', 'data', '-e', HOME_ENVIRONMENT, '--json'],
    { mutating: false },
  );
  const credentials = ctx.args.dryRun || result.code !== 0 ? null : toCredentials(result.stdout);
  if (credentials === null && !ctx.args.dryRun) {
    const reason = result.code === 0 ? 'unexpected output' : `exit ${String(result.code)}`;
    const names = HOME_DATA_COPIES.map((copy) => copy.name).join(', ');
    out.line(
      'owner-check',
      `${names} not set, production's jobs cannot reach the pipeline's home: bucket credentials -b data -e ${HOME_ENVIRONMENT}: ${reason}`,
    );
    const note = `when the data bucket of ${HOME_ENVIRONMENT} can be read, run: ${bootstrapCommand(ctx, 'tokens')}, then: ${bootstrapCommand(ctx, 'redeploy')}`;
    // With the token set, the note so far names step 13 alone, which would now only wait.
    ctx.nextNote = ctx.nextNote === null || ctx.tokenSetInRun ? note : `${ctx.nextNote}; ${note}`;
    return true;
  }
  if (!(await writeCopies(ctx, out, HOME_DATA_COPIES, credentials))) {
    return false;
  }
  ctx.homeValuesSet = !ctx.args.dryRun;
  return true;
}

// The api.data.gov key into staging's GitHub Environment only, never onto Railway (OI-datagov-key).
async function copyFecKey(ctx: Ctx, out: StepPrinter): Promise<void> {
  if (ctx.args.env !== 'staging') {
    return;
  }
  const key = ctx.inputs.FEC_API_KEY;
  if (key === undefined) {
    out.line('skip', `FEC_API_KEY (${INPUT_KEYS.FEC_API_KEY.ownerInput})`);
    return;
  }
  const result = await cli(ctx, 'gh', ['secret', 'set', 'FEC_API_KEY', '--env', 'staging'], {
    stdin: key,
    mutating: true,
  });
  if (result.code !== 0) {
    out.line('fail', `gh secret set FEC_API_KEY: exit ${String(result.code)}`);
    return;
  }
  out.line(
    ctx.args.dryRun ? 'skip' : 'ok',
    ctx.args.dryRun
      ? 'dry-run: FEC_API_KEY not set'
      : 'FEC_API_KEY set in the GitHub Environment staging',
  );
}

/** The `labels` sub-cap of the pipeline's AI budget, in US dollars a month (PIPE-ai-label). */
export const AI_LABELS_BUDGET_USD = '5';

// The labels sub-cap into staging's GitHub Environment only, on standard input (OPS-gh-secrets);
// one that is set is kept.
async function setLabelsBudget(
  ctx: Ctx,
  out: StepPrinter,
  current: StagingVariables,
): Promise<void> {
  if (ctx.args.env !== 'staging') {
    return;
  }
  if (current.has('AI_LABELS_BUDGET_USD')) {
    out.line('skip', 'AI_LABELS_BUDGET_USD is kept');
    return;
  }
  const result = await cli(
    ctx,
    'gh',
    ['variable', 'set', 'AI_LABELS_BUDGET_USD', '--env', 'staging'],
    { stdin: AI_LABELS_BUDGET_USD, mutating: true },
  );
  if (result.code !== 0) {
    out.line('fail', `gh variable set AI_LABELS_BUDGET_USD: exit ${String(result.code)}`);
    return;
  }
  out.line(
    ctx.args.dryRun ? 'skip' : 'ok',
    ctx.args.dryRun
      ? 'dry-run: AI_LABELS_BUDGET_USD not set'
      : 'AI_LABELS_BUDGET_USD set in the GitHub Environment staging',
  );
}

/** One `gh` call a planner asks for; a mutating call is printed, not run, in a dry run. */
export type GhCall = { args: readonly string[]; mutating: boolean };

/** The release-tag rule of the `staging` Environment (OPS-gh-environments). */
const RELEASE_TAG_RULE = { name: 'v*.*.*', type: 'tag' } as const;

/**
 * What step 12 does about the `staging` Environment's release-tag rule, given its deployment
 * policy (`'missing'` when the Environment does not exist) and its existing rules.
 */
export function planReleaseTagRule(
  repo: string,
  policy: { protected_branches: boolean; custom_branch_policies: boolean } | null | 'missing',
  existing: readonly { name: string; type: string }[],
): { calls: GhCall[]; ownerCheck: string | null } {
  if (policy === 'missing') {
    return {
      calls: [],
      ownerCheck: 'GitHub Environment staging does not exist (OI-github-actions)',
    };
  }
  if (policy === null || !policy.custom_branch_policies) {
    return {
      calls: [],
      ownerCheck: `Environment staging does not use custom deployment rules; add the tag rule ${RELEASE_TAG_RULE.name} by hand (OI-github-actions)`,
    };
  }
  if (
    existing.some(
      (rule) => rule.name === RELEASE_TAG_RULE.name && rule.type === RELEASE_TAG_RULE.type,
    )
  ) {
    return { calls: [], ownerCheck: null };
  }
  return {
    calls: [
      {
        args: [
          'api',
          '--method',
          'POST',
          `repos/${repo}/environments/staging/deployment-branch-policies`,
          '-f',
          `name=${RELEASE_TAG_RULE.name}`,
          '-f',
          `type=${RELEASE_TAG_RULE.type}`,
        ],
        mutating: true,
      },
    ],
    ownerCheck: null,
  };
}

/** The line step 12 prints while the staging Firebase secret is absent; the owner sets it (OI-firebase). */
export function firebaseSecretReport(names: readonly string[]): string | null {
  return names.includes('GOOGLE_SERVICES_JSON')
    ? null
    : 'tokens skip GOOGLE_SERVICES_JSON (OI-firebase)';
}

const BranchPolicy = z
  .looseObject({ protected_branches: z.boolean(), custom_branch_policies: z.boolean() })
  .nullable();

// The staging Environment's release-tag rule, added once (OPS-gh-environments); staging only.
async function addReleaseTagRule(ctx: Ctx, out: StepPrinter): Promise<void> {
  if (ctx.args.env !== 'staging') {
    return;
  }
  const repo = brandRepository();
  if (repo === null) {
    out.line('fail', 'brand.json: github.repository is not set');
    return;
  }
  const environment = `repos/${repo}/environments/staging`;
  const listArgs = [
    'api',
    '--paginate',
    `${environment}/deployment-branch-policies`,
    '--jq',
    '.branch_policies[] | [.name, .type] | @tsv',
  ];
  const read = await cli(ctx, 'gh', ['api', environment, '--jq', '.deployment_branch_policy'], {
    mutating: false,
  });
  if (ctx.args.dryRun) {
    // The reads were printed, not run: the dry run prints the rule a real run adds when absent.
    await cli(ctx, 'gh', listArgs, { mutating: false });
    const custom = { protected_branches: false, custom_branch_policies: true };
    for (const call of planReleaseTagRule(repo, custom, []).calls) {
      await cli(ctx, 'gh', call.args, { mutating: call.mutating });
    }
    out.line('skip', `dry-run: tag rule ${RELEASE_TAG_RULE.name} not added`);
    return;
  }
  let policy: z.infer<typeof BranchPolicy> | 'missing';
  if (read.code !== 0) {
    if (!/HTTP 404/.test(read.stderr)) {
      out.line('fail', `gh api ${environment}: exit ${String(read.code)}`);
      return;
    }
    policy = 'missing';
  } else {
    const text = read.stdout.trim();
    let value: unknown;
    try {
      value = JSON.parse(text === '' ? 'null' : text);
    } catch {
      value = undefined;
    }
    const parsed = BranchPolicy.safeParse(value);
    if (!parsed.success) {
      out.line('fail', `gh api ${environment}: unexpected output`);
      return;
    }
    policy = parsed.data;
  }
  const existing: { name: string; type: string }[] = [];
  if (policy !== 'missing' && policy?.custom_branch_policies === true) {
    const list = await cli(ctx, 'gh', listArgs, { mutating: false });
    if (list.code !== 0) {
      out.line(
        'fail',
        `gh api ${environment}/deployment-branch-policies: exit ${String(list.code)}`,
      );
      return;
    }
    for (const line of list.stdout.split('\n')) {
      if (line.trim() === '') {
        continue;
      }
      const [name = '', type = ''] = line.split('\t');
      existing.push({ name, type: type.trim() });
    }
  }
  const plan = planReleaseTagRule(repo, policy, existing);
  if (plan.ownerCheck !== null) {
    out.line('owner-check', plan.ownerCheck);
    return;
  }
  if (plan.calls.length === 0) {
    out.line('ok', `tag rule ${RELEASE_TAG_RULE.name} already in the GitHub Environment staging`);
    return;
  }
  for (const call of plan.calls) {
    const result = await cli(ctx, 'gh', call.args, { mutating: call.mutating });
    if (result.code !== 0) {
      out.line('fail', `gh ${call.args.join(' ')}: exit ${String(result.code)}`);
      return;
    }
  }
  out.line('ok', `tag rule ${RELEASE_TAG_RULE.name} added to the GitHub Environment staging`);
}

// Whether the staging Firebase secret exists, by name only: never read, never set (OPS-gh-secrets).
async function reportFirebaseSecret(ctx: Ctx, out: StepPrinter): Promise<void> {
  if (ctx.args.env !== 'staging') {
    return;
  }
  const result = await cli(
    ctx,
    'gh',
    ['secret', 'list', '--env', 'staging', '--json', 'name', '--jq', '.[].name'],
    { mutating: false },
  );
  if (ctx.args.dryRun) {
    out.line('skip', 'dry-run: GOOGLE_SERVICES_JSON not checked');
    return;
  }
  if (result.code !== 0) {
    out.line('fail', `gh secret list --env staging: exit ${String(result.code)}`);
    return;
  }
  const names = result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const line = firebaseSecretReport(names);
  ctx.firebaseSecretAbsent = line !== null;
  if (line !== null) {
    ctx.io.out(line);
  }
}

/** The pipeline workflows' monthly AI budget in US dollars where GitHub holds none (OPS-gh-secrets). */
export const AI_BUDGET_USD = '42';

/** The values step 12 copies to the GitHub staging Environment for the AI and perf workflows. */
export const STAGING_GITHUB_NAMES = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_API_KEY_2',
  'AI_BUDGET_USD',
  'PERF_REVIEW_CODE',
  'PERF_BASE_URL',
] as const;
type StagingGithubName = (typeof STAGING_GITHUB_NAMES)[number];

const VariableValues = z.array(z.looseObject({ name: z.string(), value: z.string().optional() }));
/** The variables of staging's GitHub Environment; a dry run knows their names alone. */
type StagingVariables = ReadonlyMap<string, string | null>;

/**
 * Reads staging's variables, or answers null after a `fail` line. A dry run reads the names, which
 * tells it what a real run keeps; where it cannot, it takes every variable as unset and says so.
 */
async function readStagingVariables(ctx: Ctx, out: StepPrinter): Promise<StagingVariables | null> {
  const args = ctx.args.dryRun
    ? STAGING_VARIABLE_NAMES
    : ['variable', 'list', '--env', 'staging', '--json', 'name,value'];
  const listed = await cli(ctx, 'gh', args, { mutating: false });
  const entries = listed.code === 0 ? parseJson(VariableValues, listed.stdout) : null;
  if (entries === null) {
    const reason = listed.code === 0 ? 'unexpected output' : `exit ${String(listed.code)}`;
    const line = `gh variable list --env staging: ${reason}`;
    if (ctx.args.dryRun) {
      out.line('skip', `dry-run: ${line}; every variable is taken as unset`);
      return new Map();
    }
    out.line('fail', line);
    return null;
  }
  return new Map(entries.map((entry) => [entry.name, entry.value ?? null]));
}

// A secret cannot be read back, so it is set on every run that has its value, on standard input.
async function setStagingSecret(
  ctx: Ctx,
  out: StepPrinter,
  name: StagingGithubName,
  value: string | undefined,
  skip: string,
): Promise<boolean> {
  if (value === undefined) {
    out.line('skip', skip);
    ctx.githubValues.set(name, 'skipped');
    return true;
  }
  const result = await cli(ctx, 'gh', ['secret', 'set', name, '--env', 'staging'], {
    stdin: value,
    mutating: true,
  });
  if (result.code !== 0) {
    out.line('fail', `gh secret set ${name}: exit ${String(result.code)}`);
    ctx.githubValues.set(name, 'skipped');
    return false;
  }
  ctx.githubValues.set(name, ctx.args.dryRun ? 'skipped' : 'set');
  out.line(
    ctx.args.dryRun ? 'skip' : 'ok',
    ctx.args.dryRun ? `dry-run: ${name} not set` : `${name} set in the GitHub Environment staging`,
  );
  return true;
}

// A variable is set only when the Environment does not already hold the same value. A budget is set
// only when it holds none, so that one that is there stays (D-1155).
async function setStagingVariable(
  ctx: Ctx,
  out: StepPrinter,
  current: StagingVariables,
  name: StagingGithubName,
  value: string,
): Promise<boolean> {
  if (name === 'AI_BUDGET_USD' && current.has(name) && current.get(name) !== value) {
    out.line('skip', `${name} is kept`);
    ctx.githubValues.set(name, 'set');
    return true;
  }
  if (current.get(name) === value) {
    out.line('skip', `${name} unchanged`);
    ctx.githubValues.set(name, 'set');
    return true;
  }
  const result = await cli(
    ctx,
    'gh',
    ['variable', 'set', name, '--env', 'staging', '--body', value],
    { mutating: true },
  );
  if (result.code !== 0) {
    out.line('fail', `gh variable set ${name}: exit ${String(result.code)}`);
    ctx.githubValues.set(name, 'skipped');
    return false;
  }
  ctx.githubValues.set(name, ctx.args.dryRun ? 'skipped' : 'set');
  out.line(
    ctx.args.dryRun ? 'skip' : 'ok',
    ctx.args.dryRun ? `dry-run: ${name} not set` : `${name} set in the GitHub Environment staging`,
  );
  return true;
}

/**
 * The pipeline keys, the AI budget and the perf values into staging's GitHub Environment (OPS-gh-
 * secrets): never onto Railway, and never on production. No value is printed.
 */
async function copyStagingValues(
  ctx: Ctx,
  out: StepPrinter,
  current: StagingVariables,
): Promise<void> {
  if (ctx.args.env !== 'staging') {
    // Production's Environment gets none of them, and no line names them there.
    out.line('skip', 'the pipeline key, the AI budget and the perf values: staging only');
    for (const name of STAGING_GITHUB_NAMES) {
      ctx.githubValues.set(name, 'skipped');
    }
    return;
  }
  const pipelineKey = INPUT_KEYS.ANTHROPIC_PIPELINE_API_KEY.ownerInput;
  if (
    !(await setStagingSecret(
      ctx,
      out,
      'ANTHROPIC_API_KEY',
      ctx.inputs.ANTHROPIC_PIPELINE_API_KEY,
      `ANTHROPIC_API_KEY (${pipelineKey})`,
    ))
  ) {
    return;
  }
  if (
    !(await setStagingSecret(
      ctx,
      out,
      'ANTHROPIC_API_KEY_2',
      ctx.inputs.ANTHROPIC_PIPELINE_API_KEY_2,
      `ANTHROPIC_API_KEY_2 (${pipelineKey})`,
    ))
  ) {
    return;
  }
  if (!(await setStagingVariable(ctx, out, current, 'AI_BUDGET_USD', AI_BUDGET_USD))) {
    return;
  }
  if (
    !(await setStagingSecret(
      ctx,
      out,
      'PERF_REVIEW_CODE',
      ctx.inputs.REVIEW_SIGNIN_CODE,
      'PERF_REVIEW_CODE: no review pair in .env.railway.staging',
    ))
  ) {
    return;
  }
  const host = ctx.variant.host;
  if (host === null) {
    out.line('skip', 'PERF_BASE_URL (OI-domain)');
    ctx.githubValues.set('PERF_BASE_URL', 'skipped');
    return;
  }
  await setStagingVariable(ctx, out, current, 'PERF_BASE_URL', `https://${host}`);
}

async function stepTokens(ctx: Ctx, out: StepPrinter): Promise<void> {
  if (!(await setProjectToken(ctx, out))) {
    return;
  }
  if (!(await copyDataValues(ctx, out))) {
    return;
  }
  if (!(await copyHomeDataValues(ctx, out))) {
    return;
  }
  await copyFecKey(ctx, out);
  const current: StagingVariables | null =
    ctx.args.env === 'staging' ? await readStagingVariables(ctx, out) : new Map();
  if (current === null) {
    return;
  }
  await setLabelsBudget(ctx, out, current);
  await addReleaseTagRule(ctx, out);
  await reportFirebaseSecret(ctx, out);
  await copyStagingValues(ctx, out, current);
}

const FAILED_STATES = new Set(['FAILED', 'CRASHED', 'REMOVED']);

/**
 * Polls until the service's newest deployment is SUCCESS; with `after`, only a deployment newer
 * than that one counts, so a redeploy is not taken for done while the old deployment is listed.
 */
async function waitForDeployment(
  ctx: Ctx,
  out: StepPrinter,
  service: string,
  after: Deployment | null = null,
): Promise<boolean> {
  for (let attempt = 1; attempt <= 90; attempt += 1) {
    const list = await readDeployments(ctx, service);
    const found = list === null ? null : newest(list);
    const latest = found !== null && after !== null && !isNewer(found, after) ? null : found;
    if (latest?.status === 'SUCCESS') {
      return true;
    }
    if (latest !== null && FAILED_STATES.has(latest.status)) {
      out.line('fail', `${service} deployment ${latest.status}`);
      return false;
    }
    if (attempt < 90) {
      await ctx.sleep(10_000);
    }
  }
  out.line('fail', `${service} deployment not SUCCESS after 90 polls`);
  return false;
}

async function readyzAnswers(ctx: Ctx, host: string): Promise<boolean> {
  try {
    const response = await ctx.fetch(`https://${host}/readyz`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status !== 200) {
      return false;
    }
    const body = parseJson(z.looseObject({ db: z.string() }), await response.text());
    return body?.db === 'ok';
  } catch {
    return false;
  }
}

/**
 * The home's values production's GitHub Environment does not hold, asked by name; null when the
 * variables cannot be listed. A dry run printed the lists without reading them and takes them as set.
 */
async function missingHomeValues(
  ctx: Ctx,
  secrets: readonly { name: string }[],
): Promise<string[] | null> {
  if (ctx.args.env !== 'production') {
    return [];
  }
  const listed = await cli(
    ctx,
    'gh',
    ['variable', 'list', '--env', ctx.args.env, '--json', 'name'],
    { mutating: false },
  );
  if (ctx.args.dryRun) {
    return [];
  }
  const variables = listed.code === 0 ? parseJson(NamedArray, listed.stdout) : null;
  if (variables === null) {
    return null;
  }
  const held = { secret: secrets, variable: variables };
  return HOME_DATA_COPIES.filter(
    (copy) => !held[copy.kind].some((item) => item.name === copy.name),
  ).map((copy) => copy.name);
}

async function stepRedeploy(ctx: Ctx, out: StepPrinter): Promise<void> {
  const env = ctx.args.env;
  const host = ctx.variant.host;
  if (host === null) {
    out.line('fail', `brand.json: variants.${env}.host is not set (OI-domain)`);
    return;
  }
  // The admin service is deployed from its own repository, never from here (D-801).
  for (const service of ['api', 'worker']) {
    const result = await cli(
      ctx,
      'railway',
      ['redeploy', '--service', service, '--environment', env, '--yes'],
      { mutating: true },
    );
    if (result.code !== 0) {
      out.line('fail', `redeploy ${service}: exit ${String(result.code)}`);
      ctx.failHint = waitHint(ctx, service);
      return;
    }
  }
  if (ctx.args.dryRun) {
    ctx.io.out(`dry-run curl -fsS https://${host}/readyz`);
    out.line('skip', 'dry-run: deployment poll and /readyz');
  } else {
    for (const service of ['api', 'worker']) {
      if (!(await waitForDeployment(ctx, out, service))) {
        return;
      }
    }
    if (!(await readyzAnswers(ctx, host))) {
      out.line('fail', `/readyz on ${env} does not answer 200 with db ok`);
      // The host answers only once its CNAME resolves and Railway has issued its certificate.
      ctx.failHint = `check that ${host} resolves to the CNAME target Railway shows for the api domain and that Railway shows its certificate (RB-infra item 15)`;
      return;
    }
    out.line('ok', 'api and worker deployed; /readyz answers db ok');
  }
  const tokenSecret = projectTokenSecret(env);
  const ready = readyVariable(env);
  const secrets = await cli(ctx, 'gh', ['secret', 'list', '--env', env, '--json', 'name'], {
    mutating: false,
  });
  // Names only. A dry run printed the list without reading it: the token counts as in GitHub
  // only when step 12 passed it on in this run.
  let names: { name: string }[] | null = ctx.tokenSetInRun ? [{ name: tokenSecret }] : [];
  if (!ctx.args.dryRun) {
    names = secrets.code === 0 ? parseJson(NamedArray, secrets.stdout) : null;
  }
  if (names === null) {
    out.line('fail', `gh secret list --env ${env}: unexpected output`);
    return;
  }
  const missingHome = await missingHomeValues(ctx, names);
  if (missingHome === null) {
    out.line('fail', `gh variable list --env ${env}: unexpected output; ${ready} not set`);
    return;
  }
  const hasToken = names.some((item) => item.name === tokenSecret);
  if (!hasToken) {
    out.line('owner-check', `${ready} waits for the project token`);
  }
  if (missingHome.length > 0) {
    // The jobs this variable switches on would find no edition to promote.
    const command = bootstrapCommand(ctx, 'tokens');
    out.line(
      'owner-check',
      `${ready} waits for ${missingHome.join(', ')} in the GitHub Environment ${env}; run: ${command}`,
    );
    ctx.nextNote ??= `run: ${command}, then: ${bootstrapCommand(ctx, 'redeploy')}`;
  }
  if (!hasToken || missingHome.length > 0) {
    return;
  }
  const set = await cli(ctx, 'gh', ['variable', 'set', ready, '--body', 'true'], {
    mutating: true,
  });
  if (set.code !== 0) {
    out.line('fail', `gh variable set ${ready}: exit ${String(set.code)}`);
    return;
  }
  ctx.readyVariableSet = !ctx.args.dryRun;
  out.line('ok', ctx.args.dryRun ? `dry-run: ${ready} not set` : `${ready} set`);
}

async function stepReport(ctx: Ctx): Promise<void> {
  const out = (detail: string): void => {
    ctx.io.out(`report ${detail}`);
  };
  out(`environment ${ctx.args.env}`);
  for (const service of ['postgres', 'api', 'worker', 'backup', 'admin']) {
    const list = await readDeployments(ctx, service);
    if (ctx.args.dryRun) {
      out(`service ${service} not read in a dry run`);
      continue;
    }
    const latest = list === null ? undefined : newest(list);
    const status = latest === undefined ? 'unknown' : (latest?.status ?? 'none');
    out(`service ${service} ${status}`);
  }
  out('buckets media data backups legal');
  out(`cors ${ctx.corsVerified ? 'verified' : 'not verified'}`);
  out(`limits ${ctx.limitsVerified ? 'verified' : 'not verified'}`);
  for (const check of ctx.ownerChecks) {
    out(`owner-check ${check}`);
  }
  for (const [key, row] of Object.entries(INPUT_KEYS)) {
    // APP_SECRET_PREVIOUS is given only for a rotation, so its absence is the normal state.
    if (
      row.setByThisVersion &&
      row.ownerInput.startsWith('OI-') &&
      isInputKey(key) &&
      ctx.inputs[key] === undefined
    ) {
      out(`absent ${key} (${waitingOn(ctx.args.env, key, [row.ownerInput])})`);
    }
  }
  if (ctx.firebaseSecretAbsent) {
    out('absent GOOGLE_SERVICES_JSON (OI-firebase)');
  }
  out(`github data values ${ctx.dataValuesSet ? 'set' : 'not set'}`);
  if (ctx.args.env === 'production') {
    out(`github home data values ${ctx.homeValuesSet ? 'set' : 'not set'}`);
  }
  // The pipeline and perf values are staging's alone, so a production report does not name them.
  if (ctx.args.env === 'staging') {
    for (const name of STAGING_GITHUB_NAMES) {
      out(`github ${name} ${ctx.githubValues.get(name) ?? 'skipped'}`);
    }
  }
  out(`ready-variable ${ctx.readyVariableSet ? 'set' : 'not set'}`);
}

type StepRunner = (ctx: Ctx, out: StepPrinter) => Promise<void>;

const STEPS: Record<Exclude<StepName, 'preflight' | 'report'>, StepRunner> = {
  environment: stepEnvironment,
  apply: stepApply,
  'generate-secrets': stepGenerateSecrets,
  seal: stepSeal,
  'owner-values': stepOwnerValues,
  database: stepDatabase,
  'key-log': stepKeyLog,
  'bucket-cors': stepBucketCors,
  'usage-limits': stepUsageLimits,
  'service-config-fallbacks': stepServiceConfigFallbacks,
  'volume-backups': stepVolumeBackups,
  tokens: stepTokens,
  redeploy: stepRedeploy,
};

/** Runs one step; resolves true when it failed. An unexpected error prints its class name only. */
async function runStep(
  ctx: Ctx,
  step: Exclude<StepName, 'preflight' | 'report'>,
): Promise<boolean> {
  const out = new StepPrinter(ctx, step);
  try {
    await STEPS[step](ctx, out);
  } catch (error) {
    const detail =
      error instanceof StepError ? error.message : error instanceof Error ? error.name : 'error';
    out.line('fail', detail);
  }
  return out.failed;
}

type Prompt = (question: string, options: { hidden: boolean }) => Promise<string | null>;

/**
 * A prompt on a line stream. Once the input has ended, every later prompt answers null at once, as
 * the first one to meet the end does (D-849): readline never closes on a stream that ended before.
 */
export function createPrompt(input: Readable & { isTTY?: boolean }, output: Writable): Prompt {
  let ended = input.readableEnded;
  input.once('end', () => {
    ended = true;
  });
  return (question, options) =>
    new Promise((resolvePromise) => {
      if (ended || input.readableEnded) {
        resolvePromise(null);
        return;
      }
      let muted = false;
      const echo = new Writable({
        write(chunk: Buffer, _encoding, callback) {
          if (!muted) {
            output.write(chunk);
          }
          callback();
        },
      });
      const rl = createInterface({ input, output: echo, terminal: input.isTTY === true });
      let answered = false;
      rl.on('close', () => {
        if (!answered) {
          resolvePromise(null);
        }
      });
      rl.question(`${question} `, (answer) => {
        answered = true;
        if (options.hidden) {
          output.write('\n');
        }
        rl.close();
        resolvePromise(answer);
      });
      muted = options.hidden;
    });
}

let stdinPrompt: Prompt | null = null;

function defaultPrompt(question: string, options: { hidden: boolean }): Promise<string | null> {
  stdinPrompt ??= createPrompt(process.stdin, process.stdout);
  return stdinPrompt(question, options);
}

/** Runs the bootstrap; resolves with the exit code: 0 done, 1 a step failed, 2 a usage error. */
export async function runBootstrap(argv: readonly string[], io: BootstrapIo): Promise<number> {
  let args: BootstrapArgs;
  try {
    args = parseBootstrapArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      io.out(`usage: ${error.message}; ${USAGE}`);
      return 2;
    }
    throw error;
  }
  const variant: BrandVariant = BRAND.variants[args.env];
  const ctx: Ctx = {
    args,
    io,
    variant,
    prompt: io.prompt ?? defaultPrompt,
    randomBytes: io.randomBytes ?? cryptoRandomBytes,
    createS3:
      io.createS3 ??
      ((credentials) =>
        createS3Client({
          endpoint: credentials.endpoint,
          region: credentials.region,
          accessKeyId: credentials.accessKeyId,
          secretAccessKey: credentials.secretAccessKey,
          forcePathStyle: false,
        })),
    fetch: io.fetch ?? fetch,
    sleep:
      io.sleep ??
      ((ms) =>
        new Promise((resolvePromise) => {
          setTimeout(resolvePromise, ms);
        })),
    inputs: {},
    publicKeyPem: null,
    applePrivateKeyPem: null,
    generated: new Map(),
    setInRun: new Map(),
    ownerChecks: [],
    corsVerified: false,
    limitsVerified: false,
    readyVariableSet: false,
    tokenSetInRun: false,
    dataValuesSet: false,
    homeValuesSet: false,
    firebaseSecretAbsent: false,
    githubValues: new Map(),
    stopRun: false,
    failHint: null,
    nextNote: null,
  };
  if (!(await preflight(ctx))) {
    io.out(`next fix what each preflight line names; then run: ${rerunCommand(ctx, null)}`);
    return 1;
  }
  const selected: readonly StepName[] =
    args.only === null
      ? STEP_NAMES.filter((step) => !ONLY_BY_NAME.has(step))
      : args.only === 'preflight'
        ? []
        : [args.only];
  let failedStep: StepName | null = null;
  for (const step of selected) {
    if (step === 'preflight' || step === 'report') {
      continue;
    }
    if (await runStep(ctx, step)) {
      failedStep = step;
      break;
    }
    if (ctx.stopRun) {
      return 0;
    }
  }
  if (selected.includes('report')) {
    await stepReport(ctx);
  }
  if (failedStep !== null) {
    const hint =
      ctx.failHint ??
      'run the command the fail line names by hand to read its message, and fix the cause';
    io.out(`next ${hint}; then run: ${rerunCommand(ctx, failedStep)}`);
    return 1;
  }
  if (ctx.nextNote !== null) {
    io.out(`next ${ctx.nextNote}`);
  }
  return 0;
}

/**
 * The command to run after a failure: the same `--only` step when one was given; `--only redeploy`
 * when the last step failed, since every step before it is done; otherwise the whole run, whose
 * steps each check their state first (D-840). A rotation is finished by its runbook instead.
 */
function rerunCommand(ctx: Ctx, failedStep: StepName | null): string {
  if (ctx.args.rotate !== null) {
    return `the step RB-rotate-secrets names for --rotate ${ctx.args.rotate}`;
  }
  if (ctx.args.only !== null) {
    return bootstrapCommand(ctx, ctx.args.only);
  }
  return bootstrapCommand(ctx, failedStep === 'redeploy' ? 'redeploy' : null);
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runBootstrap(process.argv.slice(2), {
    repoRoot: repoRoot(),
    home: homedir(),
    env: process.env,
    out: (line) => {
      console.log(line);
    },
  });
}
