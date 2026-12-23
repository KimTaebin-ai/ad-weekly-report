-- 로컬 데모 데이터: workspace 1개.
-- supabase db reset 때 마이그레이션 뒤에 들어간다. 로컬 전용이며 클라우드에는 넣지 않는다.
-- 데모 계정(admin@demo.local, member@demo.local)은 비밀번호를 코드에 두지 않기 위해 여기서 만들지 않는다.
-- db reset 뒤 `npm run demo:users`로 만든다 (DEMO_ADMIN_PASSWORD, DEMO_MEMBER_PASSWORD를 .env.local에서 읽음).

insert into public.workspaces (id, name) values
  ('5eed0000-0000-0000-0000-000000000001', '데모 광고주');
