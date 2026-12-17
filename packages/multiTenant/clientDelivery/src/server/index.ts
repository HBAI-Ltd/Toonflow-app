import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";
import { deliveries } from "./tables";

export default {
  name: "clientDelivery",
  access: { public: [], shared: [], user: [], unaudited: [] },
  async prepare() { await deliveries(); },
} satisfies HostModule;
