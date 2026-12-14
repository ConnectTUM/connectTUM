/**
 * Checks guided defaults, stored browse assignments and explicit variant
 * overrides, including storage failure. The tests exercise variant selection
 * independently of discovery requests.
 */
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudyDiscoveryVariantService } from './study-discovery-variant.service';

describe('StudyDiscoveryVariantService', () => {
  const key = 'connecttum.study-discovery-variant';
  beforeEach(() => sessionStorage.removeItem(key));
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.removeItem(key);
  });

  it('defaults to guided search for missing or invalid values', () => {
    const service = TestBed.inject(StudyDiscoveryVariantService);
    expect(service.resolve(null)).toBe('guided-search');
    expect(service.resolve('invalid')).toBe('guided-search');
  });

  it('restores a stored assignment and accepts explicit overrides', () => {
    sessionStorage.setItem(key, 'browse-and-search');
    const service = TestBed.inject(StudyDiscoveryVariantService);
    expect(service.resolve(null)).toBe('browse-and-search');
    expect(service.resolve('invalid')).toBe('browse-and-search');
    expect(service.resolve('guided-search')).toBe('guided-search');
    expect(sessionStorage.getItem(key)).toBe('guided-search');
  });

  it('ignores corrupt storage', () => {
    sessionStorage.setItem(key, 'invalid');
    expect(TestBed.inject(StudyDiscoveryVariantService).resolve(null)).toBe('guided-search');
  });

  it('retains explicit assignments when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Unavailable'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Unavailable'); });
    const service = TestBed.inject(StudyDiscoveryVariantService);
    expect(service.resolve('browse-and-search')).toBe('browse-and-search');
    expect(service.resolve(null)).toBe('browse-and-search');
  });
});
