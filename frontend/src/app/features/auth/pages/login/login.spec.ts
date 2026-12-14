/**
 * Exercises login form validation, submission feedback and return navigation
 * with an AuthService double and a router spy. Session establishment is
 * verified in the service suites.
 */
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Login } from './login';
import { AuthService } from '../../../../core/auth/auth.service';
import { CurrentUserResponse } from '../../../../core/auth/auth.models';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

describe('Login', () => {
  const login = vi.fn();
  let returnUrl: string | null;
  beforeEach(async () => {
    returnUrl = null;
    login.mockReset();
    await TestBed.configureTestingModule({
      imports: [Login, getTranslocoTestingModule()],
      providers: [provideRouter([]), { provide: AuthService, useValue: { login } }]
    }).compileComponents();
  });

  // Drive the rendered inputs and submit event so normalization and validation run through the
  // form bindings. A Subject can hold the service result until duplicate submits have been
  // attempted.
  async function setup() {
    vi.spyOn(TestBed.inject(ActivatedRoute).snapshot.queryParamMap, 'get').mockImplementation(() => returnUrl);
    const fixture = TestBed.createComponent(Login);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const fill = (id: string, value: string) => {
      const input = element.querySelector<HTMLInputElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    const submit = () => {
      element.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
    };
    return { element, fill, submit, fixture };
  }

  it('rejects invalid credentials locally', async () => {
    const { fill, submit } = await setup();
    fill('login-email', 'student@example.com');
    fill('login-password', 'password');
    submit();
    expect(login).not.toHaveBeenCalled();
  });

  it('normalizes email, preserves password, prevents duplicate submission and navigates on success', async () => {
    const response = new Subject<CurrentUserResponse>();
    login.mockReturnValue(response);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const { fill, submit } = await setup();
    fill('login-email', ' Student@TUM.DE ');
    fill('login-password', ' password ');
    submit();
    submit();
    expect(login).toHaveBeenCalledExactlyOnceWith({ email: 'student@tum.de', password: ' password ' });
    response.next({ id: 'student', email: 'student@tum.de', role: 'student', status: 'active', suspended_until: null });
    response.complete();
    expect(navigate).toHaveBeenCalledWith('/discover/study');
  });

  it('displays a translated backend error', async () => {
    login.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401, error: { code: 'INVALID_CREDENTIALS', detail: 'Invalid email or password' } })));
    const { element, fill, submit } = await setup();
    fill('login-email', 'student@tum.de');
    fill('login-password', 'password');
    submit();
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Incorrect email or password.');
  });
  it('shows a contextual verification link for an unverified account', async () => {
    login.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 403, error: { code: 'ACCOUNT_VERIFICATION_REQUIRED', detail: 'Verify email' } })));
    const { element, fill, submit } = await setup();
    fill('login-email', 'student@tum.de');
    fill('login-password', 'password');
    submit();
    expect(element.querySelector('form a[href="/verify-email"]')).not.toBeNull();
  });

  it.each([['/groups?tab=joined#details', '/groups?tab=joined#details'], ['https://example.com', '/discover/study']])('handles return URL %s', async (value, expected) => {
    returnUrl = value;
    const response = new Subject<CurrentUserResponse>();
    login.mockReturnValue(response);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const { fill, submit } = await setup();
    fill('login-email', 'student@tum.de');
    fill('login-password', 'password');
    submit();
    response.next({ id: 'student', email: 'student@tum.de', role: 'student', status: 'active', suspended_until: null });
    response.complete();
    expect(navigate).toHaveBeenCalledWith(expected);
  });
});
