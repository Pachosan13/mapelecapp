"use server";

import { revalidatePath } from "next/cache";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { getPanamaTodayDateString } from "@/lib/dates/panama";

// Mantenimientos hechos en papel (William, WA 15-dic-2026): el gerente marca en el Avance el
// edificio que el técnico hizo en la hoja, sin la tablet. Solo cuenta en el Avance; NO crea una
// visita (una visita completada vacía saldría en el envío automático de las 6 p. m. al cliente).
// `mantenimiento_en_papel` no está en lib/database.types.ts: cliente sin tipos, como el plan.

type TablaSuelta = {
  from: (t: string) => {
    insert: (fila: Record<string, string>) => PromiseLike<{ error: { code?: string; message: string } | null }>;
    delete: () => {
      eq: (c: string, v: string) => {
        eq: (c: string, v: string) => PromiseLike<{ error: { message: string } | null }>;
      };
    };
  };
};

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

async function gerente() {
  const user = await getCurrentUser();
  return user && user.role === "ops_manager" ? user : null;
}

export async function marcarEnPapel(formData: FormData): Promise<void> {
  if (!(await gerente())) return;
  const buildingId = String(formData.get("building_id") ?? "");
  const fecha = String(formData.get("fecha") ?? "");
  // No se marca a futuro: lo de papel ya se hizo.
  if (!buildingId || !FECHA.test(fecha) || fecha > getPanamaTodayDateString()) return;

  const supabase = (await createClient()) as unknown as TablaSuelta;
  const { error } = await supabase.from("mantenimiento_en_papel").insert({ building_id: buildingId, fecha });
  // 23505 = ya estaba marcado ese día: no es un error para el gerente.
  if (error && error.code !== "23505") throw new Error(`No se pudo marcar: ${error.message}`);
  revalidatePath("/ops/avance");
}

export async function quitarEnPapel(formData: FormData): Promise<void> {
  if (!(await gerente())) return;
  const buildingId = String(formData.get("building_id") ?? "");
  const fecha = String(formData.get("fecha") ?? "");
  if (!buildingId || !FECHA.test(fecha)) return;

  const supabase = (await createClient()) as unknown as TablaSuelta;
  const { error } = await supabase
    .from("mantenimiento_en_papel")
    .delete()
    .eq("building_id", buildingId)
    .eq("fecha", fecha);
  if (error) throw new Error(`No se pudo quitar: ${error.message}`);
  revalidatePath("/ops/avance");
}
