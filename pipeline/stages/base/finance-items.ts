// The item codes of the Census Bureau's government finance Individual Unit Files, each placed by
// the Government Finance and Employment Classification Manual (PIPE-budgets, D-942 O-H). The
// manual's words, from its 2006 edition:
//
// Section 5.1: "Expenditure includes all amounts of money paid out by a government during its
// fiscal year – net of recoveries and other correcting transactions – other than for retirement of
// debt, purchase of investment securities, extension of loans, and agency or private trust
// transactions."
//
// Section 5.2.2: "Total expenditure / Direct expenditure / Current operations (E) / Interest on
// debt (I) / Assistance and Subsidies (J) / Insurance benefits and repayments (X,Y) / Capital
// outlay (F, G, K) / Intergovernmental expenditure (L, M, Q, S)". The first letter of a code is
// its object (Chart 5.A); the two digits that follow are its function.
//
// Section 5.2.2.1: "Direct expenditure comprises all final expenditures paid to current employees,
// former employees (retirees) and to private sector entities outside of the government itself
// (e.g. all expenditure other than intergovernmental expenditure)."
//
// Section 5.2.2.2: "Intergovernmental expenditure is defined as amounts paid to other governments
// for performance of specific functions or for general financial support."
//
// Section 5.3.4: "Social insurance trust expenditure consists of social insurance payments to
// beneficiaries, public employee retirement annuities and other benefits, and withdrawals of
// insurance or employee retirement contributions." The Y object also holds the systems' revenue
// and cash and security holdings; only its benefit payments (Y05, Y06, Y14, Y53) are expenditure.
//
// Every other object (A, B, C, D current charges and intergovernmental revenue, T taxes, U
// miscellaneous revenue, the U and V debt codes) is not expenditure. The short title after each
// group is the unit file documentation's "Item Codes and Short Descriptions"; E27, F27 and M27 are
// in the data but not in that list, and are placed by their object letter.

/** Where an item code's amount counts (section 5.2.2). */
export type FinanceGroup = 'direct_expenditure' | 'intergovernmental_expenditure' | 'other';

/** The manual the classification follows. */
export const FINANCE_MANUAL_URL =
  'https://www2.census.gov/govs/pubs/classification/2006_classification_manual.pdf';

/** The `rule_citation` of a computed total expenditure. */
export const TOTAL_EXPENDITURE_CITATION =
  'Government Finance and Employment Classification Manual (2006), section 5.2.2 and Chart 5.A';

/** Every item code of the 2022 unit file (the 2023 and 2024 files hold the same 211 codes). */
export const GOV_FINANCE_ITEMS: Readonly<
  Record<string, { readonly group: FinanceGroup; readonly manual: string }>
