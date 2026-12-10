-- Least-privilege grants for the Phase 3 memory/knowledge-base tables.
-- document_chunks gets no update grant: chunks are never edited in place,
-- only replaced wholesale by re-uploading the document (delete + re-insert).
grant select, insert, update, delete on memories to kimberly_app;
grant select, insert, update, delete on documents to kimberly_app;
grant select, insert, delete on document_chunks to kimberly_app;
revoke update on document_chunks from kimberly_app;
