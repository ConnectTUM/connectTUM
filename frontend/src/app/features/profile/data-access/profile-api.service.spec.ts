/**
 * Checks the profile client’s GET and PATCH contracts with
 * HttpTestingController. Assertions cover request context, payload
 * preservation, subscription timing and forwarding of raw responses or errors.
 * ProfileService owns runtime acceptance.
 */
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AUTH_MODE } from '../../../core/api/api-context';
import { getApiErrorCode } from '../../../core/api/api-error';
import { ProfileApiService } from './profile-api.service';
import { ProfileResponse, ProfileUpdate } from './profile.models';

describe('ProfileApiService', () => {
  let service: ProfileApiService;
  let httpTesting: HttpTestingController;

  const url = '/api/v1/profiles/me';
  const incomplete: ProfileResponse = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    first_name: 'Test',
    last_name: 'Student',
    degree_program: null,
    degree_level: null,
    semester: null,
    native_language: null,
    bio: null,
    learning_languages: null,
    academic_goals: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    is_complete: false,
  };

  const onboarding: ProfileUpdate = {
    degree_program: 'Information Systems',
    degree_level: 'Bachelor',
    semester: 5,
    native_language: 'Turkish',
  };

  const complete: ProfileResponse = {
    ...incomplete,
    degree_program: 'Information Systems',
    degree_level: 'Bachelor',
    semester: 5,
    native_language: 'Turkish',
    is_complete: true,
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });

    service = TestBed.inject(ProfileApiService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTesting.verify();
  });

  it.each([incomplete, complete])('returns the server profile unchanged', (profile) => {
    const next = vi.fn();

    service.getMyProfile().subscribe({ next });

    const request = httpTesting.expectOne({ method: 'GET', url });
    expect(request.request.body).toBeNull();
    request.flush(profile);

    expect(next).toHaveBeenCalledExactlyOnceWith(profile);
  });

  it('submits onboarding fields and returns the completed profile', () => {
    const next = vi.fn();

    service.updateMyProfile(onboarding).subscribe({ next });

    const request = httpTesting.expectOne({ method: 'PATCH', url });
    expect(request.request.body).toEqual(onboarding);
    request.flush(complete);

    expect(next).toHaveBeenCalledExactlyOnceWith(complete);
  });

  const updates: ProfileUpdate[] = [
    {},
    { semester: 6 },
    { bio: null },
    { learning_languages: [] },
    { learning_languages: null },
    {
      learning_languages: [
        { language: 'German', proficiency: 'C1', goal: 'Conversation' },
      ],
    },
  ];

  it.each(updates)('preserves partial update payload %j', (payload) => {
    service.updateMyProfile(payload).subscribe();

    const request = httpTesting.expectOne({ method: 'PATCH', url });
    expect(request.request.body).toEqual(payload);
    request.flush(complete);
  });

  const endpoints = [
    { method: 'GET', execute: () => service.getMyProfile() },
    { method: 'PATCH', execute: () => service.updateMyProfile(onboarding) },
  ];

  it.each(endpoints)('configures $method as a protected request', ({ method, execute }) => {
    execute().subscribe();

    const request = httpTesting.expectOne({ method, url });
    expect(request.request.context.get(AUTH_MODE)).toBe('required');
    expect(request.request.timeout).toBe(15_000);
    expect(request.request.headers.has('Authorization')).toBe(false);
    expect(request.request.headers.has('Cookie')).toBe(false);
    expect(request.request.headers.has('Origin')).toBe(false);
    expect(request.request.withCredentials).toBe(false);
    request.flush(complete);
  });

  it('uses independent contexts for separate requests', () => {
    service.getMyProfile().subscribe();
    service.updateMyProfile(onboarding).subscribe();

    const first = httpTesting.expectOne({ method: 'GET', url });
    const second = httpTesting.expectOne({ method: 'PATCH', url });
    expect(first.request.context).not.toBe(second.request.context);
    first.request.context.set(AUTH_MODE, 'none');
    expect(second.request.context.get(AUTH_MODE)).toBe('required');
    first.flush(incomplete);
    second.flush(complete);
  });

  it.each(endpoints)('defers $method until subscription', ({ method, execute }) => {
    const response$ = execute();
    httpTesting.expectNone(url);

    response$.subscribe();
    httpTesting.expectOne({ method, url }).flush(complete);
  });

  it('does not cache independent profile retrievals', () => {
    const response$ = service.getMyProfile();
    response$.subscribe();
    response$.subscribe();

    const requests = httpTesting.match({ method: 'GET', url });
    expect(requests).toHaveLength(2);
    requests.forEach((request) => request.flush(complete));
  });

  it.each([
    { status: 401, body: { code: 'INVALID_ACCESS_TOKEN', detail: 'Invalid token' } },
    { status: 403, body: { code: 'PROFILE_COMPLETION_REQUIRED', detail: 'Complete your profile before continuing' } },
    { status: 404, body: { detail: 'Profile not found' } },
    { status: 409, body: { code: 'REQUIRED_PROFILE_FIELDS_CANNOT_BE_CLEARED', detail: 'Required profile fields cannot be cleared' } },
    { status: 422, body: { detail: [{ loc: ['body', 'semester'], msg: 'Invalid value' }] } },
    { status: 503, body: { code: 'DATABASE_UNAVAILABLE', detail: 'Database temporarily unavailable' } },
  ])('propagates HTTP $status without service-level retry', ({ status, body }) => {
    const next = vi.fn();
    const error = vi.fn();

    service.updateMyProfile(onboarding).subscribe({ next, error });

    httpTesting.expectOne({ method: 'PATCH', url }).flush(body, {
      status,
      statusText: 'Request failed',
    });

    expect(next).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status, error: body })
    );
    httpTesting.expectNone(url);
  });

  it('propagates a missing profile on retrieval', () => {
    const error = vi.fn();
    service.getMyProfile().subscribe({ error });

    httpTesting.expectOne({ method: 'GET', url }).flush(
      { detail: 'Profile not found' },
      { status: 404, statusText: 'Not Found' }
    );

    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: 404 })
    );
  });

  it('preserves rate-limit headers', () => {
    const error = vi.fn();
    service.getMyProfile().subscribe({ error });

    httpTesting.expectOne({ method: 'GET', url }).flush(
      { code: 'AUTH_RATE_LIMITED', detail: 'Too many authentication requests' },
      {
        status: 429,
        statusText: 'Too Many Requests',
        headers: { 'Retry-After': '60' },
      }
    );

    expect(error).toHaveBeenCalledTimes(1);
    const response = error.mock.calls[0][0] as HttpErrorResponse;
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(getApiErrorCode(response)).toBe('AUTH_RATE_LIMITED');
  });

  it.each(endpoints)('propagates $method network errors', ({ method, execute }) => {
    const error = vi.fn();
    execute().subscribe({ error });

    httpTesting.expectOne({ method, url }).error(new ProgressEvent('error'));

    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: 0 })
    );
    httpTesting.expectNone(url);
  });
});
