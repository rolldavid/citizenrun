// The posted file of one Form 2 (12b 1.7 rule 2): `https://docquery.fec.gov/dcdev/posted/<n>.fec`
// with the project's agent, in the `adapter` class; on a challenge or a 403, the FEC's daily
// e-filing zips of the filing's date and of the next day, streamed with only the entry `<n>.fec`
// read. It is the raw-filing reader's path for a Form 2, whose filer is a candidate and not a
// committee: the body is read into memory through `Fetcher.stream`, never into the public cache or
// `raw/fec-filings/` (keyed by committee), and its only stored copy is the adapter's snapshot body
// under `raw/filings/` (D-084).
import type { Readable } from 'node:stream';
import { addDays } from '@citizenrun/rules';
import type { RunContext } from '../../../lib/runner.ts';
import { readZipSequential } from '../../../lib/zip-stream.ts';
import { EFILING_ZIP_MAX_BYTES, efilingZipUrl, postedFilingUrl } from '../../../money/posted.ts';

/** The largest posted Form 2 read: a statement is a few lines. */
export const POSTED_F2_MAX_BYTES = 1_000_000;

export type PostedForm2 =
  | { readonly kind: 'ok'; readonly bytes: Uint8Array; readonly via: 'posted' | 'efiling_zip' }
  | { readonly kind: 'missing'; readonly reason: string };

async function collect(stream: Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** The entry `<n>.fec` of one day's e-filing zip, or why there is none. */
async function fromEfilingZip(
  run: RunContext,
  fileNumber: number,
  date: string,
): Promise<Uint8Array | 'absent' | 'failed'> {
  const wanted = `${String(fileNumber)}.fec`;
  let found: Uint8Array | null = null;
  const result = await run.fetcher.stream(
    { url: efilingZipUrl(date), class: 'dataset', maxBytes: EFILING_ZIP_MAX_BYTES },
    async (body) => {
      await readZipSequential(body, async (name, open) => {
        if (name !== wanted) {
          return 'skip';
        }
        found = await collect(open());
        return 'stop';
      });
      return 'abort';
    },
  );
  const bytes = found as Uint8Array | null;
  if (bytes !== null) {
    return bytes;
  }
  return result.kind === 'streamed' ? 'absent' : 'failed';
}

/** One posted Form 2's bytes: the posted file, or on a refusal the e-filing zips of `filedOn` and the next day. */
export async function readPostedForm2(
  run: RunContext,
  input: { readonly fileNumber: number; readonly filedOn: string | null },
): Promise<PostedForm2> {
  let bytes: Uint8Array | null = null;
  const result = await run.fetcher.stream(
    { url: postedFilingUrl(input.fileNumber), class: 'adapter', maxBytes: POSTED_F2_MAX_BYTES },
    async (body, meta) => {
      if (meta.status >= 200 && meta.status < 300) {
        bytes = await collect(body);
        return 'done';
      }
      return 'abort';
    },
  );
  const read = bytes as Uint8Array | null;
  if (result.kind === 'streamed' && read !== null) {
    return { kind: 'ok', bytes: read, via: 'posted' };
  }
  const refused = result.kind === 'challenge' || (result.kind === 'error' && result.status === 403);
  if (!refused) {
    return { kind: 'missing', reason: result.kind === 'streamed' ? 'not_read' : result.kind };
  }
  if (input.filedOn === null) {
    return { kind: 'missing', reason: 'refused' };
  }
  for (const date of [input.filedOn, addDays(input.filedOn, 1)]) {
    const entry = await fromEfilingZip(run, input.fileNumber, date);
    if (entry instanceof Uint8Array) {
      return { kind: 'ok', bytes: entry, via: 'efiling_zip' };
    }
  }
  return { kind: 'missing', reason: 'refused' };
}
