/** 全站交互。未加载脚本时所有内容仍可见，鼠标始终使用系统指针。 */
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const precise = matchMedia('(hover: hover) and (pointer: fine)');
const root = document.documentElement;
const pointer = document.querySelector<HTMLElement>('.ink-pointer')!;
const stroke = pointer.querySelector('path')!;
const tip = pointer.querySelector<HTMLElement>('.ink-tip')!;
const field = '.work, .w-card, .lab-item, .btn, .text-link, .d-pager a, .letter-scene, .chapter';
const control = 'a, button, summary, [role="button"]';
const editable = 'textarea, input, select, [contenteditable], iframe';
type Point = {x: number; y: number; time: number};
const trace: Point[] = [];
let frame = 0;
let current: HTMLElement | null = null;
let target: HTMLElement | null = null;
let x = 0, y = 0;

// 笔锋按路径法线展开，尾端逐渐收细。只保留最近一小段，避免跨屏连线。
function draw(now: number) {
  frame = 0;
  if (target !== current) {
    current?.style.removeProperty('--mx');
    current?.style.removeProperty('--my');
    current = target;
  }
  if (current) {
    const box = current.getBoundingClientRect();
    const fraction = (value: number, size: number) => Math.min(1, Math.max(0, value / (size || 1))).toFixed(3);
    current.style.setProperty('--mx', fraction(x - box.left, box.width));
    current.style.setProperty('--my', fraction(y - box.top, box.height));
  }
  tip.style.transform = `translate3d(${x}px,${y}px,0)`;
  while (trace.length && now - trace[0].time > 235) trace.shift();
  const left = [], right = [];
  for (let i = 0; i < trace.length; i++) {
    const p = trace[i];
    const a = trace[i - 1] ?? p, b = trace[i + 1] ?? p;
    const dx = b.x - a.x, dy = b.y - a.y;
    const distance = Math.hypot(dx, dy) || 1;
    const width = Math.min(3.1, 1.1 + distance * .04) * (1 - Math.max(0, now - p.time) / 235) * Math.sin(Math.PI * i / trace.length);
    const ox = -dy / distance * width, oy = dx / distance * width;
    left.push(`${p.x + ox},${p.y + oy}`);
    right.push(`${p.x - ox},${p.y - oy}`);
  }
  stroke.setAttribute('d', trace.length > 1 ? `M${left.join(' ')} ${right.reverse().join(' ')}Z` : '');
  if (trace.length > 1) frame = requestAnimationFrame(draw);
}

function rest() {
  cancelAnimationFrame(frame);
  frame = 0;
  trace.length = 0;
  stroke.removeAttribute('d');
  pointer.classList.remove('tracking', 'over-link');
  current?.style.removeProperty('--mx');
  current?.style.removeProperty('--my');
  current = target = null;
}

function move(event: PointerEvent) {
  const el = event.target;
  if (event.pointerType !== 'mouse' || event.buttons || !(el instanceof Element) || el.closest(editable)) {
    rest();
    return;
  }
  x = event.clientX;
  y = event.clientY;
  target = el.closest<HTMLElement>(field);
  pointer.classList.add('tracking');
  pointer.classList.toggle('over-link', !!el.closest(control));
  const last = trace.at(-1);
  const time = performance.now();
  if (last && (time - last.time > 100 || Math.hypot(x - last.x, y - last.y) > 140)) trace.length = 0;
  trace.push({ x, y, time });
  if (trace.length > 32) trace.shift();
  if (!frame) frame = requestAnimationFrame(draw);
}

function ripple(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element) || event.target.closest(editable)) return;
  const drop = document.createElement('i');
  const stage = event.target.closest('.ink-scene');
  if (stage && !event.target.closest(control) && event.clientY > stage.getBoundingClientRect().top + stage.clientHeight * .65) {
    drop.className = 'water';
  }
  drop.style.left = `${event.clientX}px`;
  drop.style.top = `${event.clientY}px`;
  pointer.append(drop);
  window.setTimeout(() => drop.remove(), 950);
}

function syncInput() {
  rest();
  pointer.querySelectorAll('i').forEach(el => el.remove());
  window.removeEventListener('pointermove', move);
  window.removeEventListener('pointerdown', ripple);
  if (reduced.matches) return;
  if (precise.matches) window.addEventListener('pointermove', move, { passive: true });
  window.addEventListener('pointerdown', ripple, { passive: true });
}
precise.addEventListener('change', syncInput);
reduced.addEventListener('change', syncInput);
document.addEventListener('pointerleave', rest);
document.addEventListener('visibilitychange', rest);
window.addEventListener('blur', rest);
window.addEventListener('pagehide', rest);
window.addEventListener('scroll', () => {
  if (!pointer.classList.contains('tracking')) return;
  trace.length = 0;
  const el = document.elementFromPoint(x, y);
  if (!el || el.closest(editable)) return rest();
  target = el.closest<HTMLElement>(field);
  pointer.classList.toggle('over-link', !!el.closest(control));
  if (!frame) frame = requestAnimationFrame(draw);
}, { passive: true });
syncInput();

// 进入视口时才启动动画。焦点跳转、无脚本和减少动态模式下可直接阅读。
if ('IntersectionObserver' in window) {
  const reveal = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      reveal.unobserve(entry.target);
      const el = entry.target as HTMLElement;
      if (reduced.matches || el.matches(':focus-within')) continue;
      const delay = Math.min(180, Number(el.dataset.revealDelay || 0));
      if (delay) el.style.setProperty('--enter-delay', `${delay}ms`);
      el.classList.add('ink-enter');
    }
  });
  document.querySelectorAll('[data-reveal], .growth-ledger__intro, .growth-ledger__details, .w-card, .w-statement, .d-section, .d-cover, .lab-row, .note-item, .note-empty, .footer-top').forEach(el => reveal.observe(el));
}

const progress = document.querySelector<HTMLElement>('.reading-progress')!;
function measureReading() {
  const maximum = root.scrollHeight - root.clientHeight;
  progress.style.transform = `scaleX(${maximum > 0 ? Math.max(0, Math.min(1, window.scrollY / maximum)) : 0})`;
}
window.addEventListener('scroll', measureReading, { passive: true });
window.addEventListener('resize', measureReading);
if ('ResizeObserver' in window) new ResizeObserver(measureReading).observe(document.body);
measureReading();
