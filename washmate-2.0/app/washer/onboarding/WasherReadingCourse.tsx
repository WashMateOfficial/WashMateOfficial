"use client";

import { useEffect, useRef, useState } from "react";

const slides = [
  { id: "sorting", title: "Sort every order carefully", body: ["Read the customer’s instructions and check every garment’s care label before starting.", "Separate whites, darks, colors, and delicate fabrics. Check pockets and keep each customer’s items physically separate from every other order.", "If an item is stained, damaged, unlabeled, or has special instructions you cannot safely follow, pause and contact WashMate support before washing it."], check: "I can identify how to separate garments and keep orders separate." },
  { id: "fabric-care", title: "Understand fabric care", body: ["Care labels take priority over assumptions. Check symbols and written instructions for washing, bleaching, drying, ironing, and professional care.", "Treat delicate fabrics, wool, silk, elastic, and items with special finishes cautiously. Do not guess when a label is unclear.", "Never promise stain removal or use an unapproved treatment. Report concerns before proceeding."], check: "I will follow each garment’s care label and flag uncertain items." },
  { id: "washing", title: "Use safe washing practices", body: ["Choose the cycle, temperature, and detergent amount based on care labels, machine instructions, and product directions.", "Do not overload a washer. Leave enough room for items to move freely and rinse properly.", "Never mix cleaning chemicals or combine products unless their labels explicitly say it is safe. Keep detergents secured and away from children and pets."], check: "I know how to choose appropriate settings and avoid unsafe chemical use." },
  { id: "drying-folding", title: "Dry and fold with care", body: ["Check drying instructions before selecting heat. Use lower heat or air drying when the label requires it.", "Confirm garments are fully dry before folding or packaging. If an item remains damp or develops an odor, address it before marking the order complete.", "Wash hands and use a clean, dry folding surface. Fold neatly and package each customer’s order separately."], check: "I will check drying requirements and fold on a clean surface." },
  { id: "quality-control", title: "Complete a quality check", body: ["Compare the finished items with the order details. Check that all items are present, clean, fully dry, and properly folded.", "Look for damage, color transfer, missed stains, or other concerns. Do not conceal a problem; document it through WashMate’s approved support process.", "Make sure the correct items are in the correct customer’s package before you report the order as finished."], check: "I will verify cleanliness, dryness, item count, and order separation." },
  { id: "customer-care", title: "Protect customers and communicate", body: ["Use customer information only to complete the assigned order. Never copy, share, photograph, or retain customer details outside WashMate.", "Follow order instructions and deadlines. Notify WashMate promptly about delays, damage, safety issues, or anything that could affect the customer’s order.", "Do not subcontract, exchange, or combine customer orders. Keep customer property secure and follow all WashMate procedures."], check: "I understand customer privacy, communication, and order-handling responsibilities." },
] as const;

type Props = { initialCompleted?: string[] };

export default function WasherReadingCourse({ initialCompleted = [] }: Props) {
  const [completed, setCompleted] = useState<string[]>(initialCompleted);
  const [active, setActive] = useState(0);
  const [atEnd, setAtEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const nextIndex = slides.findIndex((slide) => !completed.includes(slide.id));
  const currentIndex = nextIndex === -1 ? slides.length - 1 : Math.min(active, nextIndex);
  const slide = slides[currentIndex];
  const allComplete = completed.length === slides.length;

  useEffect(() => {
    let cancelled = false;
    fetch("/api/washer/onboarding/training", { cache: "no-store" }).then(async (response) => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load training progress.");
      if (!cancelled) setCompleted(result.slides.filter((item: { completed: boolean }) => item.completed).map((item: { id: string }) => item.id));
    }).catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not load training progress."); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const element = panel.current;
    if (element) setAtEnd(element.scrollHeight <= element.clientHeight + 8);
  }, [currentIndex]);

  function checkScroll() {
    const element = panel.current;
    if (!element) return;
    setAtEnd(element.scrollTop + element.clientHeight >= element.scrollHeight - 8);
  }

  async function markComplete() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/washer/onboarding/training", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slideId: slide.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save this slide.");
      const updated = [...new Set([...completed, slide.id])];
      setCompleted(updated);
      setAtEnd(false);
      setActive(Math.min(currentIndex + 1, slides.length - 1));
      if (panel.current) panel.current.scrollTop = 0;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save this slide.");
    } finally { setBusy(false); }
  }

  return <div className="dispatch-panel">
    <span className="mini-label">01 · REQUIRED SIX-PART READING COURSE</span>
    <h2>WashMate quality standards</h2>
    <p className="dispatch-help">Read each slide from beginning to end, then mark it complete. Slides unlock in order and your progress is saved to your account.</p>
    <div aria-label="Training progress" style={{ display: "flex", gap: 6, margin: "16px 0" }}>
      {slides.map((item, index) => <span key={item.id} title={item.title} style={{ height: 7, flex: 1, borderRadius: 8, background: completed.includes(item.id) ? "#26734d" : index === currentIndex ? "#c48b38" : "#dfe6df" }} />)}
    </div>
    <p className="dispatch-help"><strong>{completed.length} of 6 slides completed</strong></p>
    {allComplete ? <p className="dispatch-notice" role="status">All six reading slides are complete. The training quiz is now unlocked.</p> : <>
      <div ref={panel} onScroll={checkScroll} onLoad={checkScroll} style={{ maxHeight: 330, overflowY: "auto", border: "1px solid #e5ebe5", borderRadius: 14, padding: 20 }} tabIndex={0}>
        <span className="mini-label">SLIDE {currentIndex + 1} OF 6</span>
        <h3>{slide.title}</h3>
        {slide.body.map((paragraph) => <p key={paragraph} style={{ lineHeight: 1.75 }}>{paragraph}</p>)}
        <p style={{ marginTop: 24, fontWeight: 700 }}>{slide.check}</p>
      </div>
      {!atEnd && <p className="dispatch-help">Scroll to the bottom of this slide to enable completion.</p>}
      <button className="button button-dark" type="button" disabled={!atEnd || busy} onClick={() => void markComplete()}>{busy ? "Saving…" : "Mark slide complete →"}</button>
    </>}
    {error && <p className="dispatch-notice" role="alert">{error}</p>}
  </div>;
}
