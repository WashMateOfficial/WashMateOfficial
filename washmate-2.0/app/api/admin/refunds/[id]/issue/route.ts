import { POST as issueSquareRefund } from "../../square/route";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const headers = new Headers(request.headers);
  headers.set("content-type", "application/json");
  const forwarded = new Request(request.url, {
    method: "POST",
    headers,
    body: JSON.stringify({ refundRequestId: id }),
  });
  return issueSquareRefund(forwarded);
}
