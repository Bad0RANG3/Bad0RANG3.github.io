/**
 * Wraps every Markdown table in `<div class="table-wrapper">` at build time so
 * wide tables scroll inside their own box on desktop and transform into clean
 * stacked cards on mobile. Doing this in the browser moved the table after
 * first paint, which made long articles jump.
 */

function plainText(node) {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text') return node.value ?? '';
  if (!Array.isArray(node.children)) return '';
  return node.children.map(plainText).join('');
}

function findChild(node, tagName) {
  if (!Array.isArray(node?.children)) return undefined;
  return node.children.find((child) => child?.type === 'element' && child.tagName === tagName);
}

function elementChildren(node, tagName) {
  if (!Array.isArray(node?.children)) return [];
  return node.children.filter((child) => child?.type === 'element' && (!tagName || child.tagName === tagName));
}

function hasSpanAttributes(table) {
  let spanned = false;
  const walk = (node) => {
    if (spanned || !node || typeof node !== 'object') return;
    if (node.type === 'element' && (node.tagName === 'th' || node.tagName === 'td')) {
      const props = node.properties ?? {};
      const colSpan = Number(props.colSpan ?? props.colspan ?? 1);
      const rowSpan = Number(props.rowSpan ?? props.rowspan ?? 1);
      if (colSpan > 1 || rowSpan > 1) {
        spanned = true;
        return;
      }
    }
    if (Array.isArray(node.children)) node.children.forEach(walk);
  };
  walk(table);
  return spanned;
}

function annotateTable(table) {
  const thead = findChild(table, 'thead');
  const tbody = findChild(table, 'tbody');
  const headerRow = thead ? findChild(thead, 'tr') : undefined;
  const headers = headerRow ? elementChildren(headerRow, 'th').map((th) => plainText(th).trim()) : [];
  const colCount = headers.length;
  const props = {
    className: ['table-wrapper'],
    tabIndex: 0,
    role: 'region',
    'aria-label': '数据表格',
  };

  if (colCount > 0) {
    props['data-cols'] = String(colCount);
  }

  // Standard Markdown tables (valid thead, >= 2 columns, no merged cells) get
  // per-cell `data-label` attributes so mobile screens can render each row as
  // a readable stacked card instead of crushing columns into unreadable strips.
  if (colCount >= 2 && tbody && !hasSpanAttributes(table)) {
    const rows = elementChildren(tbody, 'tr');
    for (const row of rows) {
      const cells = elementChildren(row, 'td');
      cells.forEach((cell, index) => {
        const label = headers[index] ?? '';
        cell.properties = cell.properties ?? {};
        cell.properties['data-label'] = label;
      });
    }
    props['data-responsive'] = 'cards';
  }

  return props;
}

function wrap(node) {
  if (!node || !Array.isArray(node.children)) return;
  node.children = node.children.map((child) => {
    if (child.type === 'element' && child.tagName === 'table') {
      return {
        type: 'element',
        tagName: 'div',
        properties: annotateTable(child),
        children: [child],
      };
    }
    // Tables never nest inside tables, so there is no need to look inside a wrapped one.
    wrap(child);
    return child;
  });
}

export default function rehypeWrapTables() {
  return (tree) => wrap(tree);
}
