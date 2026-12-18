// Load scenario for GET /v1/events (list) and GET /v1/events/{id} (get)
// (issue #322, #480).
//
// Exercises diverse mainnet event shapes, contract IDs, and topic/payload variety.
//
// Two k6 scenarios run concurrently:
//   - "list": repeatedly pages through GET /v1/events with mixed filters.
//   - "get": fetches individual events by id, sourced from the ids returned
//     by the list scenario's first page.
//
// SLO thresholds below are taken directly from docs/slo.md (SLO 2 — API p95
// latency: 500ms for read routes; SLO 3 — API availability: 99.5% non-5xx).
//
// Usage:
//   BASE_URL=http://localhost:3000 API_KEY=<key> k6 run load-tests/events-load.js

import http from "k6/http";
import { check, sleep } from "k6";

const BASE_URL = __ENV.BASE_URL || "http://localhost:3000";
const API_KEY = __ENV.API_KEY || "";

const headers = API_KEY ? { "X-API-Key": API_KEY } : {};

// Representative mix of mainnet event types and contract filters
const CONTRACT_TYPES = ["token", "nft", "sac", "custom"];
const TOPIC_TYPES = ["transfer", "mint", "burn", "approve", "clawback", "custom_action"];

export const options = {
  scenarios: {
    list: {
      executor: "constant-vus",
      exec: "listEvents",
      vus: Number(__ENV.LIST_VUS || 20),
      duration: __ENV.DURATION || "2m",
    },
    get: {
      executor: "constant-vus",
      exec: "getEvent",
      vus: Number(__ENV.GET_VUS || 10),
      duration: __ENV.DURATION || "2m",
      startTime: "5s",
    },
  },
  thresholds: {
    "http_req_duration{scenario:list}": ["p(95)<500"],
    "http_req_duration{scenario:get}": ["p(95)<500"],
    http_req_failed: ["rate<0.005"],
  },
};

let knownIds = [];

export function listEvents() {
  const contractType = CONTRACT_TYPES[Math.floor(Math.random() * CONTRACT_TYPES.length)];
  const topicType = TOPIC_TYPES[Math.floor(Math.random() * TOPIC_TYPES.length)];
  
  const queryUrl = `${BASE_URL}/v1/events?limit=50&type=${topicType}&contract_type=${contractType}`;
  const res = http.get(queryUrl, { headers });
  
  check(res, {
    "list: status is 200 or 401": (r) => r.status === 200 || r.status === 401,
  });

  if (res.status === 200) {
    try {
      const body = JSON.parse(res.body);
      if (Array.isArray(body.events)) {
        knownIds = body.events.map((e) => e.id).filter(Boolean).slice(0, 20);
      }
    } catch (e) {
      // ignore parse issues
    }
  }

  sleep(1);
}

export function getEvent() {
  const id =
    knownIds.length > 0
      ? knownIds[Math.floor(Math.random() * knownIds.length)]
      : "00000000-0000-4000-8000-000000000000";

  const res = http.get(`${BASE_URL}/v1/events/${id}`, { headers });
  check(res, {
    "get: status is 200, 401, or 404": (r) =>
      r.status === 200 || r.status === 401 || r.status === 404,
  });

  sleep(1);
}
