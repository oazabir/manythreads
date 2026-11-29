-- kernel 0019: finding a queue's old finished jobs without reading the whole table, for the cleanup of finished timer jobs (PLAN P39-03).
-- Forward-only: never edit once applied. Not CONCURRENTLY: a migration runs in a transaction, and the build takes a few seconds on a
-- table of a million rows, while the server is starting and nothing is using it.
CREATE INDEX jobs_finished ON app.jobs (queue, finished_at) WHERE state = 'done';
