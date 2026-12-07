/**
 * Wraps standalone highlighted `<pre>` blocks in `.code-block` with their top
 * bar (language label + copy button) and appends the copy button to tabbed code
 * groups (`.code-tabs-bar`) at build time.
 *
 * Doing this in `article-code.ts` detached and re-inserted up to 140 `<pre>`
 * subtrees after first paint, adding ~38 px of height per block (layout shift)
 * and hundreds of milliseconds of forced layout on long reference posts.
 */

const makeCopyButton = () => ({
  type: 'element',
  tagName: 'button',
  properties: {
    type: 'button',
    'data-copy-code': '1',
    className: ['code-copy'],
    'aria-label': '复制代码',
  },
  children: [{ type: 'text', value: '复制' }],
});

const hasClass = (node, name) => {
  const value = node?.properties?.className ?? node?.properties?.class;
  if (Array.isArray(value)) return value.includes(name);
  if (typeof value === 'string') return value.split(/\s+/).includes(name);
  return false;
};

const wrapNode = (node) => {
  if (!node || !Array.isArray(node.children)) return;

  // Tabbed code sets already have their header bar; just append the copy chip
  // once so the client does not touch their DOM on load.
  if (node.type === 'element' && node.properties?.['data-code-tabs']) {
    const bar = node.children.find((child) => child.type === 'element' && hasClass(child, 'code-tabs-bar'));
    if (bar && Array.isArray(bar.children) && !bar.children.some((child) => child.properties?.['data-copy-code'])) {
      bar.children.push(makeCopyButton());
    }
    return;
  }

  if (node.type === 'element' && hasClass(node, 'code-block')) return;

  node.children = node.children.map((child) => {
    if (child.type === 'element' && child.tagName === 'pre') {
      const rawLang = child.properties?.['data-language'] ?? child.properties?.dataLanguage ?? '';
      const language = String(rawLang).trim();
      const barChildren = [];
      // Unlabelled fences arrive as `text`; skip printing that noise word on ASCII diagrams.
      if (language && language !== 'text') {
        barChildren.push({
          type: 'element',
          tagName: 'span',
          properties: { className: ['code-lang'] },
          children: [{ type: 'text', value: language }],
        });
      }
      barChildren.push(makeCopyButton());
      return {
        type: 'element',
        tagName: 'div',
        properties: { className: ['code-block'], 'data-code-block': '1' },
        children: [
          {
            type: 'element',
            tagName: 'div',
            properties: { className: ['code-block-bar'] },
            children: barChildren,
          },
          child,
        ],
      };
    }
    wrapNode(child);
    return child;
  });
};

export default function rehypeWrapCode() {
  return (tree) => wrapNode(tree);
}
