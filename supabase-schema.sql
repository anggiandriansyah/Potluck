-- Skema database POTLOKI untuk Supabase (jalankan di SQL Editor)

create table if not exists public.potloki_categories (
  id text primary key,
  name text not null,
  quota integer not null check (quota >= 0),
  color text not null,
  sort_order integer not null default 0
);

create table if not exists public.potloki_assignments (
  id uuid default gen_random_uuid() primary key,
  turn_number integer not null,
  device_id text not null unique,
  name text not null check (char_length(trim(name)) between 1 and 40),
  category_id text not null references public.potloki_categories(id),
  category_name text not null,
  category_color text not null,
  spun_at text not null,
  gift_collected boolean not null default false,
  food_arrived boolean not null default false,
  gift_recipient text,
  created_at timestamptz not null default now()
);

alter table public.potloki_assignments
  add column if not exists gift_collected boolean not null default false,
  add column if not exists food_arrived boolean not null default false,
  add column if not exists gift_recipient text;

create index if not exists idx_potloki_assignments_category_id
  on public.potloki_assignments (category_id);

-- Seed 5 kategori default untuk 19 orang (3 + 8 + 3 + 3 + 2 = 19)
insert into public.potloki_categories (id, name, quota, color, sort_order) values
  ('karbo', 'Karbohidrat', 3, '#0f766e', 1),
  ('lauk', 'Lauk Utama', 8, '#c2410c', 2),
  ('camilan', 'Camilan', 3, '#b45309', 3),
  ('dessert', 'Dessert & Buah', 3, '#9f1239', 4),
  ('minuman', 'Minuman', 2, '#64748b', 5)
on conflict (id) do update set
  name = excluded.name,
  quota = excluded.quota,
  color = excluded.color,
  sort_order = excluded.sort_order;

-- Aktifkan RLS pada semua tabel di schema public
alter table public.potloki_categories enable row level security;
alter table public.potloki_assignments enable row level security;

-- Akses Data API untuk anon dan authenticated
grant select, insert, update, delete on public.potloki_categories to anon, authenticated;
grant select, insert, delete on public.potloki_assignments to anon, authenticated;
grant update (gift_collected, food_arrived, gift_recipient) on public.potloki_assignments to anon, authenticated;

-- Policy baca kategori
drop policy if exists "potloki_categories_select" on public.potloki_categories;
create policy "potloki_categories_select"
  on public.potloki_categories
  for select
  to anon, authenticated
  using (true);

-- Policy kelola kategori (untuk halaman admin)
drop policy if exists "potloki_categories_insert" on public.potloki_categories;
create policy "potloki_categories_insert"
  on public.potloki_categories
  for insert
  to anon, authenticated
  with check (char_length(trim(name)) between 1 and 40 and quota >= 0);

drop policy if exists "potloki_categories_update" on public.potloki_categories;
create policy "potloki_categories_update"
  on public.potloki_categories
  for update
  to anon, authenticated
  using (true)
  with check (char_length(trim(name)) between 1 and 40 and quota >= 0);

drop policy if exists "potloki_categories_delete" on public.potloki_categories;
create policy "potloki_categories_delete"
  on public.potloki_categories
  for delete
  to anon, authenticated
  using (true);

-- Policy baca hasil spin
drop policy if exists "potloki_assignments_select" on public.potloki_assignments;
create policy "potloki_assignments_select"
  on public.potloki_assignments
  for select
  to anon, authenticated
  using (true);

-- Policy insert 1x per device (constraint UNIQUE(device_id) mencegah duplikat)
drop policy if exists "potloki_assignments_insert" on public.potloki_assignments;
create policy "potloki_assignments_insert"
  on public.potloki_assignments
  for insert
  to anon, authenticated
  with check (
    char_length(trim(device_id)) >= 6
    and char_length(trim(name)) between 1 and 40
  );

-- Policy update checklist hari-H & pasangan tukar kado (untuk halaman admin)
drop policy if exists "potloki_assignments_update" on public.potloki_assignments;
create policy "potloki_assignments_update"
  on public.potloki_assignments
  for update
  to anon, authenticated
  using (true)
  with check (true);

-- Policy hapus hasil spin (untuk halaman admin)
drop policy if exists "potloki_assignments_delete" on public.potloki_assignments;
create policy "potloki_assignments_delete"
  on public.potloki_assignments
  for delete
  to anon, authenticated
  using (true);

