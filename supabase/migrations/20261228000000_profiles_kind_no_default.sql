-- StoryLib R9-02 (PLAN-ebooks-addition.md): drop the profiles.kind default.
-- Not to be applied before 2026-12-28 (R5-02 in production for 14 days, so
-- tabs still running a pre-R5 bundle have reloaded). Every insert in src/,
-- api/, scripts/ and test/ sends kind as of this branch; with the default gone
-- an insert that forgets it fails instead of quietly making an audiobook
-- library. Existing rows are untouched.
alter table public.profiles alter column kind drop default;
