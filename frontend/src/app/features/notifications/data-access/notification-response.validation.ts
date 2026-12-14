import { NotificationPage, NotificationResponse } from './notification.models';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Accept a parseable timestamp ending in a UTC or numeric offset. */
function timestamp(value: unknown): value is string {
  return typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}

/**
 * Check the notification's outer structure, UUID text shape, nonblank kind,
 * object payload and timestamps. Unknown kinds and extra properties are
 * accepted. The guard checks neither payload fields nor timestamp ordering.
 * The backend validates proposal references by UUID shape and enforces
 * recipient access. The API client additionally checks read confirmation.
 */
export function isNotificationResponse(value: unknown): value is NotificationResponse {
  return record(value) &&
    typeof value['id'] === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value['id']) &&
    typeof value['kind'] === 'string' && value['kind'].trim().length > 0 &&
    record(value['payload']) && timestamp(value['created_at']) &&
    (value['read_at'] === null || timestamp(value['read_at']));
}

/**
 * Accept up to 100 valid records with unique IDs and a nonnegative
 * safe-integer unread count. The count covers the entire inbox, so it is
 * checked independently of the visible records. Page ordering and the
 * requested limit are outside this structural check.
 */
export function isNotificationPage(value: unknown): value is NotificationPage {
  if (!record(value)) return false;
  const items = value['items'];
  const count = value['unread_count'];
  return Array.isArray(items) && items.length <= 100 && Array.from(items).every(isNotificationResponse) &&
    new Set(items.map((item: NotificationResponse) => item.id)).size === items.length &&
    typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
}
