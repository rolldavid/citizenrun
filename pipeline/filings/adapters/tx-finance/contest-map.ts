// The Texas finance-registration contest map. The Commission's filer index names the office sought
// by a code of its code list (`CFS-Codes.txt` in the campaign-finance download, read 2026-12-07),
// with a district, a place and a county in columns of their own. A code is written as its office
// title, and the row is placed by the Texas office rules unchanged (PIPE-filings 8.4); a title those
// rules do not know (every judicial office, a district attorney) keeps a null hint for the matcher.
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { ParseContext } from '../../types.ts';
import { normaliseTxOfficeText, resolveTxOffice, txCounty } from '../tx-common/office-text.ts';

/**
 * The code list's office codes and their titles: the list's own description, except where the
 * Texas office rules read the office's full title (`Comptroller` is the Comptroller of Public
 * Accounts, `Land Commissioner` the Commissioner of the General Land Office). `NONE` names no office
 * and is not here. The board of the Agua Special Utility District files with the Commission by its own
 * statute (Special District Local Laws Code 7201.055); the list has no code for it, the index does.
 */
export const TX_FINANCE_OFFICE_TITLES: Readonly<Record<string, string>> = Object.freeze({
  AGRICULTUR: 'Agriculture Commissioner',
  AGUASUDDIR: 'Agua Special Utility District Director',
  ATTYGEN: 'Attorney General',
  COMPTROLLER: 'Comptroller of Public Accounts',
  PARTYCHAIRCO: 'County Chair',
  JUSTICE_COA: 'Court of Appeals, Justice',
  CHIEFJUSTICE_COA: 'Court of Appeals, Chief Justice',
  JUDGE_COCA: 'Court of Criminal Appeals, Judge',
  PRESIDINGJUDGE_COCA: 'Court of Criminal Appeals, Presiding Judge',
  CRIMINAL_DISTATTY: 'Criminal District Attorney',
  CRIMINAL_JUDGEDIST: 'Criminal District Court Judge',
  CRIMINAL_JUDGEDIST_DAL: 'Criminal District Court Judge, Dallas Co.',
  CRIMINAL_JUDGEDIST_JEF: 'Criminal District Court Judge, Jefferson Co.',
  CRIMINAL_JUDGEDIST_TAR: 'Criminal District Court Judge, Tarrant Co.',
  DISTATTY: 'District Attorney',
  DISTATTY_MULTI: 'District Attorney',
  JUDGEDIST: 'District Judge',
  JUDGEDIST_MULTI: 'District Judge',
  JUDGEDIST_FAMILY: 'Family District Court Judge',
  JUDGE_BUS: 'Business District Court Judge',
  GOVERNOR: 'Governor',
  LANDCOMM: 'Commissioner of the General Land Office',
  LTGOVERNOR: 'Lieutenant Governor',
  RRCOMM: 'Railroad Commissioner',
  RRCOMM_UNEXPIRED: 'Railroad Commissioner, Unexpired Term',
  SOS: 'Secretary of State',
  JUDGE_SENIOR: 'Senior Judge',
  STATEEDU: 'State Board of Education',
  STATE_CHAIR: 'State Chairman',
  STATEREP: 'State Representative',
  STATESEN: 'State Senator',
  JUDGESTATCO: 'Statutory County Judge',
  CHIEFJUSTICE_SC: 'Supreme Court Chief Justice',
  JUSTICE_SC: 'Supreme Court Justice',
  COL_MULTI_1: '1st Multicounty Court Of Law',
  COL_MULTI_2: '2nd Multicounty Court Of Law',
});

/** The codes that name no office sought. */
export const TX_FINANCE_NO_OFFICE_CODES: ReadonlySet<string> = new Set(['', 'NONE']);

/** The title of a code, the description written beside it for a code the list lacks (`OTHER`), else null. */
export function officeTitle(code: string, description: string): string | null {
  const title = Object.hasOwn(TX_FINANCE_OFFICE_TITLES, code)
    ? TX_FINANCE_OFFICE_TITLES[code]
    : undefined;
  if (title !== undefined) {
    return title;
  }
  return TX_FINANCE_NO_OFFICE_CODES.has(code) || description === '' ? null : description;
}

/** True for a code that is new: neither listed nor described, and not one that names no office. */
export function isUnknownOffice(code: string, description: string): boolean {
  return (
    description === '' &&
    code !== 'OTHER' &&
    !Object.hasOwn(TX_FINANCE_OFFICE_TITLES, code) &&
    !TX_FINANCE_NO_OFFICE_CODES.has(code)
  );
}

/** A registration's office text: the title, `, District <d>`, `, Place <p>` and ` (<county>)` when given. */
export function officeText(title: string, district: string, place: string, county: string): string {
  return `${title}${district === '' ? '' : `, District ${district}`}${place === '' ? '' : `, Place ${place}`}${county === '' ? '' : ` (${county})`}`;
}

/** The title an office text (`officeText`) was built from. */
export function titleOf(text: string): string {
  const title = text.replace(/ \([^()]*\)$/u, '').split(/, (?:District|Place) /u)[0];
  return title ?? text;
}

/** `1st`, `2nd`, `3rd`, `11th`, `133rd`: a district number as the state's district court titles write it. */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) {
    return `${String(n)}th`;
  }
  const suffix = ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${String(n)}${suffix}`;
}

export type TxFinanceRule = {
  readonly id: string;
  readonly resolve: (row: AllowedFilingRow, title: string, parse: ParseContext) => string | null;
  /** True when the rule decides the row (its result, null or not, is the hint). */
  readonly applies: (title: string) => boolean;
};

/** The rules, in the order they are tried; the first that applies decides. */
export const TX_FINANCE_CONTEST_RULES: readonly TxFinanceRule[] = [
  {
    // A district judge, by the number of the judicial district (`District Judge, 133rd Judicial District`).
    id: 'district-judge',
    applies: (title) => title === 'District Judge',
    resolve(row, _title, parse) {
      const number = /^District 0*(\d{1,3})$/u.exec(row.district_text ?? '')?.[1];
      if (number === undefined) {
        return null;
      }
      const wanted = normaliseTxOfficeText(
        `District Judge, ${ordinal(Number(number))} Judicial District`,
      );
      const found = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.officeTypeId === 'trial-judge' &&
          office.jurisdictionKey === 'state:TX' &&
          normaliseTxOfficeText(office.title) === wanted,
      );
      return found.length === 1 ? (found[0]?.slug ?? null) : null;
    },
  },
  {
    // Every other title, by the Texas office rules of the state's candidate list.
    id: 'texas-office-rules',
    applies: () => true,
    resolve(row, title, parse) {
      const county =
        row.jurisdiction_text === 'Texas' ? null : txCounty(row.jurisdiction_text, parse);
      return resolveTxOffice({ ...row, office_text: title }, parse, county);
    },
  },
];

/** The slug of the one office the first applying rule places for the row's title and district; null when it places none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const title = titleOf(row.office_text);
  const rule = TX_FINANCE_CONTEST_RULES.find((candidate) => candidate.applies(title));
  return rule === undefined ? null : rule.resolve(row, title, parse);
}
