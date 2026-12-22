import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { holderName, words } from './types.ts';

const category = 'CENTRAL COMMITTEE MEMBERS';
const hidden = ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION'];

function committeeForm($: CheerioAPI, selected: boolean): boolean {
  const form = $('form');
  const select = form.find('select[name="cmbDistrictCat"]');
  const option = select.find('option[value="21"]');
  return (
    form.length === 1 &&
    form.attr('action') === './cnm.aspx' &&
    form.attr('method')?.toLowerCase() === 'post' &&
    select.length === 1 &&
    option.length === 1 &&
    words(option.text()) === category &&
    (!selected || (option.is(':selected') && select.find(':selected').length === 1))
  );
}

/** Only the public elected-official report, without voter selection or an export job. */
export function formBody(html: string): string | null {
  const $ = load(html);
  if (
    !committeeForm($, false) ||
    $('form input[type=radio][name=output][value=rdo_screen]').length !== 1 ||
    $('form input[type=submit][name=btnsubmit][value="Display Officials"]').length !== 1
  )
    return null;
  const body = new URLSearchParams();
  for (const name of hidden) {
    const field = $('form input[type=hidden][name="' + name + '"]');
    const value = field.attr('value');
    if (field.length !== 1 || !value) return null;
    body.set(name, value);
  }
  body.set('output', 'rdo_screen');
  body.set('cmbDistrictCat', '21');
  body.set('btnsubmit', 'Display Officials');
  return body.toString();
}

type CommitteeRow = {
  party: 'democratic' | 'republican';
  precinct: string;
  name: string;
  termStart: string | null;
  termEnd: string;
  appointed: boolean;
  quote: string;
};

