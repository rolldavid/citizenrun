// Deterministic page-reader gate for governing-body officials pages.
// Joins block-level line reading (one token per line, names under a heading of this body,
// matched against the modeled seat count) with an optional second reader verdict map.
// Verdicts:
// - seat: the names may fill the modeled office(s)
// - part: these names may fill; remaining seats stay open
// - ask: one focused question for a model (who, size, or site)
// - next: nothing usable on this page; inspect another page of the site
// - wait: printed list is expired; wait until the new term starts

export type Unit = {
  readonly name: string;
  readonly state: string;
  readonly kind: 'city' | 'township' | 'county' | 'school_district' | 'special_district';
  /** Another unit of the same state carries the same core name (e.g. Village of X, Town of X). */
  readonly namesake?: boolean;
  /** Another district of the state differs only by its number (e.g. Metropolitan District 1, 2, 3). */
  readonly siblings?: boolean;
};

/**
 * Modeled governing-body metadata.
 * `seats`: sum over the board's offices, or null when the model does not know the board size.
 * `mayor`: true when the lead executive (mayor, village president, or NY town supervisor) has an office of its own.
 * `calendarTermEnds`: optional statutory handover date(s) (`YYYY-MM-DD` or `YYYY-MM`) from the office calendar
 * used to determine when a bare printed year (such as `"2027"`) has expired.
 */
export type Board = {
  readonly seats: number | null;
  readonly mayor: boolean;
  readonly officersOnBoard?: boolean;
  readonly calendarTermEnds?: string | readonly string[] | null;
};

export type Page = { readonly url: string; readonly html: string };

/** What a second reader says of a person on the same pages: null `why` when kept, else its rejection reason. */
export type Second = ReadonlyMap<string, { readonly why: string | null; readonly role: string }>;

export type Row = {
  name: string;
  title: string;
  end: string;
  line: number;
  vacant: boolean;
  group: 'member' | 'mayor' | 'officer' | 'staff' | 'guest';
  why?: string;
};

export type Verdict = {
  verdict: 'seat' | 'part' | 'ask' | 'next' | 'wait';
  reason: string;
  url: string;
  rows: Row[];
  dropped: Row[];
  seats: number | null;
  question?: string;
};

// ---------------------------------------------------------------------------------------------
// 1. Lines. One block element is one line, one plain table row is one line. Image alt text
//    is never read. Navigation menus and footers are marked and yield no names.

export type Line = { readonly t: string; readonly h: number; readonly nav: boolean };

const BLOCK = new Set(
  'p div li ul ol h1 h2 h3 h4 h5 h6 section article main aside header footer nav dl dt dd table tbody thead tfoot caption form fieldset figure figcaption blockquote address pre hr option select details summary button iframe center br'.split(
    ' ',
  ),
);
const SKIP = new Set('script style noscript svg template textarea head select title'.split(' '));
const NAV = new Set(['nav', 'footer']);
const ENT: Readonly<Record<string, string>> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: "'",
  lsquo: "'",
  ldquo: '"',
  rdquo: '"',
  ndash: '\u2013',
  mdash: '\u2014',
  eacute: '\u00e9',
  ntilde: '\u00f1',
  oacute: '\u00f3',
  iacute: '\u00ed',
  aacute: '\u00e1',
  uuml: '\u00fc',
  ouml: '\u00f6',
  bull: '\u2022',
  middot: '\u00b7',
  hellip: '...',
  shy: '',
  zwnj: '',
  zwj: '',
};

export function text(s: string): string {
  return s
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e.startsWith('#')) {
        const n = /^#x/i.test(e) ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
        return n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : ' ';
      }
      return ENT[e] ?? ENT[e.toLowerCase()] ?? m;
    })
    .replace(/[\u200b-\u200d\ufeff\u2060\u00ad]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\s\u00a0]+/g, ' ');
}

export function lines(html: string): Line[] {
  const s = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const out: Line[] = [];
  let buf = '';
  let h = 0;
  let nav = 0;
  let skip: string | null = null;
  const rows: { cells: string[]; cell: string | null }[] = [];

  const put = (t: string): void => {
    const r = rows[rows.length - 1];
    if (r !== undefined && r.cell !== null) r.cell += t;
    else buf += t;
  };

  const flush = (): void => {
    for (const x of buf.split('\n')) {
      const t = x.replace(/\s+/g, ' ').trim();
      if (t !== '' && !/^[|\s]*$/.test(t)) out.push({ t, h, nav: nav > 0 });
    }
    buf = '';
  };

  const brk = (): void => {
    const r = rows[rows.length - 1];
    if (r !== undefined && r.cell !== null) r.cell += '\n';
    else flush();
  };

  let at = 0;
  const rx = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(s)) !== null) {
    if (skip === null) put(text(s.slice(at, m.index)));
    at = rx.lastIndex;
    const end = m[1] === '/';
    const tag = (m[2] ?? '').toLowerCase();
    const attrs = m[3] ?? '';
    if (skip !== null) {
      if (end && tag === skip) skip = null;
      continue;
    }
    if (SKIP.has(tag)) {
      if (!end && !/\/\s*$/.test(attrs)) skip = tag;
      continue;
    }
    if (NAV.has(tag)) {
      brk();
      nav = Math.max(0, nav + (end ? -1 : 1));
      continue;
    }
    if (/^h[1-6]$/.test(tag)) {
      brk();
      if (!rows.some((r) => r.cell !== null)) h = end ? 0 : Number(tag[1]);
      continue;
    }
    if (tag === 'tr') {
      if (!end) {
        if (rows.length === 0) flush();
        rows.push({ cells: [], cell: null });
      } else {
        const r = rows.pop();
        if (r !== undefined) {
          if (r.cell !== null) r.cells.push(r.cell);
          const c = r.cells.map((x) =>
            x
              .split('\n')
              .map((y) => y.trim())
              .filter(Boolean)
              .join('\n'),
          );
          put(`\n${c.some((x) => x.includes('\n')) ? c.join('\n') : c.join(' | ')}\n`);
          if (rows.length === 0) flush();
        }
      }
      continue;
    }
    if (tag === 'td' || tag === 'th') {
      const r = rows[rows.length - 1];
      if (r !== undefined) {
        if (r.cell !== null) r.cells.push(r.cell);
        r.cell = end ? null : '';
      }
      continue;
    }
    if (BLOCK.has(tag)) brk();
  }
  if (skip === null) put(text(s.slice(at)));
  while (rows.length > 0) {
    const r = rows.pop();
    if (r !== undefined) put(`\n${[...r.cells, r.cell ?? ''].join('\n')}\n`);
  }
  flush();
  // An unclosed menu tag must not hide the whole page.
  return out.filter((l) => l.nav).length > out.length * 0.8
    ? out.map((l) => ({ ...l, nav: false }))
    : out;
}

// ---------------------------------------------------------------------------------------------
// 2. Words and tokens

const CAP = "(?:[A-Z][A-Za-z\\u00c0-\\u017f'-]*\\.?|[A-Z]\\.[A-Z]\\.|de|la|van|von|der|del|St\\.)";
const NICK = '(?: ?["(\'][A-Za-z .-]{1,16}[")\'])?';
const PRE = '(?:(?:Dr|Mrs|Mr|Ms|Rev|Hon|Honorable|The Honorable)\\.? )?';
export const NAME = `${PRE}[A-Z][A-Za-z\\u00c0-\\u017f.'-]*${NICK}(?: ${CAP}${NICK}){1,4}(?:,? (?:Jr|Sr|II|III|IV)\\b\\.?)?`;
const VAC =
  '(?:VACANT|Vacant|Vacancy|VACANCY|Open Seat|OPEN SEAT|Open Position|vacant)(?: (?:Seat|Position|Seat [0-9]))?';
const MON = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?';
const END = `(?:\\d{1,2}[/-]\\d{1,2}[/-](?:20)?\\d\\d|${MON} \\d{1,2}(?:st|nd|rd|th)?,? 20\\d\\d|${MON},? 20\\d\\d|\\d{1,2}/20\\d\\d|20\\d\\d)`;

