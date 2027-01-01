// Plain-language labels (CLAUDE.md section 10). `phase` = when it ships.
export const NAV = [
  { href: "/", label: "Today", phase: 0 },
  { href: "/roster", label: "People", phase: 1 },
  { href: "/discover", label: "Find", phase: 2 },
  { href: "/opportunities", label: "Opportunities", phase: 2 },
  { href: "/review", label: "Review", phase: 3 },
  { href: "/follow-ups", label: "Follow-ups", phase: 4 },
  { href: "/linkedin", label: "LinkedIn", phase: 5 },
  { href: "/settings", label: "Settings", phase: 0 },
] as const;

// Five slots fit a phone's bottom bar.
export const BOTTOM_NAV = ["/", "/roster", "/discover", "/review", "/settings"] as const;
