/**
 * Exercises the allowlist and fallback for return navigation as a pure URL
 * decision. Accepted cases include query and fragment data on a permitted
 * destination.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AUTH_DESTINATION, resolveReturnUrl } from './return-url';

describe('resolveReturnUrl', () => {
  it.each([
    '/discover/study',
    '/discover/language',
    '/groups',
    '/profile',
    '/settings',
    '/admin/reports',
    '/admin/feedback',
    '/groups?tab=joined#details',
    '/groups?search=study%20group',
  ])('preserves %s', (url) => {
    expect(resolveReturnUrl(url)).toBe(url);
  });

  it.each([
    null, undefined, '', '/', '/login', '/register', '/verify-email',
    '/unknown', 'groups', 'https://example.com/groups', '//example.com',
    '/\\example.com', '/groups/../login', '/groups;foo=bar',
    '/%67roups', '/groups(aux:login)', '/groups?x=%ZZ',
    '/groups?x=%FF', '/groups\n', ' /groups',
  ])('rejects %s', (url) => {
    expect(resolveReturnUrl(url)).toBe(DEFAULT_AUTH_DESTINATION);
  });
});
