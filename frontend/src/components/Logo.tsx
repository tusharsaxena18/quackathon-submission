import Link from 'next/link';

export function UnderLayLogo({ href = '/' }: { href?: string }) {
  return (
    <Link
      href={href}
      aria-label="UnderLay home"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 11,
        fontFamily: "'Bricolage Grotesque', sans-serif",
        fontWeight: 600,
        fontSize: 23,
        letterSpacing: '-0.02em',
        color: '#16181D',
        textDecoration: 'none',
      }}
    >
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M0 0h8v24h-8z" fill="#16181D" />
        <path d="M8 16h8v8h-8z" fill="#2F4BFF" />
        <path d="M16 16h8v8h-8z" fill="#FF6A3D" />
        <path d="M16 8h8v8h-8z" fill="#22B573" />
      </svg>
      UnderLay
    </Link>
  );
}

export function InkUnderline({ on = false }: { on?: boolean }) {
  return (
    <svg
      className={on ? 'ink on' : 'ink'}
      viewBox="0 0 120 10"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        d="M3 6.5C24 3.6 52 2.8 78 4C94 4.7 108 5.2 117 3.4"
        fill="none"
        stroke="#DB3F1D"
        strokeWidth="3.5"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
