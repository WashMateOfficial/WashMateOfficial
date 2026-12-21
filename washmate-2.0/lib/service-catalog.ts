export type LaundryService = {
  id: string;
  name: string;
  shortName: string;
  description: string;
  icon: string;
  pricingMode: "per-pound" | "custom-quote";
  pricePerPoundCents?: number;
  minimumCents?: number;
  customerPriceLabel: string;
  turnaroundLabel: string;
  note?: string;
  activeForInstantCheckout: boolean;
};

export const LAUNDRY_SERVICE_CATALOG: LaundryService[] = [
  {
    id: "wash-fold",
    name: "Standard wash, dry & fold",
    shortName: "Wash & Fold",
    description: "Everyday clothing washed, dried, and neatly folded by an eligible local washer.",
    icon: "✳",
    pricingMode: "per-pound",
    pricePerPoundCents: 189,
    minimumCents: 2500,
    customerPriceLabel: "$1.89/lb · $25 minimum",
    turnaroundLabel: "Pickup window selected at booking; delivery timing confirmed with your washer.",
    activeForInstantCheckout: true,
  },
  {
    id: "mixed",
    name: "Mixed everyday laundry",
    shortName: "Mixed Load",
    description: "A typical combination of everyday clothing and washable household fabrics.",
    icon: "▤",
    pricingMode: "per-pound",
    pricePerPoundCents: 189,
    minimumCents: 2500,
    customerPriceLabel: "$1.89/lb · $25 minimum",
    turnaroundLabel: "Pickup window selected at booking; delivery timing confirmed with your washer.",
    activeForInstantCheckout: true,
  },
  {
    id: "bedding",
    name: "Bedding & linens",
    shortName: "Bedding",
    description: "Sheets, pillowcases, quilts, blankets, and other household linens.",
    icon: "⌂",
    pricingMode: "custom-quote",
    customerPriceLabel: "Custom quote",
    turnaroundLabel: "Confirmed after an eligible washer reviews the items.",
    note: "Washer must list bedding capability.",
    activeForInstantCheckout: false,
  },
  {
    id: "bulky",
    name: "Bulky items & comforters",
    shortName: "Bulky Items",
    description: "Oversized blankets, comforters, and items that need larger-capacity equipment.",
    icon: "▱",
    pricingMode: "custom-quote",
    customerPriceLabel: "Custom quote",
    turnaroundLabel: "Confirmed after an eligible washer reviews the items.",
    note: "Washer must have the required capacity and comforter capability.",
    activeForInstantCheckout: false,
  },
  {
    id: "delicate",
    name: "Delicate garment care",
    shortName: "Delicates",
    description: "Garments that need gentle handling, special wash instructions, or extra care.",
    icon: "♡",
    pricingMode: "custom-quote",
    customerPriceLabel: "Custom quote",
    turnaroundLabel: "Confirmed with a washer who offers delicate-garment care.",
    note: "Please include fabric and care-label details in your laundry notes.",
    activeForInstantCheckout: false,
  },
  {
    id: "special",
    name: "Special-care laundry",
    shortName: "Special Care",
    description: "Stain concerns, unusual fabrics, and other requests that need individual review.",
    icon: "✧",
    pricingMode: "custom-quote",
    customerPriceLabel: "Custom quote",
    turnaroundLabel: "Confirmed after WashMate reviews the request.",
    note: "Stain treatment and fragrance preferences can be requested; no add-on charge is applied until confirmed.",
    activeForInstantCheckout: false,
  },
];

export const LAUNDRY_ADD_ON_REQUESTS = [
  { id: "stain-treatment", name: "Stain-treatment request", description: "Tell us about stains and the affected items; availability and any price are confirmed first." },
  { id: "fragrance-preference", name: "Fragrance preference", description: "Tell us whether you prefer fragrance-free or a preferred scent; availability is confirmed with the washer." },
] as const;

export function getLaundryService(serviceId: string) {
  return LAUNDRY_SERVICE_CATALOG.find((service) => service.id === serviceId) ?? LAUNDRY_SERVICE_CATALOG[0];
}
