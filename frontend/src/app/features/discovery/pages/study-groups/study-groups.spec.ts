import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { StudyGroups } from './study-groups';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

describe('StudyGroups', () => {
  let component: StudyGroups;
  let fixture: ComponentFixture<StudyGroups>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        StudyGroups,
        getTranslocoTestingModule()
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(StudyGroups);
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
      .toBe('Study Groups');

    expect(element.querySelector('p')?.textContent?.trim())
      .toBe(
        'Discover study groups and learn together with fellow TUM students.'
      );
  });
});
