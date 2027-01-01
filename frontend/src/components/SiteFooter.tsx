import React from 'react';
import Link from 'next/link';
import { UnderLayLogo } from './Logo';
import PixelWord from './PixelWord';

const GROUPS: { title: string; links: [string, string][] }[] = [
  { title: 'Pages', links: [['Home', '/'], ['Sample report', '/report'], ['HotSeat', '/hotseat']] },
  {
    title: 'About UnderLay',
    links: [['How it works', '/#how-it-works'], ['What you get', '/#what-you-get'], ['Questions', '/#questions']],
  },
];

export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-in">
        <div>
          <UnderLayLogo href="/" />
          <p>Seven AI agents check every claim in your pitch. The decision stays with you.</p>
        </div>
        {GROUPS.map(({ title, links }) => (
          <nav key={title} aria-label={title}>
            <h2>{title}</h2>
            <ul>
              {links.map(([label, href]) => (
                <li key={href}><Link href={href}>{label}</Link></li>
              ))}
            </ul>
          </nav>
        ))}
        <p className="site-footer-note">UnderLay supports your judgment and isn’t investment advice.</p>
      </div>
      <PixelWord />
    </footer>
  );
}
