import { Component, inject } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { RouterOutlet } from '@angular/router';
import { SidebarService } from '../services/sidebar.service';
import { TranslocoDirective } from '@jsverse/transloco';
import { Sidebar } from '../components/sidebar/sidebar';
import { Header } from '../components/header/header';
import { BottomNavigation } from '../components/bottom-navigation/bottom-navigation';

import { MatchingStatus } from '../../features/matching/components/matching-status/matching-status';

/**
 * Owns the child outlet for discovery, matching, groups, profile, settings and
 * administration. Sibling routes replace the page while keeping the header,
 * navigation and global matching status mounted. Matching status renders from
 * its own session-scoped state, and the header hosts the notification center
 * for non-administrator sessions.
 *
 * Route guards decide entry from authentication, role and profile readiness.
 * After activation, App owns the response to session changes. It can hide the
 * outlet during temporary unavailability and resume it for the same user.
 * Logout goes to login. Session loss can preserve an allowed return URL, and
 * a student whose profile no longer qualifies can be sent to onboarding.
 * An account change leaves the protected tree before re-entering through the
 * guards, with a browser navigation fallback if route replacement fails.
 */
@Component({
  imports: [
    RouterOutlet,
    TranslocoDirective,
    Sidebar,
    Header,
    BottomNavigation,
    MatchingStatus
  ],
  selector: 'app-shell',
  styleUrl: './app-shell.scss',
  templateUrl: './app-shell.html',
})
export class AppShell {
  protected readonly sidebarService = inject(SidebarService);

  private readonly auth = inject(AuthService);

  /** Selects role-specific header actions and sidebar links. CSS controls sidebar visibility. */
  readonly isAdmin = this.auth.isAdmin;

  /** Requests logout through AuthService. App reacts to the resulting session state. */
  protected logout(): void {
    this.auth.requestLogout();
  }

  /** Moves keyboard focus to the main landmark without changing the route or fragment. */
  protected skipToMainContent(
    event: MouseEvent,
    mainContent: HTMLElement
  ): void {
    event.preventDefault();
    mainContent.focus();
  }

}
