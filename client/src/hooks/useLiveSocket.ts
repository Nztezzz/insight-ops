import { useEffect, useRef } from 'react';
import type { Anomaly, EventMarker, LogLine, MetricPoint } from '../types';

export type WsMessage =
  | { type: 'metric'; payload: MetricPoint }
  | { type: 'log'; payload: LogLine }
  | { type: 'event'; payload: EventMarker }
  | { type: 'anomaly'; payload: Anomaly }
  | { type: 'anomaly_updated'; payload: Anomaly };

export interface LiveSocketCallbacks {
  onMetric?: (point: MetricPoint) => void;
  onLog?: (log: LogLine) => void;
  onEvent?: (event: EventMarker) => void;
  onAnomaly?: (anomaly: Anomaly) => void;
  onAnomalyUpdated?: (anomaly: Anomaly) => void;
  onConnectionChange?: (connected: boolean) => void;
}

/**
 * Connects to the server's /ws endpoint and dispatches incoming messages to
 * the provided callbacks. Automatically reconnects with backoff if the
 * connection drops (keeps the dashboard "near-real-time" per Requirement 5.1
 * even across transient network hiccups).
 */
export function useLiveSocket(callbacks: LiveSocketCallbacks): void {
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  useEffect(() => {
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closedByEffect = false;

    function connect(): void {
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${protocol}://${window.location.host}/ws`);

      socket.onopen = () => callbacksRef.current.onConnectionChange?.(true);
      socket.onclose = () => {
        callbacksRef.current.onConnectionChange?.(false);
        if (!closedByEffect) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
      socket.onerror = () => {
        socket?.close();
      };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data) as WsMessage;
          switch (message.type) {
            case 'metric':
              callbacksRef.current.onMetric?.(message.payload);
              break;
            case 'log':
              callbacksRef.current.onLog?.(message.payload);
              break;
            case 'event':
              callbacksRef.current.onEvent?.(message.payload);
              break;
            case 'anomaly':
              callbacksRef.current.onAnomaly?.(message.payload);
              break;
            case 'anomaly_updated':
              callbacksRef.current.onAnomalyUpdated?.(message.payload);
              break;
          }
        } catch {
          // Ignore malformed messages rather than crashing the UI.
        }
      };
    }

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, []);
}
