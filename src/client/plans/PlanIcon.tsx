/** A plan: a checklist, on Lucide's 24px grid like the home page's other icons. */
export function PlanIcon(props: { readonly size?: number }) {
  const size = props.size ?? 18;
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m3 6 1.5 1.5L7.5 4.5M3 13l1.5 1.5 3-3M3 20l1.5 1.5 3-3" />
      <path d="M12 6h9M12 13h9M12 20h9" />
    </svg>
  );
}
