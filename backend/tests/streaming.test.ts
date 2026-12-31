import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { createServer, type Server, type ServerResponse } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { afterEach, expect, test, vi } from "vitest";
import { serializeEvent } from "../src/infra/http/streaming/sse/sse_event_serializer.js";
import { readStreamEnvironment } from "../src/infra/config/stream_environment.js";
import {
  SseConnectionManager,
  type StreamLeases,
} from "../src/infra/http/streaming/sse/sse_connection_manager.js";
import { parseChange } from "../src/packages/glucose/adapters/glucose_change_parser.js";
import { GlucoseChannels } from "../src/packages/glucose/models/glucose_channel.js";
import type { StreamState } from "../src/packages/glucose/ports/glucose_subscription.js";
import { GlucoseChangeForwardService } from "../src/packages/glucose/services/glucose_change_forward_service.js";
import { GlucoseSubscribeService } from "../src/packages/glucose/services/glucose_subscribe_service.js";
import type { StreamSubscription } from "../src/shared/contracts/stream.js";
import { DependencyUnavailable } from "../src/shared/errors/dependency_unavailable.js";
import { ConcurrencyGate } from "../src/shared/utils/concurrency_gate.js";
import { connectEvents } from "./fixtures/event_client.js";
import {
  AccessDenied,
  GlucoseMirror,
  reconnectDelay,
  type Snapshot,
} from "./fixtures/glucose_mirror.js";
import { until } from "./fixtures/until.js";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

test("frames cannot be forged by names, ids or content", () => {
  expect(
    serializeEvent({
      event: "glucose.changed",
      id: "42",
      data: { a: "é\n\nx" },
    }),
  ).toBe('event: glucose.changed\nid: 42\ndata: {"a":"é\\n\\nx"}\n\n');
  for (const event of ["", "a\nb", "a\r", "A", "a b", "a..b"])
    expect(() => serializeEvent({ event, data: {} })).toThrow("event name");
  for (const id of ["", "1\n2", "1\0", "x".repeat(65)])
    expect(() => serializeEvent({ event: "a", id, data: {} })).toThrow("id");
  expect(() => serializeEvent({ event: "a", data: undefined })).toThrow();
  // A bigint is never silently turned into a number.
  expect(() =>
    serializeEvent({ event: "a", data: { revision: 1n } }),
  ).toThrow();
});

test("stream configuration has safe defaults and bounds", () => {
  expect(readStreamEnvironment({})).toEqual({
    EYVO_QUEUE_PREFIX: "eyvo",
    EYVO_STREAM_HEARTBEAT_MS: 20_000,
    EYVO_STREAM_BLOCKED_MS: 10_000,
    EYVO_STREAM_SESSION_LIMIT: 3,
    EYVO_STREAM_OWNER_LIMIT: 15,
    EYVO_STREAM_PROCESS_LIMIT: 500,
    EYVO_STREAM_LEASE_MS: 30_000,
  });
  for (const [name, value] of [
    ["REDIS_URL", "http://localhost"],
    ["EYVO_STREAM_HEARTBEAT_MS", "0"],
    ["EYVO_STREAM_SESSION_LIMIT", "0"],
    ["EYVO_STREAM_PROCESS_LIMIT", "Infinity"],
    ["EYVO_STREAM_LEASE_MS", "10"],
  ] as const)
    expect(() => readStreamEnvironment({ [name]: value })).toThrow(name);
});

test("the gate bounds concurrency and survives failures", async () => {
  const gate = new ConcurrencyGate(2);
  let running = 0;
  let peak = 0;
  const work = (fail: boolean) => async () => {
    peak = Math.max(peak, ++running);
    await new Promise((resolve) => setImmediate(resolve));
    running--;
    if (fail) throw new Error("x");
  };
  const results = await Promise.allSettled(
    Array.from({ length: 9 }, (_, i) => gate.run(work(i % 3 === 0))),
  );
  expect(peak).toBe(2);
  expect(results.filter(({ status }) => status === "rejected")).toHaveLength(3);
});

// ---------------------------------------------------------------- transport

const settings = {
  heartbeatMs: 60_000,
  blockedMs: 5000,
  maxConnections: 100,
  maxPerChannel: 100,
};
const freeLeases: StreamLeases = { acquire: async () => () => undefined };

