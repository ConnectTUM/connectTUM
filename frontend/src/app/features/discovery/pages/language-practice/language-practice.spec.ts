/**
 * Checks that the language practice placeholder mounts and displays its
 * translated title and description.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { LanguagePractice } from './language-practice';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

describe('LanguagePractice', () => {
  let component: LanguagePractice;
  let fixture: ComponentFixture<LanguagePractice>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        LanguagePractice,
        getTranslocoTestingModule()
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(LanguagePractice);
    component = fixture.componentInstance;

    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should display the page title and description', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('h1')?.textContent?.trim())
      .toBe('Language Practice');

    expect(element.querySelector('p')?.textContent?.trim())
      .toBe(
        'Find language practice groups and improve your language skills together.'
      );
  });
});
