import { sanitizeStoreLogoSvg } from "@/features/lib/sanitize-store-logo";
import { brandLogoSvg } from "@/features/platform/store-settings/lib/brand-logo";

/** The contractor's saved Store Settings logo and hue; initials only when no logo is saved. */
export function MerchantMark({ logoIcon, brandColor, initials, className = "size-9" }: {
  logoIcon?: string | null;
  logoColor?: string | null;
  brandColor: string;
  initials: string;
  className?: string;
}) {
  const safe = sanitizeStoreLogoSvg(brandLogoSvg(logoIcon));
  if (safe) {
    // Same brass mark as the website header (sf-brand__mark), so the portal and the site carry one logo.
    return <span aria-hidden="true" className="sf-brand__mark" dangerouslySetInnerHTML={{ __html: safe }} />;
  }
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-md text-xs font-bold text-white ${className}`} style={{ backgroundColor: brandColor }}>{initials}</span>;
}
