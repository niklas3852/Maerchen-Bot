import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalApi } from './client';

afterEach(() => { vi.unstubAllGlobals(); });

describe('PortalApi', () => {
  it('keeps cookie sessions and CSRF protection on writes', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'draft-1' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new PortalApi();
    api.setCSRFToken('csrf-token');

    await api.createDraft();

    expect(fetchMock).toHaveBeenCalledWith('/api/submissions', expect.objectContaining({ credentials: 'same-origin' }));
    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(options.headers).get('X-CSRF-Token')).toBe('csrf-token');
  });
});
