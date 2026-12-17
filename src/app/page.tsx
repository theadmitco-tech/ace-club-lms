import Home from './HomePage';
import { isV2CourseSalesEnabled } from '@/lib/server/v2Phase1Feature';

export default function HomePage() {
  return <Home showCourseCatalogue={isV2CourseSalesEnabled()} />;
}
