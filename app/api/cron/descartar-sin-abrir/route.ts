import { NextResponse } from "next/server";
import { panamaDay } from "@/lib/dates/panamaDay";
import { MOTIVO_DESCARTE_AUTO } from "@/lib/visits/cancelar";
import { buscarParaDescarteAuto, cancelarEnBloque } from "@/lib/visits/vencidas";

// Todos los días a las 6 p. m. de Panamá (vercel.json → crons, 23:00 UTC): descarta las visitas
// que nadie abrió ni llenó, para que no se acumulen (William, 5-dic-2026). Ver
// `elegirParaDescarteAuto` en lib/visits/cancelar.ts. No borra: quedan canceladas con motivo.
//
// Solo la llama el cron de Vercel, firmado con `Authorization: Bearer <CRON_SECRET>`.
// Apagado salvo que DESCARTE_AUTO sea "1".

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

export async function GET(request: Request) {
  const secreto = process.env.CRON_SECRET?.trim();
  if (!secreto || request.headers.get("authorization") !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  if (process.env.DESCARTE_AUTO?.trim() !== "1") {
    return NextResponse.json({ apagado: true, motivo: "DESCARTE_AUTO no es 1." });
  }

  const hoy = panamaDay();
  const { ids, error } = await buscarParaDescarteAuto(hoy);
  if (error) {
    console.error("[descarte-auto] no se pudo leer", error);
    return NextResponse.json({ error }, { status: 500 });
  }
  // `?simular=1`: dice qué descartaría, sin tocar nada (para revisarlo antes de prenderlo).
  if (new URL(request.url).searchParams.get("simular") === "1") {
    return NextResponse.json({ hoy, simulado: true, elegidas: ids.length, ids });
  }
  const r = await cancelarEnBloque(ids, null, MOTIVO_DESCARTE_AUTO);
  console.log(`[descarte-auto] ${hoy} · elegidas ${ids.length} · canceladas ${r.canceladas}${r.error ? ` · error ${r.error}` : ""}`);
  if (r.error) return NextResponse.json({ hoy, ...r }, { status: 500 });
  return NextResponse.json({ hoy, elegidas: ids.length, canceladas: r.canceladas });
}
