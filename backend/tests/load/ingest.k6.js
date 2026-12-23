/* global __ENV, __VU, __ITER */
import http from "k6/http";
import { check } from "k6";
import { Trend, Counter } from "k6/metrics";

// Synthetic xDrip-like load. Started by tests/load/run.mjs, never against
// shared or production environments.
const headers = JSON.parse(__ENV.DEVICES);
const url = `${__ENV.API}/api/v1/glucose/xdrip/v1/entries`;
const stored = new Counter("entries_stored");
const duplicate = new Counter("entries_duplicate");
const trends = {
  periodic: new Trend("periodic_ms", true),
  resend: new Trend("resend_ms", true),
  history: new Trend("history_ms", true),
};
const BASE = Date.UTC(2026, 0, 1);

const scenario = (exec, vus, start) => ({
  executor: "constant-vus",
  exec,
  vus,
  duration: "20s",
  startTime: start,
});

export const options = {
  summaryTrendStats: ["p(50)", "p(95)", "p(99)", "max"],
  scenarios: {
    periodic: scenario("periodic", 20, "0s"),
    resend: scenario("resend", 20, "20s"),
    history: scenario("history", 10, "40s"),
  },
};

function upload(kind, entries, device) {
  const response = http.post(url, JSON.stringify(entries), {
    headers: { "Content-Type": "application/json", "api-secret": device },
    tags: { kind },
  });
  trends[kind].add(response.timings.duration);
  if (check(response, { accepted: (r) => r.status === 200 })) {
    stored.add(response.json("data.stored"));
    duplicate.add(response.json("data.duplicate"));
  }
}

const entry = (date) => ({
  type: "sgv",
  date,
  sgv: 100 + (date % 97),
  direction: "Flat",
});

export function periodic() {
  upload(
    "periodic",
    [entry(BASE + __VU * 1e9 + __ITER * 300000)],
    headers[(__VU - 1) % headers.length],
  );
}

export function resend() {
  const index = (__VU - 1) % headers.length;
  upload("resend", [entry(BASE - 300000 * (index + 1))], headers[index]);
}

export function history() {
  const start = BASE - 1e10 - __VU * 1e9 - __ITER * 300 * 300000;
  upload(
    "history",
    Array.from({ length: 300 }, (_, i) => entry(start + i * 300000)),
    headers[(__VU - 1) % headers.length],
  );
}
