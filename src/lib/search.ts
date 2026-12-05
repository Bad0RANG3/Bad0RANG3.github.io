import { getPublishedPosts, getThoughts } from './content';
import { projects } from '../config/projects';
import { tools } from '../config/tools';
import { cabinetFigures } from '../config/figure-cabinet';
import { postPath, ROUTES, thoughtAnchor, toolPath } from '../config/routes';
import { withBase } from './urls';

export type SearchDocumentType = 'post' | 'thought' | 'project' | 'tool';

export interface SearchDocument {
  slug: string;
  title: string;
  description: string;
  body: string;
  tags: string[];
  category?: string;
  series?: string;
  /** ISO day (`YYYY-MM-DD`); empty for undated entries such as projects and tools. */
  date: string;
  featured: boolean;
  type: SearchDocumentType;
  url: string;
}

/**
 * Flattens a Markdown body into the plain text the search box indexes.
 *
 * The body is source, not output, so the authoring syntax has to come off here
 * or it ends up as searchable noise: `:::lyric` fences, the `|` that separates a
 * lyric line from its translation, table pipes. A directive's `[label]` stays
 * because a reader sees it. The tag pattern is deliberately strict — a loose
 * `<[^>]+>` eats whole sentences wherever Chinese prose contains a bare `<`.
 */
function cleanBody(body: string) {
  return body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^:::(?:[\w-]+)?(?:\{[^}]*\})?(?:\[([\s\S]*?)\])?\s*$/gm, ' $1 ')
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[|#>*_`~\[\](){}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Builds a compact searchable summary (all Markdown headings + a leading excerpt)
 * instead of shipping hundreds of kilobytes of raw article prose into the
 * browser's memory on low-RAM devices.
 */
function indexBody(body: string, maxChars = 600) {
  const headings = [...body.matchAll(/^#{1,4}\s+(.+)$/gm)]
    .map((m) => m[1].replace(/[`*_~[\]()]/g, '').trim())
    .filter(Boolean)
    .join(' ');
  const cleaned = cleanBody(body);
  const excerpt = cleaned.slice(0, maxChars);
  return headings ? `${headings} ${excerpt}` : excerpt;
}

export async function getSearchDocuments(): Promise<SearchDocument[]> {
  const posts = await getPublishedPosts();
  const thoughts = await getThoughts();
  const postDocuments: SearchDocument[] = posts.map((post) => ({
    slug: post.slug,
    title: post.data.title,
    description: post.data.description,
    body: indexBody(post.body ?? ''),
    tags: post.data.tags,
    category: post.data.category,
    series: post.data.series,
    date: post.data.date.toISOString().slice(0, 10),
    featured: post.data.featured,
    type: 'post',
    url: withBase(postPath(post.slug)),
  }));
  const thoughtDocuments: SearchDocument[] = thoughts.map((thought) => ({
    slug: thought.id,
    title: '碎碎念 · ' + thought.data.date.toISOString().slice(0, 10),
    description: cleanBody(thought.body ?? '').slice(0, 180),
    body: cleanBody(thought.body ?? ''),
    tags: ['碎碎念'],
    category: '碎碎念',
    date: thought.data.date.toISOString().slice(0, 10),
    featured: false,
    type: 'thought',
    url: `${withBase(ROUTES.THOUGHTS)}/#${thoughtAnchor(thought.slug)}`,
  }));
  const projectDocuments: SearchDocument[] = projects.map((project) => ({
    slug: project.name,
    title: project.name,
    description: project.summary,
    body: project.summary,
    tags: [],
    date: '',
    featured: false,
    type: 'project',
    url: withBase(project.href),
  }));
  const toolDocuments: SearchDocument[] = tools.map((tool) => ({
    slug: tool.slug,
    title: tool.name,
    description: tool.description,
    body: tool.search.body,
    tags: tool.search.tags,
    category: '在线工具',
    date: '',
    featured: true,
    type: 'tool',
    url: withBase(toolPath(tool.slug)),
  }));
  const cabinetDocument: SearchDocument = {
    slug: 'cabinet',
    title: '赛博手办柜',
    description: `${cabinetFigures.map((figure) => figure.name).join(' / ')} 的 3D 手办柜：模型、骨骼、姿态与贴图在线实时预览。`,
    body: `赛博手办柜 3D 模型 查看器 手办 蔚蓝档案 Blue Archive 百合园圣娅 圣娅 圣亚 Seia 泳装 生死狙击 4399 猫女特工 cia_girl 骨骼 蒙皮 glTF WebGL 动画 姿态 ${cabinetFigures.map((figure) => `${figure.name} ${figure.role} ${figure.series}`).join(' ')}`,
    tags: ['3D', '模型', '手办柜', '蔚蓝档案'],
    category: '手办柜',
    date: '',
    featured: true,
    type: 'project',
    url: withBase(`${ROUTES.CABINET}/`),
  };
  return [...postDocuments, ...thoughtDocuments, cabinetDocument, ...projectDocuments, ...toolDocuments];
}
