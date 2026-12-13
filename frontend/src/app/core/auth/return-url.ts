export const DEFAULT_AUTH_DESTINATION = '/discover/study';

const allowedPaths = new Set([
  DEFAULT_AUTH_DESTINATION,
  '/discover/language',
  '/groups',
  '/profile',
  '/settings',
  '/admin/reports',
  '/admin/feedback',
]);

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

  // Reject malformed percent encoding before passing the URL to Angular.
  try {
    decodeURIComponent(value);
  } catch {
    return DEFAULT_AUTH_DESTINATION;
  }

  return value;
}