const NOTNAME =
  /\b(board|council|district|city|town|village|township|county|school|schools|meeting|meetings|office|offices|department|committee|commission|agenda|minutes|public|contact|email|phone|fax|street|avenue|road|drive|box|hall|monday|tuesday|wednesday|thursday|friday|january|february|march|july|september|october|november|december|government|service|services|member|members|president|director|directors|clerk|treasurer|secretary|mayor|trustee|supervisor|commissioner|chairman|vice|term|website|copyright|all rights|read more|more info|learn|view|click|news|about|home|ordinance|budget|report|reports|information|statement|policy|calendar|election|elections|water|fire|library|park|parks|state|united|center|planning|zoning|staff|general|attorney|links?|resources?|documents?|forms?|permits?|privacy|accessibility|community|regular|special|north|south|east|west|po|llc|inc|lp|llp|street|st|ave|rd|suite|superintendent|principal|teacher|manager|engineer|administrator|assistant|deputy|police|chief|officer|officers|coordinator|skip|content|main|menu|toggle|powered|seat|your|our|meet|the|join|us|and|selectboard|selectman|commissioners|councilmembers|councilman|councilwoman|councilor|alderman|alderwoman|trustees|supervisors|superintendents|education|photo|picture|image|map|more|user|site|search|close|open|download|title|position|mission|vision|history|employment|emergency|college|university|bank|church|association|corporation|republican|democrat|ambulance|sheriff|highway|parking|utility|utilities|sewer|tax|taxes|payment|payments|online|back|top|mailing|address|bid|bids|opportunities|municipal|code|codes|maps|text|contrast|font|grayscale|background|underline|toolbar|readable|tools|request|notice|notices|subscribe|follow|facebook|youtube|instagram|twitter|first name|last name|name|elected|appointed|current|former|new|old|project|projects|events?|jobs?|days?|hours|week|month|year|annual|plan|plans|program|programs|games?|team|sports|elementary|middle|high|academy|creek|lake|river|valley|hills?|springs|building|room|floor|press|release|bill|pay|help|support|sign|log|login|register|submit|send|share|print|next|previous|resize|animal|control|garbage|recycling|cemetery|museum|foundation|society|club|lions|veterans|legion|chair\w*|council\w*|alder\w*|select(?:man|men|woman|person|board)|vice-\w+|interim|acting|incumbent|pro tem\w*|tempore|chamber|commerce|housing|authority|solid|waste|transfer|station|open space|land|soil|conservation|federal|national|american|ward|precinct|at large|vacant|vacancy|resident|residents|citizen|citizens|local|area|official|officials|directory|department|sanitation|electric|power|gas|health|hospital|clinic|medical|senior|youth|student|students|parent|parents|family|christmas|thanksgiving|holiday|labor|memorial|independence|veteran)\b/i;

/** Words of NOTNAME that are also common family names: count only with a title or term beside them. */
const ALSO =
  /^(?:hills?|parks?|lake|church|west|north|east|days?|banks?|rivers?|land|street|hall|law|bill|church|housing|fields?|major|white|gray|waters?)$/i;

function notName(n: string): boolean {
  if (!NOTNAME.test(n)) return false;
  const w = n.replace(/[.,]/g, '').split(' ');
  const first = w[0] ?? '';
  const last = w[w.length - 1] ?? '';
  return !(
    w.length > 1 &&
    !NOTNAME.test(first) &&
    ALSO.test(last) &&
    !NOTNAME.test(w.slice(0, -1).join(' '))
  );
}

const HEAD =
  /\b(?:board of (?:\w+ )?(?:directors|trustees?|education|commissioners|supervisors|select\w+|alder\w+|managers)|(?:town|township|village|city|borough|school|select|governing|plantation|community|district|fire|library|municipal|common|water) ?(?:board|council)\b|board (?:members|trustees|directors)|select ?board|council|elected officials|(?:town|township|village|city|borough|local) officials|trustees|commissioners|supervisors|directors|select(?:men|people|persons)|alder(?:men|persons|people)|city commission|school committee|governing body|committee members)\b/i;

const OTHER =
  /\b(planning|zoning|appeals?|adjust\w*|ethics|audit|advisory|foundation|friends of|library|museum|former|past|previous|historic\w*|history|youth|student|agendas?|minutes|meetings? (?:schedule|dates|archive|notice)|board meetings|council meetings|polic(?:y|ies)|candidates?|elections?|archives?|calendar|(?:city|town|village|office|district|school)? ?staff|economic|tourism|cemetery|tree|recreation|parks?|housing|airport|representatives|contact the|ordinances?|president's|retired|honorary|alumni|superintendent|departments?|committees|employees|personnel|volunteers?|memoriam?|memory|remember\w*|chamber|senior|volunteer|state|federal|legislat\w+|congress\w*|county|water|sewer|sanitation|fire|police|hospital|cooperative|association|boards? (?:&|and) commissions?|civil service|review|equalization|pension|utilit(?:y|ies)|court|judicial|law|apply|application|vacanc\w+|vacant|goals?|roles?|responsibilit\w+|duties|how|what|why|when|faq|news|contact|email|mission|report|request|rules|procedures?|train\w+|award\w*|scholar\w*|election)\b/i;

const MEMBER =
  /\b(council|council ?(?:man|woman|member|person|or)s?|councillor|trustee|alder\w+|commissioner|supervisor|director|president|chair(?:man|woman|person)?|member|select ?(?:man|woman|person|board)|regent|burgess|ward|district \w+|seat|position \w|place \w|at[- ]large|zone \w|pro[- ]?tem\w*)\b/i;

const MAYOR =
  /^\W*(?:(?:the )?hon(?:ou?rable|\.)? )?(?:city |town |village |borough )?mayor\b(?!.{0,6}\b(?:pro|protem|vice|deputy))/i;

const OFFICER =
  /\b(clerk|secretary|treasurer|fiscal officer|recorder|assessor|collector|auditor|moderator|constable|marshal|judge|justice|registrar|comptroller|controller|sheriff)\b/i;

const STAFF =
  /\b(attorney|solicitor|counsel|manager|administrator|administrative|superintendent|chief|officer(?! of the board)|inspector|engineer|principal|teacher|coordinator|assistant|specialist|librarian|foreman|recording|executive|general manager|operator|bookkeeper|accountant|custodian|sexton|director of|directors? ?(?:&|and) ?(?:ceo|officers)|ceo|cfo|deputy|(?:board|district|council|school) (?:secretary|clerk|treasurer|liaison)|(?:secretary|clerk|assistant|aide|liaison) (?:to|of) the|non-?voting|not a member|business|human resources|public works|maintenance|building|code|zoning|police|fire chief|security|consultant|advisor|adviser|planner|webmaster|contractor|technician|supervisor of|receptionist|nurse|coach|counselor|payroll|billing|utility|water|sewer|legal)\b/i;

const GUEST =
  /\b(student|youth|ex[- ]?officio|honorary|alternate|emerit\w+|former|past|previous|retired|resigned|deceased|late|memory|memoriam|candidate|elect(?!ed)|liaison|intern|advisory|representative (?:to|from)|photo|photograph\w*|credit|courtesy|state (?:senator|representative)|senator|congress\w*|governor|delegate|assembly\w*)\b/i;

const CONTACT =
  /@|e-?mail|contact|\(?\d{3}\)?[-./) ]+\d{3}|^\d+ |\bbox\b|^(?:phone|fax|cell|office hours|read more|download|photo|image|button|bio|biography|view|more|learn|tel|office|profile|website)\b|\b[A-Z]{2},? \d{5}|^[^\w]*$|^elected\b|^since\b|^(?:first )?appointed\b|^(?:title|position|name|term|seat|role|member|members|address|expires|expiration|term expires|ward|district)s?:?$/i;

const TITLEISH =
  /^(?:(?:the|north|south|east|west|town|township|city|village|borough|board|council|school|acting|interim|first|second|third|1st|2nd|3rd|vice|deputy|asst\.?|assistant|chief|road|mayor|co|president|office title|position|title|ward|district|at[- ]large|commission)\W*)*(?:mayor|council|trustee|alder|commissioner|supervisor|director|president|vice|chair|member|select|secretary|treasurer|clerk|assessor|recorder|marshal|collector|ward|district|seat|position|place|at[- ]large|zone|fiscal|moderator|constable|auditor|pro[- ]?tem|manager|attorney|superintendent|administrator)/i;

const ENDED = new RegExp(
  `(?:term|expir\\w*|exp\\.?|through|thru|until|ends?|to)\\b.*?(${END})(?!.*${END})`,
  'i',
);
const SPAN = new RegExp(
  `^\\W*(?:term:? ?)?(?:${END}\\s?(?:-|\\u2013|\\u2014|to|through)\\s?)?(${END})\\W*$`,
  'i',
);

