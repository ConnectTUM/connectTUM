import { HttpClient, HttpContext } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_BASE_URL } from '../../../core/api/api.config';
import { AUTH_MODE } from '../../../core/api/api-context';
import { MatchingRequestUpsert, MatchingStateResponse, MatchProposalResponse } from './matching.models';
import { isMatchingStateResponse, isMatchProposalResponse } from './matching-response.validation';

/** Adapt a response guard to RxJS map so malformed bodies fail the observable. */
function validated<T>(guard: (value: unknown) => value is T): (value: unknown) => T {
  return (value) => {
    if (!guard(value)) throw new Error('Invalid matching API response');
    return value;
  };
}

/**
 * Authenticated transport under `/api/v1/matching`. HttpClient reads unknown
 * JSON and the guards check successful bodies before the service emits them.
 * Matching state and reconciliation belong to MatchingStateService.
 *
 * The backend returns conflicts as HTTP 409 with `detail.code` and
 * `detail.message`. Codes include `matching_not_resumable`,
 * `proposal_expired`, `proposal_closed`, `decision_conflict` and
 * `matching_conflict`. Missing or inaccessible proposals use HTTP 404 with
 * string detail. Invalid input uses the FastAPI HTTP 422 detail list.
 * Matching errors propagate as HTTP errors. Auth recovery and account
 * invalidation follow the shared interceptor policy. The backend requires
 * a complete profile for non-administrators and checks proposal participation.
 *
 * MatchingStateService recovers from mutation errors through a fresh state read.
 * The auth interceptor can replay the original request once after a structured
 * `INVALID_ACCESS_TOKEN` 401, with a replacement bearer in the same generation.
 * The server can replay an already recorded identical decision and rejects
 * a conflicting one. Its transaction retries are independent of client recovery.
 */
@Injectable({ providedIn: 'root' })
export class MatchingApiService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/matching`;

  /** Read the caller's saved request state. The server may reconcile an active proposal during this read. */
  getState(): Observable<MatchingStateResponse> {
    return this.http.get<unknown>(`${this.url}/me`, this.options()).pipe(map(validated(isMatchingStateResponse)));
  }
  /** Submit the complete preference set to start, update or restart the caller's search. */
  upsertRequest(payload: MatchingRequestUpsert): Observable<MatchingStateResponse> {
    return this.http.put<unknown>(`${this.url}/me`, payload, this.options()).pipe(map(validated(isMatchingStateResponse)));
  }
  /** Stop matching while retaining saved preferences. The server can cancel a pending proposal. */
  stopMatching(): Observable<MatchingStateResponse> {
    return this.http.delete<unknown>(`${this.url}/me`, this.options()).pipe(map(validated(isMatchingStateResponse)));
  }
  /** Resume a suspended search using its saved preferences. Already searching is a successful replay. */
  resumeMatching(): Observable<MatchingStateResponse> {
    return this.http.post<unknown>(`${this.url}/me/resume`, null, this.options()).pipe(map(validated(isMatchingStateResponse)));
  }
  /** Read the caller's participant view. The server checks participation and may reconcile expiry or cancellation. */
  getProposal(id: string): Observable<MatchProposalResponse> {
    return this.http.get<unknown>(this.proposalUrl(id), this.options()).pipe(map(validated(isMatchProposalResponse)));
  }
  /** Record consent. The server forms and links the group when both participants have accepted. */
  acceptProposal(id: string): Observable<MatchProposalResponse> {
    return this.http.post<unknown>(`${this.proposalUrl(id)}/accept`, null, this.options()).pipe(map(validated(isMatchProposalResponse)));
  }
  /** Record rejection. A new decline closes the proposal and releases pending requests. */
  declineProposal(id: string): Observable<MatchProposalResponse> {
    return this.http.post<unknown>(`${this.proposalUrl(id)}/decline`, null, this.options()).pipe(map(validated(isMatchProposalResponse)));
  }
  private proposalUrl(id: string): string {
    return `${this.url}/proposals/${encodeURIComponent(id)}`;
  }
  /**
   * Request bearer authorization from the shared interceptor. The 15-second
   * deadline covers each backend HTTP request. Token acquisition, an auth
   * replay or follow-up reads can extend the overall operation.
   */
  private options(): { context: HttpContext; timeout: number } {
    return { context: new HttpContext().set(AUTH_MODE, 'required'), timeout: 15_000 };
  }
}
