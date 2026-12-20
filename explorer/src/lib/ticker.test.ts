import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { pollTicker, unavailableHtml, emptyHtml } from './ticker';

describe('Ticker & Error States', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <ul id="event-ticker"></ul>
      <span id="ticker-dot"></span>
    `;
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders unavailable state with retry when fetch fails', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockRejectedValueOnce(new Error('Network error'));

    await pollTicker();

    const ul = document.getElementById('event-ticker');
    expect(ul?.innerHTML).toContain('Retry');
  });

  it('renders unavailable state on non-ok status response', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'api_unreachable', message: 'Rate limited' }), { status: 429 }));

    await pollTicker();

    const ul = document.getElementById('event-ticker');
    expect(ul?.innerHTML).toContain('Rate limited');
    expect(ul?.innerHTML).toContain('Retry');
  });

  it('distinguishes empty events from failure', () => {
    const html = emptyHtml();
    expect(html).toContain('No recent events');
    const unavail = unavailableHtml('Unavailable feed');
    expect(unavail).toContain('Unavailable feed');
    expect(unavail).toContain('Retry');
  });
});
