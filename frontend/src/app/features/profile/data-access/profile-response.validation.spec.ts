/**
 * Exercises runtime validation of representative complete and incomplete
 * profiles. Completeness is accepted as a server-provided boolean, while the
 * guard checks the fields’ shapes.
 */
import { describe, expect, it } from 'vitest';

import { ProfileResponse } from './profile.models';
import { isProfileResponse } from './profile-response.validation';

describe('isProfileResponse', () => {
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

  const complete: ProfileResponse = {
    ...incomplete,
    degree_program: 'Information Systems',
    degree_level: 'Bachelor',
    semester: 5,
    native_language: 'Turkish',
    bio: '',
    academic_goals: 'Learn together',
    learning_languages: [
      { language: 'German', proficiency: 'C1', goal: 'Conversation' },
    ],
    is_complete: true,
  };

  it.each([incomplete, complete])('accepts a valid profile', (profile) => {
    expect(isProfileResponse(profile)).toBe(true);
  });

  it.each([null, undefined, [], {}, 42, 'profile', true].map((value) => ({ value })))(
    'rejects invalid top-level value $value', ({ value }) => {
      expect(isProfileResponse(value)).toBe(false);
    }
  );

  // Drop one field at a time from the baseline so nullable values and missing fields can be
  // evaluated independently.
  it.each(Object.keys(incomplete))('rejects missing field %s', (field) => {
    const response: Record<string, unknown> = { ...incomplete };
    delete response[field];
    expect(isProfileResponse(response)).toBe(false);
  });

  it.each(['id', 'first_name', 'last_name'])('rejects invalid %s', (field) => {
    for (const value of ['', '  ', null, 123]) {
      expect(isProfileResponse({ ...complete, [field]: value })).toBe(false);
    }
  });

  it.each(['degree_program', 'degree_level', 'native_language', 'bio', 'academic_goals'])(
    'validates nullable string %s', (field) => {
      for (const value of [null, '', 'text']) {
        expect(isProfileResponse({ ...complete, [field]: value })).toBe(true);
      }
      for (const value of [undefined, 1, false, {}, []]) {
        expect(isProfileResponse({ ...complete, [field]: value })).toBe(false);
      }
    }
  );

  it.each([null, 1, 20])('accepts semester %s', (semester) => {
    expect(isProfileResponse({ ...complete, semester })).toBe(true);
  });

  it.each([0, -1, 21, 1.5, NaN, Infinity, '5', true])(
    'rejects semester %s', (semester) => {
      expect(isProfileResponse({ ...complete, semester })).toBe(false);
    }
  );

  it('accepts an empty language array', () => {
    expect(isProfileResponse({ ...complete, learning_languages: [] })).toBe(true);
  });

  it.each([{}, 'German', [null], [[]], [{}], [42],
    [{ language: 'German', proficiency: 'C1' }],
    [{ language: '', proficiency: 'C1', goal: 'Conversation' }],
    [{ language: 'German', proficiency: ' ', goal: 'Conversation' }],
    [{ language: 'German', proficiency: 'C1', goal: 1 }],
  ].map((learning_languages) => ({ learning_languages })))(
    'rejects malformed languages $learning_languages', ({ learning_languages }) => {
    expect(isProfileResponse({ ...complete, learning_languages })).toBe(false);
  });

  it('rejects a mixed valid and invalid language array', () => {
    expect(isProfileResponse({
      ...complete,
      learning_languages: [...(complete.learning_languages ?? []), null],
    })).toBe(false);
  });

  it.each(['created_at', 'updated_at'])('validates timestamp %s', (field) => {
    for (const value of [null, '', 'invalid-date', 123]) {
      expect(isProfileResponse({ ...complete, [field]: value })).toBe(false);
    }
    expect(isProfileResponse({
      ...complete, [field]: '2026-12-01T11:00:00+01:00',
    })).toBe(true);
  });

  it.each([null, 0, 1, 'true', 'false', {}])(
    'rejects non-boolean completeness %j', (is_complete) => {
      expect(isProfileResponse({ ...complete, is_complete })).toBe(false);
    }
  );

  it('does not independently calculate completeness', () => {
    expect(isProfileResponse({ ...complete, is_complete: false })).toBe(true);
    expect(isProfileResponse({ ...incomplete, is_complete: true })).toBe(true);
  });

  it('accepts additional response properties', () => {
    expect(isProfileResponse({ ...complete, future_field: 'value' })).toBe(true);
  });
});
