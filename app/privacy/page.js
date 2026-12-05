import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';

export const metadata = pageMeta({ title: 'Privacy Policy', description: 'What Candybook collects, why, and who it is shared with.', path: '/privacy' });

const UPDATED = '4 December 2026';

export default function PrivacyPage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <article className="legal">
          <h1 className="page-title">Privacy Policy</h1>
          <p className="note">Last updated {UPDATED}</p>

          <p>This policy explains what Candybook collects when you use the site, why, and who it is shared with.</p>

          <h2>1. What we collect</h2>
          <ul>
            <li>
              <strong>Login details:</strong> the email or social account you sign in with, handled by our login provider, and your account&apos;s wallet address.
            </li>
            <li>
              <strong>What you create:</strong> collection details, images, metadata, allowlists and payout wallets you upload.
            </li>
            <li>
              <strong>Activity:</strong> the mints, launches, airdrops, buys and sells you make through the site, and their transaction records.
            </li>
            <li>
              <strong>Technical data:</strong> IP address, browser type and request logs, used to run and protect the site.
            </li>
          </ul>

          <h2>2. Public by design</h2>
          <p>
            Solana is a public blockchain. Your wallet address, the NFTs it holds and every transaction it makes are visible to anyone and can&apos;t be deleted. Collection images and metadata put in
            permanent storage are also public and permanent.
          </p>

          <h2>3. How we use it</h2>
          <ul>
            <li>To sign you in and run your wallet, launches and mints.</li>
            <li>To show collection pages, analytics and your NFTs.</li>
            <li>To prevent abuse, fix problems and keep records of payments and fees.</li>
          </ul>

          <h2>4. Who we share it with</h2>
          <p>
            Only the services the site needs to work: our login and wallet provider, Solana network and data providers, the permanent storage network, and our image delivery network. We don&apos;t sell your
            personal information.
          </p>

          <h2>5. Stored in your browser</h2>
          <p>We keep small settings in your browser, such as your light or dark theme and the referral link you arrived from. Our login provider may use its own cookies to keep you signed in.</p>

          <h2>6. How long we keep it</h2>
          <p>We keep account and transaction records for as long as your account exists and as needed for our records. Uploaded zips are deleted from our server once a collection is live.</p>

          <h2>7. Your choices</h2>
          <p>
            You can ask us to delete your account details we hold. We can&apos;t remove anything that is on the blockchain or in permanent storage.
          </p>

          <h2>8. Children</h2>
          <p>Candybook isn&apos;t for anyone under 18.</p>

          <h2>9. Changes</h2>
          <p>We may update this policy. The date at the top shows the latest version.</p>

          <h2>10. Contact</h2>
          <p>Questions about your data? Reach us through the links in the footer.</p>
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}
