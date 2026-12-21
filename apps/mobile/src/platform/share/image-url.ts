/** The office's share image: always the light theme, never with a session (CARD-share-image, E-WEB-14). */
export function shareImageUrl(apiOrigin: string, officeId: string, locale: string): string {
  return (
    apiOrigin +
    '/og/office/' +
    encodeURIComponent(officeId) +
    '.png?format=share&theme=light&locale=' +
    encodeURIComponent(locale)
  );
}
