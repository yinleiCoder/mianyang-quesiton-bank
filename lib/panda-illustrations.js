// 熊猫情绪插画（来源：mianyang_quiz/assets/svgs，网站侧改用 ASCII 文件名）。
// 12 张图都是 1024 viewBox 的扁平矢量，用法见 components/panda-illustration.jsx。
export const PANDA_ILLUSTRATIONS = {
  excited: "/panda/excited.svg",
  tongue: "/panda/tongue.svg",
  playing: "/panda/playing.svg",
  comfort: "/panda/comfort.svg",
  happy: "/panda/happy.svg",
  joyful: "/panda/joyful.svg",
  wave: "/panda/wave.svg",
  inspired: "/panda/inspired.svg",
  cheerful: "/panda/cheerful.svg",
  delighted: "/panda/delighted.svg",
  thoughtful: "/panda/thoughtful.svg",
  content: "/panda/content.svg",
}

/** 名称 → /panda/*.svg；未知名回落 happy，避免拼错时整块空掉。 */
export function pandaSrc(name) {
  return PANDA_ILLUSTRATIONS[name] ?? PANDA_ILLUSTRATIONS.happy
}