-- Trigger validasi kuota & nomor urut (SECURITY INVOKER)
create or replace function public.potloki_check_quota()
returns trigger
language plpgsql
security invoker
as $$
declare
  v_quota integer;
  v_used integer;
  v_cat_name text;
  v_cat_color text;
begin
  select quota, name, color
    into v_quota, v_cat_name, v_cat_color
  from public.potloki_categories
  where id = new.category_id;

  if not found then
    raise exception 'Kategori tidak ditemukan';
  end if;

  select count(*) into v_used
  from public.potloki_assignments
  where category_id = new.category_id;

  if v_used >= v_quota then
    raise exception 'Kuota kategori % sudah habis', v_cat_name;
  end if;

  select coalesce(max(turn_number), 0) + 1 into new.turn_number
  from public.potloki_assignments;

  new.category_name := v_cat_name;
  new.category_color := v_cat_color;
  return new;
end;
$$;

drop trigger if exists trg_potloki_check_quota on public.potloki_assignments;
create trigger trg_potloki_check_quota
  before insert on public.potloki_assignments
  for each row execute function public.potloki_check_quota();

-- RPC atomik untuk spin serentak (mencegah race condition & over-quota saat banyak user spin bersamaan)
create or replace function public.potloki_claim_spin(
  p_device_id text,
  p_name text,
  p_spun_at text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_clean_device text := trim(coalesce(p_device_id, ''));
  v_clean_name text := trim(coalesce(p_name, ''));
  v_existing record;
  v_cat record;
  v_inserted record;
  v_total_rem integer;
  v_pick integer;
  v_running integer := 0;
begin
  if char_length(v_clean_device) < 6 then
    return jsonb_build_object('status', 'error', 'message', 'Device ID tidak valid.');
  end if;
  if char_length(v_clean_name) < 1 or char_length(v_clean_name) > 40 then
    return jsonb_build_object('status', 'error', 'message', 'Nama harus 1 sampai 40 karakter.');
  end if;

  perform pg_advisory_xact_lock(704101);

  select id, turn_number, device_id, name, category_id, category_name, category_color, spun_at
    into v_existing
  from public.potloki_assignments
  where device_id = v_clean_device
  limit 1;

  if found then
    return jsonb_build_object(
      'status', 'already_spun',
      'record', jsonb_build_object(
        'turnNumber', v_existing.turn_number,
        'deviceId', v_existing.device_id,
        'name', v_existing.name,
        'categoryId', v_existing.category_id,
        'categoryName', v_existing.category_name,
        'categoryColor', v_existing.category_color,
        'spunAt', v_existing.spun_at
      )
    );
  end if;

  select coalesce(sum(greatest(0, c.quota - coalesce(u.cnt, 0))), 0)
    into v_total_rem
  from public.potloki_categories c
  left join (
    select category_id, count(*)::integer as cnt
    from public.potloki_assignments
    group by category_id
  ) u on u.category_id = c.id;

  if v_total_rem <= 0 then
    return jsonb_build_object('status', 'full', 'message', 'Semua slot kategori sudah terisi penuh.');
  end if;

  v_pick := floor(random() * v_total_rem)::integer;

  for v_cat in
    select c.id, c.name, c.color, greatest(0, c.quota - coalesce(u.cnt, 0)) as rem
    from public.potloki_categories c
    left join (
      select category_id, count(*)::integer as cnt
      from public.potloki_assignments
      group by category_id
    ) u on u.category_id = c.id
    where greatest(0, c.quota - coalesce(u.cnt, 0)) > 0
    order by c.sort_order asc
  loop
    v_running := v_running + v_cat.rem;
    if v_pick < v_running then
      exit;
    end if;
  end loop;

  insert into public.potloki_assignments (
    turn_number, device_id, name, category_id, category_name, category_color, spun_at
  ) values (
    0, v_clean_device, v_clean_name, v_cat.id, v_cat.name, v_cat.color, coalesce(nullif(trim(p_spun_at), ''), to_char(now(), 'HH24:MI:SS'))
  )
  returning turn_number, device_id, name, category_id, category_name, category_color, spun_at
  into v_inserted;

  return jsonb_build_object(
    'status', 'ok',
    'record', jsonb_build_object(
      'turnNumber', v_inserted.turn_number,
      'deviceId', v_inserted.device_id,
      'name', v_inserted.name,
      'categoryId', v_inserted.category_id,
      'categoryName', v_inserted.category_name,
      'categoryColor', v_inserted.category_color,
      'spunAt', v_inserted.spun_at
    )
  );
end;
$$;

grant execute on function public.potloki_claim_spin(text, text, text) to anon, authenticated;
