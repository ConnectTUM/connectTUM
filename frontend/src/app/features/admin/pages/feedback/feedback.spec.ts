/**
 * Checks that the administrative feedback placeholder mounts and displays its
 * translated title and description.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { Feedback } from './feedback';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

describe('Feedback', () => {
  let component: Feedback;
  let fixture: ComponentFixture<Feedback>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        Feedback,
        getTranslocoTestingModule()
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Feedback);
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
      .toBe('Feedback');

    expect(element.querySelector('p')?.textContent?.trim())
      .toBe(
        'Review feedback submitted by ConnectTUM users.'
      );
  });
});
