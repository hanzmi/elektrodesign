// Nevracíme zdroj stránky ani její aktivní obsah. Pouze explicitní jednotky na metr.
export function stripProduct(html: string) {
  const clean = (s: string) =>
    s
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
  const name = clean(
    (html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) ??
      html.match(/<title>([\s\S]*?)<\/title>/i))?.[1] ?? '',
  ).slice(0, 180);
  const text = clean(
    html
      .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' '),
  );
  const start = name ? text.indexOf(name) : -1;
  const body = text
    .slice(Math.max(start, 0), Math.max(start, 0) + 12000)
    .split(/související produkty|podobné produkty|doporučujeme také/i)[0]!;
  const unique = (values: number[]) => (new Set(values).size === 1 ? values[0] : undefined);
  const voltage = unique([...body.matchAll(/\b(12|24|48|230)\s*V\b/gi)].map((m) => Number(m[1])));
  const cct =
    /\bCCT\b|dual white|laditelná bílá|WW\s*\+\s*CW/i.test(body) ||
    (/teplá/i.test(body) && /studená/i.test(body));
  const rows = body
    .replace(/\b(?:WW|CW)\s*[+/&]\s*(?:WW|CW)\b/gi, 'CCT')
    .split(/(?=tepl[áé]|studen[áé]|warm white|cool white|\bWW\b|\bCW\b|celkem|celkov)/i);
  function channel(re: RegExp) {
    const src = cct
      ? rows
          .filter((x) => re.test(x))
          .map((x) => x.slice(0, 135))
          .join(' ')
      : body;
    const measure = (unit: string) =>
      unique(
        [
          ...src.matchAll(
            new RegExp(
              String.raw`(?:^|[^\d.,+x×])(\d+(?:[.,]\d+)?)\s*${unit}\s*(?:/|za)\s*(?:1\s*)?m(?:etr)?\b`,
              'gi',
            ),
          ),
        ].map((m) => Number(m[1]!.replace(',', '.'))),
      );
    return { watts: measure('W'), lumens: measure('lm') };
  }
  const warm = channel(/^(tepl|warm|WW)/i),
    cool = channel(/^(studen|cool|CW)/i);
  const explicitPrices = unique(
    [
      ...body.matchAll(
        /(?:^|[^\d.,])(\d{1,3}(?: \d{3})+|\d+)(?:[.,](\d{1,2}|-))?\s*(?:Kč|CZK)\s*(?:\/|za)\s*(?:1\s*)?m(?:etr)?\b/gi,
      ),
    ].map((m) => Number(m[1]!.replaceAll(' ', '') + '.' + (m[2] === '-' ? '0' : (m[2] ?? '0')))),
  );
  return {
    name,
    voltage,
    cct,
    ...warm,
    ...(cct ? { coolWatts: cool.watts, coolLumens: cool.lumens } : {}),
    priceCzk: explicitPrices ?? structuredPrice(html),
  };
}

export async function importStrip(req: Request) {
  try {
    if (
      req.method !== 'POST' ||
      !req.headers.get('content-type')?.startsWith('application/json') ||
      Number(req.headers.get('content-length')) > 4096
    )
      return new Response(null, { status: 400 });
    const { url } = (await req.json()) as { url: string };
    const target = new URL(url);
    // Pouze veřejné DNS názvy přes veřejný fetch Workeru. Nepřeposílat cookies ani přesměrování.
    if (
      url.length > 2048 ||
      target.protocol !== 'https:' ||
      target.port ||
      target.username ||
      target.password ||
      !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(target.hostname) ||
      /\.(local|internal|localhost|test|invalid)$/i.test(target.hostname) ||
      target.hostname === new URL(req.url).hostname
    )
      throw Error();
    const res = await fetch(target.href, {
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'text/html' },
    });
    if (!res.ok || !res.headers.get('content-type')?.includes('text/html') || !res.body)
      throw Error();
    const reader = res.body.getReader(),
      decoder = new TextDecoder();
    let html = '';
    while (html.length < 1500000) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
    }
    await reader.cancel();
    const product = stripProduct(html);
    if (!product.name) throw Error();
    return Response.json(product);
  } catch {
    return new Response(null, { status: 422 });
  }
}

// Schema.org – cenu celé role nedělíme podle délky uvedené v názvu.
function structuredPrice(html: string) {
  const prices = new Set<number>();
  for (const match of html.matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      const raw = JSON.parse(match[1]!);
      for (const product of [raw?.['@graph'] ?? raw].flat()) {
        if (product?.['@type'] !== 'Product') continue;
        for (const offer of [product.offers].flat()) {
          for (const spec of [offer?.priceSpecification ?? offer].flat()) {
            const unit = spec?.referenceQuantity ?? spec;
            if (
              (spec?.priceCurrency ?? offer?.priceCurrency) !== 'CZK' ||
              !['MTR', 'm'].includes(unit?.unitCode) ||
              Number(unit?.value ?? 1) !== 1
            )
              continue;
            const price = Number(spec.price);
            if (Number.isFinite(price) && price > 0) prices.add(price);
          }
        }
      }
    } catch {
      continue;
    }
  }
  return prices.size === 1 ? [...prices][0] : undefined;
}
