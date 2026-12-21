/**
 * A1: text extraction from paste / uploaded files.
 * Supports: plain text, .txt, .pdf (text PDF), .docx. Size <= 10MB, pages <= 30.
 * Returns { text, meta } or throws Error with user-facing message.
 */
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 30;

function assertSize(buf){ if (buf.length > MAX_BYTES) throw new Error('File is too large (max 10 MB). Please upload a smaller file.'); }

async function parseBuffer(buf, filename='upload.txt'){
  assertSize(buf);
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.txt' || ext === '') {
    const text = buf.toString('utf8').replace(/\r\n/g,'\n');
    if (!text.trim()) throw new Error('The text file is empty. Paste or upload a request with content.');
    return { text, meta: { type:'txt', pages:1, name:filename } };
  }
  if (ext === '.pdf') return parsePdf(buf, filename);
  if (ext === '.docx') return parseDocx(buf, filename);
  throw new Error(`Unsupported file type "${ext}". Please upload a .txt, .pdf, or .docx file.`);
}

async function parsePdf(buf, filename){
  // Use pdf-parse if available, else try to extract via a small built-in heuristic? Better use python pypdf available.
  // We'll shell out to python for reliability (python is installed).
  const { spawnSync } = require('child_process');
  const tmp = path.join(process.cwd(), 'data', `_tmp_${Date.now()}.pdf`);
  fs.mkdirSync(path.dirname(tmp), {recursive:true});
  fs.writeFileSync(tmp, buf);
  const code = `
import sys, json
from pypdf import PdfReader
try:
    r = PdfReader(sys.argv[1])
    if getattr(r,'is_encrypted',False):
        try: r.decrypt('')
        except Exception:
            print(json.dumps({"error":"This PDF is locked/password-protected. Please upload an unlocked PDF."}))
            sys.exit(0)
    n = len(r.pages)
    if n > ${MAX_PAGES}:
        print(json.dumps({"error":"This PDF has too many pages (max ${MAX_PAGES}). Please upload a shorter document."}))
        sys.exit(0)
    parts=[]
    for i,p in enumerate(r.pages):
        t = p.extract_text() or ''
        parts.append(t)
    text = "\\n".join(parts).strip()
    if not text:
        print(json.dumps({"error":"This PDF appears to be scanned or image-only, so no text could be read. Please paste the text or upload a text-based PDF/DOCX."}))
        sys.exit(0)
    print(json.dumps({"text":text, "pages":n}))
except Exception as e:
    msg = str(e)
    if 'encrypt' in msg.lower() or 'password' in msg.lower():
        print(json.dumps({"error":"This PDF is locked/password-protected. Please upload an unlocked PDF."}))
    else:
        print(json.dumps({"error":"Could not read this PDF. It may be corrupted or scanned. Please paste the text or upload a valid text-based PDF."}))
`;
  const r = spawnSync('python', ['-c', code, tmp], { encoding:'utf8', maxBuffer: 20*1024*1024 });
  try { fs.unlinkSync(tmp); } catch {}
  let out;
  try { out = JSON.parse((r.stdout||'').trim()); } catch { throw new Error('Could not read this PDF. It may be corrupted. Please paste the text or upload a valid PDF.'); }
  if (out.error) throw new Error(out.error);
  return { text: out.text.replace(/\r\n/g,'\n'), meta: { type:'pdf', pages: out.pages, name: filename } };
}

async function parseDocx(buf, filename){
  // Minimal DOCX extraction: docx is a zip with word/document.xml
  const { spawnSync } = require('child_process');
  const tmp = path.join(process.cwd(), 'data', `_tmp_${Date.now()}.docx`);
  fs.mkdirSync(path.dirname(tmp), {recursive:true});
  fs.writeFileSync(tmp, buf);
  const code = `
import sys, json, zipfile, re
try:
    with zipfile.ZipFile(sys.argv[1]) as z:
        names = z.namelist()
        if 'word/document.xml' not in names:
            print(json.dumps({"error":"This DOCX file appears invalid or corrupted (missing document content)."}))
            sys.exit(0)
        xml = z.read('word/document.xml').decode('utf-8', errors='ignore')
    # paragraphs
    paras = re.split(r'<w:p[ >]', xml)
    texts = []
    for p in paras[1:]:
        # get text runs
        runs = re.findall(r'<w:t[^>]*>(.*?)</w:t>', p, flags=re.DOTALL)
        if runs:
            line = ''.join(runs)
            line = line.replace('&amp;','&').replace('&lt;','<').replace('&gt;','>').replace('&quot;','"').replace('&#39;',"'")
            texts.append(line)
    text = "\\n".join(texts).strip()
    if not text:
        print(json.dumps({"error":"This DOCX appears to be empty or could not be read. Please paste the text or upload a different file."}))
        sys.exit(0)
    # rough page estimate not available; use 1
    print(json.dumps({"text":text, "pages":1}))
except zipfile.BadZipFile:
    print(json.dumps({"error":"This DOCX file is corrupted or not a valid DOCX. Please upload a valid .docx file."}))
except Exception as e:
    print(json.dumps({"error":"Could not read this DOCX file. It may be corrupted."}))
`;
  const r = spawnSync('python', ['-c', code, tmp], { encoding:'utf8', maxBuffer: 20*1024*1024 });
  try { fs.unlinkSync(tmp); } catch {}
  let out;
  try { out = JSON.parse((r.stdout||'').trim()); } catch { throw new Error('Could not read this DOCX file. It may be corrupted.'); }
  if (out.error) throw new Error(out.error);
  if (out.pages > MAX_PAGES) throw new Error(`This document is too long (max ${MAX_PAGES} pages).`);
  return { text: out.text.replace(/\r\n/g,'\n'), meta: { type:'docx', pages: out.pages, name: filename } };
}

module.exports = { parseBuffer, MAX_BYTES, MAX_PAGES };
