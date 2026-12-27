/// easeOutCubic：起步快、接近目标时逐渐减速，避免浏览器原生 smooth 滚动的匀速/急停感。
function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

// 每个滚动容器至多一段进行中的动画：新动画自动顶掉旧的（正文连续滚动时大纲跟随、
// 连续点大纲/搜索下一个时都靠这个保证动画接续而不是叠加）。
const activeAnimations = new WeakMap<HTMLElement, () => void>();

/** 取消容器上进行中的滚动动画（用户滚轮/触摸/按键时调用，把滚动控制权交还用户） */
export function cancelScrollAnimation(container: HTMLElement): void {
  activeAnimations.get(container)?.();
}

/**
 * 用 requestAnimationFrame 把容器平滑滚动到目标 scrollTop（先快后慢）。
 * 时长随距离自适应并封顶，返回取消函数；同一容器上的新动画会自动取消上一段。
 * onComplete 在动画自然结束或被取消（含被同容器新动画顶掉）时触发。
 */
export function animateScrollTo(
  container: HTMLElement,
  targetTop: number | (() => number),
  onComplete?: () => void
): () => void {
  cancelScrollAnimation(container);
  const isDynamic = typeof targetTop === "function";
  const resolveTarget = isDynamic ? targetTop : () => targetTop;
  const start = container.scrollTop;
  const initialDelta = resolveTarget() - start;
  if (initialDelta === 0) return () => {};

  const duration = Math.min(900, 250 + Math.abs(initialDelta) * 0.25);
  const startTime = performance.now();
  let rafId = 0;
  let finished = false;
  let settleFrames = 0;

  const finish = () => {
    if (finished) return;
    finished = true;
    if (activeAnimations.get(container) === cancel) {
      activeAnimations.delete(container);
    }
    onComplete?.();
  };

  const cancel = () => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(rafId);
    // 仅当 map 里存的还是本动画时才清除，避免误删后启动的动画
    if (activeAnimations.get(container) === cancel) {
      activeAnimations.delete(container);
    }
    onComplete?.();
  };

  const settle = () => {
    if (finished) return;
    const currentTarget = resolveTarget();
    if (Math.abs(currentTarget - container.scrollTop) > 2 && settleFrames < 5) {
      container.scrollTop = Math.round(currentTarget);
      settleFrames += 1;
      rafId = requestAnimationFrame(settle);
      return;
    }
    finish();
  };

  const step = (now: number) => {
    if (finished) return;
    const t = Math.min(1, (now - startTime) / duration);
    const currentTarget = resolveTarget();
    container.scrollTop = Math.round(start + (currentTarget - start) * easeOutCubic(t));
    if (t < 1) {
      rafId = requestAnimationFrame(step);
    } else if (isDynamic) {
      // content-visibility: auto 块进入视口后可能修正真实高度，额外补最多 3 帧贴齐检查
      rafId = requestAnimationFrame(settle);
    } else {
      finish();
    }
  };
  rafId = requestAnimationFrame(step);
  activeAnimations.set(container, cancel);

  return cancel;
}
