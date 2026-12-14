/**
 * Exercises language and theme selection, accessible control labels and
 * sign-out delegation in the Settings fixture. Preference signals and service spies
 * let the page observe choices and external updates independently of session
 * cleanup or browser persistence.
 */
import { AuthService } from '../../../../core/auth/auth.service';
import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslocoService } from '@jsverse/transloco';
import { SelectButton } from 'primeng/selectbutton';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Settings } from './settings';
import {
  ThemePreference,
  ThemeService
} from '../../../../core/theme/theme.service';
import {
  AppLanguage,
  LanguageService
} from '../../../../core/i18n/language.service';
import {
  getTranslocoTestingModule
} from '../../../../shared/testing/transloco-testing';

describe('Settings', () => {
  let fixture: ComponentFixture<Settings>;
  let component: Settings;

  let themeState: WritableSignal<ThemePreference>;
  let languageState: WritableSignal<AppLanguage>;

  let setThemePreference: ReturnType<typeof vi.fn>;
  const requestLogout = vi.fn();
  let setLanguage: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    requestLogout.mockClear();
    themeState = signal<ThemePreference>('system');
    languageState = signal<AppLanguage>('en');

    setThemePreference = vi.fn((preference: ThemePreference) => {
      themeState.set(preference);
    });

    setLanguage = vi.fn((language: AppLanguage) => {
      languageState.set(language);
      TestBed.inject(TranslocoService).setActiveLang(language);
    });

    await TestBed.configureTestingModule({
      imports: [
        Settings,
        getTranslocoTestingModule()
      ],
      providers: [
        { provide: AuthService, useValue: { requestLogout } },
        {
          provide: ThemeService,
          useValue: {
            preference: themeState.asReadonly(),
            setPreference: setThemePreference
          }
        },
        {
          provide: LanguageService,
          useValue: {
            language: languageState.asReadonly(),
            setLanguage
          }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Settings);
    component = fixture.componentInstance;

    await refresh();
  });

  function getElement(): HTMLElement {
    return fixture.nativeElement;
  }

  async function refresh(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();

    fixture.detectChanges();
    await fixture.whenStable();

    fixture.detectChanges();
  }

  function getControls(): SelectButton[] {
    return fixture.debugElement
      .queryAll(By.directive(SelectButton))
      .map(element => element.componentInstance as SelectButton);
  }

  function getControlElements(): HTMLElement[] {
    return Array.from(
      getElement().querySelectorAll<HTMLElement>('p-selectbutton')
    );
  }

  function getThemeControl(): HTMLElement {
    return getControlElements()[0];
  }

  function getLanguageControl(): HTMLElement {
    return getControlElements()[1];
  }

  function getOptionButtons(
    control: HTMLElement
  ): HTMLElement[] {
    return Array.from(
      control.querySelectorAll<HTMLElement>('[role="button"]')
    );
  }

  function getOptionLabels(control: HTMLElement): string[] {
    return getOptionButtons(control).map(
      button => button.textContent?.trim() ?? ''
    );
  }

  function getSelectedLabels(control: HTMLElement): string[] {
    return getOptionButtons(control)
      .filter(button => button.getAttribute('aria-pressed') === 'true')
      .map(button => button.textContent?.trim() ?? '');
  }

  // Click a rendered option by its localized label so the tests can check which stable preference
  // value reaches the service.
  async function clickOption(
    control: HTMLElement,
    label: string
  ): Promise<void> {
    const button = getOptionButtons(control).find(
      option => option.textContent?.trim() === label
    );

    expect(button).toBeDefined();

    button!.click();

    await refresh();
  }

  async function changeLanguage(
    language: AppLanguage
  ): Promise<void> {
    languageState.set(language);

    TestBed.inject(TranslocoService).setActiveLang(language);

    await refresh();
  }

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should not display the Settings page heading', () => {
    expect(getElement().querySelector('h1')).toBeNull();
  });

  it('should not display the Settings page description', () => {
    expect(getElement().querySelector('.settings-page-heading p')).toBeNull();
  });

  it('should render exactly three settings sections', () => {
    expect(
      getElement().querySelectorAll('.settings-card')
    ).toHaveLength(3);
  });

  it('should display the Appearance, Language and Account headings', () => {
    const headings = Array.from(
      getElement().querySelectorAll('.settings-card h2')
    ).map(heading => heading.textContent?.trim());

    expect(headings).toEqual([
      'Appearance',
      'Language',
      'Account'
    ]);
  });

  it('should display the Appearance section description', () => {
    expect(
      getElement()
        .querySelector(
          '[aria-labelledby="appearance-heading"] .settings-card-heading p'
        )
        ?.textContent?.trim()
    ).toBe('Choose how ConnectTUM looks on your device.');
  });

  it('should display the Language section description', () => {
    expect(
      getElement()
        .querySelector(
          '[aria-labelledby="language-heading"] .settings-card-heading p'
        )
        ?.textContent?.trim()
    ).toBe('Choose your preferred application language.');
  });

  it('should not render a separate Navigation settings section', () => {
    expect(
      getElement().querySelector('#navigation-heading')
    ).toBeNull();

    expect(
      getElement().querySelector('#sidebar-label')
    ).toBeNull();
  });

  it('should render exactly two preference controls', () => {
    expect(getControls()).toHaveLength(2);
  });

  it('should display all three English theme options', () => {
    expect(getOptionLabels(getThemeControl())).toEqual([
      'Light',
      'Dark',
      'System'
    ]);
  });

  it('should display both language options', () => {
    expect(getOptionLabels(getLanguageControl())).toEqual([
      'English',
      'Deutsch'
    ]);
  });

  it('should initially select the current theme preference', () => {
    expect(getSelectedLabels(getThemeControl())).toEqual([
      'System'
    ]);
  });

  it('should initially select the current language preference', () => {
    expect(getSelectedLabels(getLanguageControl())).toEqual([
      'English'
    ]);
  });

  it('should delegate light theme selection to ThemeService', async () => {
    await clickOption(getThemeControl(), 'Light');

    expect(setThemePreference).toHaveBeenCalledExactlyOnceWith(
      'light'
    );

    expect(themeState()).toBe('light');
  });

  it('should delegate dark theme selection to ThemeService', async () => {
    await clickOption(getThemeControl(), 'Dark');

    expect(setThemePreference).toHaveBeenCalledExactlyOnceWith(
      'dark'
    );

    expect(themeState()).toBe('dark');
  });

  it('should delegate system theme selection to ThemeService', async () => {
    themeState.set('dark');

    await refresh();
    await clickOption(getThemeControl(), 'System');

    expect(setThemePreference).toHaveBeenCalledExactlyOnceWith(
      'system'
    );

    expect(themeState()).toBe('system');
  });

  it('should update the selected theme after user interaction', async () => {
    await clickOption(getThemeControl(), 'Dark');

    expect(getSelectedLabels(getThemeControl())).toEqual([
      'Dark'
    ]);
  });

  it('should reflect external theme preference changes', async () => {
    themeState.set('light');

    await refresh();

    expect(getSelectedLabels(getThemeControl())).toEqual([
      'Light'
    ]);

    expect(setThemePreference).not.toHaveBeenCalled();
  });

  it('should delegate German language selection to LanguageService', async () => {
    await clickOption(getLanguageControl(), 'Deutsch');

    expect(setLanguage).toHaveBeenCalledExactlyOnceWith('de');
    expect(languageState()).toBe('de');
  });

  it('should delegate English language selection to LanguageService', async () => {
    await changeLanguage('de');
    await clickOption(getLanguageControl(), 'English');

    expect(setLanguage).toHaveBeenCalledExactlyOnceWith('en');
    expect(languageState()).toBe('en');
  });

  it('should update the selected language after user interaction', async () => {
    await clickOption(getLanguageControl(), 'Deutsch');

    expect(getSelectedLabels(getLanguageControl())).toEqual([
      'Deutsch'
    ]);
  });

  it('should reflect external language preference changes', async () => {
    await changeLanguage('de');

    expect(getSelectedLabels(getLanguageControl())).toEqual([
      'Deutsch'
    ]);

    expect(setLanguage).not.toHaveBeenCalled();
  });

  it('should not display the page heading into German', async () => {
    await changeLanguage('de');

    expect(getElement().querySelector('h1')).toBeNull();
  });

  it('should not display the page description into German', async () => {
    await changeLanguage('de');

    expect(getElement().querySelector('.settings-page-heading p')).toBeNull();
  });

  it('should translate the section headings into German', async () => {
    await changeLanguage('de');

    const headings = Array.from(
      getElement().querySelectorAll('.settings-card h2')
    ).map(heading => heading.textContent?.trim());

    expect(headings).toEqual([
      'Darstellung',
      'Sprache',
      'Konto'
    ]);
  });

  it('should translate the section descriptions into German', async () => {
    await changeLanguage('de');

    const descriptions = Array.from(
      getElement().querySelectorAll('.settings-card-heading p')
    ).map(description => description.textContent?.trim());

    expect(descriptions).toEqual([
      'Wähle, wie ConnectTUM auf deinem Gerät aussieht.',
      'Wähle deine bevorzugte Anwendungssprache.',
      'Melde dich von deinem ConnectTUM-Konto ab.'
    ]);
  });

  it('should translate the theme options into German', async () => {
    await changeLanguage('de');

    expect(getOptionLabels(getThemeControl())).toEqual([
      'Hell',
      'Dunkel',
      'System'
    ]);
  });

  it('should preserve native language names in German', async () => {
    await changeLanguage('de');

    expect(getOptionLabels(getLanguageControl())).toEqual([
      'English',
      'Deutsch'
    ]);
  });

  it('should preserve the theme preference when changing language', async () => {
    await clickOption(getThemeControl(), 'Dark');
    await clickOption(getLanguageControl(), 'Deutsch');

    expect(themeState()).toBe('dark');

    expect(getSelectedLabels(getThemeControl())).toEqual([
      'Dunkel'
    ]);
  });

  it('should preserve the language preference when changing theme', async () => {
    await clickOption(getLanguageControl(), 'Deutsch');
    await clickOption(getThemeControl(), 'Dunkel');

    expect(languageState()).toBe('de');

    expect(getSelectedLabels(getLanguageControl())).toEqual([
      'Deutsch'
    ]);
  });

  it('should use stable theme values when selecting German options', async () => {
    await changeLanguage('de');
    await clickOption(getThemeControl(), 'Dunkel');

    expect(setThemePreference).toHaveBeenCalledExactlyOnceWith(
      'dark'
    );
  });

  it('should restore English theme labels when switching back', async () => {
    await changeLanguage('de');
    await changeLanguage('en');

    expect(getOptionLabels(getThemeControl())).toEqual([
      'Light',
      'Dark',
      'System'
    ]);
  });

  it('should provide visible labels for both preference controls', () => {
    expect(
      getElement().querySelector('#theme-label')?.textContent?.trim()
    ).toBe('Theme');

    expect(
      getElement().querySelector('#language-label')?.textContent?.trim()
    ).toBe('Application language');
  });

  it('should translate the preference control labels', async () => {
    await changeLanguage('de');

    expect(
      getElement().querySelector('#theme-label')?.textContent?.trim()
    ).toBe('Design');

    expect(
      getElement().querySelector('#language-label')?.textContent?.trim()
    ).toBe('Anwendungssprache');
  });

  it('should associate each settings section with its heading', () => {
    const sections = Array.from(
      getElement().querySelectorAll('.settings-card')
    );

    for (const section of sections) {
      const heading = section.querySelector('h2');

      expect(heading?.id).toBeTruthy();

      expect(section.getAttribute('aria-labelledby')).toBe(
        heading?.id
      );
    }
  });

  it('should associate the theme control with its visible label', () => {
    const control = getThemeControl();

    const group = control.matches('[role="group"]')
      ? control
      : control.querySelector('[role="group"]');

    expect(group).not.toBeNull();

    expect(group?.getAttribute('aria-labelledby')).toBe(
      'theme-label'
    );
  });

  it('should associate the language control with its visible label', () => {
    const control = getLanguageControl();

    const group = control.matches('[role="group"]')
      ? control
      : control.querySelector('[role="group"]');

    expect(group).not.toBeNull();

    expect(group?.getAttribute('aria-labelledby')).toBe(
      'language-label'
    );
  });

  it('should not allow the current theme selection to be cleared', async () => {
    await clickOption(getThemeControl(), 'System');

    expect(themeState()).toBe('system');

    expect(getSelectedLabels(getThemeControl())).toEqual([
      'System'
    ]);

    expect(setThemePreference).not.toHaveBeenCalledWith(null);
    expect(setThemePreference).not.toHaveBeenCalledWith(undefined);
  });

  it('should not allow the current language selection to be cleared', async () => {
    await clickOption(getLanguageControl(), 'English');

    expect(languageState()).toBe('en');

    expect(getSelectedLabels(getLanguageControl())).toEqual([
      'English'
    ]);

    expect(setLanguage).not.toHaveBeenCalledWith(null);
    expect(setLanguage).not.toHaveBeenCalledWith(undefined);
  });

  it('should not modify preferences during initial rendering', () => {
    expect(setThemePreference).not.toHaveBeenCalled();
    expect(setLanguage).not.toHaveBeenCalled();
  });
  it('should request logout without changing preferences', () => {
    const button = getElement().querySelector<HTMLButtonElement>('[aria-labelledby="account-heading"] button');
    expect(button?.textContent?.trim()).toBe('Log out');
    button!.click();
    expect(requestLogout).toHaveBeenCalledTimes(1);
    expect(setThemePreference).not.toHaveBeenCalled();
    expect(setLanguage).not.toHaveBeenCalled();
  });

});
