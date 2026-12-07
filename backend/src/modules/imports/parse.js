import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { parse as parseCsv } from 'csv-parse/sync';

import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { buildMasterUpload, looksLikeMaster } from './master.js';

export const MAX_ROWS = 5000;
export const MAX_BYTES = 8 * 1024 * 1024;

const bad = (message) => makeError(errorCodes.VALIDATION_ERROR, message);

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    // Keep malformed spreadsheet dates visible to row validation instead of
    // crashing the entire upload while serializing an invalid Date.
    return Number.isNaN(value.getTime()) ? String(value) : value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((part) => String(part.text ?? '')).join('').trim();
    if (Object.prototype.hasOwnProperty.call(value, 'result')) return cellText(value.result);
    if (Object.prototype.hasOwnProperty.call(value, 'text')) return cellText(value.text);
    if (Object.prototype.hasOwnProperty.call(value, 'hyperlink')) return String(value.hyperlink);
    return '';
  }
  return String(value).trim();
}

/** Identify the file by its first bytes, not just its name: .xlsx files are zip archives. */
export function detectType(buffer, fileName = '') {
  const isZip = buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  const lower = String(fileName).toLowerCase();
  if (isZip) return 'xlsx';
  if (lower.endsWith('.xlsx')) throw bad('This .xlsx file could not be read. Open it in Excel and save it again as .xlsx.');
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) return 'csv';
  throw bad('Upload an Excel (.xlsx) or CSV (.csv) file.');
}

/**
 * Some tools write a sheet's data-table link as an absolute path ("/xl/tables/table1.xml"), which the
 * Excel reader cannot follow. Making those links relative ("../tables/table1.xml") fixes the file.
 */
async function repairTableLinks(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  let changed = false;
  for (const name of Object.keys(zip.files)) {
    if (!/^xl\/worksheets\/_rels\/.+\.rels$/.test(name)) continue;
    const xml = await zip.file(name).async('string');
    const fixed = xml.replace(/Target="\/xl\/([^"]+)"/g, 'Target="../$1"');
    if (fixed !== xml) { zip.file(name, fixed); changed = true; }
  }
  return changed ? zip.generateAsync({ type: 'nodebuffer' }) : null;
}

async function loadWorkbook(buffer) {
  const attempt = async (data) => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(data);
    return workbook;
  };
  try {
    return await attempt(buffer);
  } catch {
    try {
      const repaired = await repairTableLinks(buffer);
      if (repaired) return await attempt(repaired);
    } catch { /* fall through to the friendly message */ }
    throw bad('This Excel file could not be read. Save it again as .xlsx and retry.');
  }
}

function sheetRows(sheet) {
  const rows = [];
  const sheetValues = sheet.getSheetValues();
  const width = sheet.actualColumnCount;
  for (let rowNumber = 1; rowNumber < sheetValues.length; rowNumber += 1) {
    const rowValues = sheetValues[rowNumber];
    if (!rowValues) continue;
    const cells = [];
    for (let c = 1; c <= width; c += 1) cells.push(cellText(rowValues[c]));
    rows.push(cells);
  }
  return rows;
}

async function readXlsx(buffer) {
  const workbook = await loadWorkbook(buffer);
  const sheet = workbook.worksheets.find((candidate) => candidate.actualRowCount > 0);
  if (!sheet) throw bad('The Excel file has no data.');
  return sheetRows(sheet);
}

/** The TrackMaster master workbook has two named sheets; any other workbook is read from its first sheet. */
async function readMasterWorkbook(buffer) {
  const workbook = await loadWorkbook(buffer);
  const names = workbook.worksheets.map((sheet) => sheet.name);
  if (!looksLikeMaster(names)) return null;
  return Object.fromEntries(workbook.worksheets.map((sheet) => [sheet.name, sheetRows(sheet)]));
}

function readCsv(buffer) {
  try {
    return parseCsv(buffer, { bom: true, relax_column_count: true, skip_empty_lines: true, trim: true, relax_quotes: true });
  } catch (error) {
    throw bad(`The CSV file could not be read: ${error.message}`);
  }
}

/** Returns the header row and the data rows as arrays aligned to the headers. */
export async function parseUpload(buffer, fileName) {
  if (!buffer?.length) throw bad('The file is empty.');
  if (buffer.length > MAX_BYTES) throw bad('The file is larger than 8 MB. Split it into smaller files.');

  const type = detectType(buffer, fileName);
  if (type === 'xlsx') {
    const sheets = await readMasterWorkbook(buffer);
    if (sheets) {
      const master = buildMasterUpload(sheets);
      if (master.rows.length > MAX_ROWS) throw bad(`The master sheet has ${master.rows.length} rows. Import at most ${MAX_ROWS} at a time.`);
      return master;
    }
  }
  const all = type === 'xlsx' ? await readXlsx(buffer) : readCsv(buffer);
  const nonEmpty = all.filter((row) => row.some((cell) => String(cell ?? '').trim() !== ''));
  if (nonEmpty.length < 2) throw bad('The file needs a header row and at least one data row.');

  const width = Math.max(...nonEmpty.map((row) => row.length));
  const seen = new Map();
  const headers = Array.from({ length: width }, (_, i) => {
    const raw = String(nonEmpty[0][i] ?? '').trim() || `Column ${i + 1}`;
    const count = (seen.get(raw) ?? 0) + 1;
    seen.set(raw, count);
    return count > 1 ? `${raw} (${count})` : raw;
  });

  const data = nonEmpty.slice(1);
  if (data.length > MAX_ROWS) throw bad(`The file has ${data.length} rows. Import at most ${MAX_ROWS} at a time.`);

  return {
    type,
    headers,
    rows: data.map((row, index) => ({ n: index + 2, cells: headers.map((_, i) => String(row[i] ?? '').trim()) })),
  };
}
