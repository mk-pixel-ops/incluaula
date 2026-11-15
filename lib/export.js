// Generadores de documentos sin dependencias: TXT, Markdown, Word (.docx) y PDF.
'use strict';
const zlib = require('node:zlib');

// ---------- utilidades ----------
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clean = (t) => String(t).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

// ZIP mínimo (método deflate) para armar el .docx
function zip(files) {
  const parts = []; const central = []; let offset = 0;
  const now = new Date(); const dtime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const ddate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const [name, content] of files) {
    const data = Buffer.from(content, 'utf8'); const comp = zlib.deflateRawSync(data); const nm = Buffer.from(name, 'utf8'); const crc = crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8); lh.writeUInt16LE(dtime, 10); lh.writeUInt16LE(ddate, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, nm, comp);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt16LE(dtime, 12); ch.writeUInt16LE(ddate, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, nm); offset += lh.length + nm.length + comp.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

// ---------- modelo -> bloques ----------
// model: { title, course, teacher, date, notes[], ideas:{auto, items[]}|null, marks:[{t,label,text}]|null, segments:[{t,text,edited}]|null, footer }
function blocks(m) {
  const b = [{ k: 'title', t: m.title }, { k: 'meta', t: `${m.course} · Docente: ${m.teacher}` }, { k: 'meta', t: `Fecha: ${m.date}` }];
  (m.notes || []).forEach((n) => b.push({ k: 'note', t: n }));
  if (m.ideas && m.ideas.items.length) { b.push({ k: 'h', t: m.ideas.auto ? 'Ideas principales (resumen automático, sin revisión del docente)' : 'Ideas principales (revisadas por el docente)' }); m.ideas.items.forEach((t, i) => b.push({ k: 'p', t: `${i + 1}. ${t}` })); }
  if (m.terms && m.terms.length) { b.push({ k: 'h', t: 'Glosario de la clase' }); m.terms.forEach((x) => b.push({ k: 'p', t: `${x.term}: ${x.definition}` })); }
  if (m.marks && m.marks.length) { b.push({ k: 'h', t: 'Mis frases marcadas' }); m.marks.forEach((x) => b.push({ k: 'seg', t: `[${x.t}] (${x.label}) ${x.text}` })); }
  if (m.segments) { b.push({ k: 'h', t: 'Transcripción' }); m.segments.forEach((s) => b.push({ k: 'seg', t: `[${s.t}] ${s.text}${s.edited ? ' (corregido por el docente)' : ''}` })); }
  if (m.footer) b.push({ k: 'note', t: m.footer });
  return b;
}

// ---------- TXT y Markdown ----------
function toTxt(m) {
  const out = [];
  for (const x of blocks(m)) { if (x.k === 'title') out.push(`INCLUAULA · ${x.t}`); else if (x.k === 'h') out.push('', x.t.toUpperCase()); else out.push(x.t); if (x.k === 'meta' || x.k === 'note') continue; }
  return Buffer.from(out.join('\n') + '\n', 'utf8');
}
function toMd(m) {
  const out = [];
  for (const x of blocks(m)) {
    if (x.k === 'title') out.push(`# ${x.t}`, ''); else if (x.k === 'meta') out.push(`**${x.t}**  `); else if (x.k === 'h') out.push('', `## ${x.t}`, '');
    else if (x.k === 'note') out.push('', `> ${x.t}`, ''); else if (x.k === 'seg') out.push(`- ${x.t}`); else out.push(x.t, '');
  }
  return Buffer.from(out.join('\n') + '\n', 'utf8');
}

// ---------- DOCX ----------
function toDocx(m) {
  const run = (t, o = {}) => `<w:r><w:rPr>${o.b ? '<w:b/>' : ''}${o.i ? '<w:i/>' : ''}${o.c ? `<w:color w:val="${o.c}"/>` : ''}${o.sz ? `<w:sz w:val="${o.sz}"/>` : ''}</w:rPr><w:t xml:space="preserve">${esc(clean(t))}</w:t></w:r>`;
  const para = (inner, ppr = '') => `<w:p><w:pPr>${ppr}</w:pPr>${inner}</w:p>`;
  const body = blocks(m).map((x) => {
    if (x.k === 'title') return para(run(x.t, { b: 1, sz: 40, c: '0F4C69' }), '<w:spacing w:after="80"/>');
    if (x.k === 'meta') return para(run(x.t, { c: '4F6670', sz: 21 }), '<w:spacing w:after="20"/>');
    if (x.k === 'h') return para(run(x.t, { b: 1, sz: 28, c: '0F4C69' }), '<w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="2" w:color="5FB8BC"/></w:pBdr><w:spacing w:before="320" w:after="120"/>');
    if (x.k === 'note') return para(run(x.t, { i: 1, c: '4F6670', sz: 19 }), '<w:spacing w:before="120" w:after="120"/>');
    if (x.k === 'seg') { const mm = /^(\[[^\]]+\])\s(.*)$/s.exec(x.t); return para(mm ? run(mm[1] + ' ', { b: 1, c: '166B8E', sz: 20 }) + run(mm[2], { sz: 22 }) : run(x.t, { sz: 22 }), '<w:spacing w:after="80" w:line="300" w:lineRule="auto"/>'); }
    return para(run(x.t, { sz: 22 }), '<w:spacing w:after="100" w:line="300" w:lineRule="auto"/>');
  }).join('');
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1300" w:bottom="1300" w:left="1300" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const footer = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:color w:val="7A8C90"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">IncluAula · Página </w:t></w:r><w:r><w:rPr><w:color w:val="7A8C90"/><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:lang w:val="es-PE"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;
  return zip([
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
    ['docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(m.title)}</dc:title><dc:creator>IncluAula</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created></cp:coreProperties>`],
    ['word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['word/document.xml', doc], ['word/footer1.xml', footer], ['word/styles.xml', styles],
  ]);
}

// ---------- PDF ----------
const HW = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const CP1252 = { '—': 0x97, '–': 0x96, '“': 0x93, '”': 0x94, '‘': 0x91, '’': 0x92, '•': 0x95, '…': 0x85, '€': 0x80, '·': 0xB7, '→': 0x2D, '«': 0xAB, '»': 0xBB };
function enc(str) {
  const out = [];
  for (const ch of clean(str).normalize('NFC')) { const c = ch.codePointAt(0); if (c === 9) out.push(32); else if (c >= 32 && c < 127) out.push(c); else if (c >= 160 && c <= 255) out.push(c); else if (CP1252[ch]) out.push(CP1252[ch]); else out.push(63); }
  return out;
}
const cw = (c, bold) => { const w = c >= 32 && c < 127 ? HW[c - 32] : c >= 192 && c <= 255 ? 556 : c === 0xBF || c === 0xA1 ? 611 : 556; return (bold ? w * 1.06 : w) / 1000; };
function wrap(bytes, size, maxW, bold) {
  const lines = []; let line = []; let w = 0; let lastSp = -1; let wAtSp = 0;
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i]; const cwid = cw(c, bold) * size;
    if (c === 32) { lastSp = line.length; wAtSp = w; }
    if (w + cwid > maxW && line.length) {
      if (lastSp > 0) { lines.push(line.slice(0, lastSp)); line = line.slice(lastSp + 1); w = line.reduce((a, x) => a + cw(x, bold) * size, 0); }
      else { lines.push(line); line = []; w = 0; }
      lastSp = -1;
    }
    line.push(c); w += cwid;
  }
  if (line.length || !lines.length) lines.push(line);
  return lines;
}
const pdfStr = (bytes) => '(' + bytes.map((c) => (c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : c < 32 || c > 126 ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c))).join('') + ')';

