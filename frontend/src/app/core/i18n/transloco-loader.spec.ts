/**
 * Checks language-specific dictionary requests and error propagation through
 * Angular’s HTTP testing backend. The response fixtures stand in for served
 * assets.
 */
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Translation } from '@jsverse/transloco';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TranslocoHttpLoader } from './transloco-loader';

describe('TranslocoHttpLoader', () => {
  let loader: TranslocoHttpLoader;
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting()
      ]
    });

    loader = TestBed.inject(TranslocoHttpLoader);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTesting.verify();
  });

  it('should be created', () => {
    expect(loader).toBeTruthy();
  });

  it('should request the English translation dictionary', () => {
    loader.getTranslation('en').subscribe();

    const request = httpTesting.expectOne('/i18n/en.json');

    expect(request.request.method).toBe('GET');

    request.flush({});
  });

  it('should request the German translation dictionary', () => {
    loader.getTranslation('de').subscribe();

    const request = httpTesting.expectOne('/i18n/de.json');

    expect(request.request.method).toBe('GET');

    request.flush({});
  });

  it('should return the translation dictionary', () => {
    const translations: Translation = {
      common: {
        save: 'Save',
        cancel: 'Cancel'
      }
    };

    const next = vi.fn();

    loader.getTranslation('en').subscribe(next);

    const request = httpTesting.expectOne('/i18n/en.json');

    request.flush(translations);

    expect(next).toHaveBeenCalledExactlyOnceWith(translations);
  });

  it('should propagate HTTP errors', () => {
    const next = vi.fn();
    const error = vi.fn();

    loader.getTranslation('de').subscribe({
      next,
      error
    });

    const request = httpTesting.expectOne('/i18n/de.json');

    request.flush('Not found', {
      status: 404,
      statusText: 'Not Found'
    });

    expect(next).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        status: 404
      })
    );
  });
});
