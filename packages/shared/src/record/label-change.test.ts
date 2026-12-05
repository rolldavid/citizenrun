import { describe, expect, it } from 'vitest';
import { correctionInForceLine, labelChangeLine } from './label-change.ts';
import { TEMPLATE_VALUES } from './templates.ts';

const LINK = { link_type: 'connected_org', to_key: 'fec:C99999902' };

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
    expect(Object.keys(correctionInForceLine('2026-10-02').values)).toEqual([
      ...TEMPLATE_VALUES['record.correction_in_force'],
    ]);
    for (const value of Object.values(rendered.values)) {
      expect(value === null || typeof value === 'string').toBe(true);
    }
  });
});
