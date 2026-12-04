"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cancelarVencidasSinDatos } from "./actions";

/** Botón en dos pasos, mismo patrón que CancelVisitButton (sin `window.confirm`). */
export default function CancelarVencidasButton({ cuantas }: { cuantas: number }) {
  const [abierto, setAbierto] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendiente, startTransition] = useTransition();
  const router = useRouter();

  const confirmar = () => {
    setError(null);
    startTransition(async () => {
      const r = await cancelarVencidasSinDatos();
      if (r.error) {
        setError(r.error);
        return;
      }
      setAbierto(false);
      setAviso(`Listo: ${r.canceladas} visita${r.canceladas === 1 ? "" : "s"} cancelada${r.canceladas === 1 ? "" : "s"}.`);
      router.refresh();
    });
  };

  if (aviso && cuantas === 0) {
    return (
      <p data-testid="vencidas-aviso" className="text-sm text-emerald-700">
        {aviso}
      </p>
    );
  }
  if (cuantas === 0) return null;

  if (!abierto) {
    return (
      <button
        type="button"
        data-testid="vencidas-abrir"
        onClick={() => setAbierto(true)}
        className="rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
      >
        Cancelar vencidas sin datos ({cuantas})
      </button>
    );
  }

  return (
    <div className="space-y-2 rounded-lg border border-red-200 bg-red-50/60 p-3 text-sm">
      <p className="text-gray-700">
        Se cancelan <strong>{cuantas}</strong> visitas de días anteriores a hoy que no tienen ni una
        respuesta ni una foto. No se borran: quedan en el historial del edificio como canceladas.
        Las que tienen trabajo adentro no se tocan.
      </p>
      {error ? (
        <p data-testid="vencidas-error" className="text-red-700">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          data-testid="vencidas-confirmar"
          onClick={confirmar}
          disabled={pendiente}
          className="rounded-lg bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60"
        >
          {pendiente ? "Cancelando…" : `Confirmar: cancelar ${cuantas}`}
        </button>
        <button
          type="button"
          onClick={() => {
            setAbierto(false);
            setError(null);
          }}
          disabled={pendiente}
          className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50"
        >
          Volver
        </button>
      </div>
    </div>
  );
}
