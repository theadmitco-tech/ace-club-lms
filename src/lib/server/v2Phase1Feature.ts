import 'server-only';
import { v2CourseSalesAllowed, v2Phase1SurfacesAllowed } from '@/lib/v2Environment';

// Catalogue and My access: Preview, local development, or an approved Production release.
export function isV2Phase1PreviewEnabled(): boolean {
  return v2Phase1SurfacesAllowed(process.env);
}

/** Course page, checkout, renewal and every link to them. */
export function isV2CourseSalesEnabled(): boolean {
  return v2CourseSalesAllowed(process.env);
}
