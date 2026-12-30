// The California Secretary of State adapter (D-325, class c): the certified lists of candidates for
// state and federal offices, read from each PDF's text layer (D-285). County and city candidates are
// the counties' and stay with the crawler (partial). The list gives each candidate's name, party
// preference and ballot designation; the designation line is skipped and never read into a variable
// that leaves `parse` (D-084), and the separate contact lists are never requested.
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { bucketKeys } from '../../../lib/bucket.ts';
import { assertHostAvailable, recordHostFailure } from '../../host-guard.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot, readRawBody, recordRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  MultiPartSource,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawPart,
  RawSnapshot,
} from '../../types.ts';
import { resolveOffice } from './contest-map.ts';
import {
  CA_SOS_INDEX_URL,
  CA_SOS_SOURCE_ID,
  CA_SOS_STATE,
  PART_MARKER,
  caSosFetchError,
  caSosTextLayer,
  combineCaSosParts,
  isCaSosTitleLine,
  listCaSosParts,
  parseCaSosTitle,
} from './parts.ts';
import type { CaSosDeps } from './parts.ts';
import { CA_SOS_PARTY_LABELS, CA_SOS_PRESENCE, caSosParty } from './status-map.ts';

/** The candidate's name is written first name first (`Shirley N. Weber`, `Victor Aguilar, Jr.`). */
export const CA_SOS_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** Every row's jurisdiction: the lists name state and federal offices only. */
const JURISDICTION = 'California';

const BOM = String.fromCharCode(0xfeff);

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** A candidate line: the name, `*` for an incumbent, then the party preference at the end. */
const CANDIDATE = new RegExp(
  `^(?<name>\\S.*?)\\*?\\s+(?<party>${CA_SOS_PARTY_LABELS.map(escapeRegExp).join('|')})$`,
  'u',
);

/** A heading of the judicial retention section: its lines are questions, not candidate lines, and are not read. */
const JUDICIAL = /^(?:supreme court|court of appeal)\s*[-–]/iu;

/** The heading's district, `District 12`, kept as the row's district text. */
const DISTRICT = /\bDistrict (\d{1,3})$/u;

/** Lines every page repeats: the incumbent note, the list's name, the running header, the date, the page number. */
function isFurniture(line: string): boolean {
  return (
    line === '* Incumbent' ||
    line === 'Official Certified List of Candidates' ||
    /^\d{1,2}\/\d{1,2}\/\d{4}$/u.test(line) ||
    /^Page \d+ of \d+$/u.test(line) ||
    isCaSosTitleLine(line)
  );
}

/** One part of the combined body: its header's URL and the part's text lines. */
type BodyPart = { readonly url: string; readonly lines: readonly string[] };

/** The parts of a combined body; FilingFormatError when it is a page or has no `#PART` first line. */
function bodyParts(raw: Uint8Array): BodyPart[] {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the combined list');
  }
  const lines = text.split('\n').map((line) => line.replace(/\r$/u, ''));
  if (!(lines[0] ?? '').startsWith(`${PART_MARKER}\t`)) {
    throw new FilingFormatError('the body has no part header');
  }
  const parts: { url: string; lines: string[] }[] = [];
  for (const line of lines) {
    if (line.startsWith(`${PART_MARKER}\t`)) {
      const url = line.split('\t')[1]?.trim() ?? '';
      if (url === '') {
        throw new FilingFormatError('a part header has no URL');
      }
      parts.push({ url, lines: [] });
      continue;
    }
    const current = parts[parts.length - 1];
    const textLine = line.startsWith(` ${PART_MARKER}`) ? line.slice(1) : line;
    if (current !== undefined && textLine.trim() !== '') {
      current.lines.push(textLine.replace(/\s+/gu, ' ').trim());
    }
  }
  return parts;
}

