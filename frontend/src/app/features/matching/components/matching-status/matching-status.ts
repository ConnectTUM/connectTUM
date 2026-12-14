import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { MatchingStateService } from '../../data-access/matching-state.service';

/**
 * Shell-wide summary of searching, proposal-pending and suspended requests.
 * The template reads the shared service directly, so the component has no
 * inputs or outputs. It shows status and course, links to
 * `/discover/study/matching`, and offers stop and, on error, refresh.
 * Stop is disabled while busy or awaiting reconciliation after a mutation error.
 * Preference editing, resumption and proposal decisions are handled on the page.
 */
@Component({
  selector: 'app-matching-status',
  imports: [RouterLink, TranslocoDirective, ButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './matching-status.html',
  styleUrl: './matching-status.scss',
})
export class MatchingStatus {
  /** Shared with the routed page. Without an eligible owner or active status, the summary is hidden. */
  protected readonly matching = inject(MatchingStateService);
}
