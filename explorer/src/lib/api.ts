import type { SorobanEvent, ListEventsResponse, Network, IndexerStats } from "./types";
import { getExplorerConfig } from "./env";

export const API_TIMEOUT = 30000; // 30 second timeout

function baseUrl(network: Network): string {
  return getExplorerConfig().apiBaseUrl(network);
}

function authHeaders(network: Network): HeadersInit {
  const h: Record<string, string> = {};
  const key = getExplorerConfig().apiKeyFor(network);
  if (key) h["X-API-Key"] = key;
  return h;
}

/**
 * Typed error for a non-OK Trident API response. `code` is the machine
 * readable code from the standard {"error":{code,message}} envelope so callers
 * can surface a deliberate state instead of a raw error string.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  readonly retryAfter?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    requestId?: string,
    retryAfter?: string,
  ) {
    super(message || `Request failed (HTTP ${status})`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
}

export interface QueryEventsParams {
  contractId?: string;
  topic0?: string;
  ledgerFrom?: number;
  ledgerTo?: number;
  cursor?: string;
  limit?: number;
  network?: Network;
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = API_TIMEOUT,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    return res;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch a JSON body and throw an {@link ApiError} on any non-OK response or
 * network failure. The error carries an HTTP status and a machine code so the
 * caller can render a deliberate, honest state rather than a raw string.
 */
async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetchWithTimeout(url, init);
  } catch {
    throw new ApiError(0, "NETWORK", "Could not reach the indexer");
  }
  if (!res.ok) {
    let code = "";
    let message = "";
    let requestId: string | undefined;
    try {
      const body = (await res.json()) as {
        error?: { code?: string; message?: string; request_id?: string };
      };
      code = body?.error?.code ?? "";
      message = body?.error?.message ?? "";
      requestId = body?.error?.request_id;
    } catch {
      // Non-JSON error body — fall through with generic values.
    }
    throw new ApiError(
      res.status,
      code || `HTTP_${res.status}`,
      message,
      requestId,
      res.headers.get("retry-after") ?? undefined,
    );
  }
  return (await res.json()) as T;
}

export async function listEvents(
  params: QueryEventsParams = {},
): Promise<ListEventsResponse> {
  const network: Network = params.network ?? "testnet";
  const url = new URL(`${baseUrl(network)}/v1/events`);
  if (params.contractId) url.searchParams.set("contractId", params.contractId);
  if (params.topic0) url.searchParams.set("topic0", params.topic0);
  if (params.ledgerFrom != null)
    url.searchParams.set("ledgerFrom", String(params.ledgerFrom));
  if (params.ledgerTo != null)
    url.searchParams.set("ledgerTo", String(params.ledgerTo));
  if (params.cursor) url.searchParams.set("cursor", params.cursor);
  url.searchParams.set("limit", String(params.limit ?? 25));

  return fetchJson<ListEventsResponse>(url.toString(), { headers: authHeaders(network) });
}

export async function getEvent(
  id: string,
  network: Network = "testnet",
): Promise<SorobanEvent> {
  const body = await fetchJson<{ event: SorobanEvent }>(
    `${baseUrl(network)}/v1/events/${encodeURIComponent(id)}`,
    { headers: authHeaders(network) },
  );
  return body.event;
}

/**
 * Build the Trident SSE stream URL for a contract. This is fetched by the
 * explorer's own /api/events/stream proxy (never directly from the browser),
 * so the API key and the Last-Event-ID handshake stay server-side.
 */
export function streamUrl(network: Network, contractId: string, topic0 = ""): string {
  const url = new URL(`${baseUrl(network)}/v1/events/stream`);
  url.searchParams.set("contractId", contractId);
  if (topic0) url.searchParams.set("topic0", topic0);
  return url.toString();
}

/** Base headers for streaming requests (server-side only). */
export function streamHeaders(network: Network, lastEventId?: string): HeadersInit {
  const h: Record<string, string> = {
    Accept: "text/event-stream",
    "Cache-Control": "no-cache",
  };
  const key = getExplorerConfig().apiKeyFor(network);
  if (key) h["X-API-Key"] = key;
  if (lastEventId) h["Last-Event-ID"] = lastEventId;
  return h;
}

export async function getIndexerStats(network: Network = "testnet"): Promise<IndexerStats> {
  // Public endpoint (security: [] in the OpenAPI spec) — no API key attached.
  const res = await fetch(`${baseUrl(network)}/v1/stats/indexer`);
  if (!res.ok) throw new Error(`API ${res.status}`);
  return (await res.json()) as IndexerStats;
}

/** Timeout for the explorer's same-origin status proxy. */
const INDEXER_STATUS_TIMEOUT_MS = 3000;
const INDEXER_STATUS_PATH = "/api/status.json";

function statusUrl(origin?: string): string {
  if (!origin) return INDEXER_STATUS_PATH;
  return new URL(INDEXER_STATUS_PATH, origin).toString();
}

function toLedgerNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    const ledger = Math.trunc(value);
    return ledger >= 0 && Number.isSafeInteger(ledger) ? ledger : undefined;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const ledger = Number(value.trim());
    return Number.isSafeInteger(ledger) ? ledger : undefined;
  }
  return undefined;
}

const LAST_INDEXED_LEDGER_KEYS = new Set([
  "lastindexedledger",
  "lastledgerindexed",
  "latestindexedledger",
  "latestledgerindexed",
  "indexedledger",
  "lastledger",
  "cursorledger",
  "ledgercursor",
  "cursor",
]);

function normalizeLedgerKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findLastIndexedLedger(value: unknown, depth = 0): number | undefined {
  if (!value || typeof value !== "object" || depth > 3) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findLastIndexedLedger(item, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  const record = value as Record<string, unknown>;
  for (const [key, entry] of Object.entries(record)) {
    if (!LAST_INDEXED_LEDGER_KEYS.has(normalizeLedgerKey(key))) continue;
    const ledger = toLedgerNumber(entry);
    if (ledger !== undefined) return ledger;
  }

  for (const entry of Object.values(record)) {
    if (entry && typeof entry === "object") {
      const found = findLastIndexedLedger(entry, depth + 1);
      if (found !== undefined) return found;
    }
  }

  return undefined;
}

/**
 * Fetch the last indexed ledger from the explorer's same-origin status proxy,
 * which proxies `/v1/stats/indexer`. Returns `null` when the status endpoint
 * is unavailable, times out, returns an unexpected payload, or does not carry
 * a ledger number. Never throws.
 */
export async function fetchIndexerStatus(
  signal?: AbortSignal,
  origin?: string,
): Promise<{ lastIndexedLedger?: number } | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), INDEXER_STATUS_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();

  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(statusUrl(origin), {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;

    const payload: unknown = await res.json();
    const lastIndexedLedger = findLastIndexedLedger(payload);
    return lastIndexedLedger === undefined ? null : { lastIndexedLedger };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    if (signal) signal.removeEventListener("abort", onExternalAbort);
  }
}
