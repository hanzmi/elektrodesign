export type InvoiceHints = Partial<Record<'supplier' | 'number' | 'date' | 'amount', string>>;

/** Návrhy jen z jednoznačně popsaných hodnot. Částka je v Kč, nikoli doplatek po zálohách. */
export function invoiceHints(text: string): InvoiceHints {
  const lines = text
    .split(/\r?\n/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s && s.length < 500);
  const result: InvoiceHints = {};
  const collect = (label: RegExp, parse: (s: string, label: string) => string | undefined) => {
    const values = new Set<string>();
    for (const [i, line] of lines.entries()) {
      const match = line.match(label);
      if (!match) continue;
      const tail = line.slice(match[0].length).replace(/^\s*[:–-]?\s*/, '') || lines[i + 1] || '';
      const value = parse(tail, match[0]);
      if (value) values.add(value);
    }
    return values.size === 1 ? [...values][0] : undefined;
  };
  const supplier = collect(/^(dodavatel|prodávající|vystavil dodavatel)(?=\s|:|$)/i, (s) => {
    const name = s.split(/\s+(?:odběratel|kupující|IČO?|DIČ|datum|číslo)(?=\s|:|$)/i)[0]!.trim();
    if (
      name.length >= 2 &&
      !/^(?:si|je|se|má|není|bude)\s/i.test(name) &&
      name.length <= 150 &&
      /\p{L}/u.test(name) &&
      !/^(?:odběratel|kupující|IČO?|DIČ|datum|číslo|faktura|adresa)(?=\s|:|$)/i.test(name)
    )
      return name;
  });
  const number = collect(
    /^(?:(?:prodejka(?: za hotové)?|účtenka|pokladní doklad)(?: (?:číslo|č\.?))?|číslo (?:faktury|dokladu|účtenky|prodejky)|(?:daňový doklad\s*[-–]\s*)?(?:zálohová |proforma )?faktura(?:\s*[-–]\s*daňový doklad)?(?:\s+(?:číslo|č\.?))?|daňový doklad\s+č\.?)(?=\s|:|$)/i,
    (s) => {
      const id = s
        .replace(/(\d)\s*[-–]\s*(?=\d)/g, '$1-')
        .match(/^[\p{L}\d][\p{L}\d./_-]{0,79}(?=\s|$)/u)?.[0];
      return id && /\d/.test(id) ? id : undefined;
    },
  );
  const date = collect(
    /^(?:datum (?:vystavení|vyhotovení)(?: (?:daňového dokladu|faktury|dokladu))?|vystaven[ao])(?=\s|:|$)/i,
    (s) => {
      const cz = s.match(/^(\d{1,2})\s*[./]\s*(\d{1,2})\s*[./]\s*(\d{4})(?!\d)/);
      const iso = cz
        ? cz[3] + '-' + cz[2]!.padStart(2, '0') + '-' + cz[1]!.padStart(2, '0')
        : s.match(/^\d{4}-\d{2}-\d{2}(?!\d)/)?.[0];
      if (
        iso &&
        Number.isFinite(Date.parse(iso)) &&
        new Date(iso).toISOString().slice(0, 10) === iso
      )
        return iso;
    },
  );
  // Samotné „Celkem“ může uvozovat tabulku DPH nebo nezaokrouhlený součet.
  const payable = lines.some((l) =>
    /^(?:(?:celkem|částka|celková částka) )?k úhradě(?=\s|:|$)/i.test(l),
  );
  const amount = collect(
    /^(?:(?:celkem|částka|celková částka|záloha) k úhradě|(?:fakturace|fakturováno) celkem|celkem k platbě|k úhradě|celkem (?:včetně|s|vč\.) DPH|celková částka|celkem)(?=\s|:|$)/i,
    (s, label) => {
      if (payable && /^celkem$/i.test(label)) return;
      const m = s.match(
        /^(?:(Kč|CZK)\s*)?((?:\d{1,3}(?:[ .]\d{3})+|\d+)(?:[,.]\d{1,2})?)(?:,-)?\s*(Kč|CZK)?$/i,
      );
      if (!m || (!m[1] && !m[3])) return;
      const value = m[2]!
        .replace(/ /g, '')
        .replace(/\.(?=\d{3}(?:[.,]|$))/g, '')
        .replace('.', ',');
      if (/^\d{1,10}(,\d{1,2})?$/.test(value) && Number(value.replace(',', '.')) > 0) return value;
    },
  );
  if (supplier) result.supplier = supplier;
  if (number) result.number = number;
  if (date) result.date = date;
  const advance = lines.some((l) => /^zálohová faktura/i.test(l));
  const guard = (advance ? text.replace(/záloha k úhradě/gi, '') : text).replace(
    /^\s*neplaťte[ ,–-]+již uhrazeno[.! ]*$/gim,
    '',
  );
  if (amount && !/(?:záloha|zálohy|zálohu|uhrazeno|dobropis|opravný daňový doklad)/i.test(guard))
    result.amount = amount;
  return result;
}

