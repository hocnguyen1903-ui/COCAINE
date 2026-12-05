-- Phase 1: Khởi tạo 4 bảng cốt lõi thay thế User_Registry, Drawing_Log, Task_Log và chuẩn bị bcons_signers

-- 1. Quản lý tài khoản (thay User_Registry)
create table if not exists public.users (
  email text primary key,
  name text not null,
  pass_hash text not null,
  status text not null default 'PENDING' check (status in ('ACTIVE', 'PENDING', 'REJECTED', 'LOCKED')),
  role text not null default 'USER' check (role in ('ADMIN', 'USER')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Nhật ký bản vẽ (thay Drawing_Log)
create table if not exists public.drawings (
  file_id text primary key,
  project_code text not null,
  file_name text not null,
  date_label text not null default '',
  sort_value integer not null default 0,
  type text not null default '',
  branch text not null default '',
  dept text not null default '',
  url text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists idx_drawings_project on public.drawings (project_code, sort_value);

-- 3. Công việc gắn bản vẽ (thay Task_Log)
create table if not exists public.tasks (
  task_id text primary key,
  project_code text not null,
  file_id text not null references public.drawings(file_id) on delete cascade,
  description text not null,
  team text not null default 'XD',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_tasks_file on public.tasks (file_id, sort_order);
create index if not exists idx_tasks_project on public.tasks (project_code, sort_order);

-- 4. Bảng mốc người đại diện & GUQ Bên A theo thời gian (chuẩn bị cho Phase 4)
create table if not exists public.bcons_signers (
  id bigserial primary key,
  company_code text not null default 'BCONS',
  effective_from date not null,
  signer_name text not null,
  role_title text not null,
  auth_doc text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_bcons_signers_lookup on public.bcons_signers (company_code, effective_from desc);

-- Bật RLS & khóa hoàn toàn anon/authenticated, cấp quyền đầy đủ cho service_role
alter table public.users enable row level security;
alter table public.drawings enable row level security;
alter table public.tasks enable row level security;
alter table public.bcons_signers enable row level security;

revoke all on table public.users, public.drawings, public.tasks, public.bcons_signers from anon, authenticated;
grant usage on schema public to service_role;
grant all on table public.users, public.drawings, public.tasks, public.bcons_signers to service_role;
grant usage, select on sequence public.bcons_signers_id_seq to service_role;

notify pgrst, 'reload schema';
