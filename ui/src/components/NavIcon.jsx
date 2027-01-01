/**
 * The student app's line icons (sidebar, home, chat): 24px stroke icons, inline so no icon package is
 * needed. Decorative - each sits beside its text label - so all aria-hidden.
 */
const PATHS = {
  home: (
    <path d="M4 11 12 4.500 20 11v7a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 18v-7ZM9.500 19.500v-5h5v5" />
  ),
  guide: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="m15 9-1.700 4.300L9 15l1.700-4.300L15 9Z" />
    </>
  ),
  chapters: (
    <path d="M12 6.5C10.5 5 8 4.5 4 4.5v13c4 0 6.500.5 8 2 1.500-1.500 4-2 8-2v-13c-4 0-6.500.5-8 2Zm0 0v13" />
  ),
  chat: (
    <path d="M20 11.500a7.500 7.500 0 0 1-11 6.600L4 19.500l1.400-4.500A7.500 7.500 0 1 1 20 11.500Z" />
  ),
  progress: <path d="M5 20v-6M12 20V4M19 20v-10" />,
  admin: (
    <path d="M12 3.500 5 6v5.500c0 4.300 2.900 7.400 7 9 4.100-1.600 7-4.700 7-9V6l-7-2.500Z" />
  ),
  panel: (
    <>
      <rect x="3.500" y="4.500" width="17" height="15" rx="2.500" />
      <path d="M9.500 4.500v15" />
    </>
  ),
  updown: <path d="m8 10 4-4 4 4M8 14l4 4 4-4" />,
  class: (
    <path d="M2.500 9.500 12 5l9.500 4.500L12 14 2.500 9.500ZM6.500 11.500V16c3 2.500 8 2.500 11 0v-4.500" />
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M5.600 5.600 7 7M17 17l1.400 1.400M3 12h2M19 12h2M5.600 18.400 7 17M17 7l1.400-1.400" />
    </>
  ),
  moon: <path d="M20 14.600A8.200 8.200 0 0 1 9.400 4 8.200 8.200 0 1 0 20 14.600Z" />,
  history: (
    <path d="M4.500 12a7.500 7.500 0 1 0 2.300-5.400L4.500 8.800M4.500 4.500v4.300h4.300M12 8v4.300l2.800 1.700" />
  ),
  compose: (
    <path d="M11 5H7a2.500 2.500 0 0 0-2.500 2.500V17A2.500 2.500 0 0 0 7 19.500h9.500A2.500 2.500 0 0 0 19 17v-4M10 14l.6-2.900 7.300-7.300a1.600 1.600 0 0 1 2.300 2.300l-7.300 7.300L10 14Z" />
  ),
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  hint: (
    <path d="M9.500 18.500h5M10.500 21h3M9 15.500c0-1.500-2.800-2.800-2.800-6.200a5.800 5.800 0 0 1 11.600 0c0 3.400-2.800 4.700-2.800 6.200H9Z" />
  ),
  flag: <path d="M6 21V4.500M6 5c4-2 7.500 2 12 0v8.500c-4.500 2-8-2-12 0" />,
  pencil: (
    <path d="M4.500 19.500 5.400 15 16 4.400a2.100 2.100 0 0 1 3 0l.6.600a2.100 2.100 0 0 1 0 3L9 18.600l-4.500.9Z" />
  ),
  logout: (
    <path d="M10 4.500H6.500a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2H10M15 8l4 4-4 4M19 12H9.500" />
  ),
};

export default function NavIcon({ name }) {
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}
