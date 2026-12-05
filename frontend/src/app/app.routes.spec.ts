import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from './app.routes';
import { Home } from './features/home/pages/home/home';
import { NotFound } from './shared/pages/not-found/not-found';
import { getTranslocoTestingModule } from './shared/testing/transloco-testing';

describe('Application routing', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [
        getTranslocoTestingModule()
      ],
      providers: [
        provideRouter(routes)
      ]
    });
  });

  it('should render the home page at the root URL', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/', Home);

    expect(harness.routeNativeElement?.textContent)
      .toContain('ConnectTUM');
  });

  it('should render the not-found page for an unknown URL', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/invalid', NotFound);

    expect(harness.routeNativeElement?.textContent)
      .toContain('Page not found');
  });

  it('should handle unknown nested URLs', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/unknown/nested/path', NotFound);

    expect(harness.routeNativeElement?.textContent)
      .toContain('Page not found');
  });
});
