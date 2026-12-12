import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { OfflineBanner } from './offline-banner';
import { NetworkService } from '../../../core/network/network.service';

describe('OfflineBanner', () => {
  let component: OfflineBanner;
  let fixture: ComponentFixture<OfflineBanner>;

  const isOffline = signal(false);

  beforeEach(async () => {
    isOffline.set(false);

    await TestBed.configureTestingModule({
      imports: [OfflineBanner],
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
  });

  it('should be created', () => {
    expect(component).toBeTruthy();
  });

  it('should hide the banner when online', () => {
    expect(
      fixture.nativeElement.querySelector('.offline-banner')
    ).toBeNull();
  });

  it('should display the banner when offline', () => {
    isOffline.set(true);
    fixture.detectChanges();

    const banner = fixture.nativeElement.querySelector('.offline-banner');

    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain("You're offline.");
  });

  it('should hide the banner when connectivity is restored', () => {
    isOffline.set(true);
    fixture.detectChanges();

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
});
