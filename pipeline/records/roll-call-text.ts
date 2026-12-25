// Rule-based parser for printed roll calls in local government meeting minutes (HTML or PDF text).
// Handles labeled vote lists (`Ayes (8): ... Nays (1): ...`), line-by-line `Name: Aye` tables,
// stated tally verification, meeting-level roster closure, and strict personal-contact filtering.
import { looksPersonal } from '@citizenrun/shared';
import { appendAll } from '../lib/arrays.ts';

export type RollCallBucket = 'yes' | 'no' | 'absent' | 'abstain' | 'recused';

export const ROLL_CALL_BUCKETS: readonly RollCallBucket[] = Object.freeze([
  'yes',
  'no',
  'absent',
  'abstain',
  'recused',
]);

/** One printed roll call extracted from plain minutes text. */
export type PrintedRollCall = {
  /** Character offset in the normalized text where the roll call begins. */
  readonly pos: number;
  /** Stated counts printed by the clerk per bucket (absent when no count was printed). */
  readonly stated: Partial<Record<RollCallBucket, number>>;
  readonly yes: readonly string[];
  readonly no: readonly string[];
  readonly absent: readonly string[];
  readonly abstain: readonly string[];
  readonly recused: readonly string[];
};

const CATEGORY_PATTERNS: readonly (readonly [RollCallBucket, string])[] = [
  [
    'yes',
    '(?:(?:council\\s*members?|commissioners?|supervisors?|members?|trustees|directors|representatives?|alder(?:men|persons?))\\s+)?(?:voting\\s+)?(?:in\\s+favou?r|ayes?|yeas?|yes|affirmative|for(?=\\s*:\\s*\\d))(?:\\s+votes?)?',
  ],
  [
    'no',
    '(?:(?:council\\s*members?|commissioners?|supervisors?|members?|trustees|directors|representatives?|alder(?:men|persons?))\\s+)?(?:voting\\s+)?(?:nays?|noes|no|negative|opposed|against)(?:\\s+votes?)?',
  ],
  [
    'absent',
    '(?:(?:council\\s*members?|commissioners?|supervisors?|members?|representatives?)\\s+)?(?:absent(?:\\s*/\\s*excused)?|excused|away|not\\s+present|out\\s+of\\s+(?:the\\s+)?(?:room|seat))',
  ],
  [
    'abstain',
    '(?:(?:council\\s*members?|commissioners?|supervisors?|members?|representatives?)\\s+)?(?:abstain(?:ed|ing|s)?|abstentions?|present|pass(?:ed|es)?|not\\s+voting)',
  ],
  ['recused', '(?:recus(?:ed|als?|e|ing)|conflicts?|disqualified)'],
];

const LABEL_RE = new RegExp(
  `(?<![A-Za-z\\-])(?<label>${CATEGORY_PATTERNS.map(([k, p]) => `(?<${k}>${p})`).join('|')})(?![A-Za-z])\\s*(?:\\((?<n1>\\d{1,2})\\)\\s*[:\\-–—]*|[:\\,\\-–—]+\\s*(?:\\(?(?<n2>\\d{1,2})\\)?(?![\\d/:])\\s*[:\\-–—]*)?|(?<n3>\\d{1,2})\\s*(?=[\\-–—:(]|\\s[A-Z]))\\s*`,
  'gi',
);

const TITLE_BODY =
  '(?:(?:deputy|vice|first|assistant|acting)[\\s\\-]+)?(?:council\\s*(?:member|man|woman|person)s?(?:\\s+member)?|city\\s+council\\s+member|council\\s+(?:vice[\\s\\-]*)?(?:president|chair)|speaker|minority\\s+leader|majority\\s+leader|board\\s+members?|members?|commissioners?|supervisors?|representatives?|mayor(?:\\s+pro[\\s\\-]*tem(?:pore)?)?|vice[\\s\\-]*mayor|vice[\\s\\-]*chair(?:man|woman|person)?|chair(?:man|woman|person)?(?:\\s+pro[\\s\\-]*tem(?:pore)?)?|president(?:\\s+pro\\s*tem(?:pore)?)?|vice[\\s\\-]*president|trustees?|directors?|legislators?|alder(?:man|woman|person|men|s)?(?:[\\s\\-]+at[\\s\\-]+lar\\s?ge)?|ald\\.?|cm\\.?|c/?m\\.?|rep\\.?|mrs?\\.?|ms\\.?|dr\\.?|col\\.?|hon\\.?|judge|county\\s+judge|delegates?|senator|secretary|clerk|treasurer)';

const LEADING_TITLE_RE = new RegExp(`^(?:${TITLE_BODY}(?![a-z])[\\s.\\-]*)+`, 'i');

