import { Component, input, output } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';

@Component({
  selector: 'app-session-status',
  imports: [TranslocoDirective, ButtonModule],
  templateUrl: './session-status.html',
  styleUrl: './session-status.scss'
})
export class SessionStatus {
  readonly status = input.required<'initializing' | 'unavailable'>();
  readonly retrying = input(false);
  readonly retryFeedback = input<'cooldown' | 'blocked' | null>(null);
  readonly offline = input(false);
  readonly retry = output<void>();
  readonly login = output<void>();
}
