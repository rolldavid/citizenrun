import { describe, expect, it } from 'vitest';
import {
  EXPRESS_ADVOCACY,
  FUNDING_NEVER_USED,
  RECORD_NEVER_USED,
  SECOND_PERSON,
  scanCatalog,
  scanDisplayName,
  scanRubricPhrase,
} from './never-used.ts';

const rules = (text: string, locale: 'en' | 'es' = 'en'): string[] =>
  scanRubricPhrase(text, locale).map((finding) => finding.rule);

describe('scanRubricPhrase', () => {
  it.each<[string, string[]]>([
    ['would limit rents', ['starts_with_would']],
    ['be pro-Israel', ['person_adjective']],
    ['vote against the budget', ['imperative']],
    ['let you keep more pay', ['second_person']],
    ['support a public option', ['imperative', 'supports_opposes']],
    ['remove a limit on greenhouse-gas emissions because of cost', ['motive', 'causal']],
    ['keep rents low as expected to', ['likely', 'forecast']],
    ['fund Iranian groups', ['identity']],
  ])('%j fails %j', (text, expected) => {
    expect(rules(text)).toEqual(expected);
  });

  it('a 121-character phrase fails length', () => {
    const text = 'a'.repeat(121);
    expect(rules(text)).toEqual(['length']);
    expect(rules('a'.repeat(120))).toEqual([]);
  });

  it.each([
    'limit how much rent can rise each year',
    'block or cut weapons or military aid to Israel',
    'direct the President to remove US forces from hostilities with Iran',
    'provide weapons or military aid to Israel',
  ])('%j passes', (text) => {
    expect(scanRubricPhrase(text, 'en')).toEqual([]);
  });

  it('is whole-word', () => {
    expect(rules('keep what was supported before')).toEqual(['supports_opposes']);
    expect(rules('keep what most members opposed')).toEqual([]);
    expect(rules('provide more support')).toEqual(['supports_opposes']);
    expect(rules('provide clean water')).toEqual([]);
  });

  it('gives the rule, the key and the matched text', () => {
    expect(scanRubricPhrase('be Pro-Israel', 'en')).toEqual([
      { rule: 'person_adjective', key: 'rubric', match: 'Pro-Israel' },
    ]);
  });

  it('scans Spanish phrases', () => {
    expect(rules('vota por la medida', 'es')).toEqual(['imperative']);
    expect(rules('usted paga menos', 'es')).toEqual(['second_person']);
    expect(rules('lo que tú pagas', 'es')).toEqual(['second_person']);
    expect(rules('would limit rents', 'es')).toEqual([]);
  });

  it('holds the eight record rules', () => {
    expect(RECORD_NEVER_USED.map((rule) => rule.id)).toEqual([
      'lean',
      'likely',
      'supports_opposes',
      'person_adjective',
      'grade',
      'motive',
      'money_cause',
      'mixed_category',
    ]);
    expect(RECORD_NEVER_USED.every((rule) => rule.source === 'D-414')).toBe(true);
    expect(RECORD_NEVER_USED.every((rule) => rule.applies === 'everywhere')).toBe(true);
  });

  it('rubric phrases unchanged: a curly apostrophe still counts', () => {
    expect(rules('so you’re paid less')).toEqual(['second_person']);
  });
});

type Namespace = 'record' | 'funding' | 'method';

const findings = (namespace: Namespace, key: string, text: string, locale: 'en' | 'es' = 'en') =>
  scanCatalog(namespace, locale, [[key, text]]);
const ruleIds = (namespace: Namespace, key: string, text: string, locale: 'en' | 'es' = 'en') =>
  findings(namespace, key, text, locale).map((finding) => finding.rule);

