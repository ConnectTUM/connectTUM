/**
 * Exercises the runtime shape checks used before publishing authentication
 * state. The fixtures vary session metadata and current-user fields at the
 * client boundary. Token signatures and identity-provider behavior are outside
 * this boundary.
 */
import { describe, expect, it } from 'vitest';

import {
  AuthResponse,
  CurrentUserResponse,
} from './auth.models';
import {
  isAuthResponse,
  isCurrentUserResponse,
} from './auth-response.validation';

describe('Authentication response validation', () => {
  // Use valid baseline payloads so malformed field variants isolate the rule under test.
  const authResponse: AuthResponse = {
    access_token: 'test-access-token',
    expires_in: 3600,
    token_type: 'bearer',
  };

  const currentUserResponse: CurrentUserResponse = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    email: 'student@tum.de',
    role: 'student',
    status: 'active',
    suspended_until: null,
  };

  describe('isAuthResponse', () => {
    it('accepts a valid authentication response', () => {
      expect(isAuthResponse(authResponse)).toBe(true);
    });

    it('accepts additional response properties', () => {
      expect(
        isAuthResponse({
          ...authResponse,
          extra: true,
        })
      ).toBe(true);
    });

    it.each([
      null,
      undefined,
      '',
      'Invalid response',
      3600,
      true,
      [],
      {},
    ])('rejects an invalid response: %j', (value) => {
      expect(isAuthResponse(value)).toBe(false);
    });

    it.each([
      'access_token',
      'expires_in',
      'token_type',
    ] as const)('rejects a response missing %s', (field) => {
      const response: Partial<AuthResponse> = {
        ...authResponse,
      };

      delete response[field];

      expect(isAuthResponse(response)).toBe(false);
    });

    describe('access token', () => {
      it.each([
        '',
        ' ',
        '\t',
        '\n',
        ' test-token',
        'test-token ',
        'test token',
        'test\ttoken',
        'test\ntoken',
        null,
        undefined,
        123,
        true,
        {},
        [],
      ])('rejects an invalid access token: %j', (accessToken) => {
        expect(
          isAuthResponse({
            ...authResponse,
            access_token: accessToken,
          })
        ).toBe(false);
      });

      it('does not require a particular JWT structure', () => {
        expect(
          isAuthResponse({
            ...authResponse,
            access_token: 'opaque-token',
          })
        ).toBe(true);
      });
    });

    describe('expiration', () => {
      it.each([
        1,
        60,
        3600,
      ])('accepts a lifetime of %i seconds', (expiresIn) => {
        expect(
          isAuthResponse({
            ...authResponse,
            expires_in: expiresIn,
          })
        ).toBe(true);
      });

      it.each([
        0,
        -1,
        -3600,
        1.5,
        NaN,
        Infinity,
        -Infinity,
        Number.MAX_SAFE_INTEGER + 1,
        '3600',
        null,
        undefined,
        true,
        {},
        [],
      ])('rejects an invalid expiration: %j', (expiresIn) => {
        expect(
          isAuthResponse({
            ...authResponse,
            expires_in: expiresIn,
          })
        ).toBe(false);
      });
    });

    describe('token type', () => {
      it.each([
        'bearer',
        'Bearer',
        'BEARER',
        'bEaReR',
      ])('accepts the bearer scheme: %s', (tokenType) => {
        expect(
          isAuthResponse({
            ...authResponse,
            token_type: tokenType,
          })
        ).toBe(true);
      });

      it.each([
        '',
        ' ',
        'basic',
        'unknown',
        ' bearer',
        'bearer ',
        null,
        undefined,
        123,
        true,
        {},
        [],
      ])('rejects an invalid token type: %j', (tokenType) => {
        expect(
          isAuthResponse({
            ...authResponse,
            token_type: tokenType,
          })
        ).toBe(false);
      });
    });
  });

  describe('isCurrentUserResponse', () => {
    it('accepts a valid current-user response', () => {
      expect(
        isCurrentUserResponse(currentUserResponse)
      ).toBe(true);
    });

    it('accepts additional response properties', () => {
      expect(
        isCurrentUserResponse({
          ...currentUserResponse,
          extra: true,
        })
      ).toBe(true);
    });

    it.each([
      null,
      undefined,
      '',
      'Invalid response',
      123,
      true,
      [],
      {},
    ])('rejects an invalid response: %j', (value) => {
      expect(isCurrentUserResponse(value)).toBe(false);
    });

    it.each([
      'id',
      'email',
      'role',
      'status',
      'suspended_until',
    ] as const)('rejects a response missing %s', (field) => {
      const response: Partial<CurrentUserResponse> = {
        ...currentUserResponse,
      };

      delete response[field];

      expect(isCurrentUserResponse(response)).toBe(false);
    });

    describe('user identity', () => {
      const invalidValues = [
        '',
        ' ',
        '\t',
        '\n',
        null,
        undefined,
        123,
        true,
        {},
        [],
      ];

      it.each(invalidValues)(
        'rejects an invalid user ID: %j',
        (id) => {
          expect(
            isCurrentUserResponse({
              ...currentUserResponse,
              id,
            })
          ).toBe(false);
        }
      );

      it.each(invalidValues)(
        'rejects an invalid email: %j',
        (email) => {
          expect(
            isCurrentUserResponse({
              ...currentUserResponse,
              email,
            })
          ).toBe(false);
        }
      );
    });

    describe('role', () => {
      it.each([
        'student',
        'admin',
      ])('accepts the %s role', (role) => {
        expect(
          isCurrentUserResponse({
            ...currentUserResponse,
            role,
          })
        ).toBe(true);
      });

      it.each([
        '',
        'administrator',
        'superadmin',
        'guest',
        'STUDENT',
        'ADMIN',
        null,
        undefined,
        123,
        true,
        {},
        [],
      ])('rejects an invalid role: %j', (role) => {
        expect(
          isCurrentUserResponse({
            ...currentUserResponse,
            role,
          })
        ).toBe(false);
      });
    });

    describe('status', () => {
      it.each([
        'active',
        'suspended',
        'banned',
      ])('accepts the %s status', (status) => {
        expect(
          isCurrentUserResponse({
            ...currentUserResponse,
            status,
          })
        ).toBe(true);
      });

      it.each([
        '',
        'pending',
        'inactive',
        'deleted',
        'ACTIVE',
        null,
        undefined,
        123,
        true,
        {},
        [],
      ])('rejects an invalid status: %j', (status) => {
        expect(
          isCurrentUserResponse({
            ...currentUserResponse,
            status,
          })
        ).toBe(false);
      });
    });

    describe('suspension timestamp', () => {
      it('accepts a null suspension timestamp', () => {
        expect(
          isCurrentUserResponse({
            ...currentUserResponse,
            suspended_until: null,
          })
        ).toBe(true);
      });

      it.each([
        '2027-01-01T12:00:00Z',
        '2027-01-01T12:00:00+00:00',
        '2027-01-01T13:00:00+01:00',
        '2027-01-01T12:00:00.123456Z',
      ])('accepts a suspension timestamp: %s', (timestamp) => {
        expect(
          isCurrentUserResponse({
            ...currentUserResponse,
            status: 'suspended',
            suspended_until: timestamp,
          })
        ).toBe(true);
      });

      it.each([
        '',
        ' ',
        'not-a-date',
        '2027-13-01T12:00:00Z',
        undefined,
        123,
        true,
        {},
        [],
      ])('rejects an invalid timestamp: %j', (timestamp) => {
        expect(
          isCurrentUserResponse({
            ...currentUserResponse,
            suspended_until: timestamp,
          })
        ).toBe(false);
      });
    });
  });
});
