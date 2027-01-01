import { generateKeyPairSync } from 'node:crypto';
import { EnvError, createLogger } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WORKER_OWNER_INPUTS, loadEnv, logMissingOwnerInputs, missingOwnerInputs } from './env.ts';

const FIXTURE_KEY = 're_fixture_0000000000';
const FIXTURE_FROM = 'Fixture <alerts@mail.example.test>';
const FIXTURE_ADMINS = 'admin@example.test';
const FIXTURE_EXPO_TOKEN = 'fixture-expo-token-0001';
const FIXTURE_AI_KEY = 'sk-ant-fixture-000000000000000000';
// The local constant of the .env.example files: never a real secret.
const LOCAL_APP_SECRET = '0'.repeat(64);
const APPLE_VARIABLES = ['APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY'] as const;
const MEDIA_VARIABLES = [
  'MEDIA_BUCKET',
  'MEDIA_ENDPOINT',
  'MEDIA_REGION',
  'MEDIA_ACCESS_KEY_ID',
  'MEDIA_SECRET_ACCESS_KEY',
] as const;
const DATA_VARIABLES = [
  'DATA_BUCKET',
  'DATA_ENDPOINT',
  'DATA_REGION',
  'DATA_ACCESS_KEY_ID',
  'DATA_SECRET_ACCESS_KEY',
] as const;
const LEGAL_VARIABLES = [
  'LEGAL_BUCKET',
  'LEGAL_ENDPOINT',
  'LEGAL_REGION',
  'LEGAL_ACCESS_KEY_ID',
  'LEGAL_SECRET_ACCESS_KEY',
] as const;
const APPLE_OWNER_INPUTS = APPLE_VARIABLES.map((variable) => ({
  variable,
  ownerInput: 'OI-apple-identifiers',
}));
const EXPO_OWNER_INPUT = { variable: 'EXPO_ACCESS_TOKEN', ownerInput: 'OI-expo-push' };
const AI_OWNER_INPUT = { variable: 'ANTHROPIC_API_KEY', ownerInput: 'OI-anthropic-workspaces' };

