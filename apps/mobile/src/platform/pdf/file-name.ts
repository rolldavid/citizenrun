// The name a filled form is saved and shared under (PM-pdf).

const MAX_STEM = 60;

/** The title reduced to ASCII letters, digits and single hyphens, at most 60 characters, plus `.pdf`. */
export function pdfFileName(title: string): string {
  let stem = title
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (stem.length > MAX_STEM) {
    stem = stem.slice(0, MAX_STEM).replace(/-+$/, '');
  }
  return stem === '' ? 'form.pdf' : `${stem}.pdf`;
}
