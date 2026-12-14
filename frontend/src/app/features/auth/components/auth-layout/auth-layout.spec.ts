/**
 * Checks branding and language selection in the authentication layout with a
 * component fixture and preloaded dictionaries.
 */
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { AuthLayout } from './auth-layout';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';
import { LanguageService } from '../../../../core/i18n/language.service';

describe('AuthLayout', () => {
  it('renders branding and changes language', async () => {
    await TestBed.configureTestingModule({
      imports: [AuthLayout, getTranslocoTestingModule()],
      providers: [provideRouter([])]
    }).compileComponents();
    const fixture = TestBed.createComponent(AuthLayout);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('ConnectTUM');
    const language = TestBed.inject(LanguageService);
    const previous = language.language();
    try {
      element.querySelector<HTMLButtonElement>('button[lang="de"]')!.click();
      expect(language.language()).toBe('de');
    } finally {
      language.setLanguage(previous);
    }
  });
});