/** The rows and unparsed lines of one part (the reader of the saved lists' layout). */
function parsePart(
  part: BodyPart,
  parse: ParseContext,
  partyLabels: Set<string>,
): {
  rows: { row: AllowedFilingRow; electionKind: ElectionKind; officeHint: string | null }[];
  errors: number;
} {
  const election = parseCaSosTitle(part.lines.join('\n'));
  const lines = part.lines;
  const nextIsCandidate = (from: number): boolean => {
    for (let j = from; j < lines.length; j += 1) {
      const next = lines[j] ?? '';
      if (!isFurniture(next)) {
        return CANDIDATE.test(next);
      }
    }
    return false;
  };
  const rows: { row: AllowedFilingRow; electionKind: ElectionKind; officeHint: string | null }[] =
    [];
  let errors = 0;
  let mode: 'preamble' | 'office' | 'judicial' = 'preamble';
  let office: string | null = null;
  // Every candidate line is followed by its ballot designation line (`No Ballot Designation` when
  // none), which is skipped unread.
  let designationDue = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (isFurniture(line)) {
      continue;
    }
    if (designationDue) {
      designationDue = false;
      continue;
    }
    const candidate = CANDIDATE.exec(line);
    if (candidate !== null) {
      designationDue = true;
      const label = candidate.groups?.['party'] ?? '';
      partyLabels.add(label);
      if (mode !== 'office' || office === null || election === null) {
        errors += 1;
        continue;
      }
      const name = (candidate.groups?.['name'] ?? '').trim();
      const district = DISTRICT.exec(office);
      const draft: AllowedFilingRow = {
        name,
        ...nameParts(name, CA_SOS_NAME_FORMAT),
        office_text: office,
        district_text: district === null ? null : `District ${district[1] ?? ''}`,
        jurisdiction_text: JURISDICTION,
        // The candidate's own party preference; a top-two contest has no party.
        party: caSosParty(label),
        // The list states no filing date.
        filed_on: null,
        status: CA_SOS_PRESENCE,
        election_date: election.electionDate,
        source_url: part.url,
      };
      rows.push({
        row: draft,
        electionKind: election.kind,
        officeHint: resolveOffice(draft, parse),
      });
      continue;
    }
    if (JUDICIAL.test(line)) {
      mode = 'judicial';
      office = null;
      continue;
    }
    if (nextIsCandidate(i + 1)) {
      mode = 'office';
      office = line;
      continue;
    }
    if (mode === 'office') {
      errors += 1;
    }
  }
  return { rows, errors };
}

/** Pure: the combined text body of the certified lists to allow-listed rows. */
function parseCaSos(raw: Uint8Array, parse: ParseContext): ParseResult {
  const partyLabels = new Set<string>();
  const filings = new Map<string, ParsedFiling>();
  let errors = 0;
  for (const part of bodyParts(raw)) {
    const result = parsePart(part, parse, partyLabels);
    errors += result.errors;
    for (const read of result.rows) {
      const key = filingKey({
        state: CA_SOS_STATE,
        source: CA_SOS_SOURCE_ID,
        electionDate: read.row.election_date,
        officeText: read.row.office_text,
        rawName: read.row.name,
      });
      if (filings.has(key)) {
        errors += 1;
        continue;
      }
      filings.set(key, { ...read, facts: [] });
    }
  }
  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
  };
}

/**
 * The parts as archived bodies, each the UTF-8 text-layer lines of one list, combined. A body that
 * is still a PDF (the archiver's copy) is refused with FilingFormatError, so a replay day with only
 * PDFs gives no snapshot (D-328: nothing inferred).
 */
export function combineCaSosRawParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const texts = parts.map((part) => {
    if (Buffer.from(part.body.subarray(0, 4)).toString('latin1') === '%PDF') {
      throw new FilingFormatError('a part is a PDF, not its text layer');
    }
    return {
      url: part.url,
      label: part.label ?? '',
      text: new TextDecoder('utf-8').decode(part.body),
    };
  });
  return new Uint8Array(Buffer.from(combineCaSosParts(texts), 'utf8'));
}