const INLINE_TITLE_SPLIT_RE = new RegExp(
  `(?<=[a-zA-Z.])(?<!City)(?<!Vice)(?<!Pro)(?<!Deputy)(?<!Madam)(?<!Council)(?<!council)(?<!Board)(?<!COUNCIL)(?<!VICE)(?<!CITY)(?<!\\band)(?<!\\bAnd)\\s*\\b(?<!-)(${TITLE_BODY})(?=[\\s.]+[A-Z])`,
  'gi',
);

const STOP_RE =
  /\b(motion|moved|second|seconded|item|resolution|ordinance|agenda|page|the|this|that|carried|passed|approved|adopted|vote|voting|meeting|minutes|city|county|public|hearing|action|enactment|recommend\w*|staff|file|section|chapter|approve|adopt|report|consent|result|roll|call|district|with|was|from|unanimous\w*|said|called|time|board|council|department|sponsors?|attachments?|none|n\/a|nil|aye|nay|date|amend\w*|enacted|finally)\b/i;

const NAME_PART =
  '(?:["“][A-Z][a-z]+["”]|[A-Z][A-Za-z\'’`À-ÿ]*\\.?|[A-Z]\\.|(?:de|la|del|van|von|der|di|da|le|los|st\\.?)(?=\\s[A-Z]))';

const NAME_RE = new RegExp(
  `^${NAME_PART}(?:[\\s\\-–.]+${NAME_PART}){0,4}(?:,?\\s*(?:jr|sr|ii|iii|iv)\\.?)?(?:\\s*\\([^)]{1,25}\\))?$`,
);

const LEADING_PROSE_NAME_RE = new RegExp(`^(?:and\\s+)?((?:${NAME_PART}[ \\-]*){1,6})[\\n\\t]`);

const LISTED_OPTION =
  '(?:ayes?|yea|yes|nay|no|absent|excused|abstain(?:ed|s)?|recused?|present|not present|away)';

const LISTED_LINE_RE = new RegExp(
  `(?:^|(?<=[\\n;,.]))\\s*(?:and\\s+)?((?:${TITLE_BODY}[\\s.\\-]+)*${NAME_PART}(?:[ \\-–.]+${NAME_PART}){0,4})\\s*(?:[:–—,\\t\\-]|\\.{2,})\\s*(${LISTED_OPTION})\\b(?=\\s*(?:[;,.\\n\\t]|$))`,
  'gim',
);

const TITLE_TRIGGER_RE = /\bald/i;
const TITLE_INLINE_CHECK_RE =
  /[a-z]\s+(?:Council|Commissioner|Supervisor|Representative|Mayor|Mr|Ms|Trustee|Vice|Dr)/;

function cleanSpace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function stripEdgePunct(value: string): string {
  return value.replace(/^[\s.:,\-–—*|[\]"]+|[\s.:,\-–—*|[\]"]+$/gu, '');
}

/** Strips honorifics, legislative titles, and ward/district prefixes from a voter name. */
export function stripRollCallTitle(raw: string): string {
  let value = cleanSpace(raw)
    .replace(
      /\b(?:at[\s-]large\s+|(?:district|ward|precinct|place|seat|dist\.?)\s+(?:no\.?\s*)?\d+[\s,:-]+)(?=[A-Z])/gi,
      '',
    )
    .replace(/^and\s+|\s+and$/i, '');
  let prev: string | null = null;
  while (prev !== value) {
    prev = value;
    value = value.replace(LEADING_TITLE_RE, '').replace(/^[\s.:-]+|[\s.:-]+$/g, '');
  }
  return value;
}

