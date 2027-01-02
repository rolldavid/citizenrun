import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRailwayContext, project } from 'railway/iac';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Brand from '../packages/shared/src/brand.ts';
import program from '../.railway/railway.ts';
import { repoRoot } from './lib/repo-root.ts';

const REGION = 'us-east4-eqdc4a';
const SERVICES = ['postgres', 'api', 'worker', 'backup', 'admin'] as const;
const ENVIRONMENTS = ['staging', 'production'] as const;

type Env = (typeof ENVIRONMENTS)[number];
type FixtureVariant = {
  displayName: string;
  scheme: string;
  iosBundleId: string;
  androidPackage: string;
  host: string | null;
  adminHost: string | null;
  appleServicesId: string | null;
};

// The file is never evaluated against the real brand: its hosts change only in activations. The
// fixture is read through getters, so a case can change a value before it calls the file.
const fixture = vi.hoisted(() => {
  const variant = (suffix: string, host: string): FixtureVariant => ({
    displayName: `Fixture${suffix}`,
    scheme: `fixture${suffix.toLowerCase()}`,
    iosBundleId: `test.fixture.app${suffix === '' ? '' : `.${suffix.toLowerCase()}`}`,
    androidPackage: `test.fixture.app${suffix === '' ? '' : `.${suffix.toLowerCase()}`}`,
    host,
    adminHost: `admin.${host}`,
    appleServicesId: null,
  });
  const fresh = (): Record<'development' | 'staging' | 'production', FixtureVariant> => ({
    development: { ...variant('Dev', 'dev.example.test'), host: null, adminHost: null },
    staging: variant('Staging', 'staging.example.test'),
    production: variant('', 'example.test'),
  });
  return { variants: fresh(), fresh };
});

vi.mock('../packages/shared/src/brand.ts', async (importOriginal) => {
  const real = await importOriginal<typeof Brand>();
  return {
    ...real,
    BRAND: {
      ...real.BRAND,
      slug: 'fixture',
      github: { repository: 'fixture/repo' },
      get variants() {
        return fixture.variants;
      },
    },
    goHost: (name: 'staging' | 'production') => `go.${fixture.variants[name].host ?? ''}`,
  };
});

type Variable =
  | { type: 'literal'; value: string }
  | { type: 'preserve' }
  | { type: 'reference'; resource: string; output: string };

type Node = {
  type: string;
  name: string;
  kind?: string;
  source?: unknown;
  deploy?: Record<string, unknown>;
  variables?: Record<string, Variable>;
  config?: Record<string, unknown>;
  networking?: { customDomains?: Record<string, unknown> };
  volumeAttachments?: Record<
    string,
    { volumeConfig?: Record<string, unknown>; backupSchedules?: string[] }
  >;
};

async function nodes(env: Env = 'staging'): Promise<Node[]> {
  const definition = await program(createRailwayContext({ environment: env }), project);
  return definition.resources as unknown as Node[]; // the SDK's resource union, read as plain data
}

function serviceNode(list: readonly Node[], name: string): Node {
  const node = list.find((item) => item.type === 'service' && item.name === name);
  if (node === undefined) throw new Error(`no service ${name}`);
  return node;
}

async function envOf(service: string, env: Env = 'staging'): Promise<Record<string, Variable>> {
  return serviceNode(await nodes(env), service).variables ?? {};
}

const PRESERVE = { type: 'preserve' };
const MEDIA = [
  'MEDIA_BUCKET',
  'MEDIA_ENDPOINT',
  'MEDIA_REGION',
  'MEDIA_ACCESS_KEY_ID',
  'MEDIA_SECRET_ACCESS_KEY',
];
const DATA = [
  'DATA_BUCKET',
  'DATA_ENDPOINT',
  'DATA_REGION',
  'DATA_ACCESS_KEY_ID',
  'DATA_SECRET_ACCESS_KEY',
];
const LEGAL = [
  'LEGAL_BUCKET',
  'LEGAL_ENDPOINT',
  'LEGAL_REGION',
  'LEGAL_ACCESS_KEY_ID',
  'LEGAL_SECRET_ACCESS_KEY',
];

function literal(value: string): Variable {
  return { type: 'literal', value };
}

beforeEach(() => {
  fixture.variants = fixture.fresh();
});

