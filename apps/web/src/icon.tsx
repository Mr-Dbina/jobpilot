const paths = {
  dot: 'M8 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z',
  check: 'm3 8.5 3.2 3.2L13 5',
  warn: 'M8 2.5 14 13H2L8 2.5ZM8 6.5v3M8 11.2v.1',
  cross: 'm4 4 8 8M12 4l-8 8',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  external: 'M6 3H3v10h10v-3M9 3h4v4M13 3 7 9',
  console: 'M2 3h12v10H2zM4.5 6l2 2-2 2M8.5 10h3',
  review: 'M3 2h10v12H3zM5.5 8l2 2 3.5-4',
  search: 'M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9ZM10.5 10.5l3 3',
  table: 'M2 3h12v10H2zM2 6.5h12M6.5 6.5V13',
  person:
    'M8 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM2.5 14c.4-2.5 2.6-4 5.5-4s5.1 1.5 5.5 4',
  download: 'M8 2.5v7M5 6.5l3 3 3-3M3 13h10',
  settings:
    'M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM8 2.5v1.5M8 12v1.5M2.5 8H4M12 8h1.5M4.1 4.1l1.1 1.1M10.8 10.8l1.1 1.1M11.9 4.1l-1.1 1.1M5.2 10.8l-1.1 1.1',
};
export type IconName = keyof typeof paths;

/** Decoration only: the text beside it carries the meaning. */
export const Icon = ({
  name,
  className = '',
}: {
  name: IconName;
  className?: string;
}) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={`size-4 shrink-0 ${className}`}
  >
    <path d={paths[name]} />
  </svg>
);

const statusIcons: Record<string, [IconName, string]> = {
  running: ['dot', 'text-success'],
  waiting_for_user: ['warn', 'text-warning'],
  paused: ['pause', 'text-warning'],
  completed: ['check', 'text-success'],
  failed: ['cross', 'text-danger'],
  preparing: ['dot', 'text-text'],
  applied: ['check', 'text-text'],
  interview: ['dot', 'text-warning'],
  needs_review: ['warn', 'text-warning'],
  offer: ['check', 'text-success'],
  rejected: ['cross', 'text-danger'],
};

export function StatusPill({
  status,
  children,
}: {
  status: string;
  children: string;
}) {
  const [name, color] = statusIcons[status] ?? ['dot', 'text-muted'];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-2.5 py-1 text-xs">
      <Icon name={name} className={color} />
      {children}
    </span>
  );
}

export const Notice = ({
  tone,
  children,
}: {
  tone: 'warning' | 'danger';
  children: React.ReactNode;
}) => (
  <div
    role="alert"
    className="card flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
  >
    <Icon
      name={tone === 'danger' ? 'cross' : 'warn'}
      className={tone === 'danger' ? 'text-danger' : 'text-warning'}
    />
    <div className="min-w-0 flex-1 wrap-anywhere">{children}</div>
  </div>
);
