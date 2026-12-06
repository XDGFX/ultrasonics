import { createTidalPlugin } from "./tidal.ts";

export { createTidalPlugin, scopes, type TidalPluginOptions } from "./tidal.ts";

export default createTidalPlugin({ apiBase: "https://openapi.tidal.com/v2" });
