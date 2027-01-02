import type { SVGProps } from 'react';

const base = (p: SVGProps<SVGSVGElement>) => ({ width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, ...p });

export const I = {
  today: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M4 10h16M9 3v4M15 3v4" /><circle cx="12" cy="15" r="1.6" fill="currentColor" /></svg>,
  inbox: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M4 13l2.5-7h11L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /><path d="M4 13h4.5l1 2h5l1-2H20" /></svg>,
  upcoming: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M4 10h16M9 3v4M15 3v4M8 14h3M8 17h6" /></svg>,
  calendar: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M4 10h16M9 3v4M15 3v4M9.3 10v10M14.7 10v10" /></svg>,
  filter: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M4 6h16M7 12h10M10 18h4" /></svg>,
  template: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><rect x="8" y="3" width="12" height="14" rx="2.5" /><path d="M16 21H7a3 3 0 0 1-3-3V8M12 8h4M12 12h4" /></svg>,
  archive: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><rect x="3.5" y="4.5" width="17" height="4.5" rx="1.2" /><path d="M5 9v8.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4" /></svg>,
  mirror: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ width: 13, height: 13, ...p })}><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 4H6.500a2.500 2.500 0 0 0-2.500 2.500V16" /></svg>,
  text: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ width: 13, height: 13, ...p })}><path d="M4 7h16M4 12h16M4 17h9" /></svg>,
  fold: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ width: 16, height: 16, ...p })}><path d="M10 6l-5 6 5 6M14 6l5 6-5 6" /></svg>,
  table: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ width: 18, height: 18, ...p })}><rect x="4" y="5" width="16" height="14" rx="2" /><path d="M4 10h16M4 14.5h16M12 5v14" /></svg>,
  publish: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M20.500 3.500L10 14M20.500 3.500L14 20.500 10 14 3.500 10z" /></svg>,
  habit: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M20 12a8 8 0 1 1-3-6.2" /><path d="M20 4v4h-4M8.5 12.2l2.5 2.5 4.5-5" /></svg>,
  focus: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><circle cx="12" cy="13.5" r="7.5" /><path d="M12 9.5v4l2.5 1.8M9.5 3h5" /></svg>,
  review: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><rect x="5" y="4" width="14" height="17" rx="2.5" /><path d="M9 3h6v3H9zM9 11h6M9 15h4" /></svg>,
  play: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ fill: 'currentColor', ...p })}><path d="M8 5.5v13l10.5-6.5z" /></svg>,
  cloud: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M7.500 18h9.700a3.800 3.800 0 0 0 .6-7.550A5.800 5.800 0 0 0 6.700 9.300 4.400 4.400 0 0 0 7.500 18z" /></svg>,
  image: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><rect x="4" y="5" width="16" height="14" rx="2.500" /><circle cx="9" cy="10" r="1.500" /><path d="M5 17l4.500-4 3 2.500L16 12l4 4" /></svg>,
  spark: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M11 4l1.800 5.200L18 11l-5.200 1.800L11 18l-1.800-5.200L4 11l5.200-1.800zM18.500 15.500v5M16 18h5" /></svg>,
  star: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M12 4l2.4 5 5.6.7-4.1 3.8 1.1 5.5-5-2.8-5 2.8 1.1-5.5L4 9.7l5.6-.7z" /></svg>,
  notes: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M6 3h9l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M8.5 3v18" opacity=".5" /><path d="M11 9h5M11 13h5M11 17h3" /></svg>,
  projects: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>,
  browse: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><circle cx="6" cy="6" r="2" /><circle cx="18" cy="6" r="2" /><circle cx="6" cy="18" r="2" /><circle cx="18" cy="18" r="2" /></svg>,
  search: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></svg>,
  plus: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M12 5v14M5 12h14" /></svg>,
  check: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ strokeWidth: 2.6, width: 14, height: 14, ...p })}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>,
  x: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ width: 14, height: 14, ...p })}><path d="M6 6l12 12M18 6L6 18" /></svg>,
  back: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M15 5l-7 7 7 7" /></svg>,
  more: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><circle cx="5" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="19" cy="12" r="1.3" fill="currentColor" /></svg>,
  mic: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>,
  file: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>,
  link: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ width: 14, height: 14, ...p })}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>,
  repeat: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ width: 13, height: 13, ...p })}><path d="M4 11V9a3 3 0 0 1 3-3h12l-3-3M20 13v2a3 3 0 0 1-3 3H5l3 3" /></svg>,
  flag: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ width: 13, height: 13, ...p })}><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></svg>,
  clock: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ width: 13, height: 13, ...p })}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2" /></svg>,
  trash: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>,
  settings: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>,
  done: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><circle cx="12" cy="12" r="8.5" /><path d="M8 12.5l2.7 2.7L16 9.8" /></svg>,
  select: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base(p)}><rect x="4" y="4" width="7" height="7" rx="2" /><path d="M14 6h6M14 10h4M4 15h16M4 19h10" /><path d="M5.8 7.6l1.2 1.2 2.4-2.6" /></svg>,
  pin: (p: SVGProps<SVGSVGElement> = {}) => <svg {...base({ width: 14, height: 14, ...p })}><path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7" /></svg>,
  tick: (p: SVGProps<SVGSVGElement> = {}) => <svg viewBox="0 0 24 24" width={20} height={20} fill="none" aria-hidden {...p}><path d="M3.5 13.2c1.6 1 3 2.6 4.1 4.6C10.3 11.6 14.3 7 20.5 4.2" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>,
  // the one doodle: a small bent paperclip
  paperclip: (p: SVGProps<SVGSVGElement> = {}) => (
    <svg viewBox="0 0 64 64" width={56} height={56} fill="none" aria-hidden {...p}>
      <path d="M22 40.5V18.5a8.5 8.5 0 0 1 17 0v25a5.8 5.8 0 0 1-11.6 0V21.8c0-1.6 1.2-2.8 2.8-2.8s2.9 1.3 2.9 2.9v20.3" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" transform="rotate(-18 32 32)" />
      <path d="M44 50c3-1 5.5-.5 7.5 1.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity=".55" />
    </svg>
  ),
};
