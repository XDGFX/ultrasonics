import { createWebhookOutputPlugin, defaultLimits } from "./webhook-output.ts";

export { createWebhookOutputPlugin, type WebhookOutputOptions } from "./webhook-output.ts";

export default createWebhookOutputPlugin(defaultLimits);
