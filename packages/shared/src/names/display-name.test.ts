import { describe, expect, it } from 'vitest';
import { displayPersonName } from './display-name.ts';

// Every name here is invented; the shapes are those that sources print.

const GROUPS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  'a name in capitals gets initial capitals': [
    ['MELANIE WILSON', 'Melanie Wilson'],
    ['MELANIE D WILSON', 'Melanie D Wilson'],
    ['MELANIE D. WILSON', 'Melanie D. Wilson'],
    ['M WILSON', 'M Wilson'],
    ['WILSON', 'Wilson'],
    ['JOSÉ NÚÑEZ', 'José Núñez'],
    ['ÉLODIE MARCHÉ', 'Élodie Marché'],
    ['MELANIE  WILSON ', 'Melanie Wilson'],
  ],
  'a name in lower case gets them too': [
    ['melanie d wilson', 'Melanie D Wilson'],
    ['tj mccrane', 'TJ McCrane'],
    ['j.r. holt iii', 'J.R. Holt III'],
    ['wren o’dell-hart', 'Wren O’Dell-Hart'],
  ],
  'Mc and O and the other apostrophes with a known form': [
    ['ROSA MCCRANE', 'Rosa McCrane'],
    ['ROSA MCGEE', 'Rosa McGee'],
    ["TESS O'BRANNON", "Tess O'Brannon"],
    ['TESS O’BRANNON', 'Tess O’Brannon'],
    ["NICO D'ARVELLO", "Nico D'Arvello"],
    ["NICO DELL'ORTA", "Nico Dell'Orta"],
    ['ROSA MC CRANE', 'Rosa Mc Crane'],
  ],
  'Mac only where the second capital is the usual spelling': [
    ['ROSA MACDONALD', 'Rosa MacDonald'],
    ['ROSA MACKEY', 'Rosa Mackey'],
    ['TONY MACIAS', 'Tony Macias'],
    ['MACK HOLT', 'Mack Holt'],
    ['MACKENZIE HOLT', 'Mackenzie Holt'],
  ],
  'both parts of a hyphenated name': [
    ['ANA PEÑA-GARZA', 'Ana Peña-Garza'],
    ['JEAN-MARIE HOLT', 'Jean-Marie Holt'],
    ['JO-ANN HEMING-MCCRANE', 'Jo-Ann Heming-McCrane'],
    ["ANA HOLT-O'DELL", "Ana Holt-O'Dell"],
  ],
  'particles keep the first letter the source gave them': [
    ['JON VAN WERKEN', 'Jon Van Werken'],
    ['ANA DE LA TORRE', 'Ana De La Torre'],
    ['CLAY VAN DE BRANDT', 'Clay Van De Brandt'],
    ['jon van werken', 'Jon van Werken'],
    ['ana de la torre', 'Ana de la Torre'],
    ['ANA de la TORRE', 'Ana de la Torre'],
    ['JASON ST ORRIN', 'Jason St Orrin'],
    ['JASON ST. ORRIN', 'Jason St. Orrin'],
    ['jason st orrin', 'Jason St Orrin'],
    ['VAN HOLT', 'Van Holt'],
    ['van holt', 'Van Holt'],
  ],
  'two surnames without a comma keep their order': [
    ['MARIA GARZA LUNA', 'Maria Garza Luna'],
    ['ALFREDO MONTES DE OCA', 'Alfredo Montes De Oca'],
  ],
  'suffixes and letters after a name': [
    ['PRESTON HOLT JR', 'Preston Holt Jr'],
    ['PRESTON HOLT JR.', 'Preston Holt Jr.'],
    ['PRESTON HOLT, JR.', 'Preston Holt, Jr.'],
    ['PRESTON HOLT SR', 'Preston Holt Sr'],
    ['PRESTON HOLT II', 'Preston Holt II'],
    ['PRESTON HOLT III', 'Preston Holt III'],
    ['PRESTON HOLT IV', 'Preston Holt IV'],
    ['PRESTON HOLT V', 'Preston Holt V'],
    ['PRESTON HOLT 3RD', 'Preston Holt 3rd'],
    ['PRESTON P HOLT Jr', 'Preston P Holt Jr'],
    ['RENEE HOLT MD', 'Renee Holt MD'],
    ['RENEE HOLT, M.D.', 'Renee Holt, M.D.'],
    ['RENEE HOLT PHD', 'Renee Holt PhD'],
    ['RENEE HOLT, ESQ.', 'Renee Holt, Esq.'],
    ['DR RENEE HOLT', 'Dr Renee Holt'],
    ['DR. RENEE HOLT', 'Dr. Renee Holt'],
    ['MRS HOLT', 'Mrs Holt'],
  ],
  'initials stay initials': [
    ['JJ HOLT', 'JJ Holt'],
    ['TJ HOLT', 'TJ Holt'],
    ['AJ HOLT', 'AJ Holt'],
    ['J.R. HOLT', 'J.R. Holt'],
    ['J. R. HOLT', 'J. R. Holt'],
    ['J R HOLT', 'J R Holt'],
    ['JR HOLT', 'JR Holt'],
    ['JHM HOLT', 'JHM Holt'],
    // Initials or a short name: the source's capitals stay.
    ['CA HOLT', 'CA Holt'],
    ['DR HOLT', 'DR Holt'],
  ],
  'short names are names': [
    ['AL HOLT', 'Al Holt'],
    ['ED HOLT', 'Ed Holt'],
    ['JO HOLT', 'Jo Holt'],
    ['WM HOLT', 'Wm Holt'],
    ['WM. HOLT', 'Wm. Holt'],
    ['LAM NG', 'Lam Ng'],
    ['LINH LE', 'Linh Le'],
    ['KIM DO', 'Kim Do'],
    ['LI WU', 'Li Wu'],
  ],
  nicknames: [
    ['RUSSELL "RUSTY" HOLT', 'Russell "Rusty" Holt'],
    ['RUSSELL “RUSTY” HOLT', 'Russell “Rusty” Holt'],
    ["RUSSELL 'RUSTY' HOLT", "Russell 'Rusty' Holt"],
    ['RUSSELL (RUSTY) HOLT JR', 'Russell (Rusty) Holt Jr'],
    ['EUGENE JOSEPH "EJ" HOLT', 'Eugene Joseph "EJ" Holt'],
  ],
  'a capital inside a word that the source wrote stays': [
    ['ROSA McCRANE', 'Rosa McCrane'],
    ['ROSA MacDORAN', 'Rosa MacDoran'],
    ['ROSA DeSOLA', 'Rosa DeSola'],
    ['ROSA VanHOLT-HART', 'Rosa VanHolt-Hart'],
  ],
  'a surname before a comma goes last': [
    ['WILSON, MELANIE', 'Melanie Wilson'],
    ['WILSON, MELANIE D', 'Melanie D Wilson'],
    ['WILSON,MELANIE D.', 'Melanie D. Wilson'],
    ['Wilson, Melanie D.', 'Melanie D. Wilson'],
    ['HOLT JR, PRESTON P', 'Preston P Holt Jr'],
    ['HOLT, PRESTON P JR', 'Preston P Holt Jr'],
    ['HOLT, PRESTON P, JR.', 'Preston P Holt Jr.'],
    ['HOLT III, PRESTON', 'Preston Holt III'],
    ['MCCRANE, ROSA', 'Rosa McCrane'],
    ["O'BRANNON, TESS", "Tess O'Brannon"],
    ['PEÑA-GARZA, ANA', 'Ana Peña-Garza'],
    ['VAN DE BRANDT, CLAY', 'Clay Van De Brandt'],
    ['van der Holt, Anna', 'Anna van der Holt'],
    ['GARZA LUNA, MARIA E', 'Maria E Garza Luna'],
    ['HOLT, RUSSELL "RUSTY"', 'Russell "Rusty" Holt'],
    ['HOLT, J R', 'J R Holt'],
  ],
  'a title after the given names goes first': [
    ['HOLT, PRESTON P MR.', 'Mr. Preston P Holt'],
    ['Holt, Preston Paul Mr.', 'Mr. Preston Paul Holt'],
    ['HOLT, PRESTON MR.', 'Mr. Preston Holt'],
    ['HOLT, RENEE ANN DR', 'Dr Renee Ann Holt'],
    ['HOLT, RENEE MRS', 'Mrs Renee Holt'],
    ['HOLT, PRESTON MR', 'Mr Preston Holt'],
    ['HOLT, RENEE ANN MS.', 'Ms. Renee Ann Holt'],
    ['HOLT, PRESTON P DR. JR.', 'Dr. Preston P Holt Jr.'],
    ['HOLT JR, PRESTON P MR.', 'Mr. Preston P Holt Jr'],
  ],
  'a last word that may be initials or a place moves nothing': [
    ['HOLT, PRESTON DR', 'Holt, Preston DR'],
    ['HOLT, RENEE ANN MS', 'Holt, Renee Ann MS'],
    ['HOLT, MR.', 'Holt, Mr.'],
    ['HOLT, P MR.', 'Holt, P Mr.'],
  ],
  'a comma that may mean something else moves nothing': [
    ['GARZA LUNA, MARIA', 'Garza Luna, Maria'],
    ['MELANIE WILSON, TREASURER', 'Melanie Wilson, Treasurer'],
    ['WILSON, MAYOR', 'Wilson, Mayor'],
    ['WILSON, D', 'Wilson, D'],
    ['WILSON, TX', 'Wilson, TX'],
    ['Preston Holt, Jr.', 'Preston Holt, Jr.'],
    ['Renee Holt, MD', 'Renee Holt, MD'],
    ['HOLT, JR', 'Holt, Jr'],
    ['WILSON, MELANIE, TREASURER', 'Wilson, Melanie, Treasurer'],
  ],
  'a name the source wrote with its own capitals is not touched': [
    ['Melanie D Wilson', 'Melanie D Wilson'],
    ['Rosa McCrane', 'Rosa McCrane'],
    ['Rosa Mccrane', 'Rosa Mccrane'],
    ['Rosa deSola', 'Rosa deSola'],
    ['Anna van der Holt', 'Anna van der Holt'],
    ['RaShaun LaVelle', 'RaShaun LaVelle'],
    ['Melanie WILSON', 'Melanie WILSON'],
    ['WILSON Melanie', 'WILSON Melanie'],
    ['bell Hooper', 'bell Hooper'],
    ['Melanie  Wilson', 'Melanie  Wilson'],
  ],
  'no certain form: the source’s form stays': [
    ["SHA'NIYA HOLT", "SHA'NIYA HOLT"],
    ["T'WANA HOLT", "T'WANA HOLT"],
    ["KEALI'I HOLT", "KEALI'I HOLT"],
    ['LINH THI DO', 'LINH THI DO'],
    ['THI LE VI', 'THI LE VI'],
    ['CH. HOLT', 'CH. HOLT'],
    ['ca holt', 'ca holt'],
    ['MELANIE WILSON & JON HOLT', 'MELANIE WILSON & JON HOLT'],
    ['MELANIE WILSON/JON HOLT', 'MELANIE WILSON/JON HOLT'],
    ['MELANIE WILSON UNTIL 092024', 'MELANIE WILSON UNTIL 092024'],
    ['WILSON MELANIE 4', 'WILSON MELANIE 4'],
    ['', ''],
    ['  ', '  '],
    ['J R', 'J R'],
  ],
};

describe('displayPersonName', () => {
  for (const [group, rows] of Object.entries(GROUPS)) {
    describe(group, () => {
      for (const [source, shown] of rows) {
        it(`${JSON.stringify(source)} is shown as ${JSON.stringify(shown)}`, () => {
          expect(displayPersonName(source)).toBe(shown);
        });
      }
    });
  }

  it('the shown form, read again, is the same', () => {
    for (const [, shown] of Object.values(GROUPS).flat()) {
      expect(displayPersonName(shown)).toBe(shown);
    }
  });

  it('a surname first without a comma keeps its order: nothing says which word is the surname', () => {
    expect(displayPersonName('WILSON MELANIE D')).toBe('Wilson Melanie D');
  });

  it('never adds, drops or changes a letter', () => {
    const letters = (text: string) =>
      Array.from(text.normalize('NFC').toLocaleLowerCase('en-US').replace(/[\s,]/gu, ''))
        .sort()
        .join('');
    for (const [source, shown] of Object.values(GROUPS).flat()) {
      expect(letters(shown)).toBe(letters(source));
    }
  });
});
