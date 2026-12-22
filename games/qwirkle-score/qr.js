export function buildSvgQrCode(text) {
  const scratch = document.createElement('div');
  const instance = new window.QRCode(scratch, {
    text,
    width: 256,
    height: 256,
    correctLevel: window.QRCode.CorrectLevel.M,
  });

  const qr = instance._oQRCode || instance._htOption?.qr;
  const modules = qr?.modules;
  const count = qr?.moduleCount;

  if (!modules || !count) return scratch;

  const quietZone = 4;
  const total = count + quietZone * 2;
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR Code de synchronisation');

  const bg = document.createElementNS(svgNs, 'rect');
  bg.setAttribute('x', '0');
  bg.setAttribute('y', '0');
  bg.setAttribute('width', String(total));
  bg.setAttribute('height', String(total));
  bg.setAttribute('fill', '#ffffff');
  svg.appendChild(bg);

  const pathParts = [];
  for (let row = 0; row < count; row++) {
    let col = 0;
    while (col < count) {
      if (!modules[row][col]) { col++; continue; }
      const startCol = col;
      while (col < count && modules[row][col]) col++;
      pathParts.push(`M${startCol + quietZone} ${row + quietZone}h${col - startCol}v1h-${col - startCol}z`);
    }
  }

  const path = document.createElementNS(svgNs, 'path');
  path.setAttribute('d', pathParts.join(''));
  path.setAttribute('fill', '#0f172a');
  svg.appendChild(path);

  return svg;
}
