import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

const TEMPLATE = fileURLToPath(new URL('../../assets/certificate-template.pdf', import.meta.url));
const STAMP = fileURLToPath(new URL('../../assets/trackmaster-stamp.png', import.meta.url));
const LOGO_MARK = fileURLToPath(new URL('../../assets/trackmaster-mark.png', import.meta.url));

const WHITE = rgb(1, 1, 1);
const INK = rgb(0.11, 0.13, 0.19);
const RED = rgb(0.84, 0.16, 0.18);
const GREY = rgb(0.45, 0.47, 0.53);
const RULE = rgb(0.82, 0.82, 0.84);
// How far the content moves down in letterhead mode (points, about 16 mm).
const LETTERHEAD_SHIFT = 45;
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.92;

const formatDate = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${day}-${months[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
};

/** The built-in PDF fonts only know Latin characters; drop anything else instead of failing. */
const safe = (value) => String(value ?? '').replace(/[^\u0020-\u007e\u00a0-\u00ff\u2014]/g, '').replace(/\u2014/g, '-').trim();

const display = (value) => String(value || '—').trim() || '—';

function cover(page, x, top, width, height) {
  page.drawRectangle({ x, y: PAGE_HEIGHT - top - height, width, height, color: WHITE });
}

function drawTextTop(page, font, text, x, top, width, { size = 9, color = INK, align = 'left' } = {}) {
  let fontSize = size;
  while (font.widthOfTextAtSize(text, fontSize) > width && fontSize > 5.5) fontSize -= 0.25;
  const textWidth = font.widthOfTextAtSize(text, fontSize);
  const drawX = align === 'right' ? x + width - textWidth : align === 'center' ? x + (width - textWidth) / 2 : x;
  page.drawText(text, { x: drawX, y: PAGE_HEIGHT - top - fontSize, size: fontSize, font, color });
}


/** Small capital labels with a little air between the letters, like the template's. */
function drawSpaced(page, font, text, x, top, size, color, spacing) {
  let cursor = x;
  for (const char of text) {
    page.drawText(char, { x: cursor, y: PAGE_HEIGHT - top - size, size, font, color });
    cursor += font.widthOfTextAtSize(char, size) + spacing;
  }
}

/** Long text wraps onto up to `maxLines` lines instead of running off the page. */
function wrapped(page, font, text, x, top, width, size, maxLines) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  lines.slice(0, maxLines).forEach((l, i) => drawTextTop(page, font, l, x, top + i * (size + 3), width, { size, color: INK }));
}