> = Object.freeze({
  '19U': { group: 'other', manual: 'Not expenditure: debt (section 5.1). Beg LT Debt O/S NEC' },
  '29U': { group: 'other', manual: 'Not expenditure: debt (section 5.1). LTD ISS-Unsp-Other NEC' },
  '39U': { group: 'other', manual: 'Not expenditure: debt (section 5.1). LTD Ret-Unsp-Other NEC' },
  '49U': {
    group: 'other',
    manual: 'Not expenditure: debt (section 5.1). LTD Debt O/S-Unsp-Other NEC',
  },
  '61V': {
    group: 'other',
    manual: 'Not expenditure: debt (section 5.1). Short Term Debt O/S-Beginning',
  },
  '64V': {
    group: 'other',
    manual: 'Not expenditure: debt (section 5.1). Short Term Debt O/S-End of FY',
  },
  A01: { group: 'other', manual: 'Not expenditure: revenue. Air Transportation Charges' },
  A03: { group: 'other', manual: 'Not expenditure: revenue. Misc Comrcial Act NEC Charges' },
  A09: { group: 'other', manual: 'Not expenditure: revenue. Elem Sec Ed Sch Lunch Charges' },
  A10: {
    group: 'other',
    manual: 'Not expenditure: revenue. Elem Sec Educ Tuition and Transportation Charges',
  },
  A12: { group: 'other', manual: 'Not expenditure: revenue. Elem Sec Educ NEC Charges' },
  A16: { group: 'other', manual: 'Not expenditure: revenue. Higher Educ Auxiliary Charges' },
  A18: { group: 'other', manual: 'Not expenditure: revenue. Higher Educ Tuition Charges' },
  A21: { group: 'other', manual: 'Not expenditure: revenue. Education Other State Charges NEC' },
  A36: { group: 'other', manual: 'Not expenditure: revenue. Hospital Charges' },
  A44: { group: 'other', manual: 'Not expenditure: revenue. Regular Highway Charges' },
  A45: { group: 'other', manual: 'Not expenditure: revenue. Toll Highway Charges' },
  A50: { group: 'other', manual: 'Not expenditure: revenue. Housing & Comm Dev Charges' },
  A59: { group: 'other', manual: 'Not expenditure: revenue. Nat Resources NEC Charges' },
  A60: { group: 'other', manual: 'Not expenditure: revenue. Parking Facilities Charges' },
  A61: { group: 'other', manual: 'Not expenditure: revenue. Parks & Recreation Charges' },
  A80: { group: 'other', manual: 'Not expenditure: revenue. Sewerage Charges' },
  A81: { group: 'other', manual: 'Not expenditure: revenue. Solid Waste Charges' },
  A87: { group: 'other', manual: 'Not expenditure: revenue. Water Trans & Terminal Charges' },
  A89: { group: 'other', manual: 'Not expenditure: revenue. All Other NEC Charges' },
  A90: { group: 'other', manual: 'Not expenditure: revenue. Liquor Stores Revenue' },
  A91: { group: 'other', manual: 'Not expenditure: revenue. Water Utilities Revenue' },
  A92: { group: 'other', manual: 'Not expenditure: revenue. Electric Utilities Revenue' },
  A93: { group: 'other', manual: 'Not expenditure: revenue. Gas Utilities Revenue' },
  A94: { group: 'other', manual: 'Not expenditure: revenue. Transit Utilities Revenue' },
  B01: { group: 'other', manual: 'Not expenditure: revenue. Federal IG Air Transportation' },
  B21: { group: 'other', manual: 'Not expenditure: revenue. Federal IG Education' },
  B22: { group: 'other', manual: 'Not expenditure: revenue. Federal IG Emp Security Admin 1/' },
  B30: { group: 'other', manual: 'Not expenditure: revenue. Federal IG General Support' },
  B42: { group: 'other', manual: 'Not expenditure: revenue. Federal IG Health & Hospitals' },
  B46: { group: 'other', manual: 'Not expenditure: revenue. Federal IG Highways' },
  B50: { group: 'other', manual: 'Not expenditure: revenue. Fed IG Housing & Comm Dev' },
  B59: { group: 'other', manual: 'Not expenditure: revenue. Fed IG Other Natural Resources' },
  B79: { group: 'other', manual: 'Not expenditure: revenue. Fed IG Public Welfare' },
  B80: { group: 'other', manual: 'Not expenditure: revenue. Federal IG Sewerage' },
  B89: { group: 'other', manual: 'Not expenditure: revenue. Federal IG Other' },
  C89: { group: 'other', manual: 'Not expenditure: revenue. State IG Other' },
  D11: {
    group: 'other',
    manual: 'Not expenditure: revenue. School Intergovernmental - Interschool System',
  },
  D21: { group: 'other', manual: 'Not expenditure: revenue. Local IG Education' },
  D30: { group: 'other', manual: 'Not expenditure: revenue. Local IG General Support' },
  D42: { group: 'other', manual: 'Not expenditure: revenue. Local IG Health & Hospitals' },
  D46: { group: 'other', manual: 'Not expenditure: revenue. Local IG Highways' },
  D50: { group: 'other', manual: 'Not expenditure: revenue. Local IG Housing & Comm Dev' },
  D79: { group: 'other', manual: 'Not expenditure: revenue. Local IG Public Welfare' },
  D80: { group: 'other', manual: 'Not expenditure: revenue. Local IG Sewerage' },
  D89: { group: 'other', manual: 'Not expenditure: revenue. Local IG Other' },
  E01: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Air Trans Current Operation',
  },
  E03: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Misc Comm Act-Current Oper',
  },
  E04: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Correction Insts-Current Oper',
  },
  E05: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Correction NEC-Current Oper',
  },
  E12: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Elem Sec Educ-Current Oper',
  },
  E16: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Higher Education-Aux-Cur Oper',
  },
  E18: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Higher Educ Current Operation',
  },
  E21: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). State Education-NEC-Current Oper',
  },
  E22: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Employment Sec Admin-Cur Op 1/',
  },
  E23: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Financial Adm-Curr Operation',
  },
  E24: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Local Fire Protection Curr Operation',
  },
  E25: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Judicial-Current Operation',
  },
  E27: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). function 27, not in the documentation item list',
  },
  E29: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Central Staff-Curr Operation',
  },
  E31: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). General Public Bldg-Curr Oper',
  },
  E32: { group: 'direct_expenditure', manual: 'Current operations (E). Health-Current Operation' },
  E36: { group: 'direct_expenditure', manual: 'Current operations (E). Hospitals-Current Oper' },
  E44: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Regular Highways-Current Oper',
  },
  E45: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Toll Highways-Current Oper',
  },
  E50: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Housing & Comm Dev-Curr Oper',
  },
  E52: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Libraries-Current Operation',
  },
  E59: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Natural Resources NEC-Cur Op',
  },
  E60: { group: 'direct_expenditure', manual: 'Current operations (E). Parking-Current Operation' },
  E61: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Parks & Rec-Current Operation',
  },
  E62: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Police Protection-Current Oper',
  },
  E66: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Protective Inspection-Curr Op',
  },
  E77: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Welfare Insts-Curr Operation',
  },
  E79: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Welfare NEC-Current Operation',
  },
  E80: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Sewerage-Current Operation',
  },
  E81: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Solid Waste Mgt - Current Oper',
  },
  E85: {
    group: 'direct_expenditure',
    manual: "Current operations (E). State Veterans' Assistance-Current Op",
  },
  E87: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Water Transport-Current Oper',
  },
  E89: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). General NEC-Current Operation',
  },
  E90: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Liquor Stores-Current Oper',
  },
  E91: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Water Utilities-Current Oper',
  },
  E92: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Electric Utilities-Current Op',
  },
  E93: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Gas Utilities-Current Oper',
  },
  E94: {
    group: 'direct_expenditure',
    manual: 'Current operations (E). Transit Utilities-Current Op',
  },
  F01: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Air Trans Construction',
  },
  F03: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Misc Comm Act-Construction',
  },
  F04: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Correction Insts-Construction',
  },
  F05: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Correction-NEC-Construction',
  },
  F12: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Elem Sec Educ-Construction',
  },
  F16: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Higher Education-Aux-Constr',
  },
  F18: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Higher Educ Construction',
  },
  F21: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). State Education-NEC-Construction',
  },
  F22: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Employment Sec Adm-Const',
  },
  F23: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Financial Adm-Construction',
  },
  F24: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Local Fire Protection Construction',
  },
  F25: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Judicial-Construction',
  },
  F27: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). function 27, not in the documentation item list',
  },
  F29: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Central Staff-Construction',
  },
  F31: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). General Public Bldg-Constr',
  },
  F32: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Health-Construction',
  },
  F36: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Hospitals-Construction',
  },
  F44: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Regular Highways-Construction',
  },
  F45: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Toll Highways-Construction',
  },
  F50: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Housing & Comm Dev-Constr',
  },
  F52: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Libraries-Construction',
  },
  F59: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Natural Resources NEC-Constr',
  },
  F60: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Parking-Construction',
  },
  F61: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Parks & Rec-Construction',
  },
  F62: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Police Protection-Construction',
  },
  F66: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Protective Inspection-Constr',
  },
  F77: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Welfare Insts-Construction',
  },
  F79: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Welfare NEC-Construction',
  },
  F80: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Sewerage-Construction',
  },
  F81: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Solid Waste Mgt-Construction',
  },
  F85: {
    group: 'direct_expenditure',
    manual: "Capital outlay, construction (F). State Veterans' Assistance-Construction",
  },
  F87: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Water Transport-Construction',
  },
  F89: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). General NEC-Construction',
  },
  F90: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Liquor Stores-Construction',
  },
  F91: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Water Utilities-Construction',
  },
  F92: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Electric Utilities-Constr',
  },
  F93: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Gas Utilities-Construction',
  },
  F94: {
    group: 'direct_expenditure',
    manual: 'Capital outlay, construction (F). Transit Utilities-Construction',
  },
  I89: { group: 'direct_expenditure', manual: 'Interest on debt (I). General Interest on Debt' },
  I91: { group: 'direct_expenditure', manual: 'Interest on debt (I). Water Utilities-Interest' },
  I92: { group: 'direct_expenditure', manual: 'Interest on debt (I). Electric Utilities-Interest' },
  I93: {
    group: 'direct_expenditure',
    manual: 'Interest on debt (I). Gas Utilities-Interest on Debt',
  },
  I94: { group: 'direct_expenditure', manual: 'Interest on debt (I). Transit Utilities-Interest' },
  J19: {
    group: 'direct_expenditure',
    manual: 'Assistance and subsidies (J). Scholarships & Other Subsidies',
  },
  L89: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to state governments (L). General NEC-IG to State',
  },
  M01: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Air Trans IG to Local NEC',
  },
  M04: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to local governments (M). Correctional Instituions IG to Local',
  },
  M05: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to local governments (M). Correction-NEC-IG to Local NEC',
  },
  M12: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to local governments (M). Elem Sec Educ-IG to Local NEC',
  },
  M18: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Higher Educ IG to Local NEC',
  },
  M21: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to local governments (M). State Education-NEC-IG to Local NEC',
  },
  M23: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Financial Adm-IG-Local NEC',
  },
  M25: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Judicial-IG to Local NEC',
  },
  M27: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to local governments (M). function 27, not in the documentation item list',
  },
  M29: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to local governments (M). Central Staff-IG to Local NEC',
  },
  M30: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). General Support-IG-Local NEC',
  },
  M32: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Health-IG to Local NEC',
  },
  M36: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Hospitals-IG to Local',
  },
  M44: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to local governments (M). Regular Highways-IG-Local Nec',
  },
  M50: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to local governments (M). Housing & Comm Dev-IG-Loc NEC',
  },
  M52: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Libraries-IG to Local NEC',
  },
  M59: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Natural Rec NEC-IG-Local NEC',
  },
  M61: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Parks & Rec-IG to Local NEC',
  },
  M62: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to local governments (M). Police Protect-IG to Local NEC',
  },
  M66: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Protective Insp-IG-Local Nec',
  },
  M79: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Welfare NEC-IG to Local NEC',
  },
  M80: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Sewerage-IG to Local NEC',
  },
  M81: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to local governments (M). Solid Waste Mgt-IG to Locl NEC',
  },
  M87: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). Water Transport-IG-Local NEC',
  },
  M89: {
    group: 'intergovernmental_expenditure',
    manual: 'Intergovernmental expenditure, to local governments (M). General NEC-IG-Local NEC',
  },
  Q12: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to independent school districts (Q). Elem Sec Educ-State IG to Sch Dists (Was this ever decided?)',
  },
  Q18: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to independent school districts (Q). Higher Educ State IG to Sch Dists',
  },
  S89: {
    group: 'intergovernmental_expenditure',
    manual:
      'Intergovernmental expenditure, to the federal government (S). General NEC-IG to Federal',
  },
  T01: { group: 'other', manual: 'Not expenditure: revenue. Property Tax' },
  T09: { group: 'other', manual: 'Not expenditure: revenue. Total General Sales Taxes' },
  T10: { group: 'other', manual: 'Not expenditure: revenue. Alcoholic Beverage Sales Tax' },
  T11: { group: 'other', manual: 'Not expenditure: revenue. Amusement Tax' },
  T12: { group: 'other', manual: 'Not expenditure: revenue. Insurance Premium Tax' },
  T13: { group: 'other', manual: 'Not expenditure: revenue. Motor Fuels Sales Tax' },
  T14: { group: 'other', manual: 'Not expenditure: revenue. Parimutuels Tax' },
  T15: { group: 'other', manual: 'Not expenditure: revenue. Public Utilities Tax' },
  T16: { group: 'other', manual: 'Not expenditure: revenue. Tobacco Sales Tax' },
  T19: { group: 'other', manual: 'Not expenditure: revenue. Other Selective Sales Taxes' },
  T20: { group: 'other', manual: 'Not expenditure: revenue. Alcoholic Beverage License Tax' },
  T21: { group: 'other', manual: 'Not expenditure: revenue. Amusement License Tax' },
  T22: { group: 'other', manual: 'Not expenditure: revenue. Corporation License Tax' },
  T23: { group: 'other', manual: 'Not expenditure: revenue. Hunting & Fishing License' },
  T24: { group: 'other', manual: 'Not expenditure: revenue. Motor Vehicle License' },
  T25: { group: 'other', manual: 'Not expenditure: revenue. Motor Vehicle Operators Lic' },
  T27: { group: 'other', manual: 'Not expenditure: revenue. Public Utility License Tax' },
  T28: { group: 'other', manual: 'Not expenditure: revenue. Occup & Business License, NEC' },
  T29: { group: 'other', manual: 'Not expenditure: revenue. Other License Tax' },
  T40: { group: 'other', manual: 'Not expenditure: revenue. Indiv Income Tax' },
  T41: { group: 'other', manual: 'Not expenditure: revenue. Corporation Net Income Tax' },
  T50: { group: 'other', manual: 'Not expenditure: revenue. Death & Gift Tax' },
  T51: { group: 'other', manual: 'Not expenditure: revenue. Documentary & Stock Trans Tax' },
  T53: { group: 'other', manual: 'Not expenditure: revenue. Severance Tax' },
  T99: { group: 'other', manual: 'Not expenditure: revenue. Taxes, NEC' },
  U01: { group: 'other', manual: 'Not expenditure: revenue. Special Assessments' },
  U11: { group: 'other', manual: 'Not expenditure: revenue. Sale of Property 2/' },
  U20: { group: 'other', manual: 'Not expenditure: revenue. Interest Earnings' },
  U30: { group: 'other', manual: 'Not expenditure: revenue. Fines & Forfeits' },
  U40: { group: 'other', manual: 'Not expenditure: revenue. Rents' },
  U41: { group: 'other', manual: 'Not expenditure: revenue. Royalties' },
  U50: { group: 'other', manual: 'Not expenditure: revenue. Donations From Private Sources' },
  U95: { group: 'other', manual: 'Not expenditure: revenue. Net Lottery Revenue' },
  U99: { group: 'other', manual: 'Not expenditure: revenue. Misc General Revenue NEC' },
  Y01: {
    group: 'other',
    manual:
      'Not expenditure: insurance trust revenue or holdings (section 5.3.4). Unemployment-Contribution',
  },
  Y02: {
    group: 'other',
    manual:
      'Not expenditure: insurance trust revenue or holdings (section 5.3.4). Unemployment-Interest Revenue',
  },
  Y04: {
    group: 'other',
    manual:
      'Not expenditure: insurance trust revenue or holdings (section 5.3.4). Unemployment-Federal Advances',
  },
  Y05: {
    group: 'direct_expenditure',
    manual:
      'Insurance benefits and repayments (Y), a benefit payment (section 5.3.4). Unemployment-Benefit Payments',
  },
  Y06: {
    group: 'direct_expenditure',
    manual:
      'Insurance benefits and repayments (Y), a benefit payment (section 5.3.4). Unemployment-Ext & Spec Pmts',
  },
  Y07: {
    group: 'other',
    manual:
      'Not expenditure: insurance trust revenue or holdings (section 5.3.4). Unemployment-Bal In US Treas',
  },
  Y08: {
    group: 'other',
    manual:
      'Not expenditure: insurance trust revenue or holdings (section 5.3.4). Unempl-Other Bal-Pos or Neg',
  },
  Y11: {
    group: 'other',
    manual:
      'Not expenditure: insurance trust revenue or holdings (section 5.3.4). Workers Comp-Other Contribs',
  },
  Y12: {
    group: 'other',
    manual:
      'Not expenditure: insurance trust revenue or holdings (section 5.3.4). Workers Comp-Interest Earnings',
  },
  Y14: {
    group: 'direct_expenditure',
    manual:
      'Insurance benefits and repayments (Y), a benefit payment (section 5.3.4). Workers Comp-Benefit Pmts',
  },
  Y21: {
    group: 'other',
    manual:
      "Not expenditure: insurance trust revenue or holdings (section 5.3.4). 'Workers Comp-Cash & Assets",
  },
  Y51: {
    group: 'other',
    manual:
      'Not expenditure: insurance trust revenue or holdings (section 5.3.4). Other In Trst-Other Ctrb',
  },
  Y52: {
    group: 'other',
    manual:
      'Not expenditure: insurance trust revenue or holdings (section 5.3.4). Other In Trust-Interest Rev',
  },
  Y53: {
    group: 'direct_expenditure',
    manual:
      'Insurance benefits and repayments (Y), a benefit payment (section 5.3.4). Other Ins Trst-Benefit Paymts',
  },
  Y61: {
    group: 'other',
    manual:
      'Not expenditure: insurance trust revenue or holdings (section 5.3.4). Other Ins Trust-Cash&Deposits',
  },
});

