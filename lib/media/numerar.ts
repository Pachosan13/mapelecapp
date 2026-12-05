/**
 * Número de cada foto de evidencia de una visita: «Foto 1», «Foto 2»…
 *
 * Pedido de William (4-dic-2026), con el PDF de ELITE 400 en la mano: la observación
 * («el display del controlador… no funciona») va arriba como texto y las fotos al
 * final solo dicen el sistema, así que el cliente no sabe qué foto prueba qué. Con
 * un número fijo por foto, el técnico escribe «ver foto 2» y el cliente la encuentra.
 *
 * El número tiene que ser EL MISMO en la pantalla del técnico y en el PDF. Por eso
 * la regla vive acá y la usan los dos: evidencia de la visita (todo lo que no es
 * firma), en orden de subida (`created_at` ascendente, desempate por `id`), desde 1.
 * Un adjunto que el PDF no puede dibujar (un PDF, por ejemplo) conserva su número:
 * el informe salta de la Foto 2 a la 4 antes que renumerar y desmentir al técnico.
 */
export type FilaNumerable = {
  id: string;
  kind?: string | null;
  created_at: string;
};

export function numerarEvidencia(filas: FilaNumerable[]): Map<string, number> {
  const evidencia = filas
    .filter((f) => f.kind !== "signature")
    .slice()
    .sort((a, b) =>
      a.created_at === b.created_at
        ? a.id.localeCompare(b.id)
        : a.created_at < b.created_at
          ? -1
          : 1
    );
  const numeros = new Map<string, number>();
  evidencia.forEach((f, i) => numeros.set(f.id, i + 1));
  return numeros;
}
