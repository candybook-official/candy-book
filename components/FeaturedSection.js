import FeaturedCarousel from './FeaturedCarousel';

/** The "Featured projects" block (home page and /collections). Renders nothing when no banner is showing. */
export default function FeaturedSection({ items }) {
  if (!items?.length) return null;
  return (
    <section className="stack home-featured" aria-labelledby="featured-title">
      <h2 className="section-title big" id="featured-title">
        Featured projects
      </h2>
      <FeaturedCarousel items={items} />
    </section>
  );
}
