// Texto seguro para el PDF. Helvetica estándar de pdf-lib solo dibuja WinAnsi (cp1252):
// cualquier otro carácter hace que `drawText` y `widthOfTextAtSize` LANCEN, y el informe
// entero se cae ("Algo salió mal" al enviar). Pasó el 3-dic-2026 con Vivendi Towers 200:
// el técnico usó «∆» como viñeta en las observaciones.

// Los 27 caracteres de cp1252 entre 0x80 y 0x9F que sí existen en WinAnsi.
const EXTRA_WINANSI = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";

const esWinAnsi = (ch: string) => {
  const cp = ch.codePointAt(0)!;
  return (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || EXTRA_WINANSI.includes(ch);
};

export const textoPdf = (value: string) =>
  (value ?? "")
    // Acentos que el teclado manda partidos (e + ́) se vuelven una sola letra (é).
    .normalize("NFC")
    .replace(/✅/g, "Sí")
    .replace(/❌/g, "No")
    .replace(/[︀-️]/g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    // Viñetas que usan los técnicos.
    .replace(/[∆Δ▲△►▶▪■●◆✓✔]/g, "•")
    .replace(/[→➔➜⇒]/g, "->")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    // Saltos y tabs: espacio (drawText no los dibuja).
    .replace(/[\r\n\t]+/g, " ")
    // Lo que quede fuera de WinAnsi se quita en vez de tumbar el informe.
    .replace(/[^]/gu, (ch) => (esWinAnsi(ch) ? ch : ""));
