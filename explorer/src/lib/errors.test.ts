import { describe, expect, it } from 'vitest';
import { ErrorType, getErrorState, pageStatusForUpstream, setErrorResponse } from './errors';

function response() {
  return { status: 200, headers: new Headers() };
}

describe('pageStatusForUpstream', () => {
  it.each([
    ['malformed event id (API 400)', 400, 400],
    ['event or contract not found', 404, 404],
    ['upstream rate limit', 429, 429],
    ['API key missing', 401, 500],
    ['API key invalid', 403, 500],
    ['API unreachable', 0, 502],
    ['API 500', 500, 502],
    ['API 502', 502, 502],
    ['API 503', 503, 503],
  ])('%s -> %i', (_label, upstream, expected) => {
    expect(pageStatusForUpstream(upstream)).toBe(expected);
  });

  it('treats non-API failures such as timeouts as a bad gateway', () => {
    expect(pageStatusForUpstream(undefined)).toBe(502);
  });
});

describe('setErrorResponse', () => {
  it('sets the status and Cache-Control: no-store', () => {
    const res = response();
    setErrorResponse(res, 404);
    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.has('Retry-After')).toBe(false);
  });

  it('passes on Retry-After for rate limits', () => {
    const res = response();
    setErrorResponse(res, 429, '30');
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('30');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('does not set Retry-After on non-429 errors', () => {
    const res = response();
    setErrorResponse(res, 503, '30');
    expect(res.headers.has('Retry-After')).toBe(false);
  });

  it('leaves successful responses untouched when not called', () => {
    const res = response();
    expect(res.status).toBe(200);
    expect(res.headers.has('Cache-Control')).toBe(false);
  });
});

describe('getErrorState(INDEXER_BEHIND)', () => {
  it('shows both ledger numbers and an estimated delay with full context', () => {
    const state = getErrorState(ErrorType.INDEXER_BEHIND, {
      address: 'CABC',
      currentLedger: 5000,
      lastIndexedLedger: 4000,
      ledgersBehind: 1000,
    });

    expect(state.title).toBe('Indexer is catching up');
    expect(state.message).toBe(
      'The indexer is currently behind. Results may be incomplete or delayed.',
    );
    expect(state.actionText).toBe('Refresh in a moment');
    expect(state.retryable).toBe(true);
    expect(state.details).toContain('Last indexed: 4000');
    expect(state.details).toContain('Current ledger: 5000');
    expect(state.details).toContain('about 84 minutes behind');
  });

  it('omits the last indexed ledger when only the current ledger is known', () => {
    const state = getErrorState(ErrorType.INDEXER_BEHIND, {
      currentLedger: 5000,
    });

    expect(state.title).toBe('Indexer is catching up');
    expect(state.message).toBe(
      'The indexer is currently behind. Results may be incomplete or delayed.',
    );
    expect(state.actionText).toBe('Refresh in a moment');
    expect(state.retryable).toBe(true);
    expect(state.details).toBe('Current ledger: 5000.');
    expect(state.details).not.toContain('Last indexed');
    expect(state.details).not.toMatch(/unknown|checking/i);
  });

  it('omits the current ledger when only the last indexed ledger is known', () => {
    const state = getErrorState(ErrorType.INDEXER_BEHIND, {
      lastIndexedLedger: 4000,
    });

    expect(state.details).toBe('Last indexed: 4000.');
    expect(state.details).not.toContain('Current ledger');
    expect(state.details).not.toMatch(/unknown|checking/i);
  });

  it('renders no placeholder words with empty context', () => {
    const state = getErrorState(ErrorType.INDEXER_BEHIND, {});

    expect(state.title).toBe('Indexer is catching up');
    expect(state.retryable).toBe(true);
    expect(state.details).toBeUndefined();
    expect(`${state.details ?? ''}`).not.toMatch(/unknown|checking/i);
  });

  it('omits the delay estimate when the indexer is not behind', () => {
    const state = getErrorState(ErrorType.INDEXER_BEHIND, {
      currentLedger: 5000,
      lastIndexedLedger: 5000,
      ledgersBehind: 0,
    });

    expect(state.details).toBe('Last indexed: 5000. Current ledger: 5000.');
    expect(state.details).not.toContain('minutes behind');
  });
});
