import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalApi } from './client';

afterEach(() => { vi.unstubAllGlobals(); });

class FakeUploadRequest {
  static latest: FakeUploadRequest | undefined;
  status = 201;
  statusText = 'Created';
  responseText = JSON.stringify({ id: 'attachment-1', originalName: 'laterne.png' });
  withCredentials = false;
  timeout = 0;
  readonly headers = new Map<string, string>();
  private readonly listeners = new Map<string, () => void>();
  upload = {
    addEventListener: vi.fn()
  };

  constructor() { FakeUploadRequest.latest = this; }
  open = vi.fn();
  setRequestHeader = vi.fn((name: string, value: string) => { this.headers.set(name, value); });
  addEventListener = vi.fn((event: string, listener: () => void) => { this.listeners.set(event, listener); });
  send = vi.fn(() => {
    this.listeners.get('load')?.();
  });
}

describe('PortalApi', () => {
  it('loads public branding without a session', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ faviconUrl: '/images/favicon.svg', discordBotAvatarUrl: '/images/discord-bot-avatar.jpg', publicChannelUrl: 'https://discord.com/channels/guild/public' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const config = await new PortalApi().publicConfig();

    expect(config.faviconUrl).toBe('/images/favicon.svg');
    expect(config.discordBotAvatarUrl).toBe('/images/discord-bot-avatar.jpg');
    expect(config.publicChannelUrl).toBe('https://discord.com/channels/guild/public');
    expect(fetchMock).toHaveBeenCalledWith('/api/public-config', expect.objectContaining({ credentials: 'same-origin' }));
  });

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

  it('saves the selected Discord embed colour with a draft', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'draft-1' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new PortalApi();
    api.setCSRFToken('csrf-token');

    await api.updateDraft('draft-1', 'Winterlicht', ['Es war einmal …'], '#2F6FA3');

    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(options.body))).toMatchObject({ title: 'Winterlicht', embedColor: '#2F6FA3' });
  });

  it('persists a dragged postcard order with CSRF protection', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'draft-1', attachments: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new PortalApi();
    api.setCSRFToken('csrf-token');

    await api.reorderAttachments('draft-1', ['attachment-2', 'attachment-1']);

    expect(fetchMock).toHaveBeenCalledWith('/api/submissions/draft-1/uploads/order', expect.objectContaining({ method: 'PUT' }));
    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(options.body))).toEqual({ attachmentIds: ['attachment-2', 'attachment-1'] });
    expect(new Headers(options.headers).get('X-CSRF-Token')).toBe('csrf-token');
  });

  it('finishes an image upload even when the browser has no final progress event', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeUploadRequest as unknown as typeof XMLHttpRequest);
    const api = new PortalApi();
    api.setCSRFToken('csrf-token');
    const progress: number[] = [];

    const attachment = await api.upload('draft-1', new File(['image'], 'laterne.png', { type: 'image/png' }), (value) => progress.push(value));

    expect(attachment.id).toBe('attachment-1');
    expect(progress).toEqual([100]);
    expect(FakeUploadRequest.latest?.timeout).toBe(45_000);
    expect(FakeUploadRequest.latest?.headers.get('X-CSRF-Token')).toBe('csrf-token');
  });
});
