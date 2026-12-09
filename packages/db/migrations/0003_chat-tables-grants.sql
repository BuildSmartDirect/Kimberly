-- Least-privilege grants for the Phase 2 chat tables. messages gets no
-- update/delete grant: nothing in the app ever mutates a stored message.
grant select, insert, update on conversations to kimberly_app;
grant select, insert on messages to kimberly_app;
revoke update, delete on messages from kimberly_app;
grant select, insert, update on owner_profile to kimberly_app;
