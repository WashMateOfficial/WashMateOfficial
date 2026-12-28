import Link from "next/link";
import { notFound } from "next/navigation";

const policies = {
  terms: { title: "WashMate Terms of Service", description: "The terms governing use of the WashMate marketplace." },
  privacy: { title: "WashMate Privacy Policy", description: "How WashMate collects, uses, protects, and handles personal information." },
  refunds: { title: "WashMate Refund & Cancellation Policy", description: "Customer and Washer cancellation, reassignment, refund, and appeal procedures." },
} as const;

export function generateStaticParams() {
  return Object.keys(policies).map((slug) => ({ slug }));
}

export default async function PolicyDraftPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!(slug in policies)) notFound();
  const policy = policies[slug as keyof typeof policies];
  return (
    <main style={{ minHeight: "100vh", padding: "48px 22px", background: "#f7f8f4", color: "#243b2e" }}>
      <article style={{ maxWidth: 760, margin: "0 auto", background: "#fff", border: "1px solid #dfe8df", borderRadius: 18, padding: 28 }}>
        <Link href="/" style={{ display: "inline-block", marginBottom: 24 }}>← WashMate home</Link>
        <p style={{ color: "#8b5b16", fontWeight: 800, letterSpacing: 1, fontSize: 11 }}>DRAFT · NOT PUBLISHED</p>
        <h1 style={{ fontSize: 32, lineHeight: 1.15, margin: "8px 0 12px" }}>{policy.title}</h1>
        <p style={{ lineHeight: 1.7 }}>{policy.description}</p>
        <div role="alert" style={{ marginTop: 24, padding: 18, borderRadius: 12, background: "#fff8e8", border: "1px solid #ead7a9", lineHeight: 1.65 }}>
          This policy is still a draft and has not completed legal review or publication. It is not currently available for acceptance and should not be treated as final legal terms. WashMate will publish the approved document here before enabling mandatory policy acceptance.
        </div>
        <p style={{ marginTop: 24, lineHeight: 1.7 }}>
          Questions? Contact <a href="mailto:washmate56@gmail.com">washmate56@gmail.com</a>.
        </p>
      </article>
    </main>
  );
}
