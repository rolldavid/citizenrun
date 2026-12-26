import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { IN_COURTS_PDF_URL, inCourtOfficeTitle, parseInCourtsPages } from './in-courts-judges.ts';

const SAMPLE_PAGES = [
  `Directory of Courts & Clerks in Indiana
Adams County 2
Allen County 2`,
  `D I R E C T O R Y O F C O U R T S & C L E R K S I N I N D I A N A
courts.in.gov/local Table of Contents | 2
Adams County
Clerk’s Office
Chris Clerk, Clerk
100 Main St
Pho: 555-010-1000
Circuit Court
Hon. Alice A. Example, Judge
Pho: 555-010-1001
Superior Court
Hon. Robert B. Sample, Judge
Bartholomew County
Circuit Court
Hon. Maria C. Tester, Judge
Pat Helper, Magistrate
Superior Court #1
Hon. Thomas D. River, Judge
St. Joseph County
Probate Court
Hon. Joanne E. Valley, Judge`,
];

describe('inCourtOfficeTitle', () => {
  it('maps Lake Superior Court division headings and abbreviations to canonical office titles', () => {
    expect(inCourtOfficeTitle('Lake', 'Superior Court', null, 'Civil Division 1')).toBe(
      'Judge, Lake Superior Court, Civil Division 1',
    );
    expect(inCourtOfficeTitle('Lake', 'Superior Court', null, 'Civil Div. 7')).toBe(
      'Judge, Lake Superior Court, Civil Division 7',
    );
    expect(inCourtOfficeTitle('Lake', 'Superior Court', null, 'Criminal Div 3')).toBe(
      'Judge, Lake Superior Court, Criminal Division 3',
    );
    expect(inCourtOfficeTitle('Lake', 'Superior Court', null, 'County Division #4')).toBe(
      'Judge, Lake Superior Court, County Division 4',
    );
    expect(inCourtOfficeTitle('Lake', 'Superior Court', null, 'County Division No. 2')).toBe(
      'Judge, Lake Superior Court, County Division 2',
    );
    expect(inCourtOfficeTitle('Lake', 'Superior Court', null, 'Juvenile Division')).toBe(
      'Judge, Lake Superior Court, Juvenile Division',
    );
    expect(inCourtOfficeTitle('Lake', 'Superior Court', null, 'Juvenile Div.')).toBe(
      'Judge, Lake Superior Court, Juvenile Division',
    );
    expect(inCourtOfficeTitle('Lake', 'Superior Court', null, 'civil division 2')).toBe(
      'Judge, Lake Superior Court, Civil Division 2',
    );
  });

  it('maps Dearborn and Ohio joint circuit headings to the single joint circuit office', () => {
    expect(inCourtOfficeTitle('Dearborn', 'Circuit Court', null, null)).toBe(
      'Judge, Dearborn and Ohio Circuit Court',
    );
    expect(inCourtOfficeTitle('Ohio', 'Circuit Court', '1', null)).toBe(
      'Judge, Dearborn and Ohio Circuit Court',
    );
  });
});

