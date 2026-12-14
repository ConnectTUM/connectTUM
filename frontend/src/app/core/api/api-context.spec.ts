/**
 * Verifies authentication modes as Angular request metadata. Isolated contexts
 * and cloned requests exercise interceptor inputs without involving a backend.
 */
import { HttpContext, HttpRequest } from '@angular/common/http';
import { describe, expect, it } from 'vitest';

import { AUTH_MODE, AuthMode } from './api-context';

describe('API HTTP context', () => {
  it('defaults to required authentication', () => {
    const context = new HttpContext();

    expect(context.get(AUTH_MODE)).toBe('required');
  });

  const authModes: AuthMode[] = [
    'none',
    'session',
    'required',
  ];

  it.each(authModes)('supports the %s authentication mode', (mode) => {
    const context = new HttpContext().set(AUTH_MODE, mode);

    expect(context.get(AUTH_MODE)).toBe(mode);
  });

  it('keeps independently created contexts isolated', () => {
    const firstContext = new HttpContext().set(AUTH_MODE, 'none');
    const secondContext = new HttpContext();

    expect(firstContext.get(AUTH_MODE)).toBe('none');
    expect(secondContext.get(AUTH_MODE)).toBe('required');
  });

  it('provides the default mode for an HTTP request', () => {
    const request = new HttpRequest('GET', '/api/v1/profiles/me');

    expect(request.context.get(AUTH_MODE)).toBe('required');
  });

  it('allows an HTTP request to override the default mode', () => {
    const request = new HttpRequest(
      'POST',
      '/api/v1/auth/login',
      null,
      {
        context: new HttpContext().set(AUTH_MODE, 'none'),
      }
    );

    expect(request.context.get(AUTH_MODE)).toBe('none');
  });

  it('preserves authentication metadata when cloning a request', () => {
    const request = new HttpRequest(
      'GET',
      '/api/v1/auth/me',
      {
        context: new HttpContext().set(AUTH_MODE, 'session'),
      }
    );

    const clonedRequest = request.clone({
      setHeaders: {
        Authorization: 'Bearer test-token',
      },
    });

    expect(clonedRequest.context.get(AUTH_MODE)).toBe('session');
  });

  it('does not expose authentication metadata as HTTP headers', () => {
    const request = new HttpRequest(
      'GET',
      '/api/v1/auth/me',
      {
        context: new HttpContext().set(AUTH_MODE, 'session'),
      }
    );

    expect(request.headers.keys()).toEqual([]);
  });
});