const BIO_TERM_END = new RegExp(
  `\\b(?:serv(?:e|es|ing)|(?:current\\s+)?term|scheduled)\\b[^.!?;]{0,60}\\b(?:through|thru|until|expir(?:es?|ing|ation)|exp\\.?|ends?|ending)\\b[^.!?;]{0,20}?(${END})`,
  'gi',
);
const PAST_BIO_PREFIX = /\b(?:previously|formerly|earlier|prior|served)\b/i;

/**
 * Returns true when the printed term-end `e` has already expired relative to `today` (`YYYY-MM-DD`).
 * A bare year (e.g. `"2027"`) is expired only after that year (`y < todayYear`), or on/after a
 * matching statutory handover day in that year supplied via `calendarTermEnd`.
 */
export function endsBefore(
  e: string,
  today: string,
  calendarTermEnd?: string | readonly string[] | null,
): boolean {
  let y = Number(/20\d\d/.exec(e)?.[0] ?? 0);
  if (!y) {
    const z = /[/-](\d\d)$/.exec(e);
    y = z !== null ? 2000 + Number(z[1]) : 0;
  }
  if (!y) return false;
  const n = /^(\d{1,2})[/-]/.exec(e);
  const k = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(e.slice(0, 3).toLowerCase());
  const mo = n !== null ? Number(n[1]) : k >= 0 && k % 3 === 0 ? k / 3 + 1 : 0;
  const now = Number(today.slice(0, 4)) * 100 + Number(today.slice(5, 7));
  const day =
    /^(\d{1,2})[/-](\d{1,2})[/-]/.exec(e) ?? /^[A-Za-z]+\.? (\d{1,2})(?:st|nd|rd|th)?,? 20/.exec(e);
  const d = day !== null ? Number(day[2] ?? day[1]) : 0;
  if (mo && d && y * 100 + mo === now) return d < Number(today.slice(8, 10));
  if (mo) return y * 100 + mo < now;
  const todayYear = Number(today.slice(0, 4));
  if (y < todayYear) return true;
  if (y > todayYear) return false;
  if (calendarTermEnd !== undefined && calendarTermEnd !== null) {
    const ends = typeof calendarTermEnd === 'string' ? [calendarTermEnd] : calendarTermEnd;
    const yearPrefix = `${String(y)}-`;
    const matching = [...new Set(ends.filter((date) => date.startsWith(yearPrefix)))];
    const [cal] = matching;
    if (matching.length === 1 && cal !== undefined) {
      if (cal.length >= 10) return today >= cal.slice(0, 10);
      if (cal.length >= 7) return today.slice(0, 7) > cal.slice(0, 7);
    }
  }
  return false;
}

/** Extracts printed term-end dates embedded inside a narrative biography ("life story") line. */
export function bioTermEnds(line: string): readonly string[] {
  const out: string[] = [];
  for (const match of line.matchAll(BIO_TERM_END)) {
    const date = match[1];
    if (date === undefined) continue;
    const prefixStart = Math.max(0, match.index - 24);
    const beforeMatch = line.slice(prefixStart, match.index);
    const clauseIdx = beforeMatch.search(/[^.!?;]*$/);
    const sameClause = clauseIdx >= 0 ? beforeMatch.slice(clauseIdx) : beforeMatch;
    if (PAST_BIO_PREFIX.test(`${sameClause}${match[0]}`)) continue;
    out.push(date);
  }
  return out;
}

const unlabel = (t: string): string =>
  t.replace(/^\W*(?:position|title|role|office|post)s?\s*[:\u2013-]+\s*/i, '');

/** A line that names a body, not the title of one person. */
const BODYLINE =
  /\b(?:council|select ?board|directory|legislature|board|commission|committee|aldermen|trustees|commissioners|supervisors|directors|selectmen|members|officials|officers|department|district|office|committees|boards|map|boundaries)\W*$/i;

