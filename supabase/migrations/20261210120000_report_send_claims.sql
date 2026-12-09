-- Reserva de envíos del informe (9-dic-2026).
--
-- POR QUÉ EXISTE: el 9-dic dos corridas del envío automático se pisaron (una a mano y otra
-- 44 s después) y 7 edificios recibieron el mismo informe dos veces. Cada corrida revisaba
-- «¿ya salió?» antes de armar el PDF, pero el PDF tarda unos segundos y las dos pasaban la
-- revisión a la vez. Ahora cada corrida RESERVA la visita antes de armar el PDF: la llave
-- primaria hace que solo una pueda reservarla; la otra la salta.
--
-- La reserva se borra al terminar el envío. Si una corrida se cae a medio camino, la reserva
-- vieja (más de 15 min) se da por perdida y la siguiente corrida la toma.
--
-- Aditiva: no toca ninguna tabla existente.

create table if not exists public.report_send_claims (
  visit_id   uuid primary key references public.visits(id) on delete cascade,
  claimed_at timestamptz not null default now()
);

comment on table public.report_send_claims is
  'Visitas cuyo informe se está enviando ahora mismo. Evita que dos corridas del envío automático manden el mismo informe.';

-- Solo el servidor (service role) la usa. Sin políticas: ningún usuario la toca directo.
alter table public.report_send_claims enable row level security;
