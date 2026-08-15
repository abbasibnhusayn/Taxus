import { NextResponse } from "next/server";
import { withSystem } from "@/lib/db";
import { downloadBlob } from "@/lib/blobs";

export const dynamic = "force-dynamic";

/**
 * Serves a firm's logo without a session.
 *
 * An invoice email is opened in a mail client that carries no cookies, so the
 * logo it references has to be publicly readable. Only the logo is exposed:
 * the key comes from public_tenant_logo() (migration 0004), a SECURITY DEFINER
 * function that returns exactly one column and nothing else about the tenant.
 */
export async function GET(_request: Request, { params }: { params: { tenantId: string } }) {
  const tenantId = params.tenantId;

  if (!/^[0-9a-fA-F-]{36}$/.test(tenantId)) {
    return new NextResponse("Not found", { status: 404 });
  }

  let key: string | null = null;
  try {
    const rows = await withSystem((tx) => tx`select public_tenant_logo(${tenantId}::uuid) as logo_blob_key`);
    key = (rows[0]?.logo_blob_key as string) ?? null;
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }

  if (!key) return new NextResponse("Not found", { status: 404 });

  const blob = await downloadBlob(key);
  if (!blob) return new NextResponse("Not found", { status: 404 });

  return new NextResponse(Buffer.from(blob.data), {
    headers: {
      "Content-Type": blob.contentType || "image/png",
      // Long enough that a mail client does not re-fetch on every open, short
      // enough that a re-uploaded logo appears the same day.
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
}
