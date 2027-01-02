// Ohio General Assembly Legislation API roll-call parser (`oh-lis`): reads keyless JSON from
// `https://search-prod.lis.state.oh.us/api/v2/general_assembly_<ga>/` (`legislators/` for member
// LPID lookup and `legislation/<bill>/actions/` for floor and committee roll calls with `yeas` and
// `nays` member LPID arrays).
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { NameResolveHint, OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const OH_LIS_PARSER_ID = 'oh-lis';
export const OH_LIS_HOST = 'search-prod.lis.state.oh.us';

const OH_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'search-prod.lis.state.oh.us',
  'www.legislature.ohio.gov',
  'legislature.ohio.gov',
]);

/** Official Ohio LIS legislation listing URL for a General Assembly (e.g., `137`). */
export function ohLegislationListUrl(generalAssembly: number): string {
  return `https://${OH_LIS_HOST}/api/v2/general_assembly_${String(generalAssembly)}/legislation/`;
}

/** Official Ohio LIS legislators directory URL for a General Assembly (e.g., `137`). */
export function ohLegislatorsUrl(generalAssembly: number): string {
  return `https://${OH_LIS_HOST}/api/v2/general_assembly_${String(generalAssembly)}/legislators/`;
}

/** Official Ohio LIS bill actions URL for a bill slug (e.g., `hb1`, `sb12`). */
export function ohBillActionsUrl(generalAssembly: number, billSlug: string): string {
  const clean = billSlug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '');
  return `https://${OH_LIS_HOST}/api/v2/general_assembly_${String(generalAssembly)}/legislation/${clean}/actions/`;
}

type OhLegislatorRow = {
  readonly lpid?: string | null;
  readonly displayname?: string | null;
  readonly firstname?: string | null;
  readonly lastname?: string | null;
  readonly district?: string | number | null;
  readonly party?: string | null;
};

type OhActionRow = {
  readonly revno?: number | string | null;
  readonly chamber?: string | null;
  readonly occurred?: string | null;
  readonly action_code?: string | null;
  readonly action?: string | null;
  readonly description?: string | null;
  readonly cmte_name?: string | null;
  readonly committee?: string | null;
  readonly result?: string | null;
  readonly yeas?: readonly string[] | null;
  readonly nays?: readonly string[] | null;
  readonly abstains?: readonly string[] | null;
  readonly excused?: readonly string[] | null;
  readonly not_voting?: readonly string[] | null;
};

type OhLegislationRow = {
  readonly number?: string | null;
  readonly revno?: number | string | null;
  readonly actions?: string | null;
};

type OhMemberMeta = {
  readonly name: string;
  readonly hint: NameResolveHint;
};

const ACTIONS_URL_RE =
  /^\/api\/v2\/general_assembly_(\d+)\/legislation\/([a-z]+)(\d+)\/actions\/?$/iu;
const LEGISLATORS_URL_RE = /^\/api\/v2\/general_assembly_(\d+)\/legislators\/?$/iu;

function isOfficialOhUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && OH_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function parseOhDate(raw: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(raw.trim());
  if (match === null) return null;
  return isoDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

function partyCodeFromOh(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const lower = raw.toLowerCase();
  if (lower.includes('republican') || lower === 'r') return 'R';
  if (lower.includes('democrat') || lower === 'd') return 'D';
  return null;
}

/** Fallback name from an Ohio LPID (`rep_rivera_alex_1` -> `Alex Rivera`). */
function nameFromLpid(lpid: string): string {
  const parts = lpid
    .trim()
    .toLowerCase()
    .replace(/^(?:rep|sen)_/u, '')
    .replace(/_\d+$/u, '')
    .split('_')
    .filter((p) => p !== '');
  if (parts.length < 2) return squash(lpid);
  const first = parts.at(-1) ?? '';
  const last = parts.slice(0, -1).join(' ');
  const cap = (s: string) =>
    s
      .split(' ')
      .map((w) => (w === '' ? '' : `${w.slice(0, 1).toUpperCase()}${w.slice(1)}`))
      .join(' ');
  return `${cap(first)} ${cap(last)}`;
}

/** Extracts bill slugs sorted by highest `revno` first from Ohio LIS `legislation/` JSON. */
export function parseOhLegislationList(body: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('oh-lis legislation list is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new OwnSiteFormatError('oh-lis legislation list is not an array');
  }
  const items: { slug: string; revno: number }[] = [];
  const seen = new Set<string>();
  for (const raw of parsed as readonly OhLegislationRow[]) {
    const slug = squash(raw.number ?? '').toLowerCase();
    if (!/^[a-z]+\d+$/u.test(slug) || seen.has(slug)) continue;
    seen.add(slug);
    const revno = Number(raw.revno ?? 0);
    items.push({ slug, revno: Number.isFinite(revno) ? revno : 0 });
  }
  items.sort((a, b) => b.revno - a.revno || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  return items.map((item) => item.slug);
}

/** Parses Ohio LIS `legislators/` JSON into an LPID-to-member lookup map. */
export function parseOhLegislators(body: string): Map<string, OhMemberMeta> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('oh-lis legislators document is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new OwnSiteFormatError('oh-lis legislators payload is not an array');
  }
  const out = new Map<string, OhMemberMeta>();
  for (const row of parsed as readonly OhLegislatorRow[]) {
    const lpid = squash(row.lpid ?? '').toLowerCase();
    if (lpid === '') continue;
    const display = squash(row.displayname ?? '');
    const combined = squash(`${row.firstname ?? ''} ${row.lastname ?? ''}`);
    const name = display !== '' ? display : combined;
    if (name === '') continue;
    const district =
      row.district !== null && row.district !== undefined && String(row.district).trim() !== ''
        ? String(row.district).trim()
        : null;
    const party = partyCodeFromOh(row.party);
    out.set(lpid, {
      name,
      hint: {
        ...(district === null ? {} : { district }),
        ...(party === null ? {} : { party }),
      },
    });
  }
  return out;
}

/**
 * Parses Ohio LIS bill action documents (and optional legislators directory documents) into Open
 * States dump-shaped rows. Only emits roll calls on Ohio's official legislative host.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const members = new Map<string, OhMemberMeta>();
  const actionDocs: { doc: NativeDocument; ga: string; billType: string; billNum: string }[] = [];

  for (const doc of documents) {
    if (!isOfficialOhUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const pathname = new URL(doc.url).pathname;
    if (LEGISLATORS_URL_RE.test(pathname)) {
      for (const [k, v] of parseOhLegislators(doc.body)) members.set(k, v);
      continue;
    }
    const match = ACTIONS_URL_RE.exec(pathname);
    if (match !== null) {
      actionDocs.push({
        doc,
        ga: match[1] ?? '',
        billType: match[2] ?? '',
        billNum: match[3] ?? '',
      });
    }
  }

  const parsedCalls: ParsedRollCall[] = [];
  for (const { doc, ga, billType, billNum } of actionDocs) {
    let payload: unknown;
    try {
      payload = JSON.parse(doc.body);
    } catch {
      throw new OwnSiteFormatError('oh-lis actions document is not valid JSON');
    }
    if (!Array.isArray(payload)) {
      throw new OwnSiteFormatError('oh-lis actions payload is not an array');
    }
    const billIdentifier = measureId(billType, billNum);

    for (let idx = 0; idx < payload.length; idx += 1) {
      const act = payload[idx] as OhActionRow | undefined;
      if (act === undefined) continue;
      const yeas = Array.isArray(act.yeas) ? act.yeas : [];
      const nays = Array.isArray(act.nays) ? act.nays : [];
      const abstains = Array.isArray(act.abstains) ? act.abstains : [];
      const excused = Array.isArray(act.excused) ? act.excused : [];
      const notVoting = Array.isArray(act.not_voting) ? act.not_voting : [];
      if (yeas.length + nays.length === 0) continue;

      const date = parseOhDate(act.occurred ?? '');
      if (date === null) {
        bump(counts, 'rows_bad_date');
        continue;
      }
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }
      const chamberRaw = squash(act.chamber ?? '').toLowerCase();
      const bodyKey =
        chamberRaw === 'house' ? 'oh-house' : chamberRaw === 'senate' ? 'oh-senate' : null;
      if (bodyKey === null || ctx.chambers[bodyKey] === undefined) {
        bump(counts, 'chamber_unknown');
        continue;
      }
      const session = sessionFor(
        ctx.sessions,
        date,
        (s) => s.identifier === ga || s.identifier.startsWith(ga),
        ga,
      );
      if (session === null) {
        bump(counts, 'session_unknown');
        continue;
      }

      const votes: {
        readonly option: string;
        readonly name: string;
        readonly hint?: NameResolveHint;
      }[] = [];
      const pushOption = (option: string, lpids: readonly string[]) => {
        for (const rawLpid of lpids) {
          const lpid = squash(rawLpid).toLowerCase();
          if (lpid === '') continue;
          const meta = members.get(lpid);
          votes.push({
            option,
            name: meta?.name ?? nameFromLpid(lpid),
            ...(meta === undefined ? {} : { hint: meta.hint }),
          });
        }
      };
      pushOption('yes', yeas);
      pushOption('no', nays);
      pushOption('abstain', abstains);
      pushOption('excused', excused);
      pushOption('not voting', notVoting);

      const committeeName = squash(act.cmte_name ?? act.committee ?? '') || null;
      const venue: 'floor' | 'committee' = committeeName !== null ? 'committee' : 'floor';
      const rawMotion = squash(act.action ?? act.description ?? '') || 'Roll Call Vote';
      const motionText = committeeName !== null ? `${committeeName}: ${rawMotion}` : rawMotion;
      const resultRaw = squash(act.result ?? '').toLowerCase();
      const result: 'pass' | 'fail' =
        resultRaw !== ''
          ? /\b(?:fail|defeat|reject|lost)\b/u.test(resultRaw)
            ? 'fail'
            : 'pass'
          : yeas.length > nays.length
            ? 'pass'
            : 'fail';
      const motionClassification =
        venue === 'committee'
          ? '{committee-passage}'
          : /\b(?:pass|concur|adopt|override)\b/iu.test(rawMotion)
            ? '{passage}'
            : '{}';

      const actionKey = String(act.revno ?? act.action_code ?? idx);
      parsedCalls.push({
        key: `${OH_LIS_PARSER_ID}|${ga}|${billType.toLowerCase()}${billNum}|${actionKey}|${date}`,
        bodyKey,
        sessionId: session.id,
        motionText,
        motionClassification,
        startDate: date,
        result,
        billIdentifier,
        counts: [
          ['yes', yeas.length],
          ['no', nays.length],
          ...(abstains.length > 0 ? ([['abstain', abstains.length]] as const) : []),
          ...(excused.length > 0 ? ([['excused', excused.length]] as const) : []),
          ...(notVoting.length > 0 ? ([['not voting', notVoting.length]] as const) : []),
        ],
        votes,
        tallies: [
          { option: 'yes', stated: yeas.length, listed: yeas.length },
          { option: 'no', stated: nays.length, listed: nays.length },
        ],
        sourceUrl: doc.url,
        dedupeKey: null,
        venue,
        ...(venue === 'committee' ? { committeeName } : {}),
      });
    }
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? ohLegislationListUrl(137) },
    counts,
  );
}
