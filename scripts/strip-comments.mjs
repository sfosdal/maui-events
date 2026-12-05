import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { pathToFileURL } from 'node:url';

const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const LICENSE = /copyright|licen[cs]ed under|@license|@preserve/i;

export function jsComments(src) {
  const out = [];
  const stack = [];
  let i = 0;
  let prev = 'punct';
  let prevWord = '';
  let prevChar = '';
  const n = src.length;
  if (src.startsWith('#!')) { i = src.indexOf('\n'); if (i < 0) i = n; }
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      let j = src.indexOf('\n', i);
      if (j < 0) j = n;
      if (src[j - 1] === '\r') j--;
      out.push([i, j]);
      i = j;
      continue;
    }
    if (c === '/' && d === '*') {
      const j = src.indexOf('*/', i + 2);
      if (j < 0) throw new Error(`unterminated block comment at ${i}`);
      out.push([i, j + 2]);
      i = j + 2;
      continue;
    }
    if (c === '\'' || c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== c) {
        if (src[j] === '\\') j++;
        else if (src[j] === '\n') throw new Error(`unterminated string at ${i}`);
        j++;
      }
      i = j + 1;
      prev = 'value';
      continue;
    }
    if (c === '`') {
      i = scanTemplate(src, i + 1, stack);
      prev = 'value';
      continue;
    }
    if (c === '}' && stack.length && stack[stack.length - 1] === 0) {
      stack.pop();
      i = scanTemplate(src, i + 1, stack);
      prev = 'value';
      continue;
    }
    if (c === '/') {
      const regexAllowed = prev === 'punct' ? !(prevChar === ')' || prevChar === ']' || prevChar === '}')
        : prev === 'word' ? KEYWORDS_BEFORE_REGEX.has(prevWord) : false;
      if (regexAllowed) {
        let j = i + 1;
        let inClass = false;
        while (j < n) {
          const r = src[j];
          if (r === '\\') { j += 2; continue; }
          if (r === '\n') throw new Error(`unterminated regex at ${i}`);
          if (inClass) { if (r === ']') inClass = false; }
          else if (r === '[') inClass = true;
          else if (r === '/') break;
          j++;
        }
        j++;
        while (j < n && /[a-z]/i.test(src[j])) j++;
        i = j;
        prev = 'value';
        continue;
      }
      prev = 'punct'; prevChar = '/';
      i++;
      continue;
    }
    if (/[A-Za-z_$\u0080-￿]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w$\u0080-￿]/.test(src[j])) j++;
      prevWord = src.slice(i, j);
      prev = 'word';
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(d || ''))) {
      let j = i + 1;
      while (j < n && /[\w.]/.test(src[j])) j++;
      prev = 'value';
      i = j;
      continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '{') { if (stack.length) stack[stack.length - 1]++; }
    else if (c === '}') { if (stack.length) stack[stack.length - 1]--; }
    if ((c === '+' || c === '-') && d === c) {
      i += 2;
      continue;
    }
    prev = 'punct'; prevChar = c;
    i++;
  }
  return out;
}

function scanTemplate(src, i, stack) {
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '`') return i + 1;
    if (c === '$' && src[i + 1] === '{') { stack.push(0); return i + 2; }
    i++;
  }
  throw new Error('unterminated template literal');
}

export function cssComments(src) {
  const out = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '\'' || c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') { if (src[j] === '\\') j++; j++; }
      i = j + 1;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const j = src.indexOf('*/', i + 2);
      if (j < 0) throw new Error(`unterminated CSS comment at ${i}`);
      out.push([i, j + 2]);
      i = j + 2;
      continue;
    }
    i++;
  }
  return out;
}

function keepLicense(src, ranges) {
  const keep = new Set();
  ranges.forEach((r, k) => {
    const text = src.slice(r[0], r[1]);
    if (text.startsWith('/*!') || /@license|@preserve/i.test(text)) keep.add(k);
  });
  let k = 0;
  let end = 0;
  const group = [];
  while (k < ranges.length && /^\s*$/.test(src.slice(end, ranges[k][0]))) { group.push(k); end = ranges[k][1]; k++; }
  if (group.some((g) => LICENSE.test(src.slice(ranges[g][0], ranges[g][1])))) group.forEach((g) => keep.add(g));
  return ranges.filter((_, k2) => !keep.has(k2));
}

export function cut(src, ranges, sep = true) {
  if (!ranges.length) return src;
  let res = '';
  let pos = 0;
  for (const [a0, b0] of ranges) {
    let a = a0;
    let b = b0;
    const lineStart = src.lastIndexOf('\n', a - 1) + 1;
    let lineEnd = src.indexOf('\n', b);
    if (lineEnd < 0) lineEnd = src.length;
    const before = src.slice(Math.max(lineStart, pos), a);
    const after = src.slice(b, lineEnd);
    const comment = src.slice(a, b);
    if (/^\s*$/.test(before) && /^\s*$/.test(after) && lineStart >= pos) {
      a = lineStart;
      b = lineEnd < src.length ? lineEnd + 1 : lineEnd;
      res += src.slice(pos, a);
      pos = b;
      continue;
    }
    if (/^\s*$/.test(after)) {
      const trimmed = before.replace(/\s+$/, '');
      a = Math.max(lineStart, pos) + trimmed.length;
      if (a < pos) a = pos;
      res += src.slice(pos, a);
      pos = b;
      continue;
    }
    if (/^\s*$/.test(before) || /[ \t]$/.test(before)) while (b < lineEnd && (src[b] === ' ' || src[b] === '\t')) b++;
    res += src.slice(pos, a);
    const left = res.slice(-1);
    const right = src[b] || '';
    if (comment.includes('\n') && sep) res += '\n';
    else if (sep && /[\w$]/.test(left) && /[\w$]/.test(right)) res += ' ';
    pos = b;
  }
  res += src.slice(pos);
  return res;
}

