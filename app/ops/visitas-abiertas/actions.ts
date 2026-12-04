"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { panamaDay } from "@/lib/dates/panamaDay";
import { MOTIVO_VENCIDAS } from "@/lib/visits/cancelar";
import { buscarVencidasSinDatos } from "@/lib/visits/vencidas";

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

  const admin = createAdminClient();
  const ahora = new Date().toISOString();
  let canceladas = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error: updError } = await admin
      .from("visits")
      .update({
        status: "cancelled",
        cancelled_at: ahora,
        cancelled_by: user.id,
        cancel_reason: MOTIVO_VENCIDAS,
      })
      .in("id", ids.slice(i, i + 100))
      .in("status", ["planned", "in_progress"])
      .select("id");
    if (updError) return { error: updError.message, canceladas };
    canceladas += data?.length ?? 0;
  }

  revalidatePath("/ops/visits");
  revalidatePath("/ops/visitas-abiertas");
  revalidatePath("/ops/daily-board");
  revalidatePath("/ops/dashboard");
  revalidatePath("/tech/today");
  revalidatePath("/dir/overview");
  return { error: null, canceladas };
}
