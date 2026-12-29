import { session } from '@/platform/session';

/** Whether this is the app on a phone, which can reach the phone's calendar. The website cannot. */
export function isPhoneApp(): boolean {
  return session.credential === 'bearer';
}
