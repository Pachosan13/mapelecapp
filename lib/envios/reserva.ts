// Reserva del envío de un informe (9-dic-2026). Ver la migración 20261210120000_report_send_claims.
//
// Antes de armar el PDF, la corrida reserva la visita en `report_send_claims`. La llave primaria
// es visit_id: si otra corrida ya la reservó, el insert choca (23505) y esta corrida la salta.
// Así dos corridas que se pisan no le mandan el mismo informe dos veces al cliente.
//
// Recibe la base como parámetro (solo usa from/insert/delete/eq/lt) para probarla sin base.
// El tipo es laxo a propósito: con el tipo exacto del cliente de Supabase, tsc no termina.

export const RESERVA_VENCE_MS = 15 * 60 * 1000;

export type BaseReserva = { from(tabla: string): any };

const TABLA = "report_send_claims";

/**
 * true = la visita es de esta corrida y se puede mandar. false = otra corrida la está mandando.
 * Si la tabla todavía no existe (deploy antes de la migración), se manda como antes.
 */
export async function reservarEnvio(db: BaseReserva, visitId: string, ahora: () => number = Date.now) {
  // Una reserva vieja es de una corrida que se cayó: se libera para no trabar la visita.
  const vence = new Date(ahora() - RESERVA_VENCE_MS).toISOString();
  await db.from(TABLA).delete().eq("visit_id", visitId).lt("claimed_at", vence);

  const { error } = await db.from(TABLA).insert({ visit_id: visitId });
  if (!error) return true;
  if (error.code === "23505") return false;
  if (error.code === "PGRST205" || error.code === "42P01") {
    console.error("[envio] falta la tabla report_send_claims; se envía sin reserva");
    return true;
  }
  throw new Error(`reserva: ${error.message}`);
}

export async function soltarEnvio(db: BaseReserva, visitId: string) {
  const { error } = await db.from(TABLA).delete().eq("visit_id", visitId);
  if (error && error.code !== "PGRST205" && error.code !== "42P01") {
    console.error("[envio] no se pudo soltar la reserva", visitId, error.message);
  }
}
