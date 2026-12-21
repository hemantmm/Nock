export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
      <path
        d="M3 20l2-6m4 13L15 7m0 25L23 4m-2 25 6-20m4 13 2-6"
        fill="none"
        stroke="var(--primary)"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
