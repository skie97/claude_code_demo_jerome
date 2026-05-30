/**
 * Process entry point: serves the Hono app over HTTP on port 3000.
 */
import { serve } from "@hono/node-server";
import { app } from "./app.ts";

const PORT = 3000;

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`Currency tracking API listening on http://localhost:${info.port}`);
});
