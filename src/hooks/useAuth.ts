import { useCallback, useState } from "react";
import { authClient } from "../lib/auth";

export function useAuth() {
  const { data, isPending, error, refetch } = authClient.useSession();
  const [actionError, setActionError] = useState<string | null>(null);

  const signInWithGoogle = useCallback(async () => {
    setActionError(null);
    try {
      const { error } = await authClient.signIn.social({
        provider: "google",
        callbackURL: window.location.origin,
      });
      if (error) throw new Error(error.message);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Sign-in failed. Try again.");
    }
  }, []);

  const signOut = useCallback(async () => {
    setActionError(null);
    try {
      const { error } = await authClient.signOut();
      if (error) throw new Error(error.message);
      await refetch();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Sign-out failed. Try again.");
    }
  }, [refetch]);

  return {
    user: data?.user ?? null,
    isLoading: isPending,
    authError: actionError ?? error?.message ?? null,
    signInWithGoogle,
    signOut,
  };
}
