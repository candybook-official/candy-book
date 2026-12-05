'use client';

import Img from './Img';
import Mark from './Mark';
import VerifiedIcon from './VerifiedIcon';

// A verified creator's X account: picture, name, @username, followers and following.

export const compact = (n) => (n == null ? '—' : Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n));

export default function XProfile({ x, size = 96, heading = 'h2', children }) {
  const H = heading;
  return (
    <div className="x-profile">
      <span className="x-avatar" style={{ width: size, height: size }}>
        {x.avatar ? <Img src={x.avatar} alt={`@${x.handle}`} referrerPolicy="no-referrer" /> : <Mark width={Math.round(size * 0.75)} />}
      </span>
      <div className="stack tight x-profile-text">
        <H className={heading === 'h1' ? 'page-title flush profile-name' : 'section-title profile-name'}>
          {x.name || `@${x.handle}`}
          <VerifiedIcon size={heading === 'h1' ? 26 : 20} title="Verified: this wallet proved it runs this X account" />
        </H>
        <a className="note x-handle" href={`https://x.com/${x.handle}`} target="_blank" rel="noopener noreferrer">
          @{x.handle}
        </a>
        <div className="row wrap gap-s x-counts">
          <span>
            <strong>{compact(x.followers)}</strong> Followers
          </span>
          <span>
            <strong>{compact(x.following)}</strong> Following
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}