/** An item code the table lacks: the run writes no budget (the blocking check `finance_item_codes`). */
export class UnknownFinanceItemError extends Error {
  override readonly name = 'UnknownFinanceItemError';

  constructor(code: string) {
    super(`the finance item code ${JSON.stringify(code)} is not classified`);
  }
}

/** The group of `code`; throws UnknownFinanceItemError for a code the table lacks. */
export function financeGroup(code: string): FinanceGroup {
  const found = Object.hasOwn(GOV_FINANCE_ITEMS, code) ? GOV_FINANCE_ITEMS[code] : undefined;
  if (found === undefined) {
    throw new UnknownFinanceItemError(code);
  }
  return found.group;
}

/** A Census government finance 2-digit function code and the local offices associated with it. */
export type FinanceFunctionInfo = {
  readonly label: string;
  readonly relatedOffices: string;
};

/**
 * Census Government Finance function codes (the 2 digits following the object prefix, Classification
 * Manual section 5.2.2) tracked for local government spending by function. Labels describe the
 * government unit's spending on the function, never an individual official's personal office budget.
 */
export const GOV_FINANCE_FUNCTIONS: Readonly<Record<string, FinanceFunctionInfo>> = Object.freeze({
  '01': { label: 'airports', relatedOffices: 'airport board' },
  '04': { label: 'jails and prisons', relatedOffices: 'sheriff or jail administrator' },
  '05': { label: 'other corrections', relatedOffices: 'county board' },
  '23': {
    label: 'financial administration',
    relatedOffices: 'treasurer, auditor, assessor, tax collector',
  },
  '24': { label: 'fire protection', relatedOffices: 'fire board, council' },
  '25': { label: 'courts and legal', relatedOffices: 'judges, court clerk, prosecutor' },
  '29': { label: 'central staff', relatedOffices: 'county board, council, clerk' },
  '31': { label: 'general public buildings', relatedOffices: 'board or council' },
  '32': { label: 'health', relatedOffices: 'county board' },
  '36': { label: 'hospitals', relatedOffices: 'hospital board' },
  '44': { label: 'highways', relatedOffices: 'road commissioner, highway superintendent' },
  '50': { label: 'housing', relatedOffices: 'council' },
  '52': { label: 'libraries', relatedOffices: 'library trustees' },
  '59': {
    label: 'natural resources',
    relatedOffices: 'conservation, drainage or irrigation board',
  },
  '60': { label: 'parking', relatedOffices: 'council' },
  '61': { label: 'parks and recreation', relatedOffices: 'park board, council' },
  '62': {
    label: 'police protection',
    relatedOffices: 'sheriff (county), police jury or council (city)',
  },
  '66': { label: 'inspection and regulation', relatedOffices: 'council' },
  '79': { label: 'public welfare', relatedOffices: 'county board, township trustee' },
  '80': { label: 'sewerage', relatedOffices: 'sewer board, council' },
  '81': { label: 'solid waste', relatedOffices: 'board or council' },
  '87': { label: 'ports', relatedOffices: 'port commission' },
  '91': { label: 'water supply', relatedOffices: 'water board, council' },
  '92': { label: 'electric power', relatedOffices: 'public utility board' },
  '93': { label: 'gas supply', relatedOffices: 'public utility board' },
  '94': { label: 'transit', relatedOffices: 'transit board, council' },
});

const FUNCTION_ITEM = /^[A-Z](\d{2})$/;
const FUNCTION_EXPENDITURE_PREFIXES: ReadonlySet<string> = new Set(['E', 'F', 'G']);

/** Extracts the 2-digit function code from a 3-character Census finance item code, or null for debt codes. */
export function financeFunctionCode(code: string): string | null {
  const match = FUNCTION_ITEM.exec(code);
  return match?.[1] ?? null;
}

/** True when `code` is a current-operations (E) or capital-outlay (F, G) item for a tracked function. */
export function isFunctionExpenditureCode(code: string): boolean {
  const prefix = code[0];
  if (prefix === undefined || !FUNCTION_EXPENDITURE_PREFIXES.has(prefix)) {
    return false;
  }
  const fn = financeFunctionCode(code);
  return fn !== null && Object.hasOwn(GOV_FINANCE_FUNCTIONS, fn);
}
