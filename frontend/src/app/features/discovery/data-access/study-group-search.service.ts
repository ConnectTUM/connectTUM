import { inject, Injectable } from '@angular/core';
import { defer, forkJoin, map, Observable } from 'rxjs';

import { GroupApiService } from '../../groups/data-access/group-api.service';
import { Weekday, GroupResponse, StudyPreferenceFilters } from '../../groups/data-access/group.models';

import { STUDY_OBJECTIVES, StudyObjective } from '../../groups/data-access/study-preferences.models';

/** One weekly availability window, using Monday as 1 and local HH:mm boundaries on the same day. */
export interface StudySearchSlot {
  weekday: Weekday;
  available_from: string;
  available_until: string;
}

/** One course and objective set with optional filters shared across alternative availability windows. */
export interface StudySearchCriteria extends StudyPreferenceFilters {
  course: string;
  study_objectives: StudyObjective[];
  /** A group can qualify through any one of these windows. Input order determines merge order. */
  slots: readonly StudySearchSlot[];
}

/** Minute precision makes lexicographic comparison equivalent to local time order. */
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * Searches existing study listings. Automatic partner matching uses its own
 * route and persists a partner request. This service owns no subscriptions or
 * search state between calls.
 */
@Injectable({ providedIn: 'root' })
export class StudyGroupSearchService {
  private readonly api = inject(GroupApiService);

  /**
   * On subscription, trim and length-check the course and require at least one
   * known, distinct objective and one valid slot. Query each distinct window
   * concurrently. The backend checks exact course matches, requires the entire
   * meeting to fit the window, and applies objective overlap and supplied scalar
   * filters. It keeps full groups visible to their members and ranks up to 20
   * results per window by shortest meeting, fewest free seats and newest creation.
   *
   * @returns One combined list in slot order and server order within each slot,
   * keeping the first response for each group ID. There is no cross-slot ranking.
   * Invalid criteria or any failed request errors the whole stream. Unsubscribing
   * tears down the outstanding slot subscriptions.
   */
  search(criteria: StudySearchCriteria): Observable<GroupResponse[]> {
    return defer(() => {
      const course = criteria.course.trim();
      if (!course || course.length > 150 || !criteria.study_objectives.length || criteria.study_objectives.some(item => !STUDY_OBJECTIVES.includes(item)) || new Set(criteria.study_objectives).size !== criteria.study_objectives.length || !criteria.slots.length) {
        throw new Error('Invalid study search criteria');
      }
      // Check every slot before dispatch. Replacing a duplicate key preserves its first position.
      const slots = new Map<string, StudySearchSlot>();
      for (const slot of criteria.slots) {
        if (!Number.isInteger(slot.weekday) || slot.weekday < 1 || slot.weekday > 7 ||
            !timePattern.test(slot.available_from) || !timePattern.test(slot.available_until) ||
            slot.available_from >= slot.available_until) {
          throw new Error('Invalid study search time slot');
        }
        slots.set(`${slot.weekday}:${slot.available_from}:${slot.available_until}`, slot);
      }
      // Wait for every validated response. A slot error cancels the remaining reads.
      return forkJoin([...slots.values()].map(slot => this.api.searchStudyGroups({
        course,
        study_objectives: criteria.study_objectives,
        ...(criteria.academic_ambition ? { academic_ambition: criteria.academic_ambition } : {}),
        ...(criteria.collaboration_preference ? { collaboration_preference: criteria.collaboration_preference } : {}),
        ...(criteria.meeting_format ? { meeting_format: criteria.meeting_format } : {}),
        ...(criteria.campus && criteria.meeting_format !== 'online' ? { campus: criteria.campus } : {}),
        weekday: slot.weekday,
        available_from: slot.available_from,
        available_until: slot.available_until,
      }))).pipe(map(results => {
        const groups = new Map<string, GroupResponse>();
        for (const group of results.flat()) {
          if (!groups.has(group.id)) groups.set(group.id, group);
        }
        return [...groups.values()];
      }));
    });
  }
}
