import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { MatchingStateService } from '../../data-access/matching-state.service';

@Component({
  selector: 'app-matching-status',
  imports: [RouterLink, TranslocoDirective, ButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './matching-status.html',
  styleUrl: './matching-status.scss',
})
export class MatchingStatus {
  protected readonly matching = inject(MatchingStateService);
}