/** A PKCS#8 PEM made for the test, never a real key. */
function fixturePem(): string {
  return generateKeyPairSync('ec', {
    namedCurve: 'P-256',
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
}

type Source = Record<string, string | undefined>;

function infra(appEnv: string, extra: Source = {}): Source {
  return {
    NODE_ENV: 'test',
    APP_ENV: appEnv,
    DATABASE_URL: 'postgresql://fixture:fixture@localhost:5432/fixture',
    PUBLIC_URL: 'https://app.example.test',
    ADMIN_URL: 'https://admin.example.test',
    BACKUPS_BUCKET: 'backups',
    BACKUPS_ENDPOINT: 'http://localhost:8333',
    BACKUPS_REGION: 'us-east-1',
    BACKUPS_ACCESS_KEY_ID: 'fixture-access',
    BACKUPS_SECRET_ACCESS_KEY: 'fixture-secret',
    MEDIA_BUCKET: 'media',
    MEDIA_ENDPOINT: 'http://localhost:8333',
    MEDIA_REGION: 'us-east-1',
    MEDIA_ACCESS_KEY_ID: 'fixture-access',
    MEDIA_SECRET_ACCESS_KEY: 'fixture-secret',
    // The values of apps/worker/.env.example.
    DATA_BUCKET: 'dev-data',
    DATA_ENDPOINT: 'http://localhost:8333',
    DATA_REGION: 'us-east-1',
    DATA_ACCESS_KEY_ID: 'osdev',
    DATA_SECRET_ACCESS_KEY: 'osdev-secret-key',
    LEGAL_BUCKET: 'legal',
    LEGAL_ENDPOINT: 'http://localhost:8333',
    LEGAL_REGION: 'us-east-1',
    LEGAL_ACCESS_KEY_ID: 'osdev',
    LEGAL_SECRET_ACCESS_KEY: 'osdev-secret-key',
    APP_SECRET: LOCAL_APP_SECRET,
    ...extra,
  };
}

function deployed(appEnv: 'staging' | 'production', extra: Source = {}): Source {
  return infra(appEnv, {
    RESEND_API_KEY: FIXTURE_KEY,
    EMAIL_FROM: FIXTURE_FROM,
    ADMIN_EMAILS: FIXTURE_ADMINS,
    EXPO_ACCESS_TOKEN: FIXTURE_EXPO_TOKEN,
    ANTHROPIC_API_KEY: FIXTURE_AI_KEY,
    AI_BUDGET_USD: '8',
    ...extra,
  });
}

function refusal(source: Source): EnvError {
  try {
    loadEnv(source);
  } catch (error) {
    if (error instanceof EnvError) {
      return error;
    }
    throw error;
  }
  throw new Error('loadEnv accepted the source');
}

function captured(): {
  lines: Record<string, unknown>[];
  raw: string[];
  logger: ReturnType<typeof createLogger>;
} {
  const raw: string[] = [];
  const logger = createLogger({
    service: 'worker',
    level: 'debug',
    sink: (line) => {
      raw.push(line);
    },
  });
  return {
    raw,
    get lines() {
      return raw.map((line) => JSON.parse(line) as Record<string, unknown>); // lines the logger wrote as JSON objects
    },
    logger,
  };
}

const LOGGER_KEYS = ['time', 'level', 'service', 'event'];

describe('loadEnv', () => {
  it('starts with no owner input in local and ci', () => {
    for (const appEnv of ['local', 'ci']) {
      const env = loadEnv(infra(appEnv));
      expect(env.RESEND_API_KEY).toBeNull();
      expect(env.EMAIL_FROM).toBeNull();
      expect(env.ADMIN_EMAILS).toBeNull();
      expect(missingOwnerInputs(env)).toEqual([
        { variable: 'RESEND_API_KEY', ownerInput: 'OI-resend' },
        { variable: 'EMAIL_FROM', ownerInput: 'OI-resend' },
        { variable: 'ADMIN_EMAILS', ownerInput: 'OI-admin-emails' },
        ...APPLE_OWNER_INPUTS,
        EXPO_OWNER_INPUT,
        AI_OWNER_INPUT,
      ]);
      const log = captured();
      logMissingOwnerInputs(env, log.logger);
      expect(log.lines).toHaveLength(8);
      expect(log.lines.map((line) => line.variable)).toEqual([
        'RESEND_API_KEY',
        'EMAIL_FROM',
        'ADMIN_EMAILS',
        ...APPLE_VARIABLES,
        'EXPO_ACCESS_TOKEN',
        'ANTHROPIC_API_KEY',
      ]);
      for (const line of log.lines) {
        expect(line.level).toBe('warn');
        expect(line.event).toBe('env.input_missing');
        expect(Object.keys(line).sort()).toEqual([...LOGGER_KEYS, 'ownerInput', 'variable'].sort());
      }
      expect(log.lines.map((line) => line.ownerInput)).toEqual([
        'OI-resend',
        'OI-resend',
        'OI-admin-emails',
        'OI-apple-identifiers',
        'OI-apple-identifiers',
        'OI-apple-identifiers',
        'OI-expo-push',
        'OI-anthropic-workspaces',
      ]);
    }
  });

  it('starts in local with no owner input', () => {
    const env = loadEnv(infra('local', { APPLE_BUNDLE_ID: undefined }));
    for (const variable of APPLE_VARIABLES) {
      expect(env[variable]).toBeNull();
    }
    expect(env.EMAIL_MONTHLY_QUOTA).toBe(3000);
    expect(env.EMAIL_DAILY_QUOTA).toBe(100);
    expect(env.APP_SECRET).toBe(LOCAL_APP_SECRET);
    expect(env.APP_SECRET_PREVIOUS).toBeNull();
    const log = captured();
    logMissingOwnerInputs(env, log.logger);
    const missing = log.lines
      .filter((line) => line.event === 'env.input_missing')
      .map((line) => line.variable);
    expect(missing).toEqual([
      'RESEND_API_KEY',
      'EMAIL_FROM',
      'ADMIN_EMAILS',
      ...APPLE_VARIABLES,
      'EXPO_ACCESS_TOKEN',
      'ANTHROPIC_API_KEY',
    ]);
    // The worker reads neither client id (D-423), so neither is reported.
    expect(missing).not.toContain('APPLE_BUNDLE_ID');
    expect(missing).not.toContain('APPLE_SERVICES_ID');
  });

  it('lists the eight owner inputs in report order', () => {
    expect(WORKER_OWNER_INPUTS.map((row) => row.variable)).toEqual([
      'RESEND_API_KEY',
      'EMAIL_FROM',
      'ADMIN_EMAILS',
      ...APPLE_VARIABLES,
      'EXPO_ACCESS_TOKEN',
      'ANTHROPIC_API_KEY',
    ]);
  });

  it('stops without the media bucket', () => {
    for (const variable of MEDIA_VARIABLES) {
      expect(refusal(infra('ci', { [variable]: undefined })).variables).toEqual([variable]);
      expect(refusal(deployed('staging', { [variable]: undefined })).variables).toEqual([variable]);
    }
    const env = loadEnv(infra('ci'));
    expect(env.MEDIA_BUCKET).toBe('media');
    expect(env.MEDIA_ENDPOINT).toBe('http://localhost:8333');
    expect(refusal(infra('ci', { MEDIA_ENDPOINT: 'ftp://store.example.test' })).variables).toEqual([
      'MEDIA_ENDPOINT',
    ]);
  });

  it('stops without the data bucket', () => {
    const values = infra('ci');
    for (const variable of DATA_VARIABLES) {
      const missing = refusal(infra('ci', { [variable]: undefined }));
      expect(missing.variables).toEqual([variable]);
      expect(refusal(deployed('staging', { [variable]: undefined })).variables).toEqual([variable]);
      // The refusal names the variable and holds none of the values.
      for (const name of DATA_VARIABLES) {
        const value = values[name] ?? '';
        expect(missing.message).not.toContain(value);
        expect(JSON.stringify(missing.variables)).not.toContain(value);
      }
    }
    const env = loadEnv(values);
    expect(env.DATA_BUCKET).toBe('dev-data');
    expect(env.DATA_ENDPOINT).toBe('http://localhost:8333');
    expect(refusal(infra('ci', { DATA_ENDPOINT: 'ftp://store.example.test' })).variables).toEqual([
      'DATA_ENDPOINT',
    ]);
  });

  it('has a key log with both of its secrets, none without them, and refuses a half or a bad one', () => {
    const secret = (byte: number): string => Buffer.alloc(32, byte).toString('base64');
    const [names, signing] = [secret(1), secret(2)];
    const pair = { KEY_LOG_NAME_SECRET: names, KEY_LOG_SIGNING_KEY: signing };
    // A database of its own, on the server of the application and, on a developer's machine, with the same
    // account.
    expect(loadEnv(infra('local', pair)).keyLog).toEqual({
      databaseUrl: 'postgresql://fixture:fixture@localhost:5432/keylog',
      ...{ nameSecret: names, signingKey: signing, olderSigners: [] },
    });
    for (const make of [infra.bind(null, 'local'), deployed.bind(null, 'staging')]) {
      expect(loadEnv(make()).keyLog).toBeNull();
      for (const [left, right, wrong] of [
        [names, undefined, ['KEY_LOG_SIGNING_KEY']],
        [undefined, signing, ['KEY_LOG_NAME_SECRET']],
        [names, names, ['KEY_LOG_SIGNING_KEY']],
        [`${names}\n`, signing, ['KEY_LOG_NAME_SECRET']],
        [names, Buffer.alloc(31).toString('base64'), ['KEY_LOG_SIGNING_KEY']],
        ['0'.repeat(64), 'x', ['KEY_LOG_NAME_SECRET', 'KEY_LOG_SIGNING_KEY']],
        // The last sign holds two bits that no byte has: another text for the same secret.
        [names.replace(/.=$/, 'B='), signing, ['KEY_LOG_NAME_SECRET']],
      ] as const) {
        const error = refusal(make({ KEY_LOG_NAME_SECRET: left, KEY_LOG_SIGNING_KEY: right }));
        expect(error.variables).toEqual(wrong);
        expect(error.message).not.toContain(names.slice(0, 20));
      }
    }
  });

  it('opens the key log with the login of its writer once there is a password for it', () => {
    const secret = (byte: number): string => Buffer.alloc(32, byte).toString('base64');
    const pair = { KEY_LOG_NAME_SECRET: secret(1), KEY_LOG_SIGNING_KEY: secret(2) };
    const password = Buffer.alloc(32, 0xfb).toString('base64url');
    const env = loadEnv(deployed('staging', { ...pair, KEY_LOG_DB_PASSWORD: password }));
    expect(env.keyLog?.databaseUrl).toBe(
      `postgresql://keylog_writer:${password}@localhost:5432/keylog`,
    );
    expect(env.DATABASE_URL).not.toContain('keylog');
    // Deployed without it the log is missing like one without secrets, and the job says so: the login of the
    // application would write there where the script for the roles was never run.
    for (const where of ['staging', 'production'] as const) {
      expect(loadEnv(deployed(where, pair)).keyLog).toBeNull();
    }
    // Alone it makes no log, and one that would not stand in a URL as it is gets refused.
    expect(loadEnv(deployed('staging', { KEY_LOG_DB_PASSWORD: password })).keyLog).toBeNull();
    const error = refusal(deployed('staging', { ...pair, KEY_LOG_DB_PASSWORD: 'p@ss/word' }));
    expect(error.variables).toEqual(['KEY_LOG_DB_PASSWORD']);
    expect(error.message).not.toContain('p@ss');
  });

  it('knows the public keys that signed the log before, and refuses what is none', () => {
    const secret = (byte: number): string => Buffer.alloc(32, byte).toString('base64');
    const pair = { KEY_LOG_NAME_SECRET: secret(1), KEY_LOG_SIGNING_KEY: secret(2) };
    const key = (byte: number): string => Buffer.alloc(1312, byte).toString('base64');
    const older = (value: string | undefined) =>
      loadEnv(infra('local', { ...pair, KEY_LOG_OLDER_SIGNERS: value })).keyLog?.olderSigners;
    expect(older(undefined)).toEqual([]);
    expect(older('')).toEqual([]);
    expect(older(key(3))).toEqual([key(3)]);
    expect(older(`${key(3)},${key(4)}`)).toEqual([key(3), key(4)]);
    for (const wrong of [
      secret(2),
      `${key(3)},`,
      `${key(3)} `,
      key(3).replace(/w==$/, 'x=='),
    ]) {
      const error = refusal(infra('local', { ...pair, KEY_LOG_OLDER_SIGNERS: wrong }));
      expect(error.variables).toEqual(['KEY_LOG_OLDER_SIGNERS']);
    }
  });

  it('stops without APP_SECRET', () => {
    for (const source of [
      infra('local', { APP_SECRET: undefined }),
      infra('ci', { APP_SECRET: '' }),
      deployed('staging', { APP_SECRET: undefined }),
    ]) {
      expect(refusal(source).variables).toEqual(['APP_SECRET']);
    }
    const value = `${'a'.repeat(63)}g`;
    const error = refusal(infra('ci', { APP_SECRET_PREVIOUS: value }));
    expect(error.variables).toEqual(['APP_SECRET_PREVIOUS']);
    expect(error.message).not.toContain(value);
    const upper = 'ABCDEF0123456789'.repeat(4);
    expect(loadEnv(infra('ci', { APP_SECRET: upper })).APP_SECRET).toBe(upper.toLowerCase());
  });

  it('apple values', () => {
    const pem = fixturePem();
    const fixture = {
      APPLE_TEAM_ID: 'FIXTURE001',
      APPLE_KEY_ID: 'FIXTURE002',
      APPLE_PRIVATE_KEY: pem,
    };
    const all = loadEnv(infra('local', fixture));
    expect(all.APPLE_TEAM_ID).toBe('FIXTURE001');
    expect(all.APPLE_KEY_ID).toBe('FIXTURE002');
    expect(all.APPLE_PRIVATE_KEY).toBe(pem.trim());
    for (const left of APPLE_VARIABLES) {
      const env = loadEnv(infra('local', { ...fixture, [left]: undefined }));
      for (const variable of APPLE_VARIABLES) {
        if (variable === left) {
          expect(env[variable]).toBeNull();
        } else {
          expect(env[variable]).not.toBeNull();
        }
      }
      const log = captured();
      logMissingOwnerInputs(env, log.logger);
      expect(
        log.lines
          .filter((line) => line.event === 'env.input_missing')
          .map((line) => line.variable)
          .filter((variable) => String(variable).startsWith('APPLE_')),
      ).toEqual([left]);
    }
    // A key written with literal \n sequences gives the same key.
    const escaped = pem.trim().replaceAll('\n', '\\n');
    expect(escaped).not.toContain('\n');
    expect(loadEnv(infra('local', { APPLE_PRIVATE_KEY: escaped })).APPLE_PRIVATE_KEY).toBe(
      pem.trim(),
    );
    // A malformed value is unset in local and stops a deployed worker.
    const bad = loadEnv(infra('local', { APPLE_TEAM_ID: 'fixture001' }));
    expect(bad.APPLE_TEAM_ID).toBeNull();
    expect(bad.ownerInputReport.invalid).toEqual([
      { variable: 'APPLE_TEAM_ID', ownerInput: 'OI-apple-identifiers' },
    ]);
    expect(refusal(deployed('staging', { APPLE_TEAM_ID: 'fixture001' })).variables).toEqual([
      'APPLE_TEAM_ID',
    ]);
  });

  it('ignores APPLE_BUNDLE_ID and APPLE_SERVICES_ID', () => {
    const without = loadEnv(infra('local'));
    const withIds = loadEnv(
      infra('local', {
        APPLE_BUNDLE_ID: 'org.example.fixture',
        APPLE_SERVICES_ID: 'org.example.fixture.web',
      }),
    );
    expect(withIds).toEqual(without);
    expect(Object.keys(withIds)).not.toContain('APPLE_BUNDLE_ID');
    expect(Object.keys(withIds)).not.toContain('APPLE_SERVICES_ID');
    // Not even a malformed value is read.
    expect(() => loadEnv(deployed('staging', { APPLE_BUNDLE_ID: 'bad id' }))).not.toThrow();
  });

  it('quotas', () => {
    expect(loadEnv(infra('ci', { EMAIL_DAILY_QUOTA: '0' })).EMAIL_DAILY_QUOTA).toBe(0);
    expect(loadEnv(infra('ci', { EMAIL_MONTHLY_QUOTA: '50000' })).EMAIL_MONTHLY_QUOTA).toBe(50_000);
    expect(loadEnv(infra('ci', { EMAIL_MONTHLY_QUOTA: '10000000' })).EMAIL_MONTHLY_QUOTA).toBe(
      10_000_000,
    );
    for (const variable of ['EMAIL_MONTHLY_QUOTA', 'EMAIL_DAILY_QUOTA']) {
      for (const value of ['-1', '1.5', '10000001', 'x']) {
        expect(refusal(infra('ci', { [variable]: value })).variables).toEqual([variable]);
      }
    }
  });

  it('geocoding caps', () => {
    const unset = loadEnv(infra('ci'));
    expect([unset.GEO_MONTHLY_CAP, unset.GEO_DAILY_CAP]).toEqual([85_000, 2_800]);
    const set = loadEnv(infra('ci', { GEO_MONTHLY_CAP: '50000', GEO_DAILY_CAP: '200' }));
    expect([set.GEO_MONTHLY_CAP, set.GEO_DAILY_CAP]).toEqual([50_000, 200]);
    for (const variable of ['GEO_MONTHLY_CAP', 'GEO_DAILY_CAP']) {
      for (const value of ['0', '-1', '1.5', 'x', '10000001']) {
        expect(refusal(infra('ci', { [variable]: value })).variables).toEqual([variable]);
      }
    }
  });

  it('a deployed service needs its required inputs', () => {
    for (const appEnv of ['staging', 'production'] as const) {
      const env = loadEnv(deployed(appEnv));
      expect(env.RESEND_API_KEY).toBe(FIXTURE_KEY);
      expect(env.EMAIL_FROM).toBe(FIXTURE_FROM);
      expect(env.ADMIN_EMAILS).toEqual(['admin@example.test']);
      // The Apple variables may be unset on a deployed worker (D-557).
      expect(missingOwnerInputs(env)).toEqual(APPLE_OWNER_INPUTS);
      for (const name of [
        'RESEND_API_KEY',
        'EMAIL_FROM',
        'ADMIN_EMAILS',
        'EXPO_ACCESS_TOKEN',
        'ANTHROPIC_API_KEY',
        'AI_BUDGET_USD',
      ]) {
        expect(refusal(deployed(appEnv, { [name]: undefined })).variables).toEqual([name]);
      }
    }
  });

  it('the key and the sender go together', () => {
    expect(refusal(infra('local', { RESEND_API_KEY: FIXTURE_KEY })).variables).toEqual([
      'EMAIL_FROM',
      'RESEND_API_KEY',
    ]);
    expect(refusal(infra('local', { EMAIL_FROM: FIXTURE_FROM })).variables).toEqual([
      'EMAIL_FROM',
      'RESEND_API_KEY',
    ]);
  });

  it('backups settings are required everywhere', () => {
    expect(refusal(infra('local', { BACKUPS_BUCKET: undefined })).variables).toEqual([
      'BACKUPS_BUCKET',
    ]);
    expect(refusal(deployed('staging', { BACKUPS_ACCESS_KEY_ID: undefined })).variables).toEqual([
      'BACKUPS_ACCESS_KEY_ID',
    ]);
    expect(
      refusal(infra('ci', { BACKUPS_ENDPOINT: 'ftp://store.example.test' })).variables,
    ).toEqual(['BACKUPS_ENDPOINT']);
  });

  it('a malformed secret is reported by name without its value', () => {
    const value = marker();
    const cases: { source: Source; variable: string }[] = [
      { source: infra('local', { DATABASE_URL: `nope-${value}` }), variable: 'DATABASE_URL' },
      {
        source: deployed('staging', { RESEND_API_KEY: `bad-${value}` }),
        variable: 'RESEND_API_KEY',
      },
    ];
    for (const { source, variable } of cases) {
      const error = refusal(source);
      expect(error.variables).toEqual([variable]);
      expect(String(error)).not.toContain(value);
      expect(error.message).not.toContain(value);
      expect(JSON.stringify(error)).not.toContain(value);
      expect(String(error.stack)).not.toContain(value);
    }
  });

  it('a malformed owner value in local is treated as unset', () => {
    const env = loadEnv(infra('local', { ADMIN_EMAILS: 'not-an-email' }));
    expect(env.ADMIN_EMAILS).toBeNull();
    expect(env.ownerInputReport.invalid).toEqual([
      { variable: 'ADMIN_EMAILS', ownerInput: 'OI-admin-emails' },
    ]);
    const log = captured();
    logMissingOwnerInputs(env, log.logger);
    const invalid = log.lines.filter((line) => line.event === 'env.input_invalid');
    expect(invalid).toHaveLength(1);
    expect(invalid[0]).toMatchObject({
      level: 'warn',
      variable: 'ADMIN_EMAILS',
      ownerInput: 'OI-admin-emails',
    });
    expect(
      log.lines.some(
        (line) => line.event === 'env.input_missing' && line.variable === 'ADMIN_EMAILS',
      ),
    ).toBe(false);
    expect(log.raw.join('\n')).not.toContain('not-an-email');

    const value = marker();
    const pair = loadEnv(
      infra('local', { RESEND_API_KEY: `bad-${value}`, EMAIL_FROM: FIXTURE_FROM }),
    );
    expect(pair.RESEND_API_KEY).toBeNull();
    expect(pair.EMAIL_FROM).toBeNull();
    expect(pair.captureMail).toBe(true);
    const pairLog = captured();
    logMissingOwnerInputs(pair, pairLog.logger);
    expect(
      pairLog.lines
        .filter((line) => line.event === 'env.input_invalid')
        .map((line) => line.variable),
    ).toEqual(['RESEND_API_KEY']);
    expect(pairLog.raw.join('\n')).not.toContain(value);
  });

  it('the commit is optional and hex', () => {
    expect(loadEnv(infra('local')).RAILWAY_GIT_COMMIT_SHA).toBeNull();
    expect(
      loadEnv(infra('local', { RAILWAY_GIT_COMMIT_SHA: 'abc1234' })).RAILWAY_GIT_COMMIT_SHA,
    ).toBe('abc1234');
    expect(refusal(infra('local', { RAILWAY_GIT_COMMIT_SHA: 'xyz' })).variables).toEqual([
      'RAILWAY_GIT_COMMIT_SHA',
    ]);
  });

  it('envLabel equals APP_ENV', () => {
    for (const appEnv of ['local', 'ci'] as const) {
      expect(loadEnv(infra(appEnv)).envLabel).toBe(appEnv);
    }
    for (const appEnv of ['staging', 'production'] as const) {
      expect(loadEnv(deployed(appEnv)).envLabel).toBe(appEnv);
    }
  });

  it('captureMail follows the key', () => {
    expect(loadEnv(infra('local')).captureMail).toBe(true);
    expect(
      loadEnv(infra('local', { RESEND_API_KEY: FIXTURE_KEY, EMAIL_FROM: FIXTURE_FROM }))
        .captureMail,
    ).toBe(false);
    expect(loadEnv(deployed('staging')).captureMail).toBe(false);
  });

  it('the push token is optional in local and ci', () => {
    for (const appEnv of ['local', 'ci']) {
      const env = loadEnv(infra(appEnv));
      expect(env.EXPO_ACCESS_TOKEN).toBeNull();
      expect(env.capturePush).toBe(true);
      expect(missingOwnerInputs(env)).toContainEqual(EXPO_OWNER_INPUT);
      const log = captured();
      logMissingOwnerInputs(env, log.logger);
      expect(log.lines).toContainEqual(
        expect.objectContaining({
          level: 'warn',
          event: 'env.input_missing',
          variable: 'EXPO_ACCESS_TOKEN',
          ownerInput: 'OI-expo-push',
        }),
      );
    }
  });

  it('a deployed worker needs the push token', () => {
    for (const appEnv of ['staging', 'production'] as const) {
      const error = refusal(deployed(appEnv, { EXPO_ACCESS_TOKEN: undefined }));
      expect(error.variables).toEqual(['EXPO_ACCESS_TOKEN']);
      expect(error.message).toContain('EXPO_ACCESS_TOKEN');
      const env = loadEnv(deployed(appEnv));
      expect(env.EXPO_ACCESS_TOKEN).toBe(FIXTURE_EXPO_TOKEN);
      expect(env.capturePush).toBe(false);
      expect(missingOwnerInputs(env)).not.toContainEqual(EXPO_OWNER_INPUT);
    }
  });

  it('a malformed push token is reported by name', () => {
    const value = marker();
    const bad = `has a space ${value}`;
    for (const appEnv of ['staging', 'production'] as const) {
      const error = refusal(deployed(appEnv, { EXPO_ACCESS_TOKEN: bad }));
      expect(error.variables).toEqual(['EXPO_ACCESS_TOKEN']);
      expect(error.message).toContain('EXPO_ACCESS_TOKEN');
      expect(String(error)).not.toContain(value);
      expect(JSON.stringify(error)).not.toContain(value);
      expect(String(error.stack)).not.toContain(value);
    }
    for (const tooShort of ['short-token', 'x'.repeat(513)]) {
      expect(refusal(deployed('staging', { EXPO_ACCESS_TOKEN: tooShort })).variables).toEqual([
        'EXPO_ACCESS_TOKEN',
      ]);
    }
    // In local and ci a malformed token is treated as unset and reported by name only.
    const env = loadEnv(infra('ci', { EXPO_ACCESS_TOKEN: bad }));
    expect(env.EXPO_ACCESS_TOKEN).toBeNull();
    expect(env.capturePush).toBe(true);
    expect(env.ownerInputReport.invalid).toEqual([EXPO_OWNER_INPUT]);
    const log = captured();
    logMissingOwnerInputs(env, log.logger);
    expect(log.lines).toContainEqual(
      expect.objectContaining({ event: 'env.input_invalid', variable: 'EXPO_ACCESS_TOKEN' }),
    );
    expect(log.raw.join('\n')).not.toContain(value);
  });

  it('capture mode is off when the token is set', () => {
    const env = loadEnv(infra('ci', { EXPO_ACCESS_TOKEN: FIXTURE_EXPO_TOKEN }));
    expect(env.EXPO_ACCESS_TOKEN).toBe(FIXTURE_EXPO_TOKEN);
    expect(env.capturePush).toBe(false);
    expect(missingOwnerInputs(env)).not.toContainEqual(EXPO_OWNER_INPUT);
    expect(loadEnv(infra('local', { EXPO_ACCESS_TOKEN: 'x'.repeat(512) })).capturePush).toBe(false);
  });

  it('defaults the log level and the path style, and ignores unknown and later variables', () => {
    const env = loadEnv(
      infra('local', {
        CLAIMS_EMAIL: 'claims@example.test',
        MEDIA_BUCKET: 'media',
        SOMETHING_ELSE: 'x',
      }),
    );
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.S3_FORCE_PATH_STYLE).toBe(false);
    expect(Object.keys(env)).not.toContain('CLAIMS_EMAIL');
    expect(Object.keys(env)).not.toContain('SOMETHING_ELSE');
    expect(Object.isFrozen(env)).toBe(true);
  });

  it('an empty string counts as unset', () => {
    const env = loadEnv(infra('local', { RESEND_API_KEY: '', EMAIL_FROM: '' }));
    expect(env.RESEND_API_KEY).toBeNull();
    expect(env.EMAIL_FROM).toBeNull();
    expect(refusal(infra('local', { DATABASE_URL: '' })).variables).toEqual(['DATABASE_URL']);
  });

  it('the public URL is an origin', () => {
    for (const value of ['https://app.example.test/', 'https://app.example.test/x']) {
      expect(refusal(infra('local', { PUBLIC_URL: value })).variables).toEqual(['PUBLIC_URL']);
    }
  });

  it('admin addresses are normalised', () => {
    const env = loadEnv(infra('local', { ADMIN_EMAILS: ' Admin@Example.test , b@example.test ' }));
    expect(env.ADMIN_EMAILS).toEqual(['admin@example.test', 'b@example.test']);
    expect(refusal(deployed('staging', { ADMIN_EMAILS: 'not-an-email' })).variables).toEqual([
      'ADMIN_EMAILS',
    ]);
  });

  it('a missing APP_ENV is named alone', () => {
    expect(refusal(infra('local', { APP_ENV: undefined })).variables).toEqual(['APP_ENV']);
  });
  it('RESEND_DEBUG stops the process by name', () => {
    const value = marker();
    for (const source of [
      infra('local', { RESEND_DEBUG: '1' }),
      infra('ci', { RESEND_DEBUG: '1' }),
      deployed('staging', { RESEND_DEBUG: '1' }),
      deployed('production', { RESEND_DEBUG: 'true' }),
      infra('local', { RESEND_DEBUG: value }),
      infra('local', { RESEND_DEBUG: '' }),
    ]) {
      const error = refusal(source);
      expect(error.variables).toEqual(['RESEND_DEBUG']);
      expect(error.message).toContain('RESEND_DEBUG');
      expect(error.message).not.toContain(value);
      expect(JSON.stringify(error)).not.toContain(value);
    }
    expect(() => loadEnv(infra('local'))).not.toThrow();
  });

  it('a deployed service needs an https PUBLIC_URL', () => {
    for (const appEnv of ['staging', 'production'] as const) {
      expect(
        refusal(deployed(appEnv, { PUBLIC_URL: 'http://app.example.test' })).variables,
      ).toEqual(['PUBLIC_URL']);
      expect(loadEnv(deployed(appEnv)).PUBLIC_URL).toBe('https://app.example.test');
    }
    for (const appEnv of ['local', 'ci'] as const) {
      expect(loadEnv(infra(appEnv, { PUBLIC_URL: 'http://localhost:8081' })).PUBLIC_URL).toBe(
        'http://localhost:8081',
      );
    }
  });

  it('the screening key is optional in local and ci', () => {
    for (const appEnv of ['local', 'ci']) {
      const env = loadEnv(infra(appEnv));
      expect(env.ANTHROPIC_API_KEY).toBeNull();
      expect(env.AI_BUDGET_USD).toBeNull();
      expect(env.aiBudgetMicroUsd).toBeNull();
      expect(missingOwnerInputs(env)).toContainEqual(AI_OWNER_INPUT);
      const log = captured();
      logMissingOwnerInputs(env, log.logger);
      const lines = log.lines.filter((line) => line.variable === 'ANTHROPIC_API_KEY');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        level: 'warn',
        event: 'env.input_missing',
        ownerInput: 'OI-anthropic-workspaces',
      });
      expect(Object.keys(lines[0] ?? {}).sort()).toEqual(
        [...LOGGER_KEYS, 'ownerInput', 'variable'].sort(),
      );
    }
    // The budget may be set without the key.
    const budgetOnly = loadEnv(infra('ci', { AI_BUDGET_USD: '8' }));
    expect(budgetOnly.ANTHROPIC_API_KEY).toBeNull();
    expect(budgetOnly.aiBudgetMicroUsd).toBe(8_000_000);
    // With both, the key is read and no line names it.
    const both = loadEnv(infra('local', { ANTHROPIC_API_KEY: FIXTURE_AI_KEY, AI_BUDGET_USD: '8' }));
    expect(both.ANTHROPIC_API_KEY).toBe(FIXTURE_AI_KEY);
    expect(missingOwnerInputs(both)).not.toContainEqual(AI_OWNER_INPUT);
    const log = captured();
    logMissingOwnerInputs(both, log.logger);
    expect(log.lines.some((line) => line.variable === 'ANTHROPIC_API_KEY')).toBe(false);
    expect(log.raw.join('\n')).not.toContain(FIXTURE_AI_KEY);
  });

  it('a deployed worker needs the screening key and the budget', () => {
    for (const appEnv of ['staging', 'production'] as const) {
      const env = loadEnv(deployed(appEnv));
      expect(env.ANTHROPIC_API_KEY).toBe(FIXTURE_AI_KEY);
      expect(env.AI_BUDGET_USD).toBe(8);
      expect(env.aiBudgetMicroUsd).toBe(8_000_000);
      expect(missingOwnerInputs(env)).not.toContainEqual(AI_OWNER_INPUT);
      for (const name of ['ANTHROPIC_API_KEY', 'AI_BUDGET_USD']) {
        const error = refusal(deployed(appEnv, { [name]: undefined }));
        expect(error.variables).toEqual([name]);
        expect(error.message).toContain(name);
        expect(error.message).not.toContain(FIXTURE_AI_KEY);
      }
      expect(
        refusal(deployed(appEnv, { ANTHROPIC_API_KEY: undefined, AI_BUDGET_USD: undefined }))
          .variables,
      ).toEqual(['AI_BUDGET_USD', 'ANTHROPIC_API_KEY']);
    }
  });

  it('a key without a budget stops the worker', () => {
    for (const appEnv of ['local', 'ci']) {
      const error = refusal(infra(appEnv, { ANTHROPIC_API_KEY: FIXTURE_AI_KEY }));
      expect(error.variables).toEqual(['AI_BUDGET_USD']);
      expect(error.message).toContain('AI_BUDGET_USD is required when ANTHROPIC_API_KEY is set');
      expect(error.message).not.toContain(FIXTURE_AI_KEY);
      expect(JSON.stringify(error)).not.toContain(FIXTURE_AI_KEY);
    }
  });

  it('the budget is read in dollars', () => {
    const eight = loadEnv(infra('ci', { AI_BUDGET_USD: '8' }));
    expect(eight.AI_BUDGET_USD).toBe(8);
    expect(eight.aiBudgetMicroUsd).toBe(8_000_000);
    expect(loadEnv(infra('ci', { AI_BUDGET_USD: '1.25' })).aiBudgetMicroUsd).toBe(1_250_000);
    expect(loadEnv(infra('ci', { AI_BUDGET_USD: '0.01' })).aiBudgetMicroUsd).toBe(10_000);
    expect(loadEnv(infra('ci', { AI_BUDGET_USD: '9999.99' })).aiBudgetMicroUsd).toBe(9_999_990_000);
    for (const value of ['0', '-1', '8.001', 'eight', '0.00', '10000', '08', '8.', ' 8']) {
      expect(refusal(infra('ci', { AI_BUDGET_USD: value })).variables, value).toEqual([
        'AI_BUDGET_USD',
      ]);
      expect(refusal(deployed('staging', { AI_BUDGET_USD: value })).variables, value).toEqual([
        'AI_BUDGET_USD',
      ]);
    }
  });

  it('a malformed key in local is treated as unset', () => {
    const value = marker();
    const bad = `sk-ant-fixture has a space ${value}`;
    for (const appEnv of ['local', 'ci']) {
      const env = loadEnv(infra(appEnv, { ANTHROPIC_API_KEY: bad }));
      expect(env.ANTHROPIC_API_KEY).toBeNull();
      expect(env.ownerInputReport.invalid).toEqual([AI_OWNER_INPUT]);
      expect(missingOwnerInputs(env)).not.toContainEqual(AI_OWNER_INPUT);
      const log = captured();
      logMissingOwnerInputs(env, log.logger);
      const lines = log.lines.filter((line) => line.variable === 'ANTHROPIC_API_KEY');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        level: 'warn',
        event: 'env.input_invalid',
        ownerInput: 'OI-anthropic-workspaces',
      });
      expect(log.raw.join('\n')).not.toContain(value);
    }
    // Too short or too long is malformed too; twenty printable characters are a key.
    for (const length of [19, 513]) {
      const env = loadEnv(infra('local', { ANTHROPIC_API_KEY: 'k'.repeat(length) }));
      expect(env.ANTHROPIC_API_KEY).toBeNull();
      expect(env.ownerInputReport.invalid).toEqual([AI_OWNER_INPUT]);
    }
    const shortest = 'k'.repeat(20);
    expect(
      loadEnv(infra('local', { ANTHROPIC_API_KEY: shortest, AI_BUDGET_USD: '8' }))
        .ANTHROPIC_API_KEY,
    ).toBe(shortest);
  });

  it('the second key and the order are optional', () => {
    const second = 'k'.repeat(24);
    for (const env of [
      loadEnv(infra('ci')),
      loadEnv(deployed('staging')),
      loadEnv(deployed('production')),
    ]) {
      expect(env.ANTHROPIC_API_KEY_2).toBeNull();
      expect(env.AI_KEY_ORDER).toEqual([1, 2]);
      // Nobody waits for the second key, so no line names it.
      expect(missingOwnerInputs(env).map((row) => row.variable)).not.toContain(
        'ANTHROPIC_API_KEY_2',
      );
    }
    for (const appEnv of ['staging', 'production'] as const) {
      const env = loadEnv(deployed(appEnv, { ANTHROPIC_API_KEY_2: second, AI_KEY_ORDER: '2,1' }));
      expect(env.ANTHROPIC_API_KEY).toBe(FIXTURE_AI_KEY);
      expect(env.ANTHROPIC_API_KEY_2).toBe(second);
      expect(env.AI_KEY_ORDER).toEqual([2, 1]);
      // The second key never stands in for the first.
      expect(
        refusal(deployed(appEnv, { ANTHROPIC_API_KEY: undefined, ANTHROPIC_API_KEY_2: second }))
          .variables,
      ).toEqual(['ANTHROPIC_API_KEY']);
    }
    for (const order of ['1', '2', '1,1', '2,1,1', '1, 2', 'first']) {
      expect(refusal(infra('ci', { AI_KEY_ORDER: order })).variables, order).toEqual([
        'AI_KEY_ORDER',
      ]);
    }
  });

  it('a malformed second key is reported in local and stops a deployed worker', () => {
    const value = marker();
    const bad = `sk-ant-fixture has a space ${value}`;
    const env = loadEnv(infra('local', { ANTHROPIC_API_KEY_2: bad }));
    expect(env.ANTHROPIC_API_KEY_2).toBeNull();
    expect(env.ownerInputReport.invalid).toEqual([
      { variable: 'ANTHROPIC_API_KEY_2', ownerInput: 'OI-anthropic-workspaces' },
    ]);
    const log = captured();
    logMissingOwnerInputs(env, log.logger);
    expect(log.raw.join('\n')).not.toContain(value);
    for (const appEnv of ['staging', 'production'] as const) {
      const error = refusal(deployed(appEnv, { ANTHROPIC_API_KEY_2: bad }));
      expect(error.variables).toEqual(['ANTHROPIC_API_KEY_2']);
      expect(String(error)).not.toContain(value);
    }
  });

  it('a malformed key stops a deployed worker', () => {
    const value = marker();
    const bad = `sk-ant-fixture has a space ${value}`;
    for (const appEnv of ['staging', 'production'] as const) {
      const error = refusal(deployed(appEnv, { ANTHROPIC_API_KEY: bad }));
      expect(error.variables).toEqual(['ANTHROPIC_API_KEY']);
      expect(error.message).toContain('ANTHROPIC_API_KEY');
      expect(String(error)).not.toContain(value);
      expect(JSON.stringify(error)).not.toContain(value);
      expect(String(error.stack)).not.toContain(value);
    }
  });

  it('the legal bucket is required everywhere', () => {
    const sources: Record<string, (extra: Source) => Source> = {
      ci: (extra) => infra('ci', extra),
      local: (extra) => infra('local', extra),
      staging: (extra) => deployed('staging', extra),
    };
    for (const [appEnv, source] of Object.entries(sources)) {
      for (const variable of ['LEGAL_SECRET_ACCESS_KEY', 'LEGAL_BUCKET']) {
        const error = refusal(source({ [variable]: undefined }));
        expect(error.variables, `${appEnv} ${variable}`).toEqual([variable]);
        expect(error.message).not.toContain('osdev-secret-key');
      }
      const env = loadEnv(source({}));
      expect(env.LEGAL_BUCKET).toBe('legal');
      expect(env.LEGAL_ENDPOINT).toBe('http://localhost:8333');
      expect(env.LEGAL_REGION).toBe('us-east-1');
      expect(env.LEGAL_ACCESS_KEY_ID).toBe('osdev');
      expect(env.LEGAL_SECRET_ACCESS_KEY).toBe('osdev-secret-key');
      const log = captured();
      logMissingOwnerInputs(env, log.logger);
      expect(log.lines.some((line) => String(line.variable).startsWith('LEGAL_'))).toBe(false);
      expect(log.raw.join('\n')).not.toContain('osdev-secret-key');
    }
    for (const variable of LEGAL_VARIABLES) {
      expect(refusal(infra('ci', { [variable]: undefined })).variables).toEqual([variable]);
    }
    expect(refusal(infra('ci', { LEGAL_ENDPOINT: 'ftp://store.example.test' })).variables).toEqual([
      'LEGAL_ENDPOINT',
    ]);
  });

  it('the admin origin is required and checked', () => {
    expect(refusal(infra('ci', { ADMIN_URL: undefined })).variables).toEqual(['ADMIN_URL']);
    expect(loadEnv(infra('ci', { ADMIN_URL: 'http://localhost:8070' })).ADMIN_URL).toBe(
      'http://localhost:8070',
    );
    for (const value of ['http://localhost:8070/', 'http://localhost:8070/admin']) {
      expect(refusal(infra('ci', { ADMIN_URL: value })).variables, value).toEqual(['ADMIN_URL']);
    }
    expect(
      refusal(deployed('staging', { ADMIN_URL: 'http://admin.example.test' })).variables,
    ).toEqual(['ADMIN_URL']);
    expect(
      loadEnv(deployed('staging', { ADMIN_URL: 'https://admin.example.test' })).ADMIN_URL,
    ).toBe('https://admin.example.test');
    const log = captured();
    logMissingOwnerInputs(loadEnv(infra('ci')), log.logger);
    expect(log.lines.some((line) => line.variable === 'ADMIN_URL')).toBe(false);
  });

  it('the binary paths have defaults', () => {
    const env = loadEnv(infra('ci'));
    expect(env.FFMPEG_PATH).toBe('ffmpeg');
    expect(env.FFPROBE_PATH).toBe('ffprobe');
    expect(loadEnv(infra('ci', { FFMPEG_PATH: '/opt/homebrew/bin/ffmpeg' })).FFMPEG_PATH).toBe(
      '/opt/homebrew/bin/ffmpeg',
    );
    // An absolute path with spaces is allowed (D-150).
    const spaced = '/Applications/Media Tools/bin/ffprobe';
    expect(loadEnv(infra('ci', { FFPROBE_PATH: spaced })).FFPROBE_PATH).toBe(spaced);
    expect(refusal(infra('ci', { FFMPEG_PATH: '/usr/bin/ffmpeg\n-y' })).variables).toEqual([
      'FFMPEG_PATH',
    ]);
    for (const value of ['ffprobe\r', 'ff\0probe', `/${'x'.repeat(1024)}`]) {
      expect(refusal(infra('ci', { FFPROBE_PATH: value })).variables).toEqual(['FFPROBE_PATH']);
    }
  });

  it('autoApproveBundleHolds is true only on staging', () => {
    expect(loadEnv(infra('local')).autoApproveBundleHolds).toBe(false);
    expect(loadEnv(infra('ci')).autoApproveBundleHolds).toBe(false);
    expect(loadEnv(deployed('staging')).autoApproveBundleHolds).toBe(true);
    expect(loadEnv(deployed('production')).autoApproveBundleHolds).toBe(false);
  });
});
