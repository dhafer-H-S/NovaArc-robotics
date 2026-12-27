import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWithRetry } from './fetchWithRetry';

function res(status: number): Response {
  return { ok: status >= 200 && status < 300, status, text: async () => '' } as unknown as Response;
}

describe('fetchWithRetry', () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });

  it('returns immediately on success without retrying', async () => {
    const fetchMock = vi.fn().mockResolvedValue(res(200));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const r = await fetchWithRetry('/x', undefined, { baseDelayMs: 1 });

    expect(r.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry client (4xx) errors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(res(404));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const r = await fetchWithRetry('/x', undefined, { baseDelayMs: 1, retries: 3 });

    expect(r.status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries 5xx responses and returns the final response after exhausting retries', async () => {
    const fetchMock = vi.fn().mockResolvedValue(res(500));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const r = await fetchWithRetry('/x', undefined, { baseDelayMs: 1, retries: 2 });

    expect(r.status).toBe(500);
    expect(fetchMock).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it('recovers when a transient failure is followed by success', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(res(200));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const r = await fetchWithRetry('/x', undefined, { baseDelayMs: 1, retries: 3 });

    expect(r.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws after exhausting retries on a persistent network error', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(fetchWithRetry('/x', undefined, { baseDelayMs: 1, retries: 2 })).rejects.toThrow('offline');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
