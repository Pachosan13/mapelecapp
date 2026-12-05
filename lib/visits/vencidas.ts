import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/db/fetchAllRows";
import { elegirParaDescarteAuto, elegirVencidasSinDatos } from "@/lib/visits/cancelar";

// Las visitas vencidas (antes de hoy) que siguen abiertas y no tienen ni una respuesta ni
// una foto. Se lee con el cliente de administración, igual que `cancelVisit`, para que el
// conteo que ve el gerente y lo que se cancela salgan de la misma lectura.

const LOTE = 100; // ids por consulta `in(...)`, para no pasarse del largo de la URL

type Abierta = { id: string; status: string | null; scheduled_for: string | null };
type Elegir = (
  visitas: Abierta[],
  respuestas: Map<string, number>,
  fotos: Map<string, number>,
  hoy: string
) => string[];

const mensaje = (e: unknown) =>
  e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);

const contarPorVisita =(filas: Array<{ visit_id: string | null }>) => {
  const m = new Map<string, number>();
  for (const f of filas) if (f.visit_id) m.set(f.visit_id, (m.get(f.visit_id) ?? 0) + 1);
  return m;
};

/** Abiertas hasta `hoy` (incluido si `conHoy`), con sus respuestas y fotos contadas; `elegir` decide. */
async function buscarAbiertasSinDatos(
  hoy: string,
  conHoy: boolean,
  elegir: Elegir
): Promise<{ ids: string[]; error: string | null }> {
  const admin = createAdminClient();
  const abiertas = await fetchAllRows<Abierta>((desde, hasta) => {
    const q = admin
      .from("visits")
      .select("id,status,scheduled_for")
      .in("status", ["planned", "in_progress"]);
    return (conHoy ? q.lte("scheduled_for", hoy) : q.lt("scheduled_for", hoy))
      .order("id", { ascending: true })
      .range(desde, hasta);
  });
  if (abiertas.error) return { ids: [], error: mensaje(abiertas.error) };
  const visitas = abiertas.data ?? [];

  const respuestas: Array<{ visit_id: string | null }> = [];
  const fotos: Array<{ visit_id: string | null }> = [];
  for (let i = 0; i < visitas.length; i += LOTE) {
    const lote = visitas.slice(i, i + LOTE).map((v) => v.id);
    const [r, f] = await Promise.all([
      fetchAllRows<{ visit_id: string | null }>((desde, hasta) =>
        admin.from("visit_responses").select("visit_id").in("visit_id", lote).order("id").range(desde, hasta)
      ),
      fetchAllRows<{ visit_id: string | null }>((desde, hasta) =>
        admin.from("media").select("visit_id").in("visit_id", lote).order("id").range(desde, hasta)
      ),
    ]);
    if (r.error) return { ids: [], error: mensaje(r.error) };
    if (f.error) return { ids: [], error: mensaje(f.error) };
    respuestas.push(...(r.data ?? []));
    fotos.push(...(f.data ?? []));
  }

  return { ids: elegir(visitas, contarPorVisita(respuestas), contarPorVisita(fotos), hoy), error: null };
}

export function buscarVencidasSinDatos(hoy: string) {
  return buscarAbiertasSinDatos(hoy, false, elegirVencidasSinDatos);
}

/** Lo que el cron de las 6 p. m. descarta: ver `elegirParaDescarteAuto`. */
export function buscarParaDescarteAuto(hoy: string) {
  return buscarAbiertasSinDatos(hoy, true, elegirParaDescarteAuto);
}

/**
 * Cancela en lotes, solo si siguen abiertas en ese momento. No borra nada: quedan `cancelled`
 * con cuándo, quién (`por`; null = el sistema) y el motivo, y siguen en el historial.
 */
export async function cancelarEnBloque(
  ids: string[],
  por: string | null,
  motivo: string
): Promise<{ error: string | null; canceladas: number }> {
  const admin = createAdminClient();
  const ahora = new Date().toISOString();
  let canceladas = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await admin
      .from("visits")
      .update({ status: "cancelled", cancelled_at: ahora, cancelled_by: por, cancel_reason: motivo })
      .in("id", ids.slice(i, i + 100))
      .in("status", ["planned", "in_progress"])
      .select("id");
    if (error) return { error: error.message, canceladas };
    canceladas += data?.length ?? 0;
  }
  return { error: null, canceladas };
}
