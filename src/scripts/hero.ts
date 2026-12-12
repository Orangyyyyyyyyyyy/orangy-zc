const REDUCED = "(prefers-reduced-motion: reduce)";
const FINE_POINTER = "(hover: hover) and (pointer: fine)";

type Vars = { tx: number; ty: number; x: number; y: number };

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function initParallax(hero: HTMLElement, scene: HTMLElement, reduce: MediaQueryList, fine: MediaQueryList) {
  const state: Vars = { tx: 0, ty: 0, x: 0, y: 0 };
  let raf = 0;
  let last = 0;
  let onScreen = true;
  let idle = 0;

  const ambient = () => !fine.matches;

  const write = () => {
    scene.style.setProperty("--px", state.x.toFixed(4));
    scene.style.setProperty("--py", state.y.toFixed(4));
  };

  const measure = () => {
    scene.style.setProperty("--scene-w", `${scene.clientWidth}px`);
  };

  const tick = (now: number) => {
    raf = 0;
    const dt = last ? clamp((now - last) / 1000, 0, 0.05) : 1 / 60;
    last = now;

    if (ambient()) {
      // 环境漂移：两条不同周期的正弦叠加，避免机械循环感
      const t = now / 1000;
      state.tx = Math.sin(t / 11.3) * 0.5 + Math.sin(t / 26.7) * 0.18;
      state.ty = Math.cos(t / 15.1) * 0.42 + Math.sin(t / 33.4) * 0.12;
    }

    const settledTarget = state.tx === 0 && state.ty === 0;
    const rate = !fine.matches ? 1.1 : settledTarget ? 2.8 : 7.2;
    const k = 1 - Math.exp(-dt * rate);

    state.x += (state.tx - state.x) * k;
    state.y += (state.ty - state.y) * k;

    if (Math.abs(state.x) < 0.0002 && Math.abs(state.y) < 0.0002) {
      state.x = 0;
      state.y = 0;
    }
    write();

    const settled =
      Math.abs(state.tx - state.x) < 0.0004 && Math.abs(state.ty - state.y) < 0.0004;

    if ((!ambient() && settled) || !onScreen) {
      last = 0;
      return;
    }
    raf = requestAnimationFrame(tick);
  };

  const wake = () => {
    if (raf || reduce.matches || !onScreen || document.hidden) return;
    raf = requestAnimationFrame(tick);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (ambient() || reduce.matches || !onScreen || event.pointerType !== "mouse") return;
    clearTimeout(idle);
    idle = window.setTimeout(rest, 1050);
    state.tx = clamp((event.clientX / window.innerWidth) * 2 - 1, -1, 1);
    state.ty = clamp((event.clientY / window.innerHeight) * 2 - 1, -1, 1);
    wake();
  };

  const rest = () => {
    clearTimeout(idle);
    state.tx = 0;
    state.ty = 0;
    wake();
  };

  const reset = () => {
    cancelAnimationFrame(raf);
    clearTimeout(idle);
    last = raf = state.x = state.y = 0;
    state.tx = 0;
    state.ty = 0;
    write();
    wake();
  };

  measure();
  write();

  window.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerleave", rest);
  window.addEventListener("blur", rest);
  window.addEventListener("resize", measure, { passive: true });
  fine.addEventListener("change", reset);
  reduce.addEventListener("change", reset);

  const visibility = new IntersectionObserver(
    (entries) => {
      onScreen = entries.some((entry) => entry.isIntersecting);
      scene.classList.toggle("in-view", onScreen);
      if (!onScreen) reset();
      else wake();
    },
    { rootMargin: "10% 0px" }
  );
  visibility.observe(hero);

  document.addEventListener("visibilitychange", reset);
  wake();
}

function initScrollChrome(hero: HTMLElement) {
  const header = document.querySelector<HTMLElement>(".site-header--overlay");
  let scheduled = 0;

  const apply = () => {
    scheduled = 0;
    const y = window.scrollY || window.pageYOffset;
    header?.classList.toggle("is-solid", y > 40);
    const height = hero.offsetHeight || 1;
    hero.style.setProperty("--hero-progress", clamp(y / height, 0, 1).toFixed(3));
  };

  const onScroll = () => {
    if (scheduled) return;
    scheduled = requestAnimationFrame(apply);
  };

  apply();
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
}

function initSceneReady(scene: HTMLElement) {
  const plate = scene.querySelector<HTMLImageElement>("img[data-ink-plate]");
  const mark = () => scene.classList.add("is-ready");
  if (!plate) {
    mark();
    return;
  }
  if (plate.complete && plate.naturalWidth > 0) {
    mark();
  } else {
    plate.addEventListener("load", mark, { once: true });
    plate.addEventListener("error", mark, { once: true });
  }
}

export function initHero() {
  const hero = document.querySelector<HTMLElement>("[data-hero]");
  if (!hero) return;

  const scene = hero.querySelector<HTMLElement>("[data-ink-scene]");
  const reduce = window.matchMedia(REDUCED);
  const fine = window.matchMedia(FINE_POINTER);

  if (scene) {
    initSceneReady(scene);
    initParallax(hero, scene, reduce, fine);
  }

  initScrollChrome(hero);
}
