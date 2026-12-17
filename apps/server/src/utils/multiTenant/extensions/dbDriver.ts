import { databaseState } from "@/utils/database";
import { databaseWriteBlock } from "@/utils/database/settings";
import type { HostModule } from "../control";

export function assertReady() {
  if (databaseState().unavailable) throw Object.assign(new Error("数据源暂不可用"), { status: 503 });
}

export default {
  name: "dbDriver",
  access: { public: [], shared: [], user: [], unaudited: [] },
  prepare: async () => {},
  async beforeUnload() {
    const blocked = databaseWriteBlock();
    if (blocked) throw Object.assign(new Error(blocked), { status: 409 });
  },
} satisfies HostModule;