describe('the lists', () => {
  it('hold the fourteen funding rules with their reach', () => {
    expect(FUNDING_NEVER_USED.map((rule) => [rule.id, rule.applies])).toEqual([
      [
        'earmark_gave',
        {
          onlyIn: [
            'money.earmarked',
            'money.earmarked_no_count',
            'money.earmarked_small',
            'money.earmarked_withheld',
            'money.under_earmarked',
            'money.jfc_line',
            'money.earmark_median_house',
            'money.earmark_median_senate_year',
            'money.earmark_median_senate_later',
          ],
        },
      ],
      ['direction_control', 'everywhere'],
      [
        'bundled',
        {
          except: [
            'money.bundled',
            'money.bundled_people',
            'money.bundled_people_small',
            'money.link_form3l',
          ],
        },
      ],
      ['returned', 'everywhere'],
      ['refunded', { except: ['money.refunded_by_recipient', 'money.refunded_by_giver'] }],
      ['spending_attribution', 'everywhere'],
      ['affiliation', 'everywhere'],
      ['lobby_sum', 'everywhere'],
      ['person_label', 'everywhere'],
      ['control', 'everywhere'],
      [
        'causal',
        {
          except: [
            'money.basis_name',
            'money.basis_own_statement',
            'money.basis_connected_org',
            'money.earmarked_withheld',
          ],
        },
      ],
      ['forecast', 'everywhere'],
      ['identity', 'everywhere'],
      ['rank', 'everywhere'],
    ]);
    expect(FUNDING_NEVER_USED.every((rule) => rule.source === 'D-414')).toBe(true);
  });

  it('build express advocacy from the four words', () => {
    expect(EXPRESS_ADVOCACY.en.test('Re-elect the holder.')).toBe(true);
    expect(EXPRESS_ADVOCACY.en.test('Elected in 2019.')).toBe(false);
    expect(EXPRESS_ADVOCACY.es.test('Vota por ella.')).toBe(true);
    expect(EXPRESS_ADVOCACY.en.test('"Defeat the bill."')).toBe(true);
    expect(EXPRESS_ADVOCACY.en.test('It is counted as a vote for the measure.')).toBe(false);
    expect(SECOND_PERSON.en.test('Yourself.')).toBe(true);
  });
});

