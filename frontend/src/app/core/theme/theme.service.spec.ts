/**
 * Exercises persisted theme preferences, document class changes and listener
 * removal with a simulated system color scheme.
 */
import { TestBed } from '@angular/core/testing';
import { ThemeService } from './theme.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('ThemeService', () => {
  const storageKey = 'connecttum.theme';

  let systemDark: boolean;
  let mediaQuery: MediaQueryList;
  let changeListener: ((event: MediaQueryListEvent) => void) | undefined;

  // Dispatch the registered media-query callback with a synthetic match value. This models
  // preference changes without applying browser or operating system settings.
  function changeSystemTheme(dark: boolean): void {
    systemDark = dark;

    changeListener?.({
      matches: dark,
      media: '(prefers-color-scheme: dark)'
    } as MediaQueryListEvent);
  }

  beforeEach(() => {
    systemDark = false;
    changeListener = undefined;

    localStorage.removeItem(storageKey);
    document.documentElement.classList.remove('app-dark');

    mediaQuery = {
      get matches() {
        return systemDark;
      },
      media: '(prefers-color-scheme: dark)',
      onchange: null,
      addEventListener: vi.fn((type, listener) => {
        if (type === 'change') {
          changeListener = listener;
        }
      }),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn()
    } as MediaQueryList;

    vi.stubGlobal('matchMedia', vi.fn(() => mediaQuery));

    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    TestBed.resetTestingModule();

    localStorage.removeItem(storageKey);
    document.documentElement.classList.remove('app-dark');

    vi.unstubAllGlobals();
  });

  it('should create the service', () => {
    const service = TestBed.inject(ThemeService);

    expect(service).toBeTruthy();
  });

  it('should default to the system preference', () => {
    const service = TestBed.inject(ThemeService);

    expect(service.preference()).toBe('system');
  });

  it('should restore a stored preference', () => {
    localStorage.setItem(storageKey, 'dark');

    const service = TestBed.inject(ThemeService);

    expect(service.preference()).toBe('dark');
    expect(service.resolvedTheme()).toBe('dark');
  });

  it('should fall back to system for an invalid stored preference', () => {
    localStorage.setItem(storageKey, 'invalid');

    const service = TestBed.inject(ThemeService);

    expect(service.preference()).toBe('system');
  });

  it('should apply light mode', () => {
    const service = TestBed.inject(ThemeService);

    service.setPreference('dark');
    service.setPreference('light');

    expect(service.resolvedTheme()).toBe('light');
    expect(
      document.documentElement.classList.contains('app-dark')
    ).toBe(false);
  });

  it('should apply dark mode', () => {
    const service = TestBed.inject(ThemeService);

    service.setPreference('dark');

    expect(service.resolvedTheme()).toBe('dark');
    expect(
      document.documentElement.classList.contains('app-dark')
    ).toBe(true);
  });

  it('should persist the selected preference', () => {
    const service = TestBed.inject(ThemeService);

    service.setPreference('dark');

    expect(localStorage.getItem(storageKey)).toBe('dark');
  });

  it('should resolve system preference to dark mode', () => {
    systemDark = true;

    const service = TestBed.inject(ThemeService);

    expect(service.resolvedTheme()).toBe('dark');
  });

  it('should resolve system preference to light mode', () => {
    const service = TestBed.inject(ThemeService);

    expect(service.resolvedTheme()).toBe('light');
  });

  it('should react to system appearance changes', () => {
    const service = TestBed.inject(ThemeService);

    changeSystemTheme(true);

    expect(service.resolvedTheme()).toBe('dark');
    expect(
      document.documentElement.classList.contains('app-dark')
    ).toBe(true);

    changeSystemTheme(false);

    expect(service.resolvedTheme()).toBe('light');
    expect(
      document.documentElement.classList.contains('app-dark')
    ).toBe(false);
  });

  it('should respect an explicit preference over system appearance', () => {
    const service = TestBed.inject(ThemeService);

    service.setPreference('light');
    changeSystemTheme(true);

    expect(service.preference()).toBe('light');
    expect(service.resolvedTheme()).toBe('light');
  });

  it('should remove the system appearance listener on destruction', () => {
    TestBed.inject(ThemeService);

    TestBed.resetTestingModule();

    expect(mediaQuery.removeEventListener).toHaveBeenCalledWith(
      'change',
      changeListener
    );
  });
});
