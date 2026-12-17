-- Mantenimientos hechos en papel (17-dic-2026). Pedido de William (WA 15-dic): los técnicos a
-- veces hacen el mantenimiento en la hoja de papel, sin la tablet, y avisan al final del día. El
-- «Avance del mes» solo contaba visitas completadas en la app, así que esos edificios salían como
-- pendientes. El gerente los marca aquí con la fecha en que se hicieron.
--
-- NO se crea una visita: una visita completada sin respuestas dispararía el envío automático de
-- las 6 p. m. y le llegaría al cliente un informe vacío. Esto solo cuenta en el Avance.
--
-- ADITIVA: solo CREATE. No toca ni una fila existente.

create table if not exists public.mantenimiento_en_papel (
  id          uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings(id) on delete cascade,
  fecha       date not null,
  created_by  uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (building_id, fecha)
);

comment on table public.mantenimiento_en_papel is
  'Mantenimientos hechos en hoja de papel, sin pasar por la app. Cuentan como hechos en «Avance del mes» (17-dic-2026).';

create index if not exists mantenimiento_en_papel_fecha_idx on public.mantenimiento_en_papel (fecha);

alter table public.mantenimiento_en_papel enable row level security;

drop policy if exists "Ops read mantenimiento en papel" on public.mantenimiento_en_papel;
create policy "Ops read mantenimiento en papel"
on public.mantenimiento_en_papel for select
to authenticated
using (public.get_user_role() in ('ops_manager', 'director'));

drop policy if exists "Ops manager inserts mantenimiento en papel" on public.mantenimiento_en_papel;
create policy "Ops manager inserts mantenimiento en papel"
on public.mantenimiento_en_papel for insert
to authenticated
with check (public.get_user_role() = 'ops_manager');

drop policy if exists "Ops manager deletes mantenimiento en papel" on public.mantenimiento_en_papel;
create policy "Ops manager deletes mantenimiento en papel"
on public.mantenimiento_en_papel for delete
to authenticated
using (public.get_user_role() = 'ops_manager');
