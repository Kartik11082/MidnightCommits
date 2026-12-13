const numberFormat = new Intl.NumberFormat('en');

export const formatNumber = (n) => numberFormat.format(n);

export const formatPercent = (part, whole) =>
  whole ? `${Math.round((part / whole) * 100)}%` : '–';

export const formatHour = (hour) => `${String(hour % 24).padStart(2, '0')}:00`;

export function formatDuration(seconds) {
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
}

// GitHub's event type names, in words a visitor understands.
const EVENT_NAMES = {
  PushEvent: 'Pushed code',
  CreateEvent: 'Created a branch, tag or repo',
  PullRequestEvent: 'Worked on a pull request',
  PullRequestReviewEvent: 'Reviewed a pull request',
  PullRequestReviewCommentEvent: 'Commented on a review',
  IssueCommentEvent: 'Commented on an issue',
  IssuesEvent: 'Opened or closed an issue',
  WatchEvent: 'Starred a repo',
  DeleteEvent: 'Deleted a branch or tag',
  ForkEvent: 'Forked a repo',
  ReleaseEvent: 'Published a release',
  MemberEvent: 'Added a collaborator',
  PublicEvent: 'Made a repo public',
  GollumEvent: 'Edited a wiki',
  CommitCommentEvent: 'Commented on a commit',
  DiscussionEvent: 'Started a discussion',
};

export const plainEventName = (type) => EVENT_NAMES[type] ?? type.replace(/Event$/, '');
