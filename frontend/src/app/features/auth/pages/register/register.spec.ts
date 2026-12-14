/**
 * Exercises registration form validation and verification navigation with a
 * mocked registration endpoint. Responses drive feedback and duplicate-submit
 * protection without creating an account.
 */
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { Subject, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Register } from './register';
import { AuthApiService } from '../../../../core/auth/auth-api.service';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

describe('Register', () => {
  const request = vi.fn();

  let returnUrl: string | null;
  beforeEach(async () => {
    returnUrl = null;
    request.mockReset();

    await TestBed.configureTestingModule({
      imports: [Register, getTranslocoTestingModule()],
      providers: [provideRouter([]), { provide: AuthApiService, useValue: { register: request } }]
    }).compileComponents();
  });

  // Build a valid form through DOM input events so validation cases can replace a single field and
  // attribute rejection to that field.
  async function setup() {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    vi.spyOn(TestBed.inject(ActivatedRoute).snapshot.queryParamMap, 'get').mockImplementation(() => returnUrl);
    const fixture = TestBed.createComponent(Register);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const fill = (name: string, value: string) => {
      const input = element.querySelector<HTMLInputElement>(`#register-${name}`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    const valid = () => {
      for (const [name, value] of Object.entries({ first_name: ' Ada ', last_name: ' Lovelace ', email: 'Student@TUM.DE', password: ' Password1 ', confirmation: ' Password1 ' })) fill(name, value);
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

  it.each([['first_name', '   '], ['last_name', 'x'.repeat(101)], ['email', 'student@example.com'], ['password', 'abc123'], ['password', 'abcdefgh'], ['password', '12345678'], ['confirmation', 'different']])('rejects invalid %s: %s', async (name, value) => {
    const { valid, fill, submit } = await setup();
    valid();
    fill(name, value);
    submit();
    expect(request).not.toHaveBeenCalled();
  });

  it('normalizes the payload, prevents duplicate submission and navigates on success', async () => {
    const response = new Subject<unknown>();
    request.mockReturnValue(response);
    const { valid, submit, navigate } = await setup();
    valid();
    submit();
    submit();
    expect(request).toHaveBeenCalledExactlyOnceWith({ first_name: 'Ada', last_name: 'Lovelace', email: 'student@tum.de', password: ' Password1 ' });
    expect(navigate).not.toHaveBeenCalled();
    response.next({});
    response.complete();
    expect(navigate).toHaveBeenCalledWith(TestBed.inject(Router).parseUrl('/verify-email'), { state: { email: 'student@tum.de' } });
  });

  it('displays a translated backend error and permits retry', async () => {
    request.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { code: 'REGISTRATION_FAILED', detail: 'Failure' } })));
    const { valid, submit, element, navigate } = await setup();
    valid();
    submit();
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Something went wrong. Please try again.');
    expect(navigate).not.toHaveBeenCalled();
    submit();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([['/groups', '/verify-email?returnUrl=%2Fgroups'], ['https://example.com', '/verify-email?returnUrl=%2Fdiscover%2Fstudy']])('handles return URL %s', async (value, expected) => {
    returnUrl = value;
    const response = new Subject<unknown>();
    request.mockReturnValue(response);
    const { valid, submit, navigate } = await setup();
    valid();
    submit();
    response.next({});
    response.complete();
    expect(TestBed.inject(Router).serializeUrl(navigate.mock.calls[0][0] as import('@angular/router').UrlTree)).toBe(expected);
  });
});
