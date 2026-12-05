import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { beforeEach, describe, expect, it } from 'vitest';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';
import { Home } from './home';

describe('Home', () => {
  let component: Home;
  let fixture: ComponentFixture<Home>;
  let transloco: TranslocoService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        Home,
        getTranslocoTestingModule()
      ]
    }).compileComponents();

    transloco = TestBed.inject(TranslocoService);

    fixture = TestBed.createComponent(Home);
    component = fixture.componentInstance;

    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should display the application name', () => {
    expect(fixture.nativeElement.querySelector('h1').textContent)
      .toBe('ConnectTUM');
  });

  it('should display the English description by default', () => {
    expect(fixture.nativeElement.querySelector('p').textContent)
      .toBe('Connect with fellow TUM students.');
  });

  it('should update the description when the language changes', async () => {
    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('p').textContent)
      .toBe('Vernetze dich mit anderen TUM-Studierenden.');
  });
});
