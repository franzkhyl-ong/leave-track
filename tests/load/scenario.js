// k6 load test (TASK-024 AC1) — run by tests/load/run.mjs inside grafana/k6:2.4.0.
//
// "800 staff online": 800 virtual users, each with its own real session, open My requests
// (GET /api/leave-requests?scope=mine — the request list and the balances in one call), sometimes
// the next page or a status tab, then pause 5–15s like a person reading. That is the BRD's "800
// concurrent staff" (PRD: p95 < 500 ms for the balance and request-list endpoints). A short spike
// of 200 users with no pause runs afterwards, for information only.
//
// Env: BASE_URL (the app), VUS (800), RAMP (2m), HOLD (5m), SPIKE_VUS (200), SPIKE (30s).

import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';

const BASE_URL = __ENV.BASE_URL || 'http://host.docker.internal:3107';
const VUS = Number(__ENV.VUS || 800);
const RAMP = __ENV.RAMP || '2m';
const HOLD = __ENV.HOLD || '5m';
const SPIKE_VUS = Number(__ENV.SPIKE_VUS || 200);
const SPIKE = __ENV.SPIKE || '30s';

const sessions = new SharedArray('sessions', () => JSON.parse(open('./.out/sessions.json')));

/** When the spike starts: after the ramp, the hold and a 30s ramp-down, plus 10s of quiet. */
function seconds(text) {
  const match = /^(\d+)(s|m)$/.exec(text);
  return match ? Number(match[1]) * (match[2] === 'm' ? 60 : 1) : 0;
}
const SPIKE_START = `${seconds(RAMP) + seconds(HOLD) + 40}s`;

export const options = {
  scenarios: {
    staff: {
      executor: 'ramping-vus',
      exec: 'staff',
      startVUs: 0,
      stages: [
        { duration: RAMP, target: VUS },
        { duration: HOLD, target: VUS },
        { duration: '30s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
    spike: {
      executor: 'constant-vus',
      exec: 'spike',
      vus: SPIKE_VUS,
      duration: SPIKE,
      startTime: SPIKE_START,
    },
  },
  thresholds: {
    // AC1: the pass mark.
    'http_req_duration{scenario:staff}': ['p(95)<500'],
    'http_req_failed{scenario:staff}': ['rate<0.01'],
    // Per call, reported (no pass mark of their own).
    'http_req_duration{scenario:staff,call:list}': ['p(95)<100000'],
    'http_req_duration{scenario:staff,call:older-page}': ['p(95)<100000'],
    'http_req_duration{scenario:staff,call:status-tab}': ['p(95)<100000'],
    'http_req_duration{scenario:spike}': ['p(95)<100000'],
    'http_req_failed{scenario:spike}': ['rate<1'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

function get(path, token, call) {
  const response = http.get(`${BASE_URL}${path}`, {
    headers: { Cookie: `lt_session=${token}` },
    tags: { call },
  });
  check(response, { 'status is 200': (r) => r.status === 200 });
  return response;
}

function visit(token) {
  const list = get('/api/leave-requests?scope=mine', token, 'list');
  const roll = Math.random();
  if (roll < 0.3) {
    // Older requests, when there is a next page (TASK-024 pagination).
    let next = null;
    try {
      next = list.json('data.nextCursor');
    } catch {
      next = null; // not JSON (an error page)
    }
    if (next)
      get(`/api/leave-requests?scope=mine&cursor=${encodeURIComponent(next)}`, token, 'older-page');
  } else if (roll < 0.5) {
    get('/api/leave-requests?scope=mine&status=approved', token, 'status-tab');
  }
}

export function staff() {
  visit(sessions[(__VU - 1) % sessions.length]);
  sleep(5 + Math.random() * 10);
}

export function spike() {
  visit(sessions[(__VU - 1) % sessions.length]);
}

export function handleSummary(data) {
  return {
    '/scripts/.out/summary.json': JSON.stringify(data, null, 1),
    stdout: `k6 finished: ${data.metrics.http_reqs.values.count} requests\n`,
  };
}
