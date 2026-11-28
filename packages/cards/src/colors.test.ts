import { color, issue } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { artRoles, canvasColorsFrom } from './colors.ts';

const light = canvasColorsFrom('light', color.light, issue);
const dark = canvasColorsFrom('dark', color.dark, issue);

describe('canvasColorsFrom', () => {
  it('copies the eleven core colors of the light theme', () => {
    const { issue: issues, ...core } = light;
    expect(core).toEqual({
      theme: 'light',
      bg: '#F6F7FC',
      surface: '#FFFFFF',
      text: '#111433',
      textSecondary: '#565B7A',
      ruleSoft: '#E0E4F0',
      accent: '#D92D3A',
      highlight: '#FF6A5C',
      onHighlight: '#111433',
      posterBg: '#2747F5',
      posterText: '#FFFFFF',
      posterTextSecondary: '#E4E8FF',
    });
    expect(Object.keys(issues).sort()).toEqual(Object.keys(issue).sort());
  });

  it('copies the eleven core colors of the dark theme from the dark tokens', () => {
    const { issue: issues, ...core } = dark;
    expect(core).toEqual({
      theme: 'dark',
      bg: color.dark.bg,
      surface: color.dark.surface,
      text: color.dark.text,
      textSecondary: color.dark.textSecondary,
      ruleSoft: color.dark.ruleSoft,
      accent: color.dark.accent,
      highlight: color.dark.highlight,
      onHighlight: color.dark.onHighlight,
      posterBg: color.dark.posterBg,
      posterText: color.dark.posterText,
      posterTextSecondary: color.dark.posterTextSecondary,
    });
    expect(Object.keys(issues).sort()).toEqual(Object.keys(issue).sort());
  });

  it('holds only the eleven core colors, the theme and the issues', () => {
    expect(Object.keys(light).sort()).toEqual(
      [
        'accent',
        'bg',
        'highlight',
        'issue',
        'onHighlight',
        'posterBg',
        'posterText',
        'posterTextSecondary',
        'ruleSoft',
        'surface',
        'text',
        'textSecondary',
        'theme',
      ].sort(),
    );
  });

  it("gives an issue the theme's fill and the dark value as its poster color", () => {
    expect(light.issue.climate).toEqual({ fill: '#2C9038', poster: '#56B65D', on: '#111433' });
    expect(dark.issue.climate).toEqual({ fill: '#56B65D', poster: '#56B65D', on: '#111433' });
  });

  it('holds no entry for an issue id the tokens do not have', () => {
    expect(light.issue['unknown-id']).toBeUndefined();
    expect(Object.hasOwn(light.issue, 'unknown-id')).toBe(false);
    expect(canvasColorsFrom('light', color.light, {}).issue).toEqual({});
  });

  it('reads the issues it is given and no token module of its own', () => {
    const colors = canvasColorsFrom('dark', color.light, {
      one: { light: 'one-light', dark: 'one-dark', on: 'one-on' },
    });
    expect(colors.theme).toBe('dark');
    expect(colors.text).toBe('#111433');
    expect(colors.issue).toEqual({ one: { fill: 'one-dark', poster: 'one-dark', on: 'one-on' } });
  });
});

describe('artRoles', () => {
  it('on paper with no issue takes the secondary text color as its tone', () => {
    expect(artRoles(light, null, 'paper')).toEqual({
      ink: '#111433',
      paper: '#FFFFFF',
      tone: '#565B7A',
      spot: '#D92D3A',
    });
  });

  it("on a poster takes the poster colors and the issue's dark value", () => {
    expect(artRoles(light, 'climate', 'poster')).toEqual({
      ink: '#FFFFFF',
      paper: '#2747F5',
      tone: '#56B65D',
      spot: '#D92D3A',
    });
  });

  it("on paper takes the issue's fill of the theme", () => {
    expect(artRoles(light, 'climate', 'paper').tone).toBe('#2C9038');
    expect(artRoles(dark, 'climate', 'paper').tone).toBe('#56B65D');
  });

  it('falls back to the secondary text color for an issue id it does not hold', () => {
    expect(artRoles(light, 'unknown-id', 'paper').tone).toBe(light.textSecondary);
    expect(artRoles(light, 'unknown-id', 'poster').tone).toBe(light.posterTextSecondary);
    expect(artRoles(light, null, 'poster').tone).toBe(light.posterTextSecondary);
  });

  it('does not read a name an object inherits as an issue', () => {
    expect(artRoles(light, 'toString', 'paper').tone).toBe(light.textSecondary);
    expect(artRoles(light, 'constructor', 'poster').tone).toBe(light.posterTextSecondary);
  });
});
