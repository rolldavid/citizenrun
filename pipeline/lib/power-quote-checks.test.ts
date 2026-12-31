import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  checkPowerQuoteQuality,
  checkStateRemovalShare,
  isDefinitionOnlyQuote,
  isExecutiveVetoOnlyQuote,
  isWrongCityClassCitation,
} from './power-quote-checks.ts';
import type { CheckedOfficePowers } from './power-quote-checks.ts';
import { repoRoot } from './paths.ts';

type RawPower = {
  readonly power: string;
  readonly quote: string;
  readonly citation: string;
  readonly role?: 'decides' | 'veto';
};

type RawOffice = {
  readonly key: string;
  readonly office_type: string;
  readonly city_class?: string;
  readonly applies_to?: {
    readonly exclude_unit_keys?: readonly string[];
    readonly exclude_unit_keys_from?: readonly {
      readonly unit_key: string;
      readonly from: string;
    }[];
  } | null;
  readonly powers?: readonly RawPower[];
  readonly unquoted_powers?: readonly { readonly power: string; readonly relevance: number }[];
};

type RawTemplate = {
  readonly state?: string;
  readonly government_types?: readonly { readonly offices?: readonly RawOffice[] }[];
  readonly special_districts?: readonly { readonly offices?: readonly RawOffice[] }[];
  readonly statewide?: readonly RawOffice[];
  readonly courts?: readonly RawOffice[];
};

function walkTemplateFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTemplateFiles(full));
    } else if (entry.name.endsWith('.yaml')) {
      out.push(full);
    }
  }
  return out.sort();
}

function collectRawOffices(doc: RawTemplate): RawOffice[] {
  const out: RawOffice[] = [];
  for (const gt of doc.government_types ?? []) {
    out.push(...(gt.offices ?? []));
  }
  for (const sd of doc.special_districts ?? []) {
    out.push(...(sd.offices ?? []));
  }
  out.push(...(doc.statewide ?? []));
  out.push(...(doc.courts ?? []));
  return out;
}

describe('power quote quality checks', () => {
  it('detects statutory definition quotes without false-positiving on substantive duties', () => {
    expect(
      isDefinitionOnlyQuote(
        '"Board of the public employer" means the executive body of the public employer.',
      ),
    ).toBe(true);
    expect(
      isDefinitionOnlyQuote(
        'As used in this section, the term "appeal administrator" means the clerk.',
      ),
    ).toBe(true);
    expect(
      isDefinitionOnlyQuote(
        'The term "agreement" means the result of the exchange of mutual promises.',
      ),
    ).toBe(true);
    expect(
      isDefinitionOnlyQuote(
        'For purposes of this subsection, retirement system means the fixture employees system.',
      ),
    ).toBe(true);
    expect(
      isDefinitionOnlyQuote(
        '(1) "Local jurisdiction" means any city, county, district, or agency.',
      ),
    ).toBe(true);

    // Substantive duties that merely contain the English word "means" must not trigger.
    expect(
      isDefinitionOnlyQuote(
        'Each sheriff shall be the keeper of the jail and shall by all lawful means preserve the peace.',
      ),
    ).toBe(false);
    expect(
      isDefinitionOnlyQuote(
        'In addition to the other means of providing revenue, the board may levy a tax.',
      ),
    ).toBe(false);
  });

  it('detects executive sign/veto-only quotes misattributed as direct policy decisions', () => {
    expect(
      isExecutiveVetoOnlyQuote(
        'zoning-land-use',
        'The mayor shall have power to sign or veto any ordinance passed by the board of aldermen.',
      ),
    ).toBe(true);
    expect(
      isExecutiveVetoOnlyQuote(
        'property-tax-levy',
        'The mayor may veto any ordinance or resolution passed by the council.',
      ),
    ).toBe(true);
    expect(
      isExecutiveVetoOnlyQuote(
        'property-tax-levy',
        'The mayor may veto any item of an appropriation or tax levy ordinance.',
      ),
    ).toBe(false);
    expect(
      isExecutiveVetoOnlyQuote(
        'zoning-land-use',
        'The city council may adopt and amend zoning regulations and district boundaries.',
      ),
    ).toBe(false);
  });

  it('flags wrong municipal class citations in MO, TN, MS, and PA', () => {
    expect(isWrongCityClassCitation('MO', 'third_class', 'RSMo 94.200')).toBe(true);
    expect(isWrongCityClassCitation('MO', 'home_rule', 'RSMo 79.140')).toBe(true);
    expect(isWrongCityClassCitation('MO', 'fourth_class', 'RSMo 94.200')).toBe(false);
    expect(isWrongCityClassCitation('MO', 'home_rule', 'RSMo 89.020.1')).toBe(false);

    expect(isWrongCityClassCitation('TN', 'home_rule', 'Tenn. Code Ann. § 6-3-106')).toBe(true);
    expect(isWrongCityClassCitation('TN', 'private_act', 'Tenn. Code Ann. § 6-2-201')).toBe(true);
    expect(isWrongCityClassCitation('TN', 'mayor_aldermanic', 'Tenn. Code Ann. § 6-2-201')).toBe(
      false,
    );
    expect(isWrongCityClassCitation('TN', 'mixed', 'Tenn. Code Ann. § 13-7-201')).toBe(false);

    expect(isWrongCityClassCitation('MS', 'mixed', 'Miss. Code Ann. 21-3-15(2)(b)')).toBe(true);
    expect(isWrongCityClassCitation('MS', 'code_charter', 'Miss. Code Ann. 21-3-15(2)(b)')).toBe(
      false,
    );
    expect(isWrongCityClassCitation('MS', 'mixed', 'Miss. Code Ann. 17-1-3(1)')).toBe(false);

    expect(isWrongCityClassCitation('PA', 'mixed', '8 Pa.C.S. § 1202(21)')).toBe(true);
    expect(isWrongCityClassCitation('PA', 'borough', '8 Pa.C.S. § 1202(21)')).toBe(false);
    expect(isWrongCityClassCitation('PA', 'mixed', '72 P.S. § 4724(a)')).toBe(false);
  });

  it('reports definition, unmarked veto, and wrong-class issues on fixture entries', () => {
    const issues = checkPowerQuoteQuality([
      {
        state: 'MO',
        key: 'fixture-city-mayor',
        office_type: 'mayor',
        city_class: 'home_rule',
        powers: [
          {
            power: 'zoning-land-use',
            quote: 'The mayor shall have power to sign or veto any ordinance passed by council.',
            citation: 'RSMo 79.140',
          },
          {
            power: 'public-employee-bargaining',
            quote: '"Employer" means any city governing body.',
            citation: 'Fixture Stat. 1.01',
          },
        ],
      },
    ]);
    expect(issues.map((i) => i.kind).sort()).toEqual([
      'definition_not_duty',
      'mayor_veto_not_marked',
      'wrong_city_class_citation',
    ]);
  });

  it('passes with zero power-quote quality issues across all repository templates', () => {
    const templatesDir = join(repoRoot(), 'data', 'templates');
    const checked: CheckedOfficePowers[] = [];
    for (const file of walkTemplateFiles(templatesDir)) {
      const doc = parse(readFileSync(file, 'utf8')) as RawTemplate;
      const state = doc.state ?? relative(templatesDir, file).split('/')[0]?.toUpperCase() ?? '';
      for (const office of collectRawOffices(doc)) {
        if ((office.powers?.length ?? 0) === 0) continue;
        checked.push({
          state,
          key: office.key,
          office_type: office.office_type,
          city_class: office.city_class,
          powers: office.powers ?? [],
        });
      }
    }
    expect(checkPowerQuoteQuality(checked)).toEqual([]);
  }, 30_000);
});