function toPdf(m) {
  const PW = 595, PH = 842, M = 56, TW = PW - 2 * M; const pages = []; let cur = []; let y = PH - M;
  const newPage = () => { pages.push(cur); cur = []; y = PH - M; };
  const put = (font, size, x, text, color) => cur.push(`${color || '0.07 0.15 0.18'} rg BT /${font} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td ${pdfStr(text)} Tj ET`);
  const text = (t, o) => {
    const size = o.size, lead = o.lead || size * 1.4, bold = !!o.bold; const lines = wrap(enc(t), size, TW - (o.indent || 0), bold);
    for (let i = 0; i < lines.length; i++) { if (y - lead < M + 20) newPage(); y -= lead; put(bold ? 'F2' : o.italic ? 'F3' : 'F1', size, M + (o.indent || 0) + (i > 0 ? (o.hang || 0) : 0), lines[i], o.color); }
    y -= o.after || 0;
  };
  for (const x of blocks(m)) {
    if (x.k === 'title') text(x.t, { size: 20, bold: true, color: '0.06 0.30 0.41', after: 4 });
    else if (x.k === 'meta') text(x.t, { size: 10, color: '0.31 0.40 0.44' });
    else if (x.k === 'h') { if (y < 150) newPage(); y -= 10; text(x.t, { size: 13, bold: true, color: '0.06 0.30 0.41', after: 2 }); cur.push(`0.37 0.72 0.74 RG 0.8 w ${M} ${(y + 2).toFixed(1)} m ${PW - M} ${(y + 2).toFixed(1)} l S`); y -= 4; }
    else if (x.k === 'note') { y -= 4; text(x.t, { size: 9, italic: true, color: '0.31 0.40 0.44', after: 4 }); }
    else if (x.k === 'seg') text(x.t, { size: 10.5, lead: 14.5, hang: 22, after: 3 });
    else text(x.t, { size: 10.5, lead: 14.5, after: 5 });
  }
  pages.push(cur);
  const objs = []; const add = (s) => { objs.push(s); return objs.length; };
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const f3 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>');
  const pagesIdx = objs.length + 1 + pages.length * 2; // se calcula abajo
  const pageIds = []; const contentIds = [];
  pages.forEach((p, i) => {
    const foot = `0.48 0.55 0.56 rg BT /F1 8.5 Tf ${PW / 2 - 50} 30 Td ${pdfStr(enc(`IncluAula · Página ${i + 1} de ${pages.length}`))} Tj ET`;
    const data = zlib.deflateSync(Buffer.from(p.join('\n') + '\n' + foot, 'latin1'));
    contentIds.push(add({ stream: data }));
    pageIds.push(add(null));
  });
  const pagesObj = add(`<< /Type /Pages /Kids [${pageIds.map((i) => i + ' 0 R').join(' ')}] /Count ${pages.length} >>`);
  pageIds.forEach((id, i) => { objs[id - 1] = `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R >> >> /Contents ${contentIds[i]} 0 R >>`; });
  const cat = add(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  const info = add(`<< /Title ${pdfStr(enc(m.title))} /Producer (IncluAula) >>`);
  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')]; const offs = []; let pos = chunks[0].length;
  objs.forEach((o, i) => {
    let b;
    if (o && o.stream) b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n<< /Length ${o.stream.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), o.stream, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
    else b = Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, 'latin1');
    offs.push(pos); pos += b.length; chunks.push(b);
  });
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  xref += `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(chunks);
}

const FORMATS = {
  txt: { ext: 'txt', mime: 'text/plain; charset=utf-8', build: toTxt },
  md: { ext: 'md', mime: 'text/markdown; charset=utf-8', build: toMd },
  docx: { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', build: toDocx },
  pdf: { ext: 'pdf', mime: 'application/pdf', build: toPdf },
};
module.exports = { FORMATS, zip, crc32 };
