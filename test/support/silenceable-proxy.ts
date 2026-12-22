import { connect, createServer, type AddressInfo, type Socket } from 'node:net';

/**
 * A TCP proxy to Redis whose replies can be swallowed: the connection stays
 * open and every command goes unanswered, as in a network partition (a
 * refused connection fails fast on its own).
 */
export async function silenceableProxyTo(target: URL) {
  let silenced = false;
  const sockets = new Set<Socket>();
  const clients = new Set<Socket>();
  const server = createServer((client) => {
    clients.add(client);
    client.on('close', () => clients.delete(client));
    const upstream = connect(Number(target.port || 6379), target.hostname);
    sockets.add(client).add(upstream);
    client.pipe(upstream);
    upstream.on('data', (chunk: Buffer) => {
      if (!silenced) client.write(chunk);
    });
    const end = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on('error', end).on('close', end);
    upstream.on('error', end).on('close', end);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const url = new URL(target);
  url.hostname = '127.0.0.1';
  url.port = String(port);
  return {
    url: url.toString(),
    silence: () => {
      silenced = true;
    },
    openClients: () => clients.size,
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
