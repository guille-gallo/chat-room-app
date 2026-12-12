# Chat Room App

Real-time chat rooms with Google sign-in, online presence, and ephemeral messages — built with React, Neon, and Vite.

## Tech Stack

- **React 19** + **TypeScript** — presentational components, custom hooks
- **Neon Auth** — Google OAuth, short-lived JWTs
- **Neon Functions** — WebSocket server (`functions/chat.ts`)
- **Neon Postgres** — presence and message fan-out between function instances; messages older than 5 minutes are purged while anyone is connected
- **Vite** — dev server and build
- **Vercel** — hosts the static frontend

## Getting Started

```bash
pnpm install
neon link                # writes Neon env vars to .env.local
pnpm db:migrate
pnpm deploy:neon         # deploys Neon Auth and the chat function
```

Set `ALLOWED_EMAILS` (comma-separated) in `.env.local` before deploying: only those accounts can chat. Add the two `VITE_*` URLs described in `.env.example` to `.env.local`, then run `pnpm dev`.

## Project Structure

```
neon.ts           # Neon services (auth, chat function)
db/               # Schema and migration script
functions/chat.ts # WebSocket server
src/
├── components/   # Presentational components
├── hooks/        # useAuth, useChatRoom, useMessageInput
├── lib/          # Neon Auth client, utilities
├── App.tsx       # Root composition
└── main.tsx      # Entry point
```

## Deployment

Pushes to `main` deploy the frontend to [Vercel](https://vercel.com). Set `VITE_NEON_AUTH_URL` and `VITE_CHAT_URL` there. Deploy backend changes with `pnpm deploy:neon`. Every frontend origin must be a Neon Auth trusted domain: `neon neon-auth domain add <origin>`.

## License

MIT
