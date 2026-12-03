import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppUpdateBanner } from './app-update-banner';
import { AppUpdateService } from '../../../core/pwa/app-update.service';
import { NetworkService } from '../../../core/network/network.service';

describe('AppUpdateBanner', () => {
  let fixture: ComponentFixture<AppUpdateBanner>;
  let component: AppUpdateBanner;

  const updateAvailable = signal(false);
  const unrecoverable = signal(false);
  const isOffline = signal(false);
  const reloadApplication = vi.fn();

  beforeEach(async () => {
    updateAvailable.set(false);
    unrecoverable.set(false);
    isOffline.set(false);
    reloadApplication.mockClear();

    await TestBed.configureTestingModule({
      imports: [AppUpdateBanner],
      providers: [
        {
          provide: AppUpdateService,
          useValue: {
            updateAvailable: updateAvailable.asReadonly(),
            unrecoverable: unrecoverable.asReadonly(),
            reloadApplication
          }
        },
        {
          provide: NetworkService,
          useValue: {
            isOffline: isOffline.asReadonly()
          }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(AppUpdateBanner);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should hide the banner when no update or recovery is required', () => {
    expect(
      fixture.nativeElement.querySelector('.update-banner')
    ).toBeNull();
  });

  it('should display an available update', () => {
    updateAvailable.set(true);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent)
      .toContain('A new version of ConnectTUM is available.');

    expect(fixture.nativeElement.textContent)
      .toContain('Update now');
  });

  it('should display an unrecoverable state warning', () => {
    unrecoverable.set(true);
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('.update-banner--warning')
    ).not.toBeNull();

    expect(fixture.nativeElement.textContent)
      .toContain('Reload application');
  });

  it('should prioritize an unrecoverable state over an available update', () => {
    updateAvailable.set(true);
    unrecoverable.set(true);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent)
      .toContain('Reload application');

    expect(fixture.nativeElement.textContent)
      .not.toContain('Update now');

    expect(
      fixture.nativeElement.querySelectorAll('.update-banner').length
    ).toBe(1);
  });

  it('should reload the application when the update button is clicked', () => {
    updateAvailable.set(true);
    fixture.detectChanges();

    const button: HTMLButtonElement =
      fixture.nativeElement.querySelector('button');

    button.click();

    expect(reloadApplication).toHaveBeenCalledTimes(1);
  });

  it('should reload the application when the recovery button is clicked', () => {
    unrecoverable.set(true);
    fixture.detectChanges();

    const button: HTMLButtonElement =
      fixture.nativeElement.querySelector('button');

    button.click();

    expect(reloadApplication).toHaveBeenCalledTimes(1);
  });

  it('should disable the update button while offline', () => {
    updateAvailable.set(true);
    isOffline.set(true);
    fixture.detectChanges();

    const button: HTMLButtonElement =
      fixture.nativeElement.querySelector('button');

    expect(button.disabled).toBe(true);

    button.click();

    expect(reloadApplication).not.toHaveBeenCalled();
  });

  it('should disable the recovery button while offline', () => {
    unrecoverable.set(true);
    isOffline.set(true);
    fixture.detectChanges();

    const button: HTMLButtonElement =
      fixture.nativeElement.querySelector('button');

    expect(button.disabled).toBe(true);
  });

  it('should enable the button when connectivity is restored', () => {
    updateAvailable.set(true);
    isOffline.set(true);
    fixture.detectChanges();

    const button: HTMLButtonElement =
      fixture.nativeElement.querySelector('button');

    expect(button.disabled).toBe(true);

    isOffline.set(false);
    fixture.detectChanges();

    expect(button.disabled).toBe(false);
  });

  it('should provide an accessible live region', () => {
    const status: HTMLElement =
      fixture.nativeElement.querySelector('[role="status"]');

    expect(status).not.toBeNull();
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('aria-atomic')).toBe('true');
  });
});
