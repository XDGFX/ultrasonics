import { createAppleMusicPlugin } from "./apple-music.ts";

export { type AppleMusicPluginOptions, createAppleMusicPlugin } from "./apple-music.ts";

export default createAppleMusicPlugin({ siteBase: "https://music.apple.com" });
