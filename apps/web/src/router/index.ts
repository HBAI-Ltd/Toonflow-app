import { createRouter, createWebHashHistory } from "vue-router";
import { useHelloStore } from "@/stores/hello";
import { useWorkspaceStore } from "@/stores/workspace";
import { publicWeb } from "@/stores/multiTenant";
import { browserOnly, singleHtml } from "@toonflow2/webHook/features";
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: "/",
      redirect: () => publicWeb.value ? "/home" : "/hello",
    },
    {
      path: "/hello",
      beforeEnter: async to => {
        if (browserOnly && !to.redirectedFrom) return true;
        return publicWeb.value || await useHelloStore().load() ? { path: "/home", replace: true } : true;
      },
      component: () => import("@/pages/hello/index.vue"),
    },
    {
      path: "/home",
      component: () => import("@/pages/home/index.vue"),
    },
    {
      path: "/canvas",
      redirect: "/workspace",
    },
    {
      path: "/workspace",
      beforeEnter: () => (publicWeb.value || singleHtml) && !useWorkspaceStore().project ? { path: "/home", replace: true } : true,
      component: () => import("@/pages/workspace/host.vue"),
    },
    { path: "/multiTenant/:pathMatch(.*)*", redirect: "/home" },
  ],
});
export default router;
