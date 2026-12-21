import { vermontColumn, vermontRate } from '@citizenrun/rules/states/vt/salary';
import type { CitedNode } from '../templates/cited.ts';

const executives = [
  ['governor', 'governor', '(1) Governor'],
  ['lieutenant-governor', 'statewide-executive-other', '(2) Lieutenant Governor'],
  ['secretary-of-state', 'secretary-of-state', '(3) Secretary of State'],
  ['treasurer', 'state-treasurer', '(4) State Treasurer'],
  ['auditor-of-accounts', 'statewide-executive-other', '(5) Auditor of Accounts'],
  ['attorney-general', 'attorney-general', '(6) Attorney General'],
] as const;

const header = 'July 12, 2026 January 10, 2027 July 11, 2027';

// Each quoted table excerpt ends at the relevant row. An old template with
// the row alone only supports its original amount, never a later selection.
export function vermontExecutive(
  pay: CitedNode & { amount_cents: number },
  today: string,
  type: string,
  key: string,
  grounded: boolean,
) {
  const column = vermontColumn(today);
  const role = executives.find(([k, t]) => k === key && t === type);
  if (!column || !role || pay.citation !== '32 V.S.A. § 1003(a)' + role[2].slice(0, 3)) return null;
  const start = pay.quote.lastIndexOf(role[2] + ' $');
  if (
    start < 0 ||
    (column.index !== 0 && (!grounded || !pay.quote.slice(0, start).includes(header)))
  )
    return null;
  const row = pay.quote.slice(start);
  if (vermontRate(row, 0) !== pay.amount_cents) return null;
  const amount = vermontRate(row, column.index);
  if (amount === null) return null;
  return { amount, citation: pay.citation + ' effective ' + column.validFrom };
}

// The same chapter URL serves three different rates. A cached proof must
// belong to this column. Only the first rates ever used undated citations.
export function vermontPayInForce(
  meta: { rule_citation?: string | undefined; quote: string | null },
  today: string,
  annual: number | null,
): boolean {
  const column = vermontColumn(today);
  const { rule_citation: citation, quote } = meta;
  if (!column || !citation || !quote || annual === null) return false;
  const dated = ' effective ' + column.validFrom;
  if (citation.endsWith(dated)) {
    const section = citation.slice(0, -dated.length);
    if (/^32 V\.S\.A\. § (?:1142|118[23])\(a\)$/.test(section))
      return annual === vermontRate(quote, column.index);
    const executive = executives.find(
      ([, , label]) => section === '32 V.S.A. § 1003(a)' + label.slice(0, 3),
    );
    if (!executive) return false;
    const start = quote.lastIndexOf(executive[2] + ' $');
    return start >= 0 && annual === vermontRate(quote.slice(start), column.index);
  }
  return (
    column.index === 0 && /^32 V\.S\.A\. § (?:118[23]\(a\)|1003\(a\)\([1-6]\))$/.test(citation)
  );
}
