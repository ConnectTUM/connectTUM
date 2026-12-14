/**
 * Exercises translated page titles, account actions and administrator menu
 * visibility with supplied title and role state. The fixture checks menu items
 * and routing interactions at the header boundary.
 */
import { MatchingStateService } from '../../../features/matching/data-access/matching-state.service';
import { NotificationStateService } from '../../../features/notifications/data-access/notification-state.service';
import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { beforeEach, describe, expect, it } from 'vitest';
import { Header } from './header';
import { PageTitleService } from '../../services/page-title.service';
import { getTranslocoTestingModule } from '../../../shared/testing/transloco-testing';
import { By } from '@angular/platform-browser';
import { Menu } from 'primeng/menu';
import { ADMIN_NAVIGATION_ITEMS } from '../../navigation/navigation.config';

describe('Header', () => {
  let fixture: ComponentFixture<Header>;
  let component: Header;
  let titleKeyState: WritableSignal<string>;

  beforeEach(async () => {
    titleKeyState = signal('navigation.studyGroups');

    await TestBed.configureTestingModule({
      imports: [
        Header,
        getTranslocoTestingModule()
      ],
      providers: [
        { provide: MatchingStateService, useValue: { refresh: () => undefined } },
        { provide: NotificationStateService, useValue: { unreadCount: signal(0), notifications: signal([]), busy: signal(false), loaded: signal(true), error: signal(null), hasMore: signal(false) } },
        provideRouter([
          {
            path: 'profile',
            children: []
          }
        ]),
        {
          provide: PageTitleService,
          useValue: {
            titleKey: titleKeyState.asReadonly()
          }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Header);
    component = fixture.componentInstance;

    fixture.detectChanges();
    await fixture.whenStable();
  });

  function getElement(): HTMLElement {
    return fixture.nativeElement;
  }

  function getTitle(): string | undefined {
    return getElement()
      .querySelector('.header-title')
      ?.textContent?.trim();
  }

  function getAccountTrigger(): HTMLButtonElement {
    return getElement()
      .querySelector<HTMLButtonElement>('.header-profile')!;
  }

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should display the current page title', () => {
    expect(getTitle()).toBe('Study Groups');
  });

  it('should update the title when the page title key changes', () => {
    titleKeyState.set('navigation.languagePractice');
    fixture.detectChanges();

    expect(getTitle()).toBe('Language Practice');

    titleKeyState.set('navigation.myGroups');
    fixture.detectChanges();

    expect(getTitle()).toBe('My Groups');
  });

  it('should display the application name for the fallback title', () => {
    titleKeyState.set('common.appName');
    fixture.detectChanges();

    expect(getTitle()).toBe('ConnectTUM');
  });

  it('should display administrative page titles', () => {
    titleKeyState.set('navigation.reports');
    fixture.detectChanges();

    expect(getTitle()).toBe('Reports');

    titleKeyState.set('navigation.feedback');
    fixture.detectChanges();

    expect(getTitle()).toBe('Feedback');
  });

  it('should not introduce an additional primary page heading', () => {
    expect(getElement().querySelector('h1')).toBeNull();
  });

  it('should render a account menu', () => {
    expect(getAccountTrigger()).not.toBeNull();
  });

  it('should render a native account menu button', () => {
    expect(
      getAccountTrigger().getAttribute('type')
    ).toBe('button');
  });

  it('should provide an accessible account menu label', () => {
    expect(
      getAccountTrigger().getAttribute('aria-label')
    ).toBe('Account menu');
  });

  it('should display a user icon inside the account menu', () => {
    expect(
      getAccountTrigger().querySelector('.pi.pi-user')
    ).not.toBeNull();
  });

  it('should hide the decorative profile icon from assistive technologies', () => {
    expect(
      getAccountTrigger()
        .querySelector('i')
        ?.getAttribute('aria-hidden')
    ).toBe('true');
  });

  it('should navigate to the profile page when the account menu is clicked', async () => {
    const router = TestBed.inject(Router);

    getAccountTrigger().click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const link = document.body.querySelector<HTMLAnchorElement>('a[href="/profile"]');
    expect(link).not.toBeNull();
    link!.click();
    await fixture.whenStable();

    expect(router.url).toBe('/profile');
  });

  it('should translate the page title when the language changes', async () => {
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(getTitle()).toBe('Lerngruppen');
  });

  it('should translate the account menu label when the language changes', async () => {
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      getAccountTrigger().getAttribute('aria-label')
    ).toBe('Kontomenü');
  });

  it('should display subsequent page titles in the active language', async () => {
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();

    titleKeyState.set('navigation.myGroups');
    fixture.detectChanges();

    expect(getTitle()).toBe('Meine Gruppen');
  });

  it('should restore English labels when switching back from German', async () => {
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(getTitle()).toBe('Lerngruppen');

    transloco.setActiveLang('en');

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(getTitle()).toBe('Study Groups');

    expect(
      getAccountTrigger().getAttribute('aria-label')
    ).toBe('Account menu');
  });

  it('should not render the administration menu for regular users', () => {
    expect(
      getElement().querySelector('.header-administration')
    ).toBeNull();
  });

  it('should render the administration menu for administrators', () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    expect(
      getElement().querySelector('.header-administration')
    ).not.toBeNull();
  });

  it('should render the administration menu toggle as a button', () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    const toggle = getElement().querySelector(
      'button.header-administration-toggle'
    );

    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute('type')).toBe('button');
  });

  it('should provide an accessible administration menu toggle label', () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    expect(
      getElement()
        .querySelector('.header-administration-toggle')
        ?.getAttribute('aria-label')
    ).toBe('Administration menu');
  });

  it('should render a decorative administration menu icon', () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    const icon = getElement().querySelector(
      '.header-administration-toggle .pi.pi-bars'
    );

    expect(icon).not.toBeNull();
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
  });

  it('should preserve the account menu for administrators', () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    expect(getAccountTrigger()).not.toBeNull();
    expect(getAccountTrigger().getAttribute('type')).toBe('button');
  });

  it('should preserve the current page title for administrators', () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    expect(getTitle()).toBe('Study Groups');
  });

  it('should remove the administration menu when administrator access is revoked', () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    expect(
      getElement().querySelector('.header-administration')
    ).not.toBeNull();

    fixture.componentRef.setInput('isAdmin', false);
    fixture.detectChanges();

    expect(
      getElement().querySelector('.header-administration')
    ).toBeNull();
  });

  it('should translate the administration menu toggle label into German', async () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      getElement()
        .querySelector('.header-administration-toggle')
        ?.getAttribute('aria-label')
    ).toBe('Administrationsmenü');
  });

  it('should provide the administration menu with a translated group label', async () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const menu: Menu = fixture.debugElement
      .query(By.css('.header-administration p-menu'))
      .componentInstance;

    expect(menu.model()).toHaveLength(1);
    expect(menu.model()?.[0].label).toBe('Administration');
  });

  it('should provide all configured administrative destinations to the menu', async () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const menu: Menu = fixture.debugElement
      .query(By.css('.header-administration p-menu'))
      .componentInstance;

    const items = menu.model()?.[0].items;

    expect(items).toHaveLength(ADMIN_NAVIGATION_ITEMS.length);

    expect(items?.map(item => item.routerLink)).toEqual(
      ADMIN_NAVIGATION_ITEMS.map(item => item.route)
    );

    expect(items?.map(item => item.icon)).toEqual(
      ADMIN_NAVIGATION_ITEMS.map(item => item.icon)
    );
  });

  it('should provide English administration menu item labels', async () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const menu: Menu = fixture.debugElement
      .query(By.css('.header-administration p-menu'))
      .componentInstance;

    expect(
      menu.model()?.[0].items?.map(item => item.label)
    ).toEqual([
      'Reports',
      'Feedback'
    ]);
  });

  it('should update administration menu item labels when the language changes', async () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const menu: Menu = fixture.debugElement
      .query(By.css('.header-administration p-menu'))
      .componentInstance;

    expect(menu.model()?.[0].label).toBe('Administration');

    expect(
      menu.model()?.[0].items?.map(item => item.label)
    ).toEqual([
      'Meldungen',
      'Feedback'
    ]);
  });

  it('should provide translated account menu items and emit logout', async () => {
    const menu: Menu = fixture.debugElement.query(By.directive(Menu)).componentInstance;
    expect(menu.model()?.map(item => item.label)).toEqual(['Profile', undefined, 'Log out']);
    expect(menu.model()?.[0].routerLink).toBe('/profile');
    expect(menu.model()?.[1].separator).toBe(true);
    let requests = 0;
    component.logoutRequested.subscribe(() => requests++);
    menu.model()?.[2].command?.({});
    expect(requests).toBe(1);
    TestBed.inject(TranslocoService).setActiveLang('de');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(menu.model()?.map(item => item.label)).toEqual(['Profil', undefined, 'Abmelden']);
  });

});
