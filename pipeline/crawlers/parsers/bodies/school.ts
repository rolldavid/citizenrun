// Complete current lists on a verified school board page. Every name belongs
// to one contiguous district roster, with no borrowing titles or dates.
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { isQuoteGrounded, type TextKeys } from '../../../extract/grounding.ts';
import { holderName } from '../../../sources/state-local-rosters/types.ts';
import type { BodyMember } from './members.ts';
import { termFromText, WRITTEN_DATE, writtenDate } from './terms.ts';

const heading =
  /^(?:(?:current|20\d\d|meet (?:the|your|our)) )?(?:(?:members of the )?(?:school board(?: of (?:education|directors|trustees))?|board of (?:education|school directors|school trustees|school commissioners|school committee|trustees|directors)|governing board|school committee|boe)|board members|school board (?:trustees|directors|roster)|board (?:trustees|directors|roster)|(?:school board|board of (?:education|school directors|school trustees|school commissioners|trustees|directors)|governing board|school committee|boe) (?:members|trustees|directors|roster)|meet (?:the|your|our) board):?$/i;
const status =
  /\b(?:foundation|parent teacher|pta|pto|athletic\w*|booster\w*|alumni|student|(?<!school )committee\w*|subcommittee\w*|campaign|appointed|advisory|histor\w*|minutes|archiv\w*|emeritus|election results?|officers?[- ]elect|elect|former|previous|past|proposed|retiring|nominees?|candidate\w*|resign\w*|retired|vacan\w*|open seat|interim|deceased|unfilled|honorary|student (?:board |school board )?(?:members?|representative)|ex[- ]?officio|non[- ]?voting|division [0-9]|trustee area|electoral area|region \w+|ward \w+|precinct \w+|zone \w+|seat \w+|district [0-9]\s*[:–-])\b/i;
const rejected =
  /\b(?:board|council|commission|directory|government|office|class|meeting\w*|staff|athletic\w*|transportation|services|director|president|secretary|chair\w*|superintendent|leadership|legal|administrat\w*|about|us|student|member\w*|districts?|school\w*|program\w*|education|trustee|contact|academy|parent|high|committee|agenda\w*|public|current|term|years?|position|applications?|communications?|polic\w*|report|profile|finance|facilities|treasurer|counsel|principal|vice|bio|minutes|support|candidates?|employees?|calendar|elected|appointed|representative|resources|executive|library|information|website|welcome|community|links?|department|page|county|area|regional|township|events?|action|notice|clerk|union|center|financial|email|phone|address|read|more|click|here|all|officer\w*|zone|region|seat|division|assistant|interested|learning|governance|acting|newly|open|vacancy|trustees|schoolhouse|roster|vacancies)\b/i;
const role =
  '(?:(?:school board|governing board|school committee|board(?: of (?:education|trustees|directors|school directors|school trustees))?|boe) )?(?:(?:vice[ -])?(?:president|chair(?:man|woman|person)?)(?: pro[- ]?tem(?:pore)?)?|president pro[- ]?tem(?:pore)?|assistant secretary|secretary[- /]treasurer|vice[- ]president[- /]clerk|clerk of the board|member|director|trustee|secretary|treasurer|clerk)|school (?:trustee|director)';
const position = new RegExp('^(?:' + role + ')$', 'i');
const suffix = new RegExp('^(.+?)(?:, |: | [–—|-] | )(' + role + ')$', 'i');
const parenthetical = new RegExp('^(.+?) \\((' + role + ')\\)$', 'i');
const prefix = new RegExp('^(' + role + ')(?:: | [–—|-] | )(.+)$', 'i');
const expiry = new RegExp(
  '^(?:(?:current )?term (?:expires?|expiration(?: date)?|exp\\.?|ends?|ending)|expires):? ' +
    WRITTEN_DATE +
    '$',
  'i',
);
const termRangeLine = new RegExp(
  '^(?:(?:current )?term(?: of office)?):?\\s+' +
    WRITTEN_DATE +
    '\\s*(?:-|–|—|to|through|thru)\\s*' +
    WRITTEN_DATE +
    '$',
  'i',
);
const BOARD_NAME_COL =
  /^(?:(?:school |governing )?board members?|school committee members?|trustees?|directors?)$/i;
const GENERIC_NAME_COL =
  /^(?:(?:school |governing )?board members?|school committee members?|trustees?|directors?|members?|name)$/i;
