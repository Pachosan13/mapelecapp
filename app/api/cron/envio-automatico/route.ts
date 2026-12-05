import { NextResponse } from "next/server";
import { leerConfigEnvioAuto } from "@/lib/envios/automatico";
import { correrEnvioAutomatico } from "@/lib/envios/enviarAutomatico";

// Todos los días a las 6 p. m. de Panamá (vercel.json → crons, 23:00 UTC): manda al cliente
// los informes completados que ningún gerente envió. Ver lib/envios/automatico.ts.
//
// Solo la llama el cron de Vercel, que firma con `Authorization: Bearer <CRON_SECRET>`.
// Sin CRON_SECRET configurado no corre nunca.

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 300;

// Cada informe tarda ~10 s (PDF + SMTP). Se corta con margen antes del tope de la función;
// lo que no alcance sale en la corrida siguiente.
const PRESUPUESTO_MS = 240_000;

export async function GET(request: Request) {
  const secreto = process.env.CRON_SECRET?.trim();
  if (!secreto || request.headers.get("authorization") !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }

  const auto = leerConfigEnvioAuto(process.env);
  if (!auto) {
    return NextResponse.json({ apagado: true, motivo: "Falta ENVIO_AUTO_DESDE." });
  }

  try {
    const r = await correrEnvioAutomatico(auto, { presupuestoMs: PRESUPUESTO_MS });
    console.log(
      `[envio-auto] desde ${auto.desde} · revisadas ${r.revisadas} · enviadas ${r.enviadas.length} · ` +
        `fallidas ${r.fallidas.length} · sin correo ${r.sinCorreo.length} · trabadas ${r.trabadas.length} · quedan ${r.quedan}`
    );
    return NextResponse.json({ desde: auto.desde, ...r });
  } catch (e) {
    console.error("[envio-auto] la corrida reventó", e);
    return NextResponse.json({ error: (e as Error)?.message ?? String(e) }, { status: 500 });
  }
}
