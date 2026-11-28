import type { SubmissionFilter, SubmissionStatus } from './api/contracts';

export type PortalRoute =
  | { kind: 'hub'; filter: SubmissionFilter }
  | { kind: 'draft'; id: string }
  | { kind: 'submission'; id: string };

const filters = new Set<SubmissionFilter>(['all', 'draft', 'ready', 'review', 'approved', 'published', 'rejected', 'archived']);

export function parsePortalRoute(pathname: string): PortalRoute {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'submissions' && parts.length <= 2) {
    const filter = parts[1] as SubmissionFilter | undefined;
    return { kind: 'hub', filter: filter && filters.has(filter) ? filter : 'all' };
  }
  if ((parts[0] === 'draft' || parts[0] === 'submission') && parts.length === 2) {
    const id = safelyDecode(parts[1]);
    if (id) return { kind: parts[0], id };
  }
  return { kind: 'hub', filter: 'all' };
}

export function pathForFilter(filter: SubmissionFilter): string {
  return filter === 'all' ? '/submissions' : `/submissions/${filter}`;
}

export function pathForSubmission(id: string, status: SubmissionStatus): string {
  const prefix = status === 'DRAFT' ? 'draft' : 'submission';
  return `/${prefix}/${encodeURIComponent(id)}`;
}

function safelyDecode(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const decoded = decodeURIComponent(value);
    return decoded ? decoded : null;
  } catch {
    return null;
  }
}
