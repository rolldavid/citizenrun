/**
 * Whether codes and emails about ways in go to an address of this status: a complaint stops every other
 * email and never these (D-1257).
 */
export const takesAccountMail = (emailStatus: string): boolean =>
  emailStatus === 'ok' || emailStatus === 'complained';
