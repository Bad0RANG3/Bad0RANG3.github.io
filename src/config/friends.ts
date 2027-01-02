export interface FriendLink {
  name: string;
  url: string;
  description: string;
  /** Site-relative avatar path under `public/`; `-64`/`-128` variants are picked up automatically when present. */
  avatar: string;
}

export const friends: FriendLink[] = [
  {
    name: '初雪 / chuxuehaocai',
    url: 'https://naominet.dev/',
    description: '喜欢听歌、打舞萌，偶尔写点杂谈。',
    avatar: '/friends/naominet.webp',
  },
];
