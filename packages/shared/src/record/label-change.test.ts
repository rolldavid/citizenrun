import { describe, expect, it } from 'vitest';
import { correctionInForceLine, labelChangeLine } from './label-change.ts';
import { TEMPLATE_VALUES } from './templates.ts';

const LINK = { link_type: 'connected_org', to_key: 'fec:C99999902' };
const FAMILY = 'rent-housing.fixture-family';
const REFS = {
  topicNames: new Map([['rent-housing', 'Fixture housing topic']]),
  families: new Map([
    [FAMILY, { effectPhrase: 'expand fixture housing', reversePhrase: 'cut fixture housing' }],
  ]),
};
const TAGGED = {
  issue_id: 'rent-housing',
  family: FAMILY,
  yes_means: null,
  clean: 'clean',
  status: 'tagged',
};

describe('labelChangeLine', () => {
  it('a fact hidden by a bundle reads shown to hidden', () => {
    expect(
      labelChangeLine({
        subjectType: 'entity_link',
        oldValue: { ...LINK, shown: true },
        newValue: { ...LINK, shown: false },
        reason: 'source_correction',
        changedOn: '2026-10-02',
      }),
    ).toEqual({
      template: 'record.label_changed',
      values: {
        date: '2026-10-02',
        reason: 'source_correction',
        oldForm: 'shown',
        oldTopic: null,
        oldRubricPhrase: null,
        oldName: null,
        newForm: 'hidden',
        newTopic: null,
        newRubricPhrase: null,
        newName: null,
      },
    });
  });

  it('a platform change reads notPlatform to platform', () => {
    const rendered = labelChangeLine({
      subjectType: 'entity_platform',
      oldValue: { is_platform: false },
      newValue: { is_platform: true },
      reason: 'dispute_upheld',
      changedOn: '2026-10-02',
    });
    expect(rendered.values.oldForm).toBe('notPlatform');
    expect(rendered.values.newForm).toBe('platform');
    expect(rendered.values.reason).toBe('dispute_upheld');
  });

  it('a display name sends both names', () => {
    const rendered = labelChangeLine({
      subjectType: 'entity_display_name',
      oldValue: { display_name: 'Fixture Old Name' },
      newValue: { display_name: 'Fixture New Name' },
      reason: 'owner_review',
      changedOn: '2026-10-02',
    });
    expect(rendered.values).toMatchObject({
      oldForm: 'displayName',
      oldName: 'Fixture Old Name',
      newForm: 'displayName',
      newName: 'Fixture New Name',
      oldTopic: null,
      newRubricPhrase: null,
    });
  });

  it("an added fact's old side is none", () => {
    const rendered = labelChangeLine({
      subjectType: 'entity_link',
      oldValue: null,
      newValue: { ...LINK, shown: true },
      reason: 'source_correction',
      changedOn: '2026-10-02',
    });
    expect(rendered.values.oldForm).toBe('none');
    expect(rendered.values.oldName).toBeNull();
    expect(rendered.values.newForm).toBe('shown');
  });

  it('a value that is not the subject type throws', () => {
    expect(() =>
      labelChangeLine({
        subjectType: 'entity_platform',
        oldValue: { shown: true },
        newValue: null,
        reason: 'owner_review',
        changedOn: '2026-10-02',
      }),
    ).toThrow(RangeError);
  });

  it('a label that gained a direction reads tagged to directed with the effect phrase', () => {
    expect(
      labelChangeLine(
        {
          subjectType: 'measure_label',
          oldValue: TAGGED,
          newValue: { ...TAGGED, yes_means: 'advances', status: 'audited' },
          reason: 'audit_correction',
          changedOn: '2026-10-02',
        },
        REFS,
      ),
    ).toEqual({
      template: 'record.label_changed',
      values: {
        date: '2026-10-02',
        reason: 'audit_correction',
        oldForm: 'tagged',
        oldTopic: 'Fixture housing topic',
        oldRubricPhrase: null,
        oldName: null,
        newForm: 'directed',
        newTopic: 'Fixture housing topic',
        newRubricPhrase: 'expand fixture housing',
        newName: null,
      },
    });
  });

  it('a reverses label carries the reverse phrase', () => {
    const rendered = labelChangeLine(
      {
        subjectType: 'measure_label',
        oldValue: null,
        newValue: { ...TAGGED, yes_means: 'reverses' },
        reason: 'new_text_version',
        changedOn: '2026-10-02',
      },
      REFS,
    );
    expect(rendered.values).toMatchObject({
      oldForm: 'none',
      oldTopic: null,
      newForm: 'directed',
      newRubricPhrase: 'cut fixture housing',
    });
  });

  it('a withdrawn label reads withdrawn', () => {
    const rendered = labelChangeLine(
      {
        subjectType: 'measure_label',
        oldValue: { ...TAGGED, yes_means: 'advances' },
        newValue: { ...TAGGED, yes_means: 'advances', status: 'withdrawn' },
        reason: 'dispute_upheld',
        changedOn: '2026-10-02',
      },
      REFS,
    );
    expect(rendered.values).toMatchObject({
      oldForm: 'directed',
      newForm: 'withdrawn',
      newTopic: 'Fixture housing topic',
      newRubricPhrase: null,
    });
  });

  it('a mixed label reads mixed', () => {
    const rendered = labelChangeLine(
      {
        subjectType: 'measure_label',
        oldValue: { ...TAGGED, yes_means: 'advances' },
        newValue: { ...TAGGED, yes_means: 'advances', clean: 'mixed' },
        reason: 'rubric_edit',
        changedOn: '2026-10-02',
      },
      REFS,
    );
    expect(rendered.values).toMatchObject({ newForm: 'mixed', newRubricPhrase: null });
  });

  it('a placement reads notListed to listed with its topic', () => {
    const placement = { issue_id: 'rent-housing', status: 'queued', basis: null };
    const rendered = labelChangeLine(
      {
        subjectType: 'entity_topic_link',
        oldValue: placement,
        newValue: { ...placement, status: 'listed', basis: 'name' },
        reason: 'owner_review',
        changedOn: '2026-10-02',
      },
      REFS,
    );
    expect(rendered.values).toMatchObject({
      oldForm: 'notListed',
      oldTopic: 'Fixture housing topic',
      newForm: 'listed',
      newTopic: 'Fixture housing topic',
      newRubricPhrase: null,
      newName: null,
    });
  });

  it('a missing family throws', () => {
    const change = {
      subjectType: 'measure_label' as const,
      oldValue: null,
      newValue: { ...TAGGED, yes_means: 'advances' },
      reason: 'rubric_edit' as const,
      changedOn: '2026-10-02',
    };
    expect(() => labelChangeLine(change, { ...REFS, families: new Map() })).toThrow(RangeError);
    expect(() => labelChangeLine(change, { ...REFS, topicNames: new Map() })).toThrow(RangeError);
    expect(() => labelChangeLine(change)).toThrow(RangeError);
  });

  it('the correction line carries its date', () => {
    expect(correctionInForceLine('2026-10-02')).toEqual({
      template: 'record.correction_in_force',
      values: { date: '2026-10-02' },
    });
  });

  it("the values are exactly the template's", () => {
    const rendered = labelChangeLine({
      subjectType: 'entity_display_name',
      oldValue: null,
      newValue: { display_name: 'Fixture Name' },
      reason: 'owner_review',
      changedOn: '2026-10-02',
    });
    expect(Object.keys(rendered.values).sort()).toEqual(
      [...TEMPLATE_VALUES['record.label_changed']].sort(),
    );
    const measure = labelChangeLine(
      {
        subjectType: 'measure_label',
        oldValue: TAGGED,
        newValue: { ...TAGGED, yes_means: 'advances' },
        reason: 'rubric_edit',
        changedOn: '2026-10-02',
      },
      REFS,
    );
    expect(Object.keys(measure.values).sort()).toEqual(
      [...TEMPLATE_VALUES['record.label_changed']].sort(),
    );
    for (const value of Object.values(measure.values)) {
      expect(value === null || typeof value === 'string').toBe(true);
    }
    expect(Object.keys(correctionInForceLine('2026-10-02').values)).toEqual([
      ...TEMPLATE_VALUES['record.correction_in_force'],
    ]);
    for (const value of Object.values(rendered.values)) {
      expect(value === null || typeof value === 'string').toBe(true);
    }
  });
});
