import { HttpClient, HttpContext } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_BASE_URL } from '../../../core/api/api.config';
import { AUTH_MODE } from '../../../core/api/api-context';
import { MatchingRequestUpsert, MatchingStateResponse, MatchProposalResponse } from './matching.models';
import { isMatchingStateResponse, isMatchProposalResponse } from './matching-response.validation';

function validated<T>(guard: (value: unknown) => value is T): (value: unknown) => T {
  return (value) => {
    if (!guard(value)) throw new Error('Invalid matching API response');
    return value;
  };
}

@Injectable({ providedIn: 'root' })
export class MatchingApiService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/matching`;

  getState(): Observable<MatchingStateResponse> {
    return this.http.get<unknown>(`${this.url}/me`, this.options()).pipe(map(validated(isMatchingStateResponse)));
  }
  upsertRequest(payload: MatchingRequestUpsert): Observable<MatchingStateResponse> {
    return this.http.put<unknown>(`${this.url}/me`, payload, this.options()).pipe(map(validated(isMatchingStateResponse)));
  }
  stopMatching(): Observable<MatchingStateResponse> {
    return this.http.delete<unknown>(`${this.url}/me`, this.options()).pipe(map(validated(isMatchingStateResponse)));
  }
  resumeMatching(): Observable<MatchingStateResponse> {
    return this.http.post<unknown>(`${this.url}/me/resume`, null, this.options()).pipe(map(validated(isMatchingStateResponse)));
  }
  getProposal(id: string): Observable<MatchProposalResponse> {
    return this.http.get<unknown>(this.proposalUrl(id), this.options()).pipe(map(validated(isMatchProposalResponse)));
  }
  acceptProposal(id: string): Observable<MatchProposalResponse> {
    return this.http.post<unknown>(`${this.proposalUrl(id)}/accept`, null, this.options()).pipe(map(validated(isMatchProposalResponse)));
  }
  declineProposal(id: string): Observable<MatchProposalResponse> {
    return this.http.post<unknown>(`${this.proposalUrl(id)}/decline`, null, this.options()).pipe(map(validated(isMatchProposalResponse)));
  }
  private proposalUrl(id: string): string {
    return `${this.url}/proposals/${encodeURIComponent(id)}`;
  }
  private options(): { context: HttpContext; timeout: number } {
    return { context: new HttpContext().set(AUTH_MODE, 'required'), timeout: 15_000 };
  }
}
