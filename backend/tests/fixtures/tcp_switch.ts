import { connect, createServer, type Socket } from "node:net";

/** A TCP relay that a test can turn off to make a dependency unreachable. */
export async function tcpSwitch(host: string, port: number) {
  const sockets = new Set<Socket>();
  let on = true;
  let attempts = 0;
  let muted = new Set<Socket>();
  const server = createServer((client) => {
    attempts++;
    if (!on) {
      client.destroy();
      return;
    }
    const target = connect(port, host);
    for (const socket of [client, target]) {
      sockets.add(socket);
      socket.on("error", () => undefined);
      socket.on("close", () => {
        sockets.delete(socket);
        client.destroy();
        target.destroy();
      });
    }
    // By hand and not with pipe(), so that mute() can drop the bytes.
    client.on("data", (data) => {
      if (!muted.has(client)) target.write(data);
    });
    target.on("data", (data) => {
      if (!muted.has(client)) client.write(data);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port");
  const cut = () => {
    for (const socket of sockets) socket.destroy();
  };
  return {
    port: address.port,
    /** Connections attempted so far, refused ones included. */
    attempts: () => attempts,
    set(value: boolean) {
      on = value;
      if (!on) cut();
    },
    /** Loses the current connections without closing them, as a NAT does. */
    mute() {
      muted = new Set(sockets);
    },
    async close() {
      cut();
      await new Promise((done) => server.close(done));
    },
  };
}