/** QR platba může být jen doplatek. Vyžadujeme shodu se samostatnou částkou na dokladu. */
export function scanHints(text: string, qr?: string): InvoiceHints {
  const hints = invoiceHints(text);
  if (!qr?.startsWith('SPD*1.0*')) return hints;
  const fields = qr.split('*');
  const amounts = fields.filter((f) => f.startsWith('AM:'));
  if (amounts.length !== 1 || !fields.includes('CC:CZK')) return hints;
  const raw = amounts[0]!.slice(3);
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(raw)) return hints;
  for (const line of text.split('\n')) {
    const standalone = invoiceHints('Celkem: ' + line.trim()).amount;
    if (standalone && Number(standalone.replace(',', '.')) === Number(raw)) {
      return invoiceHints(text + '\nCelkem: ' + standalone + ' Kč');
    }
  }
  return hints;
}

export interface InvoiceFragment {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** PDF i OCR dodávají souřadnice se začátkem vlevo nahoře. Sloupce zůstanou oddělené. */
export function invoiceLayout(input: InvoiceFragment[]) {
  const rows: InvoiceFragment[][] = [];
  for (const item of input.filter((i) => i.text.trim()).sort((a, b) => a.y - b.y)) {
    const last = rows.at(-1);
    const first = last?.[0];
    if (last && first && item.y - first.y < 0.55 * Math.max(first.height, item.height))
      last.push(item);
    else rows.push([item]);
  }
  const cells = rows.flatMap((row) => {
    const parts: InvoiceFragment[] = [];
    for (const item of row.sort((a, b) => a.x - b.x)) {
      const prev = parts.at(-1);
      const gap = prev ? item.x - prev.x - prev.width : Infinity;
      if (prev && gap < 1.6 * Math.max(prev.height, item.height)) {
        prev.text += (gap > 0.08 * item.height ? ' ' : '') + item.text.trim();
        prev.width = Math.max(prev.width, item.x + item.width - prev.x);
      } else parts.push({ ...item, text: item.text.trim() });
    }
    return parts;
  });
  const lines: string[] = [];
  for (const [index, cell] of cells.entries()) {
    const label = cell.text.replace(/:$/, '').trim();
    const supplier = /^(dodavatel|prodávající)$/i.test(label);
    const date =
      /^(datum (vystavení|vyhotovení)( (daňového dokladu|faktury|dokladu))?|vystaven[ao])$/i.test(
        label,
      );
    const total =
      /^(celkem|částka|fakturace|fakturováno|záloha k|k úhradě|celková částka)( |$)/i.test(label) &&
      !/\d/.test(label);
    const number =
      /^((.*\bfaktura|prodejka( za hotové)?|účtenka|pokladní doklad)( (č\.?|číslo))?|číslo (faktury|dokladu|účtenky|prodejky)|daňový doklad č\.?)$/i.test(
        label,
      );
    if (!supplier && !date && !total && !number) {
      lines.push(cell.text);
      continue;
    }
    const next = cells[index + 1];
    const right =
      next &&
      next.x > cell.x &&
      Math.abs(next.y - cell.y) < 0.6 * Math.max(next.height, cell.height)
        ? next
        : undefined;
    const below = cells
      .slice(index + 1, index + 65)
      .find(
        (c) =>
          c.y - cell.y > cell.height * 0.55 &&
          c.y - cell.y < cell.height * 3.5 &&
          Math.abs(c.x - cell.x) < cell.height * (supplier ? 3.5 : 1.6),
      );
    // V řádku s více cenami není první číslo spolehlivá celková cena.
    if (
      /^celkem$/i.test(label) &&
      right &&
      cells[index + 2] &&
      Math.abs(cells[index + 2]!.y - cell.y) < cell.height * 0.6 &&
      /\d/.test(cells[index + 2]!.text)
    )
      continue;
    const value =
      right &&
      (supplier
        ? !/^(odběratel|kupující|datum|IČ|DIČ|variabilní symbol|konstantní symbol|objednávka|prodejka|faktura)|:$/i.test(
            right.text,
          ) && right.x - cell.x - cell.width < cell.height * 8
        : /\d/.test(right.text))
        ? right
        : below;
    if (value) lines.push(cell.text + ' ' + value.text);
  }
  return lines.join('\n');
}
