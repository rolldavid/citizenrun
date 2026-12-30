import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';
import { OFFICE_WATCH_FIELDS } from '../stages/derive/field-dependencies.ts';
import {
  CANONICAL_OFFICE_FIELDS,
  OFFICE_FIELD_POLICY_MATRIX,
  checkFieldPolicyCompleteness,
  policyForField,
} from './field-policy-matrix.ts';

describe('18-field office data policy completeness gate', () => {
  it('covers all 18 canonical office fields with valid policies and existing workflow triggers', () => {
    expect(CANONICAL_OFFICE_FIELDS).toHaveLength(18);
    expect(new Set(CANONICAL_OFFICE_FIELDS).size).toBe(18);

    const result = checkFieldPolicyCompleteness();
    expect(result).toEqual({
      complete: true,
      expectedCount: 18,
      coveredCount: 18,
      missing: [],
      extra: [],
      invalid: [],
    });

    const workflowDir = join(repoRoot(), '.github', 'workflows');
    for (const field of CANONICAL_OFFICE_FIELDS) {
      const policy = policyForField(field);
      expect(policy.field).toBe(field);
      expect(policy.eventTriggers.length, field).toBeGreaterThan(0);
      expect(policy.requiredEvidenceKind.length, field).toBeGreaterThan(0);
      expect(policy.readbackTables.length, field).toBeGreaterThan(0);
      expect(policy.guardrails.length, field).toBeGreaterThan(0);
      for (const wf of policy.triggerCadence.workflows) {
        expect(existsSync(join(workflowDir, wf)), `${field} -> ${wf}`).toBe(true);
      }
    }
  });

  it('fails completeness when any field lacks a policy or a new field is added without one', () => {
    const withoutPhoto: Record<string, unknown> = { ...OFFICE_FIELD_POLICY_MATRIX };
    delete withoutPhoto.photo;

    const missingResult = checkFieldPolicyCompleteness(CANONICAL_OFFICE_FIELDS, withoutPhoto);
    expect(missingResult.complete).toBe(false);
    expect(missingResult.missing).toEqual(['photo']);
    expect(missingResult.coveredCount).toBe(17);

    const extendedFields = [...CANONICAL_OFFICE_FIELDS, 'ballot_order'];
    const extendedResult = checkFieldPolicyCompleteness(extendedFields, OFFICE_FIELD_POLICY_MATRIX);
    expect(extendedResult.complete).toBe(false);
    expect(extendedResult.missing).toEqual(['ballot_order']);
  });

  it('fails completeness when a field policy is malformed or mismatched', () => {
    const malformed: Record<string, unknown> = {
      ...OFFICE_FIELD_POLICY_MATRIX,
      pay: {
        ...OFFICE_FIELD_POLICY_MATRIX.pay,
        eventTriggers: [],
      },
    };
    const result = checkFieldPolicyCompleteness(CANONICAL_OFFICE_FIELDS, malformed);
    expect(result.complete).toBe(false);
    expect(result.invalid).toHaveLength(1);
    expect(result.invalid[0]?.field).toBe('pay');
  });

  it('maintains exact 1-to-1 field-name parity with OFFICE_WATCH_FIELDS in field-dependencies', () => {
    expect(CANONICAL_OFFICE_FIELDS).toHaveLength(18);
    expect(OFFICE_WATCH_FIELDS).toHaveLength(18);
    expect([...CANONICAL_OFFICE_FIELDS]).toEqual([...OFFICE_WATCH_FIELDS]);
    expect([...CANONICAL_OFFICE_FIELDS].sort()).toEqual([...OFFICE_WATCH_FIELDS].sort());
    for (const field of OFFICE_WATCH_FIELDS) {
      expect(policyForField(field).field).toBe(field);
    }
  });
});
