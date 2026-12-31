import { describe, expect, it } from 'vitest';

import { asksBeforeSaving, shownFileName } from './private-files';

describe('asksBeforeSaving', () => {
  it.each([
    'setup.exe',
    'SETUP.EXE',
    'photo.jpg.exe',
    'run.sh',
    'install.dmg',
    'app.apk',
    'macro.docm',
    'page.html',
    'drawing.svg',
    'setup.exe ',
    'setup.exe.',
    // Written from right to left, this one looks like a picture.
    'photo\u202Egpj.exe',
    'setup.e\u200Bxe',
  ])('asks before %j', (name) => {
    expect(asksBeforeSaving(name)).toBe(true);
  });

  it.each(['agenda.pdf', 'exe.pdf', 'notes.txt', 'walk.mp4', 'budget.xlsx', 'README', ''])(
    'saves %j at once',
    (name) => {
      expect(asksBeforeSaving(name)).toBe(false);
    },
  );
});

describe('shownFileName', () => {
  it('shows a name in the order its letters have, on one line', () => {
    expect(shownFileName('photo\u202Egpj.exe')).toBe('photogpj.exe');
    expect(shownFileName('two\nlines\u0000.pdf')).toBe('two lines.pdf');
    expect(shownFileName('../../etc/run.sh')).toBe('run.sh');
    expect(shownFileName('Übersicht 日本.pdf')).toBe('Übersicht 日本.pdf');
  });
});
