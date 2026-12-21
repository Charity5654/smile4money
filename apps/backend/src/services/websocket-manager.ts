import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'http';
import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';

export interface MatchUpdate {
  id: string;
  status?: string;
  [key: string]: unknown;
}

interface ClientState {
  socket: WebSocket;
  matchIds: Set<string>;
  isAlive: boolean;
}

const MATCHES_WS_PATH = '/ws/matches';

class WebSocketManager {
  private wss: WebSocketServer | null = null;
  private clients = new Map<WebSocket, ClientState>();
  private heartbeatInterval: NodeJS.Timeout | null = null;

  /**
   * Attach the WebSocket server to an existing HTTP server, handling
   * upgrade requests on the /ws/matches path.
   */
  public attach(server: Server): void {
    if (this.wss) {
      return;
    }

    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      const pathname = this.getPathname(request.url);

      if (pathname !== MATCHES_WS_PATH) {
        socket.destroy();
        return;
      }

      this.wss!.handleUpgrade(request, socket, head, (ws) => {
        this.wss!.emit('connection', ws, request);
      });
    });

    this.wss.on('connection', (ws: WebSocket) => {
      this.handleConnection(ws);
    });

    this.startHeartbeat();
  }

  private getPathname(url: string | undefined): string {
    if (!url) {
      return '';
    }
    try {
      return new URL(url, 'http://localhost').pathname;
    } catch {
      return url.split('?')[0];
    }
  }

  private handleConnection(ws: WebSocket): void {
    const state: ClientState = {
      socket: ws,
      matchIds: new Set<string>(),
      isAlive: true,
    };
    this.clients.set(ws, state);

    ws.on('message', (data) => {
      this.handleMessage(ws, data);
    });

    ws.on('pong', () => {
      const client = this.clients.get(ws);
      if (client) {
        client.isAlive = true;
      }
    });

    ws.on('close', () => {
      this.clients.delete(ws);
    });

    ws.on('error', () => {
      this.clients.delete(ws);
      try {
        ws.terminate();
      } catch {
        // ignore
      }
    });

    this.send(ws, { type: 'connected' });
  }

  private handleMessage(ws: WebSocket, data: WebSocket.RawData): void {
    const client = this.clients.get(ws);
    if (!client) {
      return;
    }

    let message: unknown;
    try {
      message = JSON.parse(data.toString());
    } catch {
      this.send(ws, { type: 'error', message: 'Invalid JSON payload' });
      return;
    }

    if (!message || typeof message !== 'object') {
      this.send(ws, { type: 'error', message: 'Invalid message format' });
      return;
    }

    const { action, matchId } = message as { action?: unknown; matchId?: unknown };

    if (action === 'subscribe') {
      if (typeof matchId !== 'string' || matchId.length === 0) {
        this.send(ws, { type: 'error', message: 'matchId is required for subscribe' });
        return;
      }
      client.matchIds.add(matchId);
      this.send(ws, { type: 'subscribed', matchId });
      return;
    }

    if (action === 'unsubscribe') {
      if (typeof matchId !== 'string' || matchId.length === 0) {
        this.send(ws, { type: 'error', message: 'matchId is required for unsubscribe' });
        return;
      }
      client.matchIds.delete(matchId);
      this.send(ws, { type: 'unsubscribed', matchId });
      return;
    }

    if (action === 'ping') {
      this.send(ws, { type: 'pong' });
      return;
    }

    this.send(ws, { type: 'error', message: 'Unknown action' });
  }

  /**
   * Broadcast a match state update to all clients subscribed to that match.
   */
  public broadcastMatchUpdate(match: MatchUpdate): void {
    if (!match || typeof match.id !== 'string') {
      return;
    }

    const payload = JSON.stringify({
      type: 'match_update',
      matchId: match.id,
      match,
    });

    for (const [ws, client] of this.clients) {
      if (client.matchIds.has(match.id) && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(payload);
        } catch {
          this.clients.delete(ws);
        }
      }
    }
  }

  private send(ws: WebSocket, payload: Record<string, unknown>): void {
    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore send failures
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeatInterval) {
      return;
    }

    this.heartbeatInterval = setInterval(() => {
      for (const [ws, client] of this.clients) {
        if (!client.isAlive) {
          this.clients.delete(ws);
          try {
            ws.terminate();
          } catch {
            // ignore
          }
          continue;
        }
        client.isAlive = false;
        try {
          ws.ping();
        } catch {
          // ignore
        }
      }
    }, 30000);

    if (typeof this.heartbeatInterval.unref === 'function') {
      this.heartbeatInterval.unref();
    }
  }

  /**
   * Close all connections and detach the WebSocket server.
   */
  public close(): Promise<void> {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }

    const wss = this.wss;
    this.wss = null;

    for (const [ws] of this.clients) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    this.clients.clear();

    if (!wss) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      wss.close(() => resolve());
    });
  }
}

export const websocketManager = new WebSocketManager();
export default websocketManager;