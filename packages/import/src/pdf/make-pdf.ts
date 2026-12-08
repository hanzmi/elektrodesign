/**
 * Minimální generátor jednostránkového PDF pro testy importu: syntetické výkresy bez
 * soukromých dat. `content` je obsah stránky v operátorech PDF (souřadnice PDF, y nahoru),
 * pro texty je připravené písmo /F1 (Helvetica). Volitelně vrstvy (OCG) pod jmény /L0, /L1…
 */
export function makePdf(p: {
  widthPt: number;
  heightPt: number;
  content: string;
  layers?: string[];
}): Uint8Array {
  const layers = p.layers ?? [];
  const objects: string[] = [];
  // 1 katalog, 2 stránky, 3 stránka, 4 obsah, 5 písmo, 6.. vrstvy
  const ocgIds = layers.map((_, i) => 6 + i);
  const ocProps = layers.length
    ? ` /OCProperties << /OCGs [${ocgIds.map((id) => `${id} 0 R`).join(' ')}] /D << /Order [${ocgIds
        .map((id) => `${id} 0 R`)
        .join(' ')}] >> >>`
    : '';
  objects.push(`<< /Type /Catalog /Pages 2 0 R${ocProps} >>`);
  objects.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  const props = layers.length
    ? ` /Properties << ${ocgIds.map((id, i) => `/L${i} ${id} 0 R`).join(' ')} >>`
    : '';
  objects.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.widthPt} ${p.heightPt}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >>${props} >> >>`,
  );
  objects.push(`<< /Length ${p.content.length} >>\nstream\n${p.content}\nendstream`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  for (const name of layers) objects.push(`<< /Type /OCG /Name ${pdfTextString(name)} >>`);

  let out = '%PDF-1.5\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // obsah je ASCII, takže délky v znacích = bajty
  return new TextEncoder().encode(out);
}

/** Textový řetězec PDF v UTF-16BE (hex), aby prošla i diakritika. */
function pdfTextString(text: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, '0');
  return `<${hex.toUpperCase()}>`;
}
