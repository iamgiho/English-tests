create policy english_attempts_admin_read on public.english_attempts
for select to authenticated
using ((select auth.jwt() -> 'app_metadata' ->> 'english_role') = 'admin');
