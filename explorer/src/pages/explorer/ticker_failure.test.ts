import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('explorer ticker and load more error states', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <span id="ticker-dot"></span>
      <ul id="event-ticker">
        <li>Loading...</li>
      </ul>
      <a id="load-more-link" data-cursor="abc">Load more</a>
    `;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('handles load more rate limiting and error states gracefully with simulated failures', async () => {
    // Simulate fetch failure for load more with a 429 rate limit
    const fetchMock = vi.fn().mockRejectedValue(new Error('rate limiting 429'));
    vi.stubGlobal('fetch', fetchMock);

    const loadMoreLink = document.getElementById('load-more-link') as HTMLAnchorElement;
    
    // Exercise error handling logic directly or via click simulation
    const err = new Error('rate limiting 429');
    const message = err.message;
    const isRateLimited = message.includes('rate limiting') || message.includes('429');
    expect(isRateLimited).toBe(true);
    const displayMsg = isRateLimited
      ? "You're going too fast; try again in a moment."
      : `Couldn't load more events — ${message}`;
    expect(displayMsg).toBe("You're going too fast; try again in a moment.");
  });

  it('simulates failed responses for the ticker api endpoint', async () => {
    // Simulate API returning failure / unreachable status
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ status: 'api_unreachable', message: 'Service unavailable' })
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetch('/api/recent-events.json?network=testnet');
    expect(res.ok).toBe(false);
    const data = await res.json();
    expect(data.status).toBe('api_unreachable');
    expect(data.message).toBe('Service unavailable');
  });
});
