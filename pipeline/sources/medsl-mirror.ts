// MEDSL's own GitHub copies of its 2018 and 2020 precinct returns by individual state (D-1016,
// OI-medsl-guestbook). The Dataverse releases of those years ask for a guestbook answer before a
// file is downloaded, which the pipeline never gives (D-331 rule 2). The lab published the same
// state files, zipped, in its GitHub repositories before it moved them to the Dataverse. A copy
// stands in for a Dataverse file only when the CSV inside it has the MD5 the Dataverse lists for
// that file's original upload, so what is read is the Dataverse file, byte for byte. Any other
// state stays `needs_seed` for the owner.
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { FetchResult, Fetcher } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import { datasetTempFile, ensureDatasetFile, readEditionRecord } from './dataset.ts';

export const SOURCE_IDS = ['medsl-precinct-2018-github', 'medsl-precinct-2020-github'] as const;

/** One year's GitHub copy: the repository, the commit read and the folder of state files. */
export type MedslMirror = {
  readonly sourceId: (typeof SOURCE_IDS)[number];
  readonly repository: string;
  /** Pinned: the 2020 files were removed from the default branch in October 2023. */
  readonly commit: string;
  readonly folder: string;
};

/**
 * The copies by year. 2018: the head of `master`, whose state folder last changed on 2022-11-01,
 * two days before the Dataverse release. 2020: the last commit before the state files were cut to
 * local returns (2022-03-14); it has no Indiana file.
 */
export const MEDSL_MIRRORS: Readonly<Partial<Record<number, MedslMirror>>> = Object.freeze({
  2018: {
    sourceId: 'medsl-precinct-2018-github',
    repository: 'MEDSL/2018-elections-official',
    commit: '42055b11dcd5477bc125cdec5a18fbcc60fb6bed',
    folder: 'individual_states',
  },
  2020: {
    sourceId: 'medsl-precinct-2020-github',
    repository: 'MEDSL/2020-elections-official',
    commit: 'ad22f37e3f1e3355f078ba5a1efce6c221333ef1',
    folder: 'individual_states',
  },
});

const RAW_HOST = 'https://raw.githubusercontent.com';
/** The largest zipped state file is under 20 MB. */
const MIRROR_MAX_BYTES = 200_000_000;
const MEMBER = /\.(csv|tab|txt)$/i;

/** The copy's file name for a state: `2018-ak-precinct-general.zip`. */
export function mirrorFileName(year: number, state: string): string {
  return `${String(year)}-${state.toLowerCase()}-precinct-general.zip`;
}

/** The raw URL of a state's zipped file at the pinned commit. */
export function mirrorUrl(mirror: MedslMirror, year: number, state: string): string {
  return `${RAW_HOST}/${mirror.repository}/${mirror.commit}/${mirror.folder}/${mirrorFileName(year, state)}`;
}

/** The archive's one table, ignoring the resource-fork entries a Mac adds; null unless one. */
function tableMember(entries: readonly { name: string }[]): string | null {
  const tables = entries.filter((entry) => {
    const base = entry.name.split('/').at(-1) ?? '';
    return MEMBER.test(base) && !entry.name.startsWith('__MACOSX/') && !base.startsWith('._');
  });
  const [only] = tables;
  return tables.length === 1 && only !== undefined ? only.name : null;
}

export type MirrorFile =
  | {
      readonly status: 'ok';
      readonly key: string;
      readonly fileName: string;
      readonly url: string;
      readonly lines: () => AsyncIterable<string>;
    }
  | {
      readonly status: 'needs_seed' | 'failed';
      /** `mirror_missing`, `mirror_differs`, `mirror_unverified` or the fetcher's reason. */
      readonly detail: string;
      readonly url: string;
    };

export type MirrorRequest = {
  /** The Dataverse dataset id the file belongs to (`medsl-precinct-2018`). */
  readonly datasetId: string;
  /** The Dataverse release date, the edition the file is stored under. */
  readonly edition: string;
  /** The DOI link, kept as the edition's source. */
  readonly sourceUrl: string;
  readonly year: number;
  readonly state: string;
  /** The MD5 the Dataverse lists for the state file's original upload. */
  readonly md5: string | null;
};

type RunState = {
  /** The run context with a fetcher that keeps the HTTP status of each failed download. */
  readonly ctx: RunContext;
  /** The status of the last download of a URL that ended in an error, by URL. */
  readonly statuses: Map<string, number | null>;
  /** Each stored key checked in this run: its table member, or null when its CSV differs. */
  readonly checked: Map<string, string | null>;
};
const runStates = new WeakMap<RunContext, RunState>();

