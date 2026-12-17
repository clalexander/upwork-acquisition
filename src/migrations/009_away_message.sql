-- When an away message went out for this message. It stays open after that, because the client still waits for Chris.
alter table client_message add column away_at timestamptz;