describe('.railway/railway.ts', () => {
  it('declares each service region as the key of its replica count, never as deploy.region', async () => {
    const list = await nodes();
    expect(list.filter((item) => item.type === 'service').map((item) => item.name)).toEqual([
      ...SERVICES,
    ]);
    for (const name of SERVICES) {
      const deploy = serviceNode(list, name).deploy ?? {};
      expect(deploy, name).not.toHaveProperty('region');
      expect(deploy.multiRegionConfig, name).toEqual({ [REGION]: { numReplicas: 1 } });
    }
  });

  it('keeps the volume and bucket regions', async () => {
    const list = await nodes();
    const postgres = serviceNode(list, 'postgres');
    expect(postgres.volumeAttachments?.pgdata?.volumeConfig).toEqual({
      region: REGION,
      sizeMB: 100000,
    });
    const buckets = list.filter((item) => item.type === 'bucket');
    expect(buckets.map((item) => item.name)).toEqual(['media', 'data', 'backups', 'legal']);
    for (const bucket of buckets) {
      expect(bucket.config, bucket.name).toEqual({ region: 'iad' });
    }
  });

  // Spike 11 found the header (D-848), so the line is written with it on api and admin.
  it('no client address header without its spike result', async () => {
    for (const env of ENVIRONMENTS) {
      const list = await nodes(env);
      for (const name of SERVICES) {
        const variable = serviceNode(list, name).variables?.CLIENT_IP_HEADER;
        if (name === 'api' || name === 'admin') {
          expect(variable, `${env} ${name}`).toEqual(literal('x-real-ip'));
        } else {
          expect(variable, `${env} ${name}`).toBeUndefined();
        }
      }
    }
  });

  // The five media references on api, worker and admin; the worker's environment check refuses
  // to start without them.
  it('gives api, worker and admin the five media bucket references, and backup none', async () => {
    const list = await nodes();
    for (const name of SERVICES) {
      const declared = Object.keys(serviceNode(list, name).variables ?? {}).filter((key) =>
        key.startsWith('MEDIA_'),
      );
      if (name === 'api' || name === 'worker' || name === 'admin') {
        expect(declared.sort(), name).toEqual([...MEDIA].sort());
      } else {
        expect(declared, name).toEqual([]);
      }
    }
  });

  // `config apply` refuses a custom domain it has not seen; the bootstrap adds them (D-849).
  it('declares no custom domain on any service', async () => {
    for (const env of ENVIRONMENTS) {
      for (const node of (await nodes(env)).filter((item) => item.type === 'service')) {
        expect(node.networking?.customDomains, `${env} ${node.name}`).toBeUndefined();
        expect(node, `${env} ${node.name}`).not.toHaveProperty('domains');
      }
    }
  });

  it('the api serves the site and the admin service the admin host', async () => {
    const hosts = {
      staging: { site: 'staging.example.test', admin: 'admin.staging.example.test' },
      production: { site: 'example.test', admin: 'admin.example.test' },
    };
    for (const env of ENVIRONMENTS) {
      const api = await envOf('api', env);
      const admin = await envOf('admin', env);
      expect(api.PUBLIC_URL, env).toEqual(literal(`https://${hosts[env].site}`));
      expect(api, env).not.toHaveProperty('ADMIN_URL');
      expect(admin.PUBLIC_URL, env).toEqual(literal(`https://${hosts[env].site}`));
      expect(admin.ADMIN_URL, env).toEqual(literal(`https://${hosts[env].admin}`));
      const worker = await envOf('worker', env);
      expect(worker.ADMIN_URL, env).toEqual(literal(`https://${hosts[env].admin}`));
    }
  });

  it('the api holds the sign-in and mail variables', async () => {
    const api = await envOf('api');
    for (const key of [
      'RESEND_API_KEY',
      'EMAIL_FROM',
      'APPLE_TEAM_ID',
      'APPLE_KEY_ID',
      'APPLE_PRIVATE_KEY',
      'GOOGLE_CLIENT_IDS',
      'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID',
      'ADMIN_EMAILS',
      'APP_SECRET_PREVIOUS',
      'REVIEW_SIGNIN_EMAILS',
      'REVIEW_SIGNIN_CODE',
    ]) {
      expect(api[key], key).toEqual(PRESERVE);
    }
    expect(api.APPLE_BUNDLE_ID).toEqual(literal('test.fixture.app.staging'));
    // The whole set, in the order the variables are declared: each name once, nothing else.
    expect(Object.keys(api)).toEqual([
      'APP_ENV',
      'PORT',
      'LOG_LEVEL',
      'DATABASE_URL',
      'PUBLIC_URL',
      'ENABLE_DEV_ROUTES',
      ...MEDIA,
      'APP_SECRET',
      'RESEND_API_KEY',
      'EMAIL_FROM',
      'ADMIN_EMAILS',
      'CLAIMS_EMAIL',
      'CLIENT_IP_HEADER',
      'APPLE_TEAM_ID',
      'APPLE_KEY_ID',
      'APPLE_PRIVATE_KEY',
      'APPLE_BUNDLE_ID',
      'GOOGLE_CLIENT_IDS',
      'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID',
      'APP_SECRET_PREVIOUS',
      'KEY_LOG_NAME_SECRET',
      'CHAT_STORE_KEYS',
      'REVIEW_SIGNIN_EMAILS',
      'REVIEW_SIGNIN_CODE',
      'GEO_API_KEY',
      'GEO_DAILY_CAP',
      'GEO_MONTHLY_CAP',
      'RESEND_WEBHOOK_SECRET',
      'ANDROID_CERT_FINGERPRINTS',
      'APP_STORE_URL',
      'PLAY_STORE_URL',
      'EXPO_PUBLIC_APP_STORE_URL',
      'EXPO_PUBLIC_PLAY_STORE_URL',
      'MIN_CLIENT_VERSION_IOS',
      'MIN_CLIENT_VERSION_ANDROID',
      'MIN_CLIENT_VERSION_WEB',
    ]);
  });

  it('the admin service holds its variables and the previous secret', async () => {
    for (const env of ENVIRONMENTS) {
      const admin = serviceNode(await nodes(env), 'admin');
      const variables = admin.variables ?? {};
      expect(Object.keys(variables), env).toEqual([
        'APP_ENV',
        'PORT',
        'LOG_LEVEL',
        'DATABASE_URL',
        'PUBLIC_URL',
        'ADMIN_URL',
        ...MEDIA,
        'APP_SECRET',
        'RESEND_API_KEY',
        'EMAIL_FROM',
        'ADMIN_EMAILS',
        'CLAIMS_EMAIL',
        'CLIENT_IP_HEADER',
        'APP_SECRET_PREVIOUS',
      ]);
      expect(variables.APP_SECRET_PREVIOUS, env).toEqual(PRESERVE);
      // Deployed from the admin repository with `railway up`, never by a push of this one (D-801).
      expect(admin.source, env).toBeUndefined();
      expect(admin, env).not.toHaveProperty('kind', 'github');
    }
  });

  it('the Services ID appears only once the brand has one', async () => {
    for (const env of ENVIRONMENTS) {
      const without = await envOf('api', env);
      expect(without, env).not.toHaveProperty('APPLE_SERVICES_ID');
      expect(without, env).not.toHaveProperty('EXPO_PUBLIC_APPLE_SERVICES_ID');

      fixture.variants[env].appleServicesId = 'fixture.services.id';
      const withId = await envOf('api', env);
      expect(withId.APPLE_SERVICES_ID, env).toEqual(literal('fixture.services.id'));
      // APPLE_WEB_SIGN_IN is false in both environments until D-100 spike 13 passes (D-574).
      expect(withId, env).not.toHaveProperty('EXPO_PUBLIC_APPLE_SERVICES_ID');
      for (const service of ['worker', 'admin']) {
        const other = await envOf(service, env);
        expect(other, `${env} ${service}`).not.toHaveProperty('APPLE_SERVICES_ID');
        expect(other, `${env} ${service}`).not.toHaveProperty('EXPO_PUBLIC_APPLE_SERVICES_ID');
      }
    }
  });

  it('the worker holds the media bucket, the revoke keys and the email quota names', async () => {
    for (const env of ENVIRONMENTS) {
      const worker = await envOf('worker', env);
      for (const key of MEDIA) {
        expect(worker[key], `${env} ${key}`).toEqual({
          type: 'reference',
          resource: 'bucket.media',
          output: key.slice('MEDIA_'.length),
        });
      }
      for (const key of [
        'APPLE_TEAM_ID',
        'APPLE_KEY_ID',
        'APPLE_PRIVATE_KEY',
        'APP_SECRET_PREVIOUS',
      ]) {
        expect(worker[key], `${env} ${key}`).toEqual(PRESERVE);
      }
      for (const key of ['APPLE_BUNDLE_ID', 'APPLE_SERVICES_ID', 'GOOGLE_CLIENT_IDS']) {
        expect(worker, `${env} ${key}`).not.toHaveProperty(key);
      }
      expect(Object.keys(worker), env).toEqual([
        'APP_ENV',
        'LOG_LEVEL',
        'DATABASE_URL',
        'PUBLIC_URL',
        'ADMIN_URL',
        'RESEND_API_KEY',
        'EMAIL_FROM',
        'ADMIN_EMAILS',
        'BACKUPS_BUCKET',
        'BACKUPS_ENDPOINT',
        'BACKUPS_REGION',
        'BACKUPS_ACCESS_KEY_ID',
        'BACKUPS_SECRET_ACCESS_KEY',
        'APP_SECRET',
        ...MEDIA,
        'APPLE_TEAM_ID',
        'APPLE_KEY_ID',
        'APPLE_PRIVATE_KEY',
        'APP_SECRET_PREVIOUS',
        'KEY_LOG_NAME_SECRET',
        'KEY_LOG_SIGNING_KEY',
        'KEY_LOG_DB_PASSWORD',
        'KEY_LOG_OLDER_SIGNERS',
        'EMAIL_MONTHLY_QUOTA',
        'EMAIL_DAILY_QUOTA',
        ...DATA,
        ...(env === 'staging' ? ['GEO_DAILY_CAP', 'GEO_MONTHLY_CAP'] : []),
        'EXPO_ACCESS_TOKEN',
        'ANTHROPIC_API_KEY',
        'ANTHROPIC_API_KEY_2',
        'AI_KEY_ORDER',
        'AI_BUDGET_USD',
        'EXA_API_KEY',
        ...LEGAL,
      ]);
    }
  });

  it('the api holds the geocoding key and no provider', async () => {
    for (const env of ENVIRONMENTS) {
      const api = await envOf('api', env);
      expect(api.GEO_API_KEY, env).toEqual(PRESERVE);
      // GEO_PROVIDER arrives with the key, in the owner input's activation.
      expect(api, env).not.toHaveProperty('GEO_PROVIDER');
      expect(
        Object.keys(api).filter((key) => key.startsWith('DATA_')),
        env,
      ).toEqual([]);
      for (const service of ['worker', 'admin', 'backup']) {
        const other = await envOf(service, env);
        expect(other, `${env} ${service}`).not.toHaveProperty('GEO_API_KEY');
        expect(other, `${env} ${service}`).not.toHaveProperty('GEO_PROVIDER');
      }
    }
  });

  it('the worker holds the data bucket', async () => {
    for (const env of ENVIRONMENTS) {
      const worker = await envOf('worker', env);
      for (const key of DATA) {
        expect(worker[key], `${env} ${key}`).toEqual({
          type: 'reference',
          resource: 'bucket.data',
          output: key.slice('DATA_'.length),
        });
      }
      // Only the worker holds the data bucket (D-133).
      for (const service of ['api', 'admin', 'backup']) {
        const other = Object.keys(await envOf(service, env)).filter((key) =>
          key.startsWith('DATA_'),
        );
        expect(other, `${env} ${service}`).toEqual([]);
      }
      // Production takes the defaults; staging's own caps are checked in their case below.
      if (env === 'production') {
        for (const service of ['api', 'worker']) {
          const variables = await envOf(service, env);
          expect(variables, `${env} ${service}`).not.toHaveProperty('GEO_DAILY_CAP');
          expect(variables, `${env} ${service}`).not.toHaveProperty('GEO_MONTHLY_CAP');
        }
      }
      // The caps are never on the admin or backup service.
      for (const service of ['admin', 'backup', 'postgres']) {
        const variables = await envOf(service, env);
        expect(variables, `${env} ${service}`).not.toHaveProperty('GEO_DAILY_CAP');
        expect(variables, `${env} ${service}`).not.toHaveProperty('GEO_MONTHLY_CAP');
      }
    }
  });

  it('the api and the admin service hold the claims address', async () => {
    for (const env of ENVIRONMENTS) {
      const list = await nodes(env);
      for (const service of ['api', 'admin']) {
        expect(serviceNode(list, service).variables?.CLAIMS_EMAIL, `${env} ${service}`).toEqual(
          PRESERVE,
        );
      }
      for (const service of SERVICES.filter((name) => name !== 'api' && name !== 'admin')) {
        expect(serviceNode(list, service).variables ?? {}, `${env} ${service}`).not.toHaveProperty(
          'CLAIMS_EMAIL',
        );
      }
      expect(serviceNode(list, 'worker').variables ?? {}, env).not.toHaveProperty('CLAIMS_EMAIL');
    }
  });

  it('the bounce secret and the push token are preserved', async () => {
    const owners = { RESEND_WEBHOOK_SECRET: 'api', EXPO_ACCESS_TOKEN: 'worker' } as const;
    for (const env of ENVIRONMENTS) {
      const list = await nodes(env);
      for (const [key, owner] of Object.entries(owners)) {
        expect(serviceNode(list, owner).variables?.[key], `${env} ${owner} ${key}`).toEqual(
          PRESERVE,
        );
        for (const service of SERVICES.filter((name) => name !== owner)) {
          expect(
            serviceNode(list, service).variables ?? {},
            `${env} ${service}`,
          ).not.toHaveProperty(key);
        }
      }
    }
  });

  it('the worker holds the legal bucket, the screening keys, their order and the budget', async () => {
    for (const env of ENVIRONMENTS) {
      const worker = await envOf('worker', env);
      for (const key of LEGAL) {
        expect(worker[key], `${env} ${key}`).toEqual({
          type: 'reference',
          resource: 'bucket.legal',
          output: key.slice('LEGAL_'.length),
        });
      }
      expect(LEGAL.map((key) => key.slice('LEGAL_'.length))).toEqual([
        'BUCKET',
        'ENDPOINT',
        'REGION',
        'ACCESS_KEY_ID',
        'SECRET_ACCESS_KEY',
      ]);
      expect(worker.ANTHROPIC_API_KEY, env).toEqual(PRESERVE);
      expect(worker.ANTHROPIC_API_KEY_2, env).toEqual(PRESERVE);
      expect(worker.AI_KEY_ORDER, env).toEqual(PRESERVE);
      // Railway holds the budget, so a value changed there stays.
      expect(worker.AI_BUDGET_USD, env).toEqual(PRESERVE);
      expect(worker.EXA_API_KEY, env).toEqual(PRESERVE);
      // Not set on Railway: the binaries take their defaults.
      expect(worker, env).not.toHaveProperty('FFMPEG_PATH');
      expect(worker, env).not.toHaveProperty('FFPROBE_PATH');
    }
  });

  it('no other service holds a legal or AI variable', async () => {
    for (const env of ENVIRONMENTS) {
      const list = await nodes(env);
      for (const name of ['api', 'backup', 'admin', 'postgres']) {
        const keys = Object.keys(serviceNode(list, name).variables ?? {});
        expect(
          keys.filter((key) => key.startsWith('LEGAL_')),
          `${env} ${name}`,
        ).toEqual([]);
        expect(keys, `${env} ${name}`).not.toContain('ANTHROPIC_API_KEY');
        expect(keys, `${env} ${name}`).not.toContain('ANTHROPIC_API_KEY_2');
        expect(keys, `${env} ${name}`).not.toContain('AI_KEY_ORDER');
        expect(keys, `${env} ${name}`).not.toContain('AI_BUDGET_USD');
        expect(keys, `${env} ${name}`).not.toContain('EXA_API_KEY');
        // No other service references the legal bucket under any name (D-025).
        const legalRefs = Object.entries(serviceNode(list, name).variables ?? {}).filter(
          ([, variable]) => variable.type === 'reference' && variable.resource === 'bucket.legal',
        );
        expect(legalRefs, `${env} ${name}`).toEqual([]);
      }
    }
  });

  it('the worker links to the admin host', async () => {
    const hosts = { staging: 'admin.staging.example.test', production: 'admin.example.test' };
    for (const env of ENVIRONMENTS) {
      const worker = await envOf('worker', env);
      expect(worker.ADMIN_URL, env).toEqual(literal(`https://${hosts[env]}`));
      expect(await envOf('api', env), env).not.toHaveProperty('ADMIN_URL');
    }
  });

  it('the legal bucket is a resource in the bucket region', async () => {
    for (const env of ENVIRONMENTS) {
      const list = await nodes(env);
      const names = list.map((item) => `${item.type}.${item.name}`);
      const legal = list.find((item) => item.type === 'bucket' && item.name === 'legal');
      expect(legal?.config, env).toEqual({ region: 'iad' });
      expect(names.indexOf('bucket.legal'), env).toBe(names.indexOf('bucket.backups') + 1);
    }
  });

  it('no secret is a literal', async () => {
    const secretName = /KEY|SECRET|PASSWORD|TOKEN|PRIVATE|CODE/;
    let checked = 0;
    for (const env of ENVIRONMENTS) {
      fixture.variants[env].appleServicesId = 'fixture.services.id';
      for (const node of (await nodes(env)).filter((item) => item.type === 'service')) {
        for (const [name, variable] of Object.entries(node.variables ?? {})) {
          if (!secretName.test(name)) continue;
          checked += 1;
          const allowed =
            variable.type === 'preserve' ||
            variable.type === 'reference' ||
            /\$\{\{[^}]+\}\}/.test(variable.value);
          expect(allowed, `${env} ${node.name} ${name}`).toBe(true);
        }
      }
    }
    // The pattern names the new keys too, so the check cannot pass on an empty set.
    expect(checked).toBeGreaterThan(40);
  });

  it('production carries the same names', async () => {
    for (const service of ['api', 'worker', 'admin']) {
      // Staging alone holds the dev routes and the caps of the shared provider accounts.
      const stagingOnly = ['ENABLE_DEV_ROUTES', 'GEO_DAILY_CAP', 'GEO_MONTHLY_CAP'];
      const staging = Object.keys(await envOf(service, 'staging')).filter(
        (key) => !stagingOnly.includes(key),
      );
      const production = Object.keys(await envOf(service, 'production'));
      expect(production.sort(), service).toEqual(staging.sort());
    }
    expect(await envOf('api', 'staging')).toHaveProperty('ENABLE_DEV_ROUTES');
    expect(await envOf('api', 'production')).not.toHaveProperty('ENABLE_DEV_ROUTES');
    expect((await envOf('api', 'production')).APPLE_BUNDLE_ID).toEqual(literal('test.fixture.app'));
  });

  it('throws while the brand has no host', async () => {
    fixture.variants.staging.host = null;
    await expect(nodes('staging')).rejects.toThrow('variants.staging.host is not set');
  });

  it('throws while the brand has no admin host', async () => {
    fixture.variants.staging.adminHost = null;
    await expect(nodes('staging')).rejects.toThrow('variants.staging.adminHost is not set');
  });

  it('staging carries the staging caps on api and worker', async () => {
    const api = await envOf('api', 'staging');
    expect(api.GEO_DAILY_CAP).toEqual(literal('200'));
    expect(api.GEO_MONTHLY_CAP).toEqual(literal('5000'));
    const worker = await envOf('worker', 'staging');
    // The worker's projection uses the caps its own api enforces.
    expect(worker.GEO_DAILY_CAP).toEqual(literal('200'));
    expect(worker.GEO_MONTHLY_CAP).toEqual(literal('5000'));
  });

  it('production has no staging cap', async () => {
    for (const service of ['api', 'worker']) {
      const variables = await envOf(service, 'production');
      expect('GEO_DAILY_CAP' in variables, service).toBe(false);
      expect('GEO_MONTHLY_CAP' in variables, service).toBe(false);
    }
  });

  it('each environment deploys from its own branch with Wait for CI', async () => {
    for (const env of ENVIRONMENTS) {
      const list = await nodes(env);
      for (const name of ['api', 'worker', 'backup']) {
        const node = serviceNode(list, name);
        expect(node.kind, `${env} ${name}`).toBe('github');
        expect(node.source, `${env} ${name}`).toEqual({
          type: 'github',
          repo: 'fixture/repo',
          branch: env,
          checkSuites: true,
        });
      }
      // The admin service is deployed with `railway up` from its own repository (D-801).
      const admin = serviceNode(list, 'admin');
      expect(admin.source, env).toBeUndefined();
      expect(admin.kind, env).not.toBe('github');
    }
  });

  // D-140, INV-17.
  it('production runs two api replicas and one worker', async () => {
    const list = await nodes('production');
    for (const [name, count] of [
      ['api', 2],
      ['worker', 1],
    ] as const) {
      expect(serviceNode(list, name).deploy?.multiRegionConfig, name).toEqual({
        'us-east4-eqdc4a': { numReplicas: count },
      });
    }
  });

  // The free plan's quotas until the paid plan is bought (D-246).
  it('production email quotas follow the email plan', async () => {
    const worker = await envOf('worker', 'production');
    expect(worker.EMAIL_MONTHLY_QUOTA).toEqual(literal('3000'));
    expect(worker.EMAIL_DAILY_QUOTA).toEqual(literal('100'));
  });

  it('staging keeps the free email quotas', async () => {
    const worker = await envOf('worker', 'staging');
    expect(worker.EMAIL_MONTHLY_QUOTA).toEqual(literal('3000'));
    expect(worker.EMAIL_DAILY_QUOTA).toEqual(literal('100'));
  });

  it('dev routes exist on staging only', async () => {
    expect((await envOf('api', 'staging')).ENABLE_DEV_ROUTES).toEqual(literal('true'));
    expect('ENABLE_DEV_ROUTES' in (await envOf('api', 'production'))).toBe(false);
    for (const env of ENVIRONMENTS) {
      for (const service of ['worker', 'backup', 'admin', 'postgres']) {
        expect(await envOf(service, env), `${env} ${service}`).not.toHaveProperty(
          'ENABLE_DEV_ROUTES',
        );
      }
    }
  });

  it('the legal keys are on the worker only', async () => {
    const keys = [
      'LEGAL_BUCKET',
      'LEGAL_ENDPOINT',
      'LEGAL_REGION',
      'LEGAL_ACCESS_KEY_ID',
      'LEGAL_SECRET_ACCESS_KEY',
    ];
    for (const env of ENVIRONMENTS) {
      const worker = await envOf('worker', env);
      for (const key of keys) {
        expect(worker[key], `${env} ${key}`).toEqual({
          type: 'reference',
          resource: 'bucket.legal',
          output: key.slice('LEGAL_'.length),
        });
      }
      for (const service of ['api', 'backup', 'admin', 'postgres']) {
        const legal = Object.keys(await envOf(service, env)).filter((key) =>
          key.startsWith('LEGAL_'),
        );
        expect(legal, `${env} ${service}`).toEqual([]);
      }
    }
  });

  it('the backups keys are on the worker and the backup service only', async () => {
    const keys = [
      'BACKUPS_BUCKET',
      'BACKUPS_ENDPOINT',
      'BACKUPS_REGION',
      'BACKUPS_ACCESS_KEY_ID',
      'BACKUPS_SECRET_ACCESS_KEY',
    ];
    for (const env of ENVIRONMENTS) {
      for (const service of ['worker', 'backup']) {
        const variables = await envOf(service, env);
        for (const key of keys) {
          expect(variables[key], `${env} ${service} ${key}`).toEqual({
            type: 'reference',
            resource: 'bucket.backups',
            output: key.slice('BACKUPS_'.length),
          });
        }
      }
      for (const service of ['api', 'admin', 'postgres']) {
        const backups = Object.keys(await envOf(service, env)).filter((key) =>
          key.startsWith('BACKUPS_'),
        );
        expect(backups, `${env} ${service}`).toEqual([]);
      }
    }
  });

  // The custom domains themselves, the apex and its go host, are added by the bootstrap, never
  // by this file (D-849); the file's part is the public URL and no domain line.
  it('production serves the apex and its go host', async () => {
    const list = await nodes('production');
    for (const service of ['api', 'worker', 'admin']) {
      const node = serviceNode(list, service);
      expect(node.variables?.PUBLIC_URL, service).toEqual(literal('https://example.test'));
      expect(node.networking?.customDomains, service).toBeUndefined();
    }
  });

  it('staging serves its own host', async () => {
    const list = await nodes('staging');
    for (const service of ['api', 'worker', 'admin']) {
      const node = serviceNode(list, service);
      expect(node.variables?.PUBLIC_URL, service).toEqual(literal('https://staging.example.test'));
      expect(node.networking?.customDomains, service).toBeUndefined();
    }
  });

  it('the admin service serves the admin host', async () => {
    const hosts = { staging: 'admin.staging.example.test', production: 'admin.example.test' };
    for (const env of ENVIRONMENTS) {
      const list = await nodes(env);
      const admin = serviceNode(list, 'admin');
      expect(admin.variables?.ADMIN_URL, env).toEqual(literal(`https://${hosts[env]}`));
      expect(admin.deploy?.multiRegionConfig, env).toEqual({
        'us-east4-eqdc4a': { numReplicas: 1 },
      });
      // The api never names the admin host.
      const api = serviceNode(list, 'api');
      expect(api.networking?.customDomains, env).toBeUndefined();
      const adminValues = Object.values(api.variables ?? {}).filter(
        (variable) => variable.type === 'literal' && variable.value.includes(hosts[env]),
      );
      expect(adminValues, env).toEqual([]);
    }
  });

  it('a null production host stops production and leaves staging alone', async () => {
    fixture.variants.production.host = null;
    fixture.variants.production.adminHost = null;
    await expect(nodes('production')).rejects.toThrow(
      'brand.json: variants.production.host is not set',
    );
    const staging = await nodes('staging');
    expect(serviceNode(staging, 'api').variables?.PUBLIC_URL).toEqual(
      literal('https://staging.example.test'),
    );
    expect(serviceNode(staging, 'admin').variables?.ADMIN_URL).toEqual(
      literal('https://admin.staging.example.test'),
    );
  });

  it('an unknown environment is refused', async () => {
    await expect(
      (async () => program(createRailwayContext({ environment: 'preview' }), project))(),
    ).rejects.toThrow('unknown environment preview');
  });

  it('every secret is preserved, never written', async () => {
    const sealed = {
      postgres: [
        'POSTGRES_PASSWORD',
        'API_DB_PASSWORD',
        'WORKER_DB_PASSWORD',
        'BACKUP_DB_PASSWORD',
        'ADMIN_DB_PASSWORD',
      ],
      api: [
        'APP_SECRET',
        'RESEND_API_KEY',
        'APPLE_PRIVATE_KEY',
        'APP_SECRET_PREVIOUS',
        'KEY_LOG_NAME_SECRET',
        'REVIEW_SIGNIN_CODE',
        'GEO_API_KEY',
        'RESEND_WEBHOOK_SECRET',
      ],
      worker: [
        'APP_SECRET',
        'RESEND_API_KEY',
        'APPLE_PRIVATE_KEY',
        'KEY_LOG_NAME_SECRET',
        'KEY_LOG_SIGNING_KEY',
        'KEY_LOG_DB_PASSWORD',
        'APP_SECRET_PREVIOUS',
        'EXPO_ACCESS_TOKEN',
        'ANTHROPIC_API_KEY',
        'ANTHROPIC_API_KEY_2',
        'EXA_API_KEY',
      ],
      admin: ['APP_SECRET', 'RESEND_API_KEY', 'APP_SECRET_PREVIOUS'],
    };
    for (const env of ENVIRONMENTS) {
      const list = await nodes(env);
      for (const [service, keys] of Object.entries(sealed)) {
        const variables = serviceNode(list, service).variables ?? {};
        for (const key of keys) {
          expect(variables[key], `${env} ${service} ${key}`).toEqual(PRESERVE);
        }
      }
    }
  });

  it('the database urls are references, never literals with a password', async () => {
    const urls = {
      api: 'API_DATABASE_URL',
      worker: 'WORKER_DATABASE_URL',
      backup: 'BACKUP_DATABASE_URL',
      admin: 'ADMIN_DATABASE_URL',
    };
    for (const env of ENVIRONMENTS) {
      const list = await nodes(env);
      for (const [service, output] of Object.entries(urls)) {
        expect(serviceNode(list, service).variables?.DATABASE_URL, `${env} ${service}`).toEqual({
          type: 'reference',
          resource: 'service.postgres',
          output,
        });
      }
      // A connection string names its password only through a variable reference.
      for (const node of list.filter((item) => item.type === 'service')) {
        for (const [key, variable] of Object.entries(node.variables ?? {})) {
          if (variable.type !== 'literal') continue;
          expect(variable.value, `${env} ${node.name} ${key}`).not.toMatch(
            /postgresql:\/\/app_[a-z]+:(?!\$\{\{)/,
          );
        }
      }
    }
  });

  it('both environments declare the same resources', async () => {
    for (const env of ENVIRONMENTS) {
      const list = await nodes(env);
      expect(
        list.map((item) => item.name),
        env,
      ).toEqual([
        'postgres',
        'media',
        'data',
        'backups',
        'legal',
        'api',
        'worker',
        'backup',
        'admin',
      ]);
      for (const bucket of list.filter((item) => item.type === 'bucket')) {
        expect(bucket.config, `${env} ${bucket.name}`).toEqual({ region: 'iad' });
      }
      expect(
        serviceNode(list, 'postgres').volumeAttachments?.pgdata?.volumeConfig?.sizeMB,
        env,
      ).toBe(100000);
      // An apply turns off the backups of the volume that the file does not name.
      expect(serviceNode(list, 'postgres').volumeAttachments?.pgdata?.backupSchedules, env).toEqual(
        ['DAILY', 'WEEKLY'],
      );
    }
  });

  it('the CDN stays off', async () => {
    for (const env of ENVIRONMENTS) {
      for (const node of (await nodes(env)).filter((item) => item.type === 'service')) {
        expect(node, `${env} ${node.name}`).not.toHaveProperty('cdn');
        expect(node.deploy ?? {}, `${env} ${node.name}`).not.toHaveProperty('cdn');
      }
    }
  });

  it('minimum client versions are set on the api of both environments, and nowhere else', async () => {
    for (const env of ENVIRONMENTS) {
      for (const node of (await nodes(env)).filter((item) => item.type === 'service')) {
        const minimums = Object.fromEntries(
          Object.entries(node.variables ?? {}).filter(([key]) =>
            key.startsWith('MIN_CLIENT_VERSION_'),
          ),
        );
        expect(minimums, `${env} ${node.name}`).toEqual(
          node.name === 'api'
            ? {
                MIN_CLIENT_VERSION_IOS: literal('1.0.0'),
                MIN_CLIENT_VERSION_ANDROID: literal('1.0.0'),
                MIN_CLIENT_VERSION_WEB: literal('1.5.0'),
              }
            : {},
        );
      }
    }
  });

  it('the minimum versions are well formed', async () => {
    const variables = serviceNode(await nodes('production'), 'api').variables ?? {};
    for (const platform of ['IOS', 'ANDROID', 'WEB']) {
      const value = variables[`MIN_CLIENT_VERSION_${platform}`];
      expect(value?.type === 'literal' ? value.value : value, platform).toMatch(
        /^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$/,
      );
    }
  });

  // A page of the app would be refused again after it has loaded anew.
  it('asks for no version of the web app that is not built yet', async () => {
    const config = readFileSync(join(repoRoot(), 'apps/mobile/app.config.ts'), 'utf8');
    const built = /^ {4}version: '(\d+\.\d+\.\d+)',$/m.exec(config)?.[1] ?? '';
    const inOrder = (version: string) =>
      version
        .split('.')
        .map((part) => part.padStart(4, '0'))
        .join('.');
    expect(built).not.toBe('');
    for (const env of ENVIRONMENTS) {
      const asked = (await envOf('api', env)).MIN_CLIENT_VERSION_WEB;
      const version = asked?.type === 'literal' ? asked.value : '';
      expect([version, built].map(inOrder).sort()[1], env).toBe(inOrder(built));
    }
  });

  // The replica count is not a variable: raising it adds no name to either service, and no CDN.
  it('the cutover changes nothing else on production', async () => {
    const list = await nodes('production');
    const api = serviceNode(list, 'api');
    expect(Object.keys(api.variables ?? {})).toEqual([
      'APP_ENV',
      'PORT',
      'LOG_LEVEL',
      'DATABASE_URL',
      'PUBLIC_URL',
      'MEDIA_BUCKET',
      'MEDIA_ENDPOINT',
      'MEDIA_REGION',
      'MEDIA_ACCESS_KEY_ID',
      'MEDIA_SECRET_ACCESS_KEY',
      'APP_SECRET',
      'RESEND_API_KEY',
      'EMAIL_FROM',
      'ADMIN_EMAILS',
      'CLAIMS_EMAIL',
      'CLIENT_IP_HEADER',
      'APPLE_TEAM_ID',
      'APPLE_KEY_ID',
      'APPLE_PRIVATE_KEY',
      'APPLE_BUNDLE_ID',
      'GOOGLE_CLIENT_IDS',
      'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID',
      'APP_SECRET_PREVIOUS',
      'KEY_LOG_NAME_SECRET',
      'CHAT_STORE_KEYS',
      'REVIEW_SIGNIN_EMAILS',
      'REVIEW_SIGNIN_CODE',
      'GEO_API_KEY',
      'RESEND_WEBHOOK_SECRET',
      'ANDROID_CERT_FINGERPRINTS',
      'APP_STORE_URL',
      'PLAY_STORE_URL',
      'EXPO_PUBLIC_APP_STORE_URL',
      'EXPO_PUBLIC_PLAY_STORE_URL',
      'MIN_CLIENT_VERSION_IOS',
      'MIN_CLIENT_VERSION_ANDROID',
      'MIN_CLIENT_VERSION_WEB',
    ]);
    expect(Object.keys(serviceNode(list, 'worker').variables ?? {})).toEqual([
      'APP_ENV',
      'LOG_LEVEL',
      'DATABASE_URL',
      'PUBLIC_URL',
      'ADMIN_URL',
      'RESEND_API_KEY',
      'EMAIL_FROM',
      'ADMIN_EMAILS',
      'BACKUPS_BUCKET',
      'BACKUPS_ENDPOINT',
      'BACKUPS_REGION',
      'BACKUPS_ACCESS_KEY_ID',
      'BACKUPS_SECRET_ACCESS_KEY',
      'APP_SECRET',
      'MEDIA_BUCKET',
      'MEDIA_ENDPOINT',
      'MEDIA_REGION',
      'MEDIA_ACCESS_KEY_ID',
      'MEDIA_SECRET_ACCESS_KEY',
      'APPLE_TEAM_ID',
      'APPLE_KEY_ID',
      'APPLE_PRIVATE_KEY',
      'APP_SECRET_PREVIOUS',
      'KEY_LOG_NAME_SECRET',
      'KEY_LOG_SIGNING_KEY',
      'KEY_LOG_DB_PASSWORD',
      'KEY_LOG_OLDER_SIGNERS',
      'EMAIL_MONTHLY_QUOTA',
      'EMAIL_DAILY_QUOTA',
      'DATA_BUCKET',
      'DATA_ENDPOINT',
      'DATA_REGION',
      'DATA_ACCESS_KEY_ID',
      'DATA_SECRET_ACCESS_KEY',
      'EXPO_ACCESS_TOKEN',
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_API_KEY_2',
      'AI_KEY_ORDER',
      'AI_BUDGET_USD',
      'EXA_API_KEY',
      'LEGAL_BUCKET',
      'LEGAL_ENDPOINT',
      'LEGAL_REGION',
      'LEGAL_ACCESS_KEY_ID',
      'LEGAL_SECRET_ACCESS_KEY',
    ]);
    expect(api).not.toHaveProperty('cdn');
    expect(api.deploy ?? {}).not.toHaveProperty('cdn');
  });
});
