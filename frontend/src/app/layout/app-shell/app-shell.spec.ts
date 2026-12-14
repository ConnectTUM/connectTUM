/**
 * Exercises shell landmarks, skip navigation and child component composition in
 * a fixture with controlled auth and sidebar state. Role changes establish
 * which navigation is shown and leave access decisions to the guards.
 */
import { NotificationStateService } from '../../features/notifications/data-access/notification-state.service';
import { MatchingStateService } from '../../features/matching/data-access/matching-state.service';
import { By } from '@angular/platform-browser';
import { Header } from '../components/header/header';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from './app-shell';
import { computed, signal, WritableSignal } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { AuthState } from '../../core/auth/auth-state';
import { CurrentUserResponse } from '../../core/auth/auth.models';
import {SidebarService} from '../services/sidebar.service';
import { getTranslocoTestingModule } from '../../shared/testing/transloco-testing';

describe('AppShell', () => {
  const requestLogout = vi.fn();
  let component: AppShell;
  let fixture: ComponentFixture<AppShell>;
  let collapsedState: WritableSignal<boolean>;
  let authState: WritableSignal<AuthState>;

  const student: CurrentUserResponse = {
    id: 'student-id',
    email: 'student@tum.de',
    role: 'student',
    status: 'active',
    suspended_until: null
  };

  const admin: CurrentUserResponse = { ...student, role: 'admin' };


  beforeEach(async () => {
    requestLogout.mockClear();
    collapsedState = signal(false);
    authState = signal<AuthState>({ status: 'authenticated', user: student });

    await TestBed.configureTestingModule({
      imports: [
        AppShell,
        getTranslocoTestingModule()
      ],
      providers: [
        { provide: NotificationStateService, useValue: { unreadCount: signal(0), notifications: signal([]), busy: signal(false), loaded: signal(true), error: signal(null), hasMore: signal(false) } },
        { provide: MatchingStateService, useValue: { refresh: () => undefined, state: signal(null), busy: signal(false), error: signal(null) } },
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            requestLogout,
            isAdmin: computed(() => {
              const state = authState();
              return state.status === 'authenticated' && state.user.role === 'admin';
            })
          }
        },
        {
          provide: SidebarService,
          useValue: {
            isCollapsed: collapsedState.asReadonly(),
            toggle: () => {
              collapsedState.update(value => !value);
            }
          }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(AppShell);
    component = fixture.componentInstance;

    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should provide a main content landmark', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('main#main-content'))
      .not.toBeNull();
  });

  it('should contain a nested router outlet', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('main router-outlet'))
      .not.toBeNull();
  });

  it('should provide a shared content container', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('main .app-container'))
      .not.toBeNull();
  });

  it('should provide the application shell layout', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('.app-shell'))
      .not.toBeNull();
  });

  it('should provide a sidebar region', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('aside.shell-sidebar'))
      .not.toBeNull();
  });

  it('should provide a header region', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('header.shell-header'))
      .not.toBeNull();
  });

  it('should provide a bottom navigation region', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('.shell-bottom-navigation'))
      .not.toBeNull();
  });

  it('should allow the main content to receive programmatic focus', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(
      element.querySelector('main#main-content')
        ?.getAttribute('tabindex')
    ).toBe('-1');
  });

  it('should not apply the collapsed class when the sidebar is expanded', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(
      element.querySelector('.app-shell')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(false);
  });

  it('should apply the collapsed class when the sidebar is collapsed', () => {
    collapsedState.set(true);

    fixture.detectChanges();

    const element: HTMLElement = fixture.nativeElement;

    expect(
      element.querySelector('.app-shell')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(true);
  });

  it('should remove the collapsed class when the sidebar is expanded again', () => {
    collapsedState.set(true);
    fixture.detectChanges();

    collapsedState.set(false);
    fixture.detectChanges();

    const element: HTMLElement = fixture.nativeElement;

    expect(
      element.querySelector('.app-shell')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(false);
  });

  it('should provide a skip-navigation link', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('a.skip-link'))
      .not.toBeNull();
  });

  it('should display the translated skip-navigation label', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(
      element.querySelector('.skip-link')
        ?.textContent?.trim()
    ).toBe('Skip to main content');
  });

  it('should target the main content landmark', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(
      element.querySelector('.skip-link')
        ?.getAttribute('href')
    ).toBe('#main-content');
  });

  it('should focus the main content when the skip link is activated', () => {
    const element: HTMLElement = fixture.nativeElement;

    const skipLink =
      element.querySelector<HTMLAnchorElement>('.skip-link')!;

    const mainContent =
      element.querySelector<HTMLElement>('#main-content')!;

    skipLink.click();

    expect(document.activeElement).toBe(mainContent);
  });

  it('should prevent default fragment navigation when skipping to main content', () => {
    const element: HTMLElement = fixture.nativeElement;

    const skipLink =
      element.querySelector<HTMLAnchorElement>('.skip-link')!;

    const event = new MouseEvent('click', {
      bubbles: true,
      cancelable: true
    });

    skipLink.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it('should render the sidebar component inside the sidebar region', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(
      element.querySelector('aside.shell-sidebar app-sidebar')
    ).not.toBeNull();
  });

  it('should collapse the application shell when the sidebar toggle is clicked', () => {
    const element: HTMLElement = fixture.nativeElement;

    const toggleButton =
      element.querySelector<HTMLButtonElement>('.sidebar-toggle')!;

    toggleButton.click();
    fixture.detectChanges();

    expect(
      element.querySelector('.app-shell')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(true);
  });

  it('should expand the application shell when the sidebar is toggled again', () => {
    const element: HTMLElement = fixture.nativeElement;

    const toggleButton =
      element.querySelector<HTMLButtonElement>('.sidebar-toggle')!;

    toggleButton.click();
    fixture.detectChanges();

    toggleButton.click();
    fixture.detectChanges();

    expect(
      element.querySelector('.app-shell')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(false);
  });

  it('should synchronize the sidebar and application shell collapsed states', () => {
    const element: HTMLElement = fixture.nativeElement;

    collapsedState.set(true);
    fixture.detectChanges();

    expect(
      element.querySelector('.app-shell')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(true);

    expect(
      element.querySelector('.sidebar')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(true);

    collapsedState.set(false);
    fixture.detectChanges();

    expect(
      element.querySelector('.app-shell')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(false);

    expect(
      element.querySelector('.sidebar')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(false);
  });

  it('should render the header component inside the header region', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(
      element.querySelector('header.shell-header app-header')
    ).not.toBeNull();
  });

  it('should display the fallback application title when no route is active', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(
      element.querySelector('.header-title')
        ?.textContent?.trim()
    ).toBe('ConnectTUM');
  });

  it('should preserve the header component when toggling the sidebar', () => {
    const element: HTMLElement = fixture.nativeElement;

    const initialHeader = element.querySelector('app-header');

    expect(initialHeader).not.toBeNull();

    collapsedState.set(true);
    fixture.detectChanges();

    expect(
      element.querySelector('app-header')
    ).toBe(initialHeader);

    collapsedState.set(false);
    fixture.detectChanges();

    expect(
      element.querySelector('app-header')
    ).toBe(initialHeader);
  });

  it('should render the bottom navigation component inside its designated region', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(
      element.querySelector(
        '.shell-bottom-navigation app-bottom-navigation'
      )
    ).not.toBeNull();
  });

  it('should render all primary bottom navigation destinations', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(
      element.querySelectorAll(
        '.shell-bottom-navigation .bottom-navigation-link'
      )
    ).toHaveLength(5);
  });

  it('should preserve the bottom navigation component when toggling the sidebar', () => {
    const element: HTMLElement = fixture.nativeElement;

    const initialBottomNavigation = element.querySelector(
      'app-bottom-navigation'
    );

    expect(initialBottomNavigation).not.toBeNull();

    collapsedState.set(true);
    fixture.detectChanges();

    expect(
      element.querySelector('app-bottom-navigation')
    ).toBe(initialBottomNavigation);

    collapsedState.set(false);
    fixture.detectChanges();

    expect(
      element.querySelector('app-bottom-navigation')
    ).toBe(initialBottomNavigation);
  });

  // Read the header and sidebar together after the same auth signal change so the suite can detect
  // inconsistent role presentation.
  function expectAdministration(visible: boolean): void {
    const element: HTMLElement = fixture.nativeElement;

    for (const route of ['/admin/reports', '/admin/feedback']) {
      expect(!!element.querySelector(`.shell-sidebar a[href="${route}"]`))
        .toBe(visible);
    }

    expect(!!element.querySelector('.header-administration-toggle'))
      .toBe(visible);
  }

  it('should hide administration for an authenticated student', () => {
    expectAdministration(false);
  });

  it('should propagate administrator access to the sidebar and header', () => {
    authState.set({ status: 'authenticated', user: admin });
    fixture.detectChanges();

    expectAdministration(true);
  });

  it('should remove administration when the user role changes to student', () => {
    authState.set({ status: 'authenticated', user: admin });
    fixture.detectChanges();
    expectAdministration(true);

    authState.set({ status: 'authenticated', user: student });
    fixture.detectChanges();
    expectAdministration(false);
  });

  it.each(['initializing', 'unavailable', 'unauthenticated'] as const)(
    'should hide administration when authentication becomes %s',
    status => {
      authState.set({ status: 'authenticated', user: admin });
      fixture.detectChanges();
      expectAdministration(true);

      authState.set({ status });
      fixture.detectChanges();
      expectAdministration(false);
    }
  );

  it('should restore administration when the administrator session recovers', () => {
    authState.set({ status: 'unavailable' });
    fixture.detectChanges();
    expectAdministration(false);

    authState.set({ status: 'authenticated', user: admin });
    fixture.detectChanges();
    expectAdministration(true);
  });

  it('should preserve primary navigation when administrator access changes', () => {
    const element: HTMLElement = fixture.nativeElement;
    const primaryLinks = () => Array.from(element.querySelectorAll(
      '.shell-sidebar nav:first-of-type a, .bottom-navigation-link'
    )).map(link => link.getAttribute('href'));
    const initialLinks = primaryLinks();
    expect(initialLinks).toHaveLength(10);

    authState.set({ status: 'authenticated', user: admin });
    fixture.detectChanges();
    expect(primaryLinks()).toEqual(initialLinks);

    authState.set({ status: 'authenticated', user: student });
    fixture.detectChanges();
    expect(primaryLinks()).toEqual(initialLinks);
  });
  it('should forward the header logout request', () => {
    const header: Header = fixture.debugElement.query(By.directive(Header)).componentInstance;
    header.logoutRequested.emit();
    expect(requestLogout).toHaveBeenCalledTimes(1);
  });

});
