/**
 * Exercises language preference precedence and synchronization between local
 * storage, the document and a Transloco spy. Navigator and storage
 * substitutions make language selection and persistence failures reproducible.
 */
import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageService } from './language.service';

describe('LanguageService', () => {
  const storageKey = 'connecttum.language';
  const originalDocumentLanguage = document.documentElement.lang;

  let setActiveLang: ReturnType<typeof vi.fn>;

  function mockBrowserLanguages(languages: string[]): void {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
  }

  beforeEach(() => {
    localStorage.removeItem(storageKey);
    setActiveLang = vi.fn();

    TestBed.configureTestingModule({
      providers: [
        {
          provide: TranslocoService,
          useValue: {
            setActiveLang
          }
        }
      ]
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    localStorage.removeItem(storageKey);
    document.documentElement.lang = originalDocumentLanguage;
  });

  it('should be created', () => {
    const service = TestBed.inject(LanguageService);

    expect(service).toBeTruthy();
  });

  it('should restore a saved German preference', () => {
    localStorage.setItem(storageKey, 'de');
    mockBrowserLanguages(['en-US']);

    const service = TestBed.inject(LanguageService);

    expect(service.language()).toBe('de');
  });

  it('should restore a saved English preference', () => {
    localStorage.setItem(storageKey, 'en');
    mockBrowserLanguages(['de-DE']);

    const service = TestBed.inject(LanguageService);

    expect(service.language()).toBe('en');
  });

  it('should ignore an unsupported saved preference', () => {
    localStorage.setItem(storageKey, 'fr');
    mockBrowserLanguages(['de-DE']);

    const service = TestBed.inject(LanguageService);

    expect(service.language()).toBe('de');
  });

  it('should detect German from the browser language', () => {
    mockBrowserLanguages(['de-DE']);

    const service = TestBed.inject(LanguageService);

    expect(service.language()).toBe('de');
  });

  it('should detect English from the browser language', () => {
    mockBrowserLanguages(['en-US']);

    const service = TestBed.inject(LanguageService);

    expect(service.language()).toBe('en');
  });

  it('should select the first supported browser language', () => {
    mockBrowserLanguages(['fr-FR', 'de-DE', 'en-US']);

    const service = TestBed.inject(LanguageService);

    expect(service.language()).toBe('de');
  });

  it('should fall back to English for unsupported browser languages', () => {
    mockBrowserLanguages(['fr-FR', 'tr-TR']);

    const service = TestBed.inject(LanguageService);

    expect(service.language()).toBe('en');
  });

  it('should use navigator.language when navigator.languages is empty', () => {
    mockBrowserLanguages([]);
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');

    const service = TestBed.inject(LanguageService);

    expect(service.language()).toBe('de');
  });

  it('should initialize Transloco with the selected language', () => {
    mockBrowserLanguages(['de-DE']);

    TestBed.inject(LanguageService);

    expect(setActiveLang).toHaveBeenCalledWith('de');
  });

  it('should initialize the document language', () => {
    mockBrowserLanguages(['de-DE']);

    TestBed.inject(LanguageService);

    expect(document.documentElement.lang).toBe('de');
  });

  it('should update the active language', () => {
    mockBrowserLanguages(['en-US']);

    const service = TestBed.inject(LanguageService);

    service.setLanguage('de');

    expect(service.language()).toBe('de');
  });

  it('should persist the selected language', () => {
    const service = TestBed.inject(LanguageService);

    service.setLanguage('de');

    expect(localStorage.getItem(storageKey)).toBe('de');
  });

  it('should synchronize language changes with Transloco', () => {
    const service = TestBed.inject(LanguageService);

    service.setLanguage('de');
    service.setLanguage('en');

    expect(setActiveLang).toHaveBeenLastCalledWith('en');
  });

  it('should update the document language when switching languages', () => {
    const service = TestBed.inject(LanguageService);

    service.setLanguage('de');

    expect(document.documentElement.lang).toBe('de');

    service.setLanguage('en');

    expect(document.documentElement.lang).toBe('en');
  });

  it('should detect the browser language when storage is unavailable', () => {
    mockBrowserLanguages(['de-DE']);

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage unavailable');
    });

    const service = TestBed.inject(LanguageService);

    expect(service.language()).toBe('de');
  });

  it('should allow language changes when persistence is unavailable', () => {
    const service = TestBed.inject(LanguageService);

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage unavailable');
    });

    expect(() => service.setLanguage('de')).not.toThrow();
    expect(service.language()).toBe('de');
    expect(setActiveLang).toHaveBeenLastCalledWith('de');
    expect(document.documentElement.lang).toBe('de');
  });
});
