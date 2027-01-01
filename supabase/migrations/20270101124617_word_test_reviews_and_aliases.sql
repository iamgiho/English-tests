create table public.english_word_reviews (
  user_id uuid not null,
  kind text not null default 'exam.results' check (kind = 'exam.results'),
  attempt_id text not null,
  wrong_index integer not null check (wrong_index >= 0),
  accepted boolean not null,
  primary key (user_id, attempt_id, wrong_index),
  foreign key (user_id, kind, attempt_id)
    references public.english_attempts(user_id, kind, id) on delete cascade
);

create table public.english_word_aliases (
  book text not null check (char_length(book) between 1 and 160),
  question text not null check (char_length(question) between 1 and 140),
  answer text not null check (char_length(answer) between 1 and 300),
  alias text not null check (char_length(alias) between 1 and 100),
  primary key (book, question, answer, alias)
);

alter table public.english_word_reviews enable row level security;
alter table public.english_word_aliases enable row level security;
revoke all on public.english_word_reviews, public.english_word_aliases from anon, public, authenticated;
grant select, insert, update on public.english_word_reviews to authenticated;
grant select, insert, delete on public.english_word_aliases to authenticated;

create policy own_word_reviews on public.english_word_reviews
  for select to authenticated using (user_id = (select auth.uid()));
create policy read_word_aliases on public.english_word_aliases
  for select to authenticated using (true);
create policy admin_review_words on public.english_word_reviews
  for all to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'english_role') = 'admin')
  with check ((select auth.jwt() -> 'app_metadata' ->> 'english_role') = 'admin');
create policy admin_manage_aliases on public.english_word_aliases
  for all to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'english_role') = 'admin')
  with check ((select auth.jwt() -> 'app_metadata' ->> 'english_role') = 'admin');