describe('scanCatalog', () => {
  // One value per rule, under a key the rule reaches.
  const ONE_PER_RULE: readonly [Namespace, string, string, string][] = [
    ['record', 'lean', 'record.x', 'A leaning member.'],
    ['record', 'likely', 'record.x', 'Is expected to pass.'],
    ['record', 'supports_opposes', 'record.x', 'The member opposes it.'],
    ['record', 'person_adjective', 'record.x', 'An anti-tax member.'],
    ['record', 'grade', 'record.x', 'A score of 9.'],
    ['record', 'motive', 'record.x', 'The member caved.'],
    ['record', 'money_cause', 'record.x', 'In exchange for votes.'],
    ['record', 'mixed_category', 'record.x', 'A mixed record.'],
    ['funding', 'earmark_gave', 'money.earmarked_other', 'Money from {{committee}}.'],
    ['funding', 'direction_control', 'money.direct', 'The group steered it.'],
    ['funding', 'bundled', 'money.direct', 'It was bundled.'],
    ['funding', 'returned', 'money.direct', 'It was returned.'],
    ['funding', 'refunded', 'money.direct', 'It was refunded.'],
    ['funding', 'spending_attribution', 'money.direct', 'It was bankrolled.'],
    ['funding', 'affiliation', 'ui.note', "AIPAC's super PAC."],
    ['funding', 'lobby_sum', 'ui.note', 'The lobby.'],
    ['funding', 'person_label', 'ui.note', 'Backed by a PAC.'],
    ['funding', 'control', 'ui.note', 'A puppet.'],
    ['funding', 'causal', 'money.direct', 'Given despite taking it.'],
    ['funding', 'forecast', 'ui.note', 'It leans one way.'],
    ['funding', 'identity', 'ui.note', 'Foreign money.'],
    ['funding', 'rank', 'ui.note', 'The biggest one.'],
  ];

  it('every rule fires', () => {
    expect(ONE_PER_RULE.map(([, rule]) => rule)).toEqual([
      ...RECORD_NEVER_USED.map((rule) => rule.id),
      ...FUNDING_NEVER_USED.map((rule) => rule.id),
    ]);
    for (const [namespace, rule, key, text] of ONE_PER_RULE) {
      expect(ruleIds(namespace, key, text), `${rule}: ${text}`).toEqual([rule]);
    }
  });

  it('a rule with onlyIn reaches only its keys, and one with except all others', () => {
    expect(ruleIds('funding', 'money.direct', 'Money from {{committee}}.')).toEqual([]);
    expect(ruleIds('funding', 'money.bundled_people_other', 'It was bundled.')).toEqual([]);
    expect(ruleIds('funding', 'money.basis_name', 'Listed because of its name.')).toEqual([]);
    expect(ruleIds('funding', 'money.basis_namex', 'Listed because of its name.')).toEqual([
      'causal',
    ]);
  });

  it('past tense passes', () => {
    expect(ruleIds('record', 'record.all_for', 'Voted for 5 of 6.')).toEqual([]);
    expect(findings('record', 'record.all_for', 'Vote for the measure.')).toEqual([
      { rule: 'imperative', key: 'record.all_for', match: 'Vote' },
      { rule: 'express_advocacy', key: 'record.all_for', match: 'Vote for' },
    ]);
  });

  it('express advocacy holds only in the imperative form, at the start of a sentence', () => {
    expect(
      ruleIds(
        'record',
        'record.fast_track_note_other',
        '{{count}} of these were decided on a motion. A yes on that motion is counted as a vote for the measure.',
      ),
    ).toEqual([]);
    expect(findings('record', 'record.x', 'The count is done. Vote for the measure.')).toEqual([
      { rule: 'imperative', key: 'record.x', match: 'Vote' },
      { rule: 'express_advocacy', key: 'record.x', match: 'Vote for' },
    ]);
    expect(ruleIds('record', 'record.x', 'The count is done. Re-elect the holder.')).toEqual([
      'imperative',
      'express_advocacy',
    ]);
  });

  it('refund wording', () => {
    expect(ruleIds('funding', 'money.refunded_by_recipient', 'It was refunded.')).toEqual([]);
    expect(ruleIds('funding', 'money.direct', 'It was refunded.')).toEqual(['refunded']);
    expect(ruleIds('funding', 'money.refunded_by_giver_other', 'It was refunded.')).toEqual([]);
  });

  it('spending attribution', () => {
    expect(
      findings('funding', 'money.direct', '{{committee}} spent {{amountCents, money}}.'),
    ).toEqual([
      { rule: 'spending_attribution', key: 'money.direct', match: '{{committee}} spent' },
    ]);
    expect(
      ruleIds(
        'funding',
        'money.limits',
        'This list shows who gave, passed on or spent. Committees often give to people who already share their views. It does not show why anyone voted as they did.',
      ),
    ).toEqual([]);
    expect(
      ruleIds(
        'funding',
        'money.no_registration',
        'No FEC registration found. A candidate who has raised or spent {{thresholdCents, money}} or less need not register.',
      ),
    ).toEqual([]);
  });

  it('every other rule reads the value without its variables', () => {
    expect(ruleIds('funding', 'ui.note', 'Shown as {{lobby}}.')).toEqual([]);
    expect(ruleIds('record', 'ui.note', 'Shown as {{score}}.')).toEqual([]);
    expect(ruleIds('funding', 'ui.note', '{{count}} of {{count}} members.')).toEqual(['rank']);
  });

  it('nested phrases', () => {
    expect(ruleIds('funding', 'electionYear.primary', '{{year}} primary')).toEqual([]);
    expect(ruleIds('funding', 'electionYear.other', 'Support this')).toEqual([]);
    expect(ruleIds('funding', 'windowRange', 'Back {{from}} to {{to}}')).toEqual([]);
    expect(ruleIds('funding', 'ui.note', 'Primary voters')).toEqual([]);
    expect(findings('funding', 'ui.note', 'Support this')).toEqual([
      { rule: 'imperative', key: 'ui.note', match: 'Support' },
    ]);
  });

  it('splits sentences at their ends and at line breaks', () => {
    expect(ruleIds('funding', 'ui.note', 'Shown here. Call now!')).toEqual(['imperative']);
    expect(ruleIds('funding', 'ui.note', 'Shown here\nRemember it')).toEqual(['imperative']);
    expect(ruleIds('funding', 'ui.note', 'Shown here, call now')).toEqual([]);
    expect(ruleIds('funding', 'ui.note', '{{name}} Call now.')).toEqual(['imperative']);
  });

  it('whole words', () => {
    expect(ruleIds('funding', 'ui.note', "AIPAC's super PAC")).toEqual(['affiliation']);
    expect(ruleIds('funding', 'ui.note', 'AIPAC’s super PAC')).toEqual(['affiliation']);
    expect(ruleIds('funding', 'ui.note', 'unbundled')).toEqual([]);
    expect(ruleIds('funding', 'ui.note', 'Majority')).toEqual([]);
    expect(ruleIds('funding', 'ui.note', '#1 recipient')).toEqual(['rank']);
    expect(ruleIds('funding', 'ui.note', '#10 recipient')).toEqual([]);
    expect(ruleIds('funding', 'ui.note', 'pro-labor')).toEqual(['person_label']);
    expect(ruleIds('funding', 'ui.note', 'A prolabor group')).toEqual([]);
  });

  it('second person', () => {
    expect(ruleIds('record', 'ui.lead', "You're on the list.")).toEqual(['second_person']);
    expect(ruleIds('record', 'ui.lead', 'You’re on the list.')).toEqual(['second_person']);
    expect(ruleIds('record', 'record.office_pointer_other', 'of your issues')).toEqual([]);
  });

  it('method gets the sentence rules and identity', () => {
    expect(ruleIds('method', 'order.noRank', 'No person is ranked.')).toEqual([]);
    expect(ruleIds('method', 'ui.lead', 'You can count them.')).toEqual(['second_person']);
    expect(ruleIds('method', 'ui.lead', 'Paid for with foreign money.')).toEqual(['identity']);
  });

  it('runs no word list in Spanish, and the Spanish sentence rules', () => {
    expect(ruleIds('funding', 'ui.note', 'Foreign money.', 'es')).toEqual([]);
    expect(ruleIds('funding', 'ui.note', 'Vota por ella.', 'es')).toEqual([
      'imperative',
      'express_advocacy',
    ]);
    expect(ruleIds('record', 'ui.lead', 'Usted lo ve.', 'es')).toEqual(['second_person']);
  });

  it('scans values, not keys', () => {
    expect(ruleIds('method', 'channel.ie_support', 'Independent spending.')).toEqual([]);
  });
});

