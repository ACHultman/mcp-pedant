// A small, careful server built on the official SDK the way its docs say to.
// The audit must find nothing above "info" here: a finding would be mine.
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

export function createSdkServer() {
  const server = new McpServer(
    { name: "sdk-fixture", version: "1.0.0" },
    { instructions: "Catalog lookups. Call search before product_details when you only have part of a name." },
  );
  const catalog = [
    { name: "Espresso cup", price: 12 },
    { name: "Travel mug", price: 24 },
  ];
  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

  server.registerTool(
    "search",
    {
      description: "Search the product catalog by name. Use when the user names a product loosely; it returns exact names for product_details.",
      inputSchema: z.object({
        query: z.string().max(200).describe("Substring to match against product names."),
        limit: z.number().int().min(1).max(50).optional().describe("Most results to return. Default 10."),
      }),
      outputSchema: z.object({ names: z.array(z.string()) }),
      annotations: readOnly,
    },
    async ({ query, limit }) => {
      const names = catalog.filter((product) => product.name.toLowerCase().includes(query.toLowerCase())).slice(0, limit ?? 10).map((product) => product.name);
      return { content: [{ type: "text", text: JSON.stringify({ names }) }], structuredContent: { names } };
    },
  );

  server.registerTool(
    "catalog_size",
    {
      description: "Count the products in the catalog. Use when the user asks how big the catalog is; do not use it to list products.",
      inputSchema: z.strictObject({}),
      outputSchema: z.object({ count: z.number().int() }),
      annotations: readOnly,
    },
    async () => ({ content: [{ type: "text", text: JSON.stringify({ count: catalog.length }) }], structuredContent: { count: catalog.length } }),
  );

  server.registerTool(
    "add_product",
    {
      description: "Add a product to the catalog. Use only when the user asks for it explicitly. It never replaces an existing product.",
      inputSchema: z.object({
        name: z.string().min(1).max(120).describe("Product name, unique in the catalog."),
        price: z.number().min(0).describe("Price in dollars."),
      }),
      outputSchema: z.object({ added: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ name, price }) => {
      catalog.push({ name, price });
      return { content: [{ type: "text", text: JSON.stringify({ added: true }) }], structuredContent: { added: true } };
    },
  );

  server.registerResource(
    "catalog",
    "catalog://all",
    { description: "The whole catalog, one product per line.", mimeType: "text/plain" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/plain", text: catalog.map((product) => `${product.name}: ${String(product.price)}`).join("\n") }] }),
  );

  server.registerPrompt("describe_catalog", { description: "Describe the catalog to a customer in two sentences." }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "Describe this catalog to a customer in two sentences." } }],
  }));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  serveStdio(createSdkServer);
}