export function stripJs(src, { license = true } = {}) {
  const ranges = jsComments(src);
  return cut(src, license ? keepLicense(src, ranges) : ranges);
}

export function stripCss(src, { license = true } = {}) {
  const ranges = cssComments(src);
  return cut(src, license ? keepLicense(src, ranges) : ranges);
}

const RAW = new Set(['script', 'style', 'textarea', 'title']);
const JS_TYPES = /^(|text\/javascript|application\/javascript|module|text\/ecmascript|application\/ld\+json|application\/json|importmap)$/i;

export function htmlComments(src) {
  const ranges = [];
  const inner = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) break;
    if (src.startsWith('<!--', lt)) {
      const j = src.indexOf('-->', lt + 4);
      if (j < 0) throw new Error(`unterminated HTML comment at ${lt}`);
      ranges.push([lt, j + 3]);
      i = j + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const j = src.indexOf(']]>', lt);
      i = j < 0 ? n : j + 3;
      continue;
    }
    const m = /^<([A-Za-z][\w:-]*)/.exec(src.slice(lt, lt + 40));
    if (!m) { i = lt + 1; continue; }
    let j = lt + m[0].length;
    while (j < n && src[j] !== '>') {
      if (src[j] === '"' || src[j] === '\'') { const q = src.indexOf(src[j], j + 1); j = q < 0 ? n : q; }
      j++;
    }
    const tagEnd = j + 1;
    const name = m[1].toLowerCase();
    if (RAW.has(name) && src[j - 1] !== '/') {
      const close = src.toLowerCase().indexOf(`</${name}`, tagEnd);
      const end = close < 0 ? n : close;
      if (name === 'script' || name === 'style') {
        const tag = src.slice(lt, tagEnd);
        const type = (/\stype\s*=\s*["']?([^"'\s>]*)/i.exec(tag) || [, ''])[1];
        const body = src.slice(tagEnd, end);
        if (name === 'style') inner.push({ a: tagEnd, b: end, kind: 'css', body });
        else if (JS_TYPES.test(type) && !/\ssrc\s*=/i.test(tag)) inner.push({ a: tagEnd, b: end, kind: 'js', body });
      }
      i = end;
      continue;
    }
    i = tagEnd;
  }
  return { ranges, inner };
}

export function stripHtml(src) {
  const { ranges, inner } = htmlComments(src);
  const pieces = [];
  for (const r of ranges) pieces.push({ a: r[0], b: r[1], text: null });
  for (const b of inner) {
    const stripped = b.kind === 'css' ? stripCss(b.body) : stripJs(b.body);
    if (stripped !== b.body) pieces.push({ a: b.a, b: b.b, text: stripped });
  }
  pieces.sort((x, y) => x.a - y.a);
  let res = '';
  let pos = 0;
  const marks = [];
  for (const p of pieces) {
    if (p.text === null) { marks.push(p); continue; }
    res += cut(src.slice(pos, p.a), marks.splice(0).map((m) => [m.a - pos, m.b - pos]), false);
    res += p.text;
    pos = p.b;
  }
  res += cut(src.slice(pos), marks.map((m) => [m.a - pos, m.b - pos]), false);
  return res;
}

const KIND = { '.html': 'html', '.htm': 'html', '.svg': 'html', '.xml': 'html', '.js': 'js', '.mjs': 'js', '.css': 'css' };

export function stripText(path, src) {
  const kind = KIND[extname(path).toLowerCase()];
  if (kind === 'html') return stripHtml(src);
  if (kind === 'js') return stripJs(src);
  if (kind === 'css') return stripCss(src);
  return src;
}

export function remaining(path, src) {
  const kind = KIND[extname(path).toLowerCase()];
  if (kind === 'js') return keepLicense(src, jsComments(src)).length;
  if (kind === 'css') return keepLicense(src, cssComments(src)).length;
  if (kind === 'html') {
    const { ranges, inner } = htmlComments(src);
    return ranges.length + inner.reduce((s, b) => s + (b.kind === 'css' ? keepLicense(b.body, cssComments(b.body)) : keepLicense(b.body, jsComments(b.body))).length, 0);
  }
  return 0;
}

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, files);
    else if (KIND[extname(p).toLowerCase()]) files.push(p);
  }
  return files;
}

export function stripDir(dir) {
  const report = { files: 0, changed: 0, removedBytes: 0, left: [] };
  for (const p of walk(dir)) {
    report.files++;
    const src = readFileSync(p, 'utf8');
    const out = stripText(p, src);
    if (out !== src) { writeFileSync(p, out); report.changed++; report.removedBytes += src.length - out.length; }
    const left = remaining(p, out);
    if (left) report.left.push(`${p}: ${left}`);
  }
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const dir = process.argv[2] || 'site';
  let r;
  try { r = stripDir(dir); } catch (e) { console.error(`strip-comments: ${e.message}`); process.exit(1); }
  console.log(`strip-comments: ${r.files} files read, ${r.changed} changed, ${r.removedBytes} characters of comments removed`);
  if (r.left.length) { console.error(`strip-comments: comments still in:\n${r.left.join('\n')}`); process.exit(1); }
}
