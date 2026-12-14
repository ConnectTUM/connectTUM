/**
 * Matching event codes with dedicated labels and navigation in the inbox.
 * Both participants receive `match_proposed` for a new proposal and
 * `match_completed` after mutual acceptance creates a group.
 * `match_declined` informs the other participant of a decline.
 * `match_cancelled` reports a proposal
 * closed by a stop, preference change or incomplete participation.
 * `match_expired` reports expiry, and `matching_suspended` also goes to
 * a participant whose request is suspended at expiry without recorded acceptance.
 */
export const NOTIFICATION_KINDS = [
  'match_proposed', 'match_completed', 'match_declined',
  'match_expired', 'match_cancelled', 'matching_suspended',
] as const;

/** The subset of wire kinds recognized by the current notification center. */
export type KnownNotificationKind = (typeof NOTIFICATION_KINDS)[number];

/**
 * A persisted in-app event visible to its authenticated recipient.
 * The backend creates and deduplicates events by proposal, recipient and kind
 * in the matching transaction. In-app records are available independently of
 * optional email or push delivery attempts, which have separate records.
 */
export interface NotificationResponse {
  /** UUID of this notification, used for read acknowledgement. */
  id: string;
  /** Open-ended event code. The center gives unknown kinds a generic label. */
  kind: string;
  /**
   * Event details. The server schema requires a proposal UUID in `proposal_id`
   * and allows a nullable group UUID and expiry in `group_id` and `expires_at`.
   * Completion events carry the result group ID and proposal creation events
   * carry the deadline. The frontend accepts a generic object and the matching
   * page correlates selected lifecycle events by proposal ID.
   */
  payload: Record<string, unknown>;
  /** Creation instant with an explicit UTC or numeric offset. */
  created_at: string;
  /** Null while unread. The backend preserves the first acknowledgement instant. */
  read_at: string | null;
}

/** A newest-first offset page. The server breaks creation-time ties by ascending ID. */
export interface NotificationPage {
  items: NotificationResponse[];
  /**
   * Count of unread records across the recipient's inbox. The backend counts
   * separately from the page query, so concurrent changes can affect the two reads differently.
   */
  unread_count: number;
}

/** Acknowledge one existing notification with the true literal. */
export interface NotificationReadUpdate {
  read: true;
}
