'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { UnderLayLogo, InkUnderline } from './Logo';

const PAGES = [
  { href: '/', label: 'Home', owns: (path: string) => path === '/' || path === '/mvp' },
  { href: '/report', label: <><span className="xs">Sample&nbsp;</span>report</>, owns: (path: string) => path.startsWith('/report') },
  { href: '/hotseat', label: 'HotSeat', owns: (path: string) => path.startsWith('/hotseat') },
];

/** The one navbar, rendered by the root layout so every page gets the same one. */
export default function SiteHeader() {
  const path = usePathname() ?? '';
  return (
    <header className="site-header">
      <div className="site-header-in">
        <UnderLayLogo href="/" />
        <nav className="links" aria-label="Main">
          {PAGES.map(({ href, label, owns }) => {
            const here = owns(path);
            return (
              <Link key={href} className="nav" href={href} aria-current={here ? 'page' : undefined}>
                {label}
                <InkUnderline on={here} />
              </Link>
            );
          })}
          <Link className="go site-go" href="/">
            Evaluate
          </Link>
        </nav>
      </div>
    </header>
  );
}
