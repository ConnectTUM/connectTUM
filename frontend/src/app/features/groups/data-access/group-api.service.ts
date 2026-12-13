import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';

import { API_BASE_URL } from '../../../core/api/api.config';
import { AUTH_MODE } from '../../../core/api/api-context';
import { GroupBrowse, GroupMemberResponse, GroupResponse, StudyGroupCreate, StudyGroupSearch } from './group.models';
import { isGroupMemberResponse, isGroupMemberResponseList, isGroupResponse, isGroupResponseList } from './group-response.validation';


function validated<T>(guard: (value: unknown) => value is T): (value: unknown) => T {
  return (value) => {
    if (!guard(value)) throw new Error('Invalid group API response');
    return value;
  };
}

@Injectable({ providedIn: 'root' })
export class GroupApiService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/groups`;
  private readonly requestTimeout = 15_000;

  browseGroups(query: GroupBrowse = {}): Observable<GroupResponse[]> {
    return this.http.get<unknown>(this.url, this.requestOptions(query))
      .pipe(map(validated(isGroupResponseList)));
  }

  getMyGroups(): Observable<GroupResponse[]> {
    return this.http.get<unknown>(`${this.url}/me`, this.requestOptions())
      .pipe(map(validated(isGroupResponseList)));
  }

  searchStudyGroups(query: StudyGroupSearch): Observable<GroupResponse[]> {
    return this.http.get<unknown>(`${this.url}/search`, this.requestOptions(query))
      .pipe(map(validated(isGroupResponseList)));
  }

  createStudyGroup(payload: StudyGroupCreate): Observable<GroupResponse> {
    return this.http.post<unknown>(this.url, payload, this.requestOptions())
      .pipe(map(validated(isGroupResponse)));
  }

  getGroup(id: string): Observable<GroupResponse> {
    return this.http.get<unknown>(this.groupUrl(id), this.requestOptions())
      .pipe(map(validated(isGroupResponse)));
  }

  getGroupMembers(id: string): Observable<GroupMemberResponse[]> {
    return this.http.get<unknown>(`${this.groupUrl(id)}/members`, this.requestOptions())
      .pipe(map(validated(isGroupMemberResponseList)));
  }

  joinGroup(id: string): Observable<GroupMemberResponse> {
    return this.http.post<unknown>(`${this.groupUrl(id)}/members`, null, this.requestOptions())
      .pipe(map(validated(isGroupMemberResponse)));
  }

  leaveGroup(id: string): Observable<void> {
    return this.http.delete<unknown>(`${this.groupUrl(id)}/members/me`, this.requestOptions())
      .pipe(map(() => undefined));
  }

  private groupUrl(id: string): string {
    return `${this.url}/${encodeURIComponent(id)}`;
  }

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