/** Extracts individual voter names from one roll-call bucket segment. */
export function parseSegmentNames(segment: string, limit: number | null = null): string[] {
  let s = segment
    .replace(/=== page \d+/g, '\n')
    .replace(/^\s*(?:city|county|town) of [^\n]*page[^\n]*$/gim, '')
    .replace(/\s*\(ret\.?\)/gi, '')
    .replace(
      /\b(?:at[\s-]large\s+|(?:district|ward|precinct|place|seat|dist\.?)\s+(?:no\.?\s*)?\d+[\s,:-]+)(?=[A-Z])/gi,
      '',
    )
    .replace(/\s*,?\s*\b(jr|sr|ii|iii|iv)\b\.?/gi, (_, suf: string) => ` ${suf}`);

  if (TITLE_TRIGGER_RE.test(s) || TITLE_INLINE_CHECK_RE.test(s)) {
    s = s.replace(INLINE_TITLE_SPLIT_RE, (_, title: string) => `, ${title}`);
  }

  const out: string[] = [];
  let ended = false;
  const pieces = s.split(/\s*[,;&/•●]\s*(?:and\s+)?|\s+and\s+|\n\s*\n|\t+(?=[A-Z])/);

  for (const raw of pieces) {
    let r = stripEdgePunct(cleanSpace(raw));
    if (r === '') continue;

    // Close the list at the first sentence end, preserving initials and abbreviated titles.
    const sentenceEnd =
      /(?<=[A-Za-z'’)]{3})(?<!Ald)(?<!Mrs)(?<!Col)(?<!Rev)(?<!Hon)(?<!Sup)(?<!Com)(?<!Rep)(?<!Jr)(?<!Sr)\.\s+(?=[A-Z0-9])|(?<=[A-Za-z]{2})\.\s*$|(?<=[A-Za-z]{2})\.\s*\n/.exec(
        raw,
      );
    if (sentenceEnd !== null) {
      r = stripEdgePunct(cleanSpace(raw.slice(0, sentenceEnd.index)));
      ended = true;
    }

    r = r.replace(/\s*\(\d{1,2}\)$/, '');
    if (looksPersonal(r)) {
      if (ended) break;
      continue;
    }

    const beforeTitle = r;
    r = stripRollCallTitle(r);

    if (/^(?:none|n\/a|nil|0|-)$/i.test(r) || r === '') {
      if (ended || /^(?:none|0|nil|n\/a)$/i.test(beforeTitle)) break;
      const trimmedRaw = stripEdgePunct(raw.trim());
      if (/^(?:and\s+)?(?:council\s+)?(?:president|mayor|chair\w*|speaker)$/i.test(trimmedRaw)) {
        const lastWord =
          trimmedRaw
            .replace(/^and\s+/i, '')
            .split(/\s+/)
            .at(-1) ?? '';
        if (lastWord !== '') {
          out.push(`@${lastWord.charAt(0).toUpperCase()}${lastWord.slice(1).toLowerCase()}`);
        }
      }
      continue;
    }

    if (/^\d+$/.test(r)) break;

    if (STOP_RE.test(r) || !NAME_RE.test(r)) {
      const strippedRaw = raw
        .trim()
        .replace(/^and\s+/i, '')
        .replace(LEADING_TITLE_RE, '');
      const lead = LEADING_PROSE_NAME_RE.exec(strippedRaw);
      if (lead !== null && (limit === null || out.length < limit)) {
        const candidate = stripRollCallTitle(lead[1] ?? '').replace(/^[\s.]+|[\s.]+$/g, '');
        if (
          candidate !== '' &&
          !STOP_RE.test(candidate) &&
          !looksPersonal(candidate) &&
          NAME_RE.test(candidate)
        ) {
          out.push(candidate);
        }
      }
      break;
    }

    out.push(r);
    if (limit !== null && out.length >= limit) break;
    if (ended) break;
  }

  return out;
}

function distinctMemberCount(roll: PrintedRollCall): number {
  const seen = new Set<string>();
  for (const bucket of ROLL_CALL_BUCKETS) {
    for (const name of roll[bucket]) {
      seen.add(name.toLowerCase());
    }
  }
  return seen.size;
}

function normalizeSymbolFont(text: string): string {
  return text.replace(/[\uf020-\uf0ff]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xf000));
}

