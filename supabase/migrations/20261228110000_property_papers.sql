-- Property papers share the private bucket with policy PDFs, at <user id>/property-<holding id>/<file>.
-- Scanned deeds are large, so allow up to 50 MB and photos. Safe to run more than once.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('policy-documents', 'policy-documents', false, 52428800, array['application/pdf','image/jpeg','image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
