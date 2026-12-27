/**
 * Logs out. An `import()` holds the name of every file its code is spread over, which are many for
 * the auth feature; from here that list is fetched when a person logs out, not with every page.
 */
export async function endSession(): Promise<void> {
  const { logout } = await import('@/features/auth');
  await logout();
}
