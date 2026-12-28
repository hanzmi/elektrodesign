import logo from '../../../../brand/logo.svg?raw';
import small from '../../../../brand/symbol-maly.svg?raw';

/**
 * Jediné místo se značkou (docs/ux/UX-B1.md). Kresba je součástí balíku, takže je hned a i bez
 * signálu. `narrow` ji na úzké obrazovce nahradí samotným symbolem. Čtečka přečte název jednou.
 */
export function Logo({ height, narrow = false }: { height: number; narrow?: boolean }) {
  return (
    <span
      className={`logo ${narrow ? 'narrow' : ''}`}
      role="img"
      aria-label="Stavonaut"
      style={{ height }}
    >
      <span aria-hidden className="logo-full" dangerouslySetInnerHTML={{ __html: logo }} />
      {narrow && (
        <span aria-hidden className="logo-symbol" dangerouslySetInnerHTML={{ __html: small }} />
      )}
    </span>
  );
}
