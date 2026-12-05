import CandySky from '../components/CandySky';
import Loader from '../components/Loader';

/** Shown while any page loads: the candy sky and the bouncing candy. */
export default function Loading() {
  return (
    <div className="route-loading">
      <CandySky />
      <Loader page label="Loading" />
    </div>
  );
}