describe('single-load office removal guardrails and ballot-confirmed exclusions', () => {
  it('enforces the strict 20 percent single-load per-state removal ceiling', () => {
    expect(checkStateRemovalShare(19, 100)).toBe(true);
    expect(checkStateRemovalShare(20, 100)).toBe(false);
    expect(checkStateRemovalShare(904, 11237)).toBe(true);
    expect(checkStateRemovalShare(117, 642)).toBe(true);
    expect(checkStateRemovalShare(0, 0)).toBe(false);
    expect(checkStateRemovalShare(-1, 100)).toBe(false);
  });

  it('keeps ballot-confirmed Pennsylvania offices elected and never overlaps Minnesota dated exclusions', () => {
    const pa = parse(
      readFileSync(join(repoRoot(), 'data', 'templates', 'pa', 'municipal.yaml'), 'utf8'),
    ) as RawTemplate;
    const paOffices = new Map(collectRawOffices(pa).map((o) => [o.key, o]));

    // Ballot-confirmed elected PA offices that must stay present: Duquesne & Aliquippa controllers,
    // East Deer & O'Hara township auditors, and sampled elected borough auditors (e.g. Glenfield).
    const controllerExcl = new Set(
      paOffices.get('city-controller')?.applies_to?.exclude_unit_keys ?? [],
    );
    expect(controllerExcl.has('census:133465')).toBe(false);
    expect(controllerExcl.has('census:173794')).toBe(false);

    const twpAudExcl = new Set(
      paOffices.get('township-auditors')?.applies_to?.exclude_unit_keys ?? [],
    );
    expect(twpAudExcl.has('census:174403')).toBe(false);
    expect(twpAudExcl.has('census:134077')).toBe(false);

    const boroAudExcl = new Set(
      paOffices.get('borough-auditors')?.applies_to?.exclude_unit_keys ?? [],
    );
    expect(boroAudExcl.has('census:173765')).toBe(false);
    expect(boroAudExcl.size).toBe(785);

    // Minnesota town-clerk and town-treasurer must never overlap exclude_unit_keys and exclude_unit_keys_from.
    const mn = parse(
      readFileSync(join(repoRoot(), 'data', 'templates', 'mn', 'municipal.yaml'), 'utf8'),
    ) as RawTemplate;
    const mnOffices = new Map(collectRawOffices(mn).map((o) => [o.key, o]));
    for (const key of ['town-clerk', 'town-treasurer'] as const) {
      const ap = mnOffices.get(key)?.applies_to;
      const immediate = new Set(ap?.exclude_unit_keys ?? []);
      const dated = new Set((ap?.exclude_unit_keys_from ?? []).map((d) => d.unit_key));
      const overlap = [...immediate].filter((uk) => dated.has(uk));
      expect(overlap, key).toEqual([]);
    }

    // In-doubt Illinois 2021-ballot offices (e.g. Manlius village clerk, Pana city treasurer) remain kept.
    const il = parse(
      readFileSync(join(repoRoot(), 'data', 'templates', 'il', 'municipal.yaml'), 'utf8'),
    ) as RawTemplate;
    const ilOffices = new Map(collectRawOffices(il).map((o) => [o.key, o]));
    expect(ilOffices.get('village-clerk')?.applies_to?.exclude_unit_keys ?? []).not.toContain(
      'census:184906',
    );
    expect(ilOffices.get('city-treasurer')?.applies_to?.exclude_unit_keys ?? []).not.toContain(
      'census:124876',
    );
  });
});
