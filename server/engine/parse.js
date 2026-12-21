/**
 * A1: text extraction from paste / uploaded files.
 * Supports: plain text, .txt, .pdf (text PDF), .docx. Size <= 10MB, pages <= 30.
 * Pure Node dependencies only (pdfjs-dist, mammoth) so it works on any
 * Node deployment with no Python/system packages.
 * Returns { text, meta } where meta.positions records page (PDF) or
 * paragraph (DOCX/TXT) character offsets into `text`.
 */
const mammoth = require('mammoth');

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 30;
const WORDS_PER_PAGE = 500; // DOCX has no fixed pagination; estimate for the limit

function assertSize(buf) {
  if (buf.length > MAX_BYTES) throw new Error('File is too large (max 10 MB). Please upload a smaller file.');
}

function paragraphPositions(text) {
  const positions = [];
  let start = 0;
  text.split('\n').forEach((part, i) => {
    positions.push({ paragraph: i + 1, start, end: start + part.length });
    start += part.length + 1;
  });
  return positions;
}

async function parseBuffer(buf, filename = 'upload.txt') {
  assertSize(buf);
  const ext = (filename.match(/\.[^.]+$/) || [''])[0].toLowerCase();
  if (ext === '.txt' || ext === '') {
    const text = buf.toString('utf8').replace(/\r\n/g, '\n');
    if (!text.trim()) throw new Error('The text file is empty. Paste or upload a request with content.');
    return { text, meta: { type: 'txt', pages: 1, name: filename, positions: paragraphPositions(text) } };
  }
  if (ext === '.pdf') return parsePdf(buf, filename);
  if (ext === '.docx') return parseDocx(buf, filename);
  throw new Error(`Unsupported file type "${ext}". Please upload a .txt, .pdf, or .docx file.`);
}

async function parsePdf(buf, filename) {
  let pdfjs;
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch (e) {
    throw new Error('Could not read this PDF. It may be corrupted or scanned. Please paste the text or upload a valid text-based PDF.');
  }
  let doc;
  try {
    const path = require('path');
    const standardFontDataUrl = path.join(__dirname, '..', '..', 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/';
    doc = await pdfjs.getDocument({ data: new Uint8Array(buf), standardFontDataUrl }).promise;
  } catch (e) {
    if (e && (e.name === 'PasswordException' || /password|encrypt/i.test(String(e.message || e)))) {
      throw new Error('This PDF is locked/password-protected. Please upload an unlocked PDF.');
    }
    throw new Error('Could not read this PDF. It may be corrupted or scanned. Please paste the text or upload a valid text-based PDF.');
  }
  const pages = doc.numPages;
  if (pages > MAX_PAGES) {
    throw new Error(`This PDF has too many pages (max ${MAX_PAGES}). Please upload a shorter document.`);
  }
  const positions = [];
  let text = '';
  for (let n = 1; n <= pages; n++) {
    const page = await doc.getPage(n);
    const tc = await page.getTextContent();
    let lastY;
    let pageText = '';
    for (const item of tc.items) {
      if (!('str' in item)) continue;
      if (lastY !== undefined && Math.abs(item.transform[5] - lastY) > 2) pageText += '\n';
      pageText += item.str;
      lastY = item.transform[5];
    }
    pageText = pageText.trim();
    if (n > 1) text += '\n';
    const start = text.length;
    text += pageText;
    positions.push({ page: n, start, end: text.length });
  }
  text = text.replace(/\r\n/g, '\n');
  if (!text.trim()) {
    throw new Error('This PDF appears to be scanned or image-only, so no text could be read. Please paste the text or upload a text-based PDF/DOCX.');
  }
  return { text, meta: { type: 'pdf', pages, name: filename, positions } };
}

async function parseDocx(buf, filename) {
  let result;
  try {
    result = await mammoth.extractRawText({ buffer: buf });
  } catch (e) {
    throw new Error('This DOCX file is corrupted or not a valid DOCX. Please upload a valid .docx file.');
  }
  const text = (result.value || '').replace(/\r\n/g, '\n').trim();
  if (!text) {
    throw new Error('This DOCX appears to be empty or could not be read. Please paste the text or upload a different file.');
  }
  const words = text.split(/\s+/).filter(Boolean).length;
  const estPages = Math.max(1, Math.ceil(words / WORDS_PER_PAGE));
  if (estPages > MAX_PAGES) {
    throw new Error(`This document is too long (max ${MAX_PAGES} pages). Please upload a shorter document.`);
  }
  return { text, meta: { type: 'docx', pages: estPages, name: filename, positions: paragraphPositions(text) } };
}

module.exports = { parseBuffer, MAX_BYTES, MAX_PAGES };
