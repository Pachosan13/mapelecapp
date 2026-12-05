"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/supabase/server";
import { panamaDay } from "@/lib/dates/panamaDay";
import { MOTIVO_VENCIDAS } from "@/lib/visits/cancelar";
import { buscarVencidasSinDatos, cancelarEnBloque } from "@/lib/visits/vencidas";

export type CancelarVencidasResult = { error: string | null; canceladas: number };

/**
 * Cancela de una vez las visitas vencidas que nadie trabajó (William, 4-dic-2026). Vuelve a
 * buscar en el momento del clic, no confía en el número que tenía la pantalla. No borra nada:
 * quedan `cancelled` con quién, cuándo y el motivo, y siguen en el historial del edificio.
 * Las vencidas con respuestas o fotos NO se tocan (mismo `decidirCancelacion` de una por una).
 */
export async function cancelarVencidasSinDatos(): Promise<CancelarVencidasResult> {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ops_manager" && user.role !== "director")) {
    return { error: "No autorizado.", canceladas: 0 };
  }

  const { ids, error } = await buscarVencidasSinDatos(panamaDay());
  if (error) return { error, canceladas: 0 };
  if (ids.length === 0) return { error: null, canceladas: 0 };

  const r = await cancelarEnBloque(ids, user.id, MOTIVO_VENCIDAS);
  if (r.error) return r;

  revalidatePath("/ops/visits");
  revalidatePath("/ops/visitas-abiertas");
  revalidatePath("/ops/daily-board");
  revalidatePath("/ops/dashboard");
  revalidatePath("/tech/today");
  revalidatePath("/dir/overview");
  return r;
}
