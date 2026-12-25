import {
  MA_COMPTROLLER_HOST,
  MA_SENATE_AGGREGATE,
  MA_SENATE_CENTS,
  MA_SENATE_PERIOD,
  MA_SENATE_QUOTE,
} from './massachusetts-senate.ts';
import { VT_SALARIES } from '@citizenrun/rules/states/vt/salary';
import { isWestVirginiaCourt, westVirginiaSalary } from './west-virginia-salary.ts';
import { vermontPayInForce } from './vermont-salary.ts';
import { WA_ADJUSTMENT, servicePeriod } from './washington-service.ts';
import { MI_SBE_FY27 } from './michigan-service.ts';
import { nhCredit, nhSurveys, NH_CURRENT, NH_NEXT } from './new-hampshire-county.ts';
import { riIssues, riRate } from './rhode-island.ts';
import { AR_URL, AR_YEAR } from './arkansas-county.ts';
import { PA_EXECUTIVES, pennsylvaniaSalary } from './pennsylvania-salary.ts';
import { ARIZONA_PAY, arizonaSalary } from './arizona-salary.ts';
import {
  FL_EDR_FY27,
  IA_ISAC_URL,
  IA_ISAC_FY27,
  countyCacheInForce,
  floridaFiscalPay,
} from './county-period.ts';
import { UT_BUDGET, UT_JUDGES } from './utah-salary.ts';
import { KS_BRIEF, KS_JUDICIARY } from './kansas-salary.ts';
import { MS_JUDICIAL, mississippiSalary } from './mississippi-salary.ts';
import { NE_COURTS, nebraskaSalary } from './nebraska-salary.ts';
import { OHIO_JUDICIAL_CHART, ohioJudicialSalary } from './ohio-judicial.ts';
import {
  OHIO_EXECUTIVE_STATUTE,
  OHIO_LEGISLATURE_STATUTE,
  OHIO_LSC_GUIDEBOOK,
  ohioExecutiveCachedInForce,
  ohioLegislatorSalary,
} from './ohio-statutory.ts';

export const HI_SALARY_REPORT =
  'https://dhrd.hawaii.gov/wp-content/uploads/2025/03/2025-0313-COS-FINAL-Report-Appendices-1.pdf';
export const HI_EXECUTIVES = HI_SALARY_REPORT + '#page=18';
export const HI_LEGISLATURE = HI_SALARY_REPORT + '#page=101';
export const HI_LEGISLATURE_2027 = HI_SALARY_REPORT + '#page=23';

const GA_FY27 = 'https://gov.georgia.gov/document/2026-signed-legislation/hb-974/download';

export const MI_SALARY_ISSUE =
  'https://www.house.mi.gov/HFA/PDF/FiscalSnapshot/Judiciary_Justices%27_and_Judges%27_Compensation_Nov2026.pdf';

export const NC_SALARY_ISSUE =
  'https://www.ncleg.gov/EnactedLegislation/SessionLaws/PDF/2025-2026/SL2026-41.pdf';

// Fla. ch. 2026-232 § 8(1) and S.C. Act 259 of 2026, Part IA §§ 91A and 91B
// apply for one fiscal year. Conn. Gen. Stat. § 2-9c adjusts salaries every
// two years on the Wednesday following the first Monday of January.
type PayPeriod = { from: string; through: string | null; holdThrough?: string; series?: string };
export const KY_CLERKS_FY27 =
  'https://www.kycourts.gov/Courts/County-Information/Documents/Circuit%20Clerk%20salaries%20-%20FY%202027.pdf';

export const CO_PREVIOUS_COUNTIES =
  'https://content.leg.colorado.gov/sites/default/files/2025-11/R25-975_Salaries-for-Elected-County-Offices-for-terms-beginning-in-2026-and-2027-accessible.pdf';
export const CO_COUNTIES =
  'https://content.leg.colorado.gov/sites/default/files/r26-872-salaries-for-elected-county-offices-for-terms-beginning-in-2026-and-2027-accessible%20(1).pdf';

export const MD_CALVERT_BOARD =
  'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=ged&section=3-303&enactments=false';