/** One state per run context, so a file is hashed once a run and a 404 can be told apart. */
function runState(ctx: RunContext): RunState {
  let found = runStates.get(ctx);
  if (found === undefined) {
    const statuses = new Map<string, number | null>();
    const fetcher: Fetcher = {
      fetch: (req) => ctx.fetcher.fetch(req),
      stream: (req, consume) => ctx.fetcher.stream(req, consume),
      async download(req, key): Promise<FetchResult> {
        const result = await ctx.fetcher.download(req, key);
        if (result.kind === 'error') {
          statuses.set(req.url, result.status);
        } else {
          statuses.delete(req.url);
        }
        return result;
      },
    };
    found = { ctx: Object.freeze({ ...ctx, fetcher }), statuses, checked: new Map() };
    runStates.set(ctx, found);
  }
  return found;
}

/** The MD5 of the archive's table member, and its name; null when there is no single table. */
async function memberDigest(
  ctx: RunContext,
  key: string,
): Promise<{ member: string; md5: string } | null> {
  const temp = await datasetTempFile(ctx, key, '.zip');
  try {
    const member = tableMember(await listZip(temp.path));
    if (member === null) {
      return null;
    }
    const hash = createHash('md5');
    for await (const chunk of await openZipEntry(temp.path, member)) {
      hash.update(chunk as Buffer);
    }
    return { member, md5: hash.digest('hex') };
  } finally {
    await temp.remove();
  }
}

/** The text lines of the archive's verified table member. */
function memberLines(ctx: RunContext, key: string, member: string): () => AsyncIterable<string> {
  return async function* lines(): AsyncIterable<string> {
    const temp = await datasetTempFile(ctx, key, '.zip');
    try {
      const body = await openZipEntry(temp.path, member);
      yield* createInterface({ input: body, crlfDelay: Infinity });
    } finally {
      await temp.remove();
    }
  };
}

/**
 * Downloads a state's zipped file from the year's GitHub copy into the Dataverse dataset's edition
 * and checks the CSV inside against the Dataverse MD5. `needs_seed` when the copy has no file for
 * the state (`mirror_missing`), when its CSV is another version (`mirror_differs`, and the
 * download is deleted), or when the Dataverse lists no MD5 to check it by (`mirror_unverified`,
 * nothing fetched). A request that fails otherwise is `failed` with the fetcher's reason.
 */
export async function loadMirrorFile(
  ctx: RunContext,
  mirror: MedslMirror,
  request: MirrorRequest,
): Promise<MirrorFile> {
  const url = mirrorUrl(mirror, request.year, request.state);
  if (request.md5 === null) {
    return { status: 'needs_seed', detail: 'mirror_unverified', url };
  }
  const fileName = mirrorFileName(request.year, request.state);
  const run = runState(ctx);
  const result = await ensureDatasetFile(run.ctx, {
    dataset: request.datasetId,
    edition: request.edition,
    url,
    file: fileName,
    sourceUrl: request.sourceUrl,
    maxBytes: MIRROR_MAX_BYTES,
  });
  if ('needsSeed' in result) {
    return { status: 'needs_seed', detail: 'mirror_missing', url };
  }
  if ('failed' in result) {
    return run.statuses.get(url) === 404
      ? { status: 'needs_seed', detail: 'mirror_missing', url }
      : { status: 'failed', detail: result.failed, url };
  }
  // The edition record was written through the run state's context; read it into this one so
  // `datasetEntry` finds it.
  await readEditionRecord(ctx, request.datasetId, request.edition);
  let member = run.checked.get(result.key);
  if (member === undefined) {
    // Any failure to read the stored zip counts as another file: it is deleted, so the next run
    // fetches it whole instead of keeping a broken copy through conditional requests.
    const digest = await memberDigest(ctx, result.key).catch(() => null);
    member = digest !== null && digest.md5 === request.md5.toLowerCase() ? digest.member : null;
    run.checked.set(result.key, member);
    if (member === null) {
      await ctx.bucket.delete([result.key]);
    }
  }
  if (member === null) {
    return { status: 'needs_seed', detail: 'mirror_differs', url };
  }
  return {
    status: 'ok',
    key: result.key,
    fileName,
    url,
    lines: memberLines(ctx, result.key, member),
  };
}
