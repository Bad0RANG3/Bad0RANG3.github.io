/**
 * Minimal YAML frontmatter parser shared by `astro.config.mjs` and
 * `scripts/validate-content.mjs` so sitemap filtering and content validation
 * always agree on tags, drafts, and `noindex`.
 */

function unquote(value) {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try { return JSON.parse(trimmed); } catch { return trimmed.slice(1, -1); }
  }
  return trimmed;
}

function parseInlineArray(value) {
  const inner = value.trim().slice(1, -1).trim();
  if (!inner) return [];
  const items = [];
  let current = '';
  let quote = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < inner.length) {
        current += ch + inner[i + 1];
        i += 1;
      } else if (ch === quote) {
        if (quote === "'" && inner[i + 1] === "'") {
          current += "''";
          i += 1;
        } else {
          quote = '';
          current += ch;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      items.push(unquote(current));
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) items.push(unquote(current));
  return items;
}

export function parseFrontmatter(source) {
  const text = source.replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return { error: 'Frontmatter must begin with a standalone --- line.' };
  const closingIndex = lines.findIndex((line, index) => index > 0 && line === '---');
  if (closingIndex === -1) return { error: 'Frontmatter is missing its closing --- line.' };

  const data = {};
  let activeArray;
  for (let index = 1; index < closingIndex; index += 1) {
    const line = lines[index];
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const itemMatch = line.match(/^\s+-\s+(.*)$/);
    if (itemMatch) {
      if (!activeArray) return { error: `Unexpected list item on frontmatter line ${index + 1}.` };
      data[activeArray].push(unquote(itemMatch[1]));
      continue;
    }
    const fieldMatch = line.match(/^([A-Za-z][A-Za-z0-9_-]*):(?:\s*(.*))?$/);
    if (!fieldMatch) return { error: `Unsupported frontmatter syntax on line ${index + 1}: ${line}` };
    const [, key, rawValue = ''] = fieldMatch;
    if (Object.hasOwn(data, key)) return { error: `Duplicate frontmatter key "${key}" on line ${index + 1}.` };
    if (!rawValue.trim()) {
      data[key] = [];
      activeArray = key;
    } else {
      data[key] = rawValue.trim().startsWith('[') && rawValue.trim().endsWith(']')
        ? parseInlineArray(rawValue)
        : unquote(rawValue);
      activeArray = undefined;
    }
  }
  return { data, body: lines.slice(closingIndex + 1).join('\n') };
}
