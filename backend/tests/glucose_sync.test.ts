import { describe, expect, it, vi } from "vitest";
import { SignedSyncCursor } from "../src/packages/glucose/adapters/signed_sync_cursor.js";
import type {
  GlucoseSyncSnapshot,
  GlucoseSyncWork,
  SyncCursor,
  SyncPosition,
  SyncScope,
} from "../src/packages/glucose/ports/glucose_sync.js";
import {
  GlucoseSynchronizeService,
  type SyncLimits,
} from "../src/packages/glucose/services/glucose_synchronize_service.js";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const OWNER_B = "22222222-2222-4222-8222-222222222222";
const OWNER_C = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-01-01T00:00:00.000Z");
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_REVISION = 9_223_372_036_854_775_807n;

const scope = (ownerId: string = OWNER_A, limit = 2): SyncScope => ({
  ownerId,
  limit,
});

describe("SignedSyncCursor", () => {
  const cursors = new SignedSyncCursor(Buffer.alloc(32, 1));
  const position: SyncPosition = {
    after: MAX_REVISION - 1n,
    ceiling: MAX_REVISION,
  };
  const later = (ms: number) => new Date(NOW.getTime() + ms);

  it("preserva bigint sem perda, com ou sem teto", () => {
    for (const value of [position, { after: 0n, ceiling: null }]) {
      const cursor = cursors.encode(value, scope(), NOW);
      expect(cursors.decode(cursor, scope(), NOW)).toEqual(value);
    }
  });

  it("expira exatamente ao completar o TTL de 24 horas", () => {
    const cursor = cursors.encode(position, scope(), NOW);

    expect(cursors.decode(cursor, scope(), later(TTL_MS - 1))).toEqual(
      position,
    );
    expect(cursors.decode(cursor, scope(), later(TTL_MS))).toBeNull();
  });

  it("rejeita outro titular ou outro limite", () => {
    const cursor = cursors.encode(position, scope(), NOW);

    expect(cursors.decode(cursor, scope(OWNER_B), NOW)).toBeNull();
    expect(cursors.decode(cursor, scope(OWNER_A, 3), NOW)).toBeNull();
  });

  it("rejeita cursor adulterado, malformado ou de outro segredo", () => {
    const cursor = cursors.encode(position, scope(), NOW);
    const tampered = (cursor.startsWith("A") ? "B" : "A") + cursor.slice(1);
    const other = new SignedSyncCursor(Buffer.alloc(32, 2));

    expect(cursors.decode(tampered, scope(), NOW)).toBeNull();
    expect(cursors.decode("invalido", scope(), NOW)).toBeNull();
    expect(other.decode(cursor, scope(), NOW)).toBeNull();
  });
});

function deferred() {
  let resolve: () => void = () => {};
  let reject: (reason: Error) => void = () => {};
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** Each snapshot stays open until its gate is settled by the test. */
function gatedSnapshot() {
  const gates: ReturnType<typeof deferred>[] = [];
  const work: GlucoseSyncWork = {
    showRevision: async () => 0n,
    synchronizeReadings: async () => [],
  };
  const snapshot: GlucoseSyncSnapshot = async (read) => {
    const gate = deferred();
    gates.push(gate);
    await gate.promise;
    return read(work);
  };
  return { gates, snapshot };
}

function fakeCursors(position: SyncPosition | null = null): SyncCursor {
  return { decode: () => position, encode: () => "cursor-sintetico" };
}

function service(
  snapshot: GlucoseSyncSnapshot,
  limits: SyncLimits,
  cursors: SyncCursor = fakeCursors(),
) {
  return new GlucoseSynchronizeService(snapshot, cursors, limits, () => NOW);
}

const synchronized = { status: "synchronized" };
const limitReached = { status: "limit_reached" };

describe("GlucoseSynchronizeService", () => {
  it("limita por titular sem bloquear outro e libera a vaga", async () => {
    const { gates, snapshot } = gatedSnapshot();
    const subject = service(snapshot, { total: 3, perOwner: 1 });

    const first = subject.execute(scope());
    await expect(subject.execute(scope())).resolves.toEqual(limitReached);
    const other = subject.execute(scope(OWNER_B));
    expect(gates).toHaveLength(2);

    gates.forEach((gate) => gate.resolve());
    await expect(first).resolves.toMatchObject(synchronized);
    await expect(other).resolves.toMatchObject(synchronized);

    const again = subject.execute(scope());
    gates[2]?.resolve();
    await expect(again).resolves.toMatchObject(synchronized);
  });

  it("limita o total entre titulares e libera só a vaga concluída", async () => {
    const { gates, snapshot } = gatedSnapshot();
    const subject = service(snapshot, { total: 2, perOwner: 2 });

    const first = subject.execute(scope(OWNER_A));
    const second = subject.execute(scope(OWNER_B));
    await expect(subject.execute(scope(OWNER_C))).resolves.toEqual(
      limitReached,
    );

    gates[0]?.resolve();
    await first;
    const third = subject.execute(scope(OWNER_C));
    await expect(subject.execute(scope(OWNER_A))).resolves.toEqual(
      limitReached,
    );
    expect(gates).toHaveLength(3);

    gates.forEach((gate) => gate.resolve());
    await expect(second).resolves.toMatchObject(synchronized);
    await expect(third).resolves.toMatchObject(synchronized);
  });

  it("propaga a falha e libera as vagas", async () => {
    const { gates, snapshot } = gatedSnapshot();
    const subject = service(snapshot, { total: 1, perOwner: 1 });

    const failed = subject.execute(scope());
    gates[0]?.reject(new Error("falha sintética"));
    await expect(failed).rejects.toThrow("falha sintética");

    const next = subject.execute(scope());
    gates[1]?.resolve();
    await expect(next).resolves.toMatchObject(synchronized);
  });

  it("não abre snapshot para cursor recusado", async () => {
    const { gates, snapshot } = gatedSnapshot();
    const subject = service(snapshot, { total: 1, perOwner: 1 });

    await expect(subject.execute(scope(), "recusado")).resolves.toEqual({
      status: "invalid_cursor",
    });
    expect(gates).toHaveLength(0);
  });

  it.each<[string, SyncPosition]>([
    ["posição", { after: 11n, ceiling: null }],
    ["teto", { after: 0n, ceiling: 11n }],
  ])(
    "invalida cursor com %s à frente da base e libera a vaga",
    async (_label, position) => {
      const synchronizeReadings = vi.fn<GlucoseSyncWork["synchronizeReadings"]>(
        async () => [],
      );
      const snapshot: GlucoseSyncSnapshot = (read) =>
        read({ showRevision: async () => 10n, synchronizeReadings });
      const subject = service(
        snapshot,
        { total: 1, perOwner: 1 },
        fakeCursors(position),
      );

      await expect(subject.execute(scope(), "adiante")).resolves.toEqual({
        status: "invalid_cursor",
      });
      expect(synchronizeReadings).not.toHaveBeenCalled();
      await expect(subject.execute(scope())).resolves.toMatchObject(
        synchronized,
      );
    },
  );
});
