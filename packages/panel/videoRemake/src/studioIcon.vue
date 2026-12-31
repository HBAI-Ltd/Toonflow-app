<template>
  <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor"
    stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="icons[name]" />
  </svg>
</template>

<script setup lang="ts">
const icons = {
  image: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 14 5-5 4 4 4-5 5 5M15 7.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z",
  send: "M12 20V4m-7 7 7-7 7 7",
  plus: "M4 12h16M12 4v16",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.6M3 12h.6M3 18h.6",
  summary: "M3 4h5v6H3zM3 14h5v6H3zM12 5h9m-9 4h7m-7 6h9m-9 4h7",
  film: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7 3v18M17 3v18M3 8h4m10 0h4M3 16h4m10 0h4M7 12h10",
  video: "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm5 4 5 3-5 3Z",
  magic: "m3 18 12-12 3 3L6 21l-3-3Zm9-9 3 3M6 2v6M3 5h6m10-3v2m-1-1h2m-1 10v7m-3.5-3.5h7",
  power: "M12 3v9M7 5a9 9 0 1 0 10 0",
  layers: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
  check: "m5 12 4.5 4.5L19 7",
  back: "m14.5 6-6 6 6 6",
  next: "m9.5 6 6 6-6 6",
  upload: "M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
  download: "M12 3v13m-5-5 5 5 5-5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-9-5v5l3 2",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm0 4h18",
};
defineProps<{ name: keyof typeof icons }>();
</script>
