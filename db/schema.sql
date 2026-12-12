-- Short-lived fan-out state for the chat function. Rows are purged by functions/chat.ts.
create table if not exists chat_messages (
  id         uuid primary key default gen_random_uuid(),
  room       text not null,
  user_id    text not null,
  username   text not null,
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_created_at_idx on chat_messages (created_at);

-- One row per open WebSocket.
create table if not exists chat_presence (
  conn_id   uuid primary key,
  room      text not null,
  user_id   text not null,
  username  text not null,
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists chat_presence_last_seen_idx on chat_presence (last_seen);