const ROLE_COL = /^(?:office|position|role|title|officer)$/i;
const TERM_COL =
  /^(?:(?:current )?terms?(?: (?:expires?|ends?|expiration(?: date)?|exp\.?))?|expires?)$/i;
const HONORIFIC = /^(?:Mr|Mrs|Ms|Mx|Dr|Rev|Hon|Prof)\.? /u;
const STAFF_OR_OFFICER = /\b(?:secretary|treasurer|clerk)\b/i;
const EMAIL_ADDR = /^[^@\s<>,;]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const end =
  /^(?:(?:school )?board (?:of education )?(?:meetings?|policies|agendas?|minutes|contact|documents?|resources|committees?|calendar|goals|schedule|information|members? contact|packets|links|news)|contact|meetings?|minutes|agendas?|policies|quick links|related links|find us|stay connected|useful links|district office|administration|back to top|copyright|our mission|regular meetings|the (?:school )?board (?:of education )?meets)\b/i;

type TableLayout =
  'name_term' | 'name_role' | 'role_name' | 'name_role_term' | 'role_name_term' | 'name_term_role';

function tableLayoutOf(label: string): TableLayout | null {
  const cols = label.split(' | ');
  if (cols.length === 2) {
    const [c0 = '', c1 = ''] = cols;
    if (BOARD_NAME_COL.test(c0) && TERM_COL.test(c1)) return 'name_term';
    if (BOARD_NAME_COL.test(c0) && ROLE_COL.test(c1)) return 'name_role';
    if (ROLE_COL.test(c0) && BOARD_NAME_COL.test(c1)) return 'role_name';
    return null;
  }
  if (cols.length === 3) {
    const [c0 = '', c1 = '', c2 = ''] = cols;
    if (GENERIC_NAME_COL.test(c0) && ROLE_COL.test(c1) && TERM_COL.test(c2)) {
      return 'name_role_term';
    }
    if (ROLE_COL.test(c0) && GENERIC_NAME_COL.test(c1) && TERM_COL.test(c2)) {
      return 'role_name_term';
    }
    if (BOARD_NAME_COL.test(c0) && TERM_COL.test(c1) && ROLE_COL.test(c2)) {
      return 'name_term_role';
    }
  }
  return null;
}

function validTerm(
  start: string | null,
  endDate: string | null,
  today: string,
): { start: string | null; end: string } | null {
  if (!endDate) return null;
  const todayYear = Number(today.slice(0, 4));
  if (endDate <= today.slice(0, endDate.length) || Number(endDate.slice(0, 4)) > todayYear + 6) {
    return null;
  }
  if (
    start !== null &&
    (start > today.slice(0, start.length) || Number(start.slice(0, 4)) < todayYear - 12)
  ) {
    return null;
  }
  return { start, end: endDate };
}

function parseTermCell(raw: string, today: string): { start: string | null; end: string } | null {
  const single = writtenDate(raw);
  if (single) return validTerm(null, single, today);
  const parsed = termFromText(raw);
  return parsed ? validTerm(parsed.start, parsed.end, today) : null;
}

function parseTermLine(line: string, today: string): { start: string | null; end: string } | null {
  if (!expiry.test(line) && !termRangeLine.test(line)) return null;
  const parsed = termFromText(line);
  return parsed ? validTerm(parsed.start, parsed.end, today) : null;
}

