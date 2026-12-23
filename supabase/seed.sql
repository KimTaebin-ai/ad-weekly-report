-- 로컬 데모 데이터: workspace 1개, admin 1명, member 1명.
-- supabase db reset 때 마이그레이션 뒤에 들어간다. 로컬 전용이며 클라우드에는 넣지 않는다.
-- 데모 비밀번호는 이 파일에만 둔다 (README, 채팅에 쓰지 않음).

insert into public.workspaces (id, name) values
  ('5eed0000-0000-0000-0000-000000000001', '데모 광고주');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
) values
  ('00000000-0000-0000-0000-000000000000', '5eed0000-0000-0000-0000-0000000000a1', 'authenticated', 'authenticated',
   'admin@demo.local', extensions.crypt('BhrEp59bQI4nNl4x', extensions.gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '5eed0000-0000-0000-0000-0000000000b1', 'authenticated', 'authenticated',
   'member@demo.local', extensions.crypt('BhrEp59bQI4nNl4x', extensions.gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at) values
  (gen_random_uuid(), '5eed0000-0000-0000-0000-0000000000a1', '5eed0000-0000-0000-0000-0000000000a1', 'email',
   '{"sub":"5eed0000-0000-0000-0000-0000000000a1","email":"admin@demo.local","email_verified":true}', now(), now(), now()),
  (gen_random_uuid(), '5eed0000-0000-0000-0000-0000000000b1', '5eed0000-0000-0000-0000-0000000000b1', 'email',
   '{"sub":"5eed0000-0000-0000-0000-0000000000b1","email":"member@demo.local","email_verified":true}', now(), now(), now());

insert into public.members (workspace_id, user_id, role) values
  ('5eed0000-0000-0000-0000-000000000001', '5eed0000-0000-0000-0000-0000000000a1', 'admin'),
  ('5eed0000-0000-0000-0000-000000000001', '5eed0000-0000-0000-0000-0000000000b1', 'member');
