import { inject, Injectable } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRouteSnapshot,
  NavigationEnd,
  Router
} from '@angular/router';
import {
  distinctUntilChanged,
  filter,
  map,
  startWith
} from 'rxjs';

/**
 * Resolves the shell header's translation key from the activated route branch.
 * The browser tab uses the title from the host document.
 */
@Injectable({
  providedIn: 'root'
})
export class PageTitleService {
  private readonly router = inject(Router);

  /**
   * Reflects the current snapshot immediately and refreshes after successful
   * navigation, including redirects. Repeated keys retain the same signal
   * value. Header translates the key using the active language.
   */
  readonly titleKey = toSignal(
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => this.resolveTitleKey()),
      // Seed the stream so the signal has a key even before the next navigation.
      startWith(this.resolveTitleKey()),
      distinctUntilChanged()
    ),
    {
      requireSync: true
    }
  );

  /** Uses the deepest nonblank `data.titleKey` on the first-child chain, or the app name. */
  private resolveTitleKey(): string {
    let route: ActivatedRouteSnapshot | null =
      this.router.routerState.snapshot.root;

    let titleKey = 'common.appName';

    while (route) {
      const routeTitleKey: unknown = route.data['titleKey'];

      if (
        typeof routeTitleKey === 'string' &&
        routeTitleKey.trim().length > 0
      ) {
        titleKey = routeTitleKey;
      }

      route = route.firstChild;
    }

    return titleKey;
  }
}