function parseLabeledRollCalls(rawText: string): PrintedRollCall[] {
  const t = normalizeSymbolFont(rawText);
  const matches = [...t.matchAll(LABEL_RE)];
  const rolls: {
    pos: number;
    stated: Partial<Record<RollCallBucket, number>>;
    yes: string[];
    no: string[];
    absent: string[];
    abstain: string[];
    recused: string[];
  }[] = [];

  let cur: (typeof rolls)[number] | null = null;
  let last = 0;

  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    if (m === undefined || m.groups === undefined) continue;
    const bucket = CATEGORY_PATTERNS.find(([k]) => m.groups?.[k] !== undefined)?.[0];
    if (bucket === undefined) continue;

    const start = m.index;
    const end = start + m[0].length;
    const nextStart = matches[i + 1]?.index ?? t.length;

    // Guard against "Enactment No: ..." or "Ordinance No. ..." false positives.
    if (
      bucket === 'no' &&
      (m.groups['label'] ?? '').toLowerCase() === 'no' &&
      !/(?:^|[\n\t;.,:)\]]|\d)\s*$/.test(t.slice(Math.max(0, start - 3), start))
    ) {
      continue;
    }

    let count: number | null = null;
    for (const g of ['n1', 'n2', 'n3'] as const) {
      const val = m.groups[g];
      if (val !== undefined) {
        count = Number.parseInt(val, 10);
        break;
      }
    }

    let seg = t.slice(end, Math.min(nextStart, end + 900));
    if (seg.startsWith('(') && seg.includes(')')) {
      seg = seg.slice(1, seg.indexOf(')'));
    }

    if (count === null) {
      const totalMatch = /[-–—,;]?\s*total\s*[-–—:]?\s*(\d{1,2})/i.exec(seg);
      if (totalMatch !== null) {
        count = Number.parseInt(totalMatch[1] ?? '0', 10);
        seg = seg.slice(0, totalMatch.index);
      }
    }
    if (count === null) {
      const aboveMatch = /\n\s*(\d{1,2})\s*[-–—]\s*\n?\s*$/.exec(
        t.slice(Math.max(0, start - 12), start),
      );
      if (aboveMatch !== null) {
        count = Number.parseInt(aboveMatch[1] ?? '0', 10);
      }
    }
    if (count === null) {
      const tabMatch = /\t(\d{1,2})\s*[-–—]\s*\n/.exec(seg.slice(0, 400));
      if (tabMatch !== null) {
        count = Number.parseInt(tabMatch[1] ?? '0', 10);
        seg = `${seg.slice(0, tabMatch.index)} ${seg.slice(tabMatch.index + tabMatch[0].length)}`;
      }
    }
    if (count === null) {
      const ownLineMatch = /\n\s*(\d{1,2})\s*[-–—]\s*\n/.exec(seg.slice(0, 400));
      if (ownLineMatch !== null) {
        count = Number.parseInt(ownLineMatch[1] ?? '0', 10);
        const head = seg.slice(0, ownLineMatch.index).trimEnd();
        const sep = head.endsWith(',') ? ' ' : ', ';
        seg = `${head}${sep}${seg.slice(ownLineMatch.index + ownLineMatch[0].length)}`;
      }
    }

    let parsedNames = count === 0 ? [] : parseSegmentNames(seg, count);
    if (count === null) {
      const afterCount = /\(\s*(\d{1,2})\s*\)/.exec(seg.slice(0, 700));
      if (afterCount !== null) {
        const statedNum = Number.parseInt(afterCount[1] ?? '0', 10);
        const before = seg.slice(0, afterCount.index);
        const candidateNames = parseSegmentNames(before);
        const separators = (before.match(/[,;]| and /g) ?? []).length;
        if (
          candidateNames.length === statedNum ||
          (candidateNames.length > 0 && separators <= statedNum)
        ) {
          parsedNames = candidateNames;
          count = statedNum;
        }
      }
    }

    if (bucket === 'yes') {
      if (parsedNames.length === 0 && count === null) {
        cur = null;
        continue;
      }
      cur = { pos: start, stated: {}, yes: [], no: [], absent: [], abstain: [], recused: [] };
      rolls.push(cur);
    } else if (cur === null || start - last > 700) {
      continue;
    }

    if (cur[bucket].length === 0) {
      appendAll(cur[bucket], parsedNames);
    } else {
      for (const name of parsedNames) {
        if (!cur[bucket].includes(name)) cur[bucket].push(name);
      }
    }
    if (count !== null) {
      cur.stated[bucket] = (cur.stated[bucket] ?? 0) + count;
    }
    last = end + (seg.length < 900 ? seg.length : 200);
  }

  return rolls.filter((r) => (r.yes.length > 0 || r.no.length > 0) && distinctMemberCount(r) >= 2);
}

/** Parses roll calls printed one member per line (`Name: Aye`). */
export function parseListedRollCalls(rawText: string): PrintedRollCall[] {
  const t = normalizeSymbolFont(rawText);
  const matches = [...t.matchAll(LISTED_LINE_RE)].filter((m) => {
    const cleaned = stripRollCallTitle(m[1] ?? '');
    return (
      cleaned !== '' && NAME_RE.test(cleaned) && !STOP_RE.test(cleaned) && !looksPersonal(cleaned)
    );
  });

  const rolls: PrintedRollCall[] = [];
  let cur: RegExpMatchArray[] = [];
  let seen = new Set<string>();

  const flush = (): void => {
    if (cur.length < 3) return;
    const yes: string[] = [];
    const no: string[] = [];
    const absent: string[] = [];
    const abstain: string[] = [];
    const recused: string[] = [];
    for (const m of cur) {
      const val = (m[2] ?? '').toLowerCase();
      const name = stripRollCallTitle(m[1] ?? '');
      if (val.startsWith('y') || val.startsWith('aye')) yes.push(name);
      else if (val === 'no' || val === 'nay') no.push(name);
      else if (val.startsWith('rec')) recused.push(name);
      else if (val.startsWith('abst') || val === 'present') abstain.push(name);
      else absent.push(name);
    }
    const roll: PrintedRollCall = {
      pos: cur[0]?.index ?? 0,
      stated: {},
      yes,
      no,
      absent,
      abstain,
      recused,
    };
    if ((roll.yes.length > 0 || roll.no.length > 0) && distinctMemberCount(roll) >= 2) {
      rolls.push(roll);
    }
  };

  for (const m of matches) {
    const key = stripRollCallTitle(m[1] ?? '').toLowerCase();
    const prev = cur.at(-1);
    const prevEnd = prev === undefined ? 0 : (prev.index ?? 0) + prev[0].length;
    if (cur.length > 0 && (m.index - prevEnd > 160 || seen.has(key))) {
      flush();
      cur = [];
      seen = new Set();
    }
    cur.push(m);
    seen.add(key);
  }
  flush();
  return rolls;
}

