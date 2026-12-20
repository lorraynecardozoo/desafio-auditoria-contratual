type P = { size?: number };
const base = (size = 18) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

export const Mark = ({ size = 16 }: P) => (
  <svg {...base(size)} strokeWidth={2}>
    <path d="M3 17h18M6 17v-3M10 17v-2M14 17v-2M18 17v-3" />
    <path d="M12 3v8" />
    <circle cx="12" cy="4.5" r="1.6" fill="currentColor" stroke="none" />
  </svg>
);
export const IconExceptions = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M12 3 2.8 19a1 1 0 0 0 .9 1.5h16.6a1 1 0 0 0 .9-1.5L12 3Z" />
    <path d="M12 10v4M12 17.2v.1" />
  </svg>
);
export const IconContracts = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
    <path d="M14 3v5h5M9.5 13h6M9.5 17h4" />
  </svg>
);
export const IconProposals = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M4 5h10M4 10h7M4 15h5" />
    <path d="m14 15 2.5 2.5L21 13" />
  </svg>
);
export const IconOps = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M4 19V11M10 19V5M16 19v-6M22 19H2" />
  </svg>
);
export const IconSpark = ({ size = 14 }: P) => (
  <svg {...base(size)}>
    <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.5 2.5M15.2 15.2l2.5 2.5M6.3 17.7l2.5-2.5M15.2 8.8l2.5-2.5" />
  </svg>
);
export const IconCheck = ({ size = 16 }: P) => (
  <svg {...base(size)} strokeWidth={2.2}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);
export const IconX = ({ size = 16 }: P) => (
  <svg {...base(size)} strokeWidth={2.2}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const IconLogout = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10" />
  </svg>
);
export const IconFirst = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="m11 17-5-5 5-5M18 17l-5-5 5-5" />
  </svg>
);
export const IconPrev = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="m15 18-6-6 6-6" />
  </svg>
);
export const IconNext = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="m9 18 6-6-6-6" />
  </svg>
);
export const IconLast = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="m6 17 5-5-5-5M13 17l5-5-5-5" />
  </svg>
);
export const IconEye = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
export const IconEyeOff = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M10.6 5.6A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.6 6.6C3.9 8.3 2.5 12 2.5 12S6 18.5 12 18.5c1.9 0 3.5-.6 4.9-1.5" />
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" />
  </svg>
);
export const IconCalendar = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="3.5" y="5" width="17" height="15" rx="2" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </svg>
);
export const IconSun = ({ size }: P) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
  </svg>
);
export const IconMoon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
  </svg>
);
export const IconMonitor = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="3" y="4" width="18" height="12" rx="1.5" />
    <path d="M8.5 20h7M12 16v4" />
  </svg>
);
