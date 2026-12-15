export type InvoiceHints = Partial<Record<'supplier' | 'number' | 'date' | 'amount', string>>;

/** Návrhy jen z jednoznačně popsaných hodnot. Částka je v Kč, nikoli doplatek po zálohách. */
export function invoiceHints(text: string): InvoiceHints {
  const lines = text
    .split(/\r?\n/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s && s.length < 500);
  const result: InvoiceHints = {};
  const collect = (label: RegExp, parse: (s: string) => string | undefined) => {
    const values = new Set<string>();
    for (const [i, line] of lines.entries()) {
      const match = line.match(label);
      if (!match) continue;
      const tail = line.slice(match[0].length).replace(/^\s*[:–-]?\s*/, '') || lines[i + 1] || '';
      const value = parse(tail);
      if (value) values.add(value);
    }
    return values.size === 1 ? [...values][0] : undefined;
  };
  const supplier = collect(/^(dodavatel|prodávající|vystavil dodavatel)(?=\s|:|$)/i, (s) => {
    const name = s.split(/\s+(?:odběratel|kupující|IČO?|DIČ|datum|číslo)(?=\s|:|$)/i)[0]!.trim();
    if (
      name.length >= 2 &&
      name.length <= 150 &&
      /\p{L}/u.test(name) &&
      !/^(?:odběratel|kupující|IČO?|DIČ|datum|číslo|faktura|adresa)(?=\s|:|$)/i.test(name)
    )
      return name;
  });
  const number = collect(
    /^(?:číslo (?:faktury|dokladu)|faktura(?:\s*[-–]\s*daňový doklad)?(?:\s+(?:číslo|č\.?))?|daňový doklad\s+č\.?)(?=\s|:|$)/i,
    (s) => {
      const id = s.match(/^[\p{L}\d][\p{L}\d./_-]{0,79}(?=\s|$)/u)?.[0];
      return id && /\d/.test(id) ? id : undefined;
    },
  );
  const date = collect(/^(?:datum (?:vystavení|vyhotovení)|vystaven[ao])(?=\s|:|$)/i, (s) => {
    const cz = s.match(/^(\d{1,2})\s*[./]\s*(\d{1,2})\s*[./]\s*(\d{4})(?!\d)/);
    const iso = cz
      ? cz[3] + '-' + cz[2]!.padStart(2, '0') + '-' + cz[1]!.padStart(2, '0')
      : s.match(/^\d{4}-\d{2}-\d{2}(?!\d)/)?.[0];
    if (iso && Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().slice(0, 10) === iso)
      return iso;
  });
  const amount = collect(
    /^(?:(?:celkem|částka|celková částka) k úhradě|k úhradě|celkem (?:včetně|s|vč\.) DPH|celková částka|celkem)(?=\s|:|$)/i,
    (s) => {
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
  if (amount && !/(?:záloha|zálohy|zálohu|uhrazeno|dobropis|opravný daňový doklad)/i.test(text))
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
