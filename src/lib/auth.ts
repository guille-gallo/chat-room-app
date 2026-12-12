import { createAuthClient } from "@neon/auth";
import { BetterAuthReactAdapter } from "@neon/auth/react/adapters";

export const authClient = createAuthClient(import.meta.env.VITE_NEON_AUTH_URL, {
  adapter: BetterAuthReactAdapter(),
});

/** Short-lived JWT the chat function verifies; the SDK renews it as it expires. */
export async function getToken(): Promise<string> {
  const { data, error } = await authClient.getSession();
  if (error || !data?.session) throw new Error(error?.message ?? "Not signed in");
  return data.session.token;
}