/** Renders the stored certificate data onto the supplied Track Master template. */
export async function renderCertificatePdf(cert, { letterhead = false } = {}) {
  const [templateBytes, stampBytes, logoBytes] = await Promise.all([readFile(TEMPLATE), readFile(STAMP), readFile(LOGO_MARK)]);
  // Always a blank page: no logo, header or footer is drawn. Letterhead mode only moves the content
  // down so a clear band is left at the top and bottom for paper that already carries the company header and footer.
  const plain = true;
  const pdf = plain ? await PDFDocument.create() : await PDFDocument.load(templateBytes);
  const page = plain ? pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]) : pdf.getPage(0);
  if (letterhead) page.translateContent(0, -LETTERHEAD_SHIFT);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const stamp = await pdf.embedPng(stampBytes);
  const logo = await pdf.embedPng(logoBytes);

  const number = safe(cert.number);
  const issued = cert.issuedAt ? `Issued ${formatDate(cert.issuedAt)}` : '';

  if (plain) {
    // The title, intro and number normally come from the template; draw them in the body area instead.
    const centre = (font, text, top, size, color) => drawTextTop(page, font, text, 62, top, 472, { size, color, align: 'center' });
    centre(bold, 'VEHICLE TRACKER CERTIFICATE', 140, 19, INK);
    centre(regular, 'Track Master Pvt. Ltd. certifies that a GPS vehicle tracking device has been', 178, 9, INK);
    centre(regular, 'installed in the vehicle described below. This certificate records the installation', 191, 9, INK);
    centre(regular, 'and its period of validity.', 204, 9, INK);
    centre(bold, `CERTIFICATE NO. ${number}${issued ? `   ·   ${issued}` : ''}`, 238, 9.5, RED);
  } else {
    // The template carries sample text, so blank out everything that varies and redraw it.
    cover(page, 430, 75, 112, 32); // certificate number + issue date
    cover(page, 30, 262, 536, 506); // vehicle + client sections and the old signature block

    page.drawImage(logo, { x: 203, y: PAGE_HEIGHT - 520, width: 190, height: 190, opacity: 0.07 });

    drawTextTop(page, bold, number, 432, 76, 100, { size: 16, color: RED, align: 'right' });
    if (issued) drawTextTop(page, regular, issued, 432, 96, 100, { size: 7.5, color: GREY, align: 'right' });
  }

  const LEFT = 62;
  const WIDTH = 472;

  const heading = (text, top) => {
    drawSpaced(page, bold, text, LEFT, top, 7, RED, 1.2);
    page.drawLine({ start: { x: LEFT, y: PAGE_HEIGHT - top - 13 }, end: { x: LEFT + WIDTH, y: PAGE_HEIGHT - top - 13 }, thickness: 0.8, color: INK });
  };

  const cell = (label, value, x, top, width, size = 10) => {
    drawSpaced(page, regular, label, x, top, 6.2, GREY, 0.9);
    drawTextTop(page, bold, safe(value), x, top + 13, width, { size, color: INK });
    page.drawLine({ start: { x, y: PAGE_HEIGHT - top - 33 }, end: { x: x + width, y: PAGE_HEIGHT - top - 33 }, thickness: 0.4, color: RULE });
  };

  heading('VEHICLE DETAILS', 288);
  const colX = [LEFT, LEFT + 163, LEFT + 326];
  const colW = 146;
  const rowTop = [312, 364, 416];
  const v = cert.vehicle;
  cell('REGISTRATION NO.', display(v.registration), colX[0], rowTop[0], colW, 13);
  cell('MAKE / MODEL', display(v.makeModel), colX[1], rowTop[0], colW);
  cell('COLOUR', display(v.colour), colX[2], rowTop[0], colW);
  cell('ENGINE NO.', display(v.engineNo), colX[0], rowTop[1], colW);
  cell('CHASSIS NO.', display(v.chassisNo), colX[1], rowTop[1], colW);
  cell('TRACKER IMEI', display(v.deviceImei), colX[2], rowTop[1], colW);
  cell('DATE OF INSTALLATION', formatDate(cert.installedAt), colX[0], rowTop[2], colW);
  cell('VALID UNTIL', formatDate(cert.expiresAt), colX[1], rowTop[2], colW);

  heading('CLIENT DETAILS', 490);
  const clientRows = [
    ['NAME', display(cert.customer.name).toUpperCase()],
    ['CNIC NO.', cert.showCnic ? display(cert.customer.cnic) : '—'],
    ['MOBILE NO.', display(cert.customer.phone)],
  ];
  let top = 514;
  for (const [label, value] of clientRows) {
    drawSpaced(page, regular, label, LEFT, top + 3, 6.2, GREY, 0.9);
    drawTextTop(page, bold, safe(value), 150, top, WIDTH - 88, { size: 10, color: INK });
    page.drawLine({ start: { x: LEFT, y: PAGE_HEIGHT - top - 20 }, end: { x: LEFT + WIDTH, y: PAGE_HEIGHT - top - 20 }, thickness: 0.4, color: RULE });
    top += 30;
  }
  drawSpaced(page, regular, 'ADDRESS', LEFT, top + 3, 6.2, GREY, 0.9);
  wrapped(page, bold, safe(display(cert.customer.address)), 150, top, WIDTH - 88, 9.5, 2);

  page.drawText('Thank you for choosing Track Master.', { x: LEFT, y: PAGE_HEIGHT - 712, size: 8, font: regular, color: INK });
  page.drawImage(stamp, { x: 420, y: PAGE_HEIGHT - 745, width: 80, height: 80 });

  if (cert.status !== 'active') {
    const text = cert.status === 'cancelled' ? 'CANCELLED' : 'REPLACED';
    page.drawText(text, {
      x: 125,
      y: 380,
      size: 58,
      font: bold,
      color: RED,
      opacity: 0.18,
      rotate: degrees(32),
    });
  }

  pdf.setTitle(`Tracker Certificate ${cert.number}`);
  pdf.setSubject(`Vehicle ${display(cert.vehicle.registration)}`);
  return Buffer.from(await pdf.save());
}
