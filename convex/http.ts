import { httpRouter } from "convex/server";
import { registerEvidenceUploadRoutes } from "./httpRoutes/evidenceUpload";
import { registerEvidenceOriginalRoutes } from "./httpRoutes/evidenceOriginal";
import { registerMcpRoutes } from "./httpRoutes/mcp";
import { registerClerkWebhookRoutes } from "./httpRoutes/clerkWebhook";

const http = httpRouter();

registerMcpRoutes(http);
registerEvidenceUploadRoutes(http);
registerEvidenceOriginalRoutes(http);
registerClerkWebhookRoutes(http);

export default http;
