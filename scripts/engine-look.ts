// The valve's quick look, run every quarter of an hour: is there anything to do at all? It needs
// nothing but Node, so that a look costs seconds instead of an installation. It reads two small files
// of the data bucket, writes down that it looked, and says `work=true` when the valve itself has to run.
//   node scripts/engine-look.ts [--failed]
// With --failed it only writes down that the valve could not be started.
import { createHash, createHmac } from 'node:crypto';
import { appendFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The keys as packages/shared and pipeline/engine have them; a test holds them equal.
export const LOOK_KEYS = {
  switch: 'pipeline-state/engine/switch.json',
  state: 'pipeline-state/engine/valve.json',
  look: 'pipeline-state/engine/look.json',
} as const;

const TIMEOUT_MS = 20_000;
const TRIES = 3;

export type Store = {
  readonly bucket: string;
  readonly endpoint: string;
  readonly region: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly forcePathStyle: boolean;
};

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const hmac = (key: string | Buffer, text: string): Buffer =>
  createHmac('sha256', key).update(text).digest();

/** A request to the bucket, signed with AWS Signature Version 4. */
export function signed(
  store: Store,
  method: 'GET' | 'PUT',
  key: string,
  body: string,
  now: Date,
): { url: string; headers: Record<string, string> } {
  const url = new URL(store.endpoint);
  if (!store.forcePathStyle) {
    url.host = `${store.bucket}.${url.host}`;
  }
  url.pathname = `${store.forcePathStyle ? `/${store.bucket}` : ''}/${key}`;
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const scope = `${stamp.slice(0, 8)}/${store.region}/s3/aws4_request`;
  const hash = sha256(body);
  const names = 'host;x-amz-content-sha256;x-amz-date';
  const request = [
    method,
    url.pathname,
    '',
    `host:${url.host}`,
    `x-amz-content-sha256:${hash}`,
    `x-amz-date:${stamp}`,
    '',
    names,
    hash,
  ].join('\n');
  const day = hmac(`AWS4${store.secretAccessKey}`, stamp.slice(0, 8));
  const signingKey = hmac(hmac(hmac(day, store.region), 's3'), 'aws4_request');
  const signature = hmac(
    signingKey,
    ['AWS4-HMAC-SHA256', stamp, scope, sha256(request)].join('\n'),
  ).toString('hex');
  return {
    url: url.href,
    headers: {
      'x-amz-content-sha256': hash,
      'x-amz-date': stamp,
      authorization: `AWS4-HMAC-SHA256 Credential=${store.accessKeyId}/${scope}, SignedHeaders=${names}, Signature=${signature}`,
    },
  };
}

async function send(
  store: Store,
  method: 'GET' | 'PUT',
  key: string,
  body = '',
): Promise<string | null> {
  for (let attempt = 1; ; attempt += 1) {
    let status = 0;
    try {
      const { url, headers } = signed(store, method, key, body, new Date());
      const response = await fetch(url, {
        method,
        headers: method === 'PUT' ? { ...headers, 'content-type': 'application/json' } : headers,
        ...(method === 'PUT' ? { body } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = response.status;
      if (response.ok) {
        return await response.text();
      }
      if (status === 404 && method === 'GET') {
        return null;
      }
    } catch {
      // No answer: tried again below.
    }
    if (attempt === TRIES) {
      throw new Error(`the data bucket did not answer (${String(status)})`);
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
  }
}

function fields(text: string | null, what: string): Record<string, unknown> | null {
  if (text === null) {
    return null;
  }
  const value: unknown = JSON.parse(text);
  if (typeof value !== 'object' || value === null) {
    throw new Error(`${what} is not understood`);
  }
  return value as Record<string, unknown>;
}

export type Look = {
  /** The switch as it stands; null when there is no file yet. */
  readonly on: boolean | null;
  /** Whether the valve has to run. */
  readonly work: boolean;
};

/** What the valve remembers; null when it cannot be read, for the valve has a second copy. */
function remembered(text: string | null): Record<string, unknown> | null {
  try {
    return fields(text, 'what the valve remembers');
  } catch {
    return null;
  }
}

/** What the two files say. Throws when the switch is not understood. */
export function lookAt(switchText: string | null, stateText: string | null, now: Date): Look {
  const setting = fields(switchText, 'the switch');
  const state = remembered(stateText);
  if (setting === null) {
    return { on: null, work: false };
  }
  if (typeof setting.on !== 'boolean' || typeof setting.changed_at !== 'string') {
    throw new Error('the switch is not understood');
  }
  const due = Date.parse(String(state?.look_again_at));
  return {
    on: setting.on,
    work:
      state === null ||
      state.on !== setting.on ||
      state.switch_changed_at !== setting.changed_at ||
      !(now.getTime() < due),
  };
}

async function writeLook(store: Store, on: boolean | null, problem: string | null): Promise<void> {
  if (process.env.DRY_RUN === 'true') {
    return;
  }
  const look = { version: 1, looked_at: new Date().toISOString(), switch_on: on, problem };
  await send(store, 'PUT', LOOK_KEYS.look, JSON.stringify(look));
}

/** Looks at the files in the bucket. A look that fails is written down, if the bucket still answers. */
async function lookAtBucket(store: Store): Promise<Look> {
  try {
    return lookAt(
      await send(store, 'GET', LOOK_KEYS.switch),
      await send(store, 'GET', LOOK_KEYS.state),
      new Date(),
    );
  } catch (error) {
    await writeLook(store, null, 'failed').catch(() => undefined);
    throw error;
  }
}

async function main(args: readonly string[]): Promise<void> {
  const value = (name: string): string => {
    const found = process.env[name];
    if (found === undefined || found === '') {
      throw new Error(`${name} is not set: the environment gave the job no key of the data bucket`);
    }
    return found;
  };
  const store: Store = {
    bucket: value('DATA_BUCKET'),
    endpoint: value('DATA_ENDPOINT'),
    region: value('DATA_REGION'),
    accessKeyId: value('DATA_ACCESS_KEY_ID'),
    secretAccessKey: value('DATA_SECRET_ACCESS_KEY'),
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  };
  if (args.includes('--failed')) {
    await writeLook(store, null, 'failed');
    return;
  }
  const { on, work } = await lookAtBucket(store);
  if (!work) {
    // The valve writes its own look when it runs.
    await writeLook(store, on, on === null ? 'no_switch' : null);
  }
  const engine = on === null ? 'has no switch yet' : on ? 'is on' : 'is off';
  console.log(
    `The engine ${engine}. ${work ? 'The valve has something to do.' : 'Nothing to do.'}`,
  );
  if (process.env.GITHUB_OUTPUT !== undefined) {
    appendFileSync(process.env.GITHUB_OUTPUT, `work=${String(work)}\n`);
  }
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(
      `::error::${error instanceof Error ? error.message : 'something failed'}. Nothing is changed.`,
    );
    process.exitCode = 1;
  }
}
