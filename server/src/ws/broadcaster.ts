import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'node:http';

export type WsMessage =
  | { type: 'metric'; payload: unknown }
  | { type: 'log'; payload: unknown }
  | { type: 'event'; payload: unknown }
  | { type: 'anomaly'; payload: unknown }
  | { type: 'anomaly_updated'; payload: unknown };

export class Broadcaster {
  private wss: WebSocketServer;

  constructor(server: Server) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (socket) => {
      socket.on('error', () => {
        // Ignore per-client socket errors; broadcast loop below already
        // guards against a dead client affecting other clients.
      });
    });
  }

  broadcast(message: WsMessage): void {
    const data = JSON.stringify(message);
    for (const client of this.wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      try {
        client.send(data);
      } catch {
        // A single client's failed send should never affect others.
      }
    }
  }

  close(): void {
    this.wss.close();
  }
}
