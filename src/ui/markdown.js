/**
 * Markdown & Syntax Highlighting Engine for CodeQ
 * Uses Marked + Highlight.js with interactive code blocks and copy buttons.
 *
 * Security: marked does NOT sanitise its output, and renderMarkdown() output
 * is assigned via innerHTML (streamed/stored AI answers in src/main.js), so
 * raw HTML in an answer used to execute as-is (<img onerror>, <script>, …)
 * and links/images could carry javascript:/data:text/html URLs.
 * Defence in depth, no extra dependency:
 *   1. The link/image renderers reject non-allowlisted URL schemes.
 *   2. The full HTML output is passed through sanitizeHtml(), an allowlist
 *      sanitiser that re-serialises only known-safe tags/attributes (with
 *      attribute values entity-decoded then re-escaped) and drops dangerous
 *      elements together with their contents.
 */

import { marked } from 'marked';
import hljs from 'highlight.js';

// Configure Marked options
marked.setOptions({
  gfm: true,
  breaks: true,
});

/**
 * Escapes HTML characters
 */
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/* ------------------------------------------------------------------ */
/* URL scheme allowlist                                                */
/* ------------------------------------------------------------------ */

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':',
  tab: '\t', newline: '\n', sol: '/', bsol: '\\',
};

/** Decodes numeric/named HTML entities (one pass, as a browser would). */
function decodeEntities(value) {
  return String(value).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);?/g, (match, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named === undefined ? match : named;
  });
}

/**
 * Normalises a URL the way a browser would before scheme dispatch:
 * entities decoded, tab/newline removed everywhere, leading/trailing
 * C0 controls and spaces stripped. This defeats tricks such as
 * "java&#115;cript:", "&#x6a;avascript:" or " javascript:".
 */
function normaliseUrl(url) {
  return decodeEntities(url ?? '')
    .replace(/[\t\r\n]/g, '')
    .replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '');
}

const SAFE_LINK_SCHEMES = new Set(['http', 'https', 'mailto', 'tel']);
const SAFE_IMAGE_SCHEMES = new Set(['http', 'https']);
// Raster data: images only — never data:text/html or data:image/svg+xml.
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i;

/**
 * True only for http(s) (plus mailto:/tel: for links, raster data: for
 * images), protocol-relative and relative/fragment URLs. Everything else
 * (javascript:, vbscript:, data:text/html, file:, blob:, …) is rejected.
 */
export function isSafeUrl(url, { image = false } = {}) {
  const cleaned = normaliseUrl(url);
  if (!cleaned) return false;
  if (image && SAFE_DATA_IMAGE.test(cleaned)) return true;

  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(cleaned);
  if (!scheme) return true; // relative path, query, #fragment or //host
  return (image ? SAFE_IMAGE_SCHEMES : SAFE_LINK_SCHEMES).has(scheme[1].toLowerCase());
}

/* ------------------------------------------------------------------ */
/* Allowlist HTML sanitiser                                            */
/* ------------------------------------------------------------------ */

const ALLOWED_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'button', 'caption', 'cite', 'code',
  'col', 'colgroup', 'dd', 'del', 'details', 'div', 'dl', 'dt', 'em',
  'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i',
  'img', 'input', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 's', 'small',
  'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'th',
  'thead', 'tr', 'u', 'ul',
]);

const VOID_TAGS = new Set(['br', 'col', 'hr', 'img', 'input']);

// Dropped together with everything inside them.
const DROP_WITH_CONTENTS = new Set([
  'applet', 'base', 'embed', 'form', 'frame', 'frameset', 'iframe', 'link',
  'math', 'meta', 'noembed', 'noframes', 'noscript', 'object', 'plaintext',
  'script', 'select', 'style', 'svg', 'template', 'textarea', 'title', 'xmp',
]);

// Only classes our own renderer/highlighter emits survive; arbitrary
// classes could restyle/overlay the app UI.
const SAFE_CLASS_TOKEN = /^(?:hljs(?:-[a-z0-9_-]+)?|language-[a-z0-9_+-]+|code-block-(?:wrapper|header)|code-lang-badge|btn-copy-code|copy-label|copied|table-container|markdown-table|fas|fa-[a-z0-9-]+|[a-z]+_{1,2})$/;