const SCHEDULES = new Map<string, PayPeriod>([
  [MA_SENATE_AGGREGATE, MA_SENATE_PERIOD],
  // Colorado Table 1 covers new county terms, not sitting officials' payroll.
  // SB 26-092 changed county assignments on August 12, 2026.
  // Enacted HB 26-1410, Judicial Department, footnote 53, reprinted
  // in the Dec 14 JBC briefing under the FY 2026-27 salary column.
  [
    'https://content.leg.colorado.gov/sites/default/files/fy2027-28_judbrf1.pdf',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
  [CO_PREVIOUS_COUNTIES, { from: '2026-01-01', through: '2026-08-11' }],
  [CO_COUNTIES, { from: '2026-08-12', through: '2027-12-31' }],
  // Wyoming LSO Table 2 reports current salaries as of the October memo.
  // Recheck before FY 2028. The higher proposed row is not an effective schedule.
  [
    'https://wyoleg.gov/InterimCommittee/2026/02-2026101906-01_SalariesSetinStatuteFollowUpfinal.pdf#page=4',
    { from: '2026-10-02', through: '2027-06-30' },
  ],
  // Montana's salary survey specifies a new-pay column and a biennial
  // period independent of the survey year and the individual office term.
  [
    'https://archive.legmt.gov/content/Committees/Interim/2023-2024/Senate-Select-Committee-on-Judicial-Oversight-Reform/Meetings/240927-September-2024/Elected_Officials_Salary_Table%20_07-2024.pdf',
    { from: '2025-07-01', through: '2027-06-30' },
  ],
  // NRS 2.050, 3.030 and 2A.080 set different first-Monday increases. Limit
  // these bases to the reviewed period, before each adjustment.
  [
    'https://www.leg.state.nv.us/NRS/NRS-002.html#NRS002Sec050-2',
    { from: '2026-01-01', through: '2027-01-03', holdThrough: '2027-03-31' },
  ],
  [
    'https://www.leg.state.nv.us/NRS/NRS-002.html#NRS002Sec050-3',
    { from: '2026-01-01', through: '2028-12-31' },
  ],
  [
    'https://www.leg.state.nv.us/NRS/NRS-003.html',
    { from: '2026-01-01', through: '2027-01-03', holdThrough: '2027-03-31' },
  ],
  ['https://www.leg.state.nv.us/NRS/NRS-002A.html', { from: '2026-01-01', through: '2028-12-31' }],
  // D.C. Code § 1-611.09(a-1), (b-1) and § 1-204.03(d): emergency amendment effective
  // January 2, 2027 through March 16, 2027 raises the Mayor's annual salary to $288,000
  // and the Chairman's and Attorney General's salaries to $278,000.
  [
    'https://code.dccouncil.gov/us/dc/council/code/sections/1-611.09',
    { from: '2023-01-02', through: '2027-01-01', series: 'dc-elected-pay' },
  ],
  [
    'https://code.dccouncil.gov/us/dc/council/code/sections/1-611.09#a-1-2027',
    { from: '2027-01-02', through: '2027-03-16', series: 'dc-elected-pay' },
  ],
  [
    'https://code.dccouncil.gov/us/dc/council/code/sections/1-204.03',
    { from: '2023-01-02', through: '2027-01-01', series: 'dc-chair-pay' },
  ],
  [
    'https://code.dccouncil.gov/us/dc/council/code/sections/1-204.03#d-2027',
    { from: '2027-01-02', through: '2027-03-16', series: 'dc-chair-pay' },
  ],
  // Nebraska LB 513, second annual step. Recheck at the next fiscal year.
  [NE_COURTS, { from: '2026-07-01', through: '2027-06-30' }],
  // Idaho Code § 59-502. Recheck all three connected rates for FY 2028.
  [
    'https://legislature.idaho.gov/statutesrules/idstat/Title59/T59CH5/SECT59-502/',
    { from: '2025-07-01', through: '2027-06-30' },
  ],
  // Open SD reports current rates. Start at observation and recheck at the fiscal boundary.
  ['https://open.sd.gov/executive_salaries.aspx', { from: '2026-12-21', through: '2027-06-30' }],
  // Oklahoma Board on Legislative Compensation, order of November 2025,
  // paragraph (a). The fifteenth day after the next general election is
  // November 18, 2026. Recheck for the corresponding 2028 transition.
  [
    'https://www.okhouse.gov/posts/news-20251210_1',
    { from: '2026-11-18', through: '2028-11-21', series: 'ok-legislature' },
  ],
  // SDCL 2-4-2 (https://sdlegislature.gov/api/Statutes/2-4-2.html). The board
  // resets the regular session salary every January 1. Require a grounded
  // vote in each chamber even when this is the first reported year.
  [
    'https://boardsandcommissions.sd.gov/bcuploads/20261020m_draft.pdf',
    { from: '2027-01-01', through: '2027-12-31', series: 'sd-legislature' },
  ],
  // Alaska SOCC, pp. 2–3. Cover the 34th Legislature and 2027 only.
  // SB 87 rejected the proposed automatic adjustments. The November
  // 2026 status report records no new recommendations (AS 39.23.540).
  [
    'https://www.akleg.gov/basis/get_documents.asp?docid=2002&session=34',
    { from: '2025-01-21', through: '2027-12-31', series: 'ak-legislature' },
  ],
  // JLBC reports the January rates, not fiscal-year averages. The series
  // flag also requires current quote proof for the two legislative chambers.
  [PA_EXECUTIVES, { from: '2026-01-01', through: '2027-12-31', series: 'pa-executives' }],
  [ARIZONA_PAY, { from: '2026-01-01', through: '2027-12-31', series: 'az-jlbc' }],
  // Georgia HB 974 § 53. The January district attorney adjustment uses
  // the same page as the judicial rates. Require the office below.
  [GA_FY27, { from: '2026-07-01', through: '2027-06-30' }],
  // Hawaii Commission on Salaries, 2025 report, figures 1 and 3. Legislative
  // adjustments start two years later than the executive schedule.
  [HI_EXECUTIVES, { from: '2026-07-01', through: '2027-06-30' }],
  [HI_LEGISLATURE, { from: '2024-01-01', through: '2026-12-31', series: 'hi-legislature' }],
  [HI_LEGISLATURE_2027, { from: '2027-01-01', through: '2027-12-31', series: 'hi-legislature' }],
  // The California Legislative Analyst's Office labels the last bar 2026-27.
  [
    'https://lao.ca.gov/handouts/crimjust/2026/New-Judgeships-Trial-Court-Judges-Salaries-Court-Facility-Projects-102126.pdf',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
  // IL P.A. 104-464 Art. 29 §§ 25 and 35 cover a fiscal year. Ohio LSC's
  // member column is calendar 2026; R.C. 101.27(B)(2)(h)-(i) set 2027 and 2028.
  // R.C. 141.011(A) steps Ohio statewide executive salaries each calendar year through 2028.
  [
    'https://ilga.gov/Documents/legislation/publicacts/104/104-0464.htm',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
  [OHIO_LSC_GUIDEBOOK, { from: '2026-01-01', through: '2026-12-31', series: 'oh-legislature' }],
  [
    OHIO_LEGISLATURE_STATUTE,
    { from: '2027-01-01', through: '2028-12-31', series: 'oh-legislature' },
  ],
  [OHIO_EXECUTIVE_STATUTE, { from: '2026-01-01', through: '2028-12-31' }],
  // The term changes for Maryland's executives and legislators happen a week apart.
  // Item 1A(4) of the 2022 Assembly resolution covers the days before the 2027 term.
  [
    'https://dls.maryland.gov/pubs/prod/NoPblTabMtg/GenAsmComp/GACC-2022-Report-Chapter-3-Summary-of-Resolution.pdf',
    { from: '2026-01-01', through: '2027-01-12', series: 'md-legislature' },
  ],
  [
    'https://dls.maryland.gov/pubs/prod/NoPblTabMtg/GenAsmComp/2026-Report-of-the-General-Assembly-Compensation-Commission.pdf',
    { from: '2027-01-13', through: '2027-12-31', series: 'md-legislature' },
  ],
  [
    'https://mgaleg.maryland.gov/2022RS/chapters_noln/jr_4_hj0004F.pdf',
    { from: '2026-01-18', through: '2027-01-19', series: 'md-executives' },
  ],
  [
    'https://mgaleg.maryland.gov/2026RS/Chapters_noln/JR_1_sj0001f.pdf',
    { from: '2027-01-20', through: '2028-01-19', series: 'md-executives' },
  ],
  // Calvert school board terms are staggered. Section 2 of chapter 574
  // excludes prior terms from the higher 2027 amount except for replacements.
  [MD_CALVERT_BOARD, { from: '2026-01-01', through: '2026-12-31', holdThrough: '2027-03-31' }],
  // Calvert county commissioners take office on the third Tuesday of December.
  [
    'https://mgaleg.maryland.gov/2026rs/Chapters_noln/CH_574_hb1514t.pdf',
    { from: '2026-12-15', through: '2030-12-16' },
  ],
  // Maryland JR 2, page 2, has new judicial columns every July.
  [
    'https://mgaleg.maryland.gov/2026RS/Chapters_noln/JR_2_sj0002f.pdf',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
  // 2 M.R.S. § 1 changes the annual salary on the first Wednesday of January
  // 2027. The two editions of the statute supply distinct cached citations.
  [
    'https://legislature.maine.gov/statutes/2/title2sec1.pdf',
    { from: '1987-01-07', through: '2027-01-05', series: 'me-governor' },
  ],
  [
    'https://legislature.maine.gov/statutes/2/title2sec1.html',
    { from: '2027-01-06', through: null, series: 'me-governor' },
  ],
  // Colorado Legislative Council Staff, table 1. Both Senate cohorts
  // share the 2027 rate only. Inflation adjustments start in January 2028.
  [
    'https://content.leg.colorado.gov/agencies/legislative-council-staff/salaries-legislators-statewide-elected-officials-and-county',
    { from: '2026-01-01', through: '2026-12-31', series: 'co-elected' },
  ],
  [
    'https://content.leg.colorado.gov/sites/default/files/2026-05/r26-190-update-legislator-and-statewide-elected-official-salary-information-on-ga-website-accessible_0.pdf',
    { from: '2027-01-01', through: '2027-12-31', series: 'co-elected' },
  ],
  // Iowa Code 331.907(2). The public survey switches fiscal years at the same URL.
  [IA_ISAC_URL, IA_ISAC_FY27],
  [MS_JUDICIAL, { from: '2026-07-01', through: '2027-12-31' }],
  [VT_SALARIES, { from: '2026-07-12', through: '2027-12-31' }],
  [AR_URL, AR_YEAR],
  ...riIssues,
  [NH_CURRENT, nhSurveys[0]],
  [NH_NEXT, { from: nhSurveys[1].from, through: nhSurveys[2].through }],
  // Idaho Const. art. III, sec. 23. Recheck before the second year of
  // the two-year compensation period, which can carry a different rate.
  [
    'https://legislature.idaho.gov/resources/citizenlegislature/',
    { from: '2026-12-01', through: '2027-11-30' },
  ],
  // K.S.A. 75-3101a and 75-3120n reset on January 1. The December
  // briefing book reports current dollars, including for its 2027 edition.
  [UT_BUDGET, { from: '2026-07-01', through: '2027-06-30' }],
  [UT_JUDGES, { from: '2026-07-01', through: '2027-06-30' }],
  [KS_BRIEF, { from: '2026-01-01', through: '2026-12-31', holdThrough: '2027-03-31' }],
  [KS_JUDICIARY, { from: '2026-01-01', through: '2026-12-31', holdThrough: '2027-03-31' }],
  // The July LCC minutes identify the current base. Hold the last published figure
  // until the 2027 adjustment's effective date is confirmed.
  [
    'https://www.ksrevisor.gov/docs/LCC_Packet20260817/Item%201%20PROPOSED%20MINUTES%20July%2030,%202026.pdf',
    {
      from: '2026-07-30',
      through: '2026-12-31',
      holdThrough: '2027-03-31',
      series: 'ks-legislature',
    },
  ],
  // Kentucky Acts 2026, ch. 183, Part I, and the Court of Justice FY2027 column.
  [
    'https://www.kycourts.gov/Courts/Pages/Judicial_Salaries.aspx',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
  [KY_CLERKS_FY27, { from: '2026-07-01', through: '2027-06-30' }],
  // Michigan House Fiscal Agency, November 2026 Fiscal Snapshot.
  [MI_SALARY_ISSUE, { from: '2026-10-01', through: '2027-09-30' }],
  // Michigan Public Act 21 of 2026, Article 3, § 351 (FY 2026-27 Department of Education appropriations).
  [MI_SBE_FY27, { from: '2026-10-01', through: '2027-09-30' }],
  // Mich. Const. 1963, art. IV, § 12: previously approved SOCC legislator salaries continue
  // in effect for 2027–2028 unless both chambers approve a new determination by concurrent resolution.
  [
    'https://www.legislature.mi.gov/documents/2025-2026/michiganmanual/2025-MM-P0129-p0137.pdf',
    { from: '2025-01-01', through: '2028-12-31' },
  ],
  // Missouri Register, December 1, 2026, Appendices D and E, FY27.
  [
    'https://www.sos.mo.gov/CMSImages/AdRules/moreg/2026/v51n23Dec1/v51n23.pdf',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
  // OK 20 O.S. § 92.1A, version 2(1)-(2), confirmed by the Board on
  // Judicial Compensation (September 2025, p. 15) and 2026 SB 1174.
  // Limit this check to the district judge citation, leaving other title 20
  // provisions with their own applicability.
  [
    'https://oklegislature.gov/OK_Statutes/CompleteTitles/os20.pdf#page=656',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
  // New Mexico Judicial Branch, FY2027 Judicial Officer Compensation.
  [
    'https://humanresources.nmcourts.gov/wp-content/uploads/sites/63/2026/05/Judges-Job-Classification-and-Pay-Schedule-FY2027-1.pdf',
    { from: '2026-07-04', through: '2027-06-30' },
  ],
  // N.M. Const. art. IV, sec. 10: revisit pay in 2029, when the Fifty-Ninth
  // Legislature is seated. Per diem and mileage are separate reimbursements.
  [
    'https://www.nmlegis.gov/Publications/New_Mexico_State_Government/Constitutional_Amendment/Constitutional_Amendments_2026.pdf',
    { from: '2026-11-03', through: '2028-12-31' },
  ],
  // NC S.L. 2026-41 §§ 41.6–41.7. Recheck at the next fiscal year.
  // The executive schedule in § 41.4 uses the HTML edition separately.
  [NC_SALARY_ISSUE, { from: '2026-07-01', through: '2027-06-30' }],
  // N.H. Const. pt. II, art. 15. The two-year term begins on Organization Day.
  // Require the salary clause, and recheck before the next general election.
  [
    'https://gc.nh.gov/orientation/documents/Legislator%20Mileage%20Reimbursement%20Policy.pdf',
    { from: '2026-12-02', through: '2028-11-06', series: 'nh-legislature' },
  ],
  // N.D.C.C. § 54-03-20(7)(a). Require grounded monthly compensation,
  // and recheck the amount at the next biennial appropriation boundary.
  [
    'https://ndlegis.gov/cencode/t54c03.pdf',
    { from: '2026-07-01', through: '2027-06-30', series: 'nd-legislature' },
  ],
  // New York UCS-360, April 1, 2026 column. Review at the next fiscal year.
  [
    'https://www.osc.ny.gov/state-agencies/payroll-bulletins/unified-court-system/ucs-360-april-2026-salary-increase-judges-justices-and-new-york-city',
    { from: '2026-04-01', through: '2027-03-31' },
  ],
  // Wisconsin Compensation Plan B 2.01. The June 28, 2026 judicial rates
  // apply across the courts when a new justice takes office (Wis. Const.
  // art. IV, sec. 26). The new Supreme Court term began on August 1.
  [
    'https://dpm.wi.gov/Documents/BCER/Compensation/Section%20B.pdf#page=3',
    { from: '2026-08-01', through: '2027-06-30' },
  ],
  // B 2.04. The rate is fixed before the four-year DA term and survives
  // a vacancy (Wis. Stat. 978.01(1), 978.12(1)(a)).
  [
    'https://dpm.wi.gov/Documents/BCER/Compensation/Section%20B.pdf#page=5',
    { from: '2025-01-06', through: '2028-12-31' },
  ],
  // B 2.03. Constitutional officers retain the rate for their term. The
  // superintendent has a different term and is outside this series.
  [
    'https://dpm.wi.gov/Documents/BCER/Compensation/Section_B_23-25.pdf#page=4',
    { from: '2023-01-02', through: '2027-01-03', series: 'wi-constitutional' },
  ],
  [
    'https://dpm.wi.gov/Documents/BCER/Compensation/Section%20B.pdf#page=4',
    { from: '2027-01-04', through: '2031-01-05', series: 'wi-constitutional' },
  ],
  // Wisconsin Compensation Plan B 2.02(1): a raise applies to both chambers
  // only at the start of the next Assembly term, including returning senators.
  [
    'https://dpm.wi.gov/Documents/BCER/Compensation/Section_B_23-25.pdf',
    { from: '2025-01-06', through: '2027-01-03', series: 'wi-legislature' },
  ],
  [
    'https://dpm.wi.gov/Documents/BCER/Compensation/Section%20B.pdf',
    { from: '2027-01-04', through: '2028-12-31', series: 'wi-legislature' },
  ],
  // RCW 43.03.012(3): the commission's July 2027 column is still a proposal.
  [
    'https://app.leg.wa.gov/RCW/default.aspx?cite=43.03.012',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
  [OHIO_JUDICIAL_CHART, { from: '2026-01-01', through: '2029-12-31' }],
  // Texas LBB, Financing the Judiciary in Texas, figure 34, first tier.
  [
    'https://www.lbb.texas.gov/Documents/Publications/Primer/9394_Financing_the_Judiciary.pdf',
    { from: '2025-09-01', through: '2027-08-31' },
  ],
  // Texas 2026–27 General Appropriations Act, IV-36, Strategy A.1.1.
  [
    'https://www.txcourts.gov/media/1460947/judicial-salaries-effective-september-2025-updated-7-24-25.pdf',
    { from: '2025-09-01', through: '2027-08-31' },
  ],
  // Maine's 133rd Legislature convened December 2. Section 2 of title 3
  // adjusts the rate each December 1. The second year is only an estimate.
  ['https://legislature.maine.gov/doc/12758', { from: '2026-12-02', through: '2027-11-30' }],
  [
    'https://www.flsenate.gov/Session/Bill/2026E/5001E/BillText/er/HTML',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
  [
    'https://www.scstatehouse.gov/sess126_2025-2026/appropriations2026/tap1a',
    { from: '2026-07-01', through: '2027-06-30' },
  ],
  [
    'https://www.cga.ct.gov/2025/rpt/pdf/2025-R-0151.pdf',
    { from: '2025-01-08', through: '2027-01-05', series: 'ct-legislature' },
  ],
  [
    'https://www.cga.ct.gov/hr/legislators/salary.asp',
    { from: '2027-01-06', through: '2029-01-02', series: 'ct-legislature' },
  ],
]);

// Daily salaries do not establish an annual amount or a fee basis. Match
// the exact source and chamber state. Recheck the Wyoming statute next
// cycle. Utah's report labels the higher 2027 amount as a recommendation.
const DAILY_MEMBER_RATES = new Map<
  string,
  {
    state: string;
    cents: number;
    from: string;
    through: string;
    holdThrough?: string;
    phrase: string;
  }
>([
  [
    'https://wyoleg.gov/statutes/compress/title28.pdf',
    {
      state: 'WY',
      cents: 15_000,
      phrase: '($150.00) per day as salary',
      from: '2026-01-01',
      through: '2027-12-31',
    },
  ],
  [
    'https://le.utah.gov/interim/2026/pdf/00000488.pdf',
    {
      state: 'UT',
      cents: 30_100,
      phrase: 'daily salary of $301 per day for all authorized legislative days',
      from: '2026-01-01',
      through: '2026-12-31',
      holdThrough: '2027-03-31',
    },
  ],
]);

export function matchesLegislativePeriod(
  state: string,
  pay: { kind?: string; period: string; amount_cents: number; source_url: string; quote: string },
): boolean {
  if (pay.source_url === MA_SENATE_AGGREGATE)
    return (
      state === 'MA' &&
      pay.kind === 'salary' &&
      pay.period === 'year' &&
      pay.amount_cents === MA_SENATE_CENTS &&
      pay.quote === MA_SENATE_QUOTE
    );
  const rate = DAILY_MEMBER_RATES.get(pay.source_url);
  if (!rate) return pay.period !== 'day';
  return (
    pay.period === 'day' &&
    rate.state === state &&
    pay.amount_cents === rate.cents &&
    pay.quote.includes(rate.phrase)
  );
}

/** A future salary needs a separately dated source that starts after the first ends. */
export function followsPaySchedule(current: string, next: string): boolean {
  const a = SCHEDULES.get(current);
  const b = SCHEDULES.get(next);
  return (
    a?.series !== undefined &&
    b !== undefined &&
    b.series === a.series &&
    a.through !== null &&
    a.through < b.from
  );
}

// A transition can be the first single rate applicable across a chamber.
// It needs proof even when there was no uniform amount to put in pay before it.
export function hasSalarySeries(source: string): boolean {
  // The Florida report is shared with counties, so it cannot have one URL-wide period.
  return source === FL_EDR_FY27 || SCHEDULES.get(source)?.series !== undefined;
}

/** A daily recheck of a salary schedule cannot extend the period it covers. */
export function payInForce(
  source: string | null | undefined,
  today: string,
  officeType?: string,
): boolean {
  if (
    source?.startsWith('https://' + MA_COMPTROLLER_HOST + '/') &&
    (source !== MA_SENATE_AGGREGATE || officeType !== 'state-senate')
  )
    return false;
  // West Virginia county boards may vote a lower meeting rate. Older
  // templates and cached offices treated the conditional limit as pay.
  // Only the independently verified pay_max evidence can use this rule.
  if (source === 'https://code.wvlegislature.gov/18-5-4/') return false;
  // Older Kentucky templates assigned the optional meeting-day allowance to
  // every meeting. Never restore that amount from cached S03 or S04 outputs.
  // The statute-specific ceiling uses a separate pay_max proof.
  if (source === 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=49406') return false;
  if (source === WA_ADJUSTMENT) return servicePeriod(today);
  if (source === FL_EDR_FY27) return countyCacheInForce(source, undefined, officeType, today);
  const daily = source ? DAILY_MEMBER_RATES.get(source) : undefined;
  if (daily) {
    const effectiveEnd = daily.holdThrough ?? daily.through;
    return (
      (officeType === 'state-house' || officeType === 'state-senate') &&
      daily.from <= today &&
      today <= effectiveEnd
    );
  }
  if (source === GA_FY27) {
    if (officeType === 'district-attorney') {
      if (today < '2027-01-01') return false;
    } else if (officeType !== 'trial-judge' && officeType !== 'state-appellate-judge') return false;
  }
  const period = source ? SCHEDULES.get(source) : undefined;
  if (period === undefined) return true;
  if (today < period.from) return false;
  if (period.through === null || today <= period.through) return true;
  if (period.holdThrough !== undefined && today <= period.holdThrough) {
    if (period.series !== undefined) {
      for (const [otherUrl, other] of SCHEDULES) {
        if (
          otherUrl !== source &&
          other.series === period.series &&
          other.from <= today &&
          (other.through === null || today <= other.through)
        ) {
          return false;
        }
      }
    }
    return true;
  }
  return false;
}

const OHIO_COUNTY_PAY = new Set([
  'https://codes.ohio.gov/ohio-revised-code/section-325.18',
  'https://codes.ohio.gov/ohio-revised-code/section-325.18/12-27-2018',
]);

// An annual or daily ceiling has its own lifetime. Never use a ceiling
// as the source of a salary or expire an unrelated local rate with it.
export function maximumInForce(url: string | null | undefined, today: string): boolean {
  if (url === WA_ADJUSTMENT) return servicePeriod(today);
  const issue = url ? riIssues.get(url) : undefined;
  return !issue || (today >= issue.from && today <= issue.through);
}

/** A reused stage may still have last year's amount from a multi-year chart. */
export function cachedPayInForce(
  meta:
    | { source_url: string | null; quote: string | null; rule_citation?: string | undefined }
    | undefined,
  today: string,
  annual: number | null,
  officeType?: string,
): boolean {
  if (
    meta?.source_url &&
    !countyCacheInForce(meta.source_url, meta.rule_citation, officeType, today)
  )
    return false;
  if (meta?.source_url && riIssues.has(meta.source_url))
    return (
      annual !== null &&
      annual === riRate(meta.source_url, meta.quote, officeType, undefined, false) &&
      payInForce(meta.source_url, today, officeType)
    );
  // Two columns on the same NHAC page. A cached amount also needs its year.
  if (meta?.source_url === NH_CURRENT || meta?.source_url === NH_NEXT)
    return nhSurveys.some(
      (issue) =>
        issue.url === meta.source_url &&
        today >= issue.from &&
        today <= issue.through &&
        meta.quote?.startsWith(nhCredit + issue.edition + ' salary, ') === true,
    );
  if (meta?.source_url === MA_SENATE_AGGREGATE)
    return (
      annual === MA_SENATE_CENTS &&
      meta.quote === MA_SENATE_QUOTE &&
      payInForce(meta.source_url, today, officeType)
    );
  // Reject pre-correction rows that had no salary year as well as prior terms.
  if (meta?.source_url && OHIO_COUNTY_PAY.has(meta.source_url) && today >= '2026-01-01') {
    if (
      today >= '2027-03-08' &&
      today <= '2027-12-31' &&
      meta.rule_citation?.includes('R.C. 325.03,') === true &&
      meta.source_url === 'https://codes.ohio.gov/ohio-revised-code/section-325.18/12-27-2018'
    ) {
      return false;
    }
    return (
      today <= '2029-12-31' &&
      meta.rule_citation?.startsWith('Ohio county base ' + today.slice(0, 4) + ',') === true
    );
  }
  if (
    meta?.source_url === MD_CALVERT_BOARD &&
    (officeType !== 'school-board' || annual !== 550_000)
  )
    return false;
  if (meta?.source_url && isWestVirginiaCourt(meta.source_url)) {
    return (
      annual !== null &&
      annual === westVirginiaSalary(meta.source_url, meta.quote, today, officeType)?.amount
    );
  }
  if (meta?.source_url === MS_JUDICIAL)
    return (
      annual !== null && annual === mississippiSalary(meta.quote, today, officeType)?.min_cents
    );
  if (meta?.source_url === VT_SALARIES) return vermontPayInForce(meta, today, annual);
  if (meta?.source_url === PA_EXECUTIVES) {
    return annual !== null && annual === pennsylvaniaSalary(meta.quote, today, officeType);
  }
  if (meta?.source_url === ARIZONA_PAY) {
    return annual !== null && annual === arizonaSalary(meta.quote, today, officeType);
  }
  if (meta?.source_url === NE_COURTS) {
    return (
      annual !== null &&
      payInForce(NE_COURTS, today, officeType) &&
      annual === nebraskaSalary(meta.quote, officeType, meta.rule_citation)
    );
  }
  if (meta?.source_url === OHIO_JUDICIAL_CHART) {
    return annual !== null && annual === ohioJudicialSalary(meta.quote, today);
  }
  if (meta?.source_url === OHIO_LEGISLATURE_STATUTE) {
    return (
      annual !== null && annual === ohioLegislatorSalary(meta.quote, today, officeType)?.amount
    );
  }
  if (meta?.source_url === OHIO_EXECUTIVE_STATUTE) {
    return ohioExecutiveCachedInForce(meta, today, annual, officeType);
  }
  // Legacy cached Nevada Supreme Court rows that predate the subsection fragment.
  if (meta?.source_url === 'https://www.leg.state.nv.us/NRS/NRS-002.html') {
    if (meta.quote?.includes('January 2027')) return today >= '2026-01-01' && today <= '2027-03-31';
    if (meta.quote?.includes('January 2029')) return today >= '2026-01-01' && today <= '2028-12-31';
  }
  return payInForce(meta?.source_url, today, officeType);
}

/**
 * A single office reference serves multiple election years. A dated rate cannot
 * establish the salary on the July 1 before qualifying (Fla. Stat. §§ 99.092, 105.031)
 * or for a full legislative term (S.C. Code § 7-11-15(B)).
 */
export function payForRules(
  cents: number | null,
  source: string | null | undefined,
): number | null {
  return source &&
    (DAILY_MEMBER_RATES.has(source) ||
      SCHEDULES.has(source) ||
      isWestVirginiaCourt(source) ||
      OHIO_COUNTY_PAY.has(source) ||
      floridaFiscalPay(source))
    ? null
    : cents;
}
