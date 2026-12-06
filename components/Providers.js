'use client';

import { useEffect } from 'react';
import { PrivyProvider, useLogin, usePrivy } from '@privy-io/react-auth';
import { toSolanaWalletConnectors } from '@privy-io/react-auth/solana';
import WalletGuard from './WalletGuard';

const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID || '';
const RELOAD_FLAG = 'cb-login-reload';
const WALLET_LOGINS = ['siws', 'siwe', 'wallet'];

/*
 * After someone signs in with X or email, reload the page once so every part of it starts with their
 * new wallet in place. Only when Privy reports a finished sign-in (its window closed with the user
 * signed in and their wallet made): closing the window early never reloads, so nobody is asked to
 * sign in again. Wallet sign-ins (Phantom etc.) don't need it.
 */
function LoginRefresher() {
  const { getAccessToken } = usePrivy();
  useEffect(() => {
    try {
      sessionStorage.removeItem(RELOAD_FLAG); // this load is the reload (or a normal visit)
    } catch {
      // storage blocked: the reload below still runs at most once per sign-in
    }
  }, []);
  useLogin({
    onComplete: async ({ wasAlreadyAuthenticated, loginMethod }) => {
      if (wasAlreadyAuthenticated || WALLET_LOGINS.includes(loginMethod)) return;
      try {
        if (sessionStorage.getItem(RELOAD_FLAG)) return;
        sessionStorage.setItem(RELOAD_FLAG, '1');
      } catch {
        // continue
      }
      // Save the account (and its new wallet) on our side first, so the reloaded page has it.
      try {
        const token = await getAccessToken();
        if (token) await fetch('/api/me', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      } catch {
        // the page will save it after the reload
      }
      window.location.reload();
    },
  });
  return null;
}
const cluster = process.env.NEXT_PUBLIC_SOLANA_CLUSTER === 'mainnet' ? 'solana:mainnet' : 'solana:devnet';

export default function Providers({ children }) {
  // Without a Privy app id (e.g. the coming-soon build) the site still renders.
  if (!appId) return children;
  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ['twitter', 'google', 'discord', 'email', 'wallet'],
        appearance: {
          theme: 'light',
          accentColor: '#E2559A',
          walletChainType: 'solana-only',
          landingHeader: 'Sign in to Candybook',
        },
        embeddedWallets: {
          ethereum: { createOnLogin: 'off' },
          solana: { createOnLogin: 'users-without-wallets' },
        },
        externalWallets: {
          solana: { connectors: toSolanaWalletConnectors(), chain: cluster },
        },
      }}
    >
      <LoginRefresher />
      <WalletGuard />
      {children}
    </PrivyProvider>
  );
}
