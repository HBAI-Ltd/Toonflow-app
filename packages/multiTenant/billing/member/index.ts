import type { UserModule } from "@toonflow/multi-tenant-scaffold/member/types";
import type { BillingSnapshot } from "../config";
import accountWallet from "./accountWallet.vue";

export default {
  name: "billing",
  accountSections: [accountWallet],
  indicators: {
    async "home.balance"({ request, signal }) {
      const { wallet, unit } = await request<BillingSnapshot>({ method: "GET", url: "/api/multiTenant/billing/own/balance", signal });
      return { text: `${wallet.balance} ${unit}` };
    },
  },
} satisfies UserModule;