const plain = (n: string): string =>
  n
    .replace(new RegExp(`^${PRE}`), '')
    .replace(/["(][^")]*[")]/g, ' ')
    .replace(/,? (?:Jr|Sr|II|III|IV)\b\.?/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Same first initial and same family name identify one person. */
export function person(n: string): string {
  const p = plain(n)
    .toLowerCase()
    .replace(/[^a-z\u00c0-\u017f' -]/g, '')
    .split(' ')
    .filter(Boolean);
  return `${p[0]?.[0] ?? ''} ${p[p.length - 1] ?? ''}`;
}

/** The printed end of a term. A sentence about when someone was elected is not a term end. */
function endOf(x: string): string | undefined {
  if (x.length > 90) return undefined;
  const two = new RegExp(`${END}\\s?(?:-|\\u2013|\\u2014|to|through)\\s?(${END})`, 'i').exec(x);
  if (two !== null) return two[1];
  if (
    /\b(elected|appointed|since|began|begins?|starts?|started|joined|sworn|served|first|established|founded|updated|posted|meeting|copyright)\b|\u00a9/i.test(
      x,
    ) &&
    !/expir|ends?\b|through|until/i.test(x)
  ) {
    return undefined;
  }
  const up = /\b(?:up for|next) (?:(?:re-?)?elections?\W*)+(?:in )?(20\d\d)/i.exec(x);
  if (up !== null) return up[1];
  const tail = new RegExp(`^[A-Z][^0-9]{4,60}\\s\\(?((?:${MON},? )20\\d\\d)\\)?$`).exec(x);
  if (tail !== null && (MEMBER.test(x) || OFFICER.test(x))) return tail[1];
  return ENDED.exec(x)?.[1] ?? SPAN.exec(x)?.[1];
}

export type Tok = {
  k: 'N' | 'V' | 'T' | 'E' | '.' | 'X';
  name?: string;
  title?: string;
  end?: string;
};

const VAC_EXACT = new RegExp(`^${VAC}$`);
const VAC_START = new RegExp(`^${VAC}`);
const NAME_EXACT = new RegExp(`^${NAME}$`);
const NAME_SEP_TITLE = new RegExp(`^(${NAME}|${VAC})\\s*(?:[-\\u2013\\u2014|:,(/]+)\\s*(.{2,90})$`);
const NAME_SPACE_TITLE = new RegExp(
  `^(${NAME}) ((?:President|Vice|Secretary|Treasurer|Mayor|Member|Director|Trustee|Council|Chair|Alder|Supervisor|Clerk|Commissioner|Ward|District|Seat|Position|Selectman).{0,60})$`,
);
const TITLE_SEP_NAME = new RegExp(
  `^(.{2,60}?)(\\s*[-\\u2013\\u2014|:,]+\\s*|\\s+)(${NAME}|${VAC})(?:\\s*[(,|].{0,60})?$`,
);
const END_MONTH_TAIL = new RegExp(`\\s*\\(?${MON},? 20\\d\\d\\)?$`);

function tokEnd(end: string | undefined): { end?: string } {
  return end !== undefined ? { end } : {};
}

/** Classifies one piece of text: a name, vacancy, title, term end, contact/filler, or other text. */
export function token(x0: string): Tok {
  const x = x0
    .replace(/^[-\u2013\u2022*\u00b7 ]+/, '')
    .replace(/(?<=\w)- (?=[A-Z])/g, ' - ')
    .trim();
  if (x.length > 150) return { k: 'X' };
  const end = endOf(x);
  let y = x;
  if (end !== undefined) {
    y = x
      .replace(END_MONTH_TAIL, '')
      .replace(
        /[,(\u2013\u2014\s-]*(?:(?:current |present )?(?:term|exp(?:ires|iration|\.)?|elected|through|until|\(?20\d\d ?[-\u2013])\b).*$/i,
        '',
      );
  }
  y = y
    .replace(/\S+@\S+/g, '')
    .replace(/\(?\b\d{3}\)?[-./ ]+\d{3}[-. ]\d{4}\b.*$/, '')
    .replace(/\be-?mail\b:?.*$/i, '')
    .replace(/^[\s,|:\u2013*#.-]+|[\s,|:\u2013*#(-]+$/g, '');
  y = y.replace(
    /\s*\(((?:(?:council|board|city council) )?(?:president|vice[- ]?president|chair\w*|vice[- ]?chair\w*|mayor pro[- ]?tem\w*|vice[- ]?mayor|secretary|treasurer)[^)]*)\)?$/i,
    ', $1',
  );
  if (y === '') return { k: end !== undefined ? 'E' : '.', ...tokEnd(end) };
  if (VAC_EXACT.test(y)) return { k: 'V', name: 'vacant', ...tokEnd(end) };
  if (NAME_EXACT.test(y) && !notName(y)) return { k: 'N', name: y, ...tokEnd(end) };

  let m = NAME_SEP_TITLE.exec(y);
  if (m === null || notName(m[1] ?? '')) m = NAME_SPACE_TITLE.exec(y) ?? m;
  if (m !== null) {
    const left = m[1] ?? '';
    const right = m[2] ?? '';
    if (
      !notName(left) &&
      (TITLEISH.test(right) || STAFF.test(right) || MEMBER.test(right) || OFFICER.test(right))
    ) {
      return VAC_START.test(left)
        ? { k: 'V', name: 'vacant', title: unlabel(right), ...tokEnd(end) }
        : { k: 'N', name: left, title: unlabel(right.replace(/\)$/, '')), ...tokEnd(end) };
    }
  }

  m = TITLE_SEP_NAME.exec(y);
  if (m !== null) {
    const left = m[1] ?? '';
    const sep = m[2] ?? '';
    const right = m[3] ?? '';
    if (
      /[-\u2013\u2014|:]/.test(sep) &&
      (STAFF.test(left) || GUEST.test(left)) &&
      !notName(right)
    ) {
      return { k: 'N', name: right, title: unlabel(left), ...tokEnd(end) };
    }
    if (
      TITLEISH.test(left) &&
      left.length < 50 &&
      !notName(right) &&
      !/(?:board|council|school|district|department)$/i.test(left.trim()) &&
      (/[-\u2013\u2014|:,]/.test(sep) ||
        /^(?:(?:city|town|village|township) )?(?:mayor(?: pro[- ]?tem\w*)?|president|vice[- ]?(?:president|mayor|chair\w*)|secretary|treasurer|chair\w*|trustee|director|council\s?\w*|alder\w*|supervisor|commissioner|clerk|selectman|(?:ward|district|seat|position|place) \w{1,3})$/i.test(
          left.trim(),
        ))
    ) {
      return VAC_START.test(right)
        ? { k: 'V', name: 'vacant', title: left, ...tokEnd(end) }
        : { k: 'N', name: right, title: left, ...tokEnd(end) };
    }
  }

  y = unlabel(y);
  if (/\bsince\b|\b(?:minutes|agendas?|notices?|meetings?|report|application|form)\b/i.test(y)) {
    return { k: 'X' };
  }
  if (
    y.length < 60 &&
    BODYLINE.test(y) &&
    !/^(?:council|board|commission|committee) member$/i.test(y)
  ) {
    return { k: 'X' };
  }
  if (
    (y.length < 60 &&
      (TITLEISH.test(y) || (y.length < 45 && MEMBER.test(y))) &&
      !/\b(was|is|are|has|have|were|will|serves|served|been|shall|may|must|of the year)\b/i.test(
        y,
      )) ||
    (y.length < 70 && (STAFF.test(y) || OFFICER.test(y) || /^(?:council|board) member/i.test(y)))
  ) {
    return { k: 'T', title: y, ...tokEnd(end) };
  }
  if (CONTACT.test(x) || end !== undefined) {
    return { k: end !== undefined ? 'E' : '.', ...tokEnd(end) };
  }
  return { k: 'X' };
}

/** A line is one token, a table row (cells joined into one entry), or a printed list of 3+ names. */
export function entries(t: string): Tok[] {
  if (t.includes(' | ')) {
    const c = t.split(/\s\|\s/).map(token);
    const n = c.filter((x) => x.k === 'N' || x.k === 'V');
    if (n.length > 1 && new Set(n.map((x) => person(x.name ?? ''))).size > 1) return n;
    const [one] = n;
    const title = c
      .filter((x) => x.k === 'T')
      .map((x) => x.title)
      .filter((x): x is string => x !== undefined)
      .join(', ');
    const end = c
      .map((x) => x.end)
      .filter((x): x is string => x !== undefined && x !== '')
      .pop();
    if (one !== undefined) {
      const mergedTitle = [one.title, title].filter((x) => x !== undefined && x !== '').join(', ');
      const mergedEnd = one.end ?? end;
      return [
        {
          k: one.k,
          ...(one.name !== undefined ? { name: one.name } : {}),
          ...(mergedTitle !== '' ? { title: mergedTitle } : {}),
          ...tokEnd(mergedEnd),
        },
      ];
    }
    return [
      title !== ''
        ? { k: 'T', title, ...tokEnd(end) }
        : end !== undefined
          ? { k: 'E', end }
          : { k: '.' },
    ];
  }
  const list = t
    .replace(/^[^:]{3,40}:\s*/, '')
    .split(/\s*[,;]\s*(?:and |& )?|\s+and\s+|\s+&\s+/)
    .map((x) => x.replace(/[.\s]+$/, ''));
  if (list.length >= 3 && list.every((x) => NAME_EXACT.test(x) && !notName(x))) {
    const prefixTitle = /^([^:]{3,40}):/.exec(t)?.[1];
    return list.map((name) => ({
      k: 'N' as const,
      name,
      ...(prefixTitle !== undefined ? { title: prefixTitle } : {}),
    }));
  }
  return [token(t)];
}

// ---------------------------------------------------------------------------------------------
// 3. Blocks: a heading of this body, then rows, until another part of the page begins

function group(title0: string, b: Board, u: Unit): Row['group'] {
  const title = title0.replace(/\b(?:deputy|vice)[ -]mayor\b/gi, 'member');
  if (
    /^\W*(?:board )?(?:assistant|asst\.?)? ?(?:secretary|treasurer)(?:\s*(?:\/|and|&|,)\s*(?:assistant|asst\.?)? ?(?:secretary|treasurer))*\W*$/i.test(
      title,
    ) &&
    u.kind === 'special_district'
  ) {
    return 'officer';
  }
  if (GUEST.test(title)) return 'guest';
  if (
    b.mayor &&
    (MAYOR.test(title) ||
      /^\W*village president\b/i.test(title) ||
      (u.kind === 'township' && u.state === 'NY' && /^\W*(?:town )?supervisor\b/i.test(title)))
  ) {
    return 'mayor';
  }
  if (!b.mayor && MAYOR.test(title)) return 'member';
  const m = MEMBER.test(
    title
      .replace(
        /\b(?:board|council|school|city|town|district|village) (?=secretary|clerk|treasurer|attorney|liaison)/gi,
        '',
      )
      .replace(/director of.*/i, '')
      .replace(/district (?=secretary|clerk|manager|treasurer|superintendent|office)/gi, ''),
  );
  if (
    STAFF.test(title) &&
    !(
      m &&
      !/\b(?:director of|executive director|general manager|deputy|assistant (?:superintendent|director|principal|manager)|superintendent|principal|attorney|solicitor|ceo|police|manager|administrator|engineer|supervisor of)\b/i.test(
        title,
      )
    )
  ) {
    return 'staff';
  }
  if (m) return 'member';
  if (OFFICER.test(title)) return 'officer';
  return title !== '' ? 'staff' : 'member';
}

const OWN: Readonly<Record<Unit['kind'], RegExp>> = {
  city: /\b(council|alder\w+|city commission|commissioners|(?:board of |village |town )trustees|trustees|(?:town|village|city|borough) board|select ?(?:board|men|people)|governing body|(?:elected|city|town|village|borough) officials|mayor (?:and|&|\/))/i,
  township:
    /\b((?:town|township) (?:board|council|committee|commission)|board of (?:supervisors|trustees|select\w+|commissioners)|select ?(?:board|men|people|persons)|supervisors|trustees|council|board members|(?:elected|town|township) officials|governing body)\b/i,
  county:
    /\b(commission\w*|supervisors|council|court|legislat\w+|freeholders|elected officials)\b/i,
  school_district: /\b(board|trustees|school committee|directors|governing body)\b/i,
  special_district:
    /\b(board|directors|trustees|commissioners|supervisors|commission|governing body|council)\b/i,
};

const MEMBERS =
  /\b(?:board|council) members\b|^\W*(?:(?:current|our|the|board|council|elected) )*members\W*$/i;

/** A line that carries a title of the body and a name in a form the reader does not recognize. */
function hidden(t: string, N: Names): boolean {
  if (!MEMBER.test(t) || /[.?!]$|\b(?:the|is|are|will|shall|meets?|of the)\b/i.test(t)) {
    return false;
  }
  const w = t
    .replace(/[^A-Za-z' -]/g, ' ')
    .split(/\s+/)
    .filter(
      (x) => /^[A-Z][a-z']+/.test(x) && !NOTNAME.test(x) && !MEMBER.test(x) && !OFFICER.test(x),
    );
  return w.length >= 2 && w.length <= 4 && proof(w.join(' '), N) === 2;
}

export type Block = { head: string; at: number; rows: Row[]; faults: string[]; ownHead: boolean };

export function blocks(L: readonly Line[], u: Unit, b: Board, N: Names, top: string): Block[] {
  const E: Tok[][] = L.map((l) => (l.nav ? [{ k: '.' as const }] : entries(l.t)));
  const out: Block[] = [];
  const own = u.name.toLowerCase();
  const other = (t: string): boolean => {
    const hits = [...t.matchAll(new RegExp(OTHER.source, 'gi'))].filter(
      (x) => !own.includes(x[0].toLowerCase().trim()),
    );
    return hits.length > 0;
  };
  const titled = (k: number): boolean => {
    const z = L[k + 1];
    const nextEntries = E[k + 1];
    const first = nextEntries?.[0];
    return (
      z !== undefined &&
      !z.nav &&
      nextEntries?.length === 1 &&
      first !== undefined &&
      first.k === 'T' &&
      MEMBER.test(first.title ?? '')
    );
  };
  const okTop = top.length < 100 && HEAD.test(top) && OWN[u.kind].test(top) && !other(top);
  const candidates: readonly Line[] = [{ t: top, h: 1, nav: false }, ...L];

  candidates.forEach((l, h1) => {
    const h = h1 - 1;
    const header =
      h > 0 &&
      l.t.length < 90 &&
      /^(?:(?:(?:first|last) name|name|director|member|trustee|commissioner|title|position|office|term|expir|seat|ward|e-?mail|phone|contact)\w*(?: \w+){0,2}\s*(?:\||$)\s*){2,}$/i.test(
        l.t,
      ) &&
      (okTop ||
        L.slice(Math.max(0, h - 6), h).some(
          (x) =>
            !x.nav && x.t.length < 60 && HEAD.test(x.t) && OWN[u.kind].test(x.t) && !other(x.t),
        ));
    const headEntries = h >= 0 ? (E[h] ?? []) : [];
    if (!header) {
      if (h < 0) {
        if (!okTop) return;
      } else if (
        l.nav ||
        l.t.length > 90 ||
        !(HEAD.test(l.t) || (okTop && MEMBERS.test(l.t))) ||
        !(OWN[u.kind].test(l.t) || (okTop && MEMBERS.test(l.t))) ||
        other(l.t) ||
        headEntries.some((x) => x.k === 'N' || x.k === 'V') ||
        /[.?!]$/.test(l.t) ||
        /^(?!.*(?:&|\band\b|\/)).*\b(?:member|chair(?:man|woman|person)?|president|mayor|trustee|director|commissioner|supervisor|select(?:man|woman)|alder(?:man|woman)|council(?:man|woman|or))\W*$/i.test(
          l.t,
        ) ||
        /^(?:click|read|view|see|email|contact|visit|the .* (?:is|are|has|meets?))\b/i.test(l.t)
      ) {
        return;
      }
    }

    const seq: { t: Tok; i: number }[] = [];
    const maybe: number[] = [];
    let gap = 0;
    let n = 0;
    const faults: string[] = [];

    for (let k = h + 1; k < L.length && k < h + (h < 0 ? 400 : 160); k++) {
      const x = L[k];
      const rawEntries = E[k];
      if (x === undefined || rawEntries === undefined || x.nav) continue;
      const e = rawEntries.map((y): Tok => {
        if (
          y.k === 'N' &&
          y.title === undefined &&
          y.end === undefined &&
          y.name !== undefined &&
          ((proof(y.name, N) === 0 && !titled(k)) || (NOTNAME.test(y.name) && proof(y.name, N) < 2))
        ) {
          if (!NOTNAME.test(y.name)) maybe.push(k);
          return { k: 'X' };
        }
        return y;
      });
      const namesCount = e.filter((y) => y.k === 'N' || y.k === 'V').length;
      const firstTok = e[0];
      if (
        namesCount === 0 &&
        firstTok !== undefined &&
        x.t.length < 70 &&
        (x.h > 0 || /:$/.test(x.t) || x.t.length < 40) &&
        other(x.t) &&
        !/^\(|[.!?]$/.test(x.t) &&
        firstTok.k !== 'T' &&
        firstTok.k !== 'E' &&
        !(firstTok.k === '.' && (x.h === 0 || /^contact(?: us| info\w*)?:?$/i.test(x.t))) &&
        !/@|\d{3}[-.) ]+\d{4}/.test(x.t)
      ) {
        if (h < 0 && n === 0) continue;
        break;
      }
      if (
        namesCount === 0 &&
        firstTok !== undefined &&
        x.h > 0 &&
        n > 0 &&
        (firstTok.k === 'X' || firstTok.k === '.') &&
        !/^\W*$|^(?:title|position|term|seat|ward)\b.{0,12}$/i.test(x.t)
      ) {
        break;
      }
      if (
        firstTok !== undefined &&
        (firstTok.k === 'X' || (firstTok.k === '.' && x.t.length > 90))
      ) {
        gap++;
      }
      if (namesCount > 0) {
        gap = 0;
        n += namesCount;
      }
      if (gap > (n > 0 ? 4 : h < 0 ? 400 : 6)) {
        if (h < 0 && n < 2) {
          seq.length = 0;
          n = 0;
          gap = 0;
          continue;
        }
        break;
      }
      for (const y of e) seq.push({ t: y, i: k });
    }
    if (n < 2) return;

    // Titles stand before the names, after them, or on the same line. One order for the whole block.
    const S = seq.filter((s) => s.t.k !== '.' && s.t.k !== 'X');
    const ks = S.map((s) => (s.t.k === 'N' && s.t.title !== undefined ? 'B' : s.t.k))
      .join('')
      .replace(/^E+/, '');
    const T = seq
      .map((s, i) => [s, seq[i + 1], seq[i - 1]] as const)
      .filter(([s]) => s.t.k === 'T');
    const near = (a?: { t: Tok; i: number }, z?: { t: Tok; i: number }): boolean =>
      a !== undefined &&
      z !== undefined &&
      (a.t.k === 'N' || a.t.k === 'V') &&
      Math.abs(a.i - z.i) <= 1;
    const first =
      T.length >= 2 &&
      T.filter(([s, x]) => near(x, s)).length >= T.length * 0.7 &&
      T.filter(([s, , p]) => near(p, s)).length <= T.length * 0.2;
    const before = /^T/.test(ks) && (first || !/T(?:E)?$/.test(ks));
    const lone = (ks.match(/T/g) ?? []).length;

    const rows: Row[] = [];
    let cur: Row | null = null;
    S.forEach((s, i) => {
      const t = s.t;
      if (t.k === 'N' || t.k === 'V') {
        cur = {
          name: t.name ?? '',
          title: t.title ?? '',
          end: t.end ?? '',
          line: s.i,
          vacant: t.k === 'V',
          group: 'member',
        };
        const prev = S[i - 1];
        if (before && cur.title === '' && prev?.t.k === 'T') {
          cur.title = prev.t.title ?? '';
        }
        rows.push(cur);
      } else if (t.k === 'T' && cur !== null && !before) {
        const titleText = t.title ?? '';
        if (cur.title === '' || STAFF.test(titleText) || GUEST.test(titleText)) {
          cur.title = [cur.title, titleText].filter(Boolean).join(', ');
        }
        if (cur.end === '') cur.end = t.end ?? '';
      } else if (t.k === 'E' && cur !== null && cur.end === '') {
        cur.end = t.end ?? '';
      }
    });

    const bare = ks.replace(/E/g, '').replace(/V/g, 'N').replace(/B/g, 'NT');
    if (lone > 0 && !before && !/^(?:NT+)*N*$/.test(bare)) {
      faults.push('titles stand between names and may belong to either');
    }
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      if (r !== undefined && !r.vacant && NOTNAME.test(r.name) && r.title === '' && r.end === '') {
        rows.splice(i, 1);
      }
    }
    if (
      rows.some((r) =>
        maybe.some((k) => {
          const lk = L[k];
          const lr = L[r.line];
          return (
            lk !== undefined && lr !== undefined && Math.abs(k - r.line) === 1 && lk.h === lr.h
          );
        }),
      )
    ) {
      faults.push('a line beside the names may be a name too');
    }
    const dated = rows.filter((r) => r.end !== '');
    const [onlyDated] = dated;
    if (
      dated.length === 1 &&
      onlyDated !== undefined &&
      rows.length > 2 &&
      !/term|expir|through|until|ends/i.test(
        seq
          .filter((s) => s.i >= onlyDated.line && s.i <= onlyDated.line + 5)
          .map((s) => L[s.i]?.t ?? '')
          .join(' '),
      )
    ) {
      onlyDated.end = '';
    }
    const from = rows[0]?.line ?? 0;
    const to = (rows[rows.length - 1]?.line ?? 0) + 4;
    if (
      L.some((x, i) => {
        const lineEntries = E[i];
        return (
          i >= from - 3 &&
          i <= to &&
          i > h &&
          !x.nav &&
          x.t.length < 70 &&
          lineEntries !== undefined &&
          lineEntries.every((e) => e.k === 'X' || e.k === 'T') &&
          hidden(x.t, N) &&
          !rows.some((r) => {
            const last = plain(r.name).split(' ').pop()?.toLowerCase() ?? '';
            return last !== '' && x.t.toLowerCase().includes(last);
          })
        );
      })
    ) {
      faults.push('a line with a title and a name was not read');
    }
    for (const r of rows) r.group = group(r.title, b, u);
    // A card often prints one name twice; collapse duplicates unless one carries a staff/guest title.
    for (let i = rows.length - 1; i > 0; i--) {
      const z = rows[i];
      if (z === undefined) continue;
      const j = rows.findIndex((q) => !q.vacant && q.name.toLowerCase() === z.name.toLowerCase());
      const a = j >= 0 && j < i ? rows[j] : undefined;
      if (a !== undefined) {
        if (
          (a.group === 'staff' || a.group === 'guest') !==
          (z.group === 'staff' || z.group === 'guest')
        ) {
          faults.push('one name with two kinds of title');
        }
        if (a.title !== z.title) {
          const g = a.title !== '' ? a.group : z.group;
          a.title = '';
          a.end = a.end === z.end ? a.end : '';
          a.group = g;
        }
        rows.splice(i, 1);
      }
    }
    out.push({ head: l.t, at: h, rows, faults, ownHead: true });
  });

  // The page title stands in for a heading only when no printed heading holds names.
  return out.some((bl) => bl.at >= 0 && bl.rows.length >= 2) ? out.filter((bl) => bl.at >= 0) : out;
}

/** The district numbers printed in text: `"No. 3"` is one set, `"Nos. 1 and 2"` or `"1-4"` is one set of several. */
export function numbers(t: string): Set<number>[] {
  return [
    ...t.matchAll(
      /\b(?:districts?|dist\.?|nos?\.?|numbers?)\s*(?:nos?\.?\s*|#\s*)?(\d{1,2}(?:\s*(?:,|and|&|-|\u2013|through|thru|to)+\s*(?:nos?\.?\s*)?\d{1,2}\b)*)\b(?!\s*(?:st|nd|rd|th|am|pm|:|\/))/gi,
    ),
  ].map((m) => {
    const o = new Set<number>();
    const p = m[1] ?? '';
    for (const q of p.matchAll(/(\d+)\s*(?:-|\u2013|through|thru|to)\s*(?:nos?\.?\s*)?(\d+)/gi)) {
      const start = Number(q[1]);
      const stop = Number(q[2]);
      for (let i = start; i <= stop && i < 100; i++) o.add(i);
    }
    for (const q of p.matchAll(/\d+/g)) o.add(Number(q[0]));
    return o;
  });
}

// ---------------------------------------------------------------------------------------------
// 4. The gate

const core = (n: string): string =>
  n
    .toLowerCase()
    .replace(
      /\b(city|town|village|township|borough|county|charter|municipality|plantation|of|the|school|schools|district|dist|sch|public|community|unified|independent|consolidated|cons|central|union|free|elementary|high|unit|no|number|fire|protection|water|sewer|sanitation|metropolitan|metro|and|conservation|soil|library|park|recreation|hospital|cemetery|improvement|special|road|authority|commission|reorganized|exempted|local|area|supply|\d+[a-z]?|[a-z]|co|re|ii|iii|iv|vi*)\b/g,
      ' ',
    )
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Checks that the site or page prints the unit's core name, kind, and no conflicting district number. */
export function rightUnit(
  u: Unit,
  home: string,
  page: string,
  urls: string,
  homeTitle: string,
): string | null {
  if (
    (u.kind === 'city' || u.kind === 'township') &&
    /\b(water\s?works?|water|utilit(?:y|ies)|chamber|library|schools?|church|fire|museum|tourism|visitors?|university|association|cooperative)\b/i.test(
      homeTitle,
    ) &&
    !/\b(city|town|village|borough|township|municipal\w*|government|official)\b/i.test(homeTitle)
  ) {
    return 'the site belongs to another body';
  }
  const c = core(u.name);
  const all = `${home} ${page}`
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ');
  const host = urls.toLowerCase().replace(/[^a-z0-9]/g, '');
  const town = u.kind === 'city' || u.kind === 'township';
  if (
    c.length > 2 &&
    !all.includes(c) &&
    !host.includes(c.replace(/ /g, '')) &&
    (town ||
      !c
        .split(' ')
        .every((w) => ` ${all} `.includes(` ${w} `) || (w.length > 4 && host.includes(w))))
  ) {
    return 'the pages never print the name of the unit';
  }
  if (c.length > 2 && (u.kind === 'city' || u.kind === 'township')) {
    const n = (w: string): number =>
      all.split(`${w} of ${c}`).length - 1 + all.split(`${c} ${w} `).length - 1;
    const kinds = ['city', 'town', 'village', 'borough', 'township', 'county'];
    const mine = /\b(city|town|village|borough|township)\b/i.exec(u.name)?.[1]?.toLowerCase();
    if (mine !== undefined) {
      const topOther = kinds
        .filter(
          (k) =>
            k !== mine &&
            !(mine === 'town' && k === 'township') &&
            !(mine === 'township' && k === 'town'),
        )
        .map((k) => [k, n(k)] as const)
        .sort((a, z) => z[1] - a[1])[0];
      if (
        topOther !== undefined &&
        topOther[1] > n(mine) &&
        (u.namesake === true || (topOther[0] === 'county' && n(mine) === 0))
      ) {
        return `the pages speak of the ${topOther[0]} of the same name`;
      }
    }
  }
  const num = /\b(\d{1,3})\b/.exec(u.name)?.[1];
  if (num !== undefined && c.length > 2 && u.kind !== 'special_district') {
    const hit = [
      ...all.matchAll(
        new RegExp(`${c}[a-z ]{0,40}(?:district|no|number|dist)[a-z ]{0,6}(\\d{1,3})\\b`, 'g'),
      ),
    ].map((m) => (m[1] ?? '').replace(/^0+/, ''));
    if (hit.length > 0 && !hit.includes(num.replace(/^0+/, ''))) {
      return 'the pages name another district number';
    }
  }
  return null;
}

export type Names = { readonly given: ReadonlySet<string>; readonly family: ReadonlySet<string> };

/** 2: first and family name both in the Census lists, 1: one of them, 0: neither. */
export function proof(n: string, N: Names): number {
  const p = plain(n)
    .toLowerCase()
    .replace(/[^a-z\u00c0-\u017f' -]/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(' ')
    .filter(Boolean);
  const first = p.slice(0, -1).some((x) => {
    const stem = x.split('-')[0] ?? '';
    return N.given.has(x.replace(/[^a-z]/g, '')) || N.given.has(stem);
  });
  const last = (p[p.length - 1] ?? '')
    .split('-')
    .some((x) => N.family.has(x.replace(/[^a-z]/g, '')));
  return (first ? 1 : 0) + (last ? 1 : 0);
}

export function gatePage(
  u: Unit,
  b: Board,
  page: Page,
  home: Page,
  all: readonly Page[],
  N: Names,
  today: string,
  second?: Second,
): Verdict {
  const L = lines(page.html);
  const title = text(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(page.html)?.[1] ?? '').trim();
  const h1 = L.filter((l) => l.h === 1)
    .map((l) => l.t)
    .slice(0, 2)
    .join(' ');
  const say = (
    verdict: Verdict['verdict'],
    reason: string,
    rows: Row[] = [],
    dropped: Row[] = [],
    question?: string,
  ): Verdict => ({
    verdict,
    reason,
    url: page.url,
    rows,
    dropped,
    seats: b.seats,
    ...(question !== undefined ? { question } : {}),
  });
  const own = u.name.toLowerCase();
  const off = (t: string): string | null => {
    const m =
      /\b(planning|zoning|appeals|adjustment|library|museum|historical|former|past|previous|in memoriam|minutes|agendas?|candidates?|election|archives?|cemetery|airport|housing authority|foundation|staff directory|job|employment|news)\b/i.exec(
        t,
      );
    const word = m?.[1]?.toLowerCase();
    return word !== undefined && !own.includes(word) ? word : null;
  };
  const cut = title.split(/ [|\u2013\u2022\u00bb:-]+ /).map((x) => x.trim());
  const path = decodeURIComponent(
    (/([^/]+)\/?$/.exec(page.url.replace(/[?#].*$/, ''))?.[1] ?? '').replace(
      /%(?![0-9a-f]{2})/gi,
      ' ',
    ),
  )
    .replace(/\.\w+$/, '')
    .replace(/[-_]+/g, ' ');
  const top =
    [h1, cut[0] ?? '', cut[1] ?? '', path].find((x) => HEAD.test(x) && OWN[u.kind].test(x)) ?? '';
  const B = blocks(L, u, b, N, top);
  if (B.length === 0) {
    return say(
      'next',
      L.length < 15 ? 'page is empty without a browser' : 'no names under a heading of the body',
    );
  }
  const about = off(h1) ?? (h1 !== '' ? null : off(title.split(/ [|\u2013-] /)[0] ?? ''));
  if (about !== null) return say('next', `page is about something else: ${about}`);

  const calendarEnds = b.calendarTermEnds;
  const seen: Verdict[] = [];

  for (const bl of B) {
    const F: string[] = [...bl.faults];
    const keep = bl.rows.filter(
      (r) => r.group === 'member' || r.group === 'mayor' || r.group === 'officer',
    );
    const drop = bl.rows
      .filter((r) => r.group === 'staff' || r.group === 'guest')
      .map((r) => ({ ...r, why: r.group === 'staff' ? 'staff title' : 'guest, past or photo' }));
    const mem = keep.filter((r) => r.group === 'member');
    const off2 = keep.filter((r) => r.group === 'officer');
    const may = keep.filter((r) => r.group === 'mayor');

    // An officer is a member only on a board that fills these posts from itself, and only when the
    // row looks like the others. In special districts, officers carrying printed terms count as
    // directors before seat-count matching, and officers beside a full count indicate a larger board.
    const terms = mem.filter((r) => r.end !== '').length;
    const like = (r: Row): boolean => !(terms >= 2 && terms >= mem.length - 1 && r.end === '');
    const officers = off2.filter(like);
    const sure =
      u.kind === 'special_district' && terms >= 2 ? officers.filter((r) => r.end !== '') : [];
    let fit = false;
    let used = mem;
    if (b.seats !== null) {
      if (sure.length > 0) {
        used = [...mem, ...sure];
        fit = used.length === b.seats;
        if (!fit && mem.length + officers.length === b.seats) {
          used = [...mem, ...officers];
          fit = true;
        }
      } else if (mem.length === b.seats) {
        fit = true;
      } else if (
        officers.length > 0 &&
        mem.length + officers.length === b.seats &&
        (u.kind === 'school_district' ||
          u.kind === 'special_district' ||
          b.officersOnBoard === true)
      ) {
        fit = true;
        used = [...mem, ...officers];
      }
    } else {
      used =
        u.kind === 'school_district' || u.kind === 'special_district' ? [...mem, ...officers] : mem;
    }
    if (
      u.kind === 'special_district' &&
      b.seats !== null &&
      mem.length === b.seats &&
      officers.length > 0
    ) {
      used = [...mem, ...officers];
      fit = false;
      F.push('officers beside a full count: the board may be larger');
    }
    used = [...used].sort((x, y) => x.line - y.line);
    const ppl = [...used, ...may].filter((r) => !r.vacant);
    drop.push(
      ...off2
        .filter((r) => !used.includes(r))
        .map((r) => ({ ...r, why: 'officer, not on the board' })),
    );

    if (may.length > 1) F.push('two mayors');
    const keys = ppl.map((r) => person(r.name));
    if (new Set(keys).size < keys.length) F.push('one person twice');

    const bare = ppl.filter((r) => r.title === '' && r.end === '');
    if (
      bare.reduce((a, r) => a + proof(r.name, N), 0) < bare.length * 1.4 ||
      ppl.filter((r) => proof(r.name, N) === 0).length > ppl.length / 3
    ) {
      F.push('too few names on the Census lists');
    }

    const around = [title, h1, ...L.slice(Math.max(0, bl.at - 3), bl.at + 3).map((l) => l.t)].join(
      ' \n ',
    );
    const ed = [...around.matchAll(/\b(20\d\d)\s?[-\u2013/]\s?((?:20)?\d\d)\b/g)].map(
      (m) => Number((m[2] ?? '').slice(-2)) + 2000,
    );
    if (ed.length > 0 && Math.max(...ed) * 100 + 6 < Number(today.slice(0, 7).replace('-', ''))) {
      F.push('list of an earlier year');
    }

    const over = ppl.filter((r) => r.end !== '' && endsBefore(r.end, today, calendarEnds));
    if (over.length > ppl.length / 2) F.push('most printed terms are over');

    // Narrative biography ("life story") lines inside the block with an expired term stop the board.
    const lastRowLine = bl.rows[bl.rows.length - 1]?.line ?? bl.at;
    const blockLines = L.slice(Math.max(0, bl.at + 1), Math.min(L.length, lastRowLine + 5));
    const hasExpiredBioTerm = blockLines.some(
      (l) =>
        !l.nav &&
        entries(l.t).every((e) => e.end === undefined) &&
        bioTermEnds(l.t).some((date) => endsBefore(date, today, calendarEnds)),
    );
    if (hasExpiredBioTerm) F.push('a term in the block text is over');

    // The same person elsewhere on the site as staff, former, or late.
    const names = new Set(keys);
    let clash = '';
    for (const p of all.slice(0, 12)) {
      for (const l of p === page ? L : lines(p.html)) {
        if (l.nav || l.t.length > 160) continue;
        for (const e of entries(l.t)) {
          if (
            e.k === 'N' &&
            e.name !== undefined &&
            e.title !== undefined &&
            names.has(person(e.name)) &&
            /\b(former|past|retired|memory|deceased|late|attorney|solicitor|city manager|town manager|administrator|superintendent)\b/i.test(
              e.title,
            ) &&
            !MEMBER.test(e.title)
          ) {
            clash = 'a name stands elsewhere on the site as staff or former';
          }
        }
      }
    }
    if (clash !== '') F.push(clash);

    let agree: number | null = null;
    if (second !== undefined) {
      const hard = ppl.filter((r) => {
        const s = second.get(person(r.name));
        return (
          s?.why !== null &&
          s?.why !== undefined &&
          /staff title|former|another government|under heading of another|role names another/.test(
            s.why,
          ) &&
          !MEMBER.test(r.title)
        );
      });
      if (hard.length > 0)
        F.push('the second reader calls a name staff, former or of another body');
      agree = ppl.filter((r) => second.get(person(r.name))?.why === null).length;
      const outMembers = [...second].filter(
        ([k, s]) =>
          s.why === null &&
          !names.has(k) &&
          /\b(council ?(?:member|man|woman|person)|councillor|councilor|alder(?:man|woman|person)|trustee|selectman|selectwoman|board member)\b/i.test(
            s.role,
          ) &&
          !bl.rows.some((r) => person(r.name) === k),
      );
      if (outMembers.length > 0 && u.kind !== 'school_district') {
        F.push('the second reader has a member whom the block does not hold');
      }
    }

    const lab = /\b(?:ward|district|seat|position|place|post|zone) ?#?\w{1,3}\b/i;
    if (!b.mayor && b.seats !== null) {
      const mRows = mem.filter((r) => MAYOR.test(r.title));
      const oRows = mem.filter((r) => !MAYOR.test(r.title));
      if (
        mRows.length > 0 &&
        oRows.length >= 2 &&
        oRows.every((r) => lab.test(r.title)) &&
        !mRows.some((r) => lab.test(r.title))
      ) {
        F.push('the mayor may have an office of his own');
      }
    }

    const wide = B.find(
      (o) =>
        o !== bl &&
        o.at < bl.at &&
        o.at >= 0 &&
        bl.rows.every((r) => o.rows.some((q) => q.line === r.line)) &&
        o.rows.filter((r) => r.group === 'member' && r.line < bl.at).length > 0,
    );
    if (wide !== undefined) F.push('a wider list on the page holds more members');

    const num = Number(/\b(\d{1,3})\b/.exec(u.name)?.[1] ?? 0);
    if (u.kind === 'special_district' && (num > 0 || u.siblings === true)) {
      const inside = L.slice(bl.at + 1, lastRowLine);
      if (
        num > 0 &&
        inside.some((l) => !l.nav && l.t.length < 60 && numbers(l.t).some((x) => !x.has(num)))
      ) {
        F.push('the block runs into the list of another district number');
      }
      const near = numbers(
        [
          title,
          h1,
          bl.head,
          page.url.replace(/[-_/]+/g, ' '),
          ...L.slice(Math.max(0, bl.at - 4), (bl.rows[0]?.line ?? bl.at) + 1).map((l) => l.t),
        ].join(' \n '),
      );
      const any = numbers(
        [
          text(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(home.html)?.[1] ?? ''),
          ...L.filter((l) => l.t.length < 160).map((l) => l.t),
        ].join(' \n '),
      );
      const ok =
        near.length > 0
          ? num > 0 && near.every((x) => x.has(num))
          : num > 0
            ? any.length > 0 && any.every((x) => x.has(num))
            : any.length === 0;
      if (!ok && (near.length > 0 || any.length > 0 || u.siblings === true)) {
        F.push('the site serves several districts, the list does not say which');
      }
    }

    if (
      u.kind === 'township' &&
      /^\W*(?:current )?board members\W*$/i.test(bl.head) &&
      !bl.rows.some((r) => /\b(?:supervisor|trustee|select\w+|town\w*)\b/i.test(r.title))
    ) {
      F.push('board members of which board is not said');
    }

    if (u.kind === 'special_district') {
      const town =
        /\b(?:mayor|alder\w+|council ?(?:member|man|woman|person)|town council|city council|selectm[ae]n)\b/i;
      const place =
        /\b(?:city|town|village|borough|county|township) of\b|\b(?:city|town|village|borough|county|township)\b/i;
      const own2 = own
        .split(/[^a-z]+/)
        .filter((w) =>
          /^(?:sanitation|water|sewer|fire|hospital|health|library|park|parks|recreation|cemetery|conservation|soil|irrigation|drainage|ambulance|utility|utilities|housing|metropolitan|metro|port|airport|transit|road|highway|levee|improvement|improvements|mosquito|college)$/.test(
            w,
          ),
        );
      const by = [
        text(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(home.html)?.[1] ?? ''),
        title,
        h1,
      ].join(' ');
      const close = [
        title,
        h1,
        bl.head,
        page.url,
        home.url,
        ...L.slice(Math.max(0, bl.at - 4), (bl.rows[0]?.line ?? bl.at) + 1).map((l) => l.t),
      ]
        .join(' ')
        .toLowerCase();
      if (!/\bcity|town|village|county\b/.test(own) && bl.rows.some((r) => town.test(r.title))) {
        F.push('the list is the board of a town, not of the district');
      } else if (
        place.test(by) &&
        !place.test(own) &&
        own2.length > 0 &&
        !own2.some((w) => close.includes(w.replace(/s$/, '')))
      ) {
        F.push('the site is of a town or county and the list does not name the district');
      }
    }

    const live = (r: Row): boolean => !(r.end !== '' && endsBefore(r.end, today, calendarEnds));
    const stale = over.length > 0;
    const good = [...used, ...may].filter((r) => live(r) && (!stale || r.end !== ''));
    const held = [...used, ...may]
      .filter((r) => !good.includes(r))
      .map((r) => ({
        ...r,
        why: live(r)
          ? 'no term printed on a list with a term that is over'
          : 'printed term is over',
      }));
    const strong =
      used.length >= 3 &&
      used.every(
        (r) =>
          r.vacant ||
          r.end !== '' ||
          (r.title !== '' &&
            (MEMBER.test(r.title) ||
              MAYOR.test(r.title) ||
              (r.group === 'officer' && mem.length >= 2))),
      );
    const old =
      F.find((f) => /earlier year|terms? (?:in the block text )?(?:is|are) over/.test(f)) ??
      (F.length > 0 || good.some((r) => !r.vacant) ? undefined : 'no name with a running term');

    if (old !== undefined) {
      seen.push(say('wait', old, [], bl.rows));
    } else if (F.length > 0) {
      seen.push(say('ask', F[0] ?? 'unknown fault', [], bl.rows, 'who'));
    } else if (b.seats !== null && fit && used.length >= Math.min(3, b.seats)) {
      seen.push(say('seat', 'names equal our seats', good, [...drop, ...held]));
    } else if (
      b.seats !== null &&
      used.length < b.seats &&
      used.length >= 3 &&
      used.length * 2 > b.seats &&
      strong &&
      agree !== null &&
      agree >= ppl.length
    ) {
      seen.push(
        say(
          'part',
          `${String(used.length)} of ${String(b.seats)} seats, each with a printed title, both readers agree`,
          good,
          [...drop, ...held],
        ),
      );
    } else if (b.seats !== null) {
      seen.push(
        say(
          'ask',
          `${String(used.length)} names for ${String(b.seats)} seats`,
          [],
          bl.rows,
          used.length > b.seats ? 'size' : 'who',
        ),
      );
    } else if (
      used.length >= 3 &&
      agree !== null &&
      ((used.length <= 9 && strong && agree >= ppl.length) ||
        (used.length <= 15 &&
          used.every((r) => r.end !== '') &&
          over.length === 0 &&
          agree >= ppl.length * 0.7))
    ) {
      seen.push(
        say('seat', 'size not known: each name has a printed title and both readers agree', good, [
          ...drop,
          ...held,
        ]),
      );
    } else {
      seen.push(say('ask', 'size not known', [], bl.rows, 'who'));
    }
  }

  const finish = (v: Verdict): Verdict => {
    if (v.verdict === 'ask') return v;
    const homeTitle = text(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(home.html)?.[1] ?? '');
    const w = rightUnit(
      u,
      `${lines(home.html)
        .map((l) => l.t)
        .join(' ')} ${homeTitle}`,
      `${title} ${L.map((l) => l.t).join(' ')}`,
      `${home.url} ${page.url}`,
      homeTitle,
    );
    return w !== null ? { ...v, verdict: 'ask', reason: w, rows: [], question: 'site' } : v;
  };

  const pass = seen.filter((v) => v.verdict === 'seat');
  const pick = (V: Verdict[]): Verdict => {
    const k = (v: Verdict): string =>
      v.rows
        .map((r) => person(r.name))
        .sort()
        .join('|');
    const [firstVerdict] = V;
    if (firstVerdict === undefined) return say('next', 'no names under a heading of the body');
    return new Set(V.map(k)).size > 1
      ? {
          ...firstVerdict,
          verdict: 'ask',
          reason: 'two lists on the page differ',
          rows: [],
          question: 'who',
        }
      : firstVerdict;
  };

  if (pass.length > 0) return finish(pick(pass));
  const part = seen.filter((v) => v.verdict === 'part');
  if (part.length > 0) {
    const bestPart = [...part].sort((x, y) => y.rows.length - x.rows.length)[0];
    if (bestPart !== undefined) return finish(bestPart);
  }
  const wait = seen.find((v) => v.verdict === 'wait');
  if (wait !== undefined) return wait;
  const fallback = [...seen].sort((x, y) => y.dropped.length - x.dropped.length)[0];
  return fallback ?? say('next', 'no names under a heading of the body');
}

/** Evaluates all opened pages of one unit, home page first. Two passing pages must name the same board. */
export function gate(
  u: Unit,
  b: Board,
  pages: readonly Page[],
  N: Names,
  today: string,
  second?: Second,
): Verdict {
  const [home] = pages;
  if (home === undefined) {
    return { verdict: 'next', reason: 'no page', url: '', rows: [], dropped: [], seats: b.seats };
  }
  const V = pages.map((p) => gatePage(u, b, p, home, pages, N, today, second));
  const key = (v: Verdict): string =>
    v.rows
      .map((r) => person(r.name))
      .sort()
      .join('|');
  const s = V.filter((v) => v.verdict === 'seat');
  const [firstSeat] = s;
  if (firstSeat !== undefined) {
    if (new Set(s.map(key)).size === 1) return firstSeat;
    return {
      ...firstSeat,
      verdict: 'ask',
      reason: 'two pages of the site print different boards',
      rows: [],
      question: 'who',
    };
  }
  const rank = { part: 0, wait: 1, ask: 2, next: 3, seat: 0 } as const;
  return (
    [...V].sort(
      (x, y) => rank[x.verdict] - rank[y.verdict] || y.rows.length - x.rows.length,
    )[0] ?? {
      verdict: 'next',
      reason: 'no page',
      url: '',
      rows: [],
      dropped: [],
      seats: b.seats,
    }
  );
}
