// The phrase rules of data/power-phrases.yaml and the phrase drafter (PIPE-data-phrases, D-292):
// the seed phrases, the list bounds and the per-phrase rule. Data and pure functions only.

/** The three seed phrases of each power, in order (PIPE-data-phrases). */
export const SEED_PHRASES: Readonly<Record<string, readonly [string, string, string]>> =
  Object.freeze({
    'zoning-land-use': [
      'who approves a data center',
      'who decides what gets built',
      'who decides zoning near me',
    ],
    'rent-tenant-rules': [
      'who can limit rent increases',
      'who sets tenant protections',
      'who decides rent control',
    ],
    'housing-court': [
      'who decides eviction cases',
      'who hears eviction cases',
      'who rules on landlord disputes',
    ],
    'building-energy-codes': [
      'who sets building codes',
      'who sets energy rules for new buildings',
      'who can require solar on new buildings',
    ],
    'utility-rates': [
      'who sets my electric rates',
      'who decides my power bill',
      'who approves utility rate increases',
    ],
    'utility-resource-plans': [
      'who approves new power plants',
      'who decides clean energy plans',
      'who decides if a coal plant closes',
    ],
    'large-load-contracts': [
      'who decides who pays for data center power',
      'who makes data centers pay for grid upgrades',
      'who approves big power contracts',
    ],
    'public-power-governance': [
      'who runs my electric co-op',
      'who sets co-op electric rates',
      'who decides utility shutoffs',
    ],
    'oil-gas-permits': [
      'who approves drilling permits',
      'who regulates oil and gas',
      'who approves pipelines',
    ],
    'state-land-leasing': [
      'who leases public land for drilling',
      'who decides grazing leases',
      'who manages state land',
    ],
    'tax-abatements': [
      'who gives tax breaks to corporations',
      'who approves incentive deals',
      'who decides tax abatements',
    ],
    'school-tax-abatements': [
      'who approves tax breaks that cut school funding',
      'who signs abatement deals that affect schools',
      'who decides school tax breaks',
    ],
    'property-assessment': [
      'who sets my property value',
      'who decides my home assessment',
      'who assesses property for taxes',
    ],
    'assessment-appeals': [
      'who hears property tax appeals',
      'how do I appeal my assessment',
      'who equalizes property values',
    ],
    'property-tax-levy': [
      'who sets my property tax rate',
      'who decides property tax levies',
      'who raises property taxes',
    ],
    'local-wage-labor-standards': [
      'who can raise the local minimum wage',
      'who sets paid sick leave rules',
      'who sets contractor labor standards',
    ],
    'labor-law-enforcement': [
      'who enforces wage theft laws',
      'who enforces labor law',
      'who investigates unpaid wages',
    ],
    'public-employee-bargaining': [
      'who bargains with public workers',
      'who sets pay for city workers',
      'who negotiates teacher contracts',
    ],
    'charging-decisions': [
      'who decides whether to prosecute',
      'who decides what charges to file',
      'who decides to drop charges',
    ],
    'jail-and-patrol': [
      'who runs the county jail',
      'who runs county law enforcement',
      "who is in charge of the sheriff's office",
    ],
    'police-jail-budget': [
      'who sets the police budget',
      'who funds the jail',
      'who oversees the police',
    ],
    'bail-and-sentencing': [
      'who sets bail',
      'who decides sentences',
      'who decides who stays in jail before trial',
    ],
    'public-hospital-governance': [
      'who runs the public hospital',
      'who decides charity care',
      'who governs the hospital district',
    ],
    'public-health-programs': [
      'who funds the health department',
      'who pays for care for the uninsured',
      'who runs public health programs',
    ],
    'insurance-rate-review': [
      'who approves health insurance rates',
      'who regulates insurance companies',
      'who can reject insurance rate hikes',
    ],
    'state-health-law': [
      'who decides Medicaid rules',
      'who can pass single payer in my state',
      'who can create a public option',
    ],
    'federal-legislation': [
      'who votes on Medicare for All',
      'who votes on military aid',
      'who decides federal spending',
    ],
    'school-governance': [
      'who runs my school district',
      'who sets the school budget',
      'who hires the superintendent',
    ],
    'state-education-policy': [
      'who sets statewide school standards',
      'who decides school funding rules',
      'who sets state education policy',
    ],
    'water-supply-rates': [
      'who sets water rates',
      'who decides water use for data centers',
      'who allocates water',
    ],
    'soil-water-conservation': [
      'who runs conservation programs',
      'who protects the watershed',
      'who directs soil and water conservation',
    ],
    'transit-service-fares': [
      'who sets bus fares',
      'who decides transit routes',
      'who plans new transit lines',
    ],
    'local-transport-funding': [
      'who funds bus lanes',
      'who decides street spending',
      'who pays for local transit',
    ],
    'election-administration': [
      'who runs elections in my county',
      'who decides polling places',
      'who manages voter rolls',
    ],
    'election-rules-enforcement': [
      'who enforces campaign finance law',
      'who sets state election rules',
      'who oversees elections statewide',
    ],
    'local-campaign-finance': [
      'who can create public financing for campaigns',
      'who sets local contribution limits',
      'who requires campaign disclosure',
    ],
    'party-nominations': [
      'who picks party nominees',
      'who chooses party delegates',
      'who fills party vacancies',
    ],
    'poll-worker-appointments': [
      'who appoints poll workers',
      'who names election board members',
      'who staffs the polls',
    ],
    'public-fund-investment': [
      'who invests public money',
      'who decides if the state buys Israel Bonds',
      'who banks public funds',
    ],
    'pension-investment': [
      'who decides how pensions are invested',
      'who can divest pension funds',
      'who decides if pensions invest in weapons makers',
    ],
    'state-legislation': [
      'who can override local laws',
      'who passes state laws',
      'who writes the state budget',
    ],
  });

export const PHRASES_MIN = 20; // D-292
export const PHRASES_MAX = 40; // D-292
/** What data/power-phrases.yaml and the drafter write per power. */
export const PHRASES_TARGET = 30;
export const PHRASE_WORDS_MIN = 3;
export const PHRASE_WORDS_MAX = 15;
export const PHRASE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ',-]*[A-Za-z0-9]$/;

/** Trim, collapse inner whitespace to one space, drop one trailing '?' or '.'. */
export function normalisePhrase(s: string): string {
  const collapsed = s.trim().replace(/\s+/g, ' ');
  return collapsed.endsWith('?') || collapsed.endsWith('.') ? collapsed.slice(0, -1) : collapsed;
}

/** The comparison key: normalisePhrase, lower-case, every character outside a-z, 0-9 and space removed, spaces collapsed. */
export function phraseKey(s: string): string {
  return normalisePhrase(s)
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/ +/g, ' ')
    .trim();
}

/** Null when the phrase is acceptable; otherwise the rule it breaks. */
export function phraseProblem(s: string): 'pattern' | 'too_short' | 'too_long' | null {
  if (normalisePhrase(s) !== s || !PHRASE_PATTERN.test(s)) {
    return 'pattern';
  }
  const words = s.split(' ').length;
  if (words < PHRASE_WORDS_MIN) {
    return 'too_short';
  }
  if (words > PHRASE_WORDS_MAX) {
    return 'too_long';
  }
  return null;
}
