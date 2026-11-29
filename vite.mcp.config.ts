import { defineConfig } from 'vite';

// Bundles the MCP server into one Node file: dist-mcp/autinvoicer-mcp.mjs
export default defineConfig({
  build: {
    ssr: 'src/agent/server.ts',
    outDir: 'dist-mcp',
    emptyOutDir: true,
    target: 'node18',
    rollupOptions: { output: { entryFileNames: 'autinvoicer-mcp.mjs', format: 'es', inlineDynamicImports: true } },
  },
  ssr: { noExternal: true, target: 'node' },
});
