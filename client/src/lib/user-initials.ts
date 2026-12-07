// Initials-only user identity (DESIGN.md §2/FR-005): the platform never
// uploads avatars, so every user chip renders the first letters of the
// first and last name parts.
export function userInitials(fullNameAr: string): string {
  const parts = fullNameAr.trim().split(/\s+/).filter((part) => part.length > 0);
  if (parts.length === 0) return 'م';
  const first = parts[0]?.charAt(0) ?? 'م';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : '';
  return `${first}${last}`;
}
