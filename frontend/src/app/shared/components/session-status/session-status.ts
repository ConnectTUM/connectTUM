import { Component, input, output } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';

/**
 * Renders the root's loading and session recovery views. The parent chooses
 * when to show it and owns recovery requests and login navigation. Status
 * changes are announced through a polite live region, and the loading spinner
 * stops animating when the user requests reduced motion.
 */
@Component({
  selector: 'app-session-status',
  imports: [TranslocoDirective, ButtonModule],
  templateUrl: './session-status.html',
  styleUrl: './session-status.scss'
})
export class SessionStatus {
  /** Required view state. The root also uses `initializing` while a profile is pending. */
  readonly status = input.required<'initializing' | 'unavailable'>();

  /** Shows progress in the recovery view and temporarily disables both actions. */
  readonly retrying = input(false);

  /** Selects the retry restriction message when no attempt is running. */
  readonly retryFeedback = input<'cooldown' | 'blocked' | null>(null);

  /** Browser connectivity hint used to disable the retry action. */
  readonly offline = input(false);

  /** Requests recovery from the parent when the retry button is available. */
  readonly retry = output<void>();

  /** Requests login from the parent, which resolves the return destination. */
  readonly login = output<void>();
}
