import { computed, nextTick, onBeforeUnmount, ref, watch, type ComponentPublicInstance, type Ref } from "vue";
import { defaultRangeExtractor, observeElementRect, useVirtualizer } from "@tanstack/vue-virtual";
import type { AgentMessage } from "./types";

export function useMessageVirtualizer(messages: Ref<AgentMessage[]>, isActive: () => boolean, retain?: (item: AgentMessage) => boolean) {
  const messageList = ref<HTMLDivElement>();
  const atLatestMessage = ref(true);
  const isScrolling = ref(false);
  let messageListInitialized = false;
  let messageScrollOffset = 0;
  let scrollIdleTimer: ReturnType<typeof setTimeout> | undefined;
  const messageKeys = computed(() => messages.value.map(item => item.id));
  // 流式消息始终挂载，切到历史记录时保留正在交互的工具表单。
  const retainedMessages = computed(() => messages.value.flatMap((item, index) => item.streaming || retain?.(item) ? [index] : []));
  const messageVirtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>(computed(() => {
    const keys = messageKeys.value;
    const retained = retainedMessages.value;
    return {
      count: keys.length,
      getScrollElement: () => messageList.value ?? null,
      getItemKey: (index: number) => keys[index]!,
      estimateSize: () => 240,
      overscan: 3,
      paddingStart: 12,
      anchorTo: "end" as const,
      followOnAppend: true,
      scrollEndThreshold: 48,
      measureElement: (element, _entry, instance) => {
        const height = isActive() ? element.offsetHeight : 0;
        if (height) return height;
        // active 先于祖先 v-show 恢复；隐藏时不能把零高度写入缓存。
        const index = instance.indexFromElement(element);
        return instance.itemSizeCache.get(instance.options.getItemKey(index)) ?? instance.options.estimateSize(index);
      },
      // ACT: v-show 隐藏时保留视口与行高，避免零尺寸清空正在输入的工具表单。
      observeElementRect: (instance, onChange) => observeElementRect(instance, rect => { if (rect.height) onChange(rect); }),
      rangeExtractor: range => [...new Set([...defaultRangeExtractor(range), ...retained])].sort((left, right) => left - right),
      onChange(instance) {
        if (!messageListInitialized || !isActive() || !messageList.value?.clientHeight) return;
        atLatestMessage.value = instance.isAtEnd();
        messageScrollOffset = instance.scrollOffset ?? 0;
      },
    };
  }));
  const visibleMessages = computed(() => messageVirtualizer.value.getVirtualItems().map(row => ({ row, item: messages.value[row.index]! })));

  function clearUserScroll() {
    scrollIdleTimer = undefined;
    isScrolling.value = false;
  }

  function markUserScroll() {
    isScrolling.value = true;
    clearTimeout(scrollIdleTimer);
    scrollIdleTimer = setTimeout(clearUserScroll, 140);
  }

  function handleMessageScroll() {
    if (!isScrolling.value) return;
    clearTimeout(scrollIdleTimer);
    scrollIdleTimer = setTimeout(clearUserScroll, 140);
  }

  function handleMessageKeydown(event: KeyboardEvent) {
    if (event.target !== event.currentTarget) return;
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) markUserScroll();
  }

  watch(isScrolling, scrolling => {
    // DOM 高度提交后让虚拟列表补偿此前被滚动范围截断的定位。
    if (!scrolling) messageVirtualizer.value._willUpdate();
  }, { flush: "post" });

  watch(messageList, (element, previous) => {
    clearTimeout(scrollIdleTimer);
    clearUserScroll();
    previous?.removeEventListener("scroll", handleMessageScroll);
    previous?.removeEventListener("wheel", markUserScroll);
    previous?.removeEventListener("touchstart", markUserScroll);
    previous?.removeEventListener("pointerdown", markUserScroll);
    previous?.removeEventListener("keydown", handleMessageKeydown);
    element?.addEventListener("scroll", handleMessageScroll, { passive: true });
    element?.addEventListener("wheel", markUserScroll, { passive: true });
    element?.addEventListener("touchstart", markUserScroll, { passive: true });
    element?.addEventListener("pointerdown", markUserScroll, { passive: true });
    element?.addEventListener("keydown", handleMessageKeydown);
  });

  let messageMeasurePending = false;

  function measureMessage(element: Element | ComponentPublicInstance | null) {
    const instance = messageVirtualizer.value;
    // 历史行和滚动期间只交给虚拟列表测量，保留 ResizeObserver，避免额外读取布局。
    if (!(element instanceof HTMLDivElement) || !element.dataset.liveMessage || isScrolling.value || !atLatestMessage.value || !isActive()) {
      instance.measureElement(element instanceof HTMLDivElement ? element : null);
      return;
    }
    const index = instance.indexFromElement(element);
    const height = element.offsetHeight;
    const changed = instance.itemSizeCache.get(instance.options.getItemKey(index)) !== height;
    instance.measureElement(element);
    if (!height || !changed) return;
    // 自动跟随时库可能跳过同步测量，在本次 DOM 提交内校正。
    instance.resizeItem(index, height);
    if (messageMeasurePending) return;
    messageMeasurePending = true;
    void nextTick(() => {
      messageMeasurePending = false;
      if (isActive() && !isScrolling.value && atLatestMessage.value) instance.scrollToEnd();
    });
  }

  watch([isActive, messageList], async ([active, element]) => {
    if (!element) {
      messageListInitialized = false;
      atLatestMessage.value = true;
      return;
    }
    if (!active) return;
    await nextTick();
    if (!isActive() || element !== messageList.value) return;
    if (!messageListInitialized || atLatestMessage.value) messageVirtualizer.value.scrollToEnd();
    else messageVirtualizer.value.scrollToOffset(messageScrollOffset);
    messageListInitialized = true;
  }, { immediate: true, flush: "post" });

  onBeforeUnmount(() => {
    clearTimeout(scrollIdleTimer);
    messageList.value?.removeEventListener("scroll", handleMessageScroll);
    messageList.value?.removeEventListener("wheel", markUserScroll);
    messageList.value?.removeEventListener("touchstart", markUserScroll);
    messageList.value?.removeEventListener("pointerdown", markUserScroll);
    messageList.value?.removeEventListener("keydown", handleMessageKeydown);
  });

  return { messageList, messageVirtualizer, visibleMessages, atLatestMessage, isScrolling, measureMessage };
}
