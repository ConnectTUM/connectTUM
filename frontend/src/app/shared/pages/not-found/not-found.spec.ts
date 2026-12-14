/**
 * Checks localized not-found content and the home link in a component fixture.
 * Wildcard route selection is covered by the application route suite.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { beforeEach, describe, expect, it } from 'vitest';
import { getTranslocoTestingModule } from '../../testing/transloco-testing';
import { NotFound } from './not-found';

describe('NotFound', () => {
  let fixture: ComponentFixture<NotFound>;
  let component: NotFound;
  let transloco: TranslocoService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        NotFound,
        getTranslocoTestingModule()
      ],
      providers: [
        provideRouter([])
      ]
    }).compileComponents();

    transloco = TestBed.inject(TranslocoService);

    fixture = TestBed.createComponent(NotFound);
    component = fixture.componentInstance;

    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should display the 404 error code', () => {
    const errorCode = fixture.nativeElement.querySelector('.error-code');

    expect(errorCode.textContent.trim()).toBe('404');
  });

  it('should display English content by default', () => {
    const element = fixture.nativeElement;

    expect(element.querySelector('h1').textContent.trim())
      .toBe('Page not found');

    expect(element.querySelector('p').textContent.trim())
      .toBe('The page you are looking for does not exist or has been moved.');

    expect(element.querySelector('a').textContent.trim())
      .toBe('Back to home');
  });

  it('should update the content when the language changes', async () => {
    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();

    const element = fixture.nativeElement;

    expect(element.querySelector('h1').textContent.trim())
      .toBe('Seite nicht gefunden');

    expect(element.querySelector('p').textContent.trim())
      .toBe('Die gesuchte Seite existiert nicht oder wurde verschoben.');

    expect(element.querySelector('a').textContent.trim())
      .toBe('Zur Startseite');
  });

  it('should link back to the application root', () => {
    const link = fixture.nativeElement.querySelector('a');

    expect(link.getAttribute('href')).toBe('/');
  });
});
