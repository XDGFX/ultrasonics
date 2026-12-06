import { createYouTubePlugin } from "./youtube.ts";

export { createYouTubePlugin, type YouTubePluginOptions } from "./youtube.ts";

export default createYouTubePlugin({ apiBase: "https://www.googleapis.com/youtube/v3" });
