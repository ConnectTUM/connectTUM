/**
 * Exercises translated offline messaging and its accessible status region using
 * a controlled connectivity signal in a component fixture.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { OfflineBanner } from './offline-banner';
import { NetworkService } from '../../../core/network/network.service';
import { TranslocoService } from '@jsverse/transloco';
import { getTranslocoTestingModule } from '../../testing/transloco-testing';

describe('OfflineBanner', () => {
  let component: OfflineBanner;
  let fixture: ComponentFixture<OfflineBanner>;

  const isOffline = signal(false);

  beforeEach(async () => {
    isOffline.set(false);

    await TestBed.configureTestingModule({
      imports: [
        OfflineBanner,
        getTranslocoTestingModule(),
      ],
      providers: [
        {
          provide: NetworkService,
          useValue: {
            isOffline: isOffline.asReadonly()
          }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(OfflineBanner);
    component = fixture.componentInstance;

    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('should be created', () => {
    expect(component).toBeTruthy();
  });

  it('should hide the banner when online', () => {
    expect(
      fixture.nativeElement.querySelector('.offline-banner')
    ).toBeNull();
  });

  it('should hide the banner when connectivity is restored', () => {
    isOffline.set(true);
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('.offline-banner')
    ).not.toBeNull();

    isOffline.set(false);
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('.offline-banner')
    ).toBeNull();
  });

  it('should provide an accessible status region', () => {
    const status = fixture.nativeElement.querySelector('[role="status"]');

    expect(status).not.toBeNull();
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('aria-atomic')).toBe('true');
  });

  it('should translate the offline message when the language changes', async () => {
    const transloco = TestBed.inject(TranslocoService);

    isOffline.set(true);

    fixture.detectChanges();
    await fixture.whenStable();

    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();

    const banner = fixture.nativeElement.querySelector('.offline-banner');

    expect(banner.textContent.trim()).toBe(
      'Du bist offline. Einige Funktionen sind vorübergehend nicht verfügbar.'
    );
  });

  it('should display the English banner when offline', async () => {
    isOffline.set(true);

    fixture.detectChanges();
    await fixture.whenStable();

    const banner = fixture.nativeElement.querySelector('.offline-banner');

    expect(banner).not.toBeNull();
    expect(banner.textContent.trim()).toBe(
      "You're offline. Some features are temporarily unavailable."
    );
  });


});
