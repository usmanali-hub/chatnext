/**
 * Shopper-agent example: search, cart, checkout.
 * Checkout is approval-gated — money moves only after a human yes.
 * All calls below are hand-written examples, not production traces.
 */
import { scoreCalls, type ToolSchema } from "./toolgate.ts";

export const shopperTools: Record<string, ToolSchema> = {
  search_products: {
    description: "Search the store catalogue",
    inputSchema: {
      query: { type: "string", required: true },
      maxPrice: { type: "number", min: 0 },
    },
  },
  add_to_cart: {
    description: "Add one product to the cart",
    inputSchema: {
      productId: { type: "string", required: true, pattern: /^prod_[a-z0-9]+$/ },
      quantity: { type: "number", required: true, min: 1, max: 10 },
    },
  },
  checkout: {
    description: "Pay for the cart",
    requiresApproval: true,
    inputSchema: {
      cartId: { type: "string", required: true },
      currency: { type: "string", required: true, enum: ["USD", "EUR", "GBP"] },
    },
  },
};

const calls = [
  { toolName: "search_products", args: { query: "running shoes", maxPrice: 120 } },
  { toolName: "add_to_cart", args: { productId: "prod_a1", quantity: 1 } },
  { toolName: "add_to_cart", args: { productId: "shoes", quantity: 1 } }, // bad id shape
  { toolName: "add_to_cart", args: { productId: "prod_a1", quantity: 50 } }, // over max
  { toolName: "checkout", args: { cartId: "cart_9", currency: "USD" } }, // needs approval
  { toolName: "refund_everything", args: {} }, // invented tool
];

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = scoreCalls(shopperTools, calls);
  console.log(`${result.passed}/${result.total} calls pass the gate, ${result.approval} need approval`);
  for (const failure of result.failures) console.log(`  blocked: ${failure}`);
}