/**
 * Extracts all printed roll calls from plain minutes text, choosing between labeled-bucket format
 * and line-by-line `Name: Aye` format. Roll calls with fewer than two distinct members are dropped.
 */
export function parseRollCallsFromText(text: string): PrintedRollCall[] {
  const labeled = parseLabeledRollCalls(text);
  const listed = parseListedRollCalls(text);
  return listed.length > labeled.length ? listed : labeled;
}

/**
 * Verifies every clerk-stated tally count equals the number of parsed member names.
 * Returns `null` when the minutes printed no counts for the roll call.
 */
export function tallyCountAgrees(roll: PrintedRollCall): boolean | null {
  const entries = Object.entries(roll.stated) as [RollCallBucket, number | undefined][];
  const present = entries.filter(([, value]) => value !== undefined);
  if (present.length === 0) return null;
  return present.every(([bucket, value]) => roll[bucket].length === value);
}

/** Normalized surname key for roster closure. */
export function surnameKey(name: string): string {
  const cleaned = name
    .replace(/[^A-Za-zÀ-ÿ' -]/g, ' ')
    .replace(/\b(?:jr|sr|ii|iii|iv)\b/gi, '')
    .trim();
  const parts = cleaned.split(/\s+/).filter((p) => p !== '');
  return (parts.at(-1) ?? '').toLowerCase();
}

/**
 * Closes names across a meeting's roll calls to members seen repeatedly in that meeting.
 * Drops single-occurrence non-roster noise and resolves unique prefix or surname variants.
 */
export function closeRollCalls(rolls: readonly PrintedRollCall[]): {
  readonly roster: readonly string[];
  readonly rolls: readonly PrintedRollCall[];
  readonly dropped: readonly string[];
} {
  const counts = new Map<string, number>();
  for (const roll of rolls) {
    for (const bucket of ROLL_CALL_BUCKETS) {
      for (const name of roll[bucket]) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
  }
  const threshold = rolls.length >= 4 ? Math.max(2, rolls.length * 0.15) : 1;
  const frequent = [...counts.entries()]
    .filter(([, count]) => count >= threshold)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([name]) => name);

  const roster = frequent.filter(
    (name) =>
      !frequent.some(
        (other) =>
          other !== name &&
          name.startsWith(`${other} `) &&
          (counts.get(other) ?? 0) > (counts.get(name) ?? 0),
      ),
  );
  const rosterSet = new Set(roster);
  const dropped: string[] = [];

  const closed: PrintedRollCall[] = [];
  for (const roll of rolls) {
    const nextBuckets: Record<RollCallBucket, string[]> = {
      yes: [],
      no: [],
      absent: [],
      abstain: [],
      recused: [],
    };
    for (const bucket of ROLL_CALL_BUCKETS) {
      for (const rawName of roll[bucket]) {
        let name = rawName;
        if (!rosterSet.has(name)) {
          const prefixHits = roster.filter(
            (candidate) => name.startsWith(`${candidate} `) || name.startsWith(`${candidate}\n`),
          );
          const hits =
            prefixHits.length > 0
              ? prefixHits
              : roster.filter((candidate) => surnameKey(candidate) === surnameKey(name));
          if (hits.length !== 1) {
            dropped.push(name);
            continue;
          }
          name = hits[0] ?? name;
        }
        nextBuckets[bucket].push(name);
      }
    }
    const nextRoll: PrintedRollCall = {
      pos: roll.pos,
      stated: roll.stated,
      ...nextBuckets,
    };
    if (distinctMemberCount(nextRoll) >= 2) {
      closed.push(nextRoll);
    }
  }

  return { roster, rolls: closed, dropped };
}
