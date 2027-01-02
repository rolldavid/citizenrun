// Ohio municipalities (cities and villages of 2,000 or more people) confirmed from official 2023
// and 2025 county election results and county board of elections 2027 primary schedules to print
// political party affiliations on municipal ballots (R.C. 3513.01(B)). Places outside this set
// either hold nonpartisan elections by charter or local rule, or have not been confirmed as
// partisan, and therefore must not display party primary tracks.
export const OHIO_PARTISAN_PLACES: ReadonlySet<string> = new Set([
  'census:110716', // Lisbon village
  'census:110749', // Silverton village
  'census:110776', // Struthers
  'census:110810', // Alliance
  'census:110816', // Lordstown village (Trumbull County)
  'census:132444', // Mount Healthy
  'census:132445', // Norwood
  'census:132460', // Logan
  'census:132477', // London
  'census:132525', // Massillon
  'census:132532', // Niles (Trumbull County)
  'census:172284', // Delphos
  'census:172339', // Columbiana
  'census:172346', // Bucyrus
  'census:172348', // Crestline village
  'census:172356', // Brook Park
  'census:172406', // Reynoldsburg
  'census:172431', // Cleves village
  'census:172433', // Greenhills village
  'census:172436', // Reading
  'census:172441', // Findlay
  'census:172519', // Poland village
  'census:172520', // Youngstown
  'census:172603', // Fremont
  'census:172618', // Canton
  'census:172634', // McDonald village (Trumbull County)
  'census:172636', // Warren (Trumbull County)
  'census:186926', // Wellsville village
  'census:191180', // Port Clinton
  'census:191188', // Bowling Green
  'census:193877', // Cambridge
  'census:193879', // Bellevue
  'census:193883', // North Ridgeville
  'census:194842', // Hubbard (Trumbull County)
  'census:194844', // Salem
  'census:194850', // Elyria
  'census:194852', // Fostoria (Hancock/Seneca/Wood Counties)
  'census:194863', // Harrison
  'census:194867', // Parma
  'census:202339', // Newton Falls village (Trumbull County)
  'census:205129', // Sharonville
  'census:205132', // Amherst
  'census:209042', // East Liverpool
  'census:209046', // Rocky River
  'census:209051', // Hilliard
  'census:209056', // Cheviot
  'census:209070', // Newark
  'census:209074', // Lorain
  'census:209100', // Girard (Trumbull County)
]);

/** Newton Falls village (Trumbull County): charter requires nonpartisan/independent candidates to file 90 days before the May primary (February 3, 2027). */
export const OHIO_NEWTON_FALLS_UNIT_KEY = 'census:202339';

/** Trumbull County cities confirmed for the 2027 partisan primary ($45 fee; 50–150 citywide, 25–75 ward signatures). */
export const OHIO_TRUMBULL_PARTISAN_CITIES: ReadonlySet<string> = new Set([
  'census:132532', // Niles
  'census:172636', // Warren
  'census:194842', // Hubbard
  'census:209100', // Girard
]);

/** Trumbull County villages confirmed for the 2027 partisan primary ($30 fee; 50–150 at-large, 25–75 ward signatures). */
export const OHIO_TRUMBULL_PARTISAN_VILLAGES: ReadonlySet<string> = new Set([
  'census:110816', // Lordstown village
  'census:172634', // McDonald village
  'census:202339', // Newton Falls village
]);

export function isOhioPartisanPlace(unitKey: string | null | undefined): boolean {
  return unitKey !== null && unitKey !== undefined && OHIO_PARTISAN_PLACES.has(unitKey);
}
