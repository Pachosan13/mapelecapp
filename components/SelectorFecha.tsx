"use client";

import { useRouter } from "next/navigation";

/**
 * Calendario para saltar a cualquier día (pedido de William, 9-dic-2026: «filtrar como un
 * calendario» en vez de darle a ← Prev día por día). Es el selector de fecha del navegador:
 * al elegir un día navega solo, conservando los demás filtros de la URL.
 */
export default function SelectorFecha({
  fecha,
  ruta,
  otros = {},
}: {
  fecha: string;
  ruta: string;
  otros?: Record<string, string>;
}) {
  const router = useRouter();

  return (
    <label className="inline-flex items-center gap-2 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-gray-800">
      <span className="sr-only">Elegir día</span>
      <input
        type="date"
        value={fecha}
        onChange={(e) => {
          const dia = e.target.value;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return;
          const params = new URLSearchParams();
          params.set("date", dia);
          for (const [k, v] of Object.entries(otros)) if (v) params.set(k, v);
          router.push(`${ruta}?${params.toString()}`);
        }}
        className="cursor-pointer bg-transparent outline-none"
      />
    </label>
  );
}
