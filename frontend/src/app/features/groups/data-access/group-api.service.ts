import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';

import { API_BASE_URL } from '../../../core/api/api.config';
import { AUTH_MODE } from '../../../core/api/api-context';
import { GroupBrowse, GroupMemberResponse, GroupResponse, StudyGroupCreate, StudyGroupSearch } from './group.models';
import { isGroupMemberResponse, isGroupMemberResponseList, isGroupResponse, isGroupResponseList } from './group-response.validation';


/** Convert a malformed successful response into an Observable error at the API boundary. */
function validated<T>(guard: (value: unknown) => value is T): (value: unknown) => T {
  return (value) => {
    if (!guard(value)) throw new Error('Invalid group API response');
    return value;
  };
}

/**
 * Client for `/api/v1/groups`, shared by discovery and My Groups. Requests use
 * the required bearer context and a 15-second HttpClient timeout per request.
 * The server checks account access and profile completeness. The interceptor
 * owns authentication and can replay a request once after token recovery.
 *
 * This client validates successful JSON bodies and propagates transport and
 * backend errors. Lookup and membership failures use string `detail`, request
 * validation uses a 422 detail list, and application errors can carry a
 * top-level `code` and `detail`. Callers own retry and reconciliation. A
 * timeout, cancellation or invalid success body can follow a committed write,
 * so a subsequent read can help establish the current server state.
 */
@Injectable({ providedIn: 'root' })
export class GroupApiService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/groups`;
  private readonly requestTimeout = 15_000;

  /**
   * GET the study catalog with optional filters and offset pagination. The server
   * uses partial course matching and orders by newest creation, then group ID.
   * Eligible results have open seats or already include the caller.
   */
  browseGroups(query: GroupBrowse = {}): Observable<GroupResponse[]> {
    return this.http.get<unknown>(this.url, this.requestOptions(query))
      .pipe(map(validated(isGroupResponseList)));
  }

  /** GET `/me` for the caller's memberships across group types, including full groups, without pagination. */
  getMyGroups(): Observable<GroupResponse[]> {
    return this.http.get<unknown>(`${this.url}/me`, this.requestOptions())
      .pipe(map(validated(isGroupResponseList)));
  }

  /** GET `/search` for existing study groups ranked by the server for one weekly availability window. */
  searchStudyGroups(query: StudyGroupSearch): Observable<GroupResponse[]> {
    return this.http.get<unknown>(`${this.url}/search`, this.requestOptions(query))
      .pipe(map(validated(isGroupResponseList)));
  }

  /**
   * POST a study listing and return the validated 201 response. The server adds
   * the creator as the first member. Its schema also accepts a language
   * variant, which the route handles with 501 before any write.
   */
  createStudyGroup(payload: StudyGroupCreate): Observable<GroupResponse> {
    return this.http.post<unknown>(this.url, payload, this.requestOptions())
      .pipe(map(validated(isGroupResponse)));
  }

  /** GET one listing by ID, including current occupancy and caller membership. A missing group returns 404. */
  getGroup(id: string): Observable<GroupResponse> {
    return this.http.get<unknown>(this.groupUrl(id), this.requestOptions())
      .pipe(map(validated(isGroupResponse)));
  }

  /** GET `/{id}/members` in join-time order. Eligible callers can read members of an existing group. */
  getGroupMembers(id: string): Observable<GroupMemberResponse[]> {
    return this.http.get<unknown>(`${this.groupUrl(id)}/members`, this.requestOptions())
      .pipe(map(validated(isGroupMemberResponseList)));
  }

  /**
   * POST to `/{id}/members` with an empty body to join as the authenticated
   * caller. The backend enforces capacity and membership uniqueness. Success
   * returns the new membership (201). A missing group returns 404, and a full
   * group or recognized duplicate membership returns a 409 with string detail.
   */
  joinGroup(id: string): Observable<GroupMemberResponse> {
    return this.http.post<unknown>(`${this.groupUrl(id)}/members`, null, this.requestOptions())
      .pipe(map(validated(isGroupMemberResponse)));
  }

  /**
   * DELETE `/{id}/members/me` and map the empty 204 response to void. The
   * server also removes the group when its last member leaves. A missing
   * group or caller membership returns 404.
   */
  leaveGroup(id: string): Observable<void> {
    return this.http.delete<unknown>(`${this.groupUrl(id)}/members/me`, this.requestOptions())
      .pipe(map(() => undefined));
  }

  /** Encode the identifier as one path segment. The server validates its UUID. */
  private groupUrl(id: string): string {
    return `${this.url}/${encodeURIComponent(id)}`;
  }

  /**
   * Serialize array filters as repeated query keys. Empty arrays and nullish
   * values add no parameters, while scalar zero survives for the first offset.
   * The same authentication mode and deadline apply to reads and writes.
   */
  private requestOptions(query: object = {}): { context: HttpContext; timeout: number; params: HttpParams } {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (Array.isArray(value)) {
        for (const item of value) params = params.append(key, String(item));
      } else if (value !== undefined && value !== null) {
        params = params.set(key, String(value));
      }
    }
    return {
      context: new HttpContext().set(AUTH_MODE, 'required'),
      timeout: this.requestTimeout,
      params,
    };
  }
}
