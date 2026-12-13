const knownCampuses = new Set(['munich', 'garching', 'weihenstephan', 'straubing', 'heilbronn']);

/** Resolves known campus identifiers without altering custom campus names. */
export function campusLabelKey(campus: string): string | null {
  const normalized = campus.trim().toLowerCase();
  const key = normalized === 'münchen' ? 'munich' : normalized;
  return knownCampuses.has(key) ? `matching.campuses.${key}` : null;
}
