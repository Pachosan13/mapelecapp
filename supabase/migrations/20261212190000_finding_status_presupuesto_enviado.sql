-- «Presupuesto enviado» en las recomendaciones (pedido de William, 10-dic-2026)
--
-- POR QUÉ: *"¿existe la posibilidad de alguna casilla para ir viendo las que ya he revisado y
-- enviado el presupuesto, y si el cliente me consulta tener base de que se le envió? Ya que le
-- estoy colocando los números de cotización"*. Hoy la tarjeta guarda revisada, el estado de la
-- cotización y una nota, pero NO cuándo se le mandó el presupuesto al cliente ni quién lo
-- marcó: `updated_at` se mueve con cada edición. Esta es la fecha que William necesita mostrar.
--
-- ADITIVA: dos columnas nulas. No toca ni una fila existente; las políticas RLS de la tabla
-- (lee ops_manager/director, escribe ops_manager) ya cubren las columnas nuevas.
--
-- ORDEN DE DEPLOY: este SQL va PRIMERO. La página pide `presupuesto_enviado_at` en su select.

alter table public.finding_status
  add column if not exists presupuesto_enviado_at timestamptz,
  add column if not exists presupuesto_enviado_by uuid references auth.users(id) on delete set null;

comment on column public.finding_status.presupuesto_enviado_at is
  'Cuándo el gerente marcó que le mandó el presupuesto al cliente. NULL = no enviado.';
