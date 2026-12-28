import { computed, nextTick, ref, watch, type ComponentPublicInstance, type Ref } from "vue";
import { defaultRangeExtractor, observeElementRect, useVirtualizer } from "@tanstack/vue-virtual";
import type { AgentMessage } from "./types";

export function useMessageVirtualizer(messages: Ref<AgentMessage[]>, isActive: () => boolean, retain?: (item: AgentMessage) => boolean) {
  const messageList = ref<HTMLDivElement>();
  const atLatestMessage = ref(true);
  const isScrolling = ref(false);
  let messageListInitialized = false;
  let messageScrollOffset = 0;
  let scrollOrigin: number | undefined;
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
    scrollOrigin = undefined;
    scrollIdleTimer = undefined;
    isScrolling.value = false;
  }

  function scheduleScrollEnd() {
    clearTimeout(scrollIdleTimer);
    scrollIdleTimer = setTimeout(clearUserScroll, 140);
  }

  function atBottom(list: HTMLDivElement) {
    return list.scrollHeight - list.clientHeight - list.scrollTop <= 1;
  }

  function markUserScroll(event?: Event) {
    const list = messageList.value;
    if (!list || isScrolling.value) return;
    if (event instanceof WheelEvent) {
      if (event.defaultPrevented || !event.deltaY) return;
      if (event.deltaY > 0 ? atBottom(list) : list.scrollTop <= 1) return;
    }
    scrollOrigin ??= list.scrollTop;
    scheduleScrollEnd();
  }

  function handleMessageScroll() {
    const list = messageList.value;
    if (!list || scrollOrigin === undefined || scrollOrigin === list.scrollTop) return;
    scrollOrigin = list.scrollTop;
    // 滚轮可能落在内容增高与自动跟随之间。滚动落到底部时无需暂停或续期。
    if (atBottom(list)) return;
    isScrolling.value = true;
    scheduleScrollEnd();
  }

  function handlePointerDown(event: PointerEvent) {
    if (event.target === event.currentTarget) markUserScroll();
  }

  function handleMessageKeydown(event: KeyboardEvent) {
    if (event.target !== event.currentTarget) return;
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) markUserScroll();
  }

  watch(isScrolling, scrolling => {
    // DOM 高度提交后让虚拟列表补偿此前被滚动范围截断的定位。
    if (!scrolling) messageVirtualizer.value._willUpdate();
  }, { flush: "post" });

  watch(messageList, (element, _previous, onCleanup) => {
    if (!element) return;
    element.addEventListener("scroll", handleMessageScroll, { passive: true });
    element.addEventListener("wheel", markUserScroll, { passive: true });
    element.addEventListener("touchmove", markUserScroll, { passive: true });
    element.addEventListener("pointerdown", handlePointerDown, { passive: true });
    element.addEventListener("keydown", handleMessageKeydown);
    onCleanup(() => {
      clearTimeout(scrollIdleTimer);
      clearUserScroll();
      element.removeEventListener("scroll", handleMessageScroll);
      element.removeEventListener("wheel", markUserScroll);
      element.removeEventListener("touchmove", markUserScroll);
      element.removeEventListener("pointerdown", handlePointerDown);
      element.removeEventListener("keydown", handleMessageKeydown);
    });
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

  watch([isActive, messageList], async ([active, element], [, previousElement]) => {
    if (!element) {
      if (!previousElement) return;
      messageListInitialized = false;
      atLatestMessage.value = true;
      // 弹窗销毁滚动容器时释放行引用和历史行高，v-show 隐藏仍保留测量结果。
      messageVirtualizer.value.measureElement(null);
      messageVirtualizer.value._willUpdate();
      messageVirtualizer.value.measure();
      return;
    }
    if (!active) return;
    await nextTick();
    if (!isActive() || element !== messageList.value) return;
    if (!messageListInitialized || atLatestMessage.value) messageVirtualizer.value.scrollToEnd();
    else messageVirtualizer.value.scrollToOffset(messageScrollOffset);
    messageListInitialized = true;
  }, { immediate: true, flush: "post" });

  return { messageList, messageVirtualizer, visibleMessages, atLatestMessage, isScrolling, measureMessage };
}
