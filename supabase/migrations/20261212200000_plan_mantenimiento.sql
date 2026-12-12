-- Plan de mantenimiento por edificio (12-dic-2026). Pedido del señor Ulloa vía William:
-- «cuántos se han realizado, cuántos nos faltan, si se está cumpliendo con el porcentaje, y una
-- guía o secuencia». La app no sabía qué toca cada mes: las visitas se crean el mismo día en que
-- se hacen. El plan sale del Excel de control de William («Lista de mantenimiento 2026»): una fila
-- por edificio, con el técnico y la fecha de cada mes.
--
-- Una fila por edificio de la app. Sin fila = el edificio no está en el plan (no cuenta para el %).
--   activo     false = ya no se le da servicio (en rojo en el Excel). Se guarda para saber que se
--              sacó a propósito, no por olvido.
--   frecuencia mensual | bimensual | semestral.
--   meses      meses (1-12) en que toca. NULL = todos (mensual).
--   dia        día del mes en que suele hacerse (la «secuencia» de William: se repite cada mes).
--   tecnico    nombre como lo escribe William en el Excel (no es un usuario de la app).
--   origen     el nombre de la fila del Excel, con sus notas («CON RED», «CADA 23»…).
--
-- ADITIVA: solo CREATE. No toca ni una fila existente.

create table if not exists public.plan_mantenimiento (
  building_id uuid primary key references public.buildings(id) on delete cascade,
  activo      boolean not null default true,
  frecuencia  text not null default 'mensual'
              check (frecuencia in ('mensual', 'bimensual', 'semestral')),
  meses       smallint[] check (meses is null or meses <@ array[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]),
  dia         smallint check (dia between 1 and 31),
  tecnico     text,
  origen      text,
  updated_by  uuid references auth.users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.plan_mantenimiento is
  'Qué edificios tocan cada mes y en qué día. Base de «Avance del mes». Cargado del Excel de control de William (12-dic-2026).';

create or replace function public.touch_plan_mantenimiento()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_touch_plan_mantenimiento on public.plan_mantenimiento;
create trigger trg_touch_plan_mantenimiento
before update on public.plan_mantenimiento
for each row execute function public.touch_plan_mantenimiento();

alter table public.plan_mantenimiento enable row level security;

-- Leen los gerentes y el director. El técnico no lo necesita.
drop policy if exists "Ops read plan mantenimiento" on public.plan_mantenimiento;
create policy "Ops read plan mantenimiento"
on public.plan_mantenimiento for select
to authenticated
using (public.get_user_role() in ('ops_manager', 'director'));

-- Escribe solo ops_manager (para ajustar el plan desde la app más adelante).
drop policy if exists "Ops manager writes plan mantenimiento" on public.plan_mantenimiento;
create policy "Ops manager writes plan mantenimiento"
on public.plan_mantenimiento for insert
to authenticated
with check (public.get_user_role() = 'ops_manager');

drop policy if exists "Ops manager updates plan mantenimiento" on public.plan_mantenimiento;
create policy "Ops manager updates plan mantenimiento"
on public.plan_mantenimiento for update
to authenticated
using (public.get_user_role() = 'ops_manager')
with check (public.get_user_role() = 'ops_manager');
