import Image from "next/image";
import { cn } from "@/lib/utils";
import { PRODUCT_NAME, PRODUCT_TAGLINE } from "@/lib/product";

/**
 * The Taxus lockup: the mark, the product name at a size that reads as the
 * primary brand on the page, and the Halool attribution immediately beneath
 * it. Used anywhere the product introduces itself — the marketing page, the
 * auth screens, the workspace sidebar — so the pairing is always identical.
 *
 * A plain server component: it renders static markup, so it costs nothing in
 * the client bundle.
 */

const SIZES = {
  sm: { logo: 36, name: "text-xl", tagline: "text-[11px]", gap: "gap-2.5" },
  md: { logo: 52, name: "text-3xl", tagline: "text-xs", gap: "gap-3" },
  lg: { logo: 76, name: "text-5xl", tagline: "text-sm", gap: "gap-4" },
} as const;

export type BrandSize = keyof typeof SIZES;

export function BrandLockup({
  size = "md",
  orientation = "horizontal",
  className,
  subtitle,
}: {
  size?: BrandSize;
  orientation?: "horizontal" | "vertical";
  className?: string;
  subtitle?: string;
}) {
  const s = SIZES[size];
  const vertical = orientation === "vertical";

  return (
    <div
      className={cn(
        "flex",
        vertical ? "flex-col items-center text-center" : "items-center",
        s.gap,
        className
      )}
    >
      <Image
        src="/logo-taxus.png"
        alt={PRODUCT_NAME}
        width={s.logo}
        height={s.logo}
        priority
        className="shrink-0"
      />
      <div className={cn(vertical && "flex flex-col items-center")}>
        <span className={cn("block font-heading font-semibold leading-none text-primary-900", s.name)}>
          {PRODUCT_NAME}
        </span>
        <span
          className={cn(
            "mt-1 flex items-center gap-1.5 font-medium uppercase tracking-wide text-neutral-700",
            s.tagline,
            vertical && "justify-center"
          )}
        >
          {PRODUCT_TAGLINE}
        </span>
        {subtitle && <span className="mt-1 block text-sm text-neutral-700">{subtitle}</span>}
      </div>
    </div>
  );
}

/**
 * The attribution line for page footers and card feet, with the Halool mark
 * alongside the words.
 */
export function BrandFooterNote({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs text-neutral-700", className)}>
      <Image src="/logo-halool.png" alt="Halool" width={16} height={16} className="rounded-[2px]" />
      {PRODUCT_NAME} — {PRODUCT_TAGLINE}
    </span>
  );
}
