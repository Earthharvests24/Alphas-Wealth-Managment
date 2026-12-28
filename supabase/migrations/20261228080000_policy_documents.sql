-- Private storage for insurance policy PDFs. Files live at <user id>/<policy id>.pdf.
-- Safe to run more than once.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('policy-documents', 'policy-documents', false, 15728640, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "own policy documents" on storage.objects;
create policy "own policy documents" on storage.objects for all to authenticated
  using (bucket_id = 'policy-documents' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'policy-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
