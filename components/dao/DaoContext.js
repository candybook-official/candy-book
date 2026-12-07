'use client';

import { createContext, useContext } from 'react';

// Where DAO pages live: '' on the DAO host (dao.candybook.fun/p/12), '/dao' on the main site (/dao/p/12).
const Base = createContext('/dao');

export function DaoBase({ base, children }) {
  return <Base.Provider value={base}>{children}</Base.Provider>;
}

/** Link to a DAO page: daoHref('/p/12'). */
export function useDaoHref() {
  const base = useContext(Base);
  return (path = '/') => `${base}${path === '/' ? '' : path}` || '/';
}
