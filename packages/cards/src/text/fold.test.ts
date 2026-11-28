import { describe, expect, it } from 'vitest';
import type { FontFace } from '../primitives/types.ts';
import { canDraw, foldForCanvas } from './fold.ts';

const FACES: readonly FontFace[] = ['regular', 'medium', 'title', 'label', 'bold'];

describe('fold table', () => {
  it('folds an accented letter outside the faces to its base letter', () => {
    // U+01CE is outside the subset.
    expect(canDraw('Pǎ', 'medium')).toBe(false);
    expect(foldForCanvas('Pǎ', 'medium')).toBe('Pa');
    expect(canDraw('Pa', 'medium')).toBe(true);
  });

  it('keeps a letter the face has', () => {
    // The faces have the Vietnamese letters, so nothing is folded there.
    for (const face of FACES) {
      expect(canDraw('Nguyễn', face), face).toBe(true);
      expect(foldForCanvas('Nguyễn', face), face).toBe('Nguyễn');
    }
    expect(foldForCanvas('Niño', 'medium')).toBe('Niño');
    expect(canDraw('Niño', 'medium')).toBe(true);
  });

  it('turns the okina into a quotation mark', () => {
    for (const face of FACES) {
      expect(canDraw('Hawaiʻi', face), face).toBe(false);
      expect(foldForCanvas('Hawaiʻi', face), face).toBe('Hawai‘i');
      expect(canDraw('Hawai‘i', face), face).toBe(true);
    }
  });

  it('keeps or folds the modifier apostrophe', () => {
    // U+02BC is outside the faces, so it becomes the right quotation mark in every face.
    for (const face of FACES) {
      expect(canDraw('Haleʼiwa', face), face).toBe(false);
      expect(foldForCanvas('Haleʼiwa', face), face).toBe('Hale’iwa');
    }
  });

  it('removes what cannot be folded', () => {
    expect(foldForCanvas('\u{1F642}\u{1F3DB}️\u{1F5F3}', 'medium')).toBe('');
    expect(foldForCanvas('Ann  \u{1F642}  Lee', 'medium')).toBe('Ann Lee');
    expect(foldForCanvas('County\n\tTreasurer ✓', 'bold')).toBe('County Treasurer');
  });

  it('normalizes to NFC first', () => {
    expect(foldForCanvas('Niño', 'medium')).toBe('Niño');
    expect(canDraw('Niño', 'medium')).toBe(true);
  });

  it('every fold result is drawable', () => {
    const samples = [
      'Nguyễn',
      'Pǎ',
      'Hawaiʻi',
      'Haleʼiwa',
      'Ann  \u{1F642}  Lee',
      '\u{1F642}\u{1F642}',
      'Fixture Đà Nẵng → ✓',
      'Niño',
    ];
    for (const face of FACES) {
      for (const text of samples) {
        expect(canDraw(foldForCanvas(text, face), face), `${face}: ${text}`).toBe(true);
      }
    }
  });

  it('a handle is always drawable in medium', () => {
    expect(canDraw('@carol_wynn.2', 'medium')).toBe(true);
    expect(canDraw('@abcdefghijklmnopqrstuvwxyz_0123456789.', 'medium')).toBe(true);
  });
});