describe('parseInCourtsPages', () => {
  it('extracts sitting Circuit, Superior, and Probate judges and excludes clerks, magistrates, and phones', () => {
    const parsed = parseInCourtsPages(SAMPLE_PAGES, {
      sourceUrl: IN_COURTS_PDF_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge, Adams Circuit Court', 'Alice A. Example'],
      ['Judge, Adams Superior Court', 'Robert B. Sample'],
      ['Judge, Bartholomew Circuit Court', 'Maria C. Tester'],
      ['Judge, Bartholomew Superior Court No. 1', 'Thomas D. River'],
      ['Judge, St. Joseph Probate Court', 'Joanne E. Valley'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });

  it('stops parsing state courts at headings ending in City Court or Town Court', () => {
    const page = `Elkhart County
Superior Court #6
Hon. David Bonfiglio, Judge
Elkhart City Court
Hon. Charles H. Grodnik, Judge
Goshen City Court
Hon. Richard L. Mehl, Judge
Nappanee City Court
Hon. Christopher G. Walter, Judge
Clinton County
Superior Court
Hon. Justin Hunter, Judge
Frankfort City Court
Hon. Matthew K. Beardsley, Judge
Jay County
Superior Court
Hon. Gail M. Dues, Judge
Portland City Court
Hon. Donald C. Gillespie, Judge
Grant County
Superior Court #3
Hon. Jason D. McVicker, Judge
Gas City Court
Hon. Steven J. Barker, Judge
Boone County
Superior Court #2
Hon. Bruce E. Petit, Judge
Zionsville Town Court
Hon. Samantha H. Spencer, Judge
Marion County
Superior Court - Criminal Division
Hon. Marc T. Example. Judge
City Court of Beech Grove
Hon. Andrew J. Wells, Judge`;

    const parsed = parseInCourtsPages([page], {
      sourceUrl: IN_COURTS_PDF_URL,
      readOn: '2026-12-26',
    });
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge, Boone Superior Court No. 2', 'Bruce E. Petit'],
      ['Judge, Clinton Superior Court', 'Justin Hunter'],
      ['Judge, Elkhart Superior Court No. 6', 'David Bonfiglio'],
      ['Judge, Grant Superior Court No. 3', 'Jason D. McVicker'],
      ['Judge, Jay Superior Court', 'Gail M. Dues'],
      ['Judge, Marion Superior Court', 'Marc T. Example'],
    ]);
  });

  it('never assigns a city or town court judge to a vacant or pro-tem state bench', () => {
    const page = `Elkhart County
Superior Court #6
1905 Reliance Road
Goshen, IN 46526
Elkhart City Court
Hon. Charles H. Grodnik, Judge
Randolph County
Circuit Court
Hon. Kimberly Dowling, Judge, Pro Tem
Union City Court
Hon. Linda Wilcox, Judge
Hendricks County
Superior Court #5
Brownsburg Town Court
Hon. Charles E. Hostetter, Judge
Plainfield Town Court
Hon. Scott Knierim, Judge
Adams County
Circuit Court
Hon. John A. Judge`;

    const parsed = parseInCourtsPages([page], {
      sourceUrl: IN_COURTS_PDF_URL,
      readOn: '2026-12-26',
    });
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge, Adams Circuit Court', 'John A. Judge'],
    ]);
  });

  it('separates St. Joseph Probate Court from branch-labeled Superior Court and Walkerton Town Court', () => {
    const page = `St. Joseph County
Circuit Court
Hon. John E. Broden, Judge
Probate Court
Hon. Loris Zappia, Judge
Superior Court (South Bend)
Hon. David Francisco, Judge
Hon. Christopher Fronk, Judge
Superior Court (Mishawaka)
Hon. Jenny Pitts Manier, Judge
Walkerton Town Court
Hon. Daniel P. Chamberlin, Judge`;

    const parsed = parseInCourtsPages([page], {
      sourceUrl: IN_COURTS_PDF_URL,
      readOn: '2026-12-26',
    });
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge, St. Joseph Circuit Court', 'John E. Broden'],
      ['Judge, St. Joseph Probate Court', 'Loris Zappia'],
      ['Judge, St. Joseph Superior Court', 'Christopher Fronk'],
      ['Judge, St. Joseph Superior Court', 'David Francisco'],
      ['Judge, St. Joseph Superior Court', 'Jenny Pitts Manier'],
    ]);
  });

  it('parses Lake Superior Court Civil, Criminal, County, and Juvenile divisions and excludes Lake city/town courts', () => {
    const page = `Lake County
Circuit Court
Hon. Marissa McDermott, Judge
Superior Court - Civil Division 1
Hon. John M. Sedia, Judge
Superior Court - Civil Division 7
Hon. Bruce D. Parent, Judge
Superior Court - Criminal Division 3
Hon. Gina Jones
Superior Court - County Division 4
Hon. Aleksandra Dimitrijevic, Judge
Superior Court - Juvenile Division
Hon. Thomas P. Stefaniak, Jr.
Crown Point City Court
Hon. Kent A. Jeffirs, Judge
Lowell Town Court
Hon. Richard Shapiro, Judge
Merrillville Town Court
Hon. Eugene M. Velazco, Jr., Judge`;

    const parsed = parseInCourtsPages([page], {
      sourceUrl: IN_COURTS_PDF_URL,
      readOn: '2026-12-26',
    });
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge, Lake Circuit Court', 'Marissa McDermott'],
      ['Judge, Lake Superior Court, Civil Division 1', 'John M. Sedia'],
      ['Judge, Lake Superior Court, Civil Division 7', 'Bruce D. Parent'],
      ['Judge, Lake Superior Court, County Division 4', 'Aleksandra Dimitrijevic'],
      ['Judge, Lake Superior Court, Criminal Division 3', 'Gina Jones'],
      ['Judge, Lake Superior Court, Juvenile Division', 'Thomas P. Stefaniak, Jr.'],
    ]);
  });

  it('handles bare county headings before Clerk Office, Roman numeral circuits, and paired Circuit/Superior headings', () => {
    const page = `Newton County
Clerk’s Office
Jessica Firkins, Clerk
Circuit Court
Hon. Jeryl F. Leach, Judge
Noble
Clerk’s Office
Tammy L. Bremer, Clerk
Circuit Court
Hon. Chris Jansen, Judge
Superior Court #1
Hon. Steven T. Clouse, Judge
Owen County
Circuit Court
Hon. Donald VanDerMoere, Judge
Circuit Court II
Hon. Kelsey Blake Hanlon, Judge
Vigo County
Circuit Court/
Superior Court #3
Hon. Sarah K. Mullican, Judge`;

    const parsed = parseInCourtsPages([page], {
      sourceUrl: IN_COURTS_PDF_URL,
      readOn: '2026-12-26',
    });
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge, Newton Circuit Court', 'Jeryl F. Leach'],
      ['Judge, Noble Circuit Court', 'Chris Jansen'],
      ['Judge, Noble Superior Court No. 1', 'Steven T. Clouse'],
      ['Judge, Owen Circuit Court', 'Donald VanDerMoere'],
      ['Judge, Owen Circuit Court No. 2', 'Kelsey Blake Hanlon'],
      ['Judge, Vigo Circuit Court and Vigo Superior Court No. 3', 'Sarah K. Mullican'],
    ]);
  });
});
