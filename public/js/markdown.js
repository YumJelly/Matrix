// A small Markdown renderer for the conversation view. It builds DOM nodes directly and never
// touches innerHTML, so text coming from an agent's log cannot inject markup or scripts.

function node(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const INLINE = /(`+)([^`]+?)\1|\*\*([^*]+?)\*\*|__([^_]+?)__|\*([^*\s][^*]*?)\*|~~(.+?)~~|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]]+)/g;

// Inline formatting: code, bold, italic, strikethrough, links. Only http(s) links become clickable.
function inline(text, parent) {
  let last = 0;
  INLINE.lastIndex = 0;
  let m;
  const re = new RegExp(INLINE.source, 'g');
  while ((m = re.exec(text))) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    if (m[2] != null) parent.append(node('code', null, m[2]));
    else if (m[3] != null || m[4] != null) inline(m[3] != null ? m[3] : m[4], parent.appendChild(node('strong')));
    else if (m[5] != null) inline(m[5], parent.appendChild(node('em')));
    else if (m[6] != null) inline(m[6], parent.appendChild(node('del')));
    else {
      const a = node('a', null, m[7] != null ? m[7] : m[9]);
      a.href = m[8] != null ? m[8] : m[9];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      parent.append(a);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) parent.append(text.slice(last));
}

const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

// Block structure: fenced code, headings, rules, quotes, lists, tables, paragraphs
export function markdown(source) {
  const root = node('div', 'md');
  const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = line.match(/^\s*(```+|~~~+)(.*)$/);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      root.appendChild(node('pre')).appendChild(node('code', null, body.join('\n')));
      continue;
    }
    const head = line.match(/^(#{1,6})\s+(.*)$/);
    if (head) {
      inline(head[2].replace(/\s+#+\s*$/, ''), root.appendChild(node('h' + Math.min(6, head[1].length + 2))));
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      root.appendChild(node('hr'));
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      const q = root.appendChild(node('blockquote'));
      q.append(...markdown(body.join('\n')).childNodes);
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const table = root.appendChild(node('table'));
      const tr = table.appendChild(node('thead')).appendChild(node('tr'));
      for (const c of cells(line)) inline(c, tr.appendChild(node('th')));
      i += 2;
      const tbody = table.appendChild(node('tbody'));
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        const row = tbody.appendChild(node('tr'));
        for (const c of cells(lines[i])) inline(c, row.appendChild(node('td')));
        i++;
      }
      continue;
    }
    if (LIST.test(line)) {
      // Nested lists follow the indentation of the bullets
      const stack = [];
      while (i < lines.length) {
        const m = lines[i].match(LIST);
        if (!m) {
          // a continuation line belongs to the item above it
          if (lines[i].trim() && /^\s+/.test(lines[i]) && stack.length) {
            const li = stack[stack.length - 1].list.lastChild;
            li.append(' ');
            inline(lines[i].trim(), li);
            i++;
            continue;
          }
          break;
        }
        const indent = m[1].length;
        const tag = /\d/.test(m[2]) ? 'ol' : 'ul';
        while (stack.length && stack[stack.length - 1].indent > indent) stack.pop();
        let top = stack[stack.length - 1];
        if (!top || top.indent < indent) {
          const list = node(tag);
          (top ? top.list.lastChild : root).appendChild(list);
          top = { indent, list };
          stack.push(top);
        }
        const li = top.list.appendChild(node('li'));
        const box = m[3].match(/^\[([ xX])\]\s+(.*)$/);
        if (box) li.append(box[1] === ' ' ? '☐ ' : '☑ ');
        inline(box ? box[2] : m[3], li);
        i++;
      }
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(```|~~~|#{1,6}\s|>)/.test(lines[i]) && !LIST.test(lines[i])) para.push(lines[i++]);
    const p = root.appendChild(node('p'));
    para.forEach((l, k) => {
      if (k) p.appendChild(node('br'));
      inline(l, p);
    });
  }
  return root;
}
