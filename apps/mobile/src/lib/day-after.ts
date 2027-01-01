/** The day it is after so many seconds, where the device is ("January 7"). */
export function dayAfter(seconds: number, locale: string): string {
  return dayOf(new Date(Date.now() + seconds * 1000), locale);
}

export function dayOf(at: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric' }).format(at);
}
