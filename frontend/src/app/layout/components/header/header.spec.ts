import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { beforeEach, describe, expect, it } from 'vitest';
import { Header } from './header';
import { PageTitleService } from '../../services/page-title.service';
import { getTranslocoTestingModule } from '../../../shared/testing/transloco-testing';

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

  function getProfileLink(): HTMLAnchorElement {
    return getElement()
      .querySelector<HTMLAnchorElement>('.header-profile')!;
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

  it('should render a profile link', () => {
    expect(getProfileLink()).not.toBeNull();
  });

  it('should link to the profile page', () => {
    expect(
      getProfileLink().getAttribute('href')
    ).toBe('/profile');
  });

  it('should provide an accessible profile link label', () => {
    expect(
      getProfileLink().getAttribute('aria-label')
    ).toBe('View your profile');
  });

  it('should display a user icon inside the profile link', () => {
    expect(
      getProfileLink().querySelector('.pi.pi-user')
    ).not.toBeNull();
  });

  it('should hide the decorative profile icon from assistive technologies', () => {
    expect(
      getProfileLink()
        .querySelector('i')
        ?.getAttribute('aria-hidden')
    ).toBe('true');
  });

  it('should navigate to the profile page when the profile link is clicked', async () => {
    const router = TestBed.inject(Router);

    getProfileLink().click();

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

  it('should translate the profile link label when the language changes', async () => {
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      getProfileLink().getAttribute('aria-label')
    ).toBe('Dein Profil ansehen');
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
      getProfileLink().getAttribute('aria-label')
    ).toBe('View your profile');
  });
});
