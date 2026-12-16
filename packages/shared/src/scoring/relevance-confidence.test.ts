import { describe, expect, it } from 'vitest';
import {
  CONFIDENCE_FACTOR,
  RECORD_ACTIVITY_DAYS,
  RECORD_ACTIVITY_MIN,
  relevanceBasis,
  type RelevancePower,
} from './relevance-confidence.ts';

function power(overrides: Partial<RelevancePower> = {}): RelevancePower {
  return {
    relevance: 3,
    confidence: 'high',
    quote: 'Fixture statute quote.',
    issueIds: ['public-money'],
    ...overrides,
  };
}

describe('relevance confidence constants', () => {
  it('are the values of D-943', () => {
    expect(CONFIDENCE_FACTOR).toEqual({ quoted: 1.0, record_activity: 0.95, default: 0.85 });
    expect(RECORD_ACTIVITY_MIN).toBe(5);
    expect(RECORD_ACTIVITY_DAYS).toBe(730);
  });
});

describe('relevanceBasis', () => {
  it('a high-confidence quoted power with an issue is quoted', () => {
    expect(relevanceBasis([power()], null)).toBe('quoted');
  });

  it('a medium-confidence quote counts', () => {
    expect(relevanceBasis([power({ confidence: 'medium' })], null)).toBe('quoted');
  });

  it('a low-confidence quote does not', () => {
    expect(relevanceBasis([power({ confidence: 'low' })], null)).toBe('default');
  });

  it('a power with no quote does not', () => {
    expect(relevanceBasis([power({ quote: null })], null)).toBe('default');
  });

  it('a quoted power tied to no issue does not', () => {
    expect(relevanceBasis([power({ issueIds: [] })], null)).toBe('default');
  });

  it('one quoted power among others is enough', () => {
    expect(relevanceBasis([power({ quote: null }), power({ confidence: 'low' }), power()], 0)).toBe(
      'quoted',
    );
  });

  it('a quote wins over record activity', () => {
    expect(relevanceBasis([power()], 40)).toBe('quoted');
  });

  it('five roll calls on the issues is record_activity', () => {
    expect(relevanceBasis([power({ quote: null })], 5)).toBe('record_activity');
    expect(relevanceBasis([], 12)).toBe('record_activity');
  });

  it('four roll calls is the default', () => {
    expect(relevanceBasis([power({ quote: null })], 4)).toBe('default');
  });

  it('no recorded votes is the default', () => {
    expect(relevanceBasis([power({ quote: null })], null)).toBe('default');
    expect(relevanceBasis([], null)).toBe('default');
  });
});
