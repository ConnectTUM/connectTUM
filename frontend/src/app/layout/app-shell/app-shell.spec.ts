import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppShell } from './app-shell';

describe('AppShell', () => {
  let component: AppShell;
  let fixture: ComponentFixture<AppShell>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [provideRouter([])]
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
});
