// L-money-links: the URL and label of each receipt link, built from stored ids only. No part of a
// URL comes from a request, and no link filters by a recipient's name.
import { assertNever } from '../errors.ts';
import { line } from '../record/templates.ts';
import type { RenderedLine } from '../record/templates.ts';
import type { ReceiptLink } from '../schemas/record.ts';
import type { MoneyRowInput } from './types.ts';

export const FEC_ID = /^C\d{8}$/;
export const FEC_CANDIDATE_ID = /^[HSP]\d[A-Z0-9]{2}\d{5}$/;

/** One filing a row was built from, read from the money_filings rows of its file numbers. */
export type FilingRef = {
  fileNumber: number;
  filerFecId: string;
  filerName: string;
  reportName: string;
  coverageFrom: string | null;
  coverageThrough: string | null;
};

const FEC_HOST = 'www.fec.gov';
const DOCQUERY_HOST = 'docquery.fec.gov';
const YEAR = /^\d{4}$/;

type LinkContext = {
  files: readonly FilingRef[];
  candidateFecId: string | null;
  itemisedThrough: string | null;
  builtFromNotices: boolean;
  personName: string;
};

type Built = { links: ReceiptLink[]; invalid: string[] };

function validCommittee(id: string | null): id is string {
  return id !== null && FEC_ID.test(id);
}

function validCycle(cycle: number): boolean {
  return Number.isSafeInteger(cycle) && cycle % 2 === 0 && YEAR.test(String(cycle));
}

function validFileNumber(n: number): boolean {
  return Number.isSafeInteger(n) && n > 0;
}

function link(host: string, path: string, label: RenderedLine): ReceiptLink {
  return { label, url: `https://${host}${path}`, host };
}

/** Collects the links of one row and the parts that failed. */
class LinkBuilder {
  readonly links: ReceiptLink[] = [];
  readonly invalid: string[] = [];

  /** True when every part is valid; otherwise records each failed part. */
  check(parts: ReadonlyArray<readonly [string, string | number | null, boolean]>): boolean {
    let ok = true;
    for (const [name, value, valid] of parts) {
      if (!valid) {
        ok = false;
        const failed = `${name}:${String(value)}`;
        if (!this.invalid.includes(failed)) {
          this.invalid.push(failed);
        }
      }
    }
    return ok;
  }

  add(host: string, path: string, label: RenderedLine): void {
    this.links.push(link(host, path, label));
  }

  /** The filing on docquery, `/cgi-bin/forms/<filer>/<file number>/`. */
  filing(file: FilingRef, label: RenderedLine): void {
    const ok = this.check([
      ['filer', file.filerFecId, FEC_ID.test(file.filerFecId)],
      ['file', file.fileNumber, validFileNumber(file.fileNumber)],
    ]);
    if (ok) {
      this.add(
        DOCQUERY_HOST,
        `/cgi-bin/forms/${file.filerFecId}/${String(file.fileNumber)}/`,
        label,
      );
    }
  }

  /** The committee's page on fec.gov for a period. */
  committee(fecId: string | null, cycle: number, name: string): void {
    const ok = this.check([
      ['committee', fecId, validCommittee(fecId)],
      ['cycle', cycle, validCycle(cycle)],
    ]);
    if (ok && fecId !== null) {
      this.links.push(committeeLink(fecId, cycle, name));
    }
  }
}

function reportLabel(r: MoneyRowInput, file: FilingRef): RenderedLine {
  const values = {
    committee: file.filerName,
    report: file.reportName,
    coverageFrom: file.coverageFrom,
    coverageThrough: file.coverageThrough,
  };
  const ownReport = r.recipientCommittee !== null && file.filerFecId === r.recipientCommittee.fecId;
  return line(ownReport ? 'money.link_report_receipts' : 'money.link_report', values);
}

function build(r: MoneyRowInput, ctx: LinkContext): Built {
  const b = new LinkBuilder();
  const committee = r.committee.name;
  const fecId = r.committee.fecId;
  if (r.smallGroup) {
    b.committee(fecId, r.cycle, committee);
    return b;
  }
  switch (r.channel) {
    case 'direct':
    case 'earmarked_through': {
      for (const file of ctx.files) {
        b.filing(file, reportLabel(r, file));
      }
      const ok = b.check([
        ['committee', fecId, validCommittee(fecId)],
        ['cycle', r.cycle, validCycle(r.cycle)],
      ]);
      if (ok && fecId !== null) {
        b.add(
          FEC_HOST,
          `/data/disbursements/?committee_id=${fecId}&two_year_transaction_period=${String(r.cycle)}&data_type=processed`,
          line('money.link_disbursements', {
            committee,
            cycle: r.cycle,
            date: ctx.itemisedThrough,
          }),
        );
      }
      return b;
    }
    case 'via_jfc':
    case 'jfc_transfer':
      for (const file of ctx.files) {
        b.filing(file, reportLabel(r, file));
      }
      return b;
    case 'ie_support':
    case 'ie_oppose': {
      const candidate = ctx.candidateFecId;
      const ok = b.check([
        ['committee', fecId, validCommittee(fecId)],
        ['candidate', candidate, candidate !== null && FEC_CANDIDATE_ID.test(candidate)],
        ['cycle', r.cycle, validCycle(r.cycle)],
      ]);
      if (ok && fecId !== null && candidate !== null) {
        const notice = ctx.builtFromNotices ? '&is_notice=true' : '';
        b.add(
          FEC_HOST,
          `/data/independent-expenditures/?committee_id=${fecId}&candidate_id=${candidate}&cycle=${String(r.cycle)}&data_type=processed${notice}`,
          line('money.link_spending', { committee, name: ctx.personName }),
        );
      }
      for (const file of ctx.files) {
        b.filing(file, reportLabel(r, file));
      }
      return b;
    }
    case 'comm_cost_support':
    case 'comm_cost_oppose':
    case 'ec': {
      if (ctx.files.length === 0) {
        b.committee(fecId, r.cycle, committee);
        return b;
      }
      const label = line(r.channel === 'ec' ? 'money.link_form9' : 'money.link_form7', {
        organization: committee,
      });
      for (const file of ctx.files) {
        b.filing(file, label);
      }
      return b;
    }
    case 'bundled_3l':
    case 'state_direct':
    case 'state_ie':
      throw new RangeError(`no links for channel ${r.channel} yet`);
    default:
      return assertNever(r.channel);
  }
}

/** The receipt links of one row, built from stored ids only; a link with a malformed part is dropped. */
export function rowLinks(r: MoneyRowInput, ctx: LinkContext): ReceiptLink[] {
  return build(r, ctx).links;
}

/** One entry per part that dropped a link (`committee:<value>`, `filer:<value>`, `candidate:<value>`, `file:<value>`, `cycle:<value>`). */
export function invalidLinkParts(
  r: MoneyRowInput,
  ctx: { files: readonly FilingRef[]; candidateFecId: string | null },
): string[] {
  return build(r, {
    files: ctx.files,
    candidateFecId: ctx.candidateFecId,
    itemisedThrough: null,
    builtFromNotices: false,
    personName: '',
  }).invalid;
}

/** A committee's page on fec.gov for a period; throws RangeError for a malformed id or period. */
export function committeeLink(fecId: string, cycle: number, name: string): ReceiptLink {
  if (!FEC_ID.test(fecId) || !validCycle(cycle)) {
    throw new RangeError('not a committee id and period');
  }
  return link(
    FEC_HOST,
    `/data/committee/${fecId}/?cycle=${String(cycle)}`,
    line('money.link_committee', { committee: name }),
  );
}