/** The generic transport over real HTTP, with an injected policy. */
async function transport(
  options: {
    settings?: Partial<typeof settings>;
    leases?: StreamLeases;
    listening?: () => boolean;
    subscription?: Partial<StreamSubscription>;
  } = {},
) {
  const closed: string[] = [];
  const outcomes: string[] = [];
  const manager = new SseConnectionManager(
    { ...settings, ...options.settings },
    options.leases ?? freeLeases,
    options.listening ?? (() => true),
    () => new Date(),
    ({ reason }) => closed.push(reason),
  );
  const responses: ServerResponse[] = [];
  const server: Server = createServer((req, res) => {
    responses.push(res);
    manager
      .open(res, {
        session: "s",
        channel: req.url ?? "/",
        expiresAt: new Date(Date.now() + 60_000),
        authorize: async () => true,
        prepare: async () => () => undefined,
        greeting: () => ({ event: "ready", data: {} }),
        ...options.subscription,
      })
      .then(
        (outcome) => {
          outcomes.push(outcome);
          if (outcome !== "opened") res.writeHead(503).end();
        },
        () => {
          outcomes.push("error");
          res.writeHead(500).end();
        },
      );
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(async () => {
    await manager.stop();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  return {
    manager,
    closed,
    outcomes,
    responses,
    port,
    open: (path = "/a") => connectEvents(url + path, {}),
  };
}

const change = (revision: bigint, padding = "") => ({
  event: "glucose.changed",
  id: String(revision),
  data: { padding },
});

/** Opens a stream and never reads it. */
async function deafClient(port: number, path: string): Promise<Socket> {
  const socket = connect(port, "127.0.0.1");
  socket.on("error", () => undefined);
  socket.pause();
  await once(socket, "connect");
  socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n`);
  cleanups.push(() => socket.destroy());
  return socket;
}

test("T27/T28/T29 a blocked client is cut in time, coalesces and delays nobody", async () => {
  const { manager, port, open, closed, outcomes } = await transport({
    settings: { blockedMs: 2000 },
  });
  const big = "x".repeat(8 * 1024 * 1024);
  await deafClient(port, "/a");
  await until(() => outcomes.length === 1, "deaf client opened");
  const healthy = await open("/a");
  await healthy.ready();
  const startedAt = performance.now();
  // Windows takes one write of any size into an empty socket buffer, so only
  // the second one is sure to block on every platform.
  for (const revision of [1n, 2n]) {
    manager.publish("/a", revision, change(revision, big));
    await healthy.sees(String(revision));
  }
  // The deaf one is still writing: these only replace each other.
  for (let revision = 3n; revision <= 500n; revision++)
    manager.publish("/a", revision, change(revision));
  // About twice 498: neither client accumulates what the other one skips.
  expect(manager.counters.coalesced).toBeGreaterThanOrEqual(980);
  await healthy.sees("500");
  expect(closed).toEqual([]);
  await until(() => closed.length === 1, "deaf client cut", 5000);
  expect(closed).toEqual(["slow_client"]);
  expect(performance.now() - startedAt).toBeGreaterThanOrEqual(1900);
  expect(manager.active).toBe(1);
  expect(healthy.ended()).toBe(false);
}, 15_000);

test("T29 a burst during an authorization sends only the greatest revision", async () => {
  let release = (_: boolean) => undefined as void;
  let calls = 0;
  const { manager, open } = await transport({
    subscription: {
      // The first call is the admission.
      authorize: () =>
        calls++ === 0
          ? Promise.resolve(true)
          : new Promise((resolve) => (release = resolve)),
    },
  });
  const stream = await open();
  await stream.ready();
  for (const revision of [3n, 9n, 4n, 9n, 7n])
    manager.publish("/a", revision, change(revision));
  await until(() => calls === 2, "authorization");
  // 9 replaced 3 during its check, so it is checked again.
  release(true);
  await until(() => calls === 3, "authorization of the greatest");
  release(true);
  await stream.sees("9");
  expect(stream.revisions()).toEqual(["9"]);
  expect(manager.counters.stale).toBe(3);
});

test("T21 nothing pending is sent once the authorization is denied", async () => {
  let allowed = true;
  const { manager, open, closed } = await transport({
    subscription: { authorize: async () => allowed },
  });
  const stream = await open();
  await stream.ready();
  allowed = false;
  manager.publish("/a", 1n, change(1n));
  manager.publish("/a", 2n, change(2n));
  await stream.end();
  expect(stream.revisions()).toEqual([]);
  expect(closed).toEqual(["unauthorized"]);
});

test("changes announced while the stream is being opened follow ready", async () => {
  let finish = () => undefined as void;
  let preparing = false;
  const { manager, open } = await transport({
    subscription: {
      prepare: () => {
        preparing = true;
        return new Promise((resolve) => {
          finish = () => resolve(() => undefined);
        });
      },
    },
  });
  const opening = open();
  await until(() => preparing, "preparing");
  manager.publish("/a", 5n, change(5n));
  finish();
  const stream = await opening;
  await stream.sees("5");
  expect(stream.frames()[0]).toMatch(/^event: ready/);
  expect(stream.frames()).toHaveLength(2);
});

test("every way of leaving while opening releases what was taken", async () => {
  for (const step of ["lease", "prepare", "authorize"] as const) {
    let release = () => undefined as void;
    let reached = false;
    const gate = async (at: string) => {
      if (at !== step) return;
      reached = true;
      await new Promise<void>((resolve) => (release = resolve));
    };
    const left = { lease: 0, prepare: 0 };
    const { manager, port, outcomes } = await transport({
      leases: {
        acquire: async () => {
          await gate("lease");
          return () => void left.lease++;
        },
      },
      subscription: {
        prepare: async () => {
          await gate("prepare");
          return () => void left.prepare++;
        },
        authorize: async () => {
          await gate("authorize");
          return true;
        },
      },
    });
    const socket = await deafClient(port, "/a");
    await until(() => reached, step);
    socket.destroy();
    await until(() => manager.active === 0, "removed at once");
    release();
    await until(() => outcomes.length === 1, "outcome");
    expect(outcomes).toEqual(["abandoned"]);
    expect(left.lease).toBe(1);
    expect(left.prepare).toBe(step === "lease" ? 0 : 1);
  }
});

test("admission fails closed and holds nothing", async () => {
  let released = 0;
  const lease: StreamLeases = { acquire: async () => () => void released++ };
  const failing = await transport({
    leases: { acquire: () => Promise.reject(new Error("redis")) },
  });
  expect((await failing.open()).status).toBe(500);
  expect(failing.manager.active).toBe(0);

  const unprepared = await transport({
    leases: lease,
    subscription: { prepare: () => Promise.reject(new Error("db")) },
  });
  expect((await unprepared.open()).status).toBe(500);
  expect(unprepared.manager.active).toBe(0);
  expect(released).toBe(1);

  const deaf = await transport({ listening: () => false });
  expect((await deaf.open()).status).toBe(503);

  const full = await transport({ settings: { maxConnections: 1 } });
  const first = await full.open();
  expect((await full.open()).status).toBe(503);
  first.close();
  await until(() => full.manager.active === 0, "place released");
  expect((await full.open()).status).toBe(200);

  // One owner with many sessions cannot take the places of the others.
  const fair = await transport({ settings: { maxPerChannel: 2 } });
  const mine = await Promise.all([1, 2, 3, 4].map(() => fair.open("/a")));
  expect(mine.filter(({ status }) => status === 200)).toHaveLength(2);
  expect(fair.outcomes.filter((it) => it === "limit_reached")).toHaveLength(2);
  expect((await fair.open("/b")).status).toBe(200);
});

test("an authorization that never answers is an unavailable dependency", async () => {
  const response = Object.assign(new EventEmitter(), {
    destroyed: false,
  }) as unknown as ServerResponse;
  let released = 0;
  const manager = new SseConnectionManager(
    settings,
    { acquire: async () => () => void released++ },
    () => true,
    () => new Date(),
  );
  vi.useFakeTimers();
  try {
    const opening = manager.open(response, {
      session: "s",
      channel: "a",
      expiresAt: new Date(Date.now() + 60_000),
      authorize: () => new Promise(() => undefined),
      prepare: async () => () => void released++,
      greeting: () => ({ event: "ready", data: {} }),
    });
    const outcome = expect(opening).rejects.toBeInstanceOf(
      DependencyUnavailable,
    );
    await vi.advanceTimersByTimeAsync(5001);
    await outcome;
  } finally {
    vi.useRealTimers();
  }
  expect(manager.active).toBe(0);
  expect(released).toBe(2);
});

test("a change that arrives during the check of a heartbeat gets its own", async () => {
  const answers: ((allowed: boolean) => void)[] = [];
  let opening = true;
  const { manager, open, closed } = await transport({
    settings: { heartbeatMs: 100 },
    subscription: {
      authorize: () => {
        if (!opening) return new Promise((resolve) => answers.push(resolve));
        opening = false;
        return Promise.resolve(true);
      },
    },
  });
  const stream = await open();
  await until(() => answers.length === 1, "heartbeat check");
  // The session is revoked after the first query and before this change.
  manager.publish("/a", 1n, change(1n));
  answers[0]?.(true);
  await until(() => answers.length === 2, "second check");
  answers[1]?.(false);
  await stream.end();
  expect(stream.revisions()).toEqual([]);
  expect(closed).toEqual(["unauthorized"]);
});

test("shutdown ends open streams, refuses new ones and waits for openings", async () => {
  let finish = () => undefined as void;
  const { manager, open, closed, outcomes } = await transport({
    subscription: {
      prepare: () =>
        new Promise((resolve) => {
          finish = () => resolve(() => undefined);
          if (outcomes.length === 0) finish();
        }),
    },
  });
  const stream = await open();
  await stream.ready();
  const opening = open();
  await until(() => manager.active === 2, "second opening");
  let stopped = false;
  const stopping = Promise.all([manager.stop(), manager.stop()]).then(
    () => (stopped = true),
  );
  await stream.end();
  expect(stream.clean()).toBe(true);
  expect(stopped).toBe(false);
  finish();
  expect((await opening).status).toBe(503);
  await stopping;
  expect(closed).toEqual(["shutdown"]);
  expect((await open()).status).toBe(503);
  manager.publish("/a", 1n, change(1n));
  expect(manager.active).toBe(0);
});

test("T41 repeated cycles leave no timers, listeners or connections", async () => {
  const { manager, open, closed, responses } = await transport({
    settings: { heartbeatMs: 100 },
  });
  const timers = () =>
    process.getActiveResourcesInfo().filter((name) => name === "Timeout")
      .length;
  const before = timers();
  for (let cycle = 0; cycle < 10; cycle++) {
    const streams = await Promise.all(Array.from({ length: 10 }, () => open()));
    await Promise.all(streams.map((stream) => stream.ready()));
    manager.publish("/a", BigInt(cycle + 1), change(BigInt(cycle + 1)));
    await Promise.all(streams.map((stream) => stream.sees(String(cycle + 1))));
    for (const stream of streams) stream.close();
    await until(() => manager.active === 0, "cycle closed");
  }
  expect(closed).toHaveLength(100);
  expect(new Set(closed)).toEqual(new Set(["client_closed"]));
  // Allows for the keep-alive timers of Node itself.
  await until(() => timers() <= before + 1, "timers released");
  for (const res of responses) expect(res.listenerCount("drain")).toBe(0);
});

// ------------------------------------------------------------------ routing

const notification = (streamId: string, revision: string) => ({
  version: 1 as const,
  eventId: randomUUID(),
  streamId,
  revision,
  occurredAt: "2026-12-27T12:00:00.000Z",
});

test("T38/T39 only notifications of the worker are parsed", () => {
  const valid = notification(randomUUID(), "9007199254740993");
  expect(parseChange(JSON.stringify(valid))).toEqual(valid);
  for (const invalid of [
    "",
    "{",
    "null",
    "[]",
    JSON.stringify({ ...valid, version: 2 }),
    JSON.stringify({ ...valid, extra: 1 }),
    JSON.stringify({ ...valid, streamId: "x" }),
    JSON.stringify({ ...valid, occurredAt: "ontem\n\nevent: x" }),
    ...["0", "-1", "01", "1.5", "1e3", "9223372036854775808", 5].map(
      (revision) => JSON.stringify({ ...valid, revision }),
    ),
    JSON.stringify(valid) + " ".repeat(1024),
  ])
    expect(parseChange(invalid)).toBeNull();
});

function routing(
  find: (ownerIds: readonly string[]) => Promise<StreamState[]>,
) {
  const channels = new GlucoseChannels();
  const sent: string[] = [];
  const interrupted: string[] = [];
  const findStreams = vi.fn(find);
  const errors: unknown[] = [];
  const forward = new GlucoseChangeForwardService(
    channels,
    findStreams,
    {
      publish: (channel, revision) => void sent.push(`${channel}:${revision}`),
      interrupt: (channel) => void interrupted.push(channel),
    },
    (error) => errors.push(error),
  );
  return { channels, sent, interrupted, findStreams, forward, errors };
}

test("T47 a stream created around the subscription is always associated", async () => {
  const [stream, other] = [randomUUID(), randomUUID()];
  let created = false;
  const { channels, sent, findStreams, forward } = routing(async (ownerIds) =>
    created && ownerIds.includes("a") ? [{ id: stream, ownerId: "a" }] : [],
  );
  const access = { execute: async () => true };
  const subscribe = new GlucoseSubscribeService(
    access,
    channels,
    findStreams,
    () => new Date(0),
  );
  const grant = {
    subject: { userId: "a", sessionId: "s" },
    expiresAt: new Date(),
  };
  const undo: (() => void)[] = [];
  const join = () =>
    subscribe.execute(grant, async (subscription) => {
      expect(subscription).toMatchObject({ channel: "a", session: "s" });
      undo.push(await subscription.prepare());
      return "opened";
    });
  await join();
  // A stream of somebody else is asked about only once.
  await forward.execute(notification(other, "1"));
  await forward.execute(notification(other, "2"));
  expect(findStreams).toHaveBeenCalledTimes(2);
  created = true;
  await Promise.all([
    forward.execute(notification(stream, "2")),
    forward.execute(notification(stream, "1")),
    forward.execute(notification(other, "3")),
  ]);
  expect(sent.at(-1)).toMatch(/^a:/);
  expect(sent).toContain("a:2");
  // Known from now on, also for the next subscription of the same owner.
  const queries = findStreams.mock.calls.length;
  await join();
  await forward.execute(notification(stream, "3"));
  expect(findStreams).toHaveBeenCalledTimes(queries);
  expect(sent.at(-1)).toBe("a:3");
  undo[0]?.();
  undo[0]?.();
  expect(channels.ownerOf(stream)).toBe("a");
  undo[1]?.();
  expect(channels.ownerOf(stream)).toBeUndefined();
  expect(channels.unassociated()).toEqual([]);
});

test("owners who may have missed their first change start over", async () => {
  const { channels, sent, interrupted, forward, errors } = routing(() =>
    Promise.reject(new Error("db")),
  );
  channels.join("a");
  await forward.execute(notification(randomUUID(), "1"));
  expect(interrupted).toEqual(["a"]);
  expect(sent).toEqual([]);
  expect(errors).toHaveLength(1);
});

// ----------------------------------------------------------- reconciliation

function mirror(read: () => Promise<Snapshot>) {
  return new GlucoseMirror({
    read,
    listen: () => new Promise(() => undefined),
    renew: async () => false,
    wait: async () => undefined,
    random: () => 0.5,
  });
}

test("the client reads one snapshot at a time and never goes back", async () => {
  const answers: ((revision: bigint) => void)[] = [];
  let parallel = 0;
  const client = mirror(async () => {
    expect(++parallel).toBe(1);
    const revision = await new Promise<bigint>((done) => answers.push(done));
    parallel--;
    return { revision, data: revision };
  });
  const synced = client.sync();
  for (const revision of [2n, 5n, 3n]) client.changed(revision);
  expect(answers).toHaveLength(1);
  answers[0]?.(1n);
  await until(() => answers.length === 2, "second read");
  answers[1]?.(5n);
  await synced;
  expect(client.current?.revision).toBe(5n);
  expect(client.outdated).toBe(false);
  const again = client.sync();
  answers[2]?.(4n);
  await again;
  expect(client.current?.revision).toBe(5n);
  client.changed(5n);
  expect(answers).toHaveLength(3);
});

test("a client that cannot read is outdated, and a denied one stops", async () => {
  const failing = mirror(() => Promise.reject(new Error("offline")));
  await failing.sync();
  expect(failing.outdated).toBe(true);
  const waits: number[] = [];
  let listens = 0;
  const denied = new GlucoseMirror({
    read: () => Promise.reject(new AccessDenied()),
    listen: async () => {
      if (++listens > 7) throw new AccessDenied();
      throw new Error("network");
    },
    renew: async () => false,
    wait: async (ms) => void waits.push(ms),
    random: () => 1,
  });
  await denied.run();
  expect(denied.stopped).toBe(true);
  expect(waits).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]);
  expect(reconnectDelay(0, 0)).toBe(1000);
  expect(reconnectDelay(20, 0)).toBe(15_000);
});
