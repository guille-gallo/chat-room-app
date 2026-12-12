interface AuthScreenProps {
  error: string | null;
  onSignIn: () => void;
}

const requestAccessEmail = import.meta.env.VITE_REQUEST_ACCESS_EMAIL;

export function AuthScreen({ error, onSignIn }: AuthScreenProps) {
  return (
    <main className="shell center">
      <section className="card auth-card">
        <h1>Chat Room</h1>
        <p>Sign in to join the conversation.</p>
        <button type="button" className="primary-btn" onClick={onSignIn}>
          Continue with Google
        </button>
        {requestAccessEmail && (
          <a
            className="request-access"
            href={`mailto:${requestAccessEmail}?subject=${encodeURIComponent("Access request: Chat Room")}`}
          >
            Request access
          </a>
        )}
        {error && <p className="error-text">{error}</p>}
      </section>
    </main>
  );
}
