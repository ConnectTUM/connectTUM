/** Study discovery is the fallback destination for authentication and onboarding. */
export const DEFAULT_AUTH_DESTINATION = '/discover/study';

/**
 * Exact paths eligible for redirect and recovery navigation. The routed
 * `/discover/study/matching` path is absent, so it falls back to study discovery
 * whenever it passes through this allowlist.
 */
const allowedPaths = new Set([
  DEFAULT_AUTH_DESTINATION,
  '/discover/language',
  '/groups',
  '/profile',
  '/settings',
  '/admin/reports',
  '/admin/feedback',
]);

/**
 * Resolves a requested return destination to an allowed application URL.
 * The raw path before the first query or fragment delimiter must match
 * exactly. Absolute and protocol-relative URLs, encoded path aliases,
 * traversal and other path variants fall back to study discovery.
 *
 * Missing input, raw ASCII spaces or control characters, backslashes and
 * malformed percent encoding anywhere in the URL also use the fallback.
 * A permitted URL is returned verbatim, preserving its query and fragment.
 * Callers carry the URL in `returnUrl` through sign-in, email verification
 * and onboarding. The root also uses this policy for session recovery and
 * extracts the nested `returnUrl` when the saved route is onboarding.
 * Route guards decide access again when navigation resumes.
 */
export function resolveReturnUrl(value: string | null | undefined): string {
  if (!value || Array.from(value).some(character => {
    const code = character.charCodeAt(0);
    return code <= 32 || code === 127 || character === '\\';
  })) {
    return DEFAULT_AUTH_DESTINATION;
  }

  const path = value.split(/[?#]/, 1)[0];

  if (!allowedPaths.has(path)) {
    return DEFAULT_AUTH_DESTINATION;
  }

  // Decode only to validate the encoding. Angular receives the original URL.
  try {
    decodeURIComponent(value);
  } catch {
    return DEFAULT_AUTH_DESTINATION;
  }

  return value;
}