/** `raw/filings/CA/<YYYY-MM-DD>/ca-sos/<HHMMSS>Z.pdf` for the UTC time of `at`. */
function partKey(at: Date): string {
  const iso = at.toISOString();
  return bucketKeys.rawFilings(
    CA_SOS_STATE,
    iso.slice(0, 10),
    CA_SOS_SOURCE_ID,
    iso.slice(11, 19).replaceAll(':', ''),
    'pdf',
  );
}

/**
 * The adapter's fetch: the index page through `fetcher.fetch` (it holds no personal data), then each
 * part PDF downloaded straight into raw/filings/ (never through the fetch cache), its text layer read
 * from the stored bytes, the parts combined into one text body with `parts`. A recorded part that
 * answers 404 is dropped and logged `part_gone` with its URL only (`partUrl`). Merges the parts' labels into the
 * source's parts.json.
 */
export async function fetchCaSos(
  ctx: AdapterContext,
  deps: CaSosDeps & { readonly clock: () => Date },
): Promise<RawSnapshot> {
  const fetcher = deps.fetcher ?? ctx.run.fetcher;
  const listed = await listCaSosParts(ctx, deps);
  const texts: { url: string; label: string; text: string; seenAt: string }[] = [];
  // Each part's key carries its request's start time, at least a second after the last and after the
  // run's start, whose second names the combined body's sidecar.
  let last = ctx.run.now.getTime();
  for (const part of listed) {
    const started = new Date(Math.max(deps.clock().getTime(), last + 1000));
    last = started.getTime();
    const bodyKey = partKey(started);
    assertHostAvailable(ctx.run, part.url);
    const result = await fetcher.download(
      {
        url: part.url,
        class: 'adapter',
        state: CA_SOS_STATE,
        purpose: `snapshot:${CA_SOS_SOURCE_ID}`,
      },
      bodyKey,
    );
    if (result.kind === 'error' && result.status === 404) {
      ctx.run.log.warn('part_gone', { partUrl: part.url });
      continue;
    }
    if (result.kind !== 'ok') {
      throw result.kind === 'not_modified'
        ? caSosFetchError(result.kind)
        : recordHostFailure(ctx.run, part.url, result);
    }
    await recordRawSnapshot(ctx.run.bucket, {
      bodyKey,
      url: part.url,
      fetchedAt: started.toISOString(),
      status: result.status,
      etag: result.etag,
      lastModified: result.lastModified,
      sha256: result.sha256,
      bytes: result.bytes,
    });
    const text = await caSosTextLayer(await readRawBody(ctx.run.bucket, bodyKey));
    texts.push({ url: part.url, label: part.label, text, seenAt: started.toISOString() });
  }
  if (texts.length === 0) {
    throw new FilingFetchError('fetch_failed', 'no certified list could be read');
  }
  const body = new Uint8Array(Buffer.from(combineCaSosParts(texts), 'utf8'));
  await mergeParts(
    ctx.run.bucket,
    CA_SOS_SOURCE_ID,
    texts.map((part) => ({ url: part.url, label: part.label, seenAt: part.seenAt })),
  );
  return putRawSnapshot(ctx.run.bucket, {
    state: CA_SOS_STATE,
    source: CA_SOS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: CA_SOS_INDEX_URL,
    status: 200,
    parts: texts.map((part) => part.url),
  });
}

/** The adapter with its own fetcher (the run's when null) and clock. */
export function createCaSos(
  deps: CaSosDeps & { readonly clock?: () => Date },
): FilingAdapter & MultiPartSource {
  const fetchDeps = { fetcher: deps.fetcher, clock: deps.clock ?? (() => new Date()) };
  return {
    id: CA_SOS_SOURCE_ID,
    state: CA_SOS_STATE,
    class: 'fragmented',
    // Several files, and the survey recorded no validators for them (D-083's hourly cadence is for one file).
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchCaSos(ctx, fetchDeps),
    parse: parseCaSos,
    combineParts: combineCaSosRawParts,
  };
}

/** The California adapter; its fetch uses the run's fetcher. */
export const caSos: FilingAdapter & MultiPartSource = createCaSos({ fetcher: null });
