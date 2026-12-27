import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 1000;
const PUBLIC_REVIEW_LIMIT = 60;

export async function GET() {
  try {
    const db = createAdminClient();
    let offset = 0;
    let reviewCount = 0;
    let ratingTotal = 0;
    const publicReviews: {
      id: string;
      rating: number;
      review_text: string;
      month: string;
    }[] = [];

    // Keep the public feed capped, but calculate its aggregate from every
    // approved rating so the displayed count and average never stop at 60.
    while (true) {
      const { data, error } = await db
        .from("washer_reviews")
        .select("id,rating,review_text,public_consent,created_at")
        .eq("status", "approved")
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) throw error;

      const page = data ?? [];
      for (const review of page) {
        const rating = Number(review.rating);
        reviewCount += 1;
        ratingTotal += rating;

        if (
          publicReviews.length < PUBLIC_REVIEW_LIMIT &&
          review.public_consent &&
          review.review_text
        ) {
          publicReviews.push({
            id: review.id,
            rating,
            review_text: review.review_text,
            month: new Date(review.created_at).toLocaleDateString("en-US", {
              month: "long",
              year: "numeric",
            }),
          });
        }
      }

      if (page.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }

    return NextResponse.json(
      {
        reviews: publicReviews,
        review_count: reviewCount,
        average_rating: reviewCount ? ratingTotal / reviewCount : null,
      },
      { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" } },
    );
  } catch (error) {
    console.error("Public review feed failed:", error);
    return NextResponse.json(
      { error: "Customer reviews are temporarily unavailable." },
      { status: 500 },
    );
  }
}
