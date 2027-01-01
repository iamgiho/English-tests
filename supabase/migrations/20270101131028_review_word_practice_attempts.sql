alter table public.english_word_reviews
  drop constraint english_word_reviews_kind_check,
  drop constraint english_word_reviews_pkey,
  add constraint english_word_reviews_kind_check check (kind in ('exam.results', 'exam.wordPracticeResults')),
  add primary key (user_id, kind, attempt_id, wrong_index);
notify pgrst, 'reload schema';
