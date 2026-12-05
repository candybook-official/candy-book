import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';

export const metadata = pageMeta({ title: 'Terms and Conditions', description: 'The terms for using Candybook, the NFT launchpad on Solana.', path: '/terms' });

const UPDATED = '4 December 2026';

export default function TermsPage() {
  const symbol = process.env.NEXT_PUBLIC_TOKEN_SYMBOL || 'CANDYBOOK';
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <article className="legal">
          <h1 className="page-title">Terms and Conditions</h1>
          <p className="note">Last updated {UPDATED}</p>

          <p>
            These terms apply to your use of Candybook (the &quot;site&quot;), an NFT launchpad on the Solana blockchain. By signing in, launching a collection or minting, you agree to them. If you
            don&apos;t agree, don&apos;t use the site.
          </p>

          <h2>1. Who can use Candybook</h2>
          <p>You must be at least 18 and allowed to use crypto services where you live. You are responsible for following the laws that apply to you, including tax rules.</p>

          <h2>2. Your account and wallet</h2>
          <p>
            You sign in through our login provider, which gives your account a Solana wallet. Keep your login secure: anyone with access to it can make transactions from your wallet. Blockchain
            transactions can&apos;t be reversed, so check every transaction before you confirm it.
          </p>

          <h2>3. Payments and fees</h2>
          <ul>
            <li>Every platform payment (mints, launch fees and platform fees) is made in ${symbol} at the live price shown before you confirm.</li>
            <li>The fee and price for each transaction are shown before you sign. Part of each platform fee may be burned.</li>
            <li>Network fees, account rent and storage costs are paid in SOL by the user making the transaction.</li>
            <li>Completed on-chain transactions are final and can&apos;t be refunded by us.</li>
          </ul>

          <h2>4. Launching a collection</h2>
          <ul>
            <li>You must own, or have permission to use, everything you upload: images, names, metadata and artwork.</li>
            <li>You set your collection&apos;s price, phases, royalties and payout wallets, and you are responsible for those choices and for what you promise your buyers.</li>
            <li>Your SOL deposit covers storage, rent and network fees for your launch. Any unused part is returned to your wallet when the mint closes.</li>
            <li>Files placed in permanent storage can&apos;t be deleted, by you or by us.</li>
          </ul>

          <h2>5. Content that isn&apos;t allowed</h2>
          <p>
            Don&apos;t upload or launch anything that infringes someone else&apos;s rights, impersonates a person or brand, is illegal, sexualises minors, promotes violence or hate, or is designed to scam or
            mislead buyers. We may hide or remove collections from the site, and stop serving their images, if they break these rules or the law.
          </p>

          <h2>6. Minting and buying</h2>
          <p>
            NFTs are made by their creators, not by Candybook. We don&apos;t guarantee any NFT&apos;s value, utility, resale price or what its creator does after the mint. Prices of ${symbol}, SOL and NFTs can
            go down as well as up, and you can lose what you spend.
          </p>

          <h2>7. The service</h2>
          <p>
            The site is provided &quot;as is&quot;. It depends on the Solana network and outside services (wallet login, storage, data providers) that can be slow or unavailable. We may change, pause or stop
            any feature at any time.
          </p>

          <h2>8. Limits on our liability</h2>
          <p>
            To the extent the law allows, Candybook is not liable for indirect or consequential losses, lost profits, losses caused by blockchain or third-party failures, or losses caused by your own
            login being used by someone else.
          </p>

          <h2>9. Changes to these terms</h2>
          <p>We may update these terms. The date at the top shows the latest version. Using the site after a change means you accept the new terms.</p>

          <h2>10. Contact</h2>
          <p>
            Support is on our Discord: questions about these terms, a launch, a payment or your account all go there.{' '}
            {process.env.NEXT_PUBLIC_DISCORD_URL ? (
              <a href={process.env.NEXT_PUBLIC_DISCORD_URL} target="_blank" rel="noopener noreferrer">
                Join the Candybook Discord
              </a>
            ) : (
              'The invite link is in the footer'
            )}
            . We never ask for your wallet&apos;s secret key or recovery phrase, there or anywhere else.
          </p>
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}
