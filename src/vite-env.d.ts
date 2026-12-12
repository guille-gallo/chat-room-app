/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_NEON_AUTH_URL: string;
  readonly VITE_CHAT_URL: string;
  readonly VITE_REQUEST_ACCESS_EMAIL?: string;
}
