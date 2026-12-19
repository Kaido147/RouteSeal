const paths = {
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  menu: 'M3 6h18M3 12h18M3 18h18',
  close: 'm5 5 14 14M19 5 5 19',
  wallet: 'M20 9V6H4a2 2 0 0 1 2-2h11M4 6v13h16v-4m1-5h-6v5h6z',
  copy: 'M9 9h11v12H9zM5 16H3V3h12v2',
  check: 'M4 12l5 5L20 6',
  alert: 'M12 3 2 21h20ZM12 10v4m0 3v.1',
  route: 'M7 18h10a3 3 0 0 0 0-6H7a3 3 0 0 1 0-6h10M5 16a2 2 0 1 0 .01 0M19 4a2 2 0 1 0 .01 0',
  proof: 'M5 21V3h14v18l-4-2-3 2-3-2zM9 11l2 2 4-5',
  shield: 'M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 11l3 3 5-5',
  external: 'M14 4h6v6m0-6L10 14M9 5H4v15h15v-5',
};
export function Icon({ name, size = 19 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