describe('scanDisplayName', () => {
  it('a display name may not add a word of the lists', () => {
    expect(scanDisplayName('Pro-Israel America PAC', 'AMERICA PAC')).toEqual([
      { rule: 'person_label', key: 'display_name', match: 'Pro-Israel' },
    ]);
  });

  it('a display name may keep the words of the filed name', () => {
    expect(scanDisplayName('Pro-Israel America', 'PRO-ISRAEL AMERICA PAC')).toEqual([]);
  });

  it('keeping one word does not admit another', () => {
    expect(scanDisplayName('Pro-Israel Pro-Labor PAC', 'PRO-ISRAEL PAC')).toEqual([
      { rule: 'person_label', key: 'display_name', match: 'Pro-Labor' },
    ]);
  });

  it('the kept words must stand whole in the filed name', () => {
    expect(scanDisplayName('Major Fund', 'MAJORITY FUND')).toEqual([
      { rule: 'lobby_sum', key: 'display_name', match: 'Major' },
    ]);
  });

  it('runs no onlyIn rule', () => {
    expect(scanDisplayName('Money from {{committee}}', 'MONEY')).toEqual([]);
  });
});

describe('the record and topic-line templates', () => {
  // The English of the templates, copied as fixture strings; the real catalogs are scanned by the
  // catalog check's own case.
  const found = (
    namespace: 'record' | 'funding',
    key: string,
    text: string,
  ): Array<[string, string]> =>
    scanCatalog(namespace, 'en', [[key, text]]).map((f) => [f.rule, f.match]);

  it('the office pointer gives no finding: the possessive is allowed', () => {
    expect(
      found(
        'record',
        'record.office_pointer_other',
        'Voting record: {{count}} votes counted on {{issues}} of your issues. See record.',
      ),
    ).toEqual([]);
  });

  it("the composition line gives no finding: 'opposed' is not on the list", () => {
    expect(
      found(
        'record',
        'record.composition_other',
        'Of the {{count}} measures counted in the {{body}} since {{sinceYear}}, {{a}} were backed by most Republicans and opposed by most Democrats, {{b}} the reverse, and {{c}} had majorities of both.',
      ),
    ).toEqual([]);
  });

  it('the direction lines give none: Voted for and Voted against are past tense', () => {
    expect(
      found(
        'record',
        'record.direction_line_other',
        'Voted for {{x}} of {{count}} contested measures that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
      ),
    ).toEqual([]);
    expect(
      found(
        'record',
        'record.all_against_other',
        'Voted against all {{count}} contested measures that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
      ),
    ).toEqual([]);
  });

  it('the model tag gives none', () => {
    expect(
      found(
        'record',
        'record.tagged_by_model',
        "Tagged by an AI model from the measure's own text. Check the source.",
      ),
    ).toEqual([]);
  });

  it('the topic none line gives none', () => {
    expect(
      found(
        'funding',
        'money.pointer_none_other',
        "No committee on this topic's list gave {{floorCents, money}} or more to {{name}}'s campaign, or passed on {{floorCents, money}} or more in earmarked contributions to it, in {{window}}. Read from {{count, number}} committees' reports through {{through, date}}. See the list.",
      ),
    ).toEqual([]);
  });

  it('a basis line with because gives none (the causal exception)', () => {
    expect(
      found(
        'funding',
        'money.basis_own_statement',
        "On this topic's list because its own description says: '{{quote}}' ({{site}}, read {{readOn, date}}).",
      ),
    ).toEqual([]);
    expect(found('funding', 'money.pointer', 'Listed because {{name}} took it.')).toEqual([
      ['causal', 'because'],
    ]);
  });

  it('a record value that supports or opposes is found, and an imperative one twice', () => {
    expect(found('record', 'record.fixture', 'Supports the measure.')).toEqual([
      ['supports_opposes', 'Supports'],
    ]);
    expect(found('record', 'record.fixture', 'Support the measure.')).toEqual([
      ['supports_opposes', 'Support'],
      ['imperative', 'Support'],
    ]);
  });

  it('a forecast is found', () => {
    expect(found('record', 'record.fixture', 'A likely yes.')).toEqual([['likely', 'likely']]);
  });
});