function safeClass(value) {
  const tokens = decodeEntities(value).split(/\s+/).filter((t) => SAFE_CLASS_TOKEN.test(t));
  return tokens.length ? tokens.join(' ') : null;
}

/** Parses one tag starting at html[lt] === '<'. Returns null if it is text. */
function parseTag(html, lt) {
  const rest = html.slice(lt);
  if (rest.startsWith('<!--')) {
    const end = rest.indexOf('-->');
    return { comment: true, end: end === -1 ? html.length : lt + end + 3 };
  }
  if (rest.startsWith('<![CDATA[')) {
    const end = rest.indexOf(']]>');
    return { comment: true, end: end === -1 ? html.length : lt + end + 3 };
  }
  if (rest.startsWith('<!') || rest.startsWith('<?')) {
    const end = rest.indexOf('>');
    return { comment: true, end: end === -1 ? html.length : lt + end + 1 };
  }

  const head = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/.exec(rest);
  if (!head) return null;

  const attrs = new Map(); // first occurrence wins, as in browsers
  let i = lt + head[0].length;
  let selfClosing = false;

  while (i < html.length) {
    while (i < html.length && /[\s/]/.test(html[i])) {
      if (html[i] === '/' && html[i + 1] === '>') selfClosing = true;
      i += 1;
    }
    if (i >= html.length) break;
    if (html[i] === '>') {
      return { name: head[2].toLowerCase(), closing: head[1] === '/', selfClosing, attrs, end: i + 1 };
    }

    const nameMatch = /^[^\s/>=]+/.exec(html.slice(i));
    if (!nameMatch) { i += 1; continue; }
    const attrName = nameMatch[0].toLowerCase();
    i += nameMatch[0].length;

    while (i < html.length && /\s/.test(html[i])) i += 1;
    let attrValue = '';
    if (html[i] === '=') {
      i += 1;
      while (i < html.length && /\s/.test(html[i])) i += 1;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, i + 1);
        if (close === -1) return { comment: true, end: html.length }; // unterminated: drop rest
        attrValue = html.slice(i + 1, close);
        i = close + 1;
      } else {
        const valueMatch = /^[^\s>]*/.exec(html.slice(i));
        attrValue = valueMatch[0];
        i += valueMatch[0].length;
      }
    }
    if (!attrs.has(attrName)) attrs.set(attrName, attrValue);
  }
  return { comment: true, end: html.length }; // unterminated tag: drop rest
}

