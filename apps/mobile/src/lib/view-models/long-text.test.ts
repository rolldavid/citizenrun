import { BIO_MAX, HANDLE_MAX } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { LONG_NUMBERS, LONG_TEXT } from './__fixtures__/long-text';

/** Most characters of a display name (L-display-name); the app's entry of the shared package leaves it out. */
const DISPLAY_NAME_MAX = 50;

describe('the long fixture values', () => {
  it('the person name is exactly DISPLAY_NAME_MAX characters', () => {
    expect(LONG_TEXT.personName).toHaveLength(DISPLAY_NAME_MAX);
  });

  it('the handle is exactly HANDLE_MAX characters of handle characters', () => {
    expect(HANDLE_MAX).toBe(20);
    expect(LONG_TEXT.handle).toHaveLength(HANDLE_MAX);
    expect(LONG_TEXT.handle).toMatch(/^test_[a-z0-9_.]+$/);
  });

  it('the bio is exactly BIO_MAX characters', () => {
    expect(BIO_MAX).toBe(160);
    expect(LONG_TEXT.bio).toHaveLength(BIO_MAX);
  });

  it('the office title is at least 100 characters', () => {
    expect(LONG_TEXT.officeTitle.length).toBeGreaterThanOrEqual(100);
  });

  it('the place name starts with Fixture', () => {
    expect(LONG_TEXT.placeName.startsWith('Fixture ')).toBe(true);
  });

  it('the email is at example.test', () => {
    expect(LONG_TEXT.email.endsWith('@example.test')).toBe(true);
  });

  it('the link is https', () => {
    expect(new URL(LONG_TEXT.url).protocol).toBe('https:');
  });

  it('caption, comment and message are 1,000 characters each', () => {
    expect(LONG_TEXT.caption).toHaveLength(1000);
    expect(LONG_TEXT.comment).toHaveLength(1000);
    expect(LONG_TEXT.message).toHaveLength(1000);
  });

  it('the figures are seven digits', () => {
    expect(LONG_NUMBERS.count).toBeGreaterThanOrEqual(1_000_000);
    expect(LONG_NUMBERS.votes).toBeGreaterThanOrEqual(1_000_000);
    expect(LONG_NUMBERS.moneyCents).toBe(123_456_700);
  });
});
