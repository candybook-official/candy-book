'use client';

import { useMe } from './client';
import Loader from './Loader';

/** Shows its content only to signed-in visitors; everyone else gets a sign-in card with `title` and `text`. */
export default function SignInGate({ title, text, children }) {
  const me = useMe();
  if (!me.ready) return <Loader page />;
  if (!me.authenticated) {
    return (
      <div className="card center signin-card gate-card">
        <span className="gate-icon" aria-hidden="true">
          🍬
        </span>
        <h2 className="section-title">{title}</h2>
        {text && <p className="note">{text}</p>}
        <button type="button" className="btn primary" onClick={me.login}>
          Sign in
        </button>
      </div>
    );
  }
  return children;
}
