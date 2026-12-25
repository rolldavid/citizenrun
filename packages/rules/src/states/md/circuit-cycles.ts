// Verified Maryland Circuit Court judge term-end years from the Maryland Manual On-Line
// (Maryland State Archives, `msa.maryland.gov/msa/mdmanual/31cc/html/cccounty.html`).
//
// Each entry maps a circuit court template key to its odd term-end years from 2027 onward and
// the number of sitting judges whose 15-year terms expire in each year (161 judges across all
// 24 jurisdictions). Nine sitting judges with even or past printed term-end years are held out.
// Under Md. Const. art. IV, §§ 3 and 5, each seat stands at the first even-year biennial general
// election after its 15-year term expires (`termEnd + 1`), having been elected 15 years earlier
// (`termEnd - 15`).

export const MD_CIRCUIT_TERM_ENDS: Readonly<Record<string, Readonly<Record<number, number>>>> =
  Object.freeze({
    'circuit-judge-allegany': { 2037: 1 },
    'circuit-judge-anne-arundel': { 2031: 3, 2033: 1, 2035: 4, 2037: 1, 2039: 2, 2041: 2 },
    'circuit-judge-baltimore-city': {
      2027: 2,
      2029: 2,
      2031: 3,
      2033: 5,
      2035: 3,
      2037: 3,
      2039: 6,
      2041: 6,
    },
    'circuit-judge-baltimore-county': { 2029: 2, 2033: 2, 2035: 1, 2037: 4, 2039: 4, 2041: 5 },
    'circuit-judge-calvert': { 2029: 1, 2035: 2 },
    'circuit-judge-caroline': { 2037: 1 },
    'circuit-judge-carroll': { 2029: 1, 2033: 1, 2035: 1, 2037: 1 },
    'circuit-judge-cecil': { 2029: 1, 2039: 1, 2041: 1 },
    'circuit-judge-charles': { 2029: 1, 2033: 2, 2035: 1, 2037: 1 },
    'circuit-judge-dorchester': { 2037: 1 },
    'circuit-judge-frederick': { 2029: 1, 2033: 2, 2037: 1, 2039: 1, 2041: 1 },
    'circuit-judge-garrett': { 2039: 1 },
    'circuit-judge-harford': { 2029: 1, 2031: 1, 2033: 2, 2039: 1 },
    'circuit-judge-howard': { 2027: 1, 2037: 1, 2039: 1, 2041: 1 },
    'circuit-judge-kent': { 2033: 1 },
    'circuit-judge-montgomery': { 2031: 2, 2033: 6, 2035: 3, 2037: 4, 2039: 4, 2041: 4 },
    'circuit-judge-prince-georges': {
      2027: 2,
      2029: 1,
      2031: 2,
      2033: 3,
      2035: 3,
      2037: 1,
      2039: 4,
      2041: 8,
    },
    'circuit-judge-queen-annes': { 2035: 1 },
    'circuit-judge-somerset': { 2033: 1 },
    'circuit-judge-st-marys': { 2035: 1, 2039: 1, 2041: 1 },
    'circuit-judge-talbot': { 2041: 1 },
    'circuit-judge-washington': { 2029: 1, 2031: 1, 2033: 1, 2037: 1, 2039: 1 },
    'circuit-judge-wicomico': { 2029: 1, 2033: 2, 2037: 1 },
    'circuit-judge-worcester': { 2027: 1, 2033: 1, 2041: 1 },
  });
