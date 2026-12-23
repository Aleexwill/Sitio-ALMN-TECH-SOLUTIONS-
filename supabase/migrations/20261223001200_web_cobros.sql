-- ALMN Projects · cobros por proyecto: pago único (fijo) o mensual, pagos registrados y recordatorios.

create type public.web_charge_type as enum ('fijo', 'mensual');

create table public.web_charges (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.web_projects (id) on delete cascade,
  created_by uuid references public.web_profiles (id) on delete set null,
  concept text not null check (char_length(concept) between 2 and 160),
  amount numeric(14,2) not null check (amount > 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  type public.web_charge_type not null,
  due_date date,                                   -- pago único
  billing_day smallint check (billing_day between 1 and 28), -- mensual: día del mes
  start_date date not null default current_date,   -- mensual: primer mes que se cobra
  end_date date,                                   -- mensual: último mes (opcional)
  active boolean not null default true,
  notes text not null default '' check (char_length(notes) <= 1000),
  last_reminded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((type = 'fijo' and due_date is not null and billing_day is null)
      or (type = 'mensual' and billing_day is not null and due_date is null)),
  check (end_date is null or end_date >= start_date)
);
create index web_charges_project_idx on public.web_charges (project_id);
create index web_charges_created_by_idx on public.web_charges (created_by);
create trigger web_charges_touch before update on public.web_charges
  for each row execute function public.web_touch_updated_at();

create table public.web_charge_payments (
  id uuid primary key default gen_random_uuid(),
  charge_id uuid not null references public.web_charges (id) on delete cascade,
  period date check (period = date_trunc('month', period)::date), -- mensual: mes pagado (día 1)
  amount numeric(14,2) not null check (amount > 0),
  paid_at date not null default current_date,
  method text not null default '' check (char_length(method) <= 60),
  note text not null default '' check (char_length(note) <= 500),
  recorded_by uuid references public.web_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (charge_id, period)
);
create index web_charge_payments_charge_idx on public.web_charge_payments (charge_id);
create index web_charge_payments_recorded_by_idx on public.web_charge_payments (recorded_by);

-- El período de un pago mensual es obligatorio; un pago único no lleva período.
create function public.web_check_payment_period()
returns trigger language plpgsql set search_path = ''
as $$
declare t public.web_charge_type;
begin
  select type into t from public.web_charges where id = new.charge_id;
  if t = 'mensual' and new.period is null then
    raise exception 'Indica el mes que se está pagando.' using errcode = '23514';
  elsif t = 'fijo' and new.period is not null then
    new.period := null;
  end if;
  return new;
end $$;
create trigger web_charge_payments_period before insert or update on public.web_charge_payments
  for each row execute function public.web_check_payment_period();

revoke all on public.web_charges, public.web_charge_payments from anon, authenticated;
grant select, insert, update, delete on public.web_charges, public.web_charge_payments to authenticated;
alter table public.web_charges enable row level security;
alter table public.web_charge_payments enable row level security;

create policy "cobro: admin gestiona" on public.web_charges
  for all to authenticated
  using ((select public.web_current_role()) = 'admin')
  with check ((select public.web_current_role()) = 'admin');
create policy "cobro: cliente ve los suyos" on public.web_charges
  for select to authenticated
  using (exists (select 1 from public.web_projects p where p.id = project_id and p.client_id = (select auth.uid())));

create policy "pago: admin gestiona" on public.web_charge_payments
  for all to authenticated
  using ((select public.web_current_role()) = 'admin')
  with check ((select public.web_current_role()) = 'admin' and recorded_by = (select auth.uid()));
create policy "pago: cliente ve los suyos" on public.web_charge_payments
  for select to authenticated
  using (exists (
    select 1 from public.web_charges c join public.web_projects p on p.id = c.project_id
    where c.id = charge_id and p.client_id = (select auth.uid())
  ));

-- Datos de pago (texto libre del admin) que se muestran al cliente y van en los recordatorios.
alter table public.web_settings drop constraint web_settings_value_ok;
alter table public.web_settings add constraint web_settings_value_ok check (
  case key
    when 'site_url' then value ~ '^https://[a-z0-9.-]+(:[0-9]+)?/?$'
    when 'notify_from' then value ~ '^([^<>]{1,80} <)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$'
    when 'payment_info' then char_length(value) <= 1000
    else true
  end
);

create function public.web_payment_info()
returns text language sql stable security definer set search_path = ''
as $$ select value from public.web_settings where key = 'payment_info' $$;
revoke execute on function public.web_payment_info() from public, anon;
grant execute on function public.web_payment_info() to authenticated;

-- Clave nueva permitida en la configuración (aplicada como migración web_cobros_clave_config).
alter table public.web_settings drop constraint web_settings_key_check;
alter table public.web_settings add constraint web_settings_key_check
  check (key = any (array['site_url', 'notify_from', 'payment_info']));
