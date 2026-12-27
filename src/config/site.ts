import { formatSeconds } from '../lib/format';
import { ROUTES } from './routes';

const musicApiBase = (import.meta.env.PUBLIC_NCM_API_BASE ?? '').replace(/\/+$/, '');
const STORAGE_PREFIX = 'b0';

export const siteConfig = {
  title: "Bad0RANG3's Studio",
  description: 'Bad0RANG3 的个人博客，记录 Linux 折腾、逆向与协议分析、软件清单、在线小工具与音乐随笔。',
  siteUrl: 'https://bad0rang3.xyz',
  ogImage: '/HP.webp',
  /** Toggle optional visual/interactive modules when reusing this site as a template. */
  features: {
    atmosphere: true,
    musicIsland: true,
    mascot: true,
    search: true,
    comments: true,
  },
  mascot: {
    src: '/mascot/chibi-girl.webp',
    widths: [176, 352] as const,
    sizes: '11rem',
  },
  /** Categories rendered with the wider documentation layout. */
  wideCategories: ['资源清单'] as readonly string[],
  license: {
    name: 'CC BY-NC-SA 4.0',
    url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  },
  giscus: {
    repo: 'Bad0RANG3/Bad0RANG3.github.io',
    repoId: 'R_kgDORyk8Fg',
    category: 'Announcements',
    categoryId: 'DIC_kwDORyk8Fs4C_VF9',
  },
  author: {
    name: 'Bad0RANG3',
    intro: '喜欢在计算机方面折腾的普通菜鸟。',
    avatar: '/HP-avatar.webp',
    email: 'i@bad0rang3.xyz',
  },
  navigation: [
    { href: ROUTES.POSTS, label: '文章' },
    { href: ROUTES.THOUGHTS, label: '碎碎念' },
    { href: ROUTES.PROJECTS, label: '项目' },
    { href: ROUTES.TOOLS, label: '工具' },
    { href: ROUTES.ARCHIVE, label: '归档' },
    { href: ROUTES.ABOUT, label: '关于' },
  ],
  secondaryNavigation: [
    { href: ROUTES.CATEGORIES, label: '分类' },
    { href: ROUTES.TAGS, label: '标签' },
    { href: ROUTES.SERIES, label: '系列' },
    { href: ROUTES.EXPLORE, label: '探索' },
    { href: ROUTES.PRIVACY, label: '隐私' },
  ],
  socials: [
    { name: 'GitHub', url: 'https://github.com/Bad0RANG3' },
    { name: 'X', url: 'https://x.com/Bad0RANG3' },
    { name: 'Instagram', url: 'https://instagram.com/Bad0RANG3ovo' },
    { name: '抖音', url: 'https://www.douyin.com/user/MS4wLjABAAAA3y9usLYBic-19MR78rfDbN-VmS3RhnVMmlZMmnt39m8' },
    { name: 'Email', url: 'mailto:i@bad0rang3.xyz' },
    { name: 'Telegram', url: 'https://t.me/Bad0RANG3' },
    { name: 'YouTube', url: 'https://youtube.com/@Bad0RANG3' },
    { name: 'BiliBili', url: 'https://space.bilibili.com/482966540' },
  ],
  music: {
    id: 3453326488,
    title: 'deep sea adventure',
    artist: 'Synthion',
    album: 'aquamarine',
    durationSeconds: 311.43,
    durationLabel: formatSeconds(311.43, 'round'),
    // Stream the 160 kbps MP3 copy on demand (~5.9 MiB).
    audio: '/media/deep-sea-adventure.mp3',
    lyrics: '/media/deep-sea-adventure.lrc',
    cover: '/media/deep-sea-adventure-cover.webp',
    officialUrl: 'https://music.163.com/song?id=3453326488',
    // Set PUBLIC_NCM_API_BASE to your authorised NeteaseCloudMusicApiEnhanced deployment.
    apiBase: musicApiBase,
  },
  github: {
    username: 'Bad0RANG3',
    profileUrl: 'https://github.com/Bad0RANG3',
  },
  about: {
    currentStatus: `fun main() {
    while (true) {
        println("我喜欢你")
    }
}`,
    techStack: [
      { name: 'TypeScript', url: 'https://www.typescriptlang.org/' },
      { name: 'Python', url: 'https://www.python.org/' },
      { name: 'C++', url: 'https://isocpp.org/' },
      { name: 'Kotlin', url: 'https://kotlinlang.org/' },
      { name: 'React', url: 'https://react.dev/' },
      { name: 'Vue', url: 'https://vuejs.org/' },
      { name: 'Node.js', url: 'https://nodejs.org/' },
    ],
    devTools: [
      { name: 'Git', url: 'https://git-scm.com/' },
      { name: 'Docker', url: 'https://www.docker.com/' },
      { name: 'Linux', url: 'https://www.linux.org/' },
      { name: 'Wireshark', url: 'https://www.wireshark.org/' },
      { name: 'VS Code', url: 'https://code.visualstudio.com/' },
      { name: 'Figma', url: 'https://www.figma.com/' },
      { name: 'After Effects', url: 'https://www.adobe.com/products/aftereffects.html' },
      { name: 'Photoshop', url: 'https://www.adobe.com/products/photoshop.html' },
    ],
  },
} as const;

/** Document-level metadata consumed by layouts and the web manifest. */
export const SITE = {
  LANG: 'zh-CN',
  LOCALE: 'zh_CN',
  THEME: 'paper',
  THEME_DARK: 'paper-dark',
  THEME_COLOR: '#ffffff',
  THEME_COLOR_DARK: '#070912',
  STORAGE_PREFIX,
  THEME_EVENT: `${STORAGE_PREFIX}-theme-change`,
  THEME_STORAGE_KEY: `${STORAGE_PREFIX}-theme`,
  /** Written by article pages, read by series pages. */
  READING_HISTORY_STORAGE_KEY: `${STORAGE_PREFIX}-reading-history`,
  /** Written by the article bookmark button, read by the explore page. */
  BOOKMARKS_STORAGE_KEY: `${STORAGE_PREFIX}-bookmarks`,
  PLAYER_VOLUME_STORAGE_KEY: `${STORAGE_PREFIX}-player-volume`,
  PLAYER_MUTED_STORAGE_KEY: `${STORAGE_PREFIX}-player-muted`,
  SUSHI_STORAGE_KEY: `${STORAGE_PREFIX}-sushi-state`,
} as const;

/**
 * Maps each name in `siteConfig.socials` to its icon in public/.
 * Names must match the entries in `siteConfig.socials` exactly.
 */
export const SOCIAL_ICONS = {
  GitHub: '/github.svg',
  X: '/x.svg',
  Instagram: '/instagram.svg',
  抖音: '/tiktok.svg',
  Email: '/email.svg',
  Telegram: '/telegram.svg',
  YouTube: '/youtube.svg',
  BiliBili: '/bilibili.svg',
} as const;
