import qrcode from 'qrcode-generator';

/** A QR code drawn as SVG rectangles from the text (no HTML is built from the text). The colours are set in mfa.css: dark modules on a light plate in both themes, so a phone can read it. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 3;
  const size = n + quiet * 2;
  const rects: Array<[number, number]> = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) rects.push([r, c]);
  return (
    <svg className="mfa-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges" data-testid="mfa-qr">
      <rect className="mfa-qr-plate" width={size} height={size} />
      {rects.map(([r, c]) => (
        <rect key={`${r}-${c}`} x={c + quiet} y={r + quiet} width={1} height={1} className="mfa-qr-dark" />
      ))}
    </svg>
  );
}
