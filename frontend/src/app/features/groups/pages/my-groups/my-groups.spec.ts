import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { MyGroups } from './my-groups';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

describe('MyGroups', () => {
  let component: MyGroups;
  let fixture: ComponentFixture<MyGroups>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        MyGroups,
        getTranslocoTestingModule()
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(MyGroups);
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
      .toBe('My Groups');

    expect(element.querySelector('p')?.textContent?.trim())
      .toBe(
        'View and manage the groups you belong to.'
      );
  });
});
