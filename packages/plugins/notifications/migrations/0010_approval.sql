-- notifications 0010: a question a bot waits on (PLAN P42-01). Forward-only: never edit once applied.
--
-- When a bot files an approval, each person who may decide it and can read where it was asked gets one notification of the new kind `approval`: "Committer wants to run a command".
-- Its reference type is `approval` and `ref_id` is the approval's id; `thread_root_id` is the thread it was asked in, which opening it goes to. The row is marked read for
-- everyone when anyone decides. One row per person and approval: the event delivered twice writes nothing the second time.

ALTER TABLE app.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE app.notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('mention', 'reply', 'dm', 'message', 'reminder', 'meeting_actions', 'meeting_soon', 'meeting_invite', 'appointment_invite', 'appointment_soon', 'approval'));
ALTER TABLE app.notifications DROP CONSTRAINT notifications_ref_type_check;
ALTER TABLE app.notifications ADD CONSTRAINT notifications_ref_type_check CHECK (ref_type IN ('message', 'reminder', 'meeting', 'scheduled_meeting', 'meeting_invite', 'appointment_invite', 'appointment', 'approval'));
