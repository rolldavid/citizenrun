/** The sections of an office page that have an address of their own. */
export const OFFICE_SECTION_ADDRESSES = ['results'] as const;

export type OfficeSectionAddress = (typeof OFFICE_SECTION_ADDRESSES)[number];

/** The page of an office opened at a section, the same in the app and on the web: "/office/<slug>?section=results". */
export function officeSectionPath(slug: string, section: OfficeSectionAddress): string {
  return `/office/${slug}?section=${section}`;
}

/** The section an address names by `?section=`; null for none and for a word this build does not know. */
export function officeSectionOf(value: string | null): OfficeSectionAddress | null {
  return OFFICE_SECTION_ADDRESSES.find((section) => section === value) ?? null;
}
