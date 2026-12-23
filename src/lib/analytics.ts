/**
 * GA4 e-commerce events. Google Tag Manager (public/index.html) loads the
 * Google tag of this stream; gtag() commands pushed to the dataLayer are
 * picked up by it, so no separate GA4 event tag is needed in the container.
 *
 * No personal data goes out: no phone, name, email or address.
 */
// the stream whose property the site owner reads; GTM also loads G-TWE5ED0J7C,
// which gets only its own pageviews, not purchases
const GA_MEASUREMENT_ID = "G-E20Z83MBSG";

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

function gtag(..._args: unknown[]) {
  window.dataLayer = window.dataLayer || [];
  // the Google tag reads the arguments object itself, not an array
  // eslint-disable-next-line prefer-rest-params
  window.dataLayer.push(arguments);
}

export type PurchaseItem = {
  item_id: string;
  item_name: string;
  /** one unit, UAH */
  price: number;
  quantity: number;
};

export type PurchaseData = {
  /** the goods after discounts and bonuses, without delivery, UAH */
  value: number;
  /** delivery fee, UAH; absent when delivery is free or the order is picked up */
  shipping?: number;
  items: PurchaseItem[];
};

const SENT_KEY = "ga_sent_transactions";
const PENDING_KEY = "ga_pending_purchase";
// a payment abandoned for longer than this is not counted when it is completed
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

const readJson = <T>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
};

const wasSent = (transactionId: string) =>
  (readJson<string[]>(SENT_KEY) ?? []).includes(transactionId);

const markSent = (transactionId: string) => {
  const sent = readJson<string[]>(SENT_KEY) ?? [];
  // the last few orders are enough to stop a reload from sending one again
  localStorage.setItem(
    SENT_KEY,
    JSON.stringify([...sent, transactionId].slice(-20))
  );
};

/**
 * Once per order: when the server has created it (cash) or reported it paid
 * (online payment). A second call with the same number does nothing.
 */
export const trackPurchase = (
  transactionId: string | number | null | undefined,
  data: PurchaseData
) => {
  if (transactionId === null || transactionId === undefined) {
    return;
  }
  const id = String(transactionId).trim();
  if (!id || wasSent(id)) {
    return;
  }
  markSent(id);
  gtag("event", "purchase", {
    send_to: GA_MEASUREMENT_ID,
    transaction_id: id,
    value: data.value,
    currency: "UAH",
    ...(data.shipping ? { shipping: data.shipping } : {}),
    // no debug_mode here: the Google tag loaded by GTM sends it as a plain
    // parameter, not the DebugView flag; use GTM Preview (Tag Assistant) instead
    items: data.items,
  });
};

/** An online-paid order: kept until the payment is confirmed. */
export const savePendingPurchase = (data: PurchaseData) => {
  localStorage.setItem(
    PENDING_KEY,
    JSON.stringify({ data, savedAt: Date.now() })
  );
};

/** Called once the order is paid, with the number the customer sees. */
export const trackPendingPurchase = (transactionId: string | undefined) => {
  const pending = readJson<{ data: PurchaseData; savedAt: number }>(
    PENDING_KEY
  );
  if (!pending || !transactionId) {
    return;
  }
  localStorage.removeItem(PENDING_KEY);
  if (Date.now() - pending.savedAt > PENDING_TTL_MS) {
    return;
  }
  trackPurchase(transactionId, pending.data);
};
