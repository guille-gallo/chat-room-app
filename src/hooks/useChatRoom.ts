import { useCallback, useEffect, useRef, useState } from "react";
import { getToken } from "../lib/auth";

const CHAT_URL = import.meta.env.VITE_CHAT_URL;
// A forgotten background tab would otherwise keep the free-plan compute awake.
const HIDDEN_DISCONNECT_MS = 5 * 60_000;
const CLOSE_FORBIDDEN = 4403; // keep in sync with functions/chat.ts
const MAX_RETRY_MS = 15_000;

export interface ChatMessage {
  id: string;
  userId: string | null; // null for system messages
  username: string;
  message: string;
  timestamp: string;
}

export interface PresenceUser {
  id: string; // one per connection, so two tabs count twice
  userId: string;
  username: string;
}

type ServerEvent =
  | { type: "joined" }
  | { type: "ping" }
  | { type: "error" }
  | { type: "presence"; users: PresenceUser[] }
  | ({ type: "message" } & ChatMessage);

interface UseChatRoomOptions {
  roomId: string;
  userId: string;
}

interface UseChatRoomReturn {
  messages: ChatMessage[];
  onlineUsers: PresenceUser[];
  isConnected: boolean;
  connectionStatus: string;
  sendError: string | null;
  sendMessage: (message: string) => Promise<void>;
}

function systemMessage(message: string): ChatMessage {
  return {
    id: crypto.randomUUID(),
    userId: null,
    username: "System",
    message,
    timestamp: new Date().toISOString(),
  };
}

export function useChatRoom({ roomId, userId }: UseChatRoomOptions): UseChatRoomReturn {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [onlineUsers, setOnlineUsers] = useState<PresenceUser[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState("Connecting...");
  const [sendError, setSendError] = useState<string | null>(null);
  const socketRef = useRef<WebSocket | null>(null);

  const sendMessage = useCallback(async (message: string) => {
    const socket = socketRef.current;
    if (socket?.readyState !== WebSocket.OPEN) {
      setSendError("Message could not be delivered. Try again.");
      return;
    }
    setSendError(null);
    socket.send(JSON.stringify({ type: "message", body: message }));
  }, []);

  useEffect(() => {
    let disposed = false;
    let paused = false;
    let connecting = false;
    let joinedOnce = false;
    let retries = 0;
    let retryTimer: number | undefined;
    let hiddenTimer: number | undefined;
    let known: Map<string, string> | null = null; // userId -> username

    setMessages([]);
    setOnlineUsers([]);
    setIsConnected(false);
    setConnectionStatus("Connecting...");
    setSendError(null);

    const append = (...added: ChatMessage[]) => setMessages((prev) => [...prev, ...added]);

    const scheduleRetry = () => {
      if (disposed || paused) return;
      setConnectionStatus("Reconnecting...");
      retryTimer = window.setTimeout(connect, Math.min(1000 * 2 ** retries++, MAX_RETRY_MS));
    };

    const handlePresence = (users: PresenceUser[]) => {
      setOnlineUsers(users);
      const current = new Map(users.map((user) => [user.userId, user.username]));
      if (known) {
        for (const [id, name] of current) {
          if (id !== userId && !known.has(id)) append(systemMessage(`${name} joined the room`));
        }
        for (const [id, name] of known) {
          if (id !== userId && !current.has(id)) append(systemMessage(`${name} left the room`));
        }
      }
      known = current;
    };

    async function connect() {
      if (disposed || paused || connecting) return;
      connecting = true;
      let token: string;
      try {
        token = await getToken();
      } catch {
        connecting = false;
        scheduleRetry();
        return;
      }
      connecting = false;
      if (disposed || paused) return;

      const url = new URL(CHAT_URL);
      url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
      url.searchParams.set("room", roomId);
      url.searchParams.set("token", token);
      const socket = new WebSocket(url);
      socketRef.current = socket;

      socket.onmessage = ({ data }) => {
        if (socketRef.current !== socket) return;
        const event = JSON.parse(data) as ServerEvent;
        switch (event.type) {
          case "joined":
            retries = 0;
            setIsConnected(true);
            setConnectionStatus(`Connected to #${roomId}`);
            setSendError(null);
            if (!joinedOnce) append(systemMessage(`You joined #${roomId}`));
            joinedOnce = true;
            break;
          case "ping":
            socket.send(JSON.stringify({ type: "pong" }));
            break;
          case "presence":
            handlePresence(event.users);
            break;
          case "message":
            append(event);
            break;
          case "error":
            setSendError("Message could not be delivered. Try again.");
            break;
        }
      };
      socket.onclose = ({ code }) => {
        if (socketRef.current !== socket) return;
        socketRef.current = null;
        setIsConnected(false);
        if (code === CLOSE_FORBIDDEN) {
          setConnectionStatus("This account doesn't have access to the chat");
          return;
        }
        scheduleRetry();
      };
    }

    const disconnect = () => {
      window.clearTimeout(retryTimer);
      const socket = socketRef.current;
      socketRef.current = null;
      socket?.close();
    };

    const handleVisibility = () => {
      window.clearTimeout(hiddenTimer);
      if (document.hidden) {
        hiddenTimer = window.setTimeout(() => {
          paused = true;
          disconnect();
          setIsConnected(false);
          setConnectionStatus("Paused while in background");
        }, HIDDEN_DISCONNECT_MS);
      } else if (paused) {
        paused = false;
        retries = 0;
        setConnectionStatus("Connecting...");
        void connect();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    void connect();

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearTimeout(hiddenTimer);
      disconnect();
    };
  }, [roomId, userId]);

  return { messages, onlineUsers, isConnected, connectionStatus, sendError, sendMessage };
}
