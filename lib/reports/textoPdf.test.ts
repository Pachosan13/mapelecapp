import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { textoPdf } from "./textoPdf.ts";

// Texto real de las observaciones de Vivendi Towers 200 (3-dic-2026), el que tumbó el envío.
const VIVENDI_200 =
  "∆ Liqueo de agua en la tubería de la descarga en las bombas principales. (Resoldar.)\r\n" +
  "∆ se recomienda cambiar el panel de control#2 en las bombas principales\r\n∆ Revisar";

const dibujar = async (s: string) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage().drawText(s, { x: 50, y: 700, size: 9, font });
  font.widthOfTextAtSize(s, 9);
};

describe("PDF: ningún carácter del técnico tumba el informe (Vivendi 200, 3-dic)", () => {
  it("control: sin limpiar, pdf-lib revienta con «∆»", async () => {
    await assert.rejects(dibujar(VIVENDI_200));
  });

  it("limpio, el texto de Vivendi 200 se dibuja y la viñeta queda como •", async () => {
    const t = textoPdf(VIVENDI_200);
    await dibujar(t);
    assert.ok(t.startsWith("• Liqueo de agua en la tubería"));
    assert.ok(!/[\r\n]/.test(t));
  });

  it("conserva acentos, ñ, °, ½ y une los acentos partidos", async () => {
    const t = textoPdf("Presión 65 psi · Año ½ · 25°C · Bomba #2 · " + "é");
    assert.equal(t, "Presión 65 psi · Año ½ · 25°C · Bomba #2 · é");
    await dibujar(t);
  });

  it("lo que no tiene equivalente se quita en vez de reventar", async () => {
    const t = textoPdf("Ω ≈ 5 ≥ 3 → ok ✓ 漢 ​ fin 🔥");
    await dibujar(t);
    assert.equal(t, "  5 >= 3 -> ok •   fin ");
  });

  it("mantiene lo que ya hacía: ✅/❌ y comillas", () => {
    assert.equal(textoPdf("✅ “ok” – ‘sí’ ❌"), "Sí \"ok\" - 'sí' No");
  });
});
