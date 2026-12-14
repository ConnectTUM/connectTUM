/**
 * Checks that the administrative reports placeholder mounts and displays its
 * translated title and description.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { Reports } from './reports';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

describe('Reports', () => {
  let component: Reports;
  let fixture: ComponentFixture<Reports>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        Reports,
        getTranslocoTestingModule()
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Reports);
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
      .toBe('Reports');

    expect(element.querySelector('p')?.textContent?.trim())
      .toBe(
        'Review reported content and take appropriate moderation actions.'
      );
  });
});