/** Builds the allowlisted attribute string for an allowed tag, or null to drop the tag. */
function sanitiseAttrs(name, attrs) {
  const get = (key) => (attrs.has(key) ? decodeEntities(attrs.get(key)) : null);
  const out = [];
  const push = (key, value) => { if (value !== null && value !== undefined) out.push(` ${key}="${escapeHtml(value)}"`); };

  if (['div', 'span', 'code', 'pre', 'i', 'button', 'table'].includes(name)) {
    const cls = attrs.has('class') ? safeClass(attrs.get('class')) : null;
    push('class', cls);
  }

  switch (name) {
    case 'a': {
      const href = get('href');
      if (href !== null && isSafeUrl(href)) {
        push('href', normaliseUrl(href));
        push('rel', 'noopener noreferrer');
        if (get('target') === '_blank') push('target', '_blank');
      }
      push('title', get('title'));
      break;
    }
    case 'img': {
      const src = get('src');
      if (src === null || !isSafeUrl(src, { image: true })) return null; // drop unsafe image
      push('src', normaliseUrl(src));
      push('alt', get('alt') ?? '');
      push('title', get('title'));
      for (const dim of ['width', 'height']) {
        const v = get(dim);
        if (v !== null && /^\d{1,5}$/.test(v)) push(dim, v);
      }
      break;
    }
    case 'input': {
      // GFM task-list checkboxes only.
      if ((get('type') ?? '').toLowerCase() !== 'checkbox') return null;
      if (attrs.has('checked')) out.push(' checked=""');
      out.push(' disabled=""', ' type="checkbox"');
      break;
    }
    case 'button': {
      push('type', 'button');
      const dataCode = get('data-code');
      // Only our encodeURIComponent() payload shape.
      if (dataCode !== null && /^[A-Za-z0-9\-_.!~*'()%]*$/.test(dataCode)) push('data-code', dataCode);
      push('title', get('title'));
      break;
    }
    case 'div': {
      const id = get('id');
      if (id !== null && /^code_[a-z0-9]+$/i.test(id)) push('id', id);
      break;
    }
    case 'th':
    case 'td': {
      const align = (get('align') ?? '').toLowerCase();
      if (['left', 'center', 'right'].includes(align)) push('align', align);
      for (const span of ['colspan', 'rowspan']) {
        const v = get(span);
        if (v !== null && /^[1-9]\d{0,2}$/.test(v)) push(span, v);
      }
      break;
    }
    case 'ol': {
      const start = get('start');
      if (start !== null && /^-?\d{1,6}$/.test(start)) push('start', start);
      break;
    }
    case 'col': {
      const span = get('span');
      if (span !== null && /^[1-9]\d{0,2}$/.test(span)) push('span', span);
      break;
    }
    case 'abbr':
      push('title', get('title'));
      break;
    case 'blockquote':
    case 'q': {
      const cite = get('cite');
      if (cite !== null && isSafeUrl(cite)) push('cite', normaliseUrl(cite));
      break;
    }
    default:
      break;
  }
  return out.join('');
}

/**
 * Sanitises an HTML string against the tag/attribute/URL allowlists above.
 * Unknown tags are unwrapped (text kept); dangerous elements are removed
 * with their contents; event handlers, style and every other attribute
 * not explicitly allowed are stripped. Output tags are balanced.
 */
export function sanitizeHtml(html) {
  const input = String(html ?? '');
  let out = '';
  let i = 0;
  const openStack = [];

  const closeThrough = (name) => {
    const idx = openStack.lastIndexOf(name);
    if (idx === -1) return;
    while (openStack.length > idx) out += `</${openStack.pop()}>`;
  };

  while (i < input.length) {
    const lt = input.indexOf('<', i);
    if (lt === -1) { out += input.slice(i); break; }
    out += input.slice(i, lt);

    const tag = parseTag(input, lt);
    if (!tag) { out += '&lt;'; i = lt + 1; continue; }
    i = tag.end;
    if (tag.comment) continue;

    const { name, closing, selfClosing, attrs } = tag;

    if (DROP_WITH_CONTENTS.has(name)) {
      if (!closing && !selfClosing && !VOID_TAGS.has(name)) {
        // Skip to the matching close tag (nesting-aware); EOF drops the rest.
        let depth = 1;
        while (i < input.length && depth > 0) {
          const next = input.indexOf('<', i);
          if (next === -1) { i = input.length; break; }
          const inner = parseTag(input, next);
          if (!inner) { i = next + 1; continue; }
          i = inner.end;
          if (inner.comment || inner.name !== name) continue;
          if (inner.closing) depth -= 1;
          else if (!inner.selfClosing) depth += 1;
        }
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(name)) continue; // unwrap: keep inner text

    if (closing) {
      if (!VOID_TAGS.has(name)) closeThrough(name);
      continue;
    }

    // Implicit closes so output stays well-nested.
    if (name === 'li' && openStack[openStack.length - 1] === 'li') closeThrough('li');
    if (name === 'p' && openStack[openStack.length - 1] === 'p') closeThrough('p');
    if ((name === 'td' || name === 'th') && ['td', 'th'].includes(openStack[openStack.length - 1])) {
      closeThrough(openStack[openStack.length - 1]);
    }
    if (name === 'tr') {
      if (['td', 'th'].includes(openStack[openStack.length - 1])) closeThrough(openStack[openStack.length - 1]);
      if (openStack[openStack.length - 1] === 'tr') closeThrough('tr');
    }

    const attrString = sanitiseAttrs(name, attrs);
    if (attrString === null) continue; // e.g. unsafe img / non-checkbox input

    out += `<${name}${attrString}>`;
    if (VOID_TAGS.has(name)) continue;
    if (selfClosing) { out += `</${name}>`; continue; }
    openStack.push(name);
  }

  while (openStack.length) out += `</${openStack.pop()}>`;
  return out;
}

/**
 * Custom renderer for Marked
 */
const renderer = {
  code({ text, lang }) {
    const validLang = lang && hljs.getLanguage(lang) ? lang : 'plaintext';
    let highlighted = '';

    try {
      if (validLang !== 'plaintext') {
        highlighted = hljs.highlight(text, { language: validLang }).value;
      } else {
        highlighted = escapeHtml(text);
      }
    } catch {
      highlighted = escapeHtml(text);
    }

    const codeId = 'code_' + Math.random().toString(36).substring(2, 9);
    const langDisplay = validLang.toUpperCase();

    return `
      <div class="code-block-wrapper" id="${codeId}">
        <div class="code-block-header">
          <span class="code-lang-badge"><i class="fas fa-terminal"></i> ${langDisplay}</span>
          <button type="button" class="btn-copy-code" data-code="${encodeURIComponent(text)}" title="نسخ الكود">
            <i class="fas fa-copy"></i>
            <span class="copy-label">نسخ الكود</span>
          </button>
        </div>
        <pre><code class="hljs language-${validLang}">${highlighted}</code></pre>
      </div>
    `;
  },

  table(token) {
    const header = token.header.map(cell => `<th>${marked.parseInline(cell.text)}</th>`).join('');
    const rows = token.rows.map(row => {
      const cells = row.map(cell => `<td>${marked.parseInline(cell.text)}</td>`).join('');
      return `<tr>${cells}</tr>`;
    }).join('');

    return `
      <div class="table-container">
        <table class="markdown-table">
          <thead><tr>${header}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  },

  link({ href, title, text }) {
    if (!isSafeUrl(href)) return text; // keep the label, drop the dangerous URL
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
    return `<a href="${escapeHtml(normaliseUrl(href))}"${titleAttr} target="_blank" rel="noopener noreferrer">${text}</a>`;
  },

  image({ href, title, text }) {
    if (!isSafeUrl(href, { image: true })) return escapeHtml(text ?? '');
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
    return `<img src="${escapeHtml(normaliseUrl(href))}" alt="${escapeHtml(text ?? '')}"${titleAttr}>`;
  },
};

marked.use({ renderer });

/**
 * Renders raw markdown into safe, highlighted HTML.
 * The marked output is allowlist-sanitised before it reaches innerHTML.
 * @param {string} markdownText
 * @returns {string} HTML string
 */
export function renderMarkdown(markdownText) {
  if (!markdownText) return '';
  return sanitizeHtml(marked.parse(markdownText));
}

/**
 * Attaches interactive copy event handlers to rendered code blocks in a container.
 * @param {HTMLElement} container
 */
export function attachCodeBlockListeners(container) {
  if (!container) return;

  const copyButtons = container.querySelectorAll('.btn-copy-code');
  copyButtons.forEach((btn) => {
    // Avoid double binding
    if (btn._hasCopyListener) return;
    btn._hasCopyListener = true;

    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      const encodedCode = btn.getAttribute('data-code');
      if (!encodedCode) return;

      const code = decodeURIComponent(encodedCode);
      try {
        await navigator.clipboard.writeText(code);
        const originalHtml = btn.innerHTML;
        btn.innerHTML = '<i class="fas fa-check" style="color: #10b981;"></i> <span class="copy-label" style="color: #10b981;">تم النسخ!</span>';
        btn.classList.add('copied');

        setTimeout(() => {
          btn.innerHTML = originalHtml;
          btn.classList.remove('copied');
        }, 2200);
      } catch (err) {
        console.error('Failed to copy code:', err);
      }
    });
  });
}
