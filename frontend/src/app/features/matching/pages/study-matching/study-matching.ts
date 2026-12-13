import { ChangeDetectionStrategy, Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { Observable } from 'rxjs';
import { AuthService } from '../../../../core/auth/auth.service';
import { MatchingPreferences } from '../../components/matching-preferences/matching-preferences';
import { MatchingApiService } from '../../data-access/matching-api.service';
import { MatchingRequestUpsert, MatchingStateResponse } from '../../data-access/matching.models';

@Component({
  selector: 'app-study-matching',
  imports: [TranslocoDirective, ButtonModule, MatchingPreferences],
  templateUrl: './study-matching.html',
  styleUrl: './study-matching.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudyMatching implements OnInit {
  private readonly api = inject(MatchingApiService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly state = signal<MatchingStateResponse | null>(null);
  protected readonly busy = signal(false);
  protected readonly editing = signal(false);
  protected readonly error = signal<'load' | 'mutation' | null>(null);

  ngOnInit(): void {
    this.refresh();
  }

  protected refresh(): void {
    this.run(() => this.api.getState(), false);
  }

  protected save(payload: MatchingRequestUpsert): void {
    this.run(() => this.api.upsertRequest(payload), true);
  }

  protected stop(): void {
    this.run(() => this.api.stopMatching(), true);
  }

  protected resume(): void {
    this.run(() => this.api.resumeMatching(), true);
  }

  private run(request: () => Observable<MatchingStateResponse>, mutation: boolean): void {
    if (this.busy() || (mutation && (this.error() || !this.state()))) return;
    const generation = this.auth.sessionGeneration;
    this.busy.set(true);
    this.error.set(null);
    request().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: state => {
        if (generation !== this.auth.sessionGeneration) return;
        this.state.set(state);
        this.editing.set(false);
        this.busy.set(false);
      },
      error: () => {
        if (generation !== this.auth.sessionGeneration) return;
        // A failed mutation may already have committed. Require a fresh read.
        this.error.set(mutation ? 'mutation' : 'load');
        this.busy.set(false);
      },
    });
  }
}
