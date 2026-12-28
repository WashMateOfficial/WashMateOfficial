// Backward-compatible route alias. Square's sole registered endpoint must be
// /api/square/webhook; keep all processing in that canonical implementation.
export { POST, runtime } from "../../square/webhook/route";