function named(v: string) {
  if (
    !v ||
    v.length > 90 ||
    status.test(v) ||
    rejected.test(v) ||
    !/^[\p{Lu}][\p{L}. ’'"“”,-]+$/u.test(v)
  )
    return null;
  if (v.includes(',') && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/u.test(v)) return null;
  const h = holderName(v);
  return h?.first && h.last && h.full === v ? h : null;
}

function parse(
  lines: string[],
  anchor: number,
  seats: number,
  today: string,
  keys: TextKeys,
): BodyMember[] {
  const label = lines[anchor] ?? '';
  const explicit = /\b(?:members|roster)\b/i.test(label);
  const tableLayout = tableLayoutOf(label);
  const table = tableLayout !== null;
  const out: BodyMember[] = [];
  const keysSeen = new Set<string>();
  const layouts = new Set<string>();
  const officers = new Set<string>();
  let at = anchor + 1,
    chair = 0,
    vice = 0,
    terms = 0;
  for (let i = 0; i < seats; i++) {
    const start = at;
    let line = lines[at++] ?? '',
      termStart: string | null = null,
      expires: string | null = null,
      who = line,
      title: string | null = null;
    if (line.length > 200) return [];
    if (tableLayout !== null) {
      const cols = line.split(' | ');
      if (tableLayout === 'name_term') {
        if (cols.length !== 2 || !cols[0] || !cols[1]) return [];
        const parsedTerm = parseTermCell(cols[1], today);
        if (!parsedTerm) return [];
        termStart = parsedTerm.start;
        expires = parsedTerm.end;
        line = cols[0];
        who = line;
      } else if (tableLayout === 'name_role') {
        if (cols.length !== 2 || !cols[0] || !cols[1] || !position.test(cols[1])) return [];
        who = cols[0];
        title = cols[1];
      } else if (tableLayout === 'role_name') {
        if (cols.length !== 2 || !cols[0] || !cols[1] || !position.test(cols[0])) return [];
        title = cols[0];
        who = cols[1];
      } else if (tableLayout === 'name_role_term') {
        if (cols.length !== 3 || !cols[0] || !cols[1] || !cols[2] || !position.test(cols[1]))
          return [];
        const parsedTerm = parseTermCell(cols[2], today);
        if (!parsedTerm) return [];
        who = cols[0];
        title = cols[1];
        termStart = parsedTerm.start;
        expires = parsedTerm.end;
      } else if (tableLayout === 'role_name_term') {
        if (cols.length !== 3 || !cols[0] || !cols[1] || !cols[2] || !position.test(cols[0]))
          return [];
        const parsedTerm = parseTermCell(cols[2], today);
        if (!parsedTerm) return [];
        title = cols[0];
        who = cols[1];
        termStart = parsedTerm.start;
        expires = parsedTerm.end;
      } else {
        if (cols.length !== 3 || !cols[0] || !cols[1] || !cols[2] || !position.test(cols[2]))
          return [];
        const parsedTerm = parseTermCell(cols[1], today);
        if (!parsedTerm) return [];
        who = cols[0];
        title = cols[2];
        termStart = parsedTerm.start;
        expires = parsedTerm.end;
      }
    }
    if (!table || tableLayout === 'name_term') {
      if (line.length > 160) return [];
      const after = suffix.exec(line) ?? parenthetical.exec(line),
        before = prefix.exec(line);
      if (position.test(line) && !table) {
        layouts.add('above');
        title = line;
        who = lines[at++] ?? '';
      } else if (after?.[1] && after[2]) {
        layouts.add('after');
        who = after[1];
        title = after[2];
      } else if (before?.[1] && before[2]) {
        layouts.add('before');
        title = before[1];
        who = before[2];
      } else if (!table && position.test(lines[at] ?? '')) {
        layouts.add('below');
        title = lines[at++] ?? null;
      }
      if (layouts.size > 1) return [];
    }
    const h = named(who.replace(HONORIFIC, '')),
      k = h && nameKey(h.first, h.last);
    if (!h || !k || keysSeen.has(k)) return [];
    keysSeen.add(k);
    // A secretary, treasurer or clerk may be staff. Never include that title,
    // or a bare name, without a board membership heading or table header.
    if ((!title || STAFF_OR_OFFICER.test(title)) && !explicit && !table) return [];
    if (title && STAFF_OR_OFFICER.test(title)) {
      const officer =
        /\b(assistant secretary|secretary[- /]treasurer|secretary|treasurer|clerk)\b/i
          .exec(title)?.[1]
          ?.toLowerCase() ?? '';
      if (!officer || officers.has(officer)) return [];
      officers.add(officer);
    }
    if (title && /president|chair/i.test(title)) {
      if (/vice/i.test(title)) vice++;
      else if (!/pro[- ]?tem/i.test(title)) chair++;
    }
    const next = lines[at] ?? '';
    if (!table && (expiry.test(next) || termRangeLine.test(next))) {
      const parsedTerm = parseTermLine(next, today);
      if (!parsedTerm) return [];
      termStart = parsedTerm.start;
      expires = parsedTerm.end;
      at++;
    }
    if (expires) terms++;
    const quote = lines.slice(start, at).join(' ');
    if (looksPersonal(quote) || !isQuoteGrounded(quote, keys)) return [];
    out.push({
      family: 'school_board',
      name: h,
      role: 'member',
      title,
      seat: null,
      termStart,
      termEnd: expires,
      quote,
      termQuote: expires ? quote : null,
      memberPage: null,
    });
  }
  if (chair !== 1 || vice !== 1 || (terms && terms !== seats)) return [];
  const tail = lines[at];
  if (tail && !end.test(tail)) return [];
  // Include the membership heading and the entire contact-free list as
  // evidence. In isolation a president or secretary can belong to staff.
  const proof = lines.slice(anchor, at).join(' ');
  if (proof.length > 900 || looksPersonal(proof) || !isQuoteGrounded(proof, keys)) return [];
  return out.map((r) => ({
    ...r,
    quote: proof,
    ...(table ? { termQuote: proof } : {}),
  }));
}

// Districts also publish contact cards rather than a list under a single
// heading. Require an explicit board title in every individual quote. A link
// caption is only a delimiter, never a name, a source URL or evidence.
const CARD_TITLE =
  /^(?:(?:(?:school |governing )?board(?: of (?:education|trustees|directors|school directors|school trustees))?|school committee|boe) (?:president|vice[ -]president|chair(?:man|woman|person)?|vice[ -]chair(?:man|woman|person)?|member|trustee|director)|school (?:trustee|director))$/i;

function isCardDelimiter(caption: string, raw: string, full: string): boolean {
  return (
    /^(?:e-?mail|send e-?mail|e-?mail me|contact|read bio|view bio|bio)$/i.test(caption) ||
    caption === 'Email ' + raw ||
    caption === 'Email ' + full ||
    caption === 'Contact ' + raw ||
    caption === 'Contact ' + full ||
    EMAIL_ADDR.test(caption)
  );
}

function boardCards(lines: string[], seats: number, today: string, keys: TextKeys): BodyMember[] {
  const titles = lines.flatMap((line, i) => (CARD_TITLE.test(line) ? [i] : []));
  const first = titles[0];
  if (!first || titles.length !== seats) return [];
  const scope = lines.slice(Math.max(0, first - 4), first - 1);
  if (
    scope.some(
      (v) =>
        status.test(v) ||
        /\b(?:19|20)\d{2}\b/.test(v.replaceAll(today.slice(0, 4), '')) ||
        position.test(v),
    )
  )
    return [];
  const seen = new Set<string>();
  const members: BodyMember[] = [];
  let president = 0,
    vice = 0,
    terms = 0;
  let at = first - 1;
  let contact: boolean | undefined;
  for (const i of titles) {
    if (i !== at + 1) return [];
    const raw = lines[at] ?? '',
      title = lines[i] ?? '';
    const name = named(raw.replace(HONORIFIC, ''));
    if (!name) return [];
    const id = nameKey(name.first, name.last);
    const quote = raw + ' ' + title;
    if (!id || seen.has(id) || looksPersonal(quote) || !isQuoteGrounded(quote, keys)) return [];
    seen.add(id);
    if (/vice/i.test(title)) vice++;
    else if (/president|chair/i.test(title)) president++;
    at = i + 1;
    let termStart: string | null = null,
      termEnd: string | null = null,
      termQuote: string | null = null;
    const beforeContact = lines[at] ?? '';
    if (expiry.test(beforeContact) || termRangeLine.test(beforeContact)) {
      const parsedTerm = parseTermLine(beforeContact, today);
      if (!parsedTerm) return [];
      const candidateQuote = quote + ' ' + beforeContact;
      if (looksPersonal(candidateQuote) || !isQuoteGrounded(candidateQuote, keys)) return [];
      termStart = parsedTerm.start;
      termEnd = parsedTerm.end;
      termQuote = candidateQuote;
      terms++;
      at++;
    }
    const caption = lines[at] ?? '';
    const hasContact = isCardDelimiter(caption, raw, name.full);
    if (contact !== undefined && contact !== hasContact) return [];
    contact = hasContact;
    if (hasContact) at++;
    if (termEnd === null) {
      const afterContact = lines[at] ?? '';
      if (expiry.test(afterContact) || termRangeLine.test(afterContact)) {
        const parsedTerm = parseTermLine(afterContact, today);
        if (!parsedTerm) return [];
        if (looksPersonal(afterContact) || !isQuoteGrounded(afterContact, keys)) return [];
        termStart = parsedTerm.start;
        termEnd = parsedTerm.end;
        termQuote = afterContact;
        terms++;
        at++;
      }
    }
    members.push({
      family: 'school_board',
      name,
      role: 'member',
      title,
      seat: null,
      termStart,
      termEnd,
      quote,
      termQuote,
      memberPage: null,
    });
  }
  const next = lines[at];
  if (
    president !== 1 ||
    vice !== 1 ||
    (terms && terms !== seats) ||
    (next &&
      !end.test(next) &&
      !/^(?:school board|governing board|school committee|board of (?:education|trustees|directors)|(?:20\d\d )?board of education meetings)$/i.test(
        next,
      ))
  )
    return [];
  return members;
}

// A membership heading and one sibling element per person. Some districts put a
// separate office directory directly after the members, in the same container.
// Only a complete run of voting titles qualifies. Neither the trailing staff
// cards nor any contact field supplies a name, role, link or evidence.
const PANEL_PRESIDENT =
  /^(?:(?:school |governing )?board |school committee )?(?:president|chair(?:man|woman|person)?)$/i;
const PANEL_VICE =
  /^(?:(?:school |governing )?board |school committee )?vice[- ](?:president|chair(?:man|woman|person)?)$/i;
const PANEL_MEMBER =
  /^(?:(?:school |governing )?board (?:member|trustee|director)|school committee member)$/i;
const PANEL_STAFF_TITLE =
  /^(?:board secretary|secretary to the board|recording secretary|district clerk|board clerk|solicitor|board attorney|general counsel|legal counsel|superintendent|superintendent of schools|assistant superintendent|treasurer|tax collector|business manager|business administrator|chief financial officer|administrative assistant|executive assistant)$/i;

function membershipPanel(
  lines: string[],
  seats: number,
  today: string,
  keys: TextKeys,
  html: string,
): BodyMember[] {
  const anchors = lines.flatMap((s, i) =>
    /^(?:(?:school |governing )?board|school committee|board of (?:education|trustees|directors)) members$/i.test(
      s,
    )
      ? [i]
      : [],
  );
  const start = anchors[0];
  if (anchors.length !== 1 || start === undefined) return [];
  const label = lines[start] ?? '';
  const cards = lines.slice(start + 1, start + 1 + 3 * seats);
  if (cards.length !== 3 * seats || !cards[2]?.includes('@')) return [];
  const $ = load(html);
  const headings = $('h1,h2,h3,h4,h5,h6').filter((_, el) => $(el).text().trim() === label);
  if (headings.length !== 1) return [];
  if (
    lines
      .slice(0, start)
      .some(
        (line) =>
          position.test(line) ||
          /\b(?:vacan\w*|open seat|former members?|interim|elected members?)\b/i.test(line),
      )
  )
    return [];
  const scope = lines.slice(Math.max(0, start - 3), start);
  for (const text of scope) {
    if (
      /^(?:Minutes|School Board Newsletter Archives)$/i.test(text) &&
      $('a')
        .toArray()
        .some((a) => $(a).text().trim() === text)
    )
      continue;
    if (status.test(text) || /\b(?:19|20)\d{2}\b/.test(text.replaceAll(today.slice(0, 4), '')))
      return [];
  }
  const compact = (s: string) => s.normalize('NFC').replace(/\s+/g, '');
  const header = headings.siblings().length ? headings : headings.parent();
  const container = header.parent();
  if (
    container.find('[aria-hidden="true"],[hidden],.hidden,.d-none,del,s,strike').length ||
    container
      .find('[style]')
      .toArray()
      .some((el) =>
        /(?:display:\s*none|visibility:\s*hidden|line-through)/i.test($(el).attr('style') ?? ''),
      )
  )
    return [];
  const siblings = container.children().toArray();
  if (header.index() !== 0 || compact(header.text()) !== compact(label)) return [];
  const wrapped = siblings.length === 2 ? $(siblings[1]).children().toArray() : siblings.slice(1);
  if (wrapped.length < seats || wrapped.length > seats + 5) return [];
  const seen = new Set<string>();
  const members: BodyMember[] = [];
  let president = 0,
    vice = 0;
  for (let i = 0; i < seats; i++) {
    const cell = wrapped[i];
    const [raw = '', title = '', delimiter = ''] = cards.slice(i * 3, i * 3 + 3);
    const isPres = PANEL_PRESIDENT.test(title);
    const isVice = !isPres && PANEL_VICE.test(title);
    const isMember = !isPres && !isVice && PANEL_MEMBER.test(title);
    if (
      !cell ||
      (!isPres && !isVice && !isMember) ||
      !EMAIL_ADDR.test(delimiter) ||
      compact($(cell).text()) !== compact(raw + title + delimiter)
    )
      return [];
    if (isPres) president++;
    if (isVice) vice++;
    const name = named(raw.replace(HONORIFIC, ''));
    const id = name && nameKey(name.first, name.last);
    const quote = (i === 0 ? label + ' ' : '') + raw + ' ' + title;
    if (!name || !id || seen.has(id) || looksPersonal(quote) || !isQuoteGrounded(quote, keys))
      return [];
    seen.add(id);
    members.push({
      family: 'school_board',
      name,
      role: 'member',
      title,
      seat: null,
      termStart: null,
      termEnd: null,
      quote,
      termQuote: null,
      memberPage: null,
    });
  }
  if (president !== 1 || vice !== 1) return [];
  let at = start + 1 + cards.length;
  const staff = new Set<string>();
  function staffNameId(who: string) {
    const parsed = named(who);
    return parsed ? (nameKey(parsed.first, parsed.last) ?? '') : '';
  }
  for (const cell of wrapped.slice(seats)) {
    const who = lines[at++] ?? '',
      title = lines[at++] ?? '';
    const delimiter = EMAIL_ADDR.test(lines[at] ?? '') ? (lines[at++] ?? '') : '';
    if (
      !who ||
      status.test(who) ||
      position.test(who) ||
      /[0-9@]/.test(who) ||
      seen.has(staffNameId(who)) ||
      !PANEL_STAFF_TITLE.test(title) ||
      staff.has(title.toLowerCase()) ||
      compact($(cell).text()) !== compact(who + title + delimiter)
    )
      return [];
    staff.add(title.toLowerCase());
  }
  if (lines.length !== at) return [];
  return members;
}

export function schoolList(
  text: string,
  keys: TextKeys,
  seats: number,
  today: string,
  html: string,
): BodyMember[] {
  if (text.length > 100000 || seats < 3 || seats > 15 || !/(?:president|chair)/i.test(text))
    return [];
  const lines = text.split('\n');
  const accepted: BodyMember[][] = [];
  for (let i = 0; i < lines.length; i++) {
    const label = lines[i] ?? '';
    if (!heading.test(label) && tableLayoutOf(label) === null) continue;
    const scope = lines.slice(Math.max(0, i - 3), i + 1);
    if (
      scope.some(
        (v) => status.test(v) || /\b(?:19|20)\d{2}\b/.test(v.replaceAll(today.slice(0, 4), '')),
      )
    )
      continue;
    const list = parse(lines, i, seats, today, keys);
    if (list.length) accepted.push(list);
  }
  const labelledCards = !accepted.length;
  if (labelledCards) {
    const cards = boardCards(lines, seats, today, keys);
    if (cards.length) accepted.push(cards);
    else {
      const panel = membershipPanel(lines, seats, today, keys, html);
      if (panel.length) accepted.push(panel);
    }
  }
  const roster = accepted[0];
  if (accepted.length !== 1 || !roster) return [];
  const $ = load(html);
  // Reject archived or hidden member lists, including markup the generic
  // text reader can legitimately retain for other types of evidence.
  const title = $('title,h1')
    .toArray()
    .map((e) => $(e).text())
    .join(' ');
  if (
    labelledCards &&
    ($('main').length > 1 ||
      !/\b(?:school board|governing board|school committee|board of (?:education|school directors|school trustees|trustees|directors)|boe|board members)\b/i.test(
        title + ' ' + text,
      ))
  )
    return [];
  if (status.test(title) || /\b(?:19|20)\d{2}\b/.test(title.replaceAll(today.slice(0, 4), '')))
    return [];
  const excluded = $('del,s,strike,[hidden],.hidden,.d-none')
    .add(
      $('[style]').filter((_, e) =>
        /(?:display:\s*none|visibility:\s*hidden|line-through)/i.test($(e).attr('style') ?? ''),
      ),
    )
    .text()
    .replace(/\s+/g, ' ')
    .normalize('NFC');
  if (roster.some((r) => excluded.includes(r.name.full))) return [];
  return roster;
}
