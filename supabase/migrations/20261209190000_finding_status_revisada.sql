-- «Ya la revisé» en las recomendaciones (pedido de William e Ing. Cárdenas, 9-dic-2026)
--
-- POR QUÉ: /ops/recomendaciones muestra el ciclo de cada recomendación del técnico:
-- revisada por William → el informe le llegó al cliente → cotizada → aprobada. «Revisada»
-- y «cotizada» son estados distintos (William los lleva separados en su propia hoja), así
-- que no cabe en `estado`. Va en `finding_status`, la misma tabla donde ya vive la cotización
-- de cada observación, con la misma identidad (visit_id, item_id).
--
-- ADITIVA: dos columnas nulas. No toca ni una fila existente; las políticas RLS de la tabla
-- (lee ops_manager/director, escribe ops_manager) ya cubren las columnas nuevas.
--
-- ORDEN DE DEPLOY: este SQL va PRIMERO. La página nueva pide `revisada_at` en su select.

alter table public.finding_status
  add column if not exists revisada_at timestamptz,
  add column if not exists revisada_by uuid references auth.users(id) on delete set null;

comment on column public.finding_status.revisada_at is
  'Cuándo el gerente marcó la recomendación como revisada. NULL = no revisada.';
