// The issue block of `issue_screen` (PIPE-ai-label; PIPE-issue-screen): one line of scope and one
// line of exclusions for each of the 19 issues, in data/issues.yaml order. Model input only, never
// shown; the owner may change the lines (D-580).
import { SCREEN_RULES_V1 } from './screen-v1.ts';

export const SCREEN_ISSUE_LINES: readonly {
  readonly issue: string;
  readonly scope: string;
  readonly exclusions: string;
}[] = [
  {
    issue: 'rent-housing',
    scope:
      'Rent and housing costs: limits on rent increases, protections for tenants facing eviction, zoning that allows more homes, funding for public or social housing, housing vouchers, and homelessness services tied to housing.',
    exclusions:
      'Building safety codes alone; mortgage rules for lenders; property tax rates, which are property-taxes; antisemitism or hate-crime measures; censures; confirmation procedure.',
  },
  {
    issue: 'utility-bills',
    scope:
      'Power, gas and water utility bills: rate increases and rate design, who pays for grid upgrades, protection from utility shutoffs, help paying bills, and the oversight of utility commissions and public power boards.',
    exclusions:
      'Emission limits and clean-energy standards, which are climate; grid costs of data centers, which are data-centers-ai; censures; confirmation procedure.',
  },
  {
    issue: 'data-centers-ai',
    scope:
      'Data centers and artificial intelligence: tax breaks or zoning approvals for data centers, making large power users pay for grid upgrades, and rules for the use of artificial intelligence by government or employers.',
    exclusions:
      'Broadband or general technology funding; data privacy rules with no artificial intelligence or data center part; censures; confirmation procedure.',
  },
  {
    issue: 'climate',
    scope:
      'Climate and energy: limits on greenhouse-gas emissions, permits for fossil-fuel plants, pipelines or export terminals, clean-energy, energy-efficiency and building-emission standards, and funding for transit or electrification.',
    exclusions:
      'Limits on other air pollutants that do not cover greenhouse gases, which are water-land; utility rates, which are utility-bills; censures; confirmation procedure.',
  },
  {
    issue: 'corporate-subsidies',
    scope:
      'Corporate tax breaks and subsidies: abatements, incentives, grants or tax credits for named firms or industries, and clawback or disclosure rules for such incentives.',
    exclusions:
      'Tax rates that all businesses pay alike; help for individuals or households; tax breaks for data centers, which are data-centers-ai; censures; confirmation procedure.',
  },
  {
    issue: 'property-taxes',
    scope:
      'Property taxes and fair assessment: assessment rules, exemptions, caps, levy limits and appeals of property values.',
    exclusions:
      'Income and sales taxes; rent limits, which are rent-housing; school funding formulas that do not change property taxes; censures; confirmation procedure.',
  },
  {
    issue: 'wages-workers',
    scope:
      'Wages and worker power: minimum and prevailing wages, labor standards and their enforcement, paid leave, collective bargaining, and preemption of local labor law.',
    exclusions:
      'Public pension investments, which are public-money; tax rules for employers alone; censures; confirmation procedure.',
  },
  {
    issue: 'policing-justice',
    scope:
      'Policing, prosecution and jails: police and jail budgets, oversight bodies, use of force, bail, sentencing and criminal penalties, and the work of prosecutors.',
    exclusions:
      'Resolutions that only state a view on a crime or an attack; civil court procedure; censures; confirmation procedure.',
  },
  {
    issue: 'healthcare',
    scope:
      'Healthcare costs and access: funding for public hospitals and clinics, Medicaid eligibility and funding, caps on patient costs, drug prices and medical debt.',
    exclusions:
      'Single-payer plans, public options and public help with insurance premiums, which are medicare-for-all; censures; confirmation procedure.',
  },
  {
    issue: 'medicare-for-all',
    scope:
      'Health coverage: one public health insurance plan for every resident, a public insurance plan that people may choose to buy, and public help paying health insurance premiums.',
    exclusions:
      'Medicaid rules that change neither coverage nor premiums; drug prices and hospital funding, which are healthcare; censures; confirmation procedure.',
  },
  {
    issue: 'schools',
    scope:
      'Schools: funding for public schools, vouchers and charter schools, curriculum and testing rules, school staffing, and school boards.',
    exclusions:
      'Colleges and universities unless the measure funds schools before college; resolutions about speech on campuses; censures; confirmation procedure.',
  },
  {
    issue: 'water-land',
    scope:
      'Water, land and environment: water allocations and water rates, protection of land or its opening to development, mining or drilling, and limits on pollutants other than greenhouse gases.',
    exclusions:
      'Greenhouse-gas limits and clean-energy standards, which are climate; zoning for homes, which is rent-housing; censures; confirmation procedure.',
  },
  {
    issue: 'transit',
    scope:
      'Transit: funding for buses, trains and other public transit, for their operations or their expansion, and transit fares.',
    exclusions:
      'Road and highway funding alone; vehicle emission rules; censures; confirmation procedure.',
  },
  {
    issue: 'voting-access',
    scope:
      'Elections and voting access: voter registration, mail voting, polling places, voter identification, the counting and certification of votes, and redistricting.',
    exclusions:
      'Campaign finance, which is money-in-politics; rules for party nominations, which are nominations; censures; confirmation procedure.',
  },
  {
    issue: 'money-in-politics',
    scope:
      'Money in politics: public financing of campaigns, contribution limits, disclosure of donors and spending, and lobbying rules.',
    exclusions:
      'Voter registration and ballots, which are voting-access; censures; confirmation procedure.',
  },
  {
    issue: 'nominations',
    scope:
      'Who gets nominated: rules for party primaries, caucuses and conventions, ballot access for candidates and parties, and ranked or open primaries.',
    exclusions:
      'General election voting rules, which are voting-access; confirmation of officials appointed by an executive; censures.',
  },
  {
    issue: 'public-money',
    scope:
      'Public money and divestment: how pension funds, treasuries and endowments invest public money, and divestment from or investment in named sectors, companies or countries.',
    exclusions:
      'Taxes and budgets in general; tax breaks for firms, which are corporate-subsidies; censures; confirmation procedure.',
  },
  {
    issue: 'defund-israel',
    scope:
      'Israel: weapons and military aid to Israel, Israel Bonds bought or held with public funds, and laws that bar public contracts or investments with companies that boycott Israel.',
    exclusions:
      'Antisemitism or hate-crime measures; censures; Senate confirmation procedure; humanitarian aid to civilians alone.',
  },
  {
    issue: 'foreign-wars',
    scope:
      'Forces abroad and military spending: measures that direct the removal of US forces from hostilities, authorizations of military force, military budgets, and arms sales or aid to a party at war.',
    exclusions:
      "Veterans' benefits; resolutions that only state a view without directing forces or money; censures; Senate confirmation procedure.",
  },
];

/** Two lines per issue: `<id>: <scope>` and `<id> excludes: <exclusions>`. */
export function screenIssuesBlock(lines: typeof SCREEN_ISSUE_LINES = SCREEN_ISSUE_LINES): string {
  return lines
    .map((line) => `${line.issue}: ${line.scope}\n${line.issue} excludes: ${line.exclusions}`)
    .join('\n');
}

/** The fixed (system) block of `issue_screen`: the rules, then the issue lines. */
export function screenFixedBlock(): string {
  return `${SCREEN_RULES_V1}\n\n${screenIssuesBlock()}`;
}
