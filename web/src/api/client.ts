import type { Attachment, PortalUser, Submission, SubmissionDetail, SubmissionPreview } from './contracts';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type MeResponse = { user: PortalUser; csrfToken: string; expiresAt: string };
export type PublicPortalConfig = { faviconUrl?: string; discordBotAvatarUrl?: string; publicChannelUrl?: string };
type ListResponse = { items: Submission[] };
type SubmitResponse = { submission: Submission; alreadySubmitted: boolean };
type UploadProgress = (progress: number) => void;

export class PortalApi {
  private csrfToken = '';

  setCSRFToken(token: string): void {
    this.csrfToken = token;
  }

  me(): Promise<MeResponse> {
    return this.request('/api/me');
  }

  publicConfig(): Promise<PublicPortalConfig> {
    return this.request('/api/public-config');
  }

  async listSubmissions(): Promise<Submission[]> {
    const response = await this.request<ListResponse>('/api/submissions');
    return response.items;
  }

  createDraft(): Promise<Submission> {
    return this.request('/api/submissions', { method: 'POST' });
  }

  getSubmission(id: string): Promise<SubmissionDetail> {
    return this.request(`/api/submissions/${encodeURIComponent(id)}`);
  }

  updateDraft(id: string, title: string, parts: string[], embedColor: string): Promise<SubmissionDetail> {
    return this.request(`/api/submissions/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ title, parts: parts.map((content) => ({ content })), embedColor })
    });
  }

  deleteDraft(id: string): Promise<void> {
    return this.request(`/api/submissions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  deleteAttachment(submissionId: string, attachmentId: string): Promise<void> {
    return this.request(`/api/submissions/${encodeURIComponent(submissionId)}/uploads/${encodeURIComponent(attachmentId)}`, { method: 'DELETE' });
  }

  reorderAttachments(submissionId: string, attachmentIds: string[]): Promise<SubmissionDetail> {
    return this.request(`/api/submissions/${encodeURIComponent(submissionId)}/uploads/order`, {
      method: 'PUT',
      body: JSON.stringify({ attachmentIds })
    });
  }

  preview(id: string): Promise<SubmissionPreview> {
    return this.request(`/api/submissions/${encodeURIComponent(id)}/preview`);
  }

  submit(id: string, idempotencyKey: string): Promise<SubmitResponse> {
    return this.request(`/api/submissions/${encodeURIComponent(id)}/submit`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey }
    });
  }

  logout(): Promise<void> {
    return this.request('/api/logout', { method: 'POST' });
  }

  upload(submissionId: string, file: File, onProgress: UploadProgress): Promise<Attachment> {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      const payload = new FormData();
      payload.append('file', file);
      request.open('POST', `/api/submissions/${encodeURIComponent(submissionId)}/uploads`);
      request.withCredentials = true;
      request.timeout = 45_000;
      request.setRequestHeader('X-CSRF-Token', this.csrfToken);
      request.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
      });
      request.addEventListener('load', () => {
        const body = parseBody(request.responseText);
        if (request.status >= 200 && request.status < 300) {
          onProgress(100);
          resolve(body as Attachment);
          return;
        }
        reject(new ApiError(errorMessage(body, request.statusText), request.status, body));
      });
      request.addEventListener('error', () => reject(new ApiError('Die Verbindung zum Märchenland wurde unterbrochen.', 0)));
      request.addEventListener('timeout', () => reject(new ApiError('Der Bild-Upload hat zu lange gedauert. Bitte versuche es erneut.', 408)));
      request.send(payload);
    });
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    const method = (init.method ?? 'GET').toUpperCase();
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (!['GET', 'HEAD'].includes(method)) headers.set('X-CSRF-Token', this.csrfToken);

    const response = await fetch(path, { ...init, headers, credentials: 'same-origin' });
    const body = parseBody(await response.text());
    if (!response.ok) throw new ApiError(errorMessage(body, response.statusText), response.status, body);
    return body as T;
  }
}

function parseBody(value: string): unknown {
  if (!value) return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function errorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') return body.error;
  return fallback || 'Etwas ist schiefgelaufen. Bitte versuche es noch einmal.';
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