function valid(day: string): boolean {
  return (
    /^20\d\d-\d\d-\d\d$/u.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}
function date(raw: string): string | null {
  const [, m, d, y] = /^(\d{1,2})\/(\d{1,2})\/((?:20)?\d\d)$/u.exec(raw) ?? [];
  if (!m || !d || !y) return null;
  const day = y.padStart(4, '20') + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0');
  return valid(day) ? day : null;
}

// Only accept an abbreviation in its board's observed title position. The
// separate party on the member line must agree. Keep the printed title in proof.
function boardLabel(title: string, fips: string): { party: string; precinct: string } | null {
  let prefix: RegExpExecArray | null = null;
  let suffix: RegExpExecArray | null = null;
  switch (fips) {
    case '39001':
      prefix = /^CENTRAL COMMITTEE (DEM|REP) (.+)$/u.exec(title);
      break;
    case '39009':
      suffix = /^(.+) (DEM|REP) CENTRAL COMM$/u.exec(title);
      break;
    case '39015':
      prefix =
        /^MEMBER OF COUNTY CENTRAL COMMITTEE\s*-\s*(DEMOCRATIC|REPUBLICAN)\s*-\s*(.+)$/u.exec(
          title,
        );
      break;
    case '39029':
      prefix = /^(DEM|REP) CENT COMM (.+)$/u.exec(title);
      break;
    case '39077':
      prefix = /^CENTRAL COMMITTEE (DEM|REP) - (.+)$/u.exec(title);
      break;
    case '39081':
      prefix = /^MEMBER OF COUNTY CENTRAL COMMITTEE, (DEMOCRATIC|REPUBLICAN), (.+)$/u.exec(title);
      break;
    case '39083':
      suffix = /^(.+) (DEM|REP) CENTRAL COMM\.?$/u.exec(title);
      break;
    case '39087':
      suffix = /^(.+) - (DEM|REP) CENTRAL COMMITTEE$/u.exec(title);
      break;
    case '39101':
      suffix = /^(.+) (DEM|REP) CC$/u.exec(title);
      break;
    case '39109':
      prefix = /^(DEM|REP) MEMBER OF COUNTY CENTRAL COMMITTEE (.+)$/u.exec(title);
      break;
    case '39145':
      prefix = /^(DEM|REP) CC (.+)$/u.exec(title);
      break;
    case '39153':
      prefix = /^MEMBER (?:OF )?COUNTY CENTRAL COMMITTEE - (DEMOCRAT|REPUBLICAN) - (.+)$/u.exec(
        title,
      );
      break;
    default:
      return null;
  }
  const party = prefix?.[1] ?? suffix?.[2],
    precinct = prefix?.[2] ?? suffix?.[1];
  return party && precinct ? { party, precinct } : null;
}

function office(title: string, fips: string) {
  const match =
    /^(DEMOCRAT(?:IC)?|REPUBLICAN) CENTRAL COMMITTEE(?: MEMBER)? - (.+)$/u.exec(title) ??
    /^(DEMOCRAT(?:IC)?|REPUBLICAN) - (.+) - CENTRAL COMM$/u.exec(title);
  const board = match ? null : boardLabel(title, fips);
  const precinct = match?.[2] ?? board?.precinct;
  const label = match?.[1] ?? board?.party;
  return seat(precinct, label);
}

function seat(precinct?: string, label?: string) {
  if (
    !precinct ||
    !label ||
    !/^(?:D|R|DEM|REP|DEMOCRAT(?:IC)?|REPUBLICAN)$/u.test(label) ||
    !/^[A-Z0-9][A-Z0-9 .'-]{0,69}$/u.test(precinct) ||
    /\d{5}|\b(?:DEMOCRAT(?:IC)?|REPUBLICAN|COUNTY|WARD|VACANT)\b/u.test(precinct)
  )
    return null;
  const party: CommitteeRow['party'] =
    label === 'R' || label === 'REP' || label === 'REPUBLICAN' ? 'republican' : 'democratic';
  return { party, precinct };
}

// Delaware prints the same office heading for both parties. Require two independent
// single-seat cards, one explicit (D) and one (R). Never infer a party from order.
const delawareTitle = 'MEMBER OF COUNTY CENTRAL COMMITTEE - ';
function completePair(
  row: CommitteeRow,
  counts: ReadonlyMap<string, number>,
  accepted: ReadonlyMap<string, CommitteeRow>,
): boolean {
  const other = row.party === 'democratic' ? 'republican' : 'democratic';
  const peer = accepted.get(other + ':' + row.precinct);
  const normalized = (name: string) => name.toUpperCase().replace(/[^\p{L}]/gu, '');
  return counts.get(row.precinct) === 2 && !!peer && normalized(row.name) !== normalized(peer.name);
}

// An optional projection receives only validated, accepted card text. The two
// intervening contact fields and all WebForms values stay on the original page.
export type CommitteeProof = { title: string; term: string; member: string; dates: string };
export function parseCommittee(
  html: string,
  day: string,
  fips = '',
  project?: (card: CommitteeProof) => void,
) {
  const $ = load(html);
  const cards = $('.officeWrap');
  const counts = {
    cards: cards.length,
    unsupported: 0,
    vacant: 0,
    invalid: 0,
    duplicates: 0,
    accepted: 0,
  };
  const rows: CommitteeRow[] = [];
  const stamps = [
    ...words($('body').text()).matchAll(
      /The Elected Official Information was last updated: (\d\d?\/\d\d?\/(?:20)?\d\d) (?:0?[1-9]|1[0-2]):[0-5]\d:[0-5]\d [AP]M/gu,
    ),
  ];
  const asOf = date(stamps[0]?.[1] ?? '');
  if (
    !committeeForm($, true) ||
    !valid(day) ||
    stamps.length !== 1 ||
    !asOf ||
    asOf > day ||
    Date.parse(day) - Date.parse(asOf) > 7 * 86_400_000 ||
    cards.length === 0
  ) {
    counts.invalid = cards.length;
    return { rows, asOf: null, counts };
  }
  // Reject all entries for a repeated office, even if one appears vacant or is undated.
  const seen = new Set<string>();
  const accepted = new Map<string, CommitteeRow>();
  const cardsOf = project ? new Map<CommitteeRow, CommitteeProof>() : null;
  const pairs = fips === '39041' ? new Map<string, number>() : null;
  for (const card of cards.toArray()) {
    const heading = $(card).find('.officeHeader h2');
    const label = heading.find('span');
    const title = words(label.text());
    const data = $(card).find('.officeData');
    const fields = data.children();
    const person = fields.first();
    const line = words(person.text());
    const member =
      /^((?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\))(?: (?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\)))*(?:, (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI))?) \(([DR])\)( \*Appointed\*)?$/u.exec(
        line,
      );
    let key: ReturnType<typeof seat>;
    if (pairs) {
      if (heading.length !== 1 || label.length !== 1 || !title.startsWith(delawareTitle)) {
        counts.invalid = cards.length;
        return { rows, asOf: null, counts };
      }
      // Include extra, vacant and malformed cards before considering the member line.
      const precinct = title.slice(delawareTitle.length);
      pairs.set(precinct, (pairs.get(precinct) ?? 0) + 1);
      key = /\b(?:DEM|REP|LIB)\b/u.test(precinct) ? null : seat(precinct, member?.[2]);
    } else {
      key = office(title, fips);
    }
    if (!key) {
      counts.unsupported++;
      continue;
    }
    const id = key.party + ':' + key.precinct;
    if (seen.has(id)) {
      if (accepted.delete(id)) counts.duplicates++;
      counts.duplicates++;
      continue;
    }
    seen.add(id);
    const header = words(heading.text());
    if (/\bVacanc(?:y|ies):\s*[1-9]/iu.test(header)) {
      counts.vacant++;
      continue;
    }
    if (
      heading.length !== 1 ||
      label.length !== 1 ||
      !header.startsWith(title) ||
      !/^\((?:2|4) Year Term\) Total Seats:\s*1$/u.test(header.slice(title.length).trim()) ||
      data.length !== 1 ||
      fields.length !== 4 ||
      person.children().length !== 0
    ) {
      counts.invalid++;
      continue;
    }
    const name = member?.[1] ?? '';
    const dates =
      /^(Commences: (\d\d?\/\d\d?\/20\d\d) Expires: (\d\d?\/\d\d?\/20\d\d)) Next Election: \d\d?\/\d\d?\/20\d\d$/iu.exec(
        words(fields.last().text()),
      );
    const termStart = date(dates?.[2] ?? '');
    const termEnd = date(dates?.[3] ?? '');
    const holder = holderName(name);
    if (
      !member ||
      member[2] !== (key.party === 'democratic' ? 'D' : 'R') ||
      /\b(?:vacant|vacancy|unfilled|unknown|resigned|deceased|appointed|disputed|pending|office|address|phone|email|none)\b/iu.test(
        name,
      ) ||
      !holder?.first ||
      !holder.last ||
      holder.full !== name ||
      !dates ||
      !termStart ||
      !termEnd ||
      termStart > asOf ||
      termEnd <= day ||
      Date.parse(termEnd) - Date.parse(termStart) > 1462 * 86_400_000
    ) {
      counts.invalid++;
      continue;
    }
    const row: CommitteeRow = {
      ...key,
      name,
      termStart,
      termEnd,
      appointed: !!member[3],
      quote: [title, line, dates[1]].join(' … '),
    };
    accepted.set(id, row);
    cardsOf?.set(row, {
      title,
      term: header.slice(title.length).trim(),
      member: line,
      dates: dates[0],
    });
  }
  for (const row of accepted.values()) {
    if (pairs && !completePair(row, pairs, accepted)) counts.invalid++;
    else {
      rows.push(row);
      const proof = cardsOf?.get(row);
      if (proof) project?.(proof);
    }
  }
  counts.accepted = rows.length;
  return { rows, asOf, counts };
}
