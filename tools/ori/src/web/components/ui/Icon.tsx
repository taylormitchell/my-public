const PATHS = {
  back: "M15 5l-7 7 7 7",
  up: "M12 19V5M5 12l7-7 7 7",
  chevron: "M9 6l6 6-6 6",
  search: "M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM20 20l-4-4",
  plus: "M12 5v14M5 12h14",
  home: "M4 11l8-7 8 7M6 10v10h12V10",
  file: "M7 3h7l4 4v14H7zM14 3v4h4",
  query: "M10 4a6 6 0 1 0 0 12a6 6 0 1 0 0-12zM14.5 14.5L20 20M7.5 10h5",
  link: "M14 5h5v5M19 5l-8 8M17 14v5H5V7h5",
  cloud: "M7.5 18.5a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17.6 9.6a4.5 4.5 0 0 1-.6 8.9z",
  check: "M6 12.5l4 4 8-9",
  close: "M6 6l12 12M18 6L6 18",
  clock: "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM12 8v4l3 2",
  info: "M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM12 11v5.5M12 7.6v.1",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20h4",
  repeat: "M5 10a5 5 0 0 1 5-5h7l-2-2M19 14a5 5 0 0 1-5 5H7l2 2",
  blocked: "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM6.5 6.5l11 11",
  more: "M5 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM12 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM19 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4z",
  grip: "M9 4.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM15 4.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM9 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM15 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM9 16.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM15 16.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4z",
  filter: "M4 6h16M7 12h10M10 18h4",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  move: "M4 7v11h16V9h-8l-2-2zM10 13.5h6M14 11l2.5 2.5L14 16",
  copy: "M9 9h11v11H9zM5 15V4h11",
  calendar: "M5 6h14v14H5zM5 10h14M9 4v4M15 4v4",
  today: "M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  tomorrow: "M17 18a5 5 0 0 0-10 0M12 3v6M9 6l3-3 3 3M3 18h2M19 18h2M5.6 11.6l1.4 1.4M17 13l1.4-1.4M3 21h18",
  later: "M5 12h14M13 6l6 6-6 6",
  complete: "M5 4h14v16H5zM8.5 12l2.5 2.5 4.5-5",
  reopen: "M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4",
  status: "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM12 4v8l5.5 5.5",
  edit: "M4 20h4L19 9l-4-4L4 16z",
  open: "M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5",
  select: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM8 12l3 3 5-6",
  cut: "M6 3a3 3 0 1 0 0 6a3 3 0 1 0 0-6zM6 15a3 3 0 1 0 0 6a3 3 0 1 0 0-6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12",
  heading: "M6 4v16M18 4v16M6 12h12",
  expand: "M6 9l6 6 6-6",
  folder: "M3 6h6l2 2h10v11H3z",
  paste: "M9 3h6v3H9zM9 4.5H6V21h12V4.5h-3",
  arrange: "M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4",
  reply: "M10.2 18.6L4.2 12.6l6-6M20.4 19.8v-2.4a4.8 4.8 0 0 0-4.8-4.8H4.2",
  bot: "M12 4v3M8 7h8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM9.5 12v1M14.5 12v1M3 12v3M21 12v3",
  chain: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  logs: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  retry: "M20 12a8 8 0 1 1-2.3-5.7M20 4v4h-4",
  sidebar: "M4 5h16v14H4zM9.5 5v14",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z",
  text: "M5 6h14M5 11h14M5 16h9",
  cards: "M4 5h7v14H4zM13 5h7v14h-7zM6.5 9h2M15.5 9h2",
  icons: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  kanban: "M4 4h4.5v16H4zM9.75 4h4.5v10h-4.5zM15.5 4H20v13h-4.5z",
  group: "M4 4.5h16M4 9h16M4 15h16M4 19.5h16",
  comment: "M3.6 5.4a3 3 0 0 1 3-3h10.8a3 3 0 0 1 3 3v8.4a3 3 0 0 1-3 3h-6.6l-4.8 4.2v-4.2a3 3 0 0 1-2.4-3z",
  todo: "M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
