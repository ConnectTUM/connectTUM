/**
 * Exercises verification and code resend through form events, mocked service
 * responses and a router spy. The resend deadline is a local UI cooldown.
 */
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VerifyEmail } from './verify-email';
import { AuthApiService } from '../../../../core/auth/auth-api.service';
import { AuthService } from '../../../../core/auth/auth.service';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

describe('VerifyEmail', () => {
  const request = vi.fn();
  const resend = vi.fn();
  let returnUrl: string | null;
  beforeEach(async () => {
    returnUrl = null;
    request.mockReset();
    resend.mockReset();
    await TestBed.configureTestingModule({
      imports: [VerifyEmail, getTranslocoTestingModule()],
      providers: [provideRouter([]), { provide: AuthApiService, useValue: { resendCode: resend } }, { provide: AuthService, useValue: { verifyEmail: request } }]
    }).compileComponents();
  });

  async function setup() {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    vi.spyOn(TestBed.inject(ActivatedRoute).snapshot.queryParamMap, 'get').mockImplementation(() => returnUrl);
    const fixture = TestBed.createComponent(VerifyEmail);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const fill = (name: string, value: string) => {
      const input = element.querySelector<HTMLInputElement>(`#verify-${name}`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    const valid = () => {
      for (const [name, value] of Object.entries({ email: 'Student@TUM.DE', code: '012345' })) fill(name, value);
    };
    const submit = () => {
      element.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
    };
    return { fixture, element, fill, valid, submit, navigate };
  }

  it('rejects empty input', async () => {
    const { submit } = await setup();
    submit();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([['email', 'student@example.com'], ['code', '12345'], ['code', '1234567'], ['code', 'abcdef']])('rejects invalid %s: %s', async (name, value) => {
    const { valid, fill, submit } = await setup();
    valid();
    fill(name, value);
    submit();
    expect(request).not.toHaveBeenCalled();
  });

  // Hold verification open with a Subject to check submission and navigation before delivering the
  // result.
  it('normalizes the payload, prevents duplicate submission and navigates on success', async () => {
    const response = new Subject<unknown>();
    request.mockReturnValue(response);
    const { valid, submit, navigate } = await setup();
    valid();
    submit();
    submit();
    expect(request).toHaveBeenCalledExactlyOnceWith({ email: 'student@tum.de', code: '012345' });
    expect(navigate).not.toHaveBeenCalled();
    response.next({});
    response.complete();
    expect(navigate).toHaveBeenCalledWith('/discover/study');
  });

  it('displays a translated backend error and permits retry', async () => {
    request.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { code: 'INVALID_VERIFICATION_CODE', detail: 'Failure' } })));
    const { valid, submit, element, navigate } = await setup();
    valid();
    submit();
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Invalid or expired verification code.');
    expect(navigate).not.toHaveBeenCalled();
    submit();
    expect(request).toHaveBeenCalledTimes(2);
  });

  // Install fake timers after the fixture stabilizes. Advancing the clock exercises the countdown
  // without waiting for elapsed time or requesting an email.
  it('resends without a code and enforces the cooldown', async () => {
    resend.mockReturnValue(of({}));
    const { fixture, element, fill } = await setup();
    const button = element.querySelector<HTMLButtonElement>('.auth-links button')!;
    vi.useFakeTimers();
    try {
      fill('email', 'Student@TUM.DE');
      button.click();
      fixture.detectChanges();
      expect(resend).toHaveBeenCalledExactlyOnceWith({ email: 'student@tum.de' });
      expect(button.disabled).toBe(true);
      expect(element.querySelector('[role="status"]')?.textContent).toContain('If eligible');
      button.click();
      expect(resend).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(60_000);
      fixture.detectChanges();
      expect(button.disabled).toBe(false);
    } finally {
      fixture.destroy();
      vi.useRealTimers();
    }
  });

  it('does not resend for an invalid email', async () => {
    const { element, fill } = await setup();
    fill('email', 'student@example.com');
    element.querySelector<HTMLButtonElement>('.auth-links button')!.click();
    expect(resend).not.toHaveBeenCalled();
  });

  it.each([['/groups?tab=joined#details', '/groups?tab=joined#details'], ['https://example.com', '/discover/study']])('handles return URL %s', async (value, expected) => {
    returnUrl = value;
    const response = new Subject<unknown>();
    request.mockReturnValue(response);
    const { valid, submit, navigate } = await setup();
    valid();
    submit();
    response.next({});
    response.complete();
    expect(navigate).toHaveBeenCalledWith(expected);
  });
});
