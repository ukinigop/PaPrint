export type Account = {
  id: string;
  name: string;
  email: string;
  phone: string;
  accountType: "customer" | "owner" | "admin";
  needsProfile?: boolean;
  savedShops: string[];
  defaultPaper: "A4" | "Letter" | "Legal";
  reducedMotion: boolean;
};
export type OwnerIdSide = "front" | "back";
export type GcashRecipient = { name: string; mobile: string };
export type ShopDetailChanges = Partial<Pick<Shop, "name" | "representative" | "contact" | "email" | "hours" | "monoRate" | "colorRate" | "colorRateMax">>;

export type Shop = {
  _id: string;
  __v?: number;
  name: string;
  address: string;
  coordinates?: { latitude: number; longitude: number } | null;
  savedCount?: number;
  queue?: {
    preparing: number;
    printing: number;
    ready: number;
    ongoing: number;
  };
  locationAddress?: string;
  detailsRequest?: { requestId: string; status: "pending" | "approved" | "rejected"; changes: ShopDetailChanges; requestedAt: string; reason?: string };
  locationRequest?: {
    requestId: string;
    address: string;
    coordinates: { latitude: number; longitude: number };
    status: "pending" | "approved" | "rejected";
    requestedAt: string;
    reviewedAt?: string;
    reason?: string;
  };
  distance: string;
  estimate: string;
  rating: number;
  open: boolean;
  hidden?: boolean;
  deletedAt?: string;
  accent: string;
  monoRate: number;
  colorRate: number;
  colorRateMax?: number | null;
  contact?: string;
  acceptsGcash?: boolean;
  gcashRecipient?: GcashRecipient;
  gcashQr?: { _id: string };
  hours?: string;
  registrationStatus?: "draft" | "submitted" | "approved" | "rejected";
  submissionVersion?: number;
  rejectionReason?: string;
  reviews?: {
    reviewer: string;
    decision: string;
    reason: string;
    at: string;
    submissionVersion: number;
  }[];
  representative?: string;
  email?: string;
  documents?: { _id: string; name: string; size: number }[];
  ownerIdPhotos?: { _id: string; side: OwnerIdSide }[];
  photos?: { _id: string }[];
};
export type PrintFile = {
  _id: string;
  digest?: string;
  name: string;
  pages: number;
  size: number;
};
export type Settings = {
  paper: "A4" | "Letter" | "Legal";
  color: "Black & white" | "Color";
  sides: "Single-sided" | "Double-sided";
  copies: number;
  pageRange?: string;
  finishing?: "No binding";
};
export type CashConfirmation = {
  state: "pending" | "disputed" | "confirmed" | "dismissed";
  reportedAt: string;
  deadline: string;
  dispute?: { reason: string; at: string };
  resolution?: { source: "shop" | "automatic" | "admin"; at: string; reason?: string };
};
export type GcashPayment = {
  reference: string;
  state: "pending" | "disputed" | "confirmed" | "dismissed";
  submittedAt: string;
  dispute?: { reason: string; at: string };
  resolution?: { source: "shop" | "admin"; at: string; reason?: string };
};

export type PrintQuote = {
  amountMin: number;
  amountMax?: number;
  offeredAt?: string;
};

export type Order = {
  _id: string;
  customer: string;
  customerName?: string;
  shop: Shop;
  files: (PrintFile & { upload: string })[];
  settings: Settings;
  notes: string;
  amount: number;
  paymentMethod?: "pickup" | "gcash";
  paymentStatus?: "paid" | "unpaid";
  cashConfirmation?: CashConfirmation;
  printQuote?: PrintQuote;
  gcashRecipient?: GcashRecipient;
  gcashQr?: { _id: string };
  gcashPayment?: GcashPayment;
  pages: number;
  status:
    | "Awaiting quote"
    | "Awaiting payment"
    | "Queued"
    | "Printing"
    | "Ready for pickup"
    | "Collected"
    | "Cancelled"
    | "Rejected";
  outcome?: {
    actorId: string;
    actorRole: "customer" | "owner" | "shop";
    at: string;
    reason: string;
  };
  pickupCode: string;
  pickupConfirmation?: {
    customerAt?: string;
    shopAt?: string;
    completeAfter?: string;
    completedAt?: string;
    completedBy?: "both" | "timeout";
  };
  createdAt: string;
  readyAt?: string;
  requestedPickupAt?: string;
  estimatedPickupAt?: string;
  pickupEstimateUpdatedAt?: string;
  pickupEstimateUpdatedBy?: string;
  pickupEstimateVersion?: number;
  pushState: string;
};
